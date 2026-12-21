// _redirects (Build tab, Redirects, headers and the content security policies; §8.2). Cloudflare
// reads the file without serving it, applies it before headers, and follows a redirect even where a
// file exists at that path. It allows 2,000 static and 100 dynamic rules of up to 1,000 characters,
// and asks for static rules before dynamic ones; Shinuchi stops at 1,900 and 90.
import type { Problems } from '../errors.js';

export interface RedirectRule {
  from: string;
  to: string;
  status: 301 | 302;
  /** 1 redirects.json, 2 aliases, 3 folder renamed by slug, 4 fixed rules. */
  group: 1 | 2 | 3 | 4;
  /** The index in redirects.json → rules, for group 1. */
  index: number | null;
  /** Rules pointing at an unlisted post stay out of the manifest. */
  unlistedTarget: boolean;
}

export interface RedirectPost {
  folder: string;
  slug: string;
  aliases: readonly string[];
  visibility: 'public' | 'unlisted';
  live: boolean;
}

const STATIC_LIMIT = 1900;
const DYNAMIC_LIMIT = 90;
const LINE_LIMIT = 1000;

export const isDynamic = (from: string): boolean => /:[A-Za-z_]|\*/.test(from);

export function computeRedirects(
  rules: readonly { from: string; to: string; status: 301 | 302 }[],
  posts: readonly RedirectPost[],
): RedirectRule[] {
  // The addresses that reach a live unlisted post: its own and those that redirect to it (D28).
  const hidden = new Set(
    posts
      .filter((p) => p.live && p.visibility === 'unlisted')
      .flatMap((p) => [p.slug, p.folder, ...p.aliases].map((s) => `/${s}/`)),
  );
  const all: RedirectRule[] = [];
  rules.forEach((rule, index) =>
    all.push({ ...rule, group: 1, index, unlistedTarget: hidden.has(targetPath(rule.to)) }),
  );
  for (const post of posts) {
    if (!post.live) continue;
    for (const alias of post.aliases) {
      all.push({
        from: `/${alias}/`,
        to: `/${post.slug}/`,
        status: 301,
        group: 2,
        index: null,
        unlistedTarget: post.visibility === 'unlisted',
      });
    }
  }
  for (const post of posts) {
    if (!post.live || post.slug === post.folder) continue;
    all.push({
      from: `/${post.folder}/`,
      to: `/${post.slug}/`,
      status: 301,
      group: 3,
      index: null,
      unlistedTarget: post.visibility === 'unlisted',
    });
  }
  const fixed: [string, string][] = [
    ['/feed', '/feed.xml'],
    ['/rss', '/feed.xml'],
    ['/rss.xml', '/feed.xml'],
    ['/sitemap.xml', '/sitemap-index.xml'],
    ['/p/:slug', '/:slug/'],
    ['/p/:slug/', '/:slug/'],
  ];
  for (const [from, to] of fixed)
    all.push({ from, to, status: 301, group: 4, index: null, unlistedTarget: false });
  // Walk chains backward from unlisted paths. Each hidden path is queued once, including in cycles.
  const incoming = new Map<string, RedirectRule[]>();
  const statics: RedirectRule[] = [];
  const dynamics: RedirectRule[] = [];
  for (const rule of all) {
    if (isDynamic(rule.from)) {
      dynamics.push(rule);
      continue;
    }
    statics.push(rule);
    const to = targetPath(rule.to);
    const rules = incoming.get(to);
    if (rules === undefined) incoming.set(to, [rule]);
    else rules.push(rule);
  }
  const pending = [...hidden];
  for (let to = pending.pop(); to !== undefined; to = pending.pop()) {
    for (const rule of incoming.get(to) ?? []) {
      rule.unlistedTarget = true;
      const from = targetPath(rule.from);
      if (!hidden.has(from)) {
        hidden.add(from);
        pending.push(from);
      }
    }
  }
  // Every static rule first, then every dynamic one, each in group order.
  return [...statics, ...dynamics];
}

/** A rule's target as a path with its slash, whatever its origin, query or fragment. */
function targetPath(to: string): string {
  const path = (/^https?:\/\/[^/]+(\/.*)?$/.exec(to)?.[1] ?? to).split(/[?#]/, 1)[0] ?? '';
  return path.endsWith('/') ? path : `${path}/`;
}

export function redirectsText(rules: readonly RedirectRule[]): string {
  return rules.map((r) => `${r.from} ${r.to} ${String(r.status)}`).join('\n') + '\n';
}

export interface RedirectCheckInput {
  rules: readonly RedirectRule[];
  /** Whether a path names a page or file in this build. */
  exists: (path: string) => boolean;
  /** Paths of live pages and posts, such as /about/. */
  livePaths: ReadonlySet<string>;
}

export function checkRedirects(
  { rules, exists, livePaths }: RedirectCheckInput,
  problems: Problems,
): void {
  const file = 'src/settings/redirects.json';
  const at = (rule: RedirectRule, field: string): string =>
    rule.index === null
      ? `a generated redirect from ${rule.from}`
      : `${file} → rules[${String(rule.index)}].${field}`;
  const staticRules = rules.filter((r) => !isDynamic(r.from));
  const dynamicRules = rules.filter((r) => isDynamic(r.from));

  if (staticRules.length > STATIC_LIMIT) {
    problems.error(
      `The site would have ${staticRules.length.toLocaleString('en')} static redirects. Cloudflare allows 2,000 and Shinuchi stops at 1,900. Remove old rules under Site settings → Redirects, or old aliases on posts`,
    );
  }
  if (dynamicRules.length > DYNAMIC_LIMIT) {
    problems.error(
      `The site would have ${dynamicRules.length.toLocaleString('en')} dynamic redirects. Cloudflare allows 100 and Shinuchi stops at 90. Remove old rules under Site settings → Redirects`,
    );
  }

  const froms = new Set(staticRules.map((r) => r.from));
  const seen = new Map<string, RedirectRule>();
  for (const rule of rules) {
    const line = `${rule.from} ${rule.to} ${String(rule.status)}`;
    if (line.length > LINE_LIMIT) {
      problems.error(
        `${at(rule, 'from')}: the rule is ${String(line.length)} characters long; Cloudflare allows 1,000. Shorten it`,
      );
    }
    const earlier = seen.get(rule.from);
    if (earlier) {
      problems.warn(
        `${at(rule, 'from')}: ${rule.from} is already redirected by an earlier rule, which wins`,
      );
      continue;
    }
    seen.set(rule.from, rule);
    if (rule.group !== 1) continue;
    if (livePaths.has(rule.from) || livePaths.has(withSlash(rule.from))) {
      problems.error(
        `${at(rule, 'from')}: ${rule.from} is a live page, so this rule would hide it. Remove the rule or unpublish the page`,
      );
    }
    if (isDynamic(rule.from) || /^https:\/\//.test(rule.to) || isDynamic(rule.to)) continue;
    const target = rule.to.split(/[?#]/, 1)[0] ?? rule.to;
    if (!exists(target) && !froms.has(target)) {
      problems.error(
        `${at(rule, 'to')}: ${rule.to} doesn't exist in this build. Point the rule at a live page or remove it`,
      );
    }
  }

  // A static rule a writer's dynamic rule also matches: Cloudflare lets the static one win.
  for (const dynamic of dynamicRules.filter((r) => r.group === 1)) {
    const pattern = toPattern(dynamic.from);
    for (const fixed of staticRules) {
      if (pattern.test(fixed.from)) {
        problems.warn(
          `${at(dynamic, 'from')}: ${dynamic.from} also matches ${fixed.from}, which a static rule redirects first`,
        );
      }
    }
  }
}

function withSlash(path: string): string {
  return path.endsWith('/') ? path : `${path}/`;
}

/** Cloudflare's placeholders: `:name` matches one segment, `*` matches the rest. */
export function toPattern(from: string): RegExp {
  const escaped = from
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z_]\w*/g, '[^/]+'))
    .join('.*');
  return new RegExp(`^${escaped}$`);
}
