// The feed, its stage of the Markdown pipeline, and robots.txt (Build tab, Feeds, sitemap,
// robots.txt and page metadata; Markdown pipeline, Feed stage).
import { describe, expect, it } from 'vitest';
import { feedXml, type FeedItem } from '../src/machine/feed.js';
import { robotsText } from '../src/machine/robots.js';
import { feedHtml } from '../src/markdown/feed.js';

const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  id: 'pm3fqk7c2xw5ze4tb6nd3ryla2',
  title: 'Why I left',
  link: 'https://example.com/why-i-left/',
  pubDate: '2026-11-02T03:30:00Z',
  modified: '2026-11-02T03:30:00Z',
  creators: ['Ana Example', 'Bo'],
  categories: ['essays'],
  description: 'And what I built instead',
  html: '<p>Hi</p>',
  ...over,
});
const channel = {
  title: 'My site',
  link: 'https://example.com/',
  description: 'Essays',
  language: 'en',
  generator: '@shinuchi/core 1.0.0',
  self: 'https://example.com/feed.xml',
};

describe('feedXml', () => {
  it('writes RSS 2.0 with one dc:creator per author and the id as guid', () => {
    const xml = feedXml(channel, [item()]);
    expect(xml).toContain('<pubDate>Mon, 02 Nov 2026 03:30:00 GMT</pubDate>');
    expect(xml).toContain('<guid isPermaLink="false">pm3fqk7c2xw5ze4tb6nd3ryla2</guid>');
    expect(xml.match(/<dc:creator>/g)).toHaveLength(2);
    expect(xml).toContain(
      '<atom:link href="https://example.com/feed.xml" rel="self" type="application/rss+xml"/>',
    );
  });

  it('takes lastBuildDate from the newest item, so an unchanged site writes the same bytes', () => {
    const xml = feedXml(channel, [item({ modified: '2026-11-05T04:30:00Z' }), item({ id: 'b' })]);
    expect(xml).toContain('<lastBuildDate>Thu, 05 Nov 2026 04:30:00 GMT</lastBuildDate>');
    expect(feedXml(channel, [item()])).toBe(feedXml(channel, [item()]));
  });

  it('escapes text and splits ]]> inside the HTML', () => {
    const xml = feedXml(channel, [item({ title: 'A & <B>', html: '<p>x ]]> y</p>' })]);
    expect(xml).toContain('<title>A &amp; &lt;B&gt;</title>');
    expect(xml).toContain('<![CDATA[<p>x ]]]]><![CDATA[> y</p>]]>');
  });

  it('adds a channel image only for a PNG, JPEG or GIF logo', () => {
    const image = {
      url: 'https://example.com/media/logo.png',
      title: 'My site',
      link: 'https://example.com/',
    };
    expect(feedXml({ ...channel, image }, [])).toContain('<image>');
    expect(feedXml(channel, [])).not.toContain('<image>');
  });
});

describe('the feed stage', () => {
  const options = {
    postUrl: 'https://example.com/why-i-left/',
    images: {
      './lake.webp': { url: 'https://example.com/_astro/lake.960.webp', width: 960, height: 540 },
    },
    math: true,
  };

  it('writes figures, absolute links, plain embeds and callouts as plain quotes', async () => {
    const html = await feedHtml(
      [
        '![A lake](./lake.webp "Morning")',
        '',
        'See [the archive](/archive/) and [a note](notes/).',
        '',
        'https://youtu.be/dQw4w9WgXcQ',
        '',
        '> [!TIP]',
        '> Read this.',
        '',
        '```js',
        'const a = 1;',
        '```',
      ].join('\n'),
      options,
    );
    expect(html).toContain(
      '<figure><img src="https://example.com/_astro/lake.960.webp" width="960" height="540" alt="A lake"><figcaption>Morning</figcaption></figure>',
    );
    expect(html).toContain('href="https://example.com/archive/"');
    expect(html).toContain('href="https://example.com/why-i-left/notes/"');
    expect(html).toContain(
      '<p><a href="https://youtu.be/dQw4w9WgXcQ">https://youtu.be/dQw4w9WgXcQ</a></p>',
    );
    expect(html).toMatch(
      /<blockquote><p><strong>Tip<\/strong><\/p>\s*<p>Read this\.<\/p>\s*<\/blockquote>/,
    );
    expect(html).toContain('<pre><code class="language-js">const a = 1;\n</code></pre>');
    expect(html).not.toContain('shell-');
  });

  it('writes math as MathML only, and keeps prices as prose', async () => {
    const html = await feedHtml('Euler: $e^{i\\pi} + 1 = 0$. It cost $5 and $10.', options);
    expect(html).toContain('<math');
    expect(html).not.toContain('katex-html');
    expect(html).toContain('$5 and $10');
  });

  it('turns any iframe into a link', async () => {
    const html = await feedHtml(
      '<iframe src="https://www.youtube-nocookie.com/embed/x"></iframe>',
      options,
    );
    expect(html).not.toContain('<iframe');
    expect(html).toContain('href="https://www.youtube-nocookie.com/embed/x"');
  });
});

describe('robots.txt', () => {
  it('writes the default signals, in order', () => {
    expect(
      robotsText(
        { search: 'yes', aiInput: 'omit', aiTrain: 'no' },
        'https://example.com/sitemap-index.xml',
      ),
    ).toBe(
      'User-agent: *\nContent-Signal: search=yes, ai-train=no\nAllow: /\nDisallow: /_shell/\nDisallow: /admin/\nDisallow: /api/\nDisallow: /oauth/\n\nSitemap: https://example.com/sitemap-index.xml\n',
    );
  });

  it('drops the Content-Signal line when all three are omitted', () => {
    expect(robotsText({ search: 'omit', aiInput: 'omit', aiTrain: 'omit' }, 'x')).not.toContain(
      'Content-Signal',
    );
  });
});
