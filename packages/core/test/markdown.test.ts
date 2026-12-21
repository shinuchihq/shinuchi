// The remark stage and web rehype stage, run inside Astro's own Markdown processor, so the plugin
// order around GFM, SmartyPants, Shiki and heading ids is the real one (Build tab, Markdown pipeline).
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { describe, expect, it } from 'vitest';
import { keepsMath } from '../src/markdown/remark-inline-math-guard.js';
import { cutAtWord } from '../src/markdown/remark-facts.js';
import { embedTarget } from '../src/markdown/remark-embeds.js';
import { isScriptUrl } from '../src/markdown/rehype-clean-raw.js';
import { webPipeline } from '../src/markdown/pipeline.js';

async function render(markdown: string, options: { math?: boolean; frameOrigins?: string[] } = {}) {
  const { remarkPlugins, rehypePlugins } = webPipeline({
    math: options.math ?? false,
    frameOrigins: options.frameOrigins ?? [],
  });
  const processor = await createMarkdownProcessor({
    remarkPlugins,
    rehypePlugins,
    shikiConfig: {
      themes: { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' },
      defaultColor: false,
    },
  });
  const result = await processor.render(markdown);
  return { html: result.code, data: result.metadata.frontmatter };
}

describe('remark stage', () => {
  it('lowers # to h2 and caps headings at h4', async () => {
    const { html } = await render('# One\n\n##### Five\n');
    expect(html).toContain('<h2 id="one">One</h2>');
    expect(html).toContain('<h4 id="five">Five</h4>');
  });

  it('turns a [!NOTE] quote into a callout, keeping its content', async () => {
    const { html } = await render('> [!note]\n> Read this first.\n');
    expect(html).toMatch(
      /^<shell-callout data-kind="note" data-title="Note">\s*<p>Read this first\.<\/p>\s*<\/shell-callout>$/,
    );
  });

  it('leaves an ordinary quote alone', async () => {
    const { html } = await render('> Just a quote.\n');
    expect(html).toBe('<blockquote>\n<p>Just a quote.</p>\n</blockquote>');
  });

  it('turns a lone YouTube or Vimeo link into an embed', async () => {
    const { html } = await render('https://youtu.be/dQw4w9WgXcQ\n');
    expect(html).toBe(
      '<shell-embed data-provider="youtube" data-video-id="dQw4w9WgXcQ" data-url="https://youtu.be/dQw4w9WgXcQ" data-line="1"></shell-embed>',
    );
    const inline = await render('Watch https://youtu.be/dQw4w9WgXcQ today.\n');
    expect(inline.html).not.toContain('shell-embed');
  });

  it('makes a lone image a figure and any other image a placeholder', async () => {
    const figure = await render('![A lake](./lake.webp "Morning at the lake")\n');
    expect(figure.html).toBe(
      '<shell-figure src="./lake.webp" alt="A lake" data-caption="Morning at the lake" data-line="1"></shell-figure>',
    );
    const inline = await render('Before ![icon](./icon.png) after.\n');
    expect(inline.html).toBe(
      '<p>Before <shell-img src="./icon.png" alt="icon" data-line="1"></shell-img> after.</p>',
    );
  });

  it('resolves reference-style images', async () => {
    const { html } = await render('![Map][m]\n\n[m]: ./map.png "Route"\n');
    expect(html).toContain('<shell-figure src="./map.png" alt="Map" data-caption="Route"');
  });

  it('reports reading time, excerpt and math through the front matter', async () => {
    const words = Array.from({ length: 460 }, () => 'word').join(' ');
    const { data } = await render(`${words}\n\n\`\`\`js\nconst skipped = 1;\n\`\`\`\n`);
    expect(data.readingMinutes).toBe(2);
    expect(typeof data.excerpt).toBe('string');
    expect((data.excerpt as string).length).toBeLessThanOrEqual(155);
    expect((data.excerpt as string).endsWith('…')).toBe(true);
    expect(data.hasMath).toBe(false);
  });

  it('keeps footnotes out of the excerpt', async () => {
    const { data, html } = await render('Main text.[^1]\n\n[^1]: A footnote.\n');
    expect(data.excerpt).toBe('Main text.');
    expect(html).toContain('data-footnotes');
  });
});

describe('math', () => {
  it('renders a formula with KaTeX when math is on', async () => {
    const { html, data } = await render('Euler: $e^{i\\pi} + 1 = 0$.\n', { math: true });
    expect(html).toContain('class="katex"');
    expect(html).toContain('<math');
    expect(data.hasMath).toBe(true);
  });

  it('keeps prices as prose: $5 and $10 (§7.3)', async () => {
    const { html, data } = await render('It cost $5 and $10 later.\n', { math: true });
    expect(html).not.toContain('katex');
    expect(html).toContain('$5 and $');
    expect(data.hasMath).toBe(false);
  });

  it('renders display math', async () => {
    const { html } = await render('$$\n\\int_0^1 x\\,dx\n$$\n', { math: true });
    expect(html).toContain('katex-display');
  });

  it('warns about $$ while math is off', async () => {
    const { data } = await render('$$\nx\n$$\n');
    expect(JSON.stringify(data.shellWarnings)).toContain('turn on Math');
  });

  it.each([
    ['$x$', ' ', true],
    ['$ x$', ' ', false],
    ['$x $', ' ', false],
    ['$5 and $', '1', false],
  ])('keepsMath(%j, next %j) is %s', (raw, next, expected) => {
    expect(keepsMath(raw, next)).toBe(expected);
  });
});

describe('web rehype stage', () => {
  it('removes scripts, event handlers and script URLs from raw HTML, with warnings', async () => {
    const { html, data } = await render(
      '<script>alert(1)</script>\n\n<a href="javascript:alert(1)" onclick="x()">link</a>\n',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('onclick');
    expect((data.shellWarnings as unknown[]).length).toBe(3);
  });

  it('keeps an iframe from an allowed origin, lazily, and links any other', async () => {
    const allowed = await render(
      '<iframe src="https://www.youtube-nocookie.com/embed/x"></iframe>\n',
      {
        frameOrigins: ['https://www.youtube-nocookie.com'],
      },
    );
    expect(allowed.html).toContain('loading="lazy"');
    const other = await render('<iframe src="https://tracker.example.com/w"></iframe>\n');
    expect(other.html).toContain(
      '<p><a href="https://tracker.example.com/w" class="shell-bare-link">https://tracker.example.com/w</a></p>',
    );
    expect(other.html).not.toContain('<iframe');
  });

  it('wraps tables so they scroll and keyboards reach them', async () => {
    // Astro's final HTML pass moves whitespace out of the table, ahead of it; that is harmless.
    const { html } = await render('| a | b |\n| - | - |\n| 1 | 2 |\n');
    expect(html.trim()).toMatch(
      /^<div class="shell-table" role="region" aria-label="Table" tabindex="0"><table>/,
    );
  });

  it('names task-list checkboxes', async () => {
    const { html } = await render('- [x] done\n- [ ] not yet\n');
    expect(html).toContain('aria-label="Done"');
    expect(html).toContain('aria-label="Not done"');
  });

  it('marks a link whose text is its own address, so print gives the address once', async () => {
    const { html } = await render(
      'See https://example.com/a, [the notes](https://example.com/b) and www.example.com.\n',
    );
    expect(html).toContain('<a href="https://example.com/a" class="shell-bare-link">');
    expect(html).toContain('<a href="https://example.com/b">the notes</a>');
    expect(html).toContain('<a href="http://www.example.com" class="shell-bare-link">');
  });

  it("shows the footnotes' heading as a label rather than hiding it", async () => {
    const { html } = await render('A claim.[^1]\n\n[^1]: The source.\n');
    expect(html).toContain('<h2 class="shell-footnotes-title" id="footnote-label">Footnotes</h2>');
    expect(html).not.toContain('sr-only');
  });

  it('colours code with both Shiki themes and no default colour', async () => {
    const { html } = await render('```js\nconst a = 1;\n```\n');
    expect(html).toContain('--shiki-light:');
    expect(html).toContain('--shiki-dark:');
  });
});

describe('helpers', () => {
  it('cuts at the last space at or before 154 characters', () => {
    const text = `${'a'.repeat(150)} bbbbbbbbbb`;
    expect(cutAtWord(text)).toBe(`${'a'.repeat(150)}…`);
    expect(cutAtWord('short')).toBe('short');
  });

  it('recognises the video URL forms of the design', () => {
    expect(embedTarget('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      id: 'dQw4w9WgXcQ',
    });
    expect(embedTarget('https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      id: 'dQw4w9WgXcQ',
    });
    expect(embedTarget('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      id: 'dQw4w9WgXcQ',
    });
    expect(embedTarget('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      id: 'dQw4w9WgXcQ',
    });
    expect(embedTarget('https://vimeo.com/76979871')).toEqual({
      provider: 'vimeo',
      id: '76979871',
    });
    expect(embedTarget('https://player.vimeo.com/video/76979871')).toEqual({
      provider: 'vimeo',
      id: '76979871',
    });
    expect(embedTarget('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });

  it('sees through obfuscated script URLs', () => {
    expect(isScriptUrl(' JaVa\tScRiPt:alert(1)')).toBe(true);
    expect(isScriptUrl('https://example.com/')).toBe(false);
  });
});
