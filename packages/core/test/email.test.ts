// The email stage, the outboxes and the email images (Build tab, Email rendering; Machine files;
// Images, fonts and social cards), and oEmbed for video embeds (Body rendering).
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { createOembed, failedSince, readOembed, readOembedCache } from '../src/content/oembed.js';
import { contentHash, EMAIL_HTML_LIMIT, writeEmails } from '../src/email/build.js';
import { emailBody, emailHtml, emailPlainText, type EmailDocument } from '../src/email/html.js';
import {
  emailPreheader,
  emailSubject,
  selectOutbox,
  testsReady,
  type EmailCandidate,
  type OutboxPost,
  type PrivateEmail,
} from '../src/email/outbox.js';
import { bodyIsSerif } from '../src/email/styles.js';
import { emailImageHash, emailImageWriter } from '../src/images/email-images.js';
import { Problems } from '../src/errors.js';

const colors = {
  text: '#1c1b19',
  muted: '#5c5852',
  accent: '#b4232c',
  border: '#8a847b',
  background: '#fbfaf7',
};
const postUrl = 'https://example.com/why-i-left/';
const body = (markdown: string, over: Partial<Parameters<typeof emailBody>[1]> = {}) =>
  emailBody(markdown, { postUrl, math: true, colors, images: {}, embeds: {}, ...over });

const REFERENCE = `This post holds a figure, a table, footnotes and math.[^why]
It costs $5 and $10 to print.

# A first section

![The lake](./lake.webp "Morning at the lake")

| Plan | Contacts |
| --- | ---: |
| Resend free | 1,000 |

Inline $e^{i\\pi} + 1 = 0$, and on its own line:

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$

> [!TIP]
> Callouts work too.

\`\`\`js
const answer = 6 * 7;
\`\`\`

- [x] Render the post
- [ ] Deploy it

See [the archive](/archive/).

[^why]: Because the acceptance names exactly these.
`;

const referenceDoc = async (): Promise<EmailDocument> => {
  const rendered = await body(REFERENCE, {
    images: {
      './lake.webp': {
        url: 'https://example.com/_astro/email/0123456789abcdef.jpg',
        width: 960,
        height: 540,
      },
    },
  });
  return {
    language: 'en',
    subject: 'Why I left',
    preheader: 'And what I built instead',
    url: postUrl,
    siteTitle: 'My site',
    siteUrl: 'https://example.com',
    title: 'Why I left',
    subtitle: 'And what I built instead',
    authors: ['Ana Example'],
    date: 'November 2, 2026',
    cover: {
      url: 'https://example.com/_astro/email/fedcba9876543210.jpg',
      width: 960,
      height: 640,
      alt: 'A desk',
    },
    bodyHtml: rendered.html,
    bodyText: rendered.text,
    postalAddress: '1 Example Street\nExample City',
    colors,
    bodySerif: true,
  };
};

describe('the reference email', () => {
  it('matches its snapshots, HTML and text', async () => {
    const doc = await referenceDoc();
    await expect(emailHtml(doc)).toMatchFileSnapshot('./__snapshots__/reference-email.html');
    await expect(emailPlainText(doc)).toMatchFileSnapshot('./__snapshots__/reference-email.txt');
  });

  it('follows the template: preheader, View in browser, footer markers, unsubscribe, address', async () => {
    const html = emailHtml(await referenceDoc());
    expect(html).toContain('<title>Why I left</title>');
    expect(html).toContain(`And what I built instead${'&#847;&zwnj;&nbsp;'.repeat(20)}</div>`);
    expect(html).toContain(
      '<a href="https://example.com/why-i-left/" style="color:#5c5852;">View in browser</a>',
    );
    expect(html).toMatch(
      /<!--shell:footer-->[\s\S]*%%UNSUBSCRIBE_URL%%[\s\S]*<!--\/shell:footer-->/,
    );
    expect(html).toContain('1 Example Street<br>\nExample City');
    expect(html).toContain('width="600" height="400" alt="A desk"');
    expect(html).not.toMatch(/<script|<link|<style/);
  });

  it('writes the plain-text part in the template order', async () => {
    const text = emailPlainText(await referenceDoc());
    expect(
      text.startsWith(
        'Why I left\nAnd what I built instead\nAna Example · November 2, 2026\nView in browser: https://example.com/why-i-left/\n\n',
      ),
    ).toBe(true);
    expect(text).toContain(
      "\n--\nYou're receiving this because you subscribed to My site at https://example.com.\nUnsubscribe: %%UNSUBSCRIBE_URL%%\n1 Example Street\nExample City\n",
    );
  });

  it('stays far under the 90 KB limit', async () => {
    expect(Buffer.byteLength(emailHtml(await referenceDoc()))).toBeLessThan(EMAIL_HTML_LIMIT / 4);
  });
});

describe('the email stage', () => {
  it('styles the Markdown with longhand inline styles', async () => {
    const { html } = await body('## Heading\n\nA [link](https://example.org/).\n\n> Quoted\n');
    expect(html).toContain(
      '<h2 style="margin-top:32px;margin-right:0;margin-bottom:12px;margin-left:0;',
    );
    expect(html).not.toContain(' id=');
    expect(html).toContain(
      '<a href="https://example.org/" style="color:#b4232c;text-decoration:underline">link</a>',
    );
    expect(html).toContain(
      'border-left-width:3px;border-left-style:solid;border-left-color:#8a847b',
    );
    expect(html).not.toMatch(/margin:\s*0 0|padding:\s*\d/);
  });

  it('makes relative links absolute and keeps raw HTML unstyled but cleaned', async () => {
    const { html } = await body(
      'See [the archive](/archive/) and [a note](#notes).\n\n<p class="x"><b>raw</b> <a href="/about/" onclick="x()">about</a></p>\n\n<script>alert(1)</script>\n\n<iframe src="https://maps.example.org/embed"></iframe>\n',
    );
    expect(html).toContain('href="https://example.com/archive/"');
    expect(html).toContain('href="https://example.com/why-i-left/#notes"');
    expect(html).toContain(
      '<p class="x"><b>raw</b> <a href="https://example.com/about/">about</a></p>',
    );
    expect(html).not.toContain('script');
    expect(html).not.toContain('onclick');
    expect(html).toContain(
      '<a href="https://maps.example.org/embed">https://maps.example.org/embed</a>',
    );
  });

  it('turns footnotes into endnotes under Notes, without back links', async () => {
    const { html, text } = await body('One.[^a] Two.[^b]\n\n[^b]: Second.\n[^a]: First.\n');
    expect(html).toContain('One.<sup>1</sup> Two.<sup>2</sup>');
    expect(html).toMatch(/<h2 style="[^"]*">Notes<\/h2>/);
    expect(html).not.toMatch(/footnote|↩|data-footnote/);
    expect(text).toBe('One.[1] Two.[2]\n\n## Notes\n\n1. First.\n2. Second.');
  });

  it('says in the text part which words are crossed out', async () => {
    const { html, text } = await body(
      'Use the ~~north~~ south gate.\n\n- ~~Bring [a map](/map/)~~\n\n| Gate |\n| --- |\n| ~~East~~ |\n\nType `~~this~~`.\n',
    );
    expect(html).toContain('<del>north</del>');
    expect(text).toBe(
      'Use the [crossed out: north] south gate.\n\n- [crossed out: Bring a map (https://example.com/map/)]\n\nGate\n[crossed out: East]\n\nType ~~this~~.',
    );
  });

  it('gives the address of every link in the text part, wherever the post writes it', async () => {
    const { text } = await body(
      'Read [the *map*][M], [plan][], [notes] and [https://example.org/][home].[^a]\n\n[m]: /map/\n[m]: /second/\n[home]: https://example.org/\n\n> [plan]: https://example.org/plan\n\n[notes]: #notes\n\n[^a]: From [the plan][plan].\n',
    );
    expect(text).toContain(
      'Read the map (https://example.com/map/), plan (https://example.org/plan), notes (https://example.com/why-i-left/#notes) and https://example.org/.[1]',
    );
    expect(text).toContain('1. From the plan (https://example.org/plan).');
  });

  it('shows math as its TeX, with a link to the web for display math', async () => {
    const { html, text } = await body('Inline $x^2$.\n\n$$\ny = mx + c\n$$\n');
    expect(html).toMatch(/<code style="[^"]*background-color:#f3f2ee[^"]*">x\^2<\/code>/);
    expect(html).toMatch(
      /<pre style="[^"]*">y = mx \+ c<\/pre><p style="[^"]*"><a href="https:\/\/example.com\/why-i-left\/"[^>]*>See this formula on the web<\/a><\/p>/,
    );
    expect(text).toBe('Inline $x^2$.\n\n$$\ny = mx + c\n$$');
  });

  it('writes task items with boxes and lists in text with 4-space nesting', async () => {
    const { html, text } = await body('- [x] Done\n- [ ] Not yet\n\n1. One\n   - Nested\n2. Two\n');
    expect(html).toMatch(/<li style="[^"]*">☑ Done<\/li>/);
    expect(html).not.toContain('<input');
    expect(text).toBe('- ☑ Done\n- ☐ Not yet\n\n1. One\n    - Nested\n2. Two');
  });

  it('places images at 600 px, or their own width when narrower, and links images it has no copy of', async () => {
    const { html, text } = await body(
      '![Wide](./wide.jpg)\n\nSmall ![Small](./small.png) inline.\n\n![Far](https://cdn.example.org/a.png)\n',
      {
        images: {
          './wide.jpg': { url: 'https://example.com/_astro/email/a.jpg', width: 960, height: 480 },
          './small.png': { url: 'https://example.com/_astro/email/b.png', width: 200, height: 100 },
        },
      },
    );
    expect(html).toContain(
      '<img src="https://example.com/_astro/email/a.jpg" width="600" height="300" alt="Wide" style="display:block;width:100%;max-width:600px;height:auto;border-width:0">',
    );
    expect(html).toContain(
      '<img src="https://example.com/_astro/email/b.png" width="200" height="100" alt="Small" style="display:block;max-width:100%;height:auto;border-width:0">',
    );
    expect(html).toMatch(/<a href="https:\/\/cdn.example.org\/a.png"[^>]*>Image: Far<\/a>/);
    expect(text).toBe('[Image: Wide]\n\nSmall [Image: Small] inline.\n\n[Image: Far]');
  });

  it('turns an embed into a linked thumbnail and a Watch on link', async () => {
    const url = 'https://youtu.be/dQw4w9WgXcQ';
    const { html, text } = await body(`${url}\n`, {
      embeds: {
        [url]: {
          provider: 'youtube',
          title: 'A talk',
          image: { url: 'https://example.com/_astro/email/c.jpg', width: 480, height: 360 },
        },
      },
    });
    expect(html).toContain(`<a href="${url}"`);
    expect(html).toContain(
      '<img src="https://example.com/_astro/email/c.jpg" width="480" height="360" alt="A talk"',
    );
    expect(html).toMatch(/>Watch on YouTube: A talk<\/a>/);
    expect(text).toBe(`Watch on YouTube: A talk (${url})`);
    const bare = await body('https://vimeo.com/76979871\n');
    expect(bare.html).toMatch(/>Watch on Vimeo: Video on Vimeo<\/a>/);
    expect(bare.html).not.toContain('<img');
  });

  it('turns a callout into a bordered one-cell table', async () => {
    const { html, text } = await body('> [!WARNING]\n> Mind the gap.\n');
    expect(html).toMatch(
      /<table role="presentation"[^>]*><tbody><tr><td style="border-left-width:4px;border-left-style:solid;border-left-color:#b4232c;[^"]*background-color:#f3f2ee"><p style="[^"]*"><strong>Warning<\/strong><\/p>/,
    );
    expect(text).toBe('Warning\nMind the gap.');
  });

  it('gives display math inside a callout its link to the web, as outside one', async () => {
    const { html } = await body('> [!NOTE]\n> $$\n> E = mc^2\n> $$\n');
    expect(html).toMatch(
      /<td style="[^"]*"><p style="[^"]*"><strong>Note<\/strong><\/p>[\s\S]*<pre style="[^"]*">E = mc\^2<\/pre><p style="[^"]*"><a href="https:\/\/example.com\/why-i-left\/"[^>]*>See this formula on the web<\/a>/,
    );
    expect(html).not.toContain('math-display');
  });

  it('writes link text and URL in the text part, or the URL alone when they match', async () => {
    const { text } = await body(
      'A [site](https://example.org/) and <https://example.org/x>.\n\n```\ncode\n```\n',
    );
    expect(text).toBe('A site (https://example.org/) and https://example.org/x.\n\n    code');
  });
});

describe('fonts', () => {
  it('uses serif for the default body font and serif families, sans for sans families', () => {
    expect(bodyIsSerif(null)).toBe(true);
    expect(bodyIsSerif('Source Serif 4')).toBe(true);
    expect(bodyIsSerif('Literata')).toBe(true);
    expect(bodyIsSerif('Inter')).toBe(false);
    expect(bodyIsSerif('Noto Sans Devanagari')).toBe(false);
  });
});

const post = (over: Partial<OutboxPost> & { id: string }): OutboxPost => ({
  live: true,
  visibility: 'public',
  date: new Date('2026-11-04T00:00:00Z'),
  updated: null,
  send: true,
  test: false,
  ...over,
});
const rules = {
  now: new Date('2026-11-05T00:00:00Z'),
  enabled: true,
  startedAt: new Date('2026-11-01T00:00:00Z'),
  testsReady: true,
};

describe('selectOutbox', () => {
  it('takes live posts with email.send dated in the 7 days before the build and not before startedAt', () => {
    const posts = [
      post({ id: 'in' }),
      post({ id: 'week-edge', date: new Date('2026-10-29T00:00:00Z') }),
      post({ id: 'too-old', date: new Date('2026-10-28T23:59:59Z') }),
      post({ id: 'before-start', date: new Date('2026-10-31T23:00:00Z') }),
      post({ id: 'no-send', send: false }),
      post({ id: 'draft', live: false }),
      post({ id: 'scheduled', live: false, date: new Date('2026-11-06T00:00:00Z') }),
    ];
    const ids = selectOutbox(posts, rules).publicIssues.map((p) => p.id);
    expect(ids).toEqual(['in']);
    const earlier = selectOutbox(posts, { ...rules, startedAt: new Date('2026-10-01T00:00:00Z') });
    expect(earlier.publicIssues.map((p) => p.id)).toEqual(['in', 'before-start', 'week-edge']);
  });

  it('sends no issue while the newsletter is off or has no startedAt', () => {
    expect(selectOutbox([post({ id: 'a' })], { ...rules, enabled: false }).publicIssues).toEqual(
      [],
    );
    expect(selectOutbox([post({ id: 'a' })], { ...rules, startedAt: null }).publicIssues).toEqual(
      [],
    );
  });

  it('keeps unlisted issues private, and lists them before tests', () => {
    const selection = selectOutbox(
      [
        post({ id: 'u', visibility: 'unlisted' }),
        post({ id: 't', live: false, send: false, test: true }),
      ],
      rules,
    );
    expect(selection.publicIssues).toEqual([]);
    expect(selection.private.map((s) => `${s.kind}:${s.post.id}`)).toEqual(['issue:u', 'test:t']);
  });

  it('sends tests whatever the post state and without the newsletter on, but only once tests have somewhere to go', () => {
    const draft = post({ id: 'd', live: false, send: false, test: true });
    expect(selectOutbox([draft], { ...rules, enabled: false }).private).toHaveLength(1);
    expect(selectOutbox([draft], { ...rules, enabled: false }).untested).toEqual([]);
    const nowhere = selectOutbox([draft, post({ id: 'n' })], { ...rules, testsReady: false });
    expect(nowhere.private).toHaveLength(0);
    expect(nowhere.untested.map((p) => p.id)).toEqual(['d']);
  });

  it('sends Kit tests to the test tag and Resend tests to the Test address (CP-0018 A5)', () => {
    const settings = (provider: 'resend' | 'kit', testTo: string, testTagId: string) => ({
      provider,
      testTo,
      providerOptions: { kit: { testTagId } },
    });
    expect(testsReady(settings('kit', '', '123'))).toBe(true);
    expect(testsReady(settings('kit', 'me@example.com', ''))).toBe(false);
    expect(testsReady(settings('resend', 'me@example.com', ''))).toBe(true);
    expect(testsReady(settings('resend', '', '123'))).toBe(false);
  });

  it('keeps at most 10 private items, newest first by updated then date, and names the rest', () => {
    const tests = Array.from({ length: 12 }, (_, i) =>
      post({
        id: `t${String(i)}`,
        test: true,
        date: new Date(Date.UTC(2026, 9, 1 + i)),
        updated: i === 0 ? new Date('2026-11-04T12:00:00Z') : null,
      }),
    );
    const selection = selectOutbox(tests, rules);
    expect(selection.private.map((s) => s.post.id)).toEqual([
      't0',
      't11',
      't10',
      't9',
      't8',
      't7',
      't6',
      't5',
      't4',
      't3',
    ]);
    expect(selection.skipped.map((s) => s.post.id)).toEqual(['t2', 't1']);
  });

  it('remakes the images of every live post emailed since startedAt, enabled or not', () => {
    const old = post({ id: 'old', date: new Date('2026-11-01T00:00:00Z') });
    const selection = selectOutbox([old, post({ id: 'x', send: false })], {
      ...rules,
      enabled: false,
      now: new Date('2027-01-01T00:00:00Z'),
    });
    expect(selection.emailed.map((p) => p.id)).toEqual(['old']);
  });
});

describe('subject, preheader and content hash', () => {
  it('takes email.subject or the title, with [Test] in front of tests', () => {
    expect(emailSubject({ title: 'T', email: {} }, 'issue')).toBe('T');
    expect(emailSubject({ title: 'T', email: { subject: 'S' } }, 'test')).toBe('[Test] S');
  });

  it('takes email.preheader, else the subtitle, else the description', () => {
    expect(emailPreheader({ email: { preheader: 'P' }, subtitle: 'S' }, 'D')).toBe('P');
    expect(emailPreheader({ email: {}, subtitle: 'S' }, 'D')).toBe('S');
    expect(emailPreheader({ email: {} }, 'D')).toBe('D');
  });

  it('hashes subject, preheader, HTML and text joined by newlines, 8 hex characters', () => {
    const parts = { subject: 'a', preheader: 'b', html: 'c', text: 'd' };
    expect(contentHash(parts)).toMatch(/^[0-9a-f]{8}$/);
    expect(contentHash(parts)).not.toBe(contentHash({ ...parts, text: 'e' }));
  });
});

describe('email images', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-email-images-'));
    return {
      dir,
      writer: emailImageWriter({
        root: dir,
        dist: join(dir, 'dist'),
        cacheDir: join(dir, 'cache'),
      }),
    };
  };

  it('writes JPEG at 960 px for an opaque image, named from the source bytes', async () => {
    const { dir, writer } = setup();
    const bytes = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: '#336699' },
    })
      .webp()
      .toBuffer();
    writeFileSync(join(dir, 'photo.webp'), bytes);
    const file = await writer.fromFile('photo.webp');
    expect(file).toEqual({
      path: `/_astro/email/${emailImageHash(bytes)}.jpg`,
      width: 960,
      height: 540,
    });
    const meta = await sharp(join(dir, 'dist', file?.path ?? '')).metadata();
    expect([meta.format, meta.width]).toEqual(['jpeg', 960]);
    expect(writer.encoded()).toBe(1);
  });

  it('writes PNG for transparency, keeps a narrow width, and copies GIF unchanged', async () => {
    const { dir, writer } = setup();
    const png = await sharp({
      create: { width: 300, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const gif = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#ff0000' },
    })
      .gif()
      .toBuffer();
    const a = await writer.fromBytes(png);
    expect(a).toMatchObject({ width: 300, height: 200 });
    expect(a?.path.endsWith('.png')).toBe(true);
    const b = await writer.fromBytes(gif);
    expect(b?.path.endsWith('.gif')).toBe(true);
    expect(readFileSync(join(dir, 'dist', b?.path ?? ''))).toEqual(gif);
  });

  it('reuses its cache and returns null for a missing file or unreadable bytes', async () => {
    const { dir, writer } = setup();
    const bytes = await sharp({
      create: { width: 100, height: 100, channels: 3, background: '#000' },
    })
      .jpeg()
      .toBuffer();
    await writer.fromBytes(bytes);
    const again = emailImageWriter({
      root: dir,
      dist: join(dir, 'dist2'),
      cacheDir: join(dir, 'cache'),
    });
    await again.fromBytes(bytes);
    expect(again.encoded()).toBe(0);
    expect(await writer.fromFile('missing.jpg')).toBeNull();
    expect(await writer.fromBytes(new TextEncoder().encode('not an image'))).toBeNull();
  });

  it('fetches a thumbnail once and keeps it for later builds', async () => {
    const { writer, dir } = setup();
    const bytes = await sharp({
      create: { width: 480, height: 360, channels: 3, background: '#123456' },
    })
      .jpeg()
      .toBuffer();
    let calls = 0;
    const fake = (() => {
      calls += 1;
      return Promise.resolve(new Response(new Uint8Array(bytes)));
    }) as typeof fetch;
    const first = emailImageWriter({
      root: dir,
      dist: join(dir, 'dist'),
      cacheDir: join(dir, 'cache'),
      fetch: fake,
    });
    expect(await first.fromUrl('https://i.ytimg.com/vi/x/hqdefault.jpg')).toMatchObject({
      width: 480,
      height: 360,
    });
    await first.fromUrl('https://i.ytimg.com/vi/x/hqdefault.jpg');
    const second = emailImageWriter({
      root: dir,
      dist: join(dir, 'dist'),
      cacheDir: join(dir, 'cache'),
      fetch: fake,
    });
    await second.fromUrl('https://i.ytimg.com/vi/x/hqdefault.jpg');
    expect(calls).toBe(1);
    expect(writer.encoded()).toBe(0);
  });
});

describe('oEmbed', () => {
  it('reads the title and only a thumbnail on the providers image hosts', () => {
    expect(
      readOembed({ title: ' A talk ', thumbnail_url: 'https://i.ytimg.com/vi/x/hqdefault.jpg' }),
    ).toEqual({
      title: 'A talk',
      thumbnail: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
    });
    expect(readOembed({ title: 'A', thumbnail_url: 'https://tracker.example.org/x.jpg' })).toEqual({
      title: 'A',
      thumbnail: null,
    });
    expect(readOembed({ thumbnail_url: 'https://i.ytimg.com/x.jpg' })).toBeNull();
    expect(readOembed('nope')).toBeNull();
  });

  it('asks once per URL, caches for 30 days, and retries failures on the next build', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-oembed-'));
    const cacheFile = join(dir, 'oembed.json');
    const asked: string[] = [];
    let now = 1_000;
    let fail = false;
    const fake = ((url: string) => {
      asked.push(url);
      return Promise.resolve(
        fail
          ? new Response('', { status: 503 })
          : Response.json({ title: 'A talk', thumbnail_url: 'https://i.ytimg.com/a.jpg' }),
      );
    }) as typeof fetch;
    const url = 'https://youtu.be/dQw4w9WgXcQ';
    const first = createOembed({ cacheFile, fetch: fake, now: () => now });
    await Promise.all([first('youtube', url), first('youtube', url)]);
    expect(asked).toEqual([
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
    ]);
    expect(await createOembed({ cacheFile, fetch: fake, now: () => now })('youtube', url)).toEqual({
      title: 'A talk',
      thumbnail: 'https://i.ytimg.com/a.jpg',
    });
    expect(asked).toHaveLength(1);

    now += 31 * 24 * 60 * 60 * 1000;
    fail = true;
    expect(await createOembed({ cacheFile, fetch: fake, now: () => now })('vimeo', url)).toBeNull();
    expect(asked).toHaveLength(2);
    expect(failedSince(readOembedCache(cacheFile), now)).toEqual([url]);
    expect(failedSince(readOembedCache(cacheFile), now + 1)).toEqual([]);
    fail = false;
    expect(
      await createOembed({ cacheFile, fetch: fake, now: () => now + 5 })('youtube', url),
    ).not.toBeNull();
    expect(asked).toHaveLength(3);
  });
});

describe('writeEmails', () => {
  const candidate = (over: Partial<EmailCandidate> = {}): EmailCandidate => ({
    kind: 'issue',
    live: true,
    recipes: [],
    visibility: 'public',
    postId: 'pm3fqk7c2xw5ze4tb6nd3ryla2',
    url: postUrl,
    publishedAt: '2026-11-02T03:30:00Z',
    subject: 'Why I left',
    preheader: 'And what I built instead',
    title: 'Why I left',
    subtitle: null,
    authors: ['Ana Example'],
    date: 'November 2, 2026',
    cover: null,
    markdown: 'Hello.\n',
    images: {},
    embeds: {},
    ...over,
  });
  const email = (over: Partial<PrivateEmail> = {}): PrivateEmail => ({
    context: {
      language: 'en',
      siteTitle: 'My site',
      siteUrl: 'https://example.com',
      postalAddress: '1 Example Street',
      colors,
      bodySerif: true,
      math: false,
    },
    publicItems: [],
    privateItems: [],
    skipped: [],
    untested: null,
    remake: { sources: [], thumbnails: [] },
    ...over,
  });

  it('writes the public outbox and each issue email; returns tests with their hashed keys', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-emails-'));
    const problems = new Problems();
    const result = await writeEmails({
      root: dir,
      dist: join(dir, 'dist'),
      cacheDir: join(dir, 'cache'),
      builtAt: '2026-11-05T00:00:00Z',
      email: email({
        publicItems: [candidate()],
        privateItems: [candidate({ kind: 'test', postId: 'draft1', subject: '[Test] Draft' })],
      }),
      problems,
    });
    const outbox = JSON.parse(readFileSync(join(dir, 'dist/_shell/outbox.json'), 'utf8')) as {
      items: Record<string, string>[];
    };
    expect(outbox.items).toEqual([
      {
        key: 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2',
        kind: 'issue',
        postId: 'pm3fqk7c2xw5ze4tb6nd3ryla2',
        url: postUrl,
        publishedAt: '2026-11-02T03:30:00Z',
        subject: 'Why I left',
        preheader: 'And what I built instead',
        html: '/_shell/email/pm3fqk7c2xw5ze4tb6nd3ryla2.html',
        text: '/_shell/email/pm3fqk7c2xw5ze4tb6nd3ryla2.txt',
        contentHash: result.publicItems[0]?.contentHash,
      },
    ]);
    expect(
      readFileSync(join(dir, 'dist/_shell/email/pm3fqk7c2xw5ze4tb6nd3ryla2.html'), 'utf8'),
    ).toContain('%%UNSUBSCRIBE_URL%%');
    expect(existsSync(join(dir, 'dist/_shell/email/draft1.html'))).toBe(false);
    const test = result.privateItems[0];
    expect(test?.key).toBe(`test:draft1:${test?.contentHash ?? ''}`);
    expect(test?.html).toContain('<title>[Test] Draft</title>');
    expect(problems.warnings).toEqual([]);
  });

  it('warns about an email over 90 KB and about private items left out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-emails-'));
    const problems = new Problems();
    await writeEmails({
      root: dir,
      dist: join(dir, 'dist'),
      cacheDir: join(dir, 'cache'),
      builtAt: '2026-11-05T00:00:00Z',
      email: email({
        publicItems: [
          candidate({ markdown: `${'A long paragraph of words. '.repeat(40)}\n\n`.repeat(100) }),
        ],
        skipped: ['the test of "Old" (old)'],
        untested: {
          posts: ['"Draft" (draft)'],
          fill: 'Test address in Site settings → Newsletter',
        },
      }),
      problems,
    });
    expect(problems.warnings).toHaveLength(3);
    expect(problems.warnings[0]).toMatch(
      /The email of "Why I left" is \d+ KB of HTML, over the 90 KB/,
    );
    expect(problems.warnings[1]).toBe(
      '"Draft" (draft) asks for a test, but no test is sent until the Test address in Site settings → Newsletter is filled in.',
    );
    expect(problems.warnings[2]).toContain('so the test of "Old" (old) was left out');
  });

  it('remakes the images of earlier issues and uses email copies for cover and body', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-emails-'));
    const bytes = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: '#445566' },
    })
      .jpeg()
      .toBuffer();
    const old = await sharp({
      create: { width: 800, height: 800, channels: 3, background: '#665544' },
    })
      .jpeg()
      .toBuffer();
    writeFileSync(join(dir, 'a.jpg'), bytes);
    writeFileSync(join(dir, 'old.jpg'), old);
    const result = await writeEmails({
      root: dir,
      dist: join(dir, 'dist'),
      cacheDir: join(dir, 'cache'),
      builtAt: '2026-11-05T00:00:00Z',
      email: email({
        publicItems: [
          candidate({
            cover: { source: 'a.jpg', alt: 'Cover' },
            markdown: '![Body](./a.jpg)\n',
            images: { './a.jpg': 'a.jpg' },
          }),
        ],
        remake: { sources: ['old.jpg'], thumbnails: [] },
      }),
      problems: new Problems(),
    });
    const name = `${emailImageHash(bytes)}.jpg`;
    expect(
      result.publicItems[0]?.html.match(
        new RegExp(`https://example.com/_astro/email/${name}`, 'g'),
      ),
    ).toHaveLength(2);
    expect(existsSync(join(dir, 'dist/_astro/email', `${emailImageHash(old)}.jpg`))).toBe(true);
  });
});
