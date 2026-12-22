// The CMS preview's markup, data and Markdown step (Writer and CMS tab, Preview pane). The comparison
// with the built pages is tests/e2e/preview.spec.ts; these pin each piece on its own.
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { describe, expect, it } from 'vitest';
import { previewFrame } from '../src/cms/preview/data.js';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import {
  bylineHtml,
  calloutHtml,
  embedCardHtml,
  escapeHtml,
  figureHtml,
  postFooterHtml,
  postHeaderHtml,
  proseHtml,
  renderPreview,
  subscribeFormHtml,
  tagListHtml,
  withoutFrames,
  type PreviewInput,
} from '../src/cms/preview/page.js';
import type { BodyResult, PreviewData } from '../src/cms/preview/types.js';
import { SHIKI_CONFIG, webPipeline } from '../src/markdown/pipeline.js';

const DATA: PreviewData = {
  version: 1,
  language: 'en',
  timezone: 'Asia/Kolkata',
  siteAuthor: 'ada',
  postWidth: 'narrow',
  math: false,
  frameOrigins: [],
  katexCss: '/_astro/katex/0.19.1/katex.min.css',
  newsletter: false,
  consentNoticeHtml: '<p>You can leave at any time.</p>',
  subscribe: { heading: 'Subscribe to My site', textHtml: '' },
  authors: { ada: 'Ada Writer', bo: 'Bo Li' },
  tagTitles: {},
  home: { title: 'My site', tagline: '', homeLayout: 'list', posts: [], presets: {} },
  posts: [
    { id: 'newer', title: 'A newer post', url: '/newer/', date: '2026-11-10T00:00:00Z', tags: [] },
    { id: 'older', title: 'An older post', url: '/older/', date: '2026-11-01T00:00:00Z', tags: [] },
  ],
  overridden: [],
  frame: {
    htmlAttributes: { lang: 'en' },
    bodyAttributes: {},
    headStyles: [],
    skip: '<a class="shell-skip" href="#main">Skip to content</a>',
    header: '<header class="shell-header">Site</header>',
    main: '<main id="main" class="shell-main">',
    footer: '<footer class="shell-footer">Foot</footer>',
  },
};

/** Most of the Markdown dialect (§7.3) in one body. */
const SAMPLE = [
  '# Lowered to h2',
  'Some _emphasis_, **strong**, ~~struck~~ and `code`, with "quotes" -- and a footnote.[^1]',
  '- One\n- Two\n    - Two and a half',
  '- [x] Done\n- [ ] Not yet',
  '| A | B |\n| --- | ---: |\n| 1 | 2 |',
  '> [!WARNING]\n> Careful.',
  '```js\nconst answer = 6 * 7;\n```',
  'Inline $e^{i\\pi}$ and display:\n\n$$\nx^2\n$$',
  '![A lake](./lake.webp "At dusk")',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  '<iframe src="https://www.youtube-nocookie.com/embed/x"></iframe>',
  '[^1]: The note.',
].join('\n\n');

const BODY: BodyResult = { html: '<p>Hello.</p>', readingMinutes: 3, hasMath: false, warnings: [] };

function input(overrides: Partial<PreviewInput> = {}): PreviewInput {
  return {
    kind: 'posts',
    data: { id: 'id-x7q', title: 'This post', date: '2026-11-05T09:00' },
    slug: 'this-post',
    body: BODY,
    asset: (path) => `blob:${path}`,
    preview: DATA,
    now: new Date('2026-11-14T00:00:00Z'),
    ...overrides,
  };
}

describe('the components, as Astro writes them', () => {
  it('escapes text and attributes as Astro does', () => {
    expect(escapeHtml(`Tom & "Jerry" <it's>`)).toBe('Tom &amp; &quot;Jerry&quot; &lt;it&#39;s&gt;');
  });

  it('writes the byline with its authors, dates and reading time', () => {
    const date = new Date('2026-11-02T03:30:00Z');
    expect(
      bylineHtml({
        authors: [{ name: 'Ada Writer', url: '/authors/ada/' }],
        date,
        updated: null,
        readingMinutes: 1,
        timezone: 'Asia/Kolkata',
        language: 'en',
      }),
    ).toBe(
      '<p class="shell-byline"><span>By <a href="/authors/ada/">Ada Writer</a><span class="shell-byline-dot"> ·</span> </span><time datetime="2026-11-02T03:30:00Z">Nov 2, 2026</time><span class="shell-reading-time"><span class="shell-byline-dot"> ·</span> <span class="shell-byline-part">1 min read</span></span></p>',
    );
    const three = bylineHtml({
      authors: [
        { name: 'A', url: '/authors/a/' },
        { name: 'B', url: '/authors/b/' },
        { name: 'C', url: '/authors/c/' },
      ],
      date,
      updated: new Date('2026-11-12T20:00:00Z'),
      readingMinutes: 4,
      timezone: 'Asia/Kolkata',
      language: 'en',
    });
    expect(three).toContain(
      '<span>By <a href="/authors/a/">A</a>, <a href="/authors/b/">B</a> and <a href="/authors/c/">C</a><span class="shell-byline-dot"> ·</span> </span>',
    );
    // 20:00 UTC on the 12th is the 13th in Kolkata.
    expect(three).toContain(
      '<span><span class="shell-byline-dot"> ·</span> <span class="shell-byline-part">Updated <time datetime="2026-11-12T20:00:00Z">Nov 13, 2026</time></span></span><span class="shell-reading-time"><span class="shell-byline-dot"> ·</span> <span class="shell-byline-part">4 min read</span></span>',
    );
  });

  it('writes the post header, leaving out an empty subtitle, with its first tag as a label', () => {
    expect(postHeaderHtml('Why & how', '', '<p>by</p>')).toBe(
      '<header class="shell-post-header"><h1 class="shell-post-title">Why &amp; how</h1><p>by</p></header>',
    );
    expect(postHeaderHtml('T', 'Sub', '')).toContain('<p class="shell-post-subtitle">Sub</p>');
    expect(postHeaderHtml('T', '', '', { url: '/tags/a-b/', name: 'a & b' })).toBe(
      '<header class="shell-post-header"><p class="shell-post-kicker"><a href="/tags/a-b/">a &amp; b</a></p><h1 class="shell-post-title">T</h1></header>',
    );
  });

  it('writes figures, video cards, callouts and tags', () => {
    const ref = { src: 'blob:a', srcset: '', width: 0, height: 0, alt: 'A lake' };
    expect(figureHtml(ref, { eager: true, sizes: 's', className: 'shell-post-cover' })).toBe(
      '<figure class="shell-figure shell-post-cover"><img src="blob:a" alt="A lake" loading="eager" fetchpriority="high" decoding="async"></figure>',
    );
    expect(figureHtml(ref, { caption: 'At dusk', eager: false, sizes: 's' })).toContain(
      '<figcaption>At dusk</figcaption></figure>',
    );
    expect(
      embedCardHtml({ provider: 'vimeo', url: 'https://vimeo.com/1', title: 'Video on Vimeo' }),
    ).toBe(
      '<a class="shell-embed" href="https://vimeo.com/1"><span class="shell-embed-title">Video on Vimeo</span><span class="shell-embed-provider">Watch on Vimeo</span></a>',
    );
    expect(calloutHtml('odd', 'Note', '<p>x</p>')).toBe(
      '<div class="shell-callout shell-callout-note" role="note"><p class="shell-callout-title">Note</p><p>x</p></div>',
    );
    expect(tagListHtml([])).toBe('');
    // A tag without an entry is named by its slug, with spaces for hyphens.
    expect(tagListHtml(['a-b'])).toBe(
      '<ul class="shell-tags" aria-label="Tags"><li><a href="/tags/a-b/">a b</a></li></ul>',
    );
  });

  it('writes the subscribe form and the previous and next links', () => {
    const form = subscribeFormHtml('/this-post/', '<p>Notice</p>');
    expect(form).toContain('action="/api/subscribe"');
    expect(form).toContain('<input type="hidden" name="source" value="/this-post/">');
    expect(form).toContain('<div class="shell-consent"><p>Notice</p></div></form>');
    // With the writer's words (CP-0010), they open the box and name the form.
    expect(
      subscribeFormHtml('/', '', {
        heading: 'Letters & notes',
        textHtml: 'Every <em>Friday</em>.',
      }),
    ).toContain(
      'action="/api/subscribe" aria-labelledby="shell-subscribe-inline"><h2 class="shell-subscribe-heading" id="shell-subscribe-inline">Letters &amp; notes</h2><p class="shell-subscribe-text">Every <em>Friday</em>.</p><div class="shell-subscribe-row">',
    );
    expect(tagListHtml(['ex', 'plain'], { ex: 'Examples [EX]' })).toBe(
      '<ul class="shell-tags" aria-label="Tags"><li><a href="/tags/ex/">Examples [EX]</a></li><li><a href="/tags/plain/">plain</a></li></ul>',
    );
    const older = { id: 'o', title: 'Older', url: '/o/', date: '', tags: [] };
    expect(postFooterHtml({ tags: [], subscribe: '', previous: older, next: undefined })).toBe(
      '<footer class="shell-post-footer"><nav class="shell-post-nav" aria-label="More posts"><a class="shell-post-nav-previous" href="/o/" rel="prev"><span>Previous</span>Older</a></nav></footer>',
    );
    expect(postFooterHtml({ tags: [], subscribe: '', previous: undefined, next: undefined })).toBe(
      '<footer class="shell-post-footer"></footer>',
    );
  });
});

describe('the body', () => {
  const resolve = (src: string, alt: string) =>
    /^https?:/.test(src)
      ? ({ kind: 'link', href: src, alt } as const)
      : ({
          kind: 'image',
          ref: { src: `blob:${src}`, srcset: '', width: 0, height: 0, alt },
        } as const);

  it('draws figures, inline images, outside images, video cards and callouts as ProseBody does', async () => {
    const html = [
      '<shell-figure src="./a.webp" alt="A" data-caption="Cap" data-line="1"></shell-figure>',
      '<p>Text <shell-img src="./b.webp" alt="B" data-line="3"></shell-img> and <shell-img src="https://x.example/c.png" alt="C"></shell-img></p>',
      '<shell-embed data-provider="youtube" data-video-id="dQw4w9WgXcQ" data-url="https://youtu.be/dQw4w9WgXcQ"></shell-embed>',
      '<shell-callout data-kind="tip" data-title="Tip"><p>Inside</p></shell-callout>',
    ].join('\n');
    const out = await proseHtml(html, { sizes: 's', resolve });
    expect(out).toContain('<figure class="shell-figure"><img src="blob:./a.webp" alt="A"');
    expect(out).toContain('<figcaption>Cap</figcaption>');
    expect(out).toContain('Text <img src="blob:./b.webp" alt="B" loading="lazy" decoding="async">');
    expect(out).toContain('<a href="https://x.example/c.png">Image: C</a>');
    expect(out).toContain(
      '<a class="shell-embed" href="https://youtu.be/dQw4w9WgXcQ"><span class="shell-embed-title">Video on YouTube</span>',
    );
    expect(out).toContain(
      '<p class="shell-preview-note">The video&#39;s title and picture appear on the published page.</p>',
    );
    expect(out).toContain(
      '<div class="shell-callout shell-callout-tip" role="note"><p class="shell-callout-title">Tip</p><p>Inside</p></div>',
    );
  });

  it('says where an allowed frame goes, since /admin loads none', () => {
    expect(
      withoutFrames(
        '<iframe src="https://www.youtube-nocookie.com/embed/x" loading="lazy"></iframe>',
      ),
    ).toBe(
      '<p class="shell-preview-note">A frame from www.youtube-nocookie.com shows here on the published page.</p>',
    );
  });
});

describe('a post from the editor', () => {
  it('wraps the article in the site header and footer, and names the site author when none is chosen', async () => {
    const out = await renderPreview(input());
    expect(
      out.page.startsWith(
        `${DATA.frame.skip}${DATA.frame.header}${DATA.frame.main}<article class="shell-column">`,
      ),
    ).toBe(true);
    expect(out.page.endsWith(`</article></main>${DATA.frame.footer}`)).toBe(true);
    expect(out.article).toContain('<a href="/authors/ada/">Ada Writer</a>');
    expect(out.article).toContain('<time datetime="2026-11-05T03:30:00Z">Nov 5, 2026</time>');
    expect(out.article).toContain(
      '<span class="shell-reading-time"><span class="shell-byline-dot"> ·</span> <span class="shell-byline-part">3 min read</span></span>',
    );
    expect(out.article).not.toMatch(/id-x7q|Draft|visibility/i);
  });

  it('places the post among the live ones for its previous and next links', async () => {
    const out = await renderPreview(input());
    expect(out.article).toContain('rel="prev"><span>Previous</span>An older post</a>');
    expect(out.article).toContain('rel="next"><span>Next</span>A newer post</a>');
    const newest = await renderPreview(
      input({ data: { id: 'id-x7q', title: 'T', date: '2026-11-13T09:00' } }),
    );
    expect(newest.article).toContain('A newer post</a></nav>');
    expect(newest.article).not.toContain('rel="next"');
  });

  it('leaves an unlisted post without links or the subscribe form', async () => {
    const preview = { ...DATA, newsletter: true };
    const listed = await renderPreview(input({ preview }));
    expect(listed.article).toContain('<form class="shell-subscribe shell-subscribe-inline"');
    expect(listed.article).toContain('value="/this-post/"');
    const unlisted = await renderPreview(
      input({
        preview,
        data: { id: 'id-x7q', title: 'T', date: '2026-11-05', visibility: 'unlisted' },
      }),
    );
    expect(unlisted.article).not.toContain('<form');
    expect(unlisted.article).not.toContain('shell-post-nav');
  });

  it('shows the cover from the editor, or says the build stops without it', async () => {
    const withCover = await renderPreview(
      input({
        data: { id: 'x', title: 'T', date: '2026-11-05', cover: './lake.webp', coverAlt: 'Lake' },
      }),
    );
    expect(withCover.article).toContain(
      '<figure class="shell-figure shell-post-cover"><img src="blob:./lake.webp" alt="Lake" loading="eager"',
    );
    expect(withCover.notes).toEqual([]);
    const undescribed = await renderPreview(
      input({ data: { id: 'x', title: 'T', date: '2026-11-05', cover: './lake.webp' } }),
    );
    expect(undescribed.notes).toEqual([
      {
        level: 'error',
        message: 'coverAlt: required when cover is set. Describe the image in a sentence',
      },
    ]);
    const missing = await renderPreview(
      input({
        data: { id: 'x', title: 'T', date: '2026-11-05', cover: './gone.webp' },
        asset: () => undefined,
      }),
    );
    expect(missing.article).not.toContain('shell-post-cover');
    expect(missing.notes).toContainEqual({
      level: 'error',
      message: 'cover: the image ./gone.webp is missing. Upload it again or remove it',
    });
  });

  it("gives the loader's image messages and the Markdown step's warnings", async () => {
    const body: BodyResult = {
      html: '<p><shell-img src="./a.bmp" alt=""></shell-img><shell-img src="https://x.example/b.png" alt="B"></shell-img><shell-img src="./gone.webp" alt="G"></shell-img></p>',
      readingMinutes: 1,
      hasMath: false,
      warnings: ['a <script> in the HTML is removed, because published pages don’t run or load it'],
    };
    const out = await renderPreview(
      input({ body, asset: (path) => (path === './gone.webp' ? undefined : `blob:${path}`) }),
    );
    expect(out.notes).toEqual([
      {
        level: 'warning',
        message: 'an image has no description (alt text). Describe it in a sentence',
      },
      {
        level: 'error',
        message: './a.bmp is not a supported image. Use WebP, JPEG, PNG, AVIF, GIF or SVG',
      },
      {
        level: 'warning',
        message:
          'the image https://x.example/b.png is on another site, so it shows as a link. Upload it instead',
      },
      { level: 'error', message: 'the image ./gone.webp is missing. Upload it again or remove it' },
      { level: 'warning', message: body.warnings[0] },
    ]);
  });

  it('takes an upload that is not saved yet, in a post and in a page', async () => {
    const src = 'blob:https://site.example/6f1c';
    const body = { ...BODY, html: `<p><shell-img src="${src}" alt="A lake"></shell-img></p>` };
    for (const kind of ['posts', 'pages'] as const) {
      const out = await renderPreview(input({ kind, body, asset: (path) => path }));
      expect(out.notes).toEqual([]);
      expect(out.article).toContain(`<img src="${src}" alt="A lake"`);
    }
    // One whose file the editor no longer holds can't be saved.
    const lost = await renderPreview(input({ body, asset: () => undefined }));
    expect(lost.notes).toEqual([
      { level: 'error', message: `the image ${src} is missing. Upload it again or remove it` },
    ]);
  });

  it('refuses an image outside the posts folder, as the build does', async () => {
    const body = {
      ...BODY,
      html: '<p><shell-img src="../../pages/x.png" alt="X"></shell-img></p>',
    };
    for (const slug of ['this-post', '']) {
      const out = await renderPreview(input({ slug, body }));
      expect(out.notes).toEqual([
        {
          level: 'error',
          message:
            'the image ../../pages/x.png is outside the posts folder. Upload it beside the post',
        },
      ]);
    }
  });

  it('says which parts the site draws its own way', async () => {
    const out = await renderPreview(
      input({ preview: { ...DATA, overridden: ['PostHeader', 'Header', 'Callout'] } }),
    );
    expect(out.notes).toEqual([
      {
        level: 'info',
        message:
          'This site draws the post header, callouts in its own way; the preview shows the standard design for those parts.',
      },
    ]);
  });

  it('uses the time it is drawn when the post has no date yet', async () => {
    const out = await renderPreview(input({ data: { id: 'x', title: 'T' } }));
    expect(out.article).toContain('<time datetime="2026-11-14T00:00:00Z">Nov 14, 2026</time>');
  });
});

describe('a page from the editor', () => {
  it('draws the title and body at its width, and drops the header and footer when bare', async () => {
    const wide = await renderPreview(
      input({ kind: 'pages', data: { title: 'About', layout: 'wide' } }),
    );
    expect(wide.article).toBe(
      '<article class="shell-wide"><h1 class="shell-page-title">About</h1><div class="shell-page-body"><div class="shell-prose"><p>Hello.</p></div></div></article>',
    );
    const bare = await renderPreview(
      input({ kind: 'pages', data: { title: 'About', layout: 'bare' } }),
    );
    expect(bare.page).toBe(`${DATA.frame.skip}${DATA.frame.main}${bare.article}</main>`);
  });

  it('says a page image must come from Media', async () => {
    const body = { ...BODY, html: '<p><shell-img src="./x.webp" alt="X"></shell-img></p>' };
    const out = await renderPreview(input({ kind: 'pages', data: { title: 'P' }, body }));
    expect(out.notes).toContainEqual({
      level: 'error',
      message:
        './x.webp is beside a page. Upload page images under Media and use their /media/ address',
    });
  });
});

describe('the page frame', () => {
  it('cuts the header and footer from a built page, without scripts or the current-page mark', () => {
    const frame = previewFrame(
      '<!doctype html><html lang="fr" data-x="a &amp; b"><head><style>@font-face{font-family:X}</style></head><body class="b"><a class="shell-skip" href="#main">Aller</a><header class="shell-header"><a href="/" aria-current="page">Home</a></header><main id="main" class="shell-main"><p>Home page</p></main><footer class="shell-footer">F</footer><script type="module">x()</script></body></html>',
    );
    expect(frame).toEqual({
      htmlAttributes: { lang: 'fr', 'data-x': 'a & b' },
      bodyAttributes: { class: 'b' },
      headStyles: ['@font-face{font-family:X}'],
      skip: '<a class="shell-skip" href="#main">Aller</a>',
      header: '<header class="shell-header"><a href="/">Home</a></header>',
      main: '<main id="main" class="shell-main">',
      footer: '<footer class="shell-footer">F</footer>',
    });
  });
});

describe('the Markdown step', () => {
  it("gives the same HTML as the build's processor for most of the dialect", async () => {
    const options = { math: true, frameOrigins: ['https://www.youtube-nocookie.com'] };
    const build = await createMarkdownProcessor({
      ...webPipeline(options),
      shikiConfig: { ...SHIKI_CONFIG, themes: { ...SHIKI_CONFIG.themes } },
    });
    const render = await previewMarkdown(options);
    const preview = await render(SAMPLE);
    expect(preview.html).toBe((await build.render(SAMPLE)).code);
    expect(preview.html).toContain('<shell-figure');
    expect(preview.readingMinutes).toBeGreaterThan(0);
    expect(preview.hasMath).toBe(true);
  });

  it('returns the warnings the build would print', async () => {
    const render = await previewMarkdown({ math: false, frameOrigins: [] });
    const out = await render('<script>x</script>\n\n$$\nx\n$$\n');
    expect(out.warnings).toEqual([
      '$$ math shows as plain text while Math is off; turn on Math under Site settings → Features',
      "a <script> in the HTML is removed, because published pages don't run or load it",
    ]);
  });
});
