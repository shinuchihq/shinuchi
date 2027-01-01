// What an undo on the Changes page takes with it (CP-0028): what each thing's text says about the
// others, and which must be undone together, because a site isn't built with a post whose author is
// gone, with two posts at one address or of one id (content/checks.ts), with a picture missing from a
// post (content/loader.ts) or a redirect to nowhere (machine/redirects.ts). Reads only text it is given.
import { parseFrontmatter } from '@astrojs/markdown-remark';
import { usesOf } from '../blocks/uses.js';
import type { Item, Kind } from './changes-list.js';

/** What a thing's text says, on the live site or as it was last saved. */
export interface Facts {
  title: string;
  draft: boolean;
  id: string | null;
  /** The authors it can't be built without, by the name of their file. */
  authors: string[];
  /** A live post's or page's address, and the others that lead to it: its old ones and its folder. */
  address: string | null;
  others: string[];
  /** The addresses on this site that Site settings → Redirects sends from and to. */
  from: string[];
  to: string[];
  /** The blocks it uses, as maker/kind. */
  blocks: string[];
  text: string;
}

export interface Entry extends Item {
  title: string;
  /** Readers don't see it, and didn't before: publishing it changes nothing for them. */
  draft: boolean;
  live: Facts | null;
  saved: Facts | null;
  at: Date | null;
  /** Who saved it last, when it wasn't the writer who looks. */
  by: string | null;
}

/** Site settings' own names for its files (config.ts), and the Design screen's. */
export const SETTINGS: Record<string, string> = {
  site: 'Site',
  navigation: 'Navigation',
  newsletter: 'Newsletter',
  features: 'Features',
  redirects: 'Redirects',
  layout: 'Layout',
  design: 'Design',
  custom: 'Custom CSS',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string');
const filled = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

/** The name in a path such as /old-name/, for a page or post of this site. */
function ownAddress(path: unknown): string[] {
  const name = typeof path === 'string' ? /^\/([^/*:?#]+)\/?(?:[?#]|$)/.exec(path)?.[1] : undefined;
  return name === undefined ? [] : [name];
}

/** Whether the page reads this kind's text; a picture's name says all there is. */
export const hasText = (kind: Kind): boolean => kind !== 'picture' && kind !== 'other';

/** Reads a thing's text. One that can't be read still has a name, and its text for the pictures. */
export async function readFacts({ kind, name }: Item, text: string): Promise<Facts> {
  const facts: Facts = {
    title: kind === 'settings' ? (SETTINGS[name] ?? name) : (name.split('/').at(-1) ?? name),
    draft: false,
    id: null,
    authors: [],
    address: null,
    others: [],
    from: [],
    to: [],
    blocks: [],
    text,
  };
  let front: unknown;
  let body = '';
  try {
    if (/^\s*\{/.test(text)) front = JSON.parse(text);
    else {
      const read = parseFrontmatter(text);
      front = read.frontmatter;
      body = read.content;
    }
  } catch {
    return facts;
  }
  if (!isRecord(front) || kind === 'settings') {
    if (kind === 'settings' && name === 'site' && isRecord(front))
      facts.authors = strings(front.author);
    if (kind === 'settings' && name === 'redirects' && isRecord(front)) {
      const rules = (Array.isArray(front.rules) ? front.rules : []).filter(isRecord);
      facts.from = rules.flatMap((rule) => ownAddress(rule.from));
      facts.to = rules.flatMap((rule) => ownAddress(rule.to));
    }
    return facts;
  }
  facts.title = filled(front.title) ?? filled(front.name) ?? facts.title;
  if (kind === 'post' || kind === 'page') {
    facts.draft = front.draft === true;
    facts.blocks = (await usesOf(body)).map((use) => use.name);
    if (!facts.draft) {
      facts.address = filled(front.slug) ?? name;
      facts.others = [name, ...(front.aliases === undefined ? [] : strings(front.aliases))];
    }
  }
  if (kind === 'post') {
    facts.id = filled(front.id) ?? null;
    facts.authors = front.authors === undefined ? [] : strings(front.authors);
  }
  return facts;
}

/** A draft that readers never saw stands apart: undoing it changes nothing for them. */
export const standsApart = (live: Facts | null, saved: Facts | null): boolean =>
  (saved ?? live)?.draft === true && (live === null || live.draft);

/** Whether a text shows a picture of public/media/, by its address there. */
export function shows(text: string, picture: string): boolean {
  for (const name of new Set([picture, encodeURI(picture)])) {
    const address = `/media/${name}`;
    for (let at = text.indexOf(address); at !== -1; at = text.indexOf(address, at + 1))
      if (!/^(?:[\w%-]|\.\w)/.test(text.slice(at + address.length))) return true;
  }
  return false;
}

export const IMAGE = /\.(?:avif|gif|heic|jpe?g|png|svg|webp)$/i;

/**
 * `author`, `picture`, `block` and `redirect`: `user` needs `needed`, which isn't there.
 * `copy`, `address` and `hidden`: the two can't both be there.
 */
export type Reason = 'author' | 'picture' | 'block' | 'redirect' | 'copy' | 'address' | 'hidden';
export interface Clash {
  user: Entry;
  needed: Entry;
  why: Reason;
  /** The site can't be built with it. Anything else only shows as missing. */
  stops: boolean;
}

type Side = (entry: Entry) => Facts | null;

function clashes(entries: readonly Entry[], side: Side, has: (entry: Entry) => boolean): Clash[] {
  const found: Clash[] = [];
  const add = (user: Entry, needed: Entry, why: Reason, stops = true): void => {
    found.push({ user, needed, why, stops });
  };
  const addressOf = (entry: Entry): string | null => side(entry)?.address ?? null;
  for (const [i, user] of entries.entries()) {
    const facts = side(user);
    if (facts === null) continue;
    for (const needed of entries) {
      if (needed === user || has(needed)) continue;
      if (needed.kind === 'author' && facts.authors.includes(needed.name))
        add(user, needed, 'author');
      if (needed.kind === 'block' && facts.blocks.includes(needed.name))
        add(user, needed, 'block', false);
      if (needed.kind === 'picture' && shows(facts.text, needed.name))
        add(
          user,
          needed,
          'picture',
          (user.kind === 'post' || user.kind === 'page') && IMAGE.test(needed.name),
        );
    }
    for (const to of facts.to) {
      if (entries.some((e) => addressOf(e) === to)) continue;
      const led = entries.find((e) => [e.live?.address, e.saved?.address].includes(to));
      if (led !== undefined) add(user, led, 'redirect');
    }
    for (const other of entries)
      if (other !== user && facts.from.includes(addressOf(other) ?? '')) add(user, other, 'hidden');
    for (const other of entries.slice(0, i)) {
      const theirs = side(other);
      if (theirs === null) continue;
      if (facts.id !== null && facts.id === theirs.id) add(user, other, 'copy');
      else if (
        (facts.address !== null && [theirs.address, ...theirs.others].includes(facts.address)) ||
        (theirs.address !== null && facts.others.includes(theirs.address))
      )
        add(user, other, 'address');
    }
  }
  return found;
}

/** What would be wrong once `undone` are as on the live site, and isn't wrong already. */
function wrongAfter(entries: readonly Entry[], undone: ReadonlySet<Entry>): Clash[] {
  const before = new Set(
    clashes(
      entries,
      (e) => e.saved,
      (e) => e.state !== 'deleted',
    ).map((c) => `${c.user.key} ${c.needed.key} ${c.why}`),
  );
  return clashes(
    entries,
    (e) => (undone.has(e) ? e.live : e.saved),
    (e) => e.state !== (undone.has(e) ? 'new' : 'deleted'),
  ).filter((c) => !before.has(`${c.user.key} ${c.needed.key} ${c.why}`));
}

export interface Plan {
  /** What is undone: the thing chosen, and what can't stay without it. */
  undo: Entry[];
  /** Why each of the others goes along. */
  together: Clash[];
  /** What would show as missing. */
  missing: Clash[];
}

/** The undo of one thing. */
export function planUndo(entries: readonly Entry[], chosen: Entry): Plan {
  const undo = new Set([chosen]);
  const together: Clash[] = [];
  for (;;) {
    // One of the two is undone and the other isn't, or nothing would have changed between them.
    const clash = wrongAfter(entries, undo).find((c) => c.stops);
    const other = clash && [clash.user, clash.needed].find((e) => !undo.has(e));
    if (clash === undefined || other === undefined) break;
    undo.add(other);
    together.push(clash);
  }
  return {
    undo: [...undo],
    together,
    missing: wrongAfter(entries, undo).filter((c) => !c.stops),
  };
}

/**
 * The undo of everything readers would see. Drafts stay as they are, and so does what one of them
 * needs: an author, a picture or a block that is as new as the draft.
 */
export function planAll(entries: readonly Entry[]): { undo: Entry[]; stay: Entry[] } {
  const undo = new Set(entries.filter((e) => e.kind !== 'other' && !e.draft));
  const stay: Entry[] = [];
  for (;;) {
    const clash = wrongAfter(entries, undo)[0];
    const kept = clash && [clash.needed, clash.user].find((e) => undo.has(e));
    if (kept === undefined) break;
    undo.delete(kept);
    stay.push(kept);
  }
  return { undo: [...undo], stay };
}
