// The writer's repository, as the Blocks page (CP-0008, §9) and the Design screen (CP-0023) read and
// change it. Everything is read
// at one commit of the branch the editor saves to, with the writer's own GitHub token, and a change
// is one commit that GitHub makes only if the branch still stands at that commit
// (https://docs.github.com/en/graphql/reference/commits, expectedHeadOid). So what the writer
// checked is what is saved, and nothing saved meanwhile is overwritten. Browser-safe.
const API = 'https://api.github.com';
/** Files asked for in one request. GitHub ends a request after 10 seconds. */
const BATCH = 50;
/**
 * Requests at once: GitHub allows 100 in all, and the editor makes its own beside these
 * (docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api, read
 * 31 Dec 2026).
 */
const AT_ONCE = 4;

export class RepositoryError extends Error {}
/** Nobody can say yet whether the change was saved, so it must not be sent again. */
export class UnsureError extends RepositoryError {}

export interface Snapshot {
  head: string;
  /** The files the page may change, each file's text by its path in the repository. */
  files: Map<string, string>;
  /** The files it only reads. */
  content: Map<string, string>;
}

export interface Change {
  path: string;
  /** The file's new text, or null to delete it. */
  source: string | null;
  message: string;
}

export interface Repository {
  read(): Promise<Snapshot>;
  /**
   * The repository as it stands with the change saved, or `changed`: the branch moved since the
   * snapshot, so nothing was saved and the caller must read again. Throws RepositoryError when
   * nothing was saved for another reason, and UnsureError when nobody can say.
   */
  save(change: Change, seen: Snapshot): Promise<Snapshot | 'changed'>;
}

const SIGN_IN = 'GitHub ended your sign-in. Sign in to the editor again, then open this page.';
const NO_ANSWER = "GitHub didn't answer. Try again in a minute.";
const PARTIAL =
  'GitHub sent only part of your repository, so nothing can be checked. Nothing was changed. Try again in a minute.';

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
const text = (value: unknown): string => {
  if (typeof value !== 'string' || value === '') throw new RepositoryError(PARTIAL);
  return value;
};

function base64(source: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(source)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const blocksAndContent = (path: string): 'files' | 'content' | null =>
  /^src\/blocks\/[^/]+\/[^/]+\.block\.html$/.test(path)
    ? 'files'
    : /^src\/content\/(?:posts\/[^/]+\/index|pages\/[^/]+)\.md$/.test(path)
      ? 'content'
      : null;

export function githubRepository(options: {
  repo: string;
  branch: string;
  /** The site's folder in its repository, such as `sites/blog/`, or ''. */
  folder: string;
  token: string;
  /** Which files to read, by their path in the site's folder; the Blocks page's by default. */
  sort?: (path: string) => 'files' | 'content' | null;
  fetcher?: typeof fetch;
}): Repository {
  const { repo, branch, folder, token, sort = blocksAndContent } = options;
  const fetcher: typeof fetch = options.fetcher ?? ((...args) => fetch(...args));
  /** Blobs never change, so one read this visit stays right. */
  const known = new Map<string, string>();

  const request = async (path: string, accept: string, body?: object): Promise<Response> => {
    let response: Response;
    try {
      response = await fetcher(`${API}/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        cache: 'no-store',
        headers: { Accept: accept, Authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new RepositoryError(NO_ANSWER);
    }
    if (response.status === 401) throw new RepositoryError(SIGN_IN);
    if (!response.ok)
      throw new RepositoryError(
        `GitHub refused to answer (${String(response.status)}). Check that you can save to ${repo}, then try again.`,
      );
    return response;
  };

  const ask = async (path: string, body?: object): Promise<Record<string, unknown>> => {
    const response = await request(path, 'application/vnd.github+json', body);
    try {
      return record(await response.json());
    } catch {
      throw new RepositoryError(NO_ANSWER);
    }
  };

  const headOf = async (): Promise<string> =>
    text(
      record((await ask(`repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`)).object).sha,
    );

  /** A file of up to 100 MB (https://docs.github.com/en/rest/git/blobs#get-a-blob). */
  const readWhole = async (oid: string): Promise<string> => {
    const response = await request(
      `repos/${repo}/git/blobs/${oid}`,
      'application/vnd.github.raw+json',
    );
    try {
      return await response.text();
    } catch {
      throw new RepositoryError(NO_ANSWER);
    }
  };

  const readBlobs = async (oids: readonly string[]): Promise<void> => {
    const [owner = '', name = ''] = repo.split('/');
    const batches: string[][] = [];
    for (let i = 0; i < oids.length; i += BATCH) batches.push(oids.slice(i, i + BATCH));
    const readBatch = async (batch: readonly string[]): Promise<void> => {
      const fields = batch
        .map(
          (oid, i) => `f${String(i)}: object(oid: "${oid}") { ... on Blob { text isTruncated } }`,
        )
        .join('\n');
      const answer = await ask('graphql', {
        query: `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
        variables: { owner, name },
      });
      const found = record(record(answer.data).repository);
      for (const [i, oid] of batch.entries()) {
        const blob = record(found[`f${String(i)}`]);
        // GraphQL cuts a long file short, which could hide a use, so that one is asked for whole.
        if (typeof blob.text === 'string' && blob.isTruncated === false) known.set(oid, blob.text);
        else if (blob.isTruncated === true) known.set(oid, await readWhole(oid));
        else throw new RepositoryError(PARTIAL);
      }
    };
    const left = batches.values();
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (const batch of left) await readBatch(batch);
      }),
    );
  };

  const treeAt = (at: string): Promise<Record<string, unknown>> =>
    ask(`repos/${repo}/git/trees/${encodeURIComponent(at)}?recursive=1`);

  const read = async (): Promise<Snapshot> => {
    // Both at once, for speed. The branch's files count only when GitHub says they are this very
    // commit's; if it doesn't, or the branch moved in between, they are asked for by the commit.
    const [head, newest] = await Promise.all([headOf(), treeAt(branch).catch(() => null)]);
    const tree = newest?.sha === head ? newest : await treeAt(head);
    if (tree.truncated !== false || !Array.isArray(tree.tree)) throw new RepositoryError(PARTIAL);
    const files = new Map<string, string>();
    const content = new Map<string, string>();
    const wanted: { path: string; oid: string; into: Map<string, string> }[] = [];
    for (const entry of (tree.tree as unknown[]).map(record)) {
      const { path, sha, type, mode } = entry;
      if (type !== 'blob' || typeof path !== 'string' || !path.startsWith(folder)) continue;
      if (mode === '120000') continue; // a link, which the build doesn't follow either
      const kind = sort(path.slice(folder.length));
      const into = kind === 'files' ? files : content;
      if (kind !== null && typeof sha === 'string' && /^[0-9a-f]{40,64}$/.test(sha))
        wanted.push({ path, oid: sha, into });
    }
    await readBlobs([...new Set(wanted.map((f) => f.oid))].filter((oid) => !known.has(oid)));
    for (const { path, oid, into } of wanted) into.set(path, known.get(oid) ?? '');
    return { head, files, content };
  };

  const save = async (change: Change, seen: Snapshot): Promise<Snapshot | 'changed'> => {
    let failure: RepositoryError;
    try {
      const answer = await ask('graphql', {
        query:
          'mutation ($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }',
        variables: {
          input: {
            branch: { repositoryNameWithOwner: repo, branchName: branch },
            message: { headline: change.message },
            expectedHeadOid: seen.head,
            fileChanges:
              change.source === null
                ? { deletions: [{ path: change.path }] }
                : { additions: [{ path: change.path, contents: base64(change.source) }] },
          },
        },
      });
      const commit = record(record(record(answer.data).createCommitOnBranch).commit);
      if (typeof commit.oid === 'string') {
        // Not read back: GitHub may answer the next read from before the save.
        const files = new Map(seen.files);
        if (change.source === null) files.delete(change.path);
        else files.set(change.path, change.source);
        return { ...seen, head: commit.oid, files };
      }
      const said = record((Array.isArray(answer.errors) ? answer.errors : [])[0]).message;
      failure = new RepositoryError(
        `GitHub didn't save it${typeof said === 'string' ? `: ${said.slice(0, 200)}` : '. Try again in a minute.'}`,
      );
    } catch (error) {
      if (!(error instanceof RepositoryError) || error.message === SIGN_IN) throw error;
      failure = error;
    }
    // No commit came back. The answer may have been lost after GitHub saved, so look before saying
    // anything, and never send it twice.
    let now: Snapshot;
    try {
      now = await read();
    } catch {
      throw new UnsureError(
        "GitHub didn't say whether it saved this. Reload this page in a minute to see.",
      );
    }
    if (now.head === seen.head) throw failure;
    return (now.files.get(change.path) ?? null) === change.source ? now : 'changed';
  };

  return { read, save };
}
