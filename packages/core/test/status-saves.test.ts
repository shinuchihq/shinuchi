import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The status line on a site with Publish Changes (CP-0019, CP-0020): a save says it is waiting,
// never "Publishing…", and pressing Publish Changes outranks the note a save left (keepUnwritten).
// So does one on a site still built from main, where publishing moves main as well as live.

// The line keeps its state in the module, as one page load does, so each test loads it afresh.
type Status = typeof import('../src/cms/browser/status.js');
let GOES_LIVE: Status['GOES_LIVE'];
let hearUndone: Status['hearUndone'];
let keepUnwritten: Status['keepUnwritten'];
let markSaved: Status['markSaved'];
let start: Status['start'];
beforeEach(async () => {
  vi.resetModules();
  ({ GOES_LIVE, hearUndone, keepUnwritten, markSaved, start } =
    await import('../src/cms/browser/status.js'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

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

/** The status line's page: Sveltia's Publish Changes is there to press only when `offered`. */
function stubPage(offered = true) {
  const line = {
    dataset: {} as Record<string, string>,
    textContent: '',
    added: [] as { textContent: string; className?: string; press?: () => void }[],
    append: (...nodes: unknown[]) => {
      for (const node of nodes) if (typeof node === 'object') line.added.push(node as never);
    },
  };
  vi.stubGlobal('document', {
    getElementById: () => line,
    activeElement: null,
    querySelectorAll: () => [{ disabled: !offered, textContent: 'Publish Changes' }],
    dispatchEvent: () => true,
    createElement: () => {
      const node = {
        textContent: '',
        addEventListener: (_: string, listener: () => void) => (node.press = listener),
        press: undefined as (() => void) | undefined,
      };
      return node;
    },
  });
  vi.stubGlobal('localStorage', { getItem: () => '{"token":"fixture"}', setItem: () => {} });
  return line;
}

interface Asked {
  url: string;
  method: string;
  body: string | undefined;
}

/**
 * The site and GitHub: `saves` commits wait on main after the live build's, main is at MAIN, and
 * live, when there is one, is an empty commit on main's parent.
 */
function stubNetwork(site: {
  branch: string;
  saves?: number;
  live?: string | null;
  /** Which commits touch the site's folder, in a larger repository. */
  inFolder?: string[];
}) {
  const asked: Asked[] = [];
  const builtAt = new Date(Date.now() - 60_000).toISOString();
  const empty = (sha: string, parent: string) => ({
    sha,
    commit: { tree: { sha: 'TREE' }, message: '' },
    parents: [{ sha: parent }],
  });
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    asked.push({ url, method, body: init.body as string | undefined });
    const answer = (): Response => {
      if (url === '/_shell/build.json')
        return Response.json({ builtAt, commit: 'aaaaaaaaaaaa', branch: site.branch });
      if (url === '/api/health') return Response.json({ needsAttention: 0 });
      if (url.includes('/contents/')) return new Response('---\ntitle: A\n---\n');
      if (url.endsWith('/graphql')) return Response.json({ data: {} });
      if (url.endsWith('/git/ref/heads/main')) return Response.json({ object: { sha: 'MAIN' } });
      if (url.endsWith('/git/ref/heads/live'))
        return (site.live ?? null) === null
          ? new Response(null, { status: 404 })
          : Response.json({ object: { sha: site.live } });
      if (url.includes('/compare/MAIN...'))
        return Response.json({
          ahead_by: 1,
          behind_by: 1,
          merge_base_commit: empty('BASE', 'ROOT'),
          commits: [empty(site.live ?? '', 'BASE')],
        });
      if (url.includes('/compare/')) {
        const count = site.saves ?? 0;
        return Response.json({
          status: count === 0 ? 'identical' : 'ahead',
          ahead_by: count,
          commits: Array.from({ length: count }, (_, n) => ({
            sha: `S${String(n)}`,
            commit: { message: 'Delete Post' },
          })),
        });
      }
      if (url.includes('/commits?'))
        return Response.json((site.inFolder ?? []).map((sha) => ({ sha })));
      if (url.endsWith('/git/commits') && method === 'POST')
        return Response.json({ sha: 'PUBLISHED' }, { status: 201 });
      if (url.includes('/git/commits/')) return Response.json({ tree: { sha: 'TREE' } });
      if (/\/git\/refs(\/heads\/(live|main))?$/.test(url)) {
        site.live = 'PUBLISHED';
        return Response.json({}, { status: 201 });
      }
      return new Response(null, { status: 401 });
    };
    return Promise.resolve(answer());
  });
  /** The requests that made or moved live. */
  const moves = () =>
    asked.filter((a) => a.method !== 'GET' && /\/git\/refs(\/heads\/live)?$/.test(a.url));
  return { asked, moves };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
/** What Sveltia sends when its Publish Changes is pressed. */
const pressPublish = () =>
  fetch('https://api.github.com/repos/example/site/dispatches', {
    method: 'POST',
    body: JSON.stringify({ event_type: 'sveltia-cms-publish' }),
  });
/** What Sveltia sends for a save, whose commit is marked unless it publishes too. */
const commit = (headline: string) =>
  fetch('https://api.github.com/graphql', {
    method: 'POST',
    body: JSON.stringify({
      query: 'mutation { createCommitOnBranch(input: $input) }',
      variables: { input: { message: { headline } } },
    }),
  });

it('says a save is waiting for Publish Changes, then that pressing it publishes', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  const { asked, moves } = stubNetwork({ branch: 'live', live: 'LIVE' });
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  await keepUnwritten({ branch: 'main', defaultSend: true })({
    entry: new FakeMap({
      collection: 'posts',
      path: 'src/content/posts/a/index.md',
      newRecord: false,
      data: new FakeMap({ draft: false, email: new FakeMap({ send: true }) }),
    }),
  });
  markSaved();
  expect(line.textContent).toMatch(/^Saved with Send as email off/);
  expect(moves()).toEqual([]);

  // The note gives way to the publish, which moves live here: GitHub gets no event.
  const answer = pressPublish();
  expect(line.textContent).toMatch(/^Publishing…/);
  await settle();
  expect((await answer).status).toBe(204);
  expect(moves()).toEqual([
    {
      url: 'https://api.github.com/repos/example/site/git/refs/heads/live',
      method: 'PATCH',
      body: JSON.stringify({ sha: 'PUBLISHED', force: true }),
    },
  ]);
  expect(asked.some((a) => a.url.endsWith('/dispatches'))).toBe(false);
  expect(line.textContent).toMatch(/^Publishing…/);
});

it('says why a publish stopped, and Sveltia hears that it failed', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  const { moves } = stubNetwork({ branch: 'live', live: 'LIVE' });
  const site = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url.endsWith('/git/commits')
      ? Promise.resolve(new Response(null, { status: 403 }))
      : site(url, init),
  );
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  const answer = pressPublish();
  await settle();
  expect((await answer).status).toBe(403);
  expect(line.textContent).toMatch(/^GitHub refused to publish \(403\)/);
  expect(line.dataset.tone).toBe('bad');
  expect(moves()).toEqual([]);
});

it('counts a save as waiting at once, without a Publishing… flash', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  const { moves } = stubNetwork({ branch: 'live', live: 'LIVE' });
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  await commit('[skip ci] Update Post “a”');
  markSaved();
  expect(line.textContent).toMatch(/^1 saved change not published yet/);
  // The same post saved again is still one change; GitHub's answer says when it was another.
  markSaved();
  expect(line.textContent).toMatch(/^1 saved change not published yet/);
  // Sveltia's own button is there to press, so the line adds none.
  expect(line.added.filter((added) => added.className === 'shell-publish')).toEqual([]);
  expect(moves()).toEqual([]);
});

it('publishes after Save and Publish, once, though a save can end in several events', async () => {
  vi.useFakeTimers();
  const line = stubPage(false);
  const { moves } = stubNetwork({ branch: 'live', live: 'LIVE' });
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  await commit('Update Post “a”');
  markSaved();
  expect(line.textContent).toMatch(/^Publishing…/);
  await settle();
  expect(moves()).toHaveLength(1);
  await commit('[skip ci] Update Post “a”');
  markSaved();
  markSaved();
  await settle();
  expect(moves()).toHaveLength(1);
});

it('keeps the note a save left while Save and Publish publishes', async () => {
  vi.useFakeTimers();
  const line = stubPage(false);
  const { moves } = stubNetwork({ branch: 'live', live: 'LIVE' });
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  await keepUnwritten({ branch: 'main', defaultSend: true })({
    entry: new FakeMap({
      collection: 'posts',
      path: 'src/content/posts/a/index.md',
      newRecord: false,
      data: new FakeMap({ draft: false, email: new FakeMap({ send: true }) }),
    }),
  });
  await commit('Update Post “a”');
  markSaved();
  await settle();
  expect(line.textContent).toMatch(/^Saved with Send as email off/);
  expect(moves()).toHaveLength(1);
});

it('offers Publish Changes in the line when Sveltia’s own button is off, as after a deletion', async () => {
  vi.useFakeTimers();
  const line = stubPage(false);
  const { moves } = stubNetwork({ branch: 'live', saves: 1, live: 'LIVE' });
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  expect(line.textContent).toMatch(/^1 saved change not published yet/);
  const button = line.added.at(-1);
  expect(button).toMatchObject({ textContent: 'Publish Changes', className: 'shell-publish' });
  button?.press?.();
  expect(line.textContent).toMatch(/^Publishing…/);
  await settle();
  expect(moves()).toHaveLength(1);
});

it('makes a save wait on a site still built from main, and publishes to main and live', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  const site = { branch: 'main', saves: 0, live: null };
  const { asked, moves } = stubNetwork(site);
  start({ repo: 'example/site', branch: 'main', publishChanges: true, canPublish: true });
  await settle();
  expect(line.textContent).toMatch(/^Site rebuilt 1 minute ago\.$/);
  // live is made where main is, so Cloudflare offers it as the production branch, once a session.
  expect(moves().map((m) => [m.method, m.body])).toEqual([
    ['POST', JSON.stringify({ ref: 'refs/heads/live', sha: 'MAIN' })],
  ]);
  await vi.advanceTimersByTimeAsync(60_000);
  await commit('[skip ci] Update Post “a”');
  markSaved();
  await settle();
  expect(line.textContent).toMatch(/^1 saved change not published yet/);
  expect(moves()).toHaveLength(1); // the save moves nothing

  expect((await pressPublish()).status).toBe(204);
  expect(line.textContent).toMatch(/^Publishing…/);
  const patches = asked.filter((a) => a.method === 'PATCH');
  expect(patches.map((a) => a.url.replace(/^.*\/heads\//, ''))).toEqual(['main', 'live']);
  expect(patches[0]?.body).toBe(JSON.stringify({ sha: 'PUBLISHED', force: false }));
});

it('publishes once for a writer who presses Publish Changes again and again', async () => {
  vi.useFakeTimers();
  stubPage();
  const { asked } = stubNetwork({ branch: 'live', saves: 1, live: 'LIVE' });
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  const button = { disabled: false, textContent: 'Publish Changes' };
  Object.assign((globalThis as unknown as { document: object }).document, {
    querySelectorAll: () => [button],
  });
  const presses = [pressPublish(), pressPublish(), pressPublish()];
  expect(button.disabled).toBe(true); // at the press, not seconds later
  for (const answer of await Promise.all(presses)) expect(answer.status).toBe(204);
  expect(button.disabled).toBe(false); // Sveltia then turns it off itself
  expect(asked.filter((a) => a.method === 'POST' && a.url.endsWith('/git/commits'))).toHaveLength(
    1,
  );
});

it('says when a scheduled post would take waiting saves with it', async () => {
  const { describe: says } = await import('../src/cms/browser/status.js');
  const now = Date.UTC(2026, 11, 29);
  const state = { now, builtAt: now, savedAt: null, needsAttention: 0, publishSetup: true };
  const nextScheduled = { at: now + 3_600_000, timeZone: 'UTC' };
  expect(says({ ...state, waits: true }).link).toBeUndefined();
  expect(says({ ...state, waits: true, nextScheduled }).link?.text).toContain('finish Get started');
  expect(says({ ...state, waits: true, nextScheduled, publishSetup: false }).link).toBeUndefined();
});

it('fills in the site’s address while it is still the starter’s', async () => {
  const { fillAddress } = await import('../src/cms/browser/status.js');
  const save = (url: string, path = 'src/settings/site.json', origin = 'https://a.workers.dev') =>
    fillAddress(origin)({ entry: new FakeMap({ path, data: new FakeMap({ url }) }) });
  expect(save('https://example.com')?.get('url')).toBe('https://a.workers.dev');
  expect(save('https://writer.example.org')).toBeUndefined();
  expect(save('https://example.com', 'src/settings/theme.json')).toBeUndefined();
  expect(save('https://example.com', undefined, 'http://localhost:4321')).toBeUndefined();
});

it('leaves the repository alone on a site that can’t publish from live', async () => {
  vi.useFakeTimers();
  stubPage();
  const { moves } = stubNetwork({ branch: 'main', live: null });
  start({ repo: 'example/site', branch: 'main', publishChanges: false, canPublish: false });
  await settle();
  markSaved();
  await settle();
  expect(moves()).toEqual([]);
});

it('counts only the saves in the site’s own folder of a larger repository', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  const site = { branch: 'live-sites-blog', saves: 3, inFolder: ['S1', 'OLD'] };
  const { asked } = stubNetwork(site);
  const shell = { repo: 'example/site', branch: 'main', live: 'live-sites-blog' };
  start({ ...shell, folder: 'sites/blog/', publishChanges: true });
  await settle();
  expect(line.textContent).toMatch(/^1 saved change not published yet/);
  expect(asked.map((a) => a.url)).toContain(
    'https://api.github.com/repos/example/site/commits?sha=main&path=sites%2Fblog&per_page=100',
  );
});

it('makes no branch in a larger repository until Check publishing is pressed', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  const { moves } = stubNetwork({ branch: 'main', live: null });
  const shell = { repo: 'example/site', branch: 'main', live: 'live-sites-blog' };
  start({ ...shell, folder: 'sites/blog/', canPublish: true });
  await settle();
  markSaved();
  await settle();
  expect(moves()).toEqual([]);
  expect(line.added.at(-1)?.textContent).toContain('finish Get started');
});

it('counts a save the Blocks page made, and hears no other site (CP-0008)', async () => {
  const line = stubPage();
  stubNetwork({ branch: 'live', live: 'LIVE' });
  const { hearSaves } = await import('../src/cms/browser/status.js');
  start({ repo: 'me/site', branch: 'main', publishChanges: true });
  await vi.waitFor(() => {
    expect(line.textContent).toContain('Site rebuilt');
  });
  let hear: (event: { origin: string; data: unknown }) => void = () => undefined;
  hearSaves({
    location: { origin: 'https://site.example' },
    addEventListener: (_: string, listener: typeof hear) => (hear = listener),
  } as never);
  hear({ origin: 'https://thief.example', data: 'shell-saved' });
  hear({ origin: 'https://site.example', data: 'something else' });
  expect(line.textContent).toContain('Site rebuilt');
  hear({ origin: 'https://site.example', data: 'shell-saved' });
  expect(line.textContent).toContain('1 saved change');
});

it('looks at the site as soon as Check publishing has seen it rebuilt, and hears no other site', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  const site = { branch: 'main', live: 'LIVE' };
  stubNetwork(site);
  const { hearPublished } = await import('../src/cms/browser/status.js');
  start({ repo: 'example/site', branch: 'main', canPublish: true });
  await settle();
  expect(line.added.at(-1)?.textContent).toContain('finish Get started');
  let hear: (event: { origin: string; data: unknown }) => void = () => undefined;
  hearPublished({
    location: { origin: 'https://site.example' },
    addEventListener: (_: string, listener: typeof hear) => (hear = listener),
  } as never);

  site.branch = 'live';
  line.added.length = 0;
  hear({ origin: 'https://thief.example', data: 'shell-published' });
  hear({ origin: 'https://site.example', data: 'something else' });
  await settle();
  expect(line.textContent).toContain(GOES_LIVE);
  hear({ origin: 'https://site.example', data: 'shell-published' });
  await settle();
  expect(line.textContent).toMatch(/^Site rebuilt/);
  expect(line.textContent).not.toContain(GOES_LIVE);
  expect(line.added).toEqual([]);
});

/** GitHub's compare answer with both trees, and the trees themselves (CP-0028). */
function stubTrees(saved: Record<string, string>) {
  const answer = globalThis.fetch;
  const live = { 'src/content/posts/a/index.md': '1', 'src/settings/site.json': '2' };
  const commits = Array.from({ length: 3 }, (_, n) => ({
    sha: `S${String(n)}`,
    commit: { message: '[skip ci] Update Post “a”', tree: { sha: `SAVED${String(n)}` } },
  }));
  const treeOf = (files: Record<string, string>) => ({
    truncated: false,
    tree: Object.entries(files).map(([path, sha]) => ({ path, sha, mode: '100644', type: 'blob' })),
  });
  const trees: string[] = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const tree = /\/git\/trees\/(\w+)\?recursive=1$/.exec(url)?.[1];
    if (tree !== undefined) {
      trees.push(tree);
      return Promise.resolve(Response.json(treeOf(tree === 'LIVETREE' ? live : saved)));
    }
    if (url.includes('/compare/aaaaaaaaaaaa...'))
      return Promise.resolve(
        Response.json({
          status: 'ahead',
          ahead_by: commits.length,
          base_commit: { commit: { tree: { sha: 'LIVETREE' } } },
          commits,
        }),
      );
    return answer(url, init);
  });
  const undo = () => {
    commits.push({
      sha: 'UNDO',
      commit: { message: '[skip ci] Undo', tree: { sha: 'LIVETREE' } },
    });
  };
  return { trees, undo };
}

it('counts what changed, not how often it was saved, and links to it (CP-0028)', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  stubNetwork({ branch: 'live', live: 'LIVE' });
  const { trees } = stubTrees({
    'src/content/posts/a/index.md': '9',
    'src/settings/site.json': '2',
  });
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  expect(line.textContent).toMatch(/^1 saved change not published yet/);
  expect(line.added.at(-1)).toMatchObject({
    textContent: 'See or undo it',
    href: '/admin/#/pages/changes',
  });
  expect(trees.sort()).toEqual(['LIVETREE', 'SAVED2']);
  // Nothing new on GitHub, so the trees aren't asked for again.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(trees).toHaveLength(2);
});

it('says nothing waits, or went live, once every save was undone (CP-0028)', async () => {
  vi.useFakeTimers();
  const line = stubPage();
  stubNetwork({ branch: 'live', live: 'LIVE' });
  const github = stubTrees({
    'src/content/posts/a/index.md': '9',
    'src/settings/site.json': '2',
  });
  const heard: Record<string, (event: unknown) => void> = {};
  const location = { origin: 'https://a.example', hash: '#/pages/changes', reload: vi.fn() };
  hearUndone({
    addEventListener: (name: string, listener: (event: unknown) => void) => {
      heard[name] = listener;
    },
    location,
  } as never);
  const go = (hash: string) => {
    location.hash = hash;
    heard.hashchange?.({});
  };
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await settle();
  markSaved();
  expect(line.textContent).toMatch(/^1 saved change/);
  heard.message?.({ origin: 'https://b.example', data: 'shell-undone' });
  go('#/collections/posts');
  expect(location.reload).not.toHaveBeenCalled();

  github.undo();
  heard.message?.({ origin: 'https://a.example', data: 'shell-undone' });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(line.textContent).toMatch(/^Site rebuilt/);
  // The editor still shows the text that was undone until it loads again.
  go('#/pages/changes');
  expect(location.reload).not.toHaveBeenCalled();
  go('#/collections/posts/entries/a/index');
  expect(location.reload).toHaveBeenCalledOnce();
});
