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
import { readBlockFiles } from './block-files.js';
import { devFrames, readFrameFile, sealedFrame, type Frame } from './frames.js';
import { recordWarnings } from '../warnings.js';
import type { EventFact } from '../markdown/event.js';
import type { RecipeFact } from '../markdown/recipe.js';
import type { ModuleUse, Picture } from '../markdown/remark-blocks.js';
import { FRAMES, type SimulationFact } from '../markdown/simulation.js';
import { blockOptions } from '../markdown/pipeline.js';
import { withTranslation } from '../markdown/translation.js';
import { markdownFingerprint } from '../markdown/processor.js';

export type CollectionName = 'posts' | 'pages' | 'authors' | 'tags';

type Rendered = Awaited<ReturnType<LoaderContext['renderMarkdown']>>;

/** A recipe as the loader keeps it, and whether its print page is built. */
export type PrintableRecipe = RecipeFact & { printable: boolean };

/** An event as the loader keeps it, and whether its calendar file is built. */
export type PublishedEvent = EventFact & { published: boolean };

/** A simulation as the loader keeps it: its frame, or null when only its picture shows. */
export type PlacedSimulation = SimulationFact & { frame: Frame | null };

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
  charts: Picture[];
  hasMath: boolean;
  /** The blocks of the site's files it uses, whose CSS its page loads (CP-0008). */
  blocks: string[];
  /** Whether the body holds a code block that gets a Copy button (CP-0007). */
  hasCode: boolean;
  /** Whether the body holds a comparison that loads compare.js (CP-0007). */
  hasCompare: boolean;
  /** Its recipes while Post blocks are on, and whether each gets a print page (CP-0007). */
  recipes: PrintableRecipe[];
  /** Its events while Post blocks are on, and whether each gets a calendar file (CP-0007). */
  events: PublishedEvent[];
  /** Its simulations while Post blocks are on, and the frame each opens (CP-0007). */
  simulations: PlacedSimulation[];
  /** Its blocks that modules draw, while Post blocks and the module are on (CP-0008). */
  moduleBlocks: ModuleUse[];
  /** `/src/content/posts/<folder>/<file>`, the key in virtual:shell/post-images, or null. */
  cover: string | null;
  bodyLine: number;
}

export interface PageComputed {
  charts: Picture[];
  hasCode: boolean;
  hasCompare: boolean;
  recipes: PrintableRecipe[];
  events: PublishedEvent[];
  simulations: PlacedSimulation[];
  moduleBlocks: ModuleUse[];
  name: string;
  slug: string;
  url: string;
  description: string;
  hasMath: boolean;
  blocks: string[];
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
    context.watcher === undefined
      ? markdownFingerprint(context.config, {
          ...settings.features,
          blocks: blockOptions(settings, readBlockFiles(root).kinds),
        })
      : null;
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
      const {
        readingMinutes,
        excerpt,
        hasMath,
        shellWarnings,
        shellCharts,
        shellCode,
        shellCompare,
        shellBlocks,
        shellRecipes,
        shellEvents,
        shellSimulations,
        shellModuleBlocks,
      } = frontmatter;
      return {
        ...rendered,
        metadata: {
          ...rendered.metadata,
          frontmatter: {
            readingMinutes,
            excerpt,
            hasMath,
            shellWarnings,
            shellCharts,
            shellCode,
            shellCompare,
            shellBlocks,
            shellRecipes,
            shellEvents,
            shellSimulations,
            shellModuleBlocks,
          },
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
  printRecipes(posts, pages, postFacts, pageFacts, problems);
  publishEvents(posts, pages, postFacts, pageFacts, problems);
  placeFrames(root, posts, pages, postFacts, pageFacts, problems, context.watcher !== undefined);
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

/**
 * Which recipes get a print page at /_shell/print/<id>/ (CP-0007): those of live posts and pages,
 * the oldest post first and then pages by name, each id going to the first that uses it. Another
 * live entry with the same id, such as a duplicated post, is told so and gets no print page.
 */
export function printRecipes(
  posts: StoredEntry[],
  pages: StoredEntry[],
  postFacts: PostFacts[],
  pageFacts: PageFacts[],
  problems: Problems,
): void {
  const owners = new Map<string, string>();
  for (const { entry } of liveInOrder(posts, pages, postFacts, pageFacts)) {
    for (const recipe of (entry.data.shell as PostComputed | PageComputed).recipes) {
      const owner = owners.get(recipe.id);
      if (owner === undefined) {
        owners.set(recipe.id, entry.filePath);
        recipe.printable = true;
      } else {
        problems.warn(
          `${entry.filePath}: the recipe id ${recipe.id} is already used by ${owner}, so this recipe gets no print page. Give it its own id`,
        );
      }
    }
  }
}

/**
 * Which events get a calendar file at /_shell/events/<id>.ics (CP-0007), by the same rule as print
 * pages: live entries only, the first to use an id keeps it, and another is told so.
 */
export function publishEvents(
  posts: StoredEntry[],
  pages: StoredEntry[],
  postFacts: PostFacts[],
  pageFacts: PageFacts[],
  problems: Problems,
): void {
  const owners = new Map<string, string>();
  for (const { entry } of liveInOrder(posts, pages, postFacts, pageFacts)) {
    for (const event of (entry.data.shell as PostComputed | PageComputed).events) {
      const owner = owners.get(event.id);
      if (owner === undefined) {
        owners.set(event.id, entry.filePath);
        event.published = true;
      } else {
        problems.warn(
          `${entry.filePath}: the event id ${event.id} is already used by ${owner}, so this event gets no calendar file. Give it its own id`,
        );
      }
    }
  }
}

/**
 * Which simulations open a frame at /_shell/frames/<hash>.html (CP-0007): those of live posts and
 * pages whose file can be used. The file is read at each build, never taken from the cache, so a
 * change to it alone gets a new address. A post that isn't live is told of a problem and keeps no
 * trace of its file, except under astro dev, which draws drafts.
 */
export function placeFrames(
  root: string,
  posts: StoredEntry[],
  pages: StoredEntry[],
  postFacts: PostFacts[],
  pageFacts: PageFacts[],
  problems: Problems,
  dev = false,
): void {
  const documents: Parameters<typeof sealedFrame>[3] = new Map();
  const place = (entry: StoredEntry, folder: string | null, live: boolean): void => {
    const { simulations, bodyLine } = entry.data.shell as PostComputed | PageComputed;
    for (const simulation of simulations) {
      if (simulation.settings !== undefined) {
        if (!(live || dev)) continue;
        const { file, settings } = simulation;
        simulation.frame = sealedFrame(root, file, settings, documents);
        if (dev && simulation.frame !== null)
          devFrames.set(`${FRAMES}${simulation.frame.hash}.html`, simulation.frame);
        continue;
      }
      const at = simulation.line === null ? '' : `, line ${String(bodyLine - 1 + simulation.line)}`;
      const read = readFrameFile(root, simulation.file, folder);
      for (const message of 'problem' in read ? [read.problem] : read.warnings)
        problems.warn(`${entry.filePath}${at}: ${message}`);
      if ('problem' in read || !(live || dev)) continue;
      simulation.frame = { hash: read.hash, file: read.file };
      if (dev) devFrames.set(`${FRAMES}${read.hash}.html`, simulation.frame);
    }
  };
  posts.forEach((entry, i) => {
    place(entry, (entry.data.shell as PostComputed).folder, postFacts[i]?.live === true);
  });
  pages.forEach((entry, i) => {
    place(entry, null, pageFacts[i]?.live === true);
  });
}

/** Live posts, oldest first, then live pages by name. */
function liveInOrder(
  posts: StoredEntry[],
  pages: StoredEntry[],
  postFacts: PostFacts[],
  pageFacts: PageFacts[],
): { entry: StoredEntry }[] {
  return [
    ...posts
      .map((entry, i) => ({ entry, live: postFacts[i]?.live === true }))
      .sort(
        (a, b) =>
          (a.entry.data.shell as PostComputed).date.getTime() -
            (b.entry.data.shell as PostComputed).date.getTime() ||
          a.entry.id.localeCompare(b.entry.id),
      ),
    ...pages
      .map((entry, i) => ({ entry, live: pageFacts[i]?.live === true }))
      .sort((a, b) => a.entry.id.localeCompare(b.entry.id)),
  ].filter((e) => e.live);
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
  charts: Picture[];
  hasMath: boolean;
  hasCode: boolean;
  hasCompare: boolean;
  blocks: string[];
  recipes: RecipeFact[];
  events: EventFact[];
  simulations: SimulationFact[];
  moduleBlocks: ModuleUse[];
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
    charts: (fm.shellCharts ?? []) as Picture[],
    hasCode: fm.shellCode === true,
    hasCompare: fm.shellCompare === true,
    blocks: (fm.shellBlocks ?? []) as string[],
    recipes: (fm.shellRecipes ?? []) as RecipeFact[],
    events: (fm.shellEvents ?? []) as EventFact[],
    simulations: (fm.shellSimulations ?? []) as SimulationFact[],
    moduleBlocks: (fm.shellModuleBlocks ?? []) as ModuleUse[],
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

      const { body, warning } = await withTranslation(fm.body, post.translation);
      if (warning !== null) problems.warn(`${rel} → ${warning}`);
      const rendered = await render(body, rel, post.id);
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
        charts: facts.charts,
        hasMath: facts.hasMath,
        hasCode: facts.hasCode,
        hasCompare: facts.hasCompare,
        blocks: facts.blocks,
        recipes: facts.recipes.map((recipe) => ({ ...recipe, printable: false })),
        events: facts.events.map((event) => ({ ...event, published: false })),
        simulations: facts.simulations.map((s) => ({ ...s, frame: null })),
        moduleBlocks: facts.moduleBlocks,
        cover: post.cover === undefined ? null : `/src/content/posts/${folder}/${post.cover}`,
        bodyLine: fm.bodyLine,
      };
      entries.push({
        id: post.id,
        data: { ...post, shell },
        filePath: rel,
        body,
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
      const { body, warning } = await withTranslation(fm.body, page.translation);
      if (warning !== null) problems.warn(`${rel} → ${warning}`);
      const rendered = await render(body, rel, name);
      const facts = takeFacts(rendered, rel, fm.bodyLine, problems);
      checkBodyImages(rendered.html, { root, rel, bodyLine: fm.bodyLine, folder: null }, problems);
      const slug = page.slug ?? name;
      const shell: PageComputed = {
        name,
        slug,
        url: `${settings.site.url}/${slug}/`,
        description: page.description ?? facts.excerpt,
        charts: facts.charts,
        hasMath: facts.hasMath,
        hasCode: facts.hasCode,
        hasCompare: facts.hasCompare,
        blocks: facts.blocks,
        recipes: facts.recipes.map((recipe) => ({ ...recipe, printable: false })),
        events: facts.events.map((event) => ({ ...event, published: false })),
        simulations: facts.simulations.map((s) => ({ ...s, frame: null })),
        moduleBlocks: facts.moduleBlocks,
        bodyLine: fm.bodyLine,
      };
      entries.push({ id: name, data: { ...page, shell }, filePath: rel, body, rendered });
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
