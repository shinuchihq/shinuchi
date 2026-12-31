// CP-0007, phase 3: the compare block, as two labelled figures before any script.
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { emailBody } from '../src/email/html.js';
import { readCompare } from '../src/markdown/compare.js';
import { feedHtml } from '../src/markdown/feed.js';
import { webPipeline } from '../src/markdown/pipeline.js';

const render = async (markdown: string, enabled = true) =>
  (await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled } }))(markdown);
const IMAGES =
  'images:\n  - image: ./before.webp\n    alt: Bare soil in March\n    label: Before\n  - image: ./after.webp\n    alt: Tulips in May\n    label: After\n';
const COMPARE = '```block compare\n' + IMAGES + '```';
const postUrl = 'https://example.com/garden/';
const colors = { text: '#111', muted: '#555', accent: '#a00', border: '#ccc', background: '#fff' };

describe('reading the settings', () => {
  it('takes exactly two images, each with an image, a description and a label', () => {
    expect(readCompare(IMAGES)).toEqual({
      kind: 'compare',
      images: [
        { image: './before.webp', alt: 'Bare soil in March', caption: 'Before' },
        { image: './after.webp', alt: 'Tulips in May', caption: 'After' },
      ],
    });
    const one = 'images:\n  - image: ./a.webp\n    alt: A\n    label: A\n';
    const three = IMAGES + '  - image: ./c.webp\n    alt: C\n    label: C\n';
    for (const bad of [
      one,
      three,
      IMAGES.replace('    label: After\n', ''),
      IMAGES.replace('    alt: Tulips in May\n', ''),
      IMAGES.replace('label: After', 'label: ' + 'x'.repeat(41)),
      IMAGES.replace('./after.webp', '""'),
      'images: two\n',
      '',
    ])
      expect(readCompare(bad), bad).toBeNull();
  });
});

describe('on the web', () => {
  it('draws two labelled figures in source order, and asks for the divider script', async () => {
    const { html, warnings } = await render(COMPARE + '\n\nAfter the photos.');
    expect(warnings).toEqual([]);
    expect(html).toMatch(
      /<div class="shell-block shell-block-compare"><figure><shell-img src=".\/before.webp" alt="Bare soil in March"[^>]*><\/shell-img><figcaption>Before<\/figcaption><\/figure><figure><shell-img src=".\/after.webp" alt="Tulips in May"[^>]*><\/shell-img><figcaption>After<\/figcaption><\/figure><\/div>/,
    );
    expect(html).toContain('<p>After the photos.</p>');
    const facts = async (markdown: string, enabled: boolean) => {
      const processor = await createMarkdownProcessor(
        webPipeline({ math: false, frameOrigins: [], blocks: { enabled } }),
      );
      return (await processor.render(markdown)).metadata.frontmatter.shellCompare as unknown;
    };
    expect(await facts(COMPARE, true)).toBe(true);
    expect(await facts(COMPARE, false)).toBeUndefined();
    expect(await facts('No photos.', true)).toBeUndefined();
  });

  it('keeps both figures with Post blocks off', async () => {
    const { html } = await render(COMPARE, false);
    expect(html.match(/<figure>/g)).toHaveLength(2);
    expect(html).toContain('<figcaption>After</figcaption>');
  });

  it('shows a notice and keeps the next paragraph when the settings do not read', async () => {
    const { html, warnings } = await render(
      '```block compare\nimages:\n  - image: ./a.webp\n```\n\nNext.',
    );
    expect(html).toContain('<p>This comparison is unavailable.</p>');
    expect(html).toContain('<p>Next.</p>');
    expect(warnings).toEqual([expect.stringContaining('exactly two images')]);
  });
});

describe('in email and feeds', () => {
  const images = {
    './before.webp': { url: 'https://example.com/_astro/before.webp', width: 600, height: 400 },
    './after.webp': { url: 'https://example.com/_astro/after.webp', width: 600, height: 300 },
  };

  it('shows both images with their labels, and links a live post to the divider', async () => {
    const live = await emailBody(COMPARE, {
      math: false,
      postUrl,
      live: true,
      colors,
      images,
      embeds: {},
    });
    expect(live.html).toContain('alt="Bare soil in March"');
    expect(live.html).toContain('alt="Tulips in May"');
    expect(live.html).toMatch(/Before[\s\S]*After/);
    expect(live.html).toMatch(
      new RegExp(`<a href="${postUrl}"[^>]*>Open the interactive version on the web</a>`),
    );
    expect(live.text).toContain('Open the interactive version on the web (' + postUrl + ')');

    const feed = await feedHtml(COMPARE, {
      math: false,
      postUrl,
      images,
    });
    expect(feed).toContain('<figcaption>Before</figcaption>');
    expect(feed).toContain(`<a href="${postUrl}">Open the interactive version on the web</a>`);
  });

  it('leaves the link out of a test email for a post that is not live', async () => {
    const draft = await emailBody(COMPARE, {
      math: false,
      postUrl,
      live: false,
      colors,
      images,
      embeds: {},
    });
    expect(draft.html).toContain('alt="Tulips in May"');
    expect(draft.html).not.toContain('interactive version');
    expect(draft.text).not.toContain('interactive version');
  });
});
