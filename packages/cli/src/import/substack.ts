// shinuchi import substack <export.zip> [--out <dir>] (Interfaces tab, Command line; §16.2; Tooling
// and release tab, The Substack importer). Turns a Substack export into posts:
// - Only published rows of posts.csv come over. Paid-only ones become drafts, so nothing paid goes
//   public until the writer decides; in a public repository the workflow takes them out first.
// - Each post gets a new id, its Substack title, subtitle and date (in UTC), email.send off, and an
//   import block. Its folder is its Substack slug, so /p/<slug> links redirect without aliases
//   (§8.2).
// - Every image is downloaded at full size (the export holds none) and saved beside its post as
//   WebP, at most 2,400 px on its longest side, quality 85. A post that opens with an image
//   without a caption takes it as its cover.
// - A podcast post links to the original post for its audio, which the export doesn't hold.
// - Links to a heading on Substack (/i/<post>/<anchor>) point at that heading here.
// It prints a report in Markdown, which import-substack.yml uses as the pull request's description.
// It never writes a CSV: subscriber lists go to the subscriber tools, never the repository.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Element, Root as HastRoot } from 'hast';
import rehypeParse from 'rehype-parse';
import sharp from 'sharp';
import { unified } from 'unified';
import { parse, stringify } from 'yaml';
import type { Io } from '../main.js';
import { csvRecords } from './csv.js';
import { attrs, convertHtml, findImages } from './html.js';
import { readZip, ZipError } from './zip.js';

const MAX_SIDE = 2400;
const QUALITY = 85;
const PAID = new Set(['only_paid', 'founding']);
const TITLE_MAX = 200;
const SUBTITLE_MAX = 300;

export interface ImportDeps {
  fetch: typeof fetch;
  now: () => Date;
}

interface Row {
  number: string;
  slug: string;
  title: string;
  subtitle: string;
  date: Date | null;
  paid: boolean;
  podcast: boolean;
  html: string;
}

const NEVER_PUBLISHED = 'Drafts on Substack, which were never published';
const IMPORTED_BEFORE = 'Posts imported before, which are already in the posts folder';
const ALL_IMPORTED_BEFORE =
  "Every published post in the export was imported before, so there's nothing new to import.";

/** The note convertHtml makes for Substack-hosted audio or video it links to. */
/** An address with a query, or a user name or password, may be a signed link that grants access. */
function mayGrantAccess(src: string): boolean {
  try {
    const url = new URL(src);
    return url.search !== '' || url.username !== '' || url.password !== '';
  } catch {
    return true;
  }
}

const AUDIO_NOTE = 'Substack-hosted video or audio, as a link to the original post';

/**
 * The anchor Substack gives a heading: its letters in lowercase, "&" as "and", every word joined by
 * one hyphen. Digits and punctuation are dropped, so "(4) Problem Statement(Mathematically)" is
 * problem-statementmathematically.
 */
export function substackAnchor(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '-');
}

/** 26 characters of lowercase base32, as the CMS's id field writes them (Writer and CMS tab). */
export function newPostId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  const bytes = randomBytes(16);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet.charAt((value << (5 - bits)) & 31);
  return out;
}

/** A date-time in UTC, as front matter writes it: 2026-11-02T09:00:00Z. */
const utc = (date: Date) => `${date.toISOString().slice(0, 19)}Z`;

/** Text cut at a word to fit `max` characters, with an ellipsis, or as it is when it fits. */
export function fit(value: string, max: number): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (trimmed.length <= max) return trimmed;
  const cut = trimmed.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The publication's address: from its subscribe widgets and buttons, else its most-linked posts. */
export function publicationOrigin(htmls: string[]): string | null {
  const votes = new Map<string, number>();
  const vote = (url: string, weight: number) => {
    const match = /^(https?:\/\/[^/?#]+)/.exec(url);
    if (match?.[1] === undefined) return;
    const origin = match[1].replace(/^http:/, 'https:').toLowerCase();
    votes.set(origin, (votes.get(origin) ?? 0) + weight);
  };
  for (const html of htmls) {
    const tree = unified().use(rehypeParse, { fragment: true }).parse(html);
    const walk = (node: HastRoot | Element) => {
      for (const child of node.children) {
        if (child.type !== 'element') continue;
        const { dataComponentName: name, href } = child.properties;
        const url = attrs(child).url;
        const link = typeof url === 'string' ? url : '';
        if (name === 'SubscribeWidgetToDOM' && link !== '') vote(link, 10);
        if (name === 'ButtonCreateButton' && /\/subscribe\b/.test(link)) vote(link, 5);
        if (typeof href === 'string' && /^https?:\/\/[a-z0-9-]+\.substack\.com\/p\//i.test(href))
          vote(href, 1);
        walk(child);
      }
    };
    walk(tree);
  }
  let best: string | null = null;
  for (const [origin, count] of votes)
    if (best === null || count > (votes.get(best) ?? 0)) best = origin;
  return best;
}

/** A folder name the loader accepts, from a Substack slug. */
export function folderFor(
  slug: string,
  taken: (name: string) => boolean,
  rules: { isSlug: (v: string) => boolean; isReserved: (v: string) => boolean; max: number },
): string {
  let base = slug
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (base.length > rules.max)
    base = base.slice(0, rules.max).replace(/-[^-]*$/, '') || base.slice(0, rules.max);
  if (base === '') base = 'post';
  if (rules.isReserved(base)) base = `${base}-post`;
  let name = base;
  for (let n = 2; taken(name) || !rules.isSlug(name); n += 1) {
    const suffix = `-${String(n)}`;
    name = `${base.slice(0, rules.max - suffix.length).replace(/-+$/, '')}${suffix}`;
  }
  return name;
}

async function download(url: string, deps: ImportDeps): Promise<Buffer> {
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await deps.fetch(url, {
        headers: { 'User-Agent': 'shinuchi-import' },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      last = new Error(`the server answered ${String(response.status)}`);
      if (response.status < 500) break;
    } catch (error) {
      last = error;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** WebP, at most 2,400 px on its longest side, quality 85; animated GIFs stay animated. */
async function toWebp(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes, { animated: true })
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toBuffer();
}

function readRows(
  entries: Map<string, Buffer>,
): { rows: Row[]; left: Map<string, string[]> } | string {
  const csvName = [...entries.keys()]
    .filter((name) => name === 'posts.csv' || name.endsWith('/posts.csv'))
    .sort((a, b) => a.length - b.length)[0];
  if (csvName === undefined)
    return "The ZIP file has no posts.csv. Use the posts export from Substack's Settings → Exports, not the subscriber list.";
  const dir = csvName.slice(0, -'posts.csv'.length);
  const records = csvRecords(entries.get(csvName)?.toString('utf8') ?? '');
  if (records.length > 0 && !('post_id' in (records[0] ?? {})))
    return 'posts.csv has no post_id column, so it may not be a Substack export.';
  const left = new Map<string, string[]>();
  const leave = (why: string, what: string) => left.set(why, [...(left.get(why) ?? []), what]);
  const rows: Row[] = [];
  for (const record of records) {
    const postId = record.post_id ?? '';
    const dot = postId.indexOf('.');
    const number = dot === -1 ? postId : postId.slice(0, dot);
    const slug = dot === -1 ? '' : postId.slice(dot + 1);
    const label = record.title?.trim() || slug || postId;
    if (!/^(true|1|yes|published)$/i.test(record.is_published?.trim() ?? '')) {
      // Counted, never named: a draft's title may be private, and the report is pushed and logged.
      leave(NEVER_PUBLISHED, label);
      continue;
    }
    const html = entries.get(`${dir}posts/${postId}.html`);
    if (html === undefined) {
      leave('Posts with no text in the export', label);
      continue;
    }
    const date = new Date(record.post_date ?? '');
    rows.push({
      number,
      slug,
      title: record.title ?? '',
      subtitle: record.subtitle ?? '',
      date: Number.isNaN(date.getTime()) ? null : date,
      paid: PAID.has(record.audience?.trim() ?? ''),
      podcast: record.type?.trim() === 'podcast',
      html: html.toString('utf8'),
    });
  }
  return { rows, left };
}

/** The folder of each post already in `out` that this importer wrote, by its Substack number. */
function importedBefore(out: string): Map<string, string> {
  const found = new Map<string, string>();
  if (!existsSync(out)) return found;
  for (const entry of readdirSync(out, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of ['index.md', 'index.mdx']) {
      const file = join(out, entry.name, name);
      if (!existsSync(file)) continue;
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'))?.[1];
      try {
        const data = (parse(front ?? '') ?? {}) as { import?: { source?: unknown; id?: unknown } };
        const id = data.import?.id;
        if (
          data.import?.source === 'substack' &&
          (typeof id === 'string' || typeof id === 'number')
        )
          found.set(String(id), entry.name);
      } catch {
        // Front matter that isn't YAML: not a post this importer wrote.
      }
    }
  }
  return found;
}

export async function importSubstack(
  root: string,
  zipPath: string,
  outOption: string | undefined,
  io: Io,
  deps: ImportDeps = { fetch, now: () => new Date() },
): Promise<number> {
  const core = await import('@shinuchi/core/cli');
  const rules = { isSlug: core.isSlug, isReserved: core.isReserved, max: core.SLUG_MAX };
  const zipFile = resolve(root, zipPath);
  if (!existsSync(zipFile)) {
    io.err(`There's no file at ${zipFile}. Pass the posts ZIP from Substack's export.`);
    return 1;
  }
  let entries: Map<string, Buffer>;
  try {
    entries = readZip(readFileSync(zipFile));
  } catch (error) {
    io.err(
      `${zipFile} can't be read: ${error instanceof ZipError ? error.message : String(error)}. Download the export from Substack again.`,
    );
    return 1;
  }
  const read = readRows(entries);
  if (typeof read === 'string') {
    io.err(read);
    return 1;
  }
  const { left } = read;
  if (read.rows.length === 0) {
    io.err('The export holds no published posts to import.');
    return 1;
  }
  const out = resolve(root, outOption ?? 'src/content/posts');
  // A post imported before stays as it is, so importing the same export again adds no copies; links
  // to it still point at its folder.
  const before = importedBefore(out);
  const rows = read.rows.filter((row) => !before.has(row.number));
  const again = read.rows.filter((row) => before.has(row.number));
  if (again.length > 0)
    left.set(
      IMPORTED_BEFORE,
      again.map((row) => row.title.trim() || row.slug || row.number),
    );
  if (rows.length === 0) {
    io.err(ALL_IMPORTED_BEFORE);
    return 1;
  }
  mkdirSync(out, { recursive: true });
  const publication = publicationOrigin(rows.map((r) => r.html));

  // Folders first, so links between imported posts can point at their new addresses. Each post's
  // folder is found by its number, since two posts can share a slug or have none; links name a slug,
  // so `folders` maps the first post with each slug.
  const folderOf = new Map<string, string>();
  const folders = new Map<string, string>();
  for (const row of again) {
    const folder = before.get(row.number) ?? row.slug;
    folderOf.set(row.number, folder);
    if (row.slug !== '' && !folders.has(row.slug)) folders.set(row.slug, folder);
  }
  const used = new Set<string>();
  const renamed: { from: string; to: string }[] = [];
  for (const row of rows) {
    const taken = (name: string) => used.has(name) || existsSync(join(out, name));
    const folder =
      rules.isSlug(row.slug) && !rules.isReserved(row.slug) && !taken(row.slug)
        ? row.slug
        : folderFor(row.slug || `post-${row.number}`, taken, rules);
    used.add(folder);
    folderOf.set(row.number, folder);
    if (row.slug !== '' && !folders.has(row.slug)) folders.set(row.slug, folder);
    if (folders.get(row.slug) === folder && folder !== row.slug)
      renamed.push({ from: row.slug, to: folder });
  }

  const drafts: string[] = [];
  const failed: string[] = [];
  const hidden: string[] = [];
  const noAlt: string[] = [];
  const coverable: string[] = [];
  const shortened: string[] = [];
  const undated: string[] = [];
  const changes = new Map<string, number>();
  const change = (kind: string) => changes.set(kind, (changes.get(kind) ?? 0) + 1);
  const posts: {
    row: Row;
    dir: string;
    front: Record<string, unknown>;
    markdown: string;
    headings: string[];
  }[] = [];
  let saved = 0;
  for (const row of rows) {
    const folder = folderOf.get(row.number) ?? row.slug;
    const dir = join(out, folder);
    mkdirSync(dir, { recursive: true });
    const local = new Map<string, string | null>();
    for (const image of findImages(row.html)) {
      if (local.has(image.src)) continue;
      const name = `./image-${String(local.size + 1)}.webp`;
      try {
        writeFileSync(join(dir, name), await toWebp(await download(image.src, deps)));
        local.set(image.src, name);
        saved += 1;
      } catch (error) {
        // An address with a query or a sign-in may be a signed link that grants access, so it stays
        // out of the post and the report, which the workflow pushes and logs.
        if (mayGrantAccess(image.src)) {
          local.set(image.src, null);
          hidden.push(`\`${folder}\`: image ${String(local.size)}`);
        } else {
          local.set(image.src, image.src);
          failed.push(
            `\`${folder}\`: ${image.src} (${error instanceof Error ? error.message : String(error)})`,
          );
        }
      }
      if (image.alt.trim() === '') noAlt.push(folder);
    }
    const original =
      publication === null || row.slug === '' ? null : `${publication}/p/${row.slug}`;
    const converted = convertHtml(row.html, {
      imagePath: (src) => (local.has(src) ? (local.get(src) ?? null) : src),
      publication,
      slugs: folders,
      original,
    });
    for (const [kind, count] of converted.notes)
      changes.set(kind, (changes.get(kind) ?? 0) + count);
    let markdown = converted.markdown;
    // An opening image with no caption is the post's cover, as on Substack's own post page. A cover
    // needs a description, so an image without one stays in the post for the writer to describe.
    const opening = /^!\[((?:[^\]\\]|\\.)*)\]\((\.\/image-\d+\.webp)\)\n(?:\n|$)/.exec(markdown);
    const alt = opening?.[1]?.replace(/\\(.)/g, '$1').trim() ?? '';
    const cover = opening === null || alt === '' ? {} : { cover: opening[2], coverAlt: alt };
    if (opening !== null && alt !== '') markdown = markdown.slice(opening[0].length);
    if (opening !== null && alt === '') coverable.push(`\`${folder}\``);
    if (row.podcast && original !== null && !converted.notes.has(AUDIO_NOTE)) {
      markdown = `[The audio is on the original post](${original})\n\n${markdown}`;
      change('Substack podcast episode, as a link to the original post');
    }
    // fit collapses whitespace, so a title counts as shortened only when its words were cut.
    const words = (value: string) => value.trim().replace(/\s+/g, ' ');
    const named = words(row.title);
    const title = fit(named || folder.replace(/-/g, ' '), TITLE_MAX);
    const subtitle = fit(row.subtitle, SUBTITLE_MAX);
    if ((named !== '' && title !== named) || subtitle !== words(row.subtitle))
      shortened.push(`\`${folder}\``);
    if (row.date === null) undated.push(`\`${folder}\``);
    const draft = row.paid || row.date === null;
    if (row.paid) drafts.push(`\`${folder}\`: ${title}`);
    const front: Record<string, unknown> = {
      id: newPostId(),
      title,
      ...(subtitle === '' ? {} : { subtitle }),
      date: utc(row.date ?? deps.now()),
      draft,
      ...cover,
      email: { send: false },
      import: {
        source: 'substack',
        id: row.number,
        ...(original === null ? {} : { url: original }),
      },
    };
    posts.push({ row, dir, front, markdown, headings: converted.headings });
  }

  // Links to a heading, /i/<post number>/<anchor>, once every post's headings are known.
  const byNumber = new Map(posts.map((post) => [post.row.number, post]));
  const ids = new Map(
    posts.map((post) => {
      const slugger = new core.HeadingSlugger();
      return [post.row.number, post.headings.map((text) => ({ text, id: slugger.slug(text) }))];
    }),
  );
  const pageOf = (post: (typeof posts)[number]) =>
    `/${folderOf.get(post.row.number) ?? post.row.slug}/`;
  const toHeading =
    publication === null
      ? null
      : new RegExp(
          `\\]\\(${publication.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/i/(\\d+)/([A-Za-z0-9-]+)/?(?=[)\\s])`,
          'g',
        );
  for (const post of posts) {
    if (toHeading !== null) {
      post.markdown = post.markdown.replace(toHeading, (whole, number: string, anchor: string) => {
        const target = byNumber.get(number);
        if (target === undefined) return whole;
        const heading = ids.get(number)?.find((h) => substackAnchor(h.text) === anchor);
        if (heading === undefined) {
          change('Link to a heading that is no longer there, as a link to its post');
          return `](${pageOf(target)}`;
        }
        return `](${target === post ? '' : pageOf(target)}#${heading.id}`;
      });
    }
    writeFileSync(
      join(post.dir, 'index.md'),
      `---\n${stringify(post.front, { lineWidth: 0 })}---\n\n${post.markdown}`,
    );
  }

  if (renamed.length > 0) {
    const file = join(root, 'src/settings/redirects.json');
    const settings = existsSync(file)
      ? (JSON.parse(readFileSync(file, 'utf8')) as {
          rules?: { from: string; to: string; status?: number }[];
        })
      : {};
    const rulesNow = settings.rules ?? [];
    for (const { from, to } of renamed) {
      if (!rulesNow.some((r) => r.from === `/p/${from}`))
        rulesNow.push({ from: `/p/${from}`, to: `/${to}/`, status: 301 });
    }
    mkdirSync(join(root, 'src/settings'), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ ...settings, rules: rulesNow }, null, 2)}\n`);
  }

  const where = relative(root, out) || '.';
  const lines = [
    '## Imported from Substack',
    '',
    `**${String(rows.length)} post${rows.length === 1 ? '' : 's'}**${publication === null ? '' : ` from ${publication}`}, in \`${where}/\`. None of them will be emailed: each has Send as email off.`,
    '',
    `- ${String(rows.length - drafts.length)} keep their Substack publish date. After you merge this, they go live when you press Publish Changes in the editor, or by themselves if Cloudflare still builds your site from \`main\`.`,
    ...(drafts.length === 0
      ? []
      : [
          `- ${String(drafts.length)} were for paid subscribers only, so they're drafts until you choose to publish them:`,
          ...drafts.map((d) => `    - ${d}`),
        ]),
    `- ${String(saved)} image${saved === 1 ? ' was' : 's were'} downloaded and saved beside ${saved === 1 ? 'its post' : 'their posts'} as WebP.`,
    `- Old links of the form \`/p/<slug>\` keep working: they redirect to the new pages.`,
  ];
  const look: string[] = [];
  if (failed.length > 0)
    look.push(
      `- ${String(failed.length)} image${failed.length === 1 ? '' : 's'} couldn't be downloaded, so ${failed.length === 1 ? 'it shows' : 'they show'} as a link to Substack. Upload ${failed.length === 1 ? 'it' : 'them'} again in the editor:`,
      ...failed.map((f) => `    - ${f}`),
    );
  if (hidden.length > 0)
    look.push(
      `- ${String(hidden.length)} image${hidden.length === 1 ? '' : 's'} couldn't be downloaded, and ${hidden.length === 1 ? 'its address looks' : 'their addresses look'} private, so ${hidden.length === 1 ? 'it shows' : 'they show'} as “[Image to upload again]” with ${hidden.length === 1 ? 'its' : 'their'} description, and the address is left out. Upload ${hidden.length === 1 ? 'it' : 'them'} again in the editor:`,
      ...hidden.map((h) => `    - ${h}`),
    );
  const altPosts = [...new Set(noAlt)];
  if (noAlt.length > 0)
    look.push(
      `- ${String(noAlt.length)} image${noAlt.length === 1 ? ' has' : 's have'} no description (alt text), which screen readers need. Add one in the editor, in: ${altPosts.map((p) => `\`${p}\``).join(', ')}.`,
    );
  if (coverable.length > 0)
    look.push(
      `- ${String(coverable.length)} post${coverable.length === 1 ? ' opens' : 's open'} with an image that can be the cover once it has a description. In the editor, describe it, choose it as the Cover, and remove it from the text, in: ${coverable.join(', ')}.`,
    );
  if (shortened.length > 0)
    look.push(
      `- A title or subtitle was too long here and was shortened, in: ${shortened.join(', ')}.`,
    );
  if (undated.length > 0)
    look.push(
      `- The export gave no publish date, so these are drafts dated today: ${undated.join(', ')}.`,
    );
  if (renamed.length > 0)
    look.push(
      `- ${String(renamed.length)} post${renamed.length === 1 ? '' : 's'} got a new address, because the Substack one can't be a folder name here; \`src/settings/redirects.json\` sends the old link on: ${renamed.map((r) => `\`${r.from}\` → \`${r.to}\``).join(', ')}.`,
    );
  if (changes.size > 0)
    look.push(
      '- Substack parts that have no match here were changed:',
      ...[...changes].map(([kind, count]) => `    - ${kind}: ${String(count)}`),
    );
  if (look.length > 0) lines.push('', '### Worth a look', '', ...look);
  if (left.size > 0)
    lines.push(
      '',
      '### Left out',
      '',
      ...[...left].map(([why, what]) =>
        why === NEVER_PUBLISHED
          ? `- ${why}: ${String(what.length)}`
          : `- ${why}: ${String(what.length)} (${what.slice(0, 10).join('; ')}${what.length > 10 ? '; …' : ''})`,
      ),
    );
  io.out(lines.join('\n'));
  return 0;
}
