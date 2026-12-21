// The Substack importer's HTML step (Tooling and release tab, The Substack importer): Substack's
// markup, as its editor writes it, to Markdown in the canonical spelling of §7.3.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertHtml, findImages, type ConvertContext } from '../src/import/html.js';

/**
 * Items of T-CMS-1's dialect fixture (tests/fixtures/dialect.ts), the canonical spelling Sveltia
 * keeps. They are copied here, since the fixture sits outside this package's TypeScript project, and
 * a test below checks that the fixture still holds each one.
 */
const CANONICAL = {
  headings: '## Second level\n\n### Third level\n\n#### Fourth level',
  inline: 'Some _emphasis_, some **strong** text, ~~a mistake~~ and `inline code`.',
  links: 'A [link](https://example.com/page) and an autolink: https://example.com/other.',
  bullets: '- One\n- Two\n    - Two and a half\n- Three',
  numbers: '1. First\n2. Second\n3. Third',
  quote: '> A plain quote, which stays a quote.',
  rule: 'Before the break.\n\n***\n\nAfter the break.',
  code: '```js\nconst answer = 42;\nconsole.log(answer);\n```',
  prices: 'It cost $5 and later $10.',
};

const attrs = (value: object) => JSON.stringify(value).replace(/"/g, '&quot;');

const ctx = (more: Partial<ConvertContext> = {}): ConvertContext => ({
  imagePath: (src) => (src.endsWith('a.png') ? './image-1.webp' : src),
  publication: 'https://example.substack.com',
  slugs: new Map([['earlier-post', 'earlier-post']]),
  original: 'https://example.substack.com/p/this-post',
  ...more,
});

const md = (html: string, more: Partial<ConvertContext> = {}) =>
  convertHtml(html, ctx(more)).markdown;

const CAPTIONED = `<div class="captioned-image-container"><figure><a class="image-link image2 is-viewable-img" target="_blank" href="https://substackcdn.com/image/fetch/w_1456/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2Fa.png" data-component-name="Image2ToDOM"><div class="image2-inset"><picture><source type="image/webp" srcset="https://substackcdn.com/image/fetch/w_424/x.png 424w"><img src="https://substackcdn.com/image/fetch/w_1456/x.png" width="1456" height="970" data-attrs="${attrs({ src: 'https://substack-post-media.s3.amazonaws.com/public/images/a.png', alt: 'A lake at dawn', title: null })}" alt="" loading="lazy"></picture><div class="image-link-expand"><button tabindex="0" type="button"><svg></svg></button></div></div></a><figcaption class="image-caption">Morning at <em>the</em> lake</figcaption></figure></div>`;

describe('the canonical spelling', () => {
  it("is the spelling T-CMS-1's fixture holds", () => {
    const fixture = readFileSync(
      join(import.meta.dirname, '../../../tests/fixtures/dialect.ts'),
      'utf8',
    );
    for (const value of Object.values(CANONICAL)) {
      expect(fixture).toContain(
        `'${value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/'/g, "\\'")}'`,
      );
    }
  });

  it('writes the dialect items Substack has in that spelling', () => {
    expect(md('<h2>Second level</h2><h3>Third level</h3><h4>Fourth level</h4>')).toBe(
      `${CANONICAL.headings}\n`,
    );
    expect(
      md(
        '<p>Some <em>emphasis</em>, some <strong>strong</strong> text, <s>a mistake</s> and <code>inline code</code>.</p>',
      ),
    ).toBe(`${CANONICAL.inline}\n`);
    expect(
      md(
        '<p>A <a href="https://example.com/page">link</a> and an autolink: <a href="https://example.com/other">https://example.com/other</a>.</p>',
      ),
    ).toBe(`${CANONICAL.links}\n`);
    expect(
      md(
        '<ul><li><p>One</p></li><li><p>Two</p><ul><li><p>Two and a half</p></li></ul></li><li><p>Three</p></li></ul>',
      ),
    ).toBe(`${CANONICAL.bullets}\n`);
    expect(md('<ol><li><p>First</p></li><li><p>Second</p></li><li><p>Third</p></li></ol>')).toBe(
      `${CANONICAL.numbers}\n`,
    );
    expect(md('<blockquote><p>A plain quote, which stays a quote.</p></blockquote>')).toBe(
      `${CANONICAL.quote}\n`,
    );
    expect(md('<p>Before the break.</p><hr><p>After the break.</p>')).toBe(`${CANONICAL.rule}\n`);
    expect(
      md('<pre><code class="language-js">const answer = 42;\nconsole.log(answer);</code></pre>'),
    ).toBe(`${CANONICAL.code}\n`);
    expect(md('<p>It cost $5 and later $10.</p>')).toBe(`${CANONICAL.prices}\n`);
  });

  it('moves spaces out of bold and italic text, which Markdown cannot close after a space', () => {
    expect(md('<p><strong>9: </strong>The most <em>expensive </em>joke.</p>')).toBe(
      '**9:** The most _expensive_ joke.\n',
    );
    expect(md('<p>A<strong> </strong>B</p>')).toBe('A B\n');
  });

  it('shifts headings so the largest one used becomes ##, down to ####', () => {
    expect(md('<h1>A</h1><p>x</p><h2>B</h2><h3>C</h3><h4>D</h4>')).toBe(
      '## A\n\nx\n\n### B\n\n#### C\n\n#### D\n',
    );
  });
});

describe("Substack's blocks", () => {
  it('turns a captioned image into a figure with its caption, from the full-size original', () => {
    expect(md(CAPTIONED)).toBe('![A lake at dawn](./image-1.webp "Morning at the lake")\n');
  });

  it('lists the images to download, at full size, in order', () => {
    expect(
      findImages(`${CAPTIONED}<p><img src="https://substackcdn.com/b.jpg" alt="B"></p>`),
    ).toEqual([
      {
        src: 'https://substack-post-media.s3.amazonaws.com/public/images/a.png',
        alt: 'A lake at dawn',
      },
      { src: 'https://substackcdn.com/b.jpg', alt: 'B' },
    ]);
  });

  it('finds no image inside the embeds and widgets the conversion drops or turns into links', () => {
    const html = [
      '<div class="embedded-post-wrap" data-attrs="{&quot;url&quot;:&quot;https://other.example.com/p/x&quot;,&quot;title&quot;:&quot;X&quot;}"><img src="https://substackcdn.com/logo.png" alt="Other"></div>',
      '<div class="tweet" data-attrs="{&quot;url&quot;:&quot;https://x.example.com/s/1&quot;}"><img src="https://pbs.example.com/media.jpg" alt=""></div>',
      '<div class="subscription-widget-wrap"><img src="https://substackcdn.com/badge.png" alt=""></div>',
      '<p><img src="https://substackcdn.com/kept.jpg" alt="Kept"></p>',
    ].join('');
    expect(findImages(html)).toEqual([{ src: 'https://substackcdn.com/kept.jpg', alt: 'Kept' }]);
  });

  it('keeps an image whose download failed at its original address', () => {
    expect(md('<p><img src="https://substackcdn.com/b.jpg" alt="B"></p>')).toBe(
      '![B](https://substackcdn.com/b.jpg)\n',
    );
  });

  it('turns footnote anchors and footnotes into GFM footnotes', () => {
    const html =
      '<p>A claim.<a class="footnote-anchor" data-component-name="FootnoteAnchorToDOM" id="footnote-anchor-1" href="#footnote-1" target="_self">1</a></p>' +
      '<div class="footnote" data-component-name="FootnoteToDOM"><a id="footnote-1" href="#footnote-anchor-1" class="footnote-number" contenteditable="false" target="_self">1</a><div class="footnote-content"><p>The source of the claim.</p></div></div>';
    expect(md(html)).toBe('A claim.[^1]\n\n[^1]: The source of the claim.\n');
  });

  it('removes subscribe widgets and Substack-only buttons, and keeps other buttons as links', () => {
    const widget = `<div class="subscription-widget-wrap-editor" data-attrs="${attrs({ url: 'https://example.substack.com/subscribe?', text: 'Subscribe' })}" data-component-name="SubscribeWidgetToDOM"><div class="subscription-widget show-subscribe"><div class="preamble"><p class="cta-caption">Thanks for reading!</p></div><form class="subscription-widget-subscribe"><input type="email" class="email-input" name="email"><input type="submit" class="button primary" value="Subscribe"></form></div></div>`;
    const share = `<p class="button-wrapper" data-attrs="${attrs({ url: 'https://example.substack.com/p/x?utm_source=substack&action=share', text: 'Share' })}" data-component-name="ButtonCreateButton"><a class="button primary" href="https://example.substack.com/p/x?action=share"><span>Share</span></a></p>`;
    const other = `<p class="button-wrapper" data-attrs="${attrs({ url: 'https://example.com/book', text: 'Buy the book' })}" data-component-name="ButtonCreateButton"><a class="button primary" href="https://example.com/book"><span>Buy the book</span></a></p>`;
    const result = convertHtml(`<p>Before.</p>${widget}${share}${other}`, ctx());
    expect(result.markdown).toBe('Before.\n\n[Buy the book](https://example.com/book)\n');
    expect([...result.notes.keys()]).toEqual([
      'Substack subscribe widget, removed',
      'Substack button, removed',
    ]);
  });

  it('turns a YouTube frame into a link alone on its line, which renders as a video card', () => {
    const html = `<div id="youtube2-c_2GaOzx-bc" class="youtube-wrap" data-attrs="${attrs({ videoId: 'c_2GaOzx-bc', startTime: null, endTime: null })}" data-component-name="Youtube2ToDOM"><div class="youtube-inner"><iframe src="https://www.youtube-nocookie.com/embed/c_2GaOzx-bc?rel=0" frameborder="0" width="728" height="409"></iframe></div></div>`;
    expect(md(html)).toBe('https://www.youtube.com/watch?v=c_2GaOzx-bc\n');
  });

  it('turns embedded posts into links, and links between imported posts into site links', () => {
    const embedded = `<div class="embedded-post-wrap" data-attrs="${attrs({ url: 'https://other.substack.com/p/their-post', title: 'Their post' })}" data-component-name="EmbeddedPostToDOM"><div class="embedded-post">…</div></div>`;
    expect(md(embedded)).toBe('[Their post](https://other.substack.com/p/their-post)\n');
    expect(
      md('<p>As I wrote <a href="https://example.substack.com/p/earlier-post">before</a>.</p>'),
    ).toBe('As I wrote [before](/earlier-post/).\n');
    expect(
      md('<p>Not <a href="https://example.substack.com/p/not-imported">this one</a>.</p>'),
    ).toBe('Not [this one](https://example.substack.com/p/not-imported).\n');
  });

  it('turns pull quotes into quotes, callout blocks into callouts, and LaTeX blocks into math', () => {
    expect(md('<div class="pullquote"><p>Said well.</p></div>')).toBe('> Said well.\n');
    expect(md('<div class="callout-block" data-callout="true"><p>Read this first.</p></div>')).toBe(
      '> [!NOTE]\n> Read this first.\n',
    );
    const latex = `<div class="latex-rendered" data-attrs="${attrs({ persistentExpression: '\\int_0^1 x\\,dx = \\frac{1}{2}', id: 'AXCIUMTZHT' })}" data-component-name="LatexBlockToDOM"></div>`;
    expect(md(latex)).toBe('$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$\n');
  });

  it('writes mentions as the name, and Substack video as a link to the original post', () => {
    const mention = `<p>With <span class="mention-wrap" data-attrs="${attrs({ name: 'Ada Writer', id: 1, type: 'user' })}" data-component-name="MentionToDOM"></span> today.</p>`;
    expect(md(mention)).toBe('With Ada Writer today.\n');
    const video = `<div class="native-video-embed" data-component-name="VideoPlaceholder" data-attrs="${attrs({ mediaUploadId: 'x' })}"></div>`;
    const result = convertHtml(video, ctx());
    expect(result.markdown).toBe(
      '[The video is on the original post](https://example.substack.com/p/this-post)\n',
    );
    expect([...result.notes.keys()]).toEqual([
      'Substack-hosted video or audio, as a link to the original post',
    ]);
  });

  it('leaves out an unknown Substack block and says so', () => {
    const result = convertHtml(
      `<p>Kept.</p><div data-component-name="PollToDOM" data-attrs="${attrs({ id: 3 })}"><p>Vote</p></div>`,
      ctx(),
    );
    expect(result.markdown).toBe('Kept.\n');
    expect([...result.notes.keys()]).toEqual(['Substack block "PollToDOM", removed']);
  });
});
