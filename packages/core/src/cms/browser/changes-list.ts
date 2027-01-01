// What is saved but not live (CP-0028, §9.4): the differences between two of the repository's file
// trees, grouped into the things a writer knows, such as a post with its pictures. No imports and no
// page, so the Changes page (changes.ts) and the status line (status.ts) count the same things.

/** A file as Git names it: what it holds, by its hash, and its mode. */
export interface File {
  sha: string;
  mode: string;
}
/** The site's files by their path in the site's folder. */
export type Tree = ReadonlyMap<string, File>;

export type Kind =
  | 'post'
  | 'page'
  | 'author'
  | 'tag'
  | 'block'
  | 'picture'
  | 'settings'
  /** An entry of a collection the site's own code adds. */
  | 'entry'
  /** Everything a writer doesn't edit here, such as an update merged on GitHub: one item for all. */
  | 'other';

export interface Place {
  kind: Kind;
  /** What names it: a post's folder, a tag's file name, a block's maker/kind, a settings file's name. */
  name: string;
}

export interface Item extends Place {
  key: string;
  state: 'changed' | 'new' | 'deleted';
  /** The name it has on the live site, when its address changed since. */
  was: string | null;
  /** The files that differ, each to be put back by an undo. */
  paths: string[];
}

const PLACES: [Kind, RegExp][] = [
  ['post', /^src\/content\/posts\/([^/]+?)(?:\.mdx?|\/.+)$/],
  ['page', /^src\/content\/pages\/([^/]+)\.mdx?$/],
  ['author', /^src\/content\/authors\/([^/]+)\.json$/],
  ['tag', /^src\/content\/tags\/([^/]+)\.json$/],
  ['entry', /^src\/content\/([^/]+\/[^/]+?)(?:\.[^/.]+|\/.+)$/],
  ['block', /^src\/blocks\/([^/]+\/[^/]+)\.block\.html$/],
  ['picture', /^public\/media\/(.+)$/],
  ['settings', /^src\/settings\/([^/]+)\.json$/],
  ['settings', /^src\/styles\/(custom)\.css$/],
];

/** What a file belongs to. */
export function placeOf(path: string): Place {
  for (const [kind, pattern] of PLACES) {
    const name = pattern.exec(path)?.[1];
    if (name !== undefined) return { kind, name };
  }
  return { kind: 'other', name: '' };
}

const POST_TEXT = /^src\/content\/posts\/[^/]+(?:\/index)?\.mdx?$/;
/** Whether a file holds the thing's words: a post has pictures beside it, and the rest are one file. */
const isText = ({ kind }: Place, path: string): boolean => kind !== 'post' || POST_TEXT.test(path);

/** The thing's own text, such as a post's index.md, or null. */
export const textPath = (item: Place, paths: Iterable<string>): string | null => {
  for (const path of paths) if (isText(item, path)) return path;
  return null;
};

/** GitHub's answer for a whole tree, as the files of the site's folder, or null for a part of one. */
export function readTree(answer: unknown, folder: string): Tree | null {
  const { truncated, tree } = (answer ?? {}) as { truncated?: unknown; tree?: unknown };
  if (truncated !== false || !Array.isArray(tree)) return null;
  const files = new Map<string, File>();
  for (const entry of tree as Record<string, unknown>[]) {
    const { path, sha, mode, type } = entry;
    if (type === 'tree' || typeof path !== 'string' || !path.startsWith(folder)) continue;
    if (typeof sha !== 'string' || typeof mode !== 'string') return null;
    files.set(path.slice(folder.length), { sha, mode });
  }
  return files;
}

/** The paths of each thing that has a file in `paths`, over both trees. */
function gather(tree: Tree, keys: ReadonlySet<string>): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const path of tree.keys()) {
    const { kind, name } = placeOf(path);
    const key = `${kind}:${name}`;
    if (keys.has(key)) found.set(key, [...(found.get(key) ?? []), path]);
  }
  return found;
}

const same = (a: File | undefined, b: File | undefined): boolean =>
  a?.sha === b?.sha && a?.mode === b?.mode;

/**
 * What `saved` changes over `live`, one item for each thing. A deleted one and a new one of the same
 * kind with the same text are one that moved; `sameId` lets the page tell a post that was edited as
 * well, by the id its text keeps.
 */
export function changedItems(
  live: Tree,
  saved: Tree,
  sameId: (gone: Item, added: Item) => boolean = () => false,
): Item[] {
  const items = new Map<string, Item>();
  for (const path of new Set([...live.keys(), ...saved.keys()])) {
    if (same(live.get(path), saved.get(path))) continue;
    const place = placeOf(path);
    const key = `${place.kind}:${place.name}`;
    const item = items.get(key) ?? { ...place, key, state: 'changed', was: null, paths: [] };
    item.paths.push(path);
    items.set(key, item);
  }
  const keys = new Set(items.keys());
  const [before, after] = [gather(live, keys), gather(saved, keys)];
  // A deleted post can leave its pictures behind, so its text says whether it is there.
  const there = (item: Item, tree: Map<string, string[]>, other: Map<string, string[]>) => {
    const paths = tree.get(item.key) ?? [];
    const text = textPath(item, paths) !== null;
    return text || (paths.length > 0 && textPath(item, other.get(item.key) ?? []) === null);
  };
  for (const item of items.values()) {
    if (item.kind === 'other') continue;
    if (!there(item, before, after)) item.state = 'new';
    else if (!there(item, after, before)) item.state = 'deleted';
  }
  const textOf = (item: Item, tree: Tree): string | undefined => {
    const path = textPath(
      item,
      item.paths.filter((p) => tree.has(p)),
    );
    return path === null ? undefined : tree.get(path)?.sha;
  };
  for (const gone of [...items.values()].filter((i) => i.state === 'deleted')) {
    const text = textOf(gone, live);
    const moved = [...items.values()].find(
      (added) =>
        added.state === 'new' &&
        added.kind === gone.kind &&
        gone.kind !== 'picture' &&
        text !== undefined &&
        (textOf(added, saved) === text || sameId(gone, added)),
    );
    if (moved === undefined) continue;
    items.delete(gone.key);
    moved.state = 'changed';
    moved.was = gone.name;
    moved.paths = [...gone.paths, ...moved.paths];
  }
  return [...items.values()];
}

/** One file of an undo, as GitHub takes it in a new tree: `sha` null removes it. */
export interface Put {
  path: string;
  mode: string;
  type: 'blob';
  sha: string | null;
}

/** What gives `paths` in `from` the files they have in `to`. */
export function putBack(paths: readonly string[], from: Tree, to: Tree): Put[] {
  return paths.flatMap((path): Put[] => {
    const [now, wanted] = [from.get(path), to.get(path)];
    if (same(now, wanted)) return [];
    return [
      {
        path,
        mode: wanted?.mode ?? now?.mode ?? '100644',
        type: 'blob',
        sha: wanted?.sha ?? null,
      },
    ];
  });
}

/** The tree with them in place. */
export function withPut(tree: Tree, puts: readonly Put[]): Tree {
  const next = new Map(tree);
  for (const { path, mode, sha } of puts) {
    if (sha === null) next.delete(path);
    else next.set(path, { sha, mode });
  }
  return next;
}
