// Files under /media/ that only drafts use (Build tab, Images, fonts and social cards). Astro copies
// public/ whole, so an image uploaded for a draft page would be public at its /media/ address before
// the page goes live. A file is dropped from dist/, with its variants, only when a draft's source
// names it and nothing the build publishes does: no page, feed, stylesheet, script, setting, redirect
// or private email names its address or its variants' hash. A file no draft names stays, since it may
// be a download linked from somewhere the build can't see.
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { IMAGE_EXTENSIONS } from './image-src.js';
import type { MediaEntry } from './media-ref.js';

/** Every /media/ address a source file names, decoded, without query or fragment. */
export function mediaRefs(text: string): Set<string> {
  const found = new Set<string>();
  for (const [match] of text.matchAll(/\/media\/[^\s"'`()<>[\]{}?#\\]+/g)) {
    const path = match.replace(/[.,;:!]+$/, '');
    try {
      found.add(decodeURI(path));
    } catch {
      found.add(path);
    }
  }
  return found;
}

/**
 * Whether a draft names this file's address in full, as written or encoded: followed by the end or a
 * character no file name continues with. It catches names `mediaRefs` stops short in, such as
 * `/media/figure (1).webp`, which Markdown allows in `<...>` and HTML in quotes.
 */
export function namesExactly(text: string, path: string): boolean {
  for (const form of new Set([path, encodeURI(path)])) {
    let at = text.indexOf(form);
    while (at !== -1) {
      if (!/[\w.~%/-]/.test(text.charAt(at + form.length))) return true;
      at = text.indexOf(form, at + 1);
    }
  }
  return false;
}

/** The /media/ address of every file under dist/media/. */
const mediaFiles = (dir: string, prefix = '/media'): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        return statSync(full).isDirectory()
          ? mediaFiles(full, `${prefix}/${name}`)
          : [`${prefix}/${name}`];
      });

/** Whether a published text names the file: its address, as written or encoded, or its variants. */
export function namesFile(text: string, path: string, hash: string | undefined): boolean {
  return (
    text.includes(path) ||
    text.includes(encodeURI(path)) ||
    (hash !== undefined && text.includes(`${hash}-`))
  );
}

const TEXT = new Set([
  '.html',
  '.xml',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.txt',
  '.md',
  '.yml',
  '.yaml',
  '.svg',
  '.webmanifest',
]);

const textFiles = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return textFiles(full);
        return TEXT.has(extname(name).toLowerCase()) || name.startsWith('_') ? [full] : [];
      });

/**
 * Removes from dist/ each /media/ file that only drafts name, and its variants. `drafts` holds the
 * source text of every post and page that isn't live; `published` lists the folders whose text
 * files the build publishes or sends. Returns the addresses it removed.
 */
export function dropDraftMedia(input: {
  dist: string;
  drafts: readonly string[];
  published: readonly string[];
  index: Record<string, MediaEntry>;
}): string[] {
  const { dist, index } = input;
  const candidates = new Set<string>();
  for (const text of input.drafts)
    for (const path of mediaRefs(text))
      if (existsSync(join(dist, ...path.slice(1).split('/')))) candidates.add(path);
  const files = input.drafts.length === 0 ? [] : mediaFiles(join(dist, 'media'));
  for (const path of files)
    if (!candidates.has(path) && input.drafts.some((text) => namesExactly(text, path)))
      candidates.add(path);
  if (candidates.size === 0) return [];
  for (const file of input.published.flatMap(textFiles)) {
    if (file.startsWith(join(dist, 'media') + '/')) continue;
    const text = readFileSync(file, 'utf8');
    for (const path of candidates)
      if (namesFile(text, path, index[path]?.hash)) candidates.delete(path);
    if (candidates.size === 0) return [];
  }
  for (const path of candidates) {
    rmSync(join(dist, ...path.slice(1).split('/')), { force: true });
    const hash = index[path]?.hash;
    const variants = join(dist, '_astro/media');
    if (hash !== undefined && existsSync(variants))
      for (const name of readdirSync(variants))
        if (name.startsWith(`${hash}-`)) rmSync(join(variants, name), { force: true });
  }
  return [...candidates].sort();
}

/**
 * Removes from dist/_astro/ each copy of an image kept in the folder of a post that isn't live
 * (§17.2, draft privacy). Vite copies every image under src/content/posts/ into _astro/, under its
 * own name and a hash, whether or not a published page shows it. A copy is found by its bytes, and
 * stays when anything the build publishes or sends names it. `draftFolders` holds the folders of
 * the posts that aren't live. Returns the paths it removed, relative to dist.
 */
export function dropDraftPostImages(input: {
  dist: string;
  draftFolders: readonly string[];
  published: readonly string[];
}): string[] {
  const assets = join(input.dist, '_astro');
  if (input.draftFolders.length === 0 || !existsSync(assets)) return [];
  const images = input.draftFolders.flatMap((folder) =>
    !existsSync(folder)
      ? []
      : readdirSync(folder, { recursive: true, withFileTypes: true })
          .filter(
            (entry) =>
              entry.isFile() &&
              (IMAGE_EXTENSIONS as readonly string[]).includes(extname(entry.name).toLowerCase()),
          )
          .map((entry) => join(entry.parentPath, entry.name)),
  );
  if (images.length === 0) return [];
  const bySize = new Map<number, Buffer[]>();
  for (const image of images) {
    const bytes = readFileSync(image);
    bySize.set(bytes.length, [...(bySize.get(bytes.length) ?? []), bytes]);
  }
  const candidates = new Set<string>();
  for (const name of readdirSync(assets)) {
    const full = join(assets, name);
    if (!statSync(full).isFile()) continue;
    const same = bySize.get(statSync(full).size);
    if (same === undefined) continue;
    const bytes = readFileSync(full);
    if (same.some((source) => source.equals(bytes))) candidates.add(name);
  }
  if (candidates.size === 0) return [];
  for (const file of input.published.flatMap(textFiles)) {
    const text = readFileSync(file, 'utf8');
    for (const name of candidates) if (text.includes(name)) candidates.delete(name);
    if (candidates.size === 0) return [];
  }
  for (const name of candidates) rmSync(join(assets, name), { force: true });
  return [...candidates].map((name) => `_astro/${basename(name)}`).sort();
}
