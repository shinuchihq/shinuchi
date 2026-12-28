import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  keepUnwritten,
  openedPath,
  READ_TIMEOUT_MS,
  start,
  UNCHECKED_PAGE,
  UNCHECKED_POST,
  unwritten,
} from '../src/cms/browser/status.js';

// Sveltia fills a field's default into an existing post that lacks it (sveltiacms.app/docs/fields,
// default); the build reads a missing draft and email.send as false (§9.5, interfaces.md).

class FakeMap {
  constructor(readonly values: Record<string, unknown>) {}
  get(key: string) {
    return this.values[key];
  }
  has(key: string) {
    return key in this.values;
  }
  set(key: string, value: unknown) {
    return new FakeMap({ ...this.values, [key]: value });
  }
  delete(key: string) {
    return new FakeMap(Object.fromEntries(Object.entries(this.values).filter(([k]) => k !== key)));
  }
}

const plain = (map: unknown): unknown =>
  map instanceof FakeMap
    ? Object.fromEntries(Object.entries(map.values).map(([k, v]) => [k, plain(v)]))
    : map;

describe('unwritten', () => {
  it('finds draft and email.send in block and flow style', () => {
    expect(unwritten('---\ntitle: A\ndraft: false\nemail:\n  send: false\n---\nBody')).toEqual({
      draft: false,
      send: false,
    });
    expect(unwritten('---\r\ntitle: A\r\nemail: { send: true }\r\n---\r\n')).toEqual({
      draft: true,
      send: false,
    });
  });

  it('finds quoted keys, which YAML reads as the same keys', () => {
    expect(unwritten('---\n"draft": true\n"email":\n  "send": true\n---\n')).toEqual({
      draft: false,
      send: false,
    });
    expect(unwritten("---\n'draft': true\nemail: { 'send': true }\n---\n")).toEqual({
      draft: false,
      send: false,
    });
  });

  it('reports what the file leaves out, and ignores look-alikes', () => {
    expect(unwritten('---\ntitle: A\n---\n')).toEqual({ draft: true, send: true });
    expect(
      unwritten('---\ntitle: A\nemail:\n  subject: Hi\nimport:\n  send: x\n---\ndraft: true\n'),
    ).toEqual({ draft: true, send: true });
    expect(unwritten('no front matter')).toEqual({ draft: true, send: true });
  });
});

describe('keepUnwritten', () => {
  afterEach(() => vi.unstubAllGlobals());

  const setUp = (
    file: string | number | Error,
    user: Record<string, unknown> = { backendName: 'github', token: 'fixture' },
  ) => {
    const asked: string[] = [];
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(user) });
    vi.stubGlobal('document', { getElementById: () => null, addEventListener: () => {} });
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      if (url.startsWith('https://api.github.com/repos/example/site/contents/')) {
        if (file instanceof Error) return Promise.reject(file);
        return Promise.resolve(
          typeof file === 'number' ? new Response(null, { status: file }) : new Response(file),
        );
      }
      return new Promise<Response>(() => {});
    });
    start({ repo: 'example/site' });
    return asked;
  };
  const entry = (data: Record<string, unknown>, more: Record<string, unknown> = {}) =>
    new FakeMap({
      collection: 'posts',
      path: 'src/content/posts/a b/index.md',
      newRecord: false,
      data: new FakeMap(data),
      ...more,
    });
  const filled = { title: 'A', draft: true, email: new FakeMap({ send: true, test: false }) };

  it('keeps a post live and unsent when its file had neither line', async () => {
    const asked = setUp('---\ntitle: A\n---\nBody');
    const hook = keepUnwritten({ branch: 'main', defaultSend: true });
    const result = await hook({ entry: entry(filled) });
    expect(plain(result)).toEqual({
      title: 'A',
      draft: false,
      email: { send: false, test: false },
    });
    expect(asked).toContain(
      'https://api.github.com/repos/example/site/contents/src/content/posts/a%20b/index.md?ref=main',
    );
  });

  it('keeps what the file says, and leaves the writer’s choices alone', async () => {
    setUp('---\ntitle: A\ndraft: true\nemail:\n  send: true\n---\n');
    const hook = keepUnwritten({ branch: 'main', defaultSend: true });
    expect(await hook({ entry: entry(filled) })).toBeUndefined();
  });

  it('asks nothing for a new post, an untouched default, or a page’s email', async () => {
    const asked = setUp('---\ntitle: A\n---\n');
    const hook = keepUnwritten({ branch: 'main', defaultSend: true });
    expect(await hook({ entry: entry(filled, { newRecord: true }) })).toBeUndefined();
    expect(
      await hook({ entry: entry({ draft: false, email: new FakeMap({ send: false }) }) }),
    ).toBeUndefined();
    const page = await hook({ entry: entry(filled, { collection: 'pages' }) });
    expect(plain(page)).toMatchObject({ draft: false, email: { send: true } });
    expect(asked.filter((url) => url.includes('/contents/'))).toHaveLength(1);
  });

  it('leaves Send as email alone when the site sends nothing by default', async () => {
    setUp('---\ntitle: A\ndraft: false\n---\n');
    const hook = keepUnwritten({ branch: 'main', defaultSend: false });
    expect(await hook({ entry: entry(filled) })).toBeUndefined();
  });

  it('cancels the save when the file can’t be read, whatever the reason', async () => {
    const hook = keepUnwritten({ branch: 'main', defaultSend: true });
    for (const failure of [401, 403, 404, 502, 503, new TypeError('offline')]) {
      setUp(failure);
      await expect(hook({ entry: entry(filled) })).rejects.toThrow(UNCHECKED_POST);
      // A post its file calls live, where only Send as email was filled in.
      await expect(
        hook({ entry: entry({ draft: false, email: new FakeMap({ send: true }) }) }),
      ).rejects.toThrow(UNCHECKED_POST);
      await expect(hook({ entry: entry(filled, { collection: 'pages' }) })).rejects.toThrow(
        UNCHECKED_PAGE,
      );
    }
    // Once GitHub answers, the same save goes through.
    setUp('---\ntitle: A\ndraft: true\nemail:\n  send: true\n---\n');
    expect(await hook({ entry: entry(filled) })).toBeUndefined();
  });

  it('gives up on a GitHub that never answers', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    setUp('');
    vi.stubGlobal('fetch', (_: string, { signal }: { signal?: AbortSignal } = {}) =>
      signal?.aborted === true
        ? Promise.reject(new DOMException('late', 'TimeoutError'))
        : new Promise<Response>(() => {}),
    );
    const hook = keepUnwritten({ branch: 'main', defaultSend: true });
    await expect(hook({ entry: entry(filled) })).rejects.toThrow(UNCHECKED_POST);
    expect(timeout).toHaveBeenCalledWith(READ_TIMEOUT_MS);
    timeout.mockRestore();
  });

  it('cancels the save when the sign-in has gone', async () => {
    const asked = setUp('---\ntitle: A\n---\n', { backendName: 'github' });
    const hook = keepUnwritten({ branch: 'main', defaultSend: true });
    await expect(hook({ entry: entry(filled) })).rejects.toThrow(UNCHECKED_POST);
    expect(asked.filter((url) => url.includes('/contents/'))).toHaveLength(0);
  });

  it('asks GitHub nothing for a save that never could change either field', async () => {
    const asked = setUp(503);
    const hook = keepUnwritten({ branch: 'main', defaultSend: true });
    expect(await hook({ entry: entry(filled, { newRecord: true }) })).toBeUndefined();
    expect(
      await hook({ entry: entry({ draft: false, email: new FakeMap({ send: false }) }) }),
    ).toBeUndefined();
    expect(asked.filter((url) => url.includes('/contents/'))).toHaveLength(0);
  });

  it('lets a local folder or the test backend save, with no file on GitHub to compare', async () => {
    for (const backendName of ['local', 'proxy', 'test-repo']) {
      const asked = setUp('---\ntitle: A\n---\n', { backendName });
      const hook = keepUnwritten({ branch: 'main', defaultSend: true });
      expect(await hook({ entry: entry(filled) })).toBeUndefined();
      expect(asked.filter((url) => url.includes('/contents/'))).toHaveLength(0);
    }
  });
});

describe('openedPath', () => {
  const posts = 'site/src/content/posts';
  it('gives the old path of a renamed post or page', () => {
    expect(openedPath(`${posts}/new/index.md`, '#/collections/posts/entries/old')).toBe(
      `${posts}/old/index.md`,
    );
    expect(openedPath(`${posts}/new/index.md`, '#/collections/posts/entries/old/index')).toBe(
      `${posts}/old/index.md`,
    );
    expect(openedPath('src/content/pages/new.md', '#/collections/pages/entries/old?_x=1')).toBe(
      'src/content/pages/old.md',
    );
  });

  it('keeps the path when nothing was renamed or no entry is open', () => {
    const path = `${posts}/same/index.md`;
    for (const hash of [
      '#/collections/posts/entries/same',
      '#/collections/posts',
      '',
      '#/collections/posts/entries/%E0%A4%A',
    ])
      expect(openedPath(path, hash)).toBe(path);
  });
});
