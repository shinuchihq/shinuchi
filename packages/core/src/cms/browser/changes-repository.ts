// The writer's repository, as the Changes page reads and undoes it (CP-0028): what readers have, what
// is saved, and one commit that gives some files the version readers have. Git already holds both
// versions, so no file is downloaded or sent, only its hash (docs.github.com/en/rest/git/trees, read
// 1 Jan 2027).
import { placeOf, readTree, withPut, type Item, type Put, type Tree } from './changes-list.js';
import { PUBLISH_MESSAGE } from './publish.js';

const API = 'https://api.github.com';
/** Things asked about in one request. GitHub ends a request after 10 seconds. */
const BATCH = 25;

export class ChangesError extends Error {}
/** Nobody can say yet whether it was undone, so it must not be sent again. */
export class UnsureError extends ChangesError {}

const SIGN_IN = 'GitHub ended your sign-in. Sign in to the editor again, then open this page.';
const NO_ANSWER = 'GitHub didn’t answer. Reload this page in a minute.';
const PARTIAL =
  'GitHub sent only part of what this page needs, so it can’t show your changes. Nothing was changed. Reload this page in a minute.';
const NO_LIVE =
  'This page can’t tell what’s on your site now. Press Publish Changes once, and it can from then on.';

interface Commit {
  oid: string;
  tree: string;
}

/** What readers have and what is saved, at one moment. */
export interface Seen {
  live: Commit;
  saved: Commit;
  /** The files of each, by their path in the site's folder. */
  liveTree: Tree;
  savedTree: Tree;
}

/** The live build, as /_shell/build.json tells it. */
export interface Build {
  commit: string | null;
  branch: string | null;
}

export interface Details {
  /** The text of each hash asked for. */
  texts: Map<string, string>;
  /** Who saved each path last, and when. */
  saves: Map<string, { at: Date; name: string; login: string | null }>;
}

export interface ChangesRepository {
  read(build: Build): Promise<Seen>;
  /** `shas` are of texts, and `paths` in the site's folder. */
  details(seen: Seen, shas: readonly string[], paths: readonly string[]): Promise<Details>;
  /**
   * One commit on what was seen, or `changed` when something was saved or published since, and then
   * nothing is undone.
   */
  put(seen: Seen, puts: readonly Put[], message: string): Promise<Seen | 'changed'>;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
const text = (value: unknown): string => {
  if (typeof value !== 'string' || value === '') throw new ChangesError(PARTIAL);
  return value;
};

export function changesRepository(options: {
  repo: string;
  /** The branch the editor saves to. */
  branch: string;
  /** The branch the site publishes from. */
  live: string;
  /** The site's folder in its repository, such as `sites/blog/`, or ''. */
  folder: string;
  token: string;
  fetcher?: typeof fetch;
}): ChangesRepository {
  const { repo, branch, live, folder, token } = options;
  const fetcher: typeof fetch = options.fetcher ?? ((...args) => fetch(...args));
  const [owner = '', name = ''] = repo.split('/');
  /** Trees and texts never change, so one read this visit stays right. */
  const trees = new Map<string, Tree>();
  const known = new Map<string, string>();
  let build: Build = { commit: null, branch: null };

  const send = async (path: string, method: string, body?: object): Promise<Response> => {
    try {
      return await fetcher(`${API}/${path}`, {
        method,
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ChangesError(NO_ANSWER);
    }
  };
  const json = async (response: Response): Promise<Record<string, unknown>> => {
    if (response.status === 401) throw new ChangesError(SIGN_IN);
    if (!response.ok)
      throw new ChangesError(
        `GitHub refused (${String(response.status)}), so nothing was changed. Check that you can save to ${repo}, then reload this page.`,
      );
    try {
      return record(await response.json());
    } catch {
      throw new ChangesError(NO_ANSWER);
    }
  };
  const ask = async (path: string, method = 'GET', body?: object) =>
    json(await send(path, method, body));

  const query = async (
    declared: string,
    fields: string,
    variables: Record<string, string> = {},
  ): Promise<Record<string, unknown>> => {
    const answer = await ask('graphql', 'POST', {
      query: `query ($owner: String!, $name: String!${declared}) { repository(owner: $owner, name: $name) { ${fields} } }`,
      variables: { owner, name, ...variables },
    });
    return record(record(answer.data).repository);
  };

  const COMMIT = '... on Commit { oid committedDate messageHeadline tree { oid } }';
  /** Both branches and the live build's commit, in one answer, so they are of one moment. */
  const heads = async (): Promise<{ live: Commit; saved: Commit }> => {
    const built = build.commit;
    const found = await query(
      `, $saved: String!, $live: String!${built === null ? '' : ', $built: String!'}`,
      `saved: ref(qualifiedName: $saved) { target { ${COMMIT} } } live: ref(qualifiedName: $live) { target { ${COMMIT} } }${
        built === null ? '' : ` built: object(expression: $built) { ${COMMIT} }`
      }`,
      {
        saved: `refs/heads/${branch}`,
        live: `refs/heads/${live}`,
        ...(built === null ? {} : { built }),
      },
    );
    const commit = (value: unknown): Commit => {
      const { oid, tree } = record(value);
      return { oid: text(oid), tree: text(record(tree).oid) };
    };
    const [onSaved, onLive] = [record(found.saved).target, record(found.live).target];
    const saved = commit(onSaved);
    if (build.branch === live) {
      if (onLive === undefined) throw new ChangesError(NO_LIVE);
      return { live: commit(onLive), saved };
    }
    // Still built from the branch the editor saves to (D48). A publish puts one commit on both
    // branches, so live is newer than the build only while that publish is on its way. One the editor
    // made before the first publish isn't a publish, and may hold saves that wait.
    const { committedDate: builtAt } = record(found.built);
    const { committedDate: liveAt, messageHeadline } = record(onLive);
    if (typeof builtAt !== 'string') throw new ChangesError(NO_LIVE);
    const published =
      messageHeadline === PUBLISH_MESSAGE &&
      typeof liveAt === 'string' &&
      Date.parse(liveAt) > Date.parse(builtAt);
    return { live: commit(published ? onLive : found.built), saved };
  };

  const treeOf = async (oid: string): Promise<Tree> => {
    const tree =
      trees.get(oid) ??
      readTree(await ask(`repos/${repo}/git/trees/${oid}?recursive=1`), folder) ??
      undefined;
    if (tree === undefined)
      throw new ChangesError(
        'Your repository has too many files for GitHub to list at once, so this page can’t show your changes.',
      );
    trees.set(oid, tree);
    return tree;
  };

  const read = async (now: Build): Promise<Seen> => {
    build = now;
    const at = await heads();
    const [liveTree, savedTree] = await Promise.all([treeOf(at.live.tree), treeOf(at.saved.tree)]);
    return { ...at, liveTree, savedTree };
  };

  /** A text GraphQL cut short, whole (docs.github.com/en/rest/git/blobs#get-a-blob). */
  const whole = async (oid: string): Promise<string> => {
    const { content } = await ask(`repos/${repo}/git/blobs/${oid}`);
    const binary = atob(text(content).replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  };

  const inBatches = <T>(things: readonly T[], each: (batch: readonly T[]) => Promise<void>) =>
    Promise.all(
      Array.from({ length: Math.ceil(things.length / BATCH) }, (_, i) =>
        each(things.slice(i * BATCH, (i + 1) * BATCH)),
      ),
    );

  const details: ChangesRepository['details'] = async (seen, shas, paths) => {
    const saves: Details['saves'] = new Map();
    const wanted = [...new Set(shas)].filter((oid) => !known.has(oid));
    const readTexts = async (batch: readonly string[]): Promise<void> => {
      const found = await query(
        '',
        batch
          .map(
            (oid, i) =>
              `f${String(i)}: object(oid: ${JSON.stringify(oid)}) { ... on Blob { text isTruncated } }`,
          )
          .join(' '),
      );
      for (const [i, oid] of batch.entries()) {
        const blob = record(found[`f${String(i)}`]);
        if (blob.isTruncated === true) known.set(oid, await whole(oid));
        else if (typeof blob.text === 'string') known.set(oid, blob.text);
        else throw new ChangesError(PARTIAL);
      }
    };
    const readSaves = async (batch: readonly string[]): Promise<void> => {
      const found = await query(
        ', $at: GitObjectID!',
        `object(oid: $at) { ... on Commit { ${batch
          .map(
            (path, i) =>
              `h${String(i)}: history(first: 1, path: ${JSON.stringify(folder + path)}) { nodes { committedDate author { name user { login } } } }`,
          )
          .join(' ')} } }`,
        { at: seen.saved.oid },
      );
      const commit = record(found.object);
      for (const [i, path] of batch.entries()) {
        const { nodes } = record(commit[`h${String(i)}`]);
        const last = record(Array.isArray(nodes) ? nodes[0] : null);
        const at = new Date(String(last.committedDate));
        if (Number.isNaN(at.getTime())) continue;
        const author = record(last.author);
        const { login } = record(author.user);
        saves.set(path, {
          at,
          name: typeof author.name === 'string' ? author.name : '',
          login: typeof login === 'string' ? login : null,
        });
      }
    };
    await Promise.all([
      inBatches(wanted, readTexts),
      // The times are a help, so the page does without them when GitHub won't say.
      inBatches(paths, readSaves).catch(() => undefined),
    ]);
    return { texts: known, saves };
  };

  const put: ChangesRepository['put'] = async (seen, puts, message) => {
    // What was published meanwhile would otherwise be undone to the version before it.
    const now = await heads();
    if (now.saved.oid !== seen.saved.oid || now.live.tree !== seen.live.tree) return 'changed';
    const tree = text(
      (
        await ask(`repos/${repo}/git/trees`, 'POST', {
          base_tree: seen.saved.tree,
          tree: puts.map((file) => ({ ...file, path: folder + file.path })),
        })
      ).sha,
    );
    const commit = text(
      (
        await ask(`repos/${repo}/git/commits`, 'POST', {
          message,
          tree,
          parents: [seen.saved.oid],
        })
      ).sha,
    );
    const savedTree = withPut(seen.savedTree, puts);
    trees.set(tree, savedTree);
    const done: Seen = { ...seen, saved: { oid: commit, tree }, savedTree };
    // Never forced: GitHub refuses it when something was saved meanwhile, and nothing is lost
    // (docs.github.com/en/rest/git/refs, read 1 Jan 2027).
    const ref = `heads/${encodeURIComponent(branch)}`;
    let failure: unknown;
    try {
      const response = await send(`repos/${repo}/git/refs/${ref}`, 'PATCH', {
        sha: commit,
        force: false,
      });
      if (response.ok) return done;
      await json(response);
    } catch (error) {
      failure = error;
    }
    // The answer may have been lost after GitHub moved the branch, so look before saying anything.
    let head: unknown;
    try {
      head = record((await ask(`repos/${repo}/git/ref/${ref}`)).object).sha;
    } catch {
      throw new UnsureError(
        'GitHub didn’t say whether it was undone. Reload this page in a minute to see.',
      );
    }
    if (head === commit) return done;
    if (head !== seen.saved.oid) return 'changed';
    throw failure as ChangesError;
  };

  return { read, details, put };
}

/** The path that says when a thing was last saved: a post's folder, or its one file. */
export const savedAt = (item: Item): string | null => {
  if (item.kind === 'other') return null;
  const folder = `src/content/posts/${item.name}`;
  if (item.kind === 'post' && item.paths.some((path) => path.startsWith(`${folder}/`)))
    return folder;
  return item.paths.find((path) => placeOf(path).name === item.name) ?? null;
};
