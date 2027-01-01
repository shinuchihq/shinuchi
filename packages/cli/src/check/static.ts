// The static checks of shinuchi check (Tooling and release tab, Tests): links, feed, headers and CSP,
// platform limits, draft privacy and contrast. Each returns its problems; none means it passes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeEntities, htmlPages, isDynamic, pageUrl, type Build } from './files.js';
import { xmlProblems } from './xml.js';

const WORKER_PREFIXES = ['/api/', '/oauth/'];

/** Decodes a URL part, or keeps it as written when its percent escapes are broken. */
function decoded(part: string, decode: (s: string) => string = decodeURI): string {
  try {
    return decode(part);
  } catch {
    return part;
  }
}

/** Whether a URL path is served: a file, a directory index, or the from of a static redirect. */
function served(build: Build, path: string): boolean {
  const clean = decoded(path);
  if (build.files.has(clean)) return true;
  if (clean.endsWith('/') && build.files.has(`${clean}index.html`)) return true;
  if (!clean.endsWith('/') && build.files.has(`${clean}/index.html`)) return true;
  const statics = build.redirects.filter((r) => !isDynamic(r.from)).map((r) => r.from);
  return (
    statics.includes(clean) ||
    statics.includes(clean.endsWith('/') ? clean.slice(0, -1) : `${clean}/`)
  );
}

function targetFile(build: Build, path: string): string | null {
  const clean = decoded(path);
  if (build.files.has(clean)) return clean;
  if (build.files.has(`${clean.replace(/\/?$/, '/')}index.html`))
    return `${clean.replace(/\/?$/, '/')}index.html`;
  return null;
}

const ATTRIBUTES = `(?:"[^"]*"|'[^']*'|[^"'>])*`;
const MARKUP = new RegExp(
  `<!--[\\s\\S]*?-->|(<(script|style)(?=[\\s/>])${ATTRIBUTES}>)[\\s\\S]*?</\\2\\s*>|<[a-z]${ATTRIBUTES}>`,
  'gi',
);

/** A document's start tags alone, so an attribute shown as code, or inside a script or a comment, isn't read as one. */
const startTags = (html: string): string =>
  [...html.matchAll(MARKUP)].map((m) => m[1] ?? (m[0].startsWith('<!--') ? '' : m[0])).join('\n');

const idsCache = new Map<string, Set<string>>();
function idsOf(build: Build, file: string): Set<string> {
  let ids = idsCache.get(file);
  if (ids === undefined) {
    ids = new Set(
      [...startTags(build.read(file)).matchAll(/\s(?:id|name)="([^"]+)"/g)].map((m) =>
        decodeEntities(m[1] ?? ''),
      ),
    );
    idsCache.set(file, ids);
  }
  return ids;
}

/** Every internal href and src reaches a file, a directory index or a static redirect, and every #fragment an id. */
export function checkLinks(build: Build): string[] {
  idsCache.clear();
  const site = new URL(build.facts.siteUrl || 'https://example.com');
  const problems: string[] = [];
  for (const file of htmlPages(build)) {
    const html = startTags(build.read(file));
    const base = new URL(pageUrl(file), site);
    const values = [
      ...[...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1] ?? ''),
      // Meta content holds URLs such as og:image, but also colours and text: only absolute ones count.
      ...[...html.matchAll(/\scontent="(https?:\/\/[^"]*)"/g)].map((m) => m[1] ?? ''),
      ...[...html.matchAll(/\ssrcset="([^"]*)"/g)].flatMap((m) =>
        (m[1] ?? '').split(',').map((part) => part.trim().split(/\s+/)[0] ?? ''),
      ),
    ].map(decodeEntities);
    for (const raw of new Set(values)) {
      if (raw === '' || /^(mailto|tel|data|javascript):/i.test(raw)) continue;
      let url: URL;
      try {
        url = new URL(raw, base);
      } catch {
        continue;
      }
      if (url.origin !== site.origin) continue;
      if (WORKER_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) continue;
      if (!served(build, url.pathname)) {
        problems.push(`${pageUrl(file)} links to ${url.pathname}, which isn't in the build`);
        continue;
      }
      if (url.hash.length > 1) {
        const target = targetFile(build, url.pathname);
        const id = decoded(url.hash.slice(1), decodeURIComponent);
        if (target?.endsWith('.html') === true && !idsOf(build, target).has(id)) {
          problems.push(
            `${pageUrl(file)} links to ${url.pathname}${url.hash}, but that page has no id "${id}"`,
          );
        }
      }
    }
  }
  return problems;
}

const RFC822 =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** /feed.xml: well-formed XML with RSS 2.0's required parts, RFC 822 dates, absolute links, unique guids and a self link. */
export function checkFeed(build: Build): string[] {
  if (!build.files.has('/feed.xml')) return ['dist/feed.xml is missing'];
  const xml = build.read('/feed.xml');
  const syntax = xmlProblems(xml);
  if (syntax.length > 0) return syntax.map((p) => `feed.xml isn't valid XML: ${p}`);
  const problems: string[] = [];
  const text = (tag: string, scope: string) =>
    new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(scope)?.[1];
  if (!/<rss version="2\.0"/.test(xml)) problems.push('feed.xml has no <rss version="2.0">');
  const channel = xml.replace(/<item>[\s\S]*?<\/item>/g, '');
  for (const tag of ['title', 'link', 'description']) {
    if (text(tag, channel) === undefined) problems.push(`the channel has no <${tag}>`);
  }
  if (!/<atom:link [^>]*rel="self"/.test(channel))
    problems.push('the channel has no atom:link rel="self"');
  const date = text('lastBuildDate', channel);
  if (date !== undefined && !RFC822.test(date))
    problems.push(`lastBuildDate "${date}" isn't an RFC 822 date`);
  const guids = new Set<string>();
  for (const [index, match] of [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].entries()) {
    const item = match[1] ?? '';
    const label = `item ${String(index + 1)}`;
    if (text('title', item) === undefined && text('description', item) === undefined)
      problems.push(`${label} has neither a title nor a description`);
    const link = text('link', item);
    if (link === undefined || !/^https?:\/\//.test(decodeEntities(link)))
      problems.push(`${label} has no absolute <link>`);
    const pub = text('pubDate', item);
    if (pub !== undefined && !RFC822.test(pub))
      problems.push(`${label}'s pubDate "${pub}" isn't an RFC 822 date`);
    const guid = /<guid[^>]*>([^<]*)<\/guid>/.exec(item)?.[1];
    if (guid !== undefined) {
      if (guids.has(guid)) problems.push(`${label} repeats the guid ${guid}`);
      guids.add(guid);
    }
    for (const href of startTags(item).matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const value = decodeEntities(href[1] ?? '');
      // Any value with a scheme (https:, mailto:, tel:, data:…) is absolute; a relative one has none.
      if (!value.startsWith('#') && !/^[a-z][a-z0-9+.-]*:/i.test(value))
        problems.push(`${label} has a relative link: ${value}`);
    }
  }
  return problems;
}

/** dist/_headers matches the Build tab's text, and each page's CSP names no other origins. */
export function checkHeaders(build: Build): string[] {
  const problems: string[] = [];
  if (!build.files.has('/_headers')) problems.push('dist/_headers is missing');
  else if (build.read('/_headers') !== build.facts.headers)
    problems.push("dist/_headers differs from the Build tab's text");
  const allowed = new Set(build.facts.origins);
  problems.push(...checkFrames(build));
  for (const file of htmlPages(build)) {
    if (file.startsWith('/admin/')) continue;
    const meta = /<meta http-equiv="content-security-policy" content="([^"]*)"/i.exec(
      build.read(file),
    );
    if (meta === null) {
      problems.push(`${pageUrl(file)} has no content security policy`);
      continue;
    }
    for (const origin of decodeEntities(meta[1] ?? '').match(/https?:\/\/[^\s;']+/g) ?? []) {
      if (!allowed.has(origin))
        problems.push(
          `${pageUrl(file)}'s policy allows ${origin}, which no module that is on declares`,
        );
    }
  }
  return problems;
}

const FRAMES = '/_shell/frames/';

/**
 * Sealed frames (CP-0007, §15.1): dist/ holds exactly the frames of live posts, each under the hash
 * of its bytes, and only the pages that open one may frame the site itself.
 */
function checkFrames(build: Build): string[] {
  const problems: string[] = [];
  const { files, pages } = build.facts.frames ?? { files: [], pages: [] };
  for (const file of build.files) {
    if (!file.startsWith(FRAMES)) continue;
    if (!files.includes(file)) problems.push(`${file} is a frame that no live post uses`);
    else if (file !== `${FRAMES}${hashOf(join(build.dist, file))}.html`)
      problems.push(`${file} isn't named by the hash of its contents`);
  }
  for (const file of files)
    if (!build.files.has(file)) problems.push(`${file} is missing from the build`);
  if (files.length > 0 && !build.facts.headers.includes(`\n${FRAMES}*\n`))
    problems.push('dist/_headers has no rule that seals the frames');
  for (const file of htmlPages(build)) {
    if (file.startsWith('/admin/')) continue;
    const policy = /<meta http-equiv="content-security-policy" content="([^"]*)"/i.exec(
      build.read(file),
    )?.[1];
    const own = /(?:^|;)\s*frame-src [^;]*'self'/.test(decodeEntities(policy ?? ''));
    if (own !== pages.includes(pageUrl(file)))
      problems.push(
        own
          ? `${pageUrl(file)}'s policy allows frames from the site, but it holds no simulation`
          : `${pageUrl(file)} holds a simulation, but its policy blocks the frame`,
      );
  }
  return problems;
}

const hashOf = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

const MAX_FILES = 18_000;
const MAX_BYTES = 25 * 1024 * 1024;

/** Files and redirects within Cloudflare's limits, with the design's margin (§10.4, §13.3). */
export function checkLimits(build: Build): string[] {
  const problems: string[] = [];
  if (build.files.size > MAX_FILES)
    problems.push(
      `${build.files.size.toLocaleString('en')} files, over the budget of ${MAX_FILES.toLocaleString('en')}`,
    );
  for (const [path, size] of build.sizes) {
    if (size > MAX_BYTES)
      problems.push(
        `${path} is ${(size / 1024 / 1024).toFixed(1)} MiB, over Cloudflare's 25 MiB a file`,
      );
  }
  const { static: statics, dynamic } = build.facts.redirects;
  if (statics > 1900)
    problems.push(`${String(statics)} static redirects, over the budget of 1,900`);
  if (dynamic > 90) problems.push(`${String(dynamic)} dynamic redirects, over the budget of 90`);
  return problems;
}

/** No post that isn't live shows its id or its opening text anywhere in dist/, in names or contents. */
export function checkDrafts(build: Build): string[] {
  const problems: string[] = [];
  const textFile = /\.(html|xml|json|txt|js|css|svg|webmanifest)$|\/_(headers|redirects)$/;
  // Each file also as its entities decode, so text Astro escaped (&lt;, &quot;, &#39;…) still matches.
  const contents = [...build.files]
    .filter((f) => textFile.test(f))
    .map((f) => {
      const body = build.read(f);
      return [f, body.includes('&') ? `${body}\n${decodeEntities(body)}` : body] as const;
    });
  for (const draft of build.facts.drafts) {
    // The text as written, and as JSON writes it inside a string (\" and \\).
    const needles = [draft.id, draft.text, JSON.stringify(draft.text).slice(1, -1)].filter(
      (n) => n.length >= 12,
    );
    for (const file of build.files) {
      if (file.includes(draft.id))
        problems.push(`the file name ${file} holds the id of a post that isn't live (${draft.id})`);
    }
    for (const [file, body] of contents) {
      if (needles.some((needle) => body.includes(needle)))
        problems.push(
          `${file} holds the id or opening text of a post that isn't live (${draft.id})`,
        );
    }
  }
  return [...new Set(problems)];
}

/** The colour pairs of both palettes, and the font budget (§10.3, §10.4). */
export function checkContrast(build: Build): string[] {
  return [
    ...build.facts.contrast,
    ...(build.facts.fontFiles > 4
      ? [`the fonts need ${String(build.facts.fontFiles)} files on a page, and the budget is 4`]
      : []),
  ];
}
