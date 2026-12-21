import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepUnwritten, start, unwritten } from '../src/cms/browser/status.js';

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

  const setUp = (file: string | null) => {
    const asked: string[] = [];
    vi.stubGlobal('localStorage', { getItem: () => '{"token":"fixture"}' });
    vi.stubGlobal('document', { getElementById: () => null, addEventListener: () => {} });
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      if (url.startsWith('https://api.github.com/repos/example/site/contents/')) {
        return Promise.resolve(
          file === null ? new Response(null, { status: 404 }) : new Response(file),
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

  it('leaves the save as it is when the file can’t be read', async () => {
    setUp(null);
    const hook = keepUnwritten({ branch: 'main', defaultSend: true });
    expect(await hook({ entry: entry(filled) })).toBeUndefined();
  });
});
