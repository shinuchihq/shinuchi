// Reading a build for shinuchi check: every file in dist/, the HTML pages, the static redirects and
// .shell/check.json.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { CheckFacts } from '@shinuchi/core/cli';

export type { CheckFacts };

export interface Build {
  root: string;
  dist: string;
  /** Every file under dist/, as URL paths such as /about/index.html. */
  files: Set<string>;
  sizes: Map<string, number>;
  facts: CheckFacts;
  /** The redirect rules from dist/_redirects. */
  redirects: { from: string; to: string; status: number }[];
  read: (path: string) => string;
}

export function readBuild(root: string): Build | string {
  const dist = join(root, 'dist');
  const factsFile = join(root, '.shell/check.json');
  if (!existsSync(dist) || !existsSync(factsFile)) {
    return "There's no build to check. Run astro build first, then shinuchi check.";
  }
  const files = new Set<string>();
  const sizes = new Map<string, number>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else {
        const path = `/${relative(dist, full).split(sep).join('/')}`;
        files.add(path);
        sizes.set(path, stat.size);
      }
    }
  };
  walk(dist);
  const redirectsFile = join(dist, '_redirects');
  const redirects = existsSync(redirectsFile)
    ? readFileSync(redirectsFile, 'utf8')
        .split('\n')
        .map((line) => line.trim().split(/\s+/))
        .filter((parts) => parts.length >= 2 && parts[0]?.startsWith('/') === true)
        .map(([from = '', to = '', status = '301']) => ({ from, to, status: Number(status) }))
    : [];
  return {
    root,
    dist,
    files,
    sizes,
    facts: JSON.parse(readFileSync(factsFile, 'utf8')) as CheckFacts,
    redirects,
    read: (path) => readFileSync(join(dist, path), 'utf8'),
  };
}

export const isDynamic = (from: string) => from.includes(':') || from.includes('*');

/** The HTML pages, as URL paths. */
/**
 * The site's HTML pages. Files under /_shell/ are machine files, not pages: an issue's email HTML
 * there holds the provider's unsubscribe placeholder and no CSP, and the email check covers it.
 */
export const htmlPages = (build: Build) =>
  [...build.files].filter((f) => f.endsWith('.html') && !f.startsWith('/_shell/'));

/** A page's URL path, such as /about/ for /about/index.html. */
export const pageUrl = (file: string) =>
  file.endsWith('/index.html') ? file.slice(0, -'index.html'.length) : file;

export function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
