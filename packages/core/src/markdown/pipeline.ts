// The remark stage and the web rehype stage (Build tab, Markdown pipeline). The web stage runs
// inside Astro's processor, so Astro's own steps stay where Astro puts them: GFM and SmartyPants
// before these remark plugins, image collection after them, Shiki before these rehype plugins, and
// heading ids after them. The feed stage is in feed.ts and the email stage in email/html.ts.
import type { RehypePlugins, RemarkPlugins } from '@astrojs/markdown-remark';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import remarkMath from 'remark-math';
import { rehypeCleanRaw } from './rehype-clean-raw.js';
import {
  rehypeBareLinks,
  rehypeFootnoteTitle,
  rehypeTables,
  rehypeTaskLists,
} from './rehype-tables.js';
import type { BlockInfo } from './block-file.js';
import type { Place } from './place.js';
import { remarkBlocks, type BlockOptions } from './remark-blocks.js';
import { rehypeCodeExtras, remarkCodeExtras } from './code-extras.js';
import { remarkContents } from './contents.js';
import { remarkCallouts } from './remark-callouts.js';
import { remarkEmbeds } from './remark-embeds.js';
import { remarkFacts } from './remark-facts.js';
import { remarkHeadingLevels } from './remark-heading-levels.js';
import { remarkImages } from './remark-images.js';
import { remarkInlineMathGuard } from './remark-inline-math-guard.js';
import { frontmatterOf, sourceText, type VFileLike } from './shared.js';

/**
 * Shiki's settings for the web stage (Theme and visuals tab, Code highlighting and math). The build
 * hands them to Astro and the CMS preview to Astro's processor, so code is coloured the same way.
 */
export const SHIKI_CONFIG = {
  themes: { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' },
  defaultColor: false,
} as const;

export interface PipelineOptions {
  blocks?: BlockOptions;
  /** features.math */
  math: boolean;
  /** features.frameOrigins */
  frameOrigins: readonly string[];
}

/**
 * The web stage's block options: the switch, saved places, zone and language from the settings, and
 * the blocks the site's files add (CP-0008). All of it is part of the Markdown cache's fingerprint.
 */
export function blockOptions(
  settings: {
    site: { timezone: string; language: string };
    features: { blocks: { enabled: boolean; places?: readonly Place[] } };
  },
  kinds: readonly BlockInfo[],
): BlockOptions {
  return {
    enabled: settings.features.blocks.enabled,
    places: settings.features.blocks.places ?? [],
    timeZone: settings.site.timezone,
    language: settings.site.language,
    kinds,
  };
}

export function remarkStage(
  { math, blocks }: Pick<PipelineOptions, 'math' | 'blocks'>,
  channel: 'web' | 'email' | 'feed' = 'web',
): RemarkPlugins {
  return [
    ...(math ? ([[remarkMath, { singleDollarTextMath: true }]] as RemarkPlugins) : []),
    remarkMathOffNotice(math),
    remarkInlineMathGuard,
    remarkHeadingLevels,
    remarkCallouts,
    remarkEmbeds,
    remarkImages,
    remarkFacts,
    remarkBlocks(blocks ?? { enabled: false }, channel),
    remarkCodeExtras(blocks?.enabled === true, channel),
    remarkContents(channel),
  ] as RemarkPlugins;
}

function webRehypeStage({ math, frameOrigins }: PipelineOptions): RehypePlugins {
  return [
    rehypeRaw,
    [rehypeCleanRaw, { frameOrigins }],
    ...(math
      ? ([
          [rehypeKatex, { output: 'htmlAndMathml', throwOnError: false, strict: 'warn' }],
        ] as RehypePlugins)
      : []),
    rehypeCodeExtras,
    rehypeTables,
    rehypeTaskLists,
    rehypeBareLinks,
    rehypeFootnoteTitle,
    rehypeReport,
  ] as RehypePlugins;
}

export function webPipeline(options: PipelineOptions): {
  remarkPlugins: RemarkPlugins;
  rehypePlugins: RehypePlugins;
} {
  return { remarkPlugins: remarkStage(options), rehypePlugins: webRehypeStage(options) };
}

/** A post that holds `$$` while math is off gets a warning (Build tab, warnings). */
function remarkMathOffNotice(math: boolean) {
  return () =>
    (_tree: unknown, file: VFileLike): void => {
      if (math) return;
      if (/(^|\n)\s*\$\$/.test(sourceText(file))) {
        (file.data.shellWarnings ??= []).push({
          line: null,
          message:
            '$$ math shows as plain text while Math is off; turn on Math under Site settings → Features',
        });
      }
    };
}

/**
 * Hands every warning to the loader through the front matter that renderMarkdown returns:
 * core's own, and those other plugins (such as rehype-katex) leave on the file.
 */
export function rehypeReport() {
  return (_tree: unknown, file: VFileLike): void => {
    const warnings = [...(file.data.shellWarnings ?? [])];
    for (const message of file.messages ?? []) {
      warnings.push({ line: message.line ?? null, message: message.reason ?? message.message });
    }
    if (warnings.length > 0) frontmatterOf(file).shellWarnings = warnings;
  };
}
