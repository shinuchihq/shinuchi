// oEmbed for video embeds (Build tab, Body rendering, step 2). The build asks the provider for the
// video's title and thumbnail, with a 10-second timeout, and caches each answer by URL in
// oembed.json in the build cache for 30 days. A failed request is recorded too, with no
// title, so the next build tries again and astro:build:done can name it in a warning. Readers never
// reach the video site: the thumbnail is copied onto the site at build.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type EmbedProvider = 'youtube' | 'vimeo';

export interface EmbedFacts {
  title: string;
  /** The provider's thumbnail URL, on i.ytimg.com or i.vimeocdn.com, or null. */
  thumbnail: string | null;
}

interface OembedCacheEntry {
  /** When the answer was fetched, in milliseconds since 1970. */
  at: number;
  title?: string;
  thumbnail?: string | null;
  /** Set when the request failed; such an entry is retried on the next build. */
  failed?: string;
}

export type OembedCache = Record<string, OembedCacheEntry>;

const OEMBED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;
const THUMBNAIL_HOSTS = new Set(['i.ytimg.com', 'i.vimeocdn.com']);

function oembedEndpoint(provider: EmbedProvider, url: string): string {
  const encoded = encodeURIComponent(url);
  return provider === 'youtube'
    ? `https://www.youtube.com/oembed?format=json&url=${encoded}`
    : `https://vimeo.com/api/oembed.json?url=${encoded}`;
}

export function fallbackTitle(provider: EmbedProvider): string {
  return provider === 'youtube' ? 'Video on YouTube' : 'Video on Vimeo';
}

/** The title and thumbnail from an oEmbed answer, or null when the answer has no usable title. */
export function readOembed(body: unknown): EmbedFacts | null {
  if (typeof body !== 'object' || body === null) return null;
  const { title, thumbnail_url: thumbnailUrl } = body as Record<string, unknown>;
  if (typeof title !== 'string' || title.trim() === '') return null;
  let thumbnail: string | null = null;
  if (typeof thumbnailUrl === 'string') {
    try {
      const parsed = new URL(thumbnailUrl);
      if (parsed.protocol === 'https:' && THUMBNAIL_HOSTS.has(parsed.hostname))
        thumbnail = parsed.href;
    } catch {
      // Not a URL: the card goes without a thumbnail.
    }
  }
  return { title: title.trim().slice(0, 300), thumbnail };
}

export function readOembedCache(file: string): OembedCache {
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as OembedCache) : {};
  } catch {
    return {};
  }
}

export interface OembedOptions {
  cacheFile: string;
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * A lookup that answers each URL once per build: from the cache while it is fresh, else from the
 * provider. It resolves to null when the provider can't be reached or gives no title.
 */
export function createOembed(
  options: OembedOptions,
): (provider: EmbedProvider, url: string) => Promise<EmbedFacts | null> {
  const fetcher = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let cache: OembedCache | null = null;
  const pending = new Map<string, Promise<EmbedFacts | null>>();

  const save = (): void => {
    try {
      mkdirSync(dirname(options.cacheFile), { recursive: true });
      writeFileSync(options.cacheFile, `${JSON.stringify(cache, null, 2)}\n`);
    } catch {
      // A read-only cache folder only costs a refetch next time.
    }
  };

  const ask = async (provider: EmbedProvider, url: string): Promise<EmbedFacts | null> => {
    cache ??= readOembedCache(options.cacheFile);
    const cached = cache[url];
    if (cached?.title !== undefined && now() - cached.at < OEMBED_TTL_MS) {
      return { title: cached.title, thumbnail: cached.thumbnail ?? null };
    }
    let facts: EmbedFacts | null = null;
    let failure = 'no title in the answer';
    try {
      const response = await fetcher(oembedEndpoint(provider, url), {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      });
      if (response.ok) facts = readOembed(await response.json());
      else failure = `HTTP ${String(response.status)}`;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    cache[url] = facts === null ? { at: now(), failed: failure } : { at: now(), ...facts };
    save();
    return facts;
  };

  return (provider, url) => {
    let promise = pending.get(url);
    if (promise === undefined) {
      promise = ask(provider, url);
      pending.set(url, promise);
    }
    return promise;
  };
}

/** The URLs whose lookup failed at or after `since`, for the build's warnings. */
export function failedSince(cache: OembedCache, since: number): string[] {
  return Object.entries(cache)
    .filter(([, entry]) => entry.failed !== undefined && entry.at >= since)
    .map(([url]) => url);
}
