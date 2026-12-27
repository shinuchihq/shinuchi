// The posts, pages and authors loaders (Build tab, Content loading). One pass reads all three, so
// the checks across entries can run and every problem is reported together (Build errors and
// warnings). Each collection's loader waits for that pass and stores its own part.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Loader, LoaderContext } from 'astro/loaders';
import { buildTime } from '../build-info.js';
import { fieldPath, Problems } from '../errors.js';
import { jsonErrorLocation, loadSettings } from '../settings/load.js';
import type { Settings } from '../settings/schemas.js';
import { resolveImageSrc } from '../images/image-src.js';
import { findImages } from './body.js';
import { IMAGE_MESSAGES } from './image-messages.js';
import { crossCheck, type PageFacts, type PostFacts } from './checks.js';
import { resolveDateTime } from './dates.js';
import { readFrontMatter } from './frontmatter.js';
import type { z } from 'astro/zod';
import { authorSchema, pageSchema, postSchema, tagSchema } from './schemas.js';
import { isReserved, isSlug } from './slugs.js';
import { recordWarnings } from '../warnings.js';
import { markdownFingerprint } from '../markdown/processor.js';

export type CollectionName = 'posts' | 'pages' | 'authors' | 'tags';

type Rendered = Awaited<ReturnType<LoaderContext['renderMarkdown']>>;

interface StoredEntry {
  id: string;
  data: Record<string, unknown>;
  filePath: string;
  body?: string;
  rendered?: Rendered;
}

type ContentSet = Record<CollectionName, StoredEntry[]>;

/** Values core computes for a post, stored under `data.shell`. */
export interface PostComputed {
  folder: string;
  slug: string;
  url: string;
  date: Date;
  updated: Date | null;
  authors: string[];
  description: string;
  readingMinutes: number;
  excerpt: string;
  hasMath: boolean;
  /** `/src/content/posts/<folder>/<file>`, the key in virtual:shell/post-images, or null. */
  cover: string | null;
  bodyLine: number;
}

export interface PageComputed {
  name: string;
  slug: string;
  url: string;
  description: string;
  hasMath: boolean;
  bodyLine: number;
}

/**
 * How the last content pass got its Markdown: rendered afresh, or reused from Astro's content store.
 * The build prints it, so a cache that quietly stopped working shows (build.md, Images).
 */
// On globalThis, because the content layer can load its own copy of this module (Vite bundles a
// workspace-linked core) while the integration that prints the line uses Node's.
const renders: { rendered: number; reused: number } = ((globalThis as { [key: symbol]: unknown })[
  Symbol.for('@shinuchi/core:markdown-renders')
] ??= { rendered: 0, reused: 0 }) as {
  rendered: number;
  reused: number;
};

export function markdownRenders(): { rendered: number; reused: number } {
  return { ...renders };
}

let generation: {
  root: string;
  pending: Promise<ContentSet>;
  contexts: Map<CollectionName, LoaderContext>;
} | null = null;

export function shellLoader(collection: CollectionName): Loader {
  return {
    name: `@shinuchi/core:${collection}`,
    load: async (context) => {
      // A collection loading twice means a new sync has started, so the shared pass runs again.
      const root = context.config.root.href;
      if (generation === null || generation.root !== root || generation.contexts.has(collection)) {
        const contexts = new Map<CollectionName, LoaderContext>();
        // Astro starts collection loaders concurrently, and each supplies its own scoped store.
        // Selective syncs still read all content for validation and can render without a store.
        const pending = setImmediate().then(() => loadContent(context, contexts));
        generation = { root, pending, contexts };
      }
      generation.contexts.set(collection, context);
      const set = await generation.pending;
      await storeEntries(context, set[collection]);
    },
  };
}

async function storeEntries(context: LoaderContext, entries: StoredEntry[]): Promise<void> {
  const keep = new Set(entries.map((entry) => entry.id));
  for (const id of context.store.keys()) if (!keep.has(id)) context.store.delete(id);
  for (const entry of entries) {
    const data = await context.parseData({
      id: entry.id,
      data: entry.data,
      filePath: entry.filePath,
    });
    context.store.set({
      ...entry,
      data,
      digest: context.generateDigest({
        ...entry,
        data,
        rendered: entry.rendered?.html ?? '',
        renderKey: entry.rendered?.metadata?.shellRenderKey,
      }),
    });
  }
}

/**
 * Waits until the posts and pages loaders have both supplied their stores. Astro readies each
 * loader's context separately, so one can arrive several turns after the other, and a pass that
 * starts without a store renders that whole collection afresh. The wait has a limit, for a site
 * whose content config leaves one of the two out.
 */
async function storesReady(contexts: ReadonlyMap<CollectionName, LoaderContext>): Promise<void> {
  const deadline = performance.now() + 1000;
  while (!(contexts.has('posts') && contexts.has('pages')) && performance.now() < deadline)
    await setImmediate();
}

async function loadContent(
  context: LoaderContext,
  contexts: ReadonlyMap<CollectionName, LoaderContext>,
): Promise<ContentSet> {
  const root = fileURLToPath(context.config.root);
  const { settings } = loadSettings({ root, command: 'sync' });
  const problems = new Problems();
  const now = buildTime();
  renders.rendered = 0;
  renders.reused = 0;
  const fingerprint =
    context.watcher === undefined ? markdownFingerprint(context.config, settings.features) : null;
  // Without a fingerprint, as in dev, nothing is reused, so there is no store to wait for.
  if (fingerprint !== null) await storesReady(contexts);
  const renderFor = (collection: 'posts' | 'pages'): Render => {
    const store = fingerprint === null ? undefined : contexts.get(collection)?.store;
    return async (body, file, id) => {
      // The key is kept even when the store is missing, so the next build can still reuse the render.
      const key =
        fingerprint === null ? undefined : context.generateDigest({ fingerprint, file, body });
      if (key !== undefined) {
        const cached = store?.get(id)?.rendered;
        if (cached?.metadata?.shellRenderKey === key) {
          renders.reused += 1;
          return cached;
        }
      }

      const rendered = await context.renderMarkdown(body, {
        fileURL: pathToFileURL(join(root, file)),
      });
      renders.rendered += 1;
      const frontmatter: Record<string, unknown> = rendered.metadata?.frontmatter ?? {};
      const { readingMinutes, excerpt, hasMath, shellWarnings } = frontmatter;
      return {
        ...rendered,
        metadata: {
          ...rendered.metadata,
          frontmatter: { readingMinutes, excerpt, hasMath, shellWarnings },
          shellRenderKey: key,
        },
      };
    };
  };

  const authors = readJsonEntries(root, 'authors', authorSchema, problems);
  const tags = readJsonEntries(root, 'tags', tagSchema, problems);
  const posts = await readPosts(root, settings, problems, renderFor('posts'));
  const pages = await readPages(root, settings, problems, renderFor('pages'));

  const postFacts: PostFacts[] = posts.map((entry) => {
    const shell = entry.data.shell as PostComputed;
    return {
      file: entry.filePath,
      id: entry.id,
      folder: shell.folder,
      slug: shell.slug,
      aliases: entry.data.aliases as string[],
      authors: shell.authors,
      live: entry.data.draft === false && shell.date.getTime() <= now.getTime(),
    };
  });
  const pageFacts: PageFacts[] = pages.map((entry) => ({
    file: entry.filePath,
    slug: (entry.data.shell as PageComputed).slug,
    live: entry.data.draft === false,
  }));
  crossCheck(
    {
      posts: postFacts,
      pages: pageFacts,
      authorKeys: new Set(authors.map((a) => a.id)),
      siteAuthor: settings.site.author,
    },
    problems,
  );

  // A tag entry no post uses is likely a typo in its file name (CP-0009).
  const used = new Set(posts.flatMap((entry) => entry.data.tags as string[]));
  for (const tag of tags) {
    if (!used.has(tag.id)) {
      problems.warn(
        `${tag.filePath}: no post is tagged ${tag.id}, so this entry is unused. The file name must be the tag exactly as posts use it`,
      );
    }
  }

  recordWarnings('content', problems.warnings);
  // A build prints every warning at its end; in dev, where Astro gives loaders a watcher, there is
  // no end, so each pass prints its own at once, as the integration does for the settings.
  if (context.watcher !== undefined)
    for (const warning of problems.warnings) context.logger.warn(warning);
  problems.throwIfErrors();
  return { posts, pages, authors, tags };
}

/** The JSON entries of src/content/authors/ or src/content/tags/, each keyed by its file name. */
function readJsonEntries(
  root: string,
  folder: 'authors' | 'tags',
  schema: z.ZodType<Record<string, unknown>>,
  problems: Problems,
): StoredEntry[] {
  const dir = join(root, 'src/content', folder);
  if (!existsSync(dir)) return [];
  const what = folder === 'authors' ? 'an author' : 'a tag';
  const example = folder === 'authors' ? 'ada-lovelace' : 'field-notes';
  const entries: StoredEntry[] = [];
  for (const file of readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()) {
    const rel = `src/content/${folder}/${file}`;
    const key = file.slice(0, -'.json'.length);
    if (!isSlug(key)) {
      problems.error(
        `${rel}: ${what} file name may use only a–z, 0–9 and single hyphens, such as ${example}. Rename the file`,
      );
      continue;
    }
    const source = readFileSync(join(dir, file), 'utf8');
    let raw: unknown;
    try {
      raw = JSON.parse(source);
    } catch (error) {
      problems.error(
        `${rel}: this file isn't valid JSON${jsonErrorLocation(source, error)}. Undo the last change to it in the CMS or on GitHub`,
      );
      continue;
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        problems.error(`${rel} → ${fieldPath(issue.path)}: ${issue.message}`);
      continue;
    }
    entries.push({ id: key, data: parsed.data, filePath: rel });
  }
  return entries;
}

type Render = (body: string, file: string, id: string) => Promise<Rendered>;

interface Facts {
  readingMinutes: number;
  excerpt: string;
  hasMath: boolean;
}

function takeFacts(rendered: Rendered, rel: string, bodyLine: number, problems: Problems): Facts {
  const fm = rendered.metadata?.frontmatter ?? {};
  const warnings = (fm.shellWarnings ?? []) as { line: number | null; message: string }[];
  for (const warning of warnings) {
    const where = warning.line === null ? '' : `, line ${String(bodyLine - 1 + warning.line)}`;
    problems.warn(`${rel}${where}: ${warning.message}`);
  }
  const facts: Facts = {
    readingMinutes: typeof fm.readingMinutes === 'number' ? fm.readingMinutes : 1,
    excerpt: typeof fm.excerpt === 'string' ? fm.excerpt : '',
    hasMath: fm.hasMath === true,
  };
  return facts;
}

/**
 * A file without draft: is live (§7.2), but the editor fills a missing field with its default when
 * it opens an entry (sveltiacms.app/en/docs/fields, "default"), and Draft's is on, so the file's
 * first save in the editor would take it off the site. Every file the editor or the importer makes
 * has the line; this catches one written by hand.
 */
function warnNoDraft(data: Record<string, unknown>, rel: string, problems: Problems): void {
  if (!('draft' in data))
    problems.warn(
      `${rel} has no "draft:" line. Saving it in the editor would turn Draft on and take it off the site; add "draft: false" to keep it live`,
    );
}

async function readPosts(
  root: string,
  settings: Settings,
  problems: Problems,
  render: Render,
): Promise<StoredEntry[]> {
  const dir = join(root, 'src/content/posts');
  if (!existsSync(dir)) return [];
  const entries: StoredEntry[] = [];
  const folders = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  await Promise.all(
    folders.map(async (folder) => {
      if (!isSlug(folder)) {
        problems.error(
          `src/content/posts/${folder}/: a post folder name may use only a–z, 0–9 and single hyphens, such as why-i-left. Rename the folder`,
        );
        return;
      }
      const rel = `src/content/posts/${folder}/index.md`;
      const abs = join(root, rel);
      if (!existsSync(abs)) {
        problems.warn(`src/content/posts/${folder}/ has no index.md, so it isn't a post`);
        return;
      }
      const fm = readFrontMatter(readFileSync(abs, 'utf8'));
      if (!fm.ok) {
        reportFrontMatter(fm, rel, problems);
        return;
      }
      warnNoDraft(fm.data, rel, problems);
      const parsed = postSchema.safeParse(fm.data);
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          problems.error(`${rel} → ${fieldPath(issue.path)}: ${issue.message}`);
        return;
      }
      const post = parsed.data;
      if (post.slug === undefined && isReserved(folder)) {
        problems.error(
          `${rel} → slug: "${folder}" is reserved for the site's own pages. Choose another slug`,
        );
      }
      const timeZone = settings.site.timezone;
      const date = resolveDateTime(post.date, timeZone) ?? new Date(Number.NaN);
      const updated = post.updated === undefined ? null : resolveDateTime(post.updated, timeZone);
      if (updated !== null && updated.getTime() < date.getTime()) {
        problems.warn(
          `${rel} → updated: ${post.updated ?? ''} is earlier than the date, ${post.date}`,
        );
      }
      if (post.cover !== undefined) {
        if (!existsSync(join(root, 'src/content/posts', folder, post.cover))) {
          problems.error(
            `${rel} → cover: the image ./${post.cover} is missing. Upload it again or remove it`,
          );
        }
      }

      const rendered = await render(fm.body, rel, post.id);
      const facts = takeFacts(rendered, rel, fm.bodyLine, problems);
      checkBodyImages(rendered.html, { root, rel, bodyLine: fm.bodyLine, folder }, problems);

      const slug = post.slug ?? folder;
      const shell: PostComputed = {
        folder,
        slug,
        url: `${settings.site.url}/${slug}/`,
        date,
        updated,
        authors: post.authors ?? [settings.site.author],
        description: post.description ?? post.subtitle ?? facts.excerpt,
        readingMinutes: facts.readingMinutes,
        excerpt: facts.excerpt,
        hasMath: facts.hasMath,
        cover: post.cover === undefined ? null : `/src/content/posts/${folder}/${post.cover}`,
        bodyLine: fm.bodyLine,
      };
      entries.push({
        id: post.id,
        data: { ...post, shell },
        filePath: rel,
        body: fm.body,
        rendered,
      });
    }),
  );
  return entries.sort((a, b) => a.filePath.localeCompare(b.filePath));
}

async function readPages(
  root: string,
  settings: Settings,
  problems: Problems,
  render: Render,
): Promise<StoredEntry[]> {
  const dir = join(root, 'src/content/pages');
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .sort();
  const entries: StoredEntry[] = [];
  await Promise.all(
    files.map(async (file) => {
      const rel = `src/content/pages/${file}`;
      const name = file.slice(0, -'.md'.length);
      const fm = readFrontMatter(readFileSync(join(dir, file), 'utf8'));
      if (!fm.ok) {
        reportFrontMatter(fm, rel, problems);
        return;
      }
      warnNoDraft(fm.data, rel, problems);
      const parsed = pageSchema.safeParse(fm.data);
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          problems.error(`${rel} → ${fieldPath(issue.path)}: ${issue.message}`);
        return;
      }
      const page = parsed.data;
      if (page.slug === undefined) {
        if (!isSlug(name)) {
          problems.error(
            `${rel}: a page file name may use only a–z, 0–9 and single hyphens, such as about-me. Rename the file, or set its slug`,
          );
          return;
        }
        if (isReserved(name)) {
          problems.error(
            `${rel} → slug: "${name}" is reserved for the site's own pages. Choose another slug`,
          );
        }
      }
      const rendered = await render(fm.body, rel, name);
      const facts = takeFacts(rendered, rel, fm.bodyLine, problems);
      checkBodyImages(rendered.html, { root, rel, bodyLine: fm.bodyLine, folder: null }, problems);
      const slug = page.slug ?? name;
      const shell: PageComputed = {
        name,
        slug,
        url: `${settings.site.url}/${slug}/`,
        description: page.description ?? facts.excerpt,
        hasMath: facts.hasMath,
        bodyLine: fm.bodyLine,
      };
      entries.push({ id: name, data: { ...page, shell }, filePath: rel, body: fm.body, rendered });
    }),
  );
  return entries.sort((a, b) => a.filePath.localeCompare(b.filePath));
}

function reportFrontMatter(
  fm: Exclude<ReturnType<typeof readFrontMatter>, { ok: true }>,
  rel: string,
  problems: Problems,
): void {
  if (fm.reason === 'missing') {
    problems.error(
      `${rel}: the file has no front matter. It must start with a line of three hyphens (---)`,
    );
  } else {
    problems.error(
      `${rel} → front matter, line ${String(fm.line)}: ${fm.message}. Check the quotes and indentation on that line`,
    );
  }
}

interface ImageCheckContext {
  root: string;
  rel: string;
  bodyLine: number;
  /** The post's folder under src/content/posts/, or null for a page. */
  folder: string | null;
}

/** A missing or unsupported body image is a build error; an empty alt or an outside image a warning. */
function checkBodyImages(
  html: string,
  { root, rel, bodyLine, folder }: ImageCheckContext,
  problems: Problems,
): void {
  for (const image of findImages(html)) {
    const where = image.line === null ? rel : `${rel}, line ${String(bodyLine - 1 + image.line)}`;
    if (image.alt.trim() === '') problems.warn(`${where}: ${IMAGE_MESSAGES.noAlt()}`);
    const resolved = resolveImageSrc(image.src, folder);
    if (resolved.kind === 'external') {
      problems.warn(`${where}: ${IMAGE_MESSAGES.external(image.src)}`);
    } else if (resolved.kind === 'invalid') {
      problems.error(`${where}: ${resolved.message}`);
    } else {
      const file = resolved.kind === 'media' ? `public${resolved.path}` : resolved.key.slice(1);
      if (!existsSync(join(root, file)))
        problems.error(`${where}: ${IMAGE_MESSAGES.missing(image.src)}`);
    }
  }
}
