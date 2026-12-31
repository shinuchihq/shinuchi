// Machine files (Interfaces tab, Machine files; Build tab, Machine files).
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isoSeconds } from '../content/dates.js';
import type { Problems } from '../errors.js';
import { isDynamic, type RedirectRule } from './redirects.js';

export const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');

export interface BuildJson {
  version: 1;
  generator: string;
  builtAt: string;
  commit: string | null;
  branch: string | null;
}

interface ManifestPost {
  id: string;
  url: string;
  title: string;
  date: Date;
  updated: Date | null;
  visibility: 'public' | 'unlisted';
}

export interface ManifestInput {
  generator: string;
  builtAt: string;
  commit: string | null;
  site: string;
  /** Live posts, newest first. */
  posts: readonly ManifestPost[];
  /** Live page URLs. */
  pages: readonly string[];
  redirects: readonly RedirectRule[];
}

/** `/_shell/manifest.json`: live posts only, unlisted ones as the hash of their URL (D28). */
export function buildManifest(input: ManifestInput) {
  return {
    version: 1,
    generator: input.generator,
    builtAt: input.builtAt,
    commit: input.commit,
    site: input.site,
    posts: input.posts.map((post) =>
      post.visibility === 'unlisted'
        ? { visibility: 'unlisted', urlHash: sha256Hex(post.url) }
        : {
            visibility: 'public',
            id: post.id,
            url: post.url,
            title: post.title,
            date: isoSeconds(post.date),
            updated: post.updated === null ? null : isoSeconds(post.updated),
          },
    ),
    pages: [...input.pages],
    redirects: input.redirects
      .filter((rule) => !rule.unlistedTarget)
      .map(({ from, to, status }) => ({ from, to, status })),
  };
}

export interface PrivateItem {
  key: string;
  kind: 'issue' | 'test';
  postId: string;
  url: string;
  publishedAt: string;
  subject: string;
  preheader: string;
  html: string;
  text: string;
  contentHash: string;
}

export interface PrivateOutbox {
  version: 1;
  builtAt: string;
  nextScheduledAt: string | null;
  repo: string | null;
  /** The branch the build came from (CP-0004), or null when the build can't tell. */
  branch: string | null;
  settings: Record<string, unknown>;
  items: PrivateItem[];
}

/**
 * Writes `.shell/private-outbox.js` and `.shell/items/` (Build tab, Writing .shell/). Wrangler's
 * default module rules load the .html and .txt imports as text, and the alias in wrangler.jsonc
 * points `@shinuchi/private-outbox` at the file. The build always writes it, items or not.
 */
export function writePrivateOutbox(shellDir: string, outbox: PrivateOutbox): void {
  rmSync(shellDir, { recursive: true, force: true });
  mkdirSync(join(shellDir, 'items'), { recursive: true });
  const imports: string[] = [];
  const items: string[] = [];
  outbox.items.forEach((item, n) => {
    writeFileSync(join(shellDir, 'items', `${String(n)}.html`), item.html);
    writeFileSync(join(shellDir, 'items', `${String(n)}.txt`), item.text);
    imports.push(
      `import i${String(n)}html from './items/${String(n)}.html';`,
      `import i${String(n)}text from './items/${String(n)}.txt';`,
    );
    const rest = {
      key: item.key,
      kind: item.kind,
      postId: item.postId,
      url: item.url,
      publishedAt: item.publishedAt,
      subject: item.subject,
      preheader: item.preheader,
      contentHash: item.contentHash,
    };
    items.push(
      `    { ...${JSON.stringify(rest)}, html: i${String(n)}html, text: i${String(n)}text },`,
    );
  });
  const body = [
    '// Written by @shinuchi/core at build. Bundled into the Worker and never served (§8.3).',
    ...imports,
    '',
    'export default {',
    '  version: 1,',
    `  builtAt: ${JSON.stringify(outbox.builtAt)},`,
    `  nextScheduledAt: ${JSON.stringify(outbox.nextScheduledAt)},`,
    `  repo: ${JSON.stringify(outbox.repo)},`,
    `  branch: ${JSON.stringify(outbox.branch)},`,
    `  settings: ${JSON.stringify(outbox.settings)},`,
    '  items: [',
    ...items,
    '  ],',
    '};',
    '',
  ];
  writeFileSync(join(shellDir, 'private-outbox.js'), body.join('\n'));
}

const FILE_LIMIT = 18_000;
const FILE_SIZE_LIMIT = 25 * 1024 * 1024;

/** Counts the files in dist/ and stops on Cloudflare's limits (Build tab, Build errors). */
export function countFiles(distDir: string, problems: Problems): number {
  let count = 0;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      count += 1;
      const size = statSync(path).size;
      if (size > FILE_SIZE_LIMIT) {
        const rel = relative(distDir, path).split('\\').join('/');
        problems.error(
          `public/${rel} is ${String(Math.round(size / 1_000_000))} MB. Cloudflare serves files up to 25 MiB. Host it elsewhere and link to it, or use the r2 module`,
        );
      }
    }
  };
  walk(distDir);
  if (count > FILE_LIMIT) {
    problems.error(
      `The build has ${count.toLocaleString('en')} files. Cloudflare allows 20,000 in a deployment and Shinuchi stops at 18,000. Remove unused files from public/, or move large archives to the r2 module`,
    );
  }
  return count;
}

/** .shell/check.json: what shinuchi check enforces, from this build (Tooling and release tab, Tests). */
export interface CheckFacts {
  /**
   * Pages with block scripts (CP-0007): `scripts` names the entry scripts each must load, and
   * `files` every file the block scripts may fetch, counted in full against `maxBytes`.
   */
  blocks?: {
    pages: string[];
    maxBytes: number;
    files: string[];
    scripts?: Record<string, string[]>;
    /** Modules' block scripts (CP-0008): each one file, against its own `maxBytes` instead. */
    modules?: { name: string; src: string; maxBytes: number }[];
  };
  /** Sealed frames (CP-0007): each file under /_shell/frames/, and the pages that may open one. */
  frames?: { files: string[]; pages: string[] };
  version: 1;
  siteUrl: string;
  headers: string;
  origins: string[];
  contrast: string[];
  fontFiles: number;
  drafts: { id: string; text: string }[];
  redirects: { static: number; dynamic: number };
  /** site.postalAddress, which every email must show (§12.7). */
  postalAddress?: string;
}

export function checkFacts(input: {
  siteUrl: string;
  headers: string;
  checks: { contrast: string[]; fontFiles: number; origins: string[] };
  drafts: CheckFacts['drafts'];
  rules: readonly Pick<RedirectRule, 'from'>[];
  postalAddress: string;
}): CheckFacts {
  const dynamic = input.rules.filter((r) => isDynamic(r.from)).length;
  return {
    version: 1,
    siteUrl: input.siteUrl,
    headers: input.headers,
    origins: input.checks.origins,
    contrast: input.checks.contrast,
    fontFiles: input.checks.fontFiles,
    drafts: input.drafts,
    redirects: { static: input.rules.length - dynamic, dynamic },
    postalAddress: input.postalAddress,
  };
}
