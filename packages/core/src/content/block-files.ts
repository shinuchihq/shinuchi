// The block files a site has (CP-0008, §6.2): src/blocks/<maker>/<kind>.block.html. They are read as
// text and never run. A file that can't be used is a warning, and its uses show as plain lists, so a
// mistake in one can't stop a post from publishing.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { BLOCK_CSS_LIMITS } from '../markdown/block-css.js';
import {
  BLOCK_FILE_LIMITS,
  BLOCK_NAME,
  normalText,
  type BlockInfo,
} from '../markdown/block-file.js';
import { readBlockSource } from '../markdown/block-draw.js';

export const BLOCKS_DIR = 'src/blocks';
const SUFFIX = '.block.html';

export interface BlockFiles {
  /** Every block the site can draw, by name. */
  kinds: BlockInfo[];
  /** The files found, for astro dev to watch. */
  files: string[];
  warnings: string[];
  /** SHA-256 of each block's file, so the Blocks page knows which version is live. */
  hashes: Record<string, string>;
}

export function readBlockFiles(root: string): BlockFiles {
  const dir = join(root, BLOCKS_DIR);
  const found: BlockFiles = { kinds: [], files: [], warnings: [], hashes: {} };
  if (!existsSync(dir)) return found;
  const base = realpathSync(dir) + sep;
  const warn = (file: string, message: string) => {
    found.warnings.push(`${file}: ${message}`);
  };
  const inside = (path: string): boolean => {
    try {
      return realpathSync(path).startsWith(base);
    } catch {
      return false;
    }
  };
  for (const maker of readdirSync(dir).sort()) {
    const rel = `${BLOCKS_DIR}/${maker}`;
    if (maker.endsWith(SUFFIX)) {
      warn(rel, "this block isn't used, because it must sit in a folder named after its maker");
      continue;
    }
    if (maker.startsWith('.')) continue;
    if (!inside(join(dir, maker))) {
      warn(`${rel}/`, 'this folder leads outside src/blocks, so its blocks are left out');
      continue;
    }
    if (!statSync(join(dir, maker)).isDirectory()) continue;
    const names = readdirSync(join(dir, maker))
      .filter((name) => name.endsWith(SUFFIX))
      .sort();
    if (names.length > 0 && !BLOCK_NAME.test(`${maker}/x`)) {
      warn(
        `${rel}/`,
        'a maker’s folder may use only a–z, 0–9 and single hyphens, such as rosehip. Rename the folder',
      );
      continue;
    }
    for (const name of names) {
      const file = `${rel}/${name}`;
      const path = join(dir, maker, name);
      if (!inside(path) || !statSync(path).isFile()) {
        warn(file, 'this file leads outside src/blocks, so the block is left out');
        continue;
      }
      if (statSync(path).size > BLOCK_FILE_LIMITS.sealedBytes) {
        warn(file, 'the block is left out, because the file is over 10 MB');
        continue;
      }
      found.files.push(path);
      let source: string;
      try {
        source = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
      } catch {
        warn(file, 'the block is left out, because the file isn’t UTF-8 text');
        continue;
      }
      const read = readBlockSource(source);
      if (!read.ok) {
        for (const error of read.errors)
          warn(
            `${file}${error.line === null ? '' : `, line ${String(error.line)}`}`,
            `the block is left out, because ${error.message}`,
          );
        continue;
      }
      const expected = `${maker}/${name.slice(0, -SUFFIX.length)}`;
      const { info, removed } = read.block;
      if (info.name !== expected) {
        warn(
          file,
          `the block is left out, because the file calls itself ${info.name}. Name it ${expected}, or move it to ${BLOCKS_DIR}/${info.name}${SUFFIX}`,
        );
        continue;
      }
      if (gzipSync(info.css ?? '').length > BLOCK_CSS_LIMITS.gzipBytes) {
        warn(
          file,
          `the block is left out, because its CSS is over ${String(BLOCK_CSS_LIMITS.gzipBytes / 1024)} KB when compressed`,
        );
        continue;
      }
      for (const { line, message } of removed)
        warn(`${file}${line === null ? '' : `, line ${String(line)}`}`, message);
      found.kinds.push(info);
      found.hashes[info.name] = createHash('sha256').update(normalText(source)).digest('hex');
    }
  }
  found.kinds.sort((a, b) => (a.name < b.name ? -1 : 1));
  return found;
}

/** A block's CSS as the site serves it: a file of its own, named by its content. */
export interface BlockStyle {
  name: string;
  href: string;
  css: string;
}

export const blockStyles = (kinds: readonly BlockInfo[]): BlockStyle[] =>
  kinds.flatMap(({ name, css }) => {
    if (css === undefined || css === '') return [];
    const hash = createHash('sha256').update(css).digest('hex').slice(0, 16);
    return [{ name, href: `/_astro/blocks/${hash}.css`, css }];
  });
