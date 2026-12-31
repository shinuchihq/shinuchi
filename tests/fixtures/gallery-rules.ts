// The gallery's checks (CP-0008, The gallery), as pure functions over a proposed change and a clock.
// No gallery exists yet. When one does, its CI can run these; until then they are tested against the
// made-up entries in tests/fixtures/gallery. They fetch nothing: what a check needs, it is handed.
import { createHash } from 'node:crypto';
import { startTags } from '../../packages/core/dist/markdown/block-sealed.js';
import { readBlockSource } from '../../packages/core/dist/markdown/block-draw.js';

export const LICENSES = ['CC0-1.0', 'MIT-0'];
/** How each licence's own text begins, to match the file beside the entry. */
const LICENSE_TEXT: Record<string, RegExp> = {
  'CC0-1.0': /CC0 1\.0 Universal/,
  'MIT-0': /MIT No Attribution/,
};
export const CATEGORIES = [
  'Food and drink',
  'Shops',
  'Organisations',
  'Science and teaching',
  'Developers',
];
const DAY = 24 * 60 * 60 * 1000;
/** Each person may have this many changes waiting. */
const OPEN = 3;

export interface Entry {
  name: string;
  tier: 'template' | 'sealed';
  maintainers: string[];
  source: string;
}

export interface GalleryReview {
  sha256: string;
  reviewer: string;
  kind: 'human' | 'machine';
  /** For a sealed block: the reviewer read every line of its own code. */
  everyLine?: boolean;
}

export interface Change {
  submitter: string;
  /** Organisations GitHub says the submitter belongs to. */
  organizations: string[];
  /** The entries whose files it touches. */
  entries: string[];
  source: string;
  license: string;
  maintainers: string[];
  category: string;
  /** Other changes the submitter has waiting. */
  open: number;
  /** A public page where the maker uses the block. */
  usedAt: string | null;
  /** The entry as the gallery has it, or null for a new one. */
  before: Entry | null;
  reviews: GalleryReview[];
}

export const sum = (source: string): string => createHash('sha256').update(source).digest('hex');

/** Everything a machine can say about a change. An empty list lets a person start their review. */
export function checkChange(
  change: Change,
  /** Published library files a sealed block may carry, by the SHA-256 of their text. */
  libraries: ReadonlyMap<string, string> = new Map(),
): string[] {
  const problems: string[] = [];
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (change.entries.length !== 1) problems.push('scope: a change may touch one entry');
  if (change.open >= OPEN) problems.push(`scope: ${change.submitter} has three changes waiting`);
  if (!CATEGORIES.includes(change.category))
    problems.push('scope: the category is not in the list');
  if (change.usedAt === null || !/^https:\/\/[^\s/]+\//.test(change.usedAt))
    problems.push('use: name a page where you use this block');

  const read = readBlockSource(change.source);
  if (!read.ok) return [...problems, ...read.errors.map((e) => `file: ${e.message}`)];
  const { info, removed } = read.block;
  const maker = info.name.split('/')[0] ?? '';
  if (change.entries[0] !== info.name)
    problems.push('identity: the folder and the file name two blocks');
  if (![change.submitter, ...change.organizations].some((login) => same(login, maker)))
    problems.push(`identity: ${change.submitter} may not publish as ${maker}`);
  if (/shinuchi|official/i.test(`${info.name} ${info.title}`.normalize('NFKC')))
    problems.push('identity: a name or title may not say shinuchi or official');

  if (change.before === null) {
    if (!change.maintainers.some((login) => same(login, change.submitter)))
      problems.push('ownership: the submitter must be a maintainer');
  } else {
    const { maintainers } = change.before;
    if (!maintainers.some((login) => same(login, change.submitter)))
      problems.push('ownership: only a maintainer may change this entry, or hand it on');
    if (change.before.tier !== info.tier)
      problems.push('ownership: a block keeps its kind. Submit a new one');
  }
  if (change.maintainers.length === 0) problems.push('ownership: an entry needs a maintainer');

  if (!LICENSES.includes(info.license))
    problems.push(`licence: ${info.license} is not CC0-1.0 or MIT-0`);
  else if (LICENSE_TEXT[info.license]?.test(change.license) !== true)
    problems.push('licence: the licence file is missing, or is another licence');

  problems.push(...removed.map(({ message }) => `hygiene: ${message}`));
  if (info.tier === 'sealed') problems.push(...sealedProblems(read.block.file.body, libraries));
  return problems;
}

const NETWORK =
  /\b(?:fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|sendBeacon|importScripts|RTCPeerConnection|webkitRTCPeerConnection|RTCDataChannel|SharedWorker|serviceWorker|Worker)\b|\bimport\s*\(/;
const HIDDEN =
  /\b(?:eval|atob|unescape|fromCharCode|fromCodePoint)\b|\bFunction\s*\(|(?:\\x[0-9a-f]{2}|\\u[0-9a-f]{4}){4}/i;

/** What a machine finds in a sealed block's code. It helps the person who reads every line. */
function sealedProblems(body: string, libraries: ReadonlyMap<string, string>): string[] {
  const problems: string[] = [];
  for (const tag of startTags(body)) {
    // A handler in an attribute is code outside the scripts a person reads.
    if ([...tag.attributes.keys()].some((name) => name.startsWith('on')))
      problems.push(`sealed: the ${tag.name} element has code in an attribute`);
    if (tag.name !== 'script') continue;
    const code = body.slice(tag.end, tag.textEnd).trim();
    if (code === '' || libraries.has(sum(code))) continue;
    const word = NETWORK.exec(code)?.[0];
    if (word !== undefined) problems.push(`sealed: the code names ${word}`);
    if (HIDDEN.test(code)) problems.push('sealed: the code hides what it does');
    if (code.split('\n').some((line) => line.length > 300))
      problems.push('sealed: the code is minified, and no published library has this file');
  }
  return problems;
}

/** Whether this very version may be listed: a person who isn't its maker has read it. */
export const approved = (change: Pick<Change, 'source' | 'submitter' | 'reviews'>, tier: string) =>
  change.reviews.some(
    (r) =>
      r.kind === 'human' &&
      r.sha256 === sum(change.source) &&
      r.reviewer.toLowerCase() !== change.submitter.toLowerCase() &&
      (tier !== 'sealed' || r.everyLine === true),
  );

/** Each past maintainer who is no longer one, for the page to show. */
export const formerMaintainers = (before: readonly string[], now: readonly string[]): string[] =>
  before.filter((login) => !now.some((other) => other.toLowerCase() === login.toLowerCase()));

export interface Waiting {
  tier: 'template' | 'sealed';
  opened: Date;
  /** The first answer from the gallery, and the last from each side. */
  firstReply: Date | null;
  lastReply: Date | null;
  lastFromMaker: Date;
}

/** What to do with a change that waits. Sealed reviews can pause while template ones go on. */
export function nextStep(
  change: Waiting,
  now: Date,
  sealedPaused = false,
): 'review' | 'reply is late' | 'paused' | 'wait for the maker' | 'close' {
  if (change.tier === 'sealed' && sealedPaused) return 'paused';
  if (change.firstReply === null)
    return now.getTime() - change.opened.getTime() > 7 * DAY ? 'reply is late' : 'review';
  const asked = change.lastReply ?? change.firstReply;
  if (change.lastFromMaker >= asked) return 'review';
  return now.getTime() - asked.getTime() >= 21 * DAY ? 'close' : 'wait for the maker';
}
