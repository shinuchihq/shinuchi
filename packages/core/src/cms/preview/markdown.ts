// The CMS preview's Markdown step (Writer and CMS tab, Preview pane): Astro's own processor, built
// with the options Astro's content layer gives it at build, so the preview's body HTML is the page's.
// It runs in a Web Worker beside the editor, so typing never waits for it.
import {
  createMarkdownProcessor,
  markdownConfigDefaults,
  parseFrontmatter,
} from '@astrojs/markdown-remark';
import { SHIKI_CONFIG, webPipeline, type PipelineOptions } from '../../markdown/pipeline.js';
import type { EventFact } from '../../markdown/event.js';
import type { SimulationFact } from '../../markdown/simulation.js';
import { withTranslation } from '../../markdown/translation.js';
import type { BodyResult } from './types.js';

/** `translation` is the entry's own field: a hidden one leaves the text first, as in the build. */
export type RenderBody = (markdown: string, translation?: unknown) => Promise<BodyResult>;

export async function previewMarkdown(options: PipelineOptions): Promise<RenderBody> {
  const processor = await createMarkdownProcessor({
    syntaxHighlight: markdownConfigDefaults.syntaxHighlight,
    shikiConfig: {
      ...markdownConfigDefaults.shikiConfig,
      ...SHIKI_CONFIG,
      themes: { ...SHIKI_CONFIG.themes },
    },
    // gfm and smartypants keep Astro's defaults, on, as the build leaves them.
    ...webPipeline(options),
  });
  return async (markdown, translation) => {
    // Astro's content layer reads front matter out of the body it is handed; so does the preview.
    const { content, frontmatter } = parseFrontmatter(markdown);
    const { body, warning } = await withTranslation(content, translation);
    const result = await processor.render(body, { frontmatter });
    const facts = result.metadata.frontmatter as {
      readingMinutes?: unknown;
      hasMath?: unknown;
      shellBlocks?: string[];
      shellWarnings?: { message: string }[];
      shellSimulations?: SimulationFact[];
      shellEvents?: EventFact[];
    };
    return {
      html: result.code,
      readingMinutes: typeof facts.readingMinutes === 'number' ? facts.readingMinutes : 1,
      hasMath: facts.hasMath === true,
      blocks: facts.shellBlocks ?? [],
      warnings: [
        ...(warning === null ? [] : [warning]),
        ...(facts.shellWarnings ?? []).map((w) => w.message),
      ],
      events: facts.shellEvents ?? [],
      simulations: (facts.shellSimulations ?? []).flatMap((s) =>
        s.settings === undefined ? [s.file] : [],
      ),
      sealed: (facts.shellSimulations ?? []).some((s) => s.settings !== undefined),
    };
  };
}
