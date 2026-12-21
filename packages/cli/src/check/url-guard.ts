// The URL guard (Tooling and release tab, Tests): every public post and page URL in the live site's
// manifest must exist in the new build or be the from of a redirect; unlisted posts compare by
// urlHash, so their addresses never appear. Skipped, with a notice, when the live manifest can't be
// read, as on the first deploy.
import { createHash } from 'node:crypto';
import { isDynamic, type Build } from './files.js';

interface Manifest {
  posts: ({ visibility: 'public'; url: string } | { visibility: 'unlisted'; urlHash: string })[];
  pages: string[];
}

export type FetchManifest = (url: string) => Promise<Manifest | null>;

const fetchLiveManifest: FetchManifest = async (url) => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    return response.ok ? ((await response.json()) as Manifest) : null;
  } catch {
    return null;
  }
};

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** Whether a path matches a redirect's from, placeholders included. */
function matchesRedirect(from: string, path: string): boolean {
  if (!isDynamic(from))
    return from === path || from === path.replace(/\/$/, '') || `${from}/` === path;
  const pattern = new RegExp(
    `^${from
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/:[A-Za-z]\w*/g, '[^/]+')
      .replace(/\*/g, '.*')}$`,
  );
  return pattern.test(path) || pattern.test(path.replace(/\/$/, ''));
}

export async function checkUrls(
  build: Build,
  fetchManifest: FetchManifest = fetchLiveManifest,
): Promise<{ problems: string[]; skipped?: string }> {
  const site = build.facts.siteUrl;
  // The placeholder address of a new site (Interfaces tab, site.json) has no live site to compare.
  if (site.replace(/\/$/, '') === 'https://example.com')
    return {
      problems: [],
      skipped: "site.json's url is still https://example.com, so there's no live site to compare",
    };
  const live = await fetchManifest(`${site}/_shell/manifest.json`);
  if (live === null)
    return {
      problems: [],
      skipped: `the live manifest at ${site}/_shell/manifest.json couldn't be read, as on a first deploy`,
    };
  const fresh = build.files.has('/_shell/manifest.json')
    ? (JSON.parse(build.read('/_shell/manifest.json')) as Manifest)
    : { posts: [], pages: [] };
  const servedPath = (path: string) =>
    build.files.has(`${path.replace(/\/?$/, '/')}index.html`) ||
    build.redirects.some((r) => matchesRedirect(r.from, path));
  const problems: string[] = [];
  const urls = [
    ...live.posts.flatMap((p) => (p.visibility === 'public' ? [p.url] : [])),
    ...live.pages,
  ];
  for (const url of urls) {
    const path = new URL(url).pathname;
    if (!servedPath(path))
      problems.push(`${path} is live now, but this build neither has it nor redirects it`);
  }
  const hashes = new Set([
    ...fresh.posts.flatMap((p) => (p.visibility === 'unlisted' ? [p.urlHash] : [])),
    ...build.redirects
      .filter((r) => !isDynamic(r.from))
      .map((r) => sha256(new URL(r.from.replace(/\/?$/, '/'), site).href)),
  ]);
  for (const post of live.posts) {
    if (post.visibility === 'unlisted' && !hashes.has(post.urlHash)) {
      problems.push(
        `an unlisted post (urlHash ${post.urlHash.slice(0, 12)}…) is live now, but this build neither has it nor redirects it`,
      );
    }
  }
  return { problems };
}
