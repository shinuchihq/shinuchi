// Reading the gallery (CP-0008, The gallery): a list of reviewed blocks and a list of advisories, two
// JSON files in one public repository, fetched only while the Blocks page is open. The files' shape
// is internal and may change with the gallery's own checks. Nothing here changes a site: a block is
// fetched only when the writer picks it, checked against the hash in the list, and reviewed like any
// other file. When the gallery can't be reached, the blocks a site has keep working. Browser-safe.
import { BLOCK_NAME, type Tier } from '../../markdown/block-file.js';

/** The repository CP-0008 names. It isn't open; until it can be read, the page doesn't mention it. */
export const GALLERY = 'shinuchihq/gallery';

export interface GalleryEntry {
  name: string;
  title: string;
  description: string;
  license: string;
  tier: Tier;
  category: string;
  /** The entry's file in the gallery, and the SHA-256 of the version that was reviewed. */
  file: string;
  sha256: string;
  /** The day this version was accepted, YYYY-MM-DD. */
  updated: string;
  maintainers: string[];
  /** Who maintained it before, when that changed. */
  formerly: string[];
}

export interface Advisory {
  name: string;
  /** The versions it is about; none means every one. */
  sha256: string[];
  date: string;
  message: string;
}

export interface Gallery {
  entries: GalleryEntry[];
  advisories: Advisory[];
}

export type ReadGalleryFile = (path: string) => Promise<string>;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const words = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max ? value : null;
const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v) => words(v, 80) !== null).map(String) : [];
const HASH = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Entries that don't read are left out: a mistake in one can't hide the rest. */
export function parseCatalogue(source: string): GalleryEntry[] {
  const list = record(JSON.parse(source));
  if (list?.version !== 1 || !Array.isArray(list.entries)) throw new Error('unknown catalogue');
  return (list.entries as unknown[])
    .flatMap((value) => {
      const entry = record(value);
      const name = words(entry?.name, 81);
      const title = words(entry?.title, 80);
      const description = words(entry?.description, 300);
      const license = words(entry?.license, 64);
      const file = words(entry?.file, 200);
      const sha256 = words(entry?.sha256, 64);
      const updated = words(entry?.updated, 10);
      if (
        entry === null ||
        name === null ||
        !BLOCK_NAME.test(name) ||
        title === null ||
        description === null ||
        license === null ||
        file === null ||
        !/^[a-z0-9][\w./-]*\.block\.html$/i.test(file) ||
        file.includes('..') ||
        sha256 === null ||
        !HASH.test(sha256) ||
        updated === null ||
        !DAY.test(updated) ||
        (entry.tier !== 'template' && entry.tier !== 'sealed') ||
        // A block with code of its own is listed only once a person has read this version of it.
        (entry.tier === 'sealed' && entry.reviewed !== true)
      )
        return [];
      const tier: Tier = entry.tier;
      return [
        {
          name,
          title,
          description,
          license,
          tier,
          category: words(entry.category, 40) ?? 'Other',
          file,
          sha256,
          updated,
          maintainers: names(entry.maintainers),
          formerly: names(entry.formerly),
        },
      ];
    })
    .sort((a, b) =>
      a.updated === b.updated ? (a.name < b.name ? -1 : 1) : a.updated < b.updated ? 1 : -1,
    );
}

export function parseAdvisories(source: string): Advisory[] {
  const list = record(JSON.parse(source));
  if (list?.version !== 1 || !Array.isArray(list.advisories)) throw new Error('unknown advisories');
  return (list.advisories as unknown[]).flatMap((value) => {
    const advisory = record(value);
    const name = words(advisory?.name, 81);
    const message = words(advisory?.message, 500);
    if (advisory === null || name === null || message === null) return [];
    return [
      {
        name,
        message,
        date: words(advisory.date, 10) ?? '',
        sha256: names(advisory.sha256).filter((hash) => HASH.test(hash)),
      },
    ];
  });
}

export async function readGallery(read: ReadGalleryFile): Promise<Gallery> {
  const [catalogue, advisories] = await Promise.all([
    read('catalogue.json'),
    read('advisories.json'),
  ]);
  return { entries: parseCatalogue(catalogue), advisories: parseAdvisories(advisories) };
}

export async function sha256(source: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The reviewed file of an entry; throws when the gallery now holds something else there. */
export async function readEntry(entry: GalleryEntry, read: ReadGalleryFile): Promise<string> {
  const source = await read(entry.file);
  if ((await sha256(source)) !== entry.sha256)
    throw new Error('The gallery changed while this page was open. Reload the page and try again.');
  return source;
}

export const advisoryFor = (
  name: string,
  hash: string,
  advisories: readonly Advisory[],
): Advisory | undefined =>
  advisories.find((a) => a.name === name && (a.sha256.length === 0 || a.sha256.includes(hash)));

/** The gallery's files through GitHub's API, which the admin's policy already allows (§15.1). */
export const githubGallery =
  (token: string | null, fetcher: typeof fetch = (...args) => fetch(...args)): ReadGalleryFile =>
  async (path) => {
    const response = await fetcher(`https://api.github.com/repos/${GALLERY}/contents/${path}`, {
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github.raw+json',
        ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
      },
    });
    if (!response.ok) throw new Error(`The gallery answered ${String(response.status)}.`);
    return response.text();
  };
