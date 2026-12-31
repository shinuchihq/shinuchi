// The files of sealed frames (CP-0007, phase 4; §8.3, §15.1). A simulation's HTML file is read at
// every build, named by the SHA-256 of its bytes and, for live posts and pages only, copied to
// /_shell/frames/<hash>.html, where _headers seals it.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { problemsError } from '../errors.js';
import { parseBlockFile } from '../markdown/block-file.js';
import { fillSealed, readSealed, type SealedDocument } from '../markdown/block-sealed.js';
import { FRAME_MESSAGES, FRAMES, resolveFrameSrc } from '../markdown/simulation.js';

const MB = 1024 * 1024;
/** §7.4: the editor warns above 5 MB and refuses files over 10 MB. */
const WARN_BYTES = 5 * MB;
const MAX_BYTES = 10 * MB;

/**
 * A frame the build publishes: its name, and the repository file it is a copy of. A sealed block's
 * also has the values of one use, as JSON, which its document is filled with (CP-0008).
 */
export interface Frame {
  hash: string;
  file: string;
  settings?: string;
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** An element that loads a file by address, which the frame's policy blocks unless it is data. */
const LOADS =
  /<(?:script|img|link|iframe|audio|video|source|embed|object)\b[^>]*?\s(?:src|href|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

/** The file as the frame would serve it, or why it can't be used. `folder` is null for a page. */
export function readFrameFile(
  root: string,
  src: string,
  folder: string | null,
): (Frame & { warnings: string[] }) | { problem: string } {
  const resolved = resolveFrameSrc(src, folder);
  if ('problem' in resolved) return resolved;
  const { file } = resolved;
  const base = file.startsWith('public/media/')
    ? join(root, 'public/media')
    : join(root, 'src/content/posts', folder ?? '');
  let bytes: Buffer;
  try {
    // A link that leads out of the folder could publish any file on the build machine.
    const real = realpathSync(join(root, file));
    if (!real.startsWith(realpathSync(base) + sep)) return { problem: FRAME_MESSAGES.outside(src) };
    const stat = statSync(real);
    if (!stat.isFile()) return { problem: FRAME_MESSAGES.missing(src) };
    if (stat.size > MAX_BYTES) return { problem: FRAME_MESSAGES.tooBig(src) };
    bytes = readFileSync(real);
  } catch {
    return { problem: FRAME_MESSAGES.missing(src) };
  }
  let html: string;
  try {
    html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { problem: FRAME_MESSAGES.unreadable(src) };
  }
  if (html.includes('\0') || !/<[a-z!]/i.test(html))
    return { problem: FRAME_MESSAGES.unreadable(src) };
  const warnings = bytes.length > WARN_BYTES ? [FRAME_MESSAGES.big(src)] : [];
  for (const match of html.matchAll(LOADS)) {
    const address = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (address === '' || /^(?:data:|blob:|#)/i.test(address)) continue;
    warnings.push(FRAME_MESSAGES.loads(src, address.slice(0, 200)));
    break;
  }
  return { hash: sha256(bytes), file, warnings };
}

/** Each sealed document a build uses, read once. */
type Documents = Map<string, { body: string; sealed: SealedDocument } | null>;

/** A sealed block's document, or null when its file has gone or changed into something else. */
function sealedFile(root: string, file: string, documents: Documents) {
  let known = documents.get(file);
  if (known === undefined) {
    known = null;
    try {
      const source = new TextDecoder('utf-8', { fatal: true }).decode(
        readFileSync(join(root, file)),
      );
      const read = parseBlockFile(source);
      if (read.ok && read.file.tier === 'sealed') {
        const sealed = readSealed(read.file.body, read.file.fields.length > 0);
        if (!('problem' in sealed)) known = { body: read.file.body, sealed };
      }
    } catch {
      // readBlockFiles has said why (block-files.ts).
    }
    documents.set(file, known);
  }
  return known;
}

/**
 * The frame of one use of a sealed block. Its name is the hash of the document with that use's
 * values in it, so a change to either gets a new address.
 */
export function sealedFrame(
  root: string,
  file: string,
  settings: string,
  documents: Documents,
): Frame | null {
  const known = sealedFile(root, file, documents);
  if (known === null) return null;
  const bytes = Buffer.from(fillSealed(known.body, known.sealed, settings));
  return { hash: sha256(bytes), file, settings };
}

/** What a frame's address serves. */
export function frameBytes(root: string, frame: Frame, documents: Documents = new Map()): Buffer {
  if (frame.settings === undefined) return readFileSync(join(root, frame.file));
  const known = sealedFile(root, frame.file, documents);
  return Buffer.from(known === null ? '' : fillSealed(known.body, known.sealed, frame.settings));
}

/** Copies each different frame into dist/ once. Returns their addresses, sorted. */
export function writeFrames(root: string, dist: string, frames: readonly Frame[]): string[] {
  const written = new Map<string, string>();
  const documents: Documents = new Map();
  for (const frame of frames) {
    const { hash, file } = frame;
    if (written.has(hash)) continue;
    const bytes = frameBytes(root, frame, documents);
    if (sha256(bytes) !== hash)
      throw problemsError([`${file} changed while the site was building. Build it again`]);
    mkdirSync(join(dist, FRAMES), { recursive: true });
    writeFileSync(join(dist, FRAMES, `${hash}.html`), bytes);
    written.set(hash, `${FRAMES}${hash}.html`);
  }
  return [...written.values()].sort();
}

/**
 * Frames by address for astro dev, which has no dist/. On globalThis for the same reason as
 * loader.ts's render counts: the content layer can load its own copy of this module.
 */
export const devFrames: Map<string, Frame> = ((globalThis as { [key: symbol]: unknown })[
  Symbol.for('@shinuchi/core:dev-frames')
] ??= new Map<string, Frame>()) as Map<string, Frame>;
