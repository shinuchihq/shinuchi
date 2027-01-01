// Finds the translations in a post (CP-0023, Poems and passages with a translation). A hidden one is
// taken out of the text itself, before anything reads it, so no email, feed or search holds it.
import { unified } from '@astrojs/markdown-remark';
import type { Root } from 'mdast';
import { readTranslation } from '../content/translation.js';

type Span = [from: number, to: number];
type Render = Awaited<ReturnType<ReturnType<typeof unified>['createRenderer']>>;
let renderer: Promise<Render> | undefined;

/** Where each translation is: from the end of the original to the end of its quotation. */
async function translations(body: string): Promise<Span[]> {
  renderer ??= unified({
    remarkPlugins: [
      () => (tree: Root, file: { data: { astro?: { frontmatter?: Record<string, unknown> } } }) => {
        const spans = tree.children.flatMap((node): Span[] => {
          if (node.type !== 'blockquote' || node.children.length !== 2) return [];
          const [original, translated] = node.children;
          const from = original?.position?.end.offset;
          const to = translated?.position?.end.offset;
          return original?.type === 'paragraph' &&
            translated?.type === 'paragraph' &&
            from !== undefined &&
            to !== undefined
            ? [[from, to]]
            : [];
        });
        const front = file.data.astro?.frontmatter;
        if (front) front.spans = spans;
        tree.children = []; // nothing is drawn
      },
    ] as never,
  }).createRenderer({ syntaxHighlight: false });
  const result = await (await renderer).render(body, { frontmatter: {} });
  return (result.metadata.frontmatter as { spans?: Span[] }).spans ?? [];
}

/** The text a post is built from, and what its writer should hear. Every line keeps its number. */
export async function withTranslation(
  body: string,
  value: unknown,
): Promise<{ body: string; warning: string | null }> {
  const { translation, warning } = readTranslation(value);
  if (translation === null) return { body, warning };
  const spans = await translations(body);
  if (spans.length === 0)
    return {
      body,
      warning:
        'translation: no quotation has exactly two paragraphs, the original and then its translation, so nothing changes',
    };
  if (translation.show !== 'hidden') return { body, warning };
  let out = body;
  for (const [from, to] of spans.reverse())
    out = out.slice(0, from) + out.slice(from, to).replace(/[^\n]/g, '') + out.slice(to);
  return { body: out, warning };
}
