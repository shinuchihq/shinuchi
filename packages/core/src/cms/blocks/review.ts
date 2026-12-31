// What the Blocks page checks before it saves a block file (CP-0008). A review holds the exact text
// it checked and the commit it checked it against, so what is saved is what the writer saw.
// Browser-safe.
import { stringify } from 'yaml';
import { replaceBodyImages } from '../../images/body-images.js';
import { BLOCK_CSS_LIMITS } from '../../markdown/block-css.js';
import { readBlockSource, type ReadBlock } from '../../markdown/block-draw.js';
import {
  blockFilePath,
  normalText,
  type BlockField,
  type BlockInfo,
  type FileError,
  type Values,
} from '../../markdown/block-file.js';
import { previewMarkdown } from '../preview/markdown.js';
import type { PreviewData } from '../preview/types.js';
import type { Snapshot } from './repository.js';
import { brokenUses, type Broken, type ContentFile } from './uses.js';

export const blockPath = (folder: string, name: string): string => folder + blockFilePath(name);

/** The most this page sends in one commit; the build itself reads sealed files of up to 10 MB. */
const SAVE_BYTES = 1.5 * 1024 * 1024;

/** A block file in the repository: what it holds, or why it can't be used. */
export type Installed = { path: string; name: string; source: string } & (
  { block: ReadBlock } | { block: null; errors: FileError[] }
);

export function installedBlocks(snapshot: Snapshot): Installed[] {
  return [...snapshot.blocks]
    .map(([path, source]): Installed => {
      const name = /src\/blocks\/(.+)\.block\.html$/.exec(path)?.[1] ?? path;
      const read = readBlockSource(source);
      if (!read.ok) return { path, name, source, block: null, errors: read.errors };
      if (read.block.info.name === name) return { path, name, source, block: read.block };
      return {
        path,
        name,
        source,
        block: null,
        errors: [{ line: null, message: `the file calls itself ${read.block.info.name}` }],
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

export type Review =
  | { ok: false; errors: FileError[] }
  | {
      ok: true;
      source: string;
      block: ReadBlock;
      path: string;
      /** The commit all of this was checked against. */
      seen: Snapshot;
      /** `same`: the site has this very file already. */
      action: 'add' | 'update' | 'same';
      before: ReadBlock | null;
      /** Uses that would stop working; any stops the save. */
      broken: Broken[];
    };

/** The build leaves out a block whose CSS is over this, so the page doesn't take one (§10.4). */
async function tooMuchCss(css: string): Promise<boolean> {
  const zipped = new Blob([css]).stream().pipeThrough(new CompressionStream('gzip'));
  return (await new Response(zipped).arrayBuffer()).byteLength > BLOCK_CSS_LIMITS.gzipBytes;
}

export async function reviewBlock(
  source: string,
  options: {
    snapshot: Snapshot;
    content: readonly ContentFile[];
    folder: string;
    /** Names a module of the site already gives. */
    taken?: readonly string[];
  },
): Promise<Review> {
  const read = readBlockSource(source);
  if (!read.ok) return read;
  const { block } = read;
  const { name } = block.info;
  if (options.taken?.includes(name) === true)
    return {
      ok: false,
      errors: [{ line: null, message: `a module of your site already has a block called ${name}` }],
    };
  if (await tooMuchCss(block.info.css ?? ''))
    return {
      ok: false,
      errors: [{ line: null, message: 'its CSS is over 4 KB when compressed. Make it shorter' }],
    };
  const path = blockPath(options.folder, name);
  if (new TextEncoder().encode(source).length > SAVE_BYTES)
    return {
      ok: false,
      errors: [
        {
          line: null,
          message: `the file is over 1.5 MB, more than this page can save. Add it to your repository on GitHub, as ${path}`,
        },
      ],
    };
  const existing = options.snapshot.blocks.get(path);
  const old = existing === undefined ? undefined : readBlockSource(existing);
  const before = old?.ok === true ? old.block : null;
  return {
    ok: true,
    source,
    block,
    path,
    seen: options.snapshot,
    action: existing === undefined ? 'add' : existing === source ? 'same' : 'update',
    before,
    // Uses that wait for a missing block may not fit it either; adding it can't make them worse.
    broken:
      existing === undefined ? [] : brokenUses(before?.info ?? null, block.info, options.content),
  };
}

/** The text whose hash says which version of a block the live site has (block-files.ts). */
export const versionText = normalText;

// ---- Words for the review ----

const WIDGET_WORDS: Record<BlockField['widget'], string> = {
  string: 'text',
  text: 'longer text',
  markdown: 'text with links and formatting',
  number: 'a number',
  boolean: 'a switch',
  select: 'a choice',
  datetime: 'a date',
  image: 'a picture',
  list: 'a list',
  object: 'a group',
};

/** `Flowers: a list of Name, Price and Photo`. */
export function describeField(field: BlockField): string {
  const inner = (field.fields ?? []).map((f) => f.label);
  const names =
    inner.length < 2
      ? inner.join('')
      : `${inner.slice(0, -1).join(', ')} and ${inner.at(-1) ?? ''}`;
  return `${field.label}: ${WIDGET_WORDS[field.widget]}${names === '' ? '' : ` of ${names}`}${field.required ? '' : ', optional'}`;
}

// ---- The example, drawn ----

const NO_PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><path fill="#8885" d="M0 0h16v9H0z"/></svg>',
)}`;

/** A use of the block as a post would write it; the fence is longer than any run of ~ inside. */
export function exampleFence(info: Pick<BlockInfo, 'name'>, values: Values): string {
  const yaml = stringify(values, { lineWidth: 0 });
  const longest = Math.max(2, ...[...yaml.matchAll(/~+/g)].map((m) => m[0].length));
  const fence = '~'.repeat(longest + 1);
  return `${fence}block ${info.name}\n${yaml}${fence}`;
}

/** The block's example as the site would draw it, in the site's own styles. */
export async function exampleHtml(
  block: ReadBlock,
  site: Pick<PreviewData, 'language' | 'timezone'>,
): Promise<{ html: string; warnings: string[] }> {
  const render = await previewMarkdown({
    blocks: {
      enabled: true,
      places: [],
      language: site.language,
      timeZone: site.timezone,
      kinds: [block.info],
    },
    math: false,
    frameOrigins: [],
  });
  const body = await render(exampleFence(block.info, block.file.example));
  const { html } = await replaceBodyImages(
    body.html,
    (src, alt) => ({
      kind: 'image',
      ref: {
        src: src.startsWith('data:') ? src : NO_PICTURE,
        srcset: '',
        width: 0,
        height: 0,
        alt,
      },
    }),
    '',
  );
  return { html, warnings: body.warnings };
}

const attributes = (values: Record<string, string>): string =>
  Object.entries(values)
    .map(([name, value]) => ` ${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
    .join('');
/** Inside a <style>, only `</` could end it; in CSS `<\/` means the same. */
const inStyle = (css: string): string => css.replace(/<(?=[/!])/g, '<\\');

/** A whole page holding the example, for a frame with no scripts and no origin of its own. */
export function exampleDocument(
  html: string,
  block: ReadBlock,
  site: Pick<PreviewData, 'frame' | 'language'>,
  siteCss: string,
): string {
  const { htmlAttributes, bodyAttributes } = site.frame;
  return `<!doctype html><html${attributes({ lang: site.language, ...htmlAttributes })}><head><meta charset="utf-8"><title>Example</title><style>${inStyle(siteCss)}</style><style>${inStyle(block.info.css ?? '')}</style></head><body${attributes(bodyAttributes)}><main class="shell-main"><div class="shell-prose">${html}</div></main></body></html>`;
}
