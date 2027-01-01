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
  at: string;
  by: string;
}

const oidOf = (text: string): string => createHash('sha1').update(text).digest('hex');
/** A tree's hash names its files, whatever commit holds them, as Git's does. */
const treeOid = (files: Map<string, string>): string => oidOf(JSON.stringify([...files].sort()));
const json = (value: unknown, status = 200): Answer => ({ status, body: JSON.stringify(value) });

export class FakeGitHub {
  readonly repo: string;
  readonly branch: string;
  readonly token: string;
  commits: Commit[] = [];
  /** What the site publishes from, or null for a repository without that branch (CP-0028). */
  live: Commit | null = null;
  /** Trees and commits made but on no branch yet, by their hash. */
  private made = new Map<string, Map<string, string>>();
  private loose = new Map<string, Commit>();
  /** When the next commit is made, and by whom. */
  now = new Date('2027-01-01T09:00:00Z');
  author = 'ada';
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
    this.commits.push({ oid, message, files, at: this.now.toISOString(), by: this.author });
  }

  /** How many commits were on the branch when it was last published. */
  private published = 0;

  /** What Publish Changes does on a site built from live: an empty commit there. */
  publish(): void {
    this.published = this.commits.length;
    const { files } = this.head;
    const oid = oidOf(`live${this.head.oid}${String(this.now.getTime())}`);
    this.live = { oid, message: 'Publish changes', files, at: this.now.toISOString(), by: 'ada' };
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
        : ([...this.commits, this.live].find((c) => c?.oid === at) ??
          [...this.commits, this.live]
            .map((c) => c && { oid: treeOid(c.files), files: c.files })
            .find((t) => t?.oid === at));
      if (!commit) return json({ message: 'Not Found' }, 404);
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
    if (path === `repos/${this.repo}/git/trees` && request.method === 'POST')
      return this.makeTree(request.body ?? '');
    if (path === `repos/${this.repo}/git/commits` && request.method === 'POST')
      return this.makeCommit(request.body ?? '');
    if (
      path === `repos/${this.repo}/git/refs/heads/${encodeURIComponent(this.branch)}` &&
      request.method === 'PATCH'
    )
      return this.move(request.body ?? '');
    if (
      request.method === 'GET' &&
      path === `repos/${this.repo}/compare/${this.live?.oid.slice(0, 12) ?? ''}...${this.branch}`
    )
      return this.compare();
    if (request.method === 'POST' && path === 'graphql' && /qualifiedName/.test(request.body ?? ''))
      return this.heads(request.body ?? '');
    if (request.method === 'POST' && path === 'graphql' && /history\(/.test(request.body ?? ''))
      return this.saves(request.body ?? '');
    if (request.method === 'POST' && path === 'graphql')
      return asked === 'mutation'
        ? this.commit(request.body ?? '')
        : this.blobs(request.body ?? '');
    throw new Error(`The fake GitHub doesn't know ${request.method} ${path}`);
  }

  /** The commits saved since the last publish. */
  private compare(): Answer {
    const listed = (c: Commit | null) =>
      c && { sha: c.oid, commit: { message: c.message, tree: { sha: treeOid(c.files) } } };
    const ahead = this.commits.slice(this.published);
    return json({
      status: ahead.length === 0 ? 'behind' : 'diverged',
      ahead_by: ahead.length,
      behind_by: 1,
      base_commit: listed(this.live),
      commits: ahead.map(listed),
    });
  }

  private heads(body: string): Answer {
    const { variables } = JSON.parse(body) as { variables: Record<string, string> };
    const at = (commit: Commit | null | undefined) =>
      commit && {
        oid: commit.oid,
        committedDate: commit.at,
        messageHeadline: commit.message,
        tree: { oid: treeOid(commit.files) },
      };
    if (variables.saved !== `refs/heads/${this.branch}`) throw new Error('another branch');
    const built = variables.built;
    return json({
      data: {
        repository: {
          saved: { target: at(this.head) },
          live: this.live && { target: at(this.live) },
          built:
            built === undefined
              ? undefined
              : (at([...this.commits, this.live].find((c) => c?.oid.startsWith(built))) ?? null),
        },
      },
    });
  }

  /** Each path's last commit, by what changed under it. */
  private saves(body: string): Answer {
    const { query, variables } = JSON.parse(body) as {
      query: string;
      variables: Record<string, string>;
    };
    const until = this.commits.findIndex((c) => c.oid === variables.at);
    const under = (commit: Commit | undefined, path: string) =>
      JSON.stringify(
        [...(commit?.files ?? [])].filter(([p]) => p === path || p.startsWith(`${path}/`)).sort(),
      );
    const found = [...query.matchAll(/(h\d+): history\(first: 1, path: "([^"]+)"\)/g)].map(
      ([, name = '', path = '']): [string, unknown] => {
        const commit = this.commits
          .slice(0, until + 1)
          .findLast((c, i) => under(c, path) !== under(this.commits[i - 1], path));
        return [
          name,
          {
            nodes: commit
              ? [
                  {
                    committedDate: commit.at,
                    author: { name: commit.by, user: { login: commit.by } },
                  },
                ]
              : [],
          },
        ];
      },
    );
    return json({ data: { repository: { object: Object.fromEntries(found) } } });
  }

  private makeTree(body: string): Answer {
    const { base_tree, tree } = JSON.parse(body) as {
      base_tree: string;
      tree: { path: string; mode: string; type: string; sha: string | null }[];
    };
    const base = this.commits.find((c) => treeOid(c.files) === base_tree)?.files;
    if (base === undefined) return json({ message: 'base_tree is not a tree oid' }, 422);
    const known = this.known();
    const files = new Map(base);
    for (const { path, sha } of tree) {
      const text = sha === null ? undefined : known.get(sha);
      // GitHub refuses both (GitRPC::BadObjectState).
      if (sha === null ? !files.delete(path) : text === undefined)
        return json({ message: `tree.sha ${String(sha)} is not a valid blob` }, 422);
      if (text !== undefined) files.set(path, text);
    }
    const sha = treeOid(files);
    this.made.set(sha, files);
    return json({ sha }, 201);
  }

  private makeCommit(body: string): Answer {
    const { message, tree, parents } = JSON.parse(body) as {
      message: string;
      tree: string;
      parents: string[];
    };
    const files = this.made.get(tree);
    if (files === undefined) return json({ message: 'Tree SHA does not exist' }, 422);
    const oid = oidOf(`${message}${tree}${parents.join()}`);
    this.loose.set(oid, { oid, message, files, at: this.now.toISOString(), by: this.author });
    this.parents.set(oid, parents[0] ?? '');
    return json({ sha: oid }, 201);
  }
  private parents = new Map<string, string>();

  private move(body: string): Answer | null {
    const { sha, force } = JSON.parse(body) as { sha: string; force: boolean };
    const fault = this.next;
    this.next = null;
    if (force) throw new Error('a forced move');
    if (fault === 'drop') return null;
    if (fault === 'refuse') return json({ message: 'Resource not accessible by integration' }, 403);
    const commit = this.loose.get(sha);
    if (commit === undefined) return json({ message: 'Object does not exist' }, 422);
    if (this.parents.get(sha) !== this.head.oid)
      return json({ message: 'Update is not a fast forward' }, 422);
    this.commits.push(commit);
    return fault === 'lost' ? null : json({ object: { sha } });
  }

  private known(): Map<string, string> {
    return new Map(
      [...this.commits, ...(this.live ? [this.live] : [])].flatMap((c) =>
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
