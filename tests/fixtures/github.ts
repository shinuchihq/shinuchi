// A GitHub that lives in memory, for the Blocks page's tests (CP-0008): one branch of immutable
// files, moved only by a commit made on its newest one. It answers just the requests the page
// makes and refuses any other, so a new request can't slip into a test unseen.
import { createHash } from 'node:crypto';

export interface Answer {
  status: number;
  body: string;
}

export interface Commit {
  oid: string;
  message: string;
  files: Map<string, string>;
}

const oidOf = (text: string): string => createHash('sha1').update(text).digest('hex');
const json = (value: unknown, status = 200): Answer => ({ status, body: JSON.stringify(value) });

export class FakeGitHub {
  readonly repo: string;
  readonly branch: string;
  readonly token: string;
  commits: Commit[] = [];
  /** The gallery's files, by path, or null while it isn't open. */
  gallery: Map<string, string> | null = null;
  /** Every request, as `GET repos/…` or `query` or `mutation`. */
  asked: string[] = [];
  /** How many came with a token GitHub no longer takes. */
  refused = 0;

  /** Faults, each set by a test. */
  truncateTree = false;
  /** How many commits behind the files asked for by the branch's name are. */
  treeBehind = 0;
  truncateBlob: string | null = null;
  missingBlobs = false;
  /** `lost`: the next commit is made, but its answer never arrives. `drop`: neither. */
  next: 'lost' | 'drop' | 'refuse' | null = null;
  readsFail = false;

  constructor(
    files: Record<string, string>,
    options: { repo: string; branch: string; token: string },
  ) {
    this.repo = options.repo;
    this.branch = options.branch;
    this.token = options.token;
    this.push('start', new Map(Object.entries(files)));
  }

  get head(): Commit {
    const last = this.commits.at(-1);
    if (last === undefined) throw new Error('no commits');
    return last;
  }

  push(message: string, files: Map<string, string>): void {
    const oid = oidOf(`${String(this.commits.length)}${message}${JSON.stringify([...files])}`);
    this.commits.push({ oid, message, files });
  }

  /** Someone else's save. */
  write(path: string, text: string | null): void {
    const files = new Map(this.head.files);
    if (text === null) files.delete(path);
    else files.set(path, text);
    this.push(`elsewhere: ${path}`, files);
  }

  /** Answers a request, or null when the network fails. */
  answer(request: {
    method: string;
    url: string;
    authorization: string | null;
    body: string | null;
  }): Answer | null {
    const path = request.url.replace('https://api.github.com/', '');
    const asked = path === 'graphql' ? /"query":"(\w+)/.exec(request.body ?? '')?.[1] : undefined;
    this.asked.push(asked ?? `${request.method} ${path}`);
    if (request.authorization !== `Bearer ${this.token}`) {
      this.refused++;
      return json({ message: 'Bad credentials' }, 401);
    }
    const inGallery = /^repos\/shinuchihq\/gallery\/contents\/(.+)$/.exec(path)?.[1];
    if (inGallery !== undefined) {
      const text = this.gallery?.get(decodeURIComponent(inGallery));
      return text === undefined ? json({ message: 'Not Found' }, 404) : { status: 200, body: text };
    }
    if (this.readsFail && asked !== 'mutation') return null;
    if (
      request.method === 'GET' &&
      path === `repos/${this.repo}/git/ref/heads/${encodeURIComponent(this.branch)}`
    )
      return json({ object: { sha: this.head.oid } });
    const tree = /^repos\/(.+)\/git\/trees\/([^/?]+)\?recursive=1$/.exec(path);
    if (request.method === 'GET' && tree?.[1] === this.repo) {
      const at = decodeURIComponent(tree[2] ?? '');
      const byBranch = at === this.branch;
      const commit = byBranch
        ? (this.commits.at(-1 - this.treeBehind) ?? this.head)
        : this.commits.find((c) => c.oid === at);
      if (commit === undefined) return json({ message: 'Not Found' }, 404);
      return json({
        sha: commit.oid,
        truncated: this.truncateTree,
        tree: [...commit.files].map(([name, text]) => ({
          path: name,
          mode: text.startsWith('symlink:') ? '120000' : '100644',
          type: 'blob',
          sha: oidOf(text),
        })),
      });
    }
    const blob = /^repos\/(.+)\/git\/blobs\/([0-9a-f]{40})$/.exec(path);
    if (request.method === 'GET' && blob?.[1] === this.repo) {
      const text = this.known().get(blob[2] ?? '');
      return text === undefined ? json({ message: 'Not Found' }, 404) : { status: 200, body: text };
    }
    if (request.method === 'POST' && path === 'graphql')
      return asked === 'mutation'
        ? this.commit(request.body ?? '')
        : this.blobs(request.body ?? '');
    throw new Error(`The fake GitHub doesn't know ${request.method} ${path}`);
  }

  private known(): Map<string, string> {
    return new Map(
      this.commits.flatMap((c) =>
        [...c.files.values()].map((text) => [oidOf(text), text] as const),
      ),
    );
  }

  private blobs(body: string): Answer {
    const { query } = JSON.parse(body) as { query: string };
    const known = this.known();
    const repository = Object.fromEntries(
      [...query.matchAll(/(f\d+): object\(oid: "([0-9a-f]+)"\)/g)].map(
        ([, name = '', oid = '']) => {
          const text = known.get(oid);
          return [
            name,
            text === undefined || this.missingBlobs
              ? null
              : text === this.truncateBlob
                ? { text: text.slice(0, 20), isTruncated: true }
                : { text, isTruncated: false },
          ];
        },
      ),
    );
    return json({ data: { repository } });
  }

  private commit(body: string): Answer | null {
    const { variables } = JSON.parse(body) as {
      variables: {
        input: {
          branch: { repositoryNameWithOwner: string; branchName: string };
          message: { headline: string };
          expectedHeadOid: string;
          fileChanges: {
            additions?: { path: string; contents: string }[];
            deletions?: { path: string }[];
          };
        };
      };
    };
    const { input } = variables;
    const fault = this.next;
    this.next = null;
    if (fault === 'drop') return null;
    if (fault === 'refuse') return json({ message: 'Resource not accessible by integration' }, 403);
    if (
      input.branch.repositoryNameWithOwner !== this.repo ||
      input.branch.branchName !== this.branch
    )
      throw new Error('a commit to another branch');
    if (input.expectedHeadOid !== this.head.oid)
      return json({
        data: { createCommitOnBranch: null },
        errors: [
          { type: 'STALE_DATA', message: `Expected branch to point to "${input.expectedHeadOid}"` },
        ],
      });
    const files = new Map(this.head.files);
    for (const { path } of input.fileChanges.deletions ?? []) {
      if (!files.delete(path))
        return json({
          data: null,
          errors: [{ message: `A path was requested for deletion which does not exist: ${path}` }],
        });
    }
    for (const { path, contents } of input.fileChanges.additions ?? [])
      files.set(path, Buffer.from(contents, 'base64').toString('utf8'));
    this.push(input.message.headline, files);
    return fault === 'lost'
      ? null
      : json({ data: { createCommitOnBranch: { commit: { oid: this.head.oid } } } });
  }
}
