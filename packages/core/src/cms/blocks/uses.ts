// Where a site uses its blocks, and whether a new version of one still fits every use (CP-0008, The
// Blocks page). A use is a real ```block fence of a post or page, read with the same Markdown parser
// as the build, so an example inside another code block isn't counted. Browser-safe.
import { parseFrontmatter, unified } from '@astrojs/markdown-remark';
import type { Root } from 'mdast';
import { visit } from 'unist-util-visit';
import {
  allFields,
  readValues,
  type BlockField,
  type BlockInfo,
} from '../../markdown/block-file.js';
import { blockSettings, isRecord } from '../../markdown/block-kinds.js';
import { resolveDateTime } from '../../markdown/dates.js';

export interface Use {
  /** The kind after `block`: `menu`, or `maker/kind`. */
  name: string;
  /** Its settings, or null when they can't be read. */
  raw: Record<string, unknown> | null;
}

export interface ContentFile {
  path: string;
  title: string;
  kind: 'posts' | 'pages';
  /** The entry's name in the editor's address. */
  entry: string;
  state: 'Live' | 'Draft' | 'Scheduled' | 'Unlisted';
  uses: Use[];
}

type Render = Awaited<ReturnType<ReturnType<typeof unified>['createRenderer']>>;
let renderer: Promise<Render> | undefined;

/** Every block of a Markdown body, in order. */
export async function usesOf(body: string): Promise<Use[]> {
  if (!/block/.test(body)) return [];
  renderer ??= unified({
    remarkPlugins: [
      () => (tree: Root, file: { data: { astro?: { frontmatter?: Record<string, unknown> } } }) => {
        const uses: Use[] = [];
        visit(tree, 'code', (node) => {
          const name = node.meta?.trim().split(/\s+/)[0];
          if (node.lang !== 'block' || name === undefined || name === '') return;
          uses.push({ name, raw: blockSettings(node.value) });
        });
        const front = file.data.astro?.frontmatter;
        if (front) front.uses = uses;
        tree.children = []; // nothing is drawn
      },
    ] as never,
  }).createRenderer({ syntaxHighlight: false });
  const result = await (await renderer).render(body, { frontmatter: {} });
  return (result.metadata.frontmatter as { uses?: Use[] }).uses ?? [];
}

/** What the page needs of a post or page; null for a file whose front matter can't be read. */
export async function readContent(
  path: string,
  source: string,
  { timeZone, now }: { timeZone: string; now: Date },
): Promise<ContentFile | null> {
  const [, post, page] =
    /(?:^|\/)src\/content\/(?:posts\/([^/]+)\/index|pages\/([^/]+))\.md$/.exec(path) ?? [];
  const entry = post ?? page;
  if (entry === undefined) return null;
  let front: Record<string, unknown>;
  let content: string;
  try {
    const read = parseFrontmatter(source);
    front = read.frontmatter;
    content = read.content;
  } catch {
    return null;
  }
  const written = front.date instanceof Date ? front.date.toISOString() : front.date;
  const date =
    typeof written === 'string' ? resolveDateTime(written.replace(/\.\d+Z$/, 'Z'), timeZone) : null;
  return {
    path,
    kind: post === undefined ? 'pages' : 'posts',
    entry,
    title: typeof front.title === 'string' && front.title !== '' ? front.title : entry,
    state:
      front.draft === true
        ? 'Draft'
        : date !== null && date > now
          ? 'Scheduled'
          : front.visibility === 'unlisted'
            ? 'Unlisted'
            : 'Live',
    uses: await usesOf(content),
  };
}

export interface Broken {
  file: ContentFile;
  /** Which use of the block in the file, from 1. */
  use: number;
  problem: string;
}

/** Fields a use has filled in that the old version showed and the new one doesn't know. */
function lostFields(
  before: readonly BlockField[],
  after: readonly BlockField[],
  raw: unknown,
  where = '',
): string[] {
  if (Array.isArray(raw))
    return raw.flatMap((row, i) => lostFields(before, after, row, `${where} ${String(i + 1)}`));
  if (!isRecord(raw)) return [];
  return before.flatMap((field) => {
    const value = Object.hasOwn(raw, field.name) ? raw[field.name] : undefined;
    if (value === undefined || value === null || value === '') return [];
    const label = where === '' ? field.label : `${where} → ${field.label}`;
    const now = after.find((f) => f.name === field.name);
    if (now === undefined) return [`${label} would no longer show`];
    return field.fields === undefined || now.fields === undefined
      ? []
      : lostFields(field.fields, now.fields, value, label);
  });
}

/**
 * The uses that fit the block as it is and wouldn't fit the new version (CP-0008, Update). A use
 * that already shows as a plain list isn't made worse, so it doesn't stand in the way.
 */
export function brokenUses(
  before: BlockInfo | null,
  after: BlockInfo,
  files: readonly ContentFile[],
): Broken[] {
  return files.flatMap((file) =>
    file.uses
      .filter((use) => use.name === after.name)
      .flatMap((use, i) => {
        const { raw } = use;
        if (raw === null) return [];
        if (before !== null && readValues(allFields(before), raw).problems.length > 0) return [];
        const problem =
          readValues(allFields(after), raw).problems[0] ??
          (before === null ? undefined : lostFields(allFields(before), allFields(after), raw)[0]);
        return problem === undefined ? [] : [{ file, use: i + 1, problem }];
      }),
  );
}

/** The posts and pages that use a block, with how many times each does. */
export const usedIn = (
  name: string,
  files: readonly ContentFile[],
): { file: ContentFile; count: number }[] =>
  files.flatMap((file) => {
    const count = file.uses.filter((use) => use.name === name).length;
    return count === 0 ? [] : [{ file, count }];
  });
