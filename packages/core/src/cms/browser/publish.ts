// Publish Changes (CP-0019, CP-0020; Writer and CMS tab, Publish from the live branch). The editor
// saves to main with [skip ci], and the site is built from the branch live. Publishing makes one
// empty commit, "Publish changes", on main's newest commit and moves live there, with the writer's
// own GitHub token, so the repository needs no workflow: the Deploy to Cloudflare button leaves
// workflow files out of its copy (F-DEPLOY, 23 Dec 2026). The empty commit is what Workers Builds
// builds: the last save's own commit carries [skip ci], which it would skip.
//
// live therefore holds main's commits plus empty ones: Publish changes commits, and the rebuild
// commits of scheduled posts. Only empty commits are left behind when live moves. Anything else on
// live that main lacks stops the publish, so no work is ever overwritten.

/** The branch a site is built from once Publish Changes is set up; a site in a folder of a larger
 * repository has its own, such as live-sites-blog (build-info.ts, liveBranch). */
export const LIVE = 'live';
export const PUBLISH_MESSAGE = 'Publish changes';

const API = 'https://api.github.com';

/** Why a publish stopped, in words for the writer, and GitHub's status when it refused. */
export class PublishError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

interface Commit {
  sha: string;
  tree: string;
  parents: string[];
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};

/** A field that must be there: a missing one stops the publish rather than skip a check. */
function string(value: unknown): string {
  if (typeof value !== 'string' || value === '') throw incomplete();
  return value;
}
const incomplete = () =>
  new PublishError("GitHub's answer was incomplete. Press Publish Changes again.");

const shaOf = (value: unknown): string => string(record(value).sha);

/** A commit as the compare endpoint lists it, with its Git data under `commit`. */
const listed = (value: unknown): Commit => ({
  sha: shaOf(value),
  tree: shaOf(record(record(value).commit).tree),
  parents: ((record(value).parents ?? []) as unknown[]).map(shaOf),
});

/** GitHub's REST API for one repository: the JSON answer, or null for a 404 the caller allows. */
function github(repo: string, token: string, fetcher: typeof fetch) {
  return async (
    path: string,
    {
      method = 'GET',
      body,
      missing = false,
    }: { method?: string; body?: object; missing?: boolean } = {},
  ): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetcher(`${API}/repos/${repo}/${path}`, {
        method,
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new PublishError("GitHub didn't answer. Press Publish Changes again in a minute.");
    }
    if (missing && response.status === 404) return null;
    if (!response.ok)
      throw new PublishError(
        response.status === 401
          ? 'GitHub ended your sign-in. Sign in to the editor again, then press Publish Changes.'
          : `GitHub refused to publish (${String(response.status)}). Press Publish Changes again in a minute.`,
        response.status,
      );
    return response.json();
  };
}

/** The branch the editor saves to, and the one the site is built from. */
export interface Branches {
  branch: string;
  live: string;
  /**
   * The site is still built from `branch`, so the commit goes there too. Whichever of the two
   * Cloudflare builds then holds it, also just after the writer has switched to live.
   */
  both?: boolean;
}

/**
 * Puts everything on `branch` live and answers the new commit on `live`. With nothing saved since
 * the last publish, live is built again as it is. Throws PublishError, leaving live where it was.
 * With `both`, `branch` itself is moved to the commit first.
 */
export async function publishLive(
  repo: string,
  { branch, live: target, both = false }: Branches,
  token: string,
  fetcher: typeof fetch = (...args) => fetch(...args),
): Promise<string> {
  const ask = github(repo, token, fetcher);
  const headOf = async (name: string, missing = false): Promise<string | null> => {
    const ref = await ask(`git/ref/heads/${encodeURIComponent(name)}`, { missing });
    return ref === null ? null : shaOf(record(ref).object);
  };
  const treeOf = async (sha: string): Promise<string> =>
    shaOf(record(await ask(`git/commits/${sha}`)).tree);

  const head = string(await headOf(branch));
  const live = await headOf(target, true);
  let base = head;
  let force = false;
  if (live !== null) {
    // What live holds that the branch doesn't; behind_by is what the branch holds that live doesn't.
    const compared = record(await ask(`compare/${head}...${live}`));
    const ahead = compared.ahead_by;
    const behind = compared.behind_by;
    if (typeof ahead !== 'number' || typeof behind !== 'number') throw incomplete();
    if (behind === 0 && !both) base = live;
    else if (ahead !== 0) {
      const commits = ((compared.commits ?? []) as unknown[]).map(listed);
      // The count must match, so a partial list never passes.
      if (commits.length !== ahead)
        throw new PublishError(
          `GitHub didn't list every commit on ${target}. Press Publish Changes again.`,
        );
      const trees = new Map(commits.map((commit) => [commit.sha, commit.tree]));
      const common = listed(compared.merge_base_commit);
      trees.set(common.sha, common.tree);
      for (const commit of commits) {
        const parent = string(commit.parents[0]);
        if (commit.tree !== (trees.get(parent) ?? (await treeOf(parent))))
          throw new PublishError(
            `The branch ${target} holds a change ${branch} doesn't (${commit.sha.slice(0, 7)}). Move it to ${branch} on GitHub, then publish again.`,
          );
      }
      force = true;
    }
  }
  const commit = shaOf(
    await ask('git/commits', {
      method: 'POST',
      body: { message: PUBLISH_MESSAGE, tree: await treeOf(base), parents: [base] },
    }),
  );
  if (both) {
    // Never forced: GitHub refuses it if something was saved meanwhile, and nothing is lost.
    if ((await headOf(branch)) !== head)
      throw new PublishError(`${branch} changed while publishing. Press Publish Changes again.`);
    await ask(`git/refs/heads/${encodeURIComponent(branch)}`, {
      method: 'PATCH',
      body: { sha: commit, force: false },
    });
  }
  if (live === null) {
    await ask('git/refs', { method: 'POST', body: { ref: `refs/heads/${target}`, sha: commit } });
  } else {
    // Move live only from the commit checked above.
    if ((await headOf(target)) !== live)
      throw new PublishError(`${target} changed while publishing. Press Publish Changes again.`);
    await ask(`git/refs/heads/${encodeURIComponent(target)}`, {
      method: 'PATCH',
      body: { sha: commit, force },
    });
  }
  return commit;
}

/**
 * Makes `target` at `branch`'s newest commit when the repository has no such branch, so Cloudflare
 * offers it as the production branch. One that exists stays where it is.
 */
export async function makeLive(
  repo: string,
  { branch, live: target }: Branches,
  token: string,
  fetcher: typeof fetch = (...args) => fetch(...args),
): Promise<void> {
  const ask = github(repo, token, fetcher);
  const path = (name: string) => `git/ref/heads/${encodeURIComponent(name)}`;
  if ((await ask(path(target), { missing: true })) !== null) return;
  const head = shaOf(record(await ask(path(branch))).object);
  await ask('git/refs', { method: 'POST', body: { ref: `refs/heads/${target}`, sha: head } });
}

const HEADLINE = '"message":{"headline":"';

/**
 * Whether a request is the editor committing to GitHub, and if so whether the commit is marked
 * [skip ci]: Save marks it, Save and Publish doesn't (Sveltia 5.8.0). Files travel as base64, so
 * the headline can't be found inside one. Null for any other request.
 */
export function commitWaits(url: string, body: unknown): boolean | null {
  if (url !== `${API}/graphql` || typeof body !== 'string') return null;
  if (!body.includes('createCommitOnBranch(')) return null;
  const at = body.lastIndexOf(HEADLINE);
  return at === -1 ? null : body.startsWith('[skip ci]', at + HEADLINE.length);
}

/** The same commit marked [skip ci], so that a site built from the branch it goes to doesn't build it. */
export function markCommit(body: string): string {
  const at = body.lastIndexOf(HEADLINE) + HEADLINE.length;
  return `${body.slice(0, at)}[skip ci] ${body.slice(at)}`;
}

/** Whether a request is Sveltia's Publish Changes, a repository_dispatch event for a workflow. */
export function isPublishEvent(repo: string, url: string, body: unknown): boolean {
  return (
    url.toLowerCase() === `${API}/repos/${repo}/dispatches`.toLowerCase() &&
    typeof body === 'string' &&
    body.includes('"sveltia-cms-publish"')
  );
}

/**
 * Sveltia has no hook for its Publish Changes button, so the page's fetch answers that one request:
 * `publish` moves live, and Sveltia sees the 204 GitHub would have sent, or the failure. Every other
 * request goes through untouched, except that while `markAll` says so every commit of the editor's
 * is marked: Sveltia leaves a deletion and Save and Publish unmarked, and a site still built from main
 * would build it, with every save that waits. `committed` hears whether Sveltia had marked it.
 */
export function answerPublish(
  scope: { fetch: typeof fetch },
  repo: string,
  hooks: {
    publish: () => Promise<void>;
    committed: (waits: boolean) => void;
    markAll?: () => boolean;
  },
): void {
  const original = scope.fetch.bind(scope);
  scope.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (init?.method === 'POST') {
      if (isPublishEvent(repo, url, init.body)) {
        try {
          await hooks.publish();
          return new Response(null, { status: 204 });
        } catch (error) {
          const { status, message } =
            error instanceof PublishError ? error : new PublishError(String(error));
          return Response.json({ message }, { status: status >= 400 ? status : 409 });
        }
      }
      const waits = commitWaits(url, init.body);
      if (waits !== null) hooks.committed(waits);
      if (waits === false && hooks.markAll?.() === true)
        return original(input, { ...init, body: markCommit(init.body as string) });
    }
    return original(input, init);
  };
}
