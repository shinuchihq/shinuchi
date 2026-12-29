// Publish Changes in the editor (CP-0020, §9.4; publish.ts), against a stand-in for GitHub's Git
// data API that keeps real commits and branches, so what live holds afterwards is checked, not the
// calls. A commit's tree names its content: two commits with the same tree hold the same files.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  answerPublish,
  commitWaits,
  isPublishEvent,
  makeLive,
  markCommit,
  PublishError,
  publishLive,
} from '../src/cms/browser/publish.js';

interface Commit {
  tree: string;
  parents: string[];
  message: string;
}

class FakeGitHub {
  commits: Record<string, Commit> = { M0: { tree: 'T0', parents: [], message: 'First' } };
  refs: Record<string, string> = { main: 'M0' };
  calls: string[] = [];
  forced: boolean[] = [];
  /** Overrides an answer by "METHOD path", as when GitHub fails. */
  answers: Record<string, () => Response> = {};
  /** Runs before a branch is read for the nth time, as when someone else moves it. */
  onRead: (branch: string, nth: number) => void = () => {};
  private reads: Record<string, number> = {};

  commit(sha: string, branch: string, tree: string, message = sha): this {
    this.commits[sha] = { tree, parents: [this.refs[branch] ?? ''], message };
    this.refs[branch] = sha;
    return this;
  }
  branch(name: string, from: string): this {
    this.refs[name] = this.refs[from] ?? '';
    return this;
  }
  history(sha: string): string[] {
    const { parents } = this.commits[sha] ?? { parents: [] };
    return [sha, ...parents.flatMap((p) => this.history(p))];
  }
  private json(sha: string) {
    const { tree, parents, message } = this.commits[sha] ?? { tree: '', parents: [], message: '' };
    return {
      sha,
      commit: { tree: { sha: tree }, message },
      parents: parents.map((p) => ({ sha: p })),
    };
  }

  fetch = ((input: string, init: RequestInit = {}): Promise<Response> => {
    const path = input.replace('https://api.github.com/repos/o/s/', '');
    const method = init.method ?? 'GET';
    this.calls.push(`${method} ${path}`);
    return Promise.resolve(
      this.answers[`${method} ${path}`]?.() ?? this.answer(method, path, init),
    );
  }) as unknown as typeof fetch;

  private answer(method: string, path: string, init: RequestInit): Response {
    const body = JSON.parse((init.body as string | undefined) ?? '{}') as {
      ref: string;
      sha: string;
      force: boolean;
      tree: string;
    };
    const [, ref] = /^git\/ref\/heads\/(.+)$/.exec(path) ?? [];
    if (method === 'GET' && ref !== undefined) {
      this.onRead(ref, (this.reads[ref] = (this.reads[ref] ?? 0) + 1));
      const sha = this.refs[ref];
      return sha === undefined
        ? new Response(null, { status: 404 })
        : Response.json({ object: { sha } });
    }
    const [, one] = /^git\/commits\/(.+)$/.exec(path) ?? [];
    if (method === 'GET' && one !== undefined)
      return Response.json({ sha: one, tree: { sha: this.commits[one]?.tree } });
    const [, from = '', to = ''] = /^compare\/(.+)\.\.\.(.+)$/.exec(path) ?? [];
    if (from !== '') {
      const [a, b] = [this.history(from), this.history(to)];
      const ahead = b.filter((sha) => !a.includes(sha)).reverse();
      return Response.json({
        ahead_by: ahead.length,
        behind_by: a.filter((sha) => !b.includes(sha)).length,
        merge_base_commit: this.json(b.find((sha) => a.includes(sha)) ?? ''),
        commits: ahead.map((sha) => this.json(sha)),
      });
    }
    if (method === 'POST' && path === 'git/commits') {
      const sha = `P${String(Object.keys(this.commits).length)}`;
      this.commits[sha] = body as unknown as Commit;
      return Response.json({ sha, tree: { sha: body.tree } }, { status: 201 });
    }
    if (method === 'POST' && path === 'git/refs') {
      this.refs[body.ref.replace('refs/heads/', '')] = body.sha;
      return Response.json({}, { status: 201 });
    }
    const [, moved] = /^git\/refs\/heads\/(live.*|main)$/.exec(path) ?? [];
    if (method === 'PATCH' && moved !== undefined) {
      // GitHub refuses a move that isn't a fast-forward unless it is forced.
      this.forced.push(body.force);
      if (!body.force && !this.history(body.sha).includes(this.refs[moved] ?? ''))
        return new Response(null, { status: 422 });
      this.refs[moved] = body.sha;
      return Response.json({});
    }
    throw new Error(`unexpected: ${method} ${path}`);
  }
}

let hub: FakeGitHub;
beforeEach(() => {
  hub = new FakeGitHub();
});
const publish = (live = 'live') => publishLive('o/s', { branch: 'main', live }, 'token', hub.fetch);
/** live's newest commit is an empty one, on this commit of main. */
const liveIsOn = (sha: string) => {
  const top = hub.commits[hub.refs.live ?? ''];
  expect(top).toEqual({ message: 'Publish changes', parents: [sha], tree: hub.commits[sha]?.tree });
};

describe('publishLive', () => {
  it('makes live the first time', async () => {
    hub.commit('M1', 'main', 'T1');
    expect(await publish()).toBe(hub.refs.live);
    liveIsOn('M1');
    expect(hub.refs.main).toBe('M1');
  });

  it('publishes one site of a larger repository without moving another’s branch', async () => {
    hub.commit('M1', 'main', 'T1');
    await publish('live-sites-blog');
    const blog = hub.refs['live-sites-blog'];
    hub.commit('M2', 'main', 'T2');
    await publish('live-sites-shop');
    await publish('live-sites-shop');
    expect(hub.refs['live-sites-blog']).toBe(blog);
    expect(hub.commits[hub.refs['live-sites-shop'] ?? '']?.tree).toBe('T2');
    expect(hub.refs).not.toHaveProperty('live');
  });

  it('puts the saves since the last publish live, leaving only its own empty commit behind', async () => {
    await publish();
    hub.commit('M1', 'main', 'T1').commit('M2', 'main', 'T2');
    await publish();
    liveIsOn('M2');
    expect(hub.forced).toEqual([true]);
  });

  it('moves past the empty rebuild commits of scheduled posts, however many', async () => {
    await publish();
    hub.commit('R1', 'live', 'T0', 'Rebuild').commit('R2', 'live', 'T0', 'Rebuild');
    hub.commit('M1', 'main', 'T1');
    await publish();
    liveIsOn('M1');
  });

  it('moves a live that main already holds without force', async () => {
    hub.branch('live', 'main').commit('M1', 'main', 'T1');
    await publish();
    liveIsOn('M1');
    expect(hub.forced).toEqual([false]);
  });

  it('builds live again as it is when nothing was saved', async () => {
    const first = await publish();
    await publish();
    liveIsOn(first);
    expect(hub.forced).toEqual([false]);
  });

  it("stops when live holds a change main doesn't", async () => {
    hub.branch('live', 'main').commit('abcdef1234', 'live', 'EDIT').commit('M1', 'main', 'T1');
    await expect(publish()).rejects.toThrow(
      "The branch live holds a change main doesn't (abcdef1)",
    );
    expect(hub.refs.live).toBe('abcdef1234');
  });

  it('stops for a change on live that a later commit there took back', async () => {
    hub.branch('live', 'main').commit('L1', 'live', 'EDIT').commit('L2', 'live', 'T0');
    hub.commit('M1', 'main', 'T1');
    await expect(publish()).rejects.toThrow('(L1)');
    expect(hub.refs.live).toBe('L2');
  });

  it('stops, never moving live, when GitHub lists only part of it or fails', async () => {
    const first = await publish();
    hub.commit('M1', 'main', 'T1');
    const compare = `GET compare/M1...${first}`;
    const failures: [string, () => Response, RegExp][] = [
      [compare, () => Response.json({ ahead_by: 2, behind_by: 1, commits: [] }), /every commit/],
      [compare, () => Response.json({}), /incomplete/],
      [compare, () => new Response(null, { status: 500 }), /refused to publish \(500\)/],
      ['GET git/commits/M1', () => Response.json({ sha: 'M1' }), /incomplete/],
      ['POST git/commits', () => new Response(null, { status: 403 }), /\(403\)/],
      ['GET git/ref/heads/live', () => new Response(null, { status: 502 }), /\(502\)/],
    ];
    for (const [call, answer, message] of failures) {
      hub.answers = { [call]: answer };
      await expect(publish(), call).rejects.toThrow(message);
      expect(hub.refs.live, call).toBe(first);
    }
  });

  it('stops when live moves while it works', async () => {
    await publish();
    hub.commit('M1', 'main', 'T1');
    const before = hub.refs.live;
    let reads = 0;
    hub.onRead = (branch) => {
      if (branch === 'live' && ++reads === 2) hub.commit('OTHER', 'live', 'T0');
    };
    await expect(publish()).rejects.toThrow('live changed while publishing');
    expect(hub.refs.live).toBe('OTHER');
    expect(hub.commits.OTHER?.parents).toEqual([before]);
  });

  it('says when the sign-in has ended, with the status Sveltia refreshes on', async () => {
    hub.answers = { 'GET git/ref/heads/main': () => new Response(null, { status: 401 }) };
    await expect(publish()).rejects.toMatchObject({
      status: 401,
      message: expect.stringContaining('Sign in to the editor again') as string,
    });
  });
});

const EVENT = JSON.stringify({ event_type: 'sveltia-cms-publish' });
const DISPATCHES = 'https://api.github.com/repos/o/s/dispatches';
const commitBody = (headline: string) =>
  JSON.stringify({
    query: 'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) }',
    variables: { input: { fileChanges: { additions: [] }, message: { headline } } },
  });

describe('publishLive on a site still built from main', () => {
  const both = () =>
    publishLive('o/s', { branch: 'main', live: 'live', both: true }, 'token', hub.fetch);

  it('puts its commit on main, which Cloudflare builds, and live with it', async () => {
    hub.commit('M1', 'main', 'T1');
    const sha = await both();
    expect(hub.refs).toEqual({ main: sha, live: sha });
    liveIsOn('M1');
  });

  it('publishes again, main first and never by force', async () => {
    hub.commit('M1', 'main', 'T1');
    await both();
    hub.commit('M2', 'main', 'T2');
    const sha = await both();
    expect(hub.refs).toEqual({ main: sha, live: sha });
    expect(hub.forced[0]).toBe(false);
    expect(hub.history(sha)).toEqual(expect.arrayContaining(['M1', 'M2']));
  });

  it('works with a live that an earlier version left with empty commits of its own', async () => {
    hub.branch('live', 'main').commit('L1', 'live', 'T0', 'Publish changes');
    const sha = await both();
    expect(hub.refs).toEqual({ main: sha, live: sha });
  });

  it('moves neither when live holds a change of its own, or main moved meanwhile', async () => {
    hub.branch('live', 'main').commit('L1', 'live', 'EDIT');
    await expect(both()).rejects.toThrow('holds a change');
    expect(hub.refs).toEqual({ main: 'M0', live: 'L1' });

    hub = new FakeGitHub();
    hub.onRead = (branch, nth) => {
      if (branch === 'main' && nth === 2) hub.commit('SAVE', 'main', 'T9');
    };
    await expect(both()).rejects.toThrow('main changed while publishing');
    expect(hub.refs).toEqual({ main: 'SAVE' });
  });
});

it('makes live where main is, once, for Cloudflare to offer', async () => {
  const make = () => makeLive('o/s', { branch: 'main', live: 'live' }, 'token', hub.fetch);
  await make();
  expect(hub.refs).toEqual({ main: 'M0', live: 'M0' });
  hub.commit('M1', 'main', 'T1');
  await make();
  expect(hub.refs.live).toBe('M0');
});

describe('what the editor sends GitHub', () => {
  it('knows Publish Changes for this repository only', () => {
    expect(isPublishEvent('O/s', DISPATCHES, EVENT)).toBe(true);
    expect(isPublishEvent('o/other', DISPATCHES, EVENT)).toBe(false);
    expect(isPublishEvent('o/s', DISPATCHES, '{"event_type":"other"}')).toBe(false);
  });

  it('tells a Save from a Save and Publish by the commit’s mark', () => {
    const url = 'https://api.github.com/graphql';
    expect(commitWaits(url, commitBody('[skip ci] Update Post “a”'))).toBe(true);
    expect(commitWaits(url, commitBody('Update Post “a”'))).toBe(false);
    expect(commitWaits(url, commitBody('Update Post “[skip ci]”'))).toBe(false);
    expect(commitWaits(url, '{"query":"query { viewer { login } }"}')).toBeNull();
    expect(commitWaits(DISPATCHES, commitBody('Update'))).toBeNull();
  });
});

describe('answerPublish', () => {
  const scope = (publishing: () => Promise<void>) => {
    const original = vi.fn(() => Promise.resolve(new Response('passed on')));
    const committed = vi.fn();
    const page = { fetch: original as unknown as typeof fetch };
    answerPublish(page, 'o/s', { publish: publishing, committed });
    return { page, original, committed };
  };
  const press = (page: { fetch: typeof fetch }) =>
    page.fetch(DISPATCHES, { method: 'POST', body: EVENT });

  it('publishes in place of the event, and answers as GitHub would', async () => {
    const publishing = vi.fn(() => Promise.resolve());
    const { page, original } = scope(publishing);
    expect((await press(page)).status).toBe(204);
    expect(publishing).toHaveBeenCalledOnce();
    expect(original).not.toHaveBeenCalled();
  });

  it('hands a failure to Sveltia, with GitHub’s status', async () => {
    const failing = (status?: number) =>
      scope(() => Promise.reject(new PublishError('No.', status)));
    expect((await press(failing(401).page)).status).toBe(401);
    const stopped = await press(failing().page);
    expect(stopped.status).toBe(409);
    expect(await stopped.json()).toEqual({ message: 'No.' });
  });

  it('marks a deletion on a site built from main, so it waits like a save', async () => {
    const original = vi.fn<typeof fetch>(() => Promise.resolve(new Response()));
    const page = { fetch: original as typeof fetch };
    const committed = vi.fn();
    let fromMain = true;
    const publishing = () => Promise.resolve();
    answerPublish(page, 'o/s', { publish: publishing, committed, markAll: () => fromMain });
    const send = async (headline: string) => {
      await page.fetch('https://api.github.com/graphql', {
        method: 'POST',
        body: commitBody(headline),
      });
      return original.mock.lastCall?.[1]?.body;
    };
    expect(await send('Delete Post “a”')).toBe(commitBody('[skip ci] Delete Post “a”'));
    expect(committed).toHaveBeenLastCalledWith(false); // Save and Publish still publishes
    expect(await send('[skip ci] Update Post “a”')).toBe(commitBody('[skip ci] Update Post “a”'));
    fromMain = false;
    expect(await send('Delete Post “a”')).toBe(commitBody('Delete Post “a”'));
    expect(JSON.parse(markCommit(commitBody('Delete “b”')))).toEqual(
      JSON.parse(commitBody('[skip ci] Delete “b”')),
    );
  });

  it('passes every other request on, and reports the editor’s commits', async () => {
    const { page, original, committed } = scope(() => Promise.resolve());
    const url = 'https://api.github.com/graphql';
    const init = { method: 'POST', body: commitBody('Update Post “a”') };
    expect(await (await page.fetch(url, init)).text()).toBe('passed on');
    expect(original).toHaveBeenCalledWith(url, init);
    expect(committed).toHaveBeenCalledExactlyOnceWith(false);
    await page.fetch('/_shell/build.json');
    expect(original).toHaveBeenCalledTimes(2);
    expect(committed).toHaveBeenCalledOnce();
  });
});
