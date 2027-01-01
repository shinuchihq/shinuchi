// shinuchi check's static checks and the URL guard (Tooling and release tab, Tests): each must fail
// on the problem it exists to catch.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readBuild, type Build, type CheckFacts } from '../src/check/files.js';
import { runChecks } from '../src/check/run.js';
import {
  checkContrast,
  checkDrafts,
  checkFeed,
  checkHeaders,
  checkLimits,
  checkLinks,
} from '../src/check/static.js';
import { checkEmails } from '../src/check/email.js';
import { checkUrls } from '../src/check/url-guard.js';
import { xmlProblems } from '../src/check/xml.js';

const HEADERS = '/*\n  X-Content-Type-Options: nosniff\n';
const CSP = '<meta http-equiv="content-security-policy" content="default-src \'self\'">';
const page = (body: string) =>
  `<!doctype html><html><head>${CSP}</head><body>${body}</body></html>`;
const FEED = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>S</title><link>https://example.com/</link><description>D</description>
    <lastBuildDate>Mon, 02 Nov 2026 03:30:00 GMT</lastBuildDate>
    <atom:link href="https://example.com/feed.xml" rel="self" type="application/rss+xml"/>
    <item><title>A</title><link>https://example.com/a/</link><guid isPermaLink="false">a1</guid><pubDate>Mon, 02 Nov 2026 03:30:00 GMT</pubDate></item>
  </channel>
</rss>
`;

function site(files: Record<string, string>, facts: Partial<CheckFacts> = {}): Build {
  const root = mkdtempSync(join(tmpdir(), 'shinuchi-check-'));
  const all: Record<string, string> = {
    'index.html': page('<a href="/a/">A</a>'),
    'a/index.html': page('<h2 id="top">A</h2>'),
    _headers: HEADERS,
    'feed.xml': FEED,
    ...files,
  };
  for (const [path, body] of Object.entries(all)) {
    const file = join(root, 'dist', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
  mkdirSync(join(root, '.shell'));
  writeFileSync(
    join(root, '.shell/check.json'),
    JSON.stringify({
      version: 1,
      siteUrl: 'https://example.com',
      headers: HEADERS,
      origins: [],
      contrast: [],
      fontFiles: 0,
      drafts: [],
      redirects: { static: 0, dynamic: 0 },
      ...facts,
    }),
  );
  const build = readBuild(root);
  if (typeof build === 'string') throw new Error(build);
  return build;
}

describe('links', () => {
  it('passes links to pages, fragments, static redirects, the Worker and other sites', () => {
    const build = site({
      'index.html': page(
        '<a href="/a/#top">A</a> <a href="/old/">old</a> <a href="/api/subscribe">x</a> <a href="https://other.example.org/">o</a> <img src="a/pic.webp" srcset="/a/pic.webp 480w">',
      ),
      'a/pic.webp': 'x',
      _redirects: '/old/ /a/ 301\n',
    });
    expect(checkLinks(build)).toEqual([]);
  });

  it('fails a missing page, a missing fragment and a missing og:image', () => {
    const build = site({
      'index.html': page(
        '<a href="/gone/">x</a> <a href="/a/#nowhere">y</a> <meta property="og:image" content="https://example.com/og/x.png">',
      ),
    });
    expect(checkLinks(build)).toEqual([
      "/ links to /gone/, which isn't in the build",
      '/ links to /a/#nowhere, but that page has no id "nowhere"',
      "/ links to /og/x.png, which isn't in the build",
    ]);
  });

  it('leaves HTML shown as code, scripts and comments alone, and still finds the links around them', () => {
    const shown = `<code>&#x3C;img src="{{photo}}" srcset="/no/x.webp 1x" id="shown"></code>`;
    const script = `<script>if (a<b) c = ' href="/no/"'; d = "it's"</script>`;
    const comment = `<!-- it's <a href="/no/">old</a> -->`;
    const around = `<a title="a > b" href="/gone/">x</a>`;
    const build = site({
      'index.html': page(`${shown}${script}${comment}${around}<img srcset="/lost.webp 1x">`),
      'a/index.html': page(`${shown}<a href="#shown">x</a>`),
    });
    expect(checkLinks(build)).toEqual([
      '/a/ links to /a/#shown, but that page has no id "shown"',
      "/ links to /gone/, which isn't in the build",
      "/ links to /lost.webp, which isn't in the build",
    ]);
  });

  it('reports a link with a broken percent escape instead of crashing', () => {
    const build = site({
      'index.html': page('<a href="/notes/100%zz/">x</a> <a href="/a/#growth-50%">y</a>'),
    });
    expect(checkLinks(build)).toEqual([
      "/ links to /notes/100%zz/, which isn't in the build",
      '/ links to /a/#growth-50%, but that page has no id "growth-50%"',
    ]);
  });
});

describe('machine files', () => {
  it('leaves an issue’s email HTML under /_shell/ to the email check', () => {
    const email = '<html><body><a href="%%UNSUBSCRIBE_URL%%">Unsubscribe</a></body></html>';
    const build = site({ '_shell/email/abc.html': email });
    expect(checkLinks(build)).toEqual([]);
    expect(checkHeaders(build)).toEqual([]);
  });
});

describe('feed', () => {
  it('passes a correct feed', () => {
    expect(checkFeed(site({}))).toEqual([]);
  });

  it('leaves HTML shown as code alone', () => {
    const shown =
      '<content:encoded><![CDATA[<code>&#x3C;img src="photo.jpg"></code>]]></content:encoded>';
    expect(
      checkFeed(site({ 'feed.xml': FEED.replace('</item>', () => `${shown}</item>`) })),
    ).toEqual([]);
  });

  it.each([
    [
      'a bare ampersand',
      FEED.replace('<title>A</title>', '<title>A & B</title>'),
      "isn't valid XML: a bare &",
    ],
    ['no self link', FEED.replace(/<atom:link[^>]*>/, ''), 'no atom:link rel="self"'],
    [
      'a relative link',
      FEED.replace('https://example.com/a/</link>', '/a/</link>'),
      'has no absolute <link>',
    ],
    [
      'a repeated guid',
      FEED.replace(
        '</channel>',
        '<item><title>B</title><link>https://example.com/b/</link><guid isPermaLink="false">a1</guid></item></channel>',
      ),
      'repeats the guid a1',
    ],
    [
      'a bad date',
      FEED.replace('<pubDate>Mon, 02 Nov 2026 03:30:00 GMT', '<pubDate>2026-11-02'),
      "isn't an RFC 822 date",
    ],
  ])('fails %s', (_, feed, problem) => {
    expect(checkFeed(site({ 'feed.xml': feed })).join('\n')).toContain(problem);
  });

  it('takes any link with a scheme as absolute, and still fails a relative one', () => {
    const feed = FEED.replace(
      '<title>A</title>',
      '<title>A</title><description>&lt;a href="tel:+15550100"&gt;call&lt;/a&gt;</description><content:encoded><![CDATA[<a href="sms:+15550100">t</a> <img src="data:image/gif;base64,R0lGOD"> <a href="/b/">b</a>]]></content:encoded>',
    );
    expect(checkFeed(site({ 'feed.xml': feed }))).toEqual(['item 1 has a relative link: /b/']);
  });
});

describe('headers, limits, drafts and contrast', () => {
  it('fails changed headers and a policy with an undeclared origin', () => {
    const build = site({
      _headers: `${HEADERS}  X-Extra: 1\n`,
      'index.html': `<!doctype html><html><head><meta http-equiv="content-security-policy" content="default-src 'self'; script-src 'self' https://tracker.example.com"></head></html>`,
    });
    expect(checkHeaders(build)).toEqual([
      "dist/_headers differs from the Build tab's text",
      "/'s policy allows https://tracker.example.com, which no module that is on declares",
    ]);
    expect(
      checkHeaders(
        site(
          {
            'index.html': `<html><head><meta http-equiv="content-security-policy" content="script-src 'self' https://cdn.example.com"></head></html>`,
          },
          { origins: ['https://cdn.example.com'] },
        ),
      ),
    ).toEqual([]);
  });

  it('passes a sealed frame under its hash, and fails a stray, renamed or undeclared one', () => {
    const body = '<!doctype html><p>0</p>';
    const file = `_shell/frames/${createHash('sha256').update(body).digest('hex')}.html`;
    const framed = page('').replace("default-src 'self'", "default-src 'self'; frame-src 'self'");
    const headers = HEADERS + '\n/_shell/frames/*\n  ! Content-Security-Policy\n';
    const frames = { files: ['/' + file], pages: ['/a/'] };
    const good = { [file]: body, 'a/index.html': framed, _headers: headers };
    expect(checkHeaders(site(good, { headers, frames }))).toEqual([]);

    expect(checkHeaders(site(good, { headers }))).toHaveLength(2); // the file, and the page's policy
    expect(checkHeaders(site({ ...good, [file]: body + ' ' }, { headers, frames }))).toEqual([
      `/${file} isn't named by the hash of its contents`,
    ]);
    expect(checkHeaders(site({ ...good, 'a/index.html': page('') }, { headers, frames }))).toEqual([
      '/a/ holds a simulation, but its policy blocks the frame',
    ]);
    expect(checkHeaders(site({ ...good, 'index.html': framed }, { headers, frames }))).toEqual([
      "/'s policy allows frames from the site, but it holds no simulation",
    ]);
    expect(checkHeaders(site({ ...good, _headers: HEADERS }, { frames }))).toEqual([
      'dist/_headers has no rule that seals the frames',
    ]);
    const missing = checkHeaders(
      site({ 'a/index.html': framed, _headers: headers }, { headers, frames }),
    );
    expect(missing).toEqual([`/${file} is missing from the build`]);
  });

  it('fails too many redirects', () => {
    expect(checkLimits(site({}, { redirects: { static: 1901, dynamic: 91 } }))).toEqual([
      '1901 static redirects, over the budget of 1,900',
      '91 dynamic redirects, over the budget of 90',
    ]);
  });

  it('fails a draft whose id or opening text reaches dist/', () => {
    const draft = {
      id: 'e3fy3bduakfayo0mdegwxszvid',
      text: 'Draft marker zq7vk body: this unpublished',
    };
    expect(checkDrafts(site({}, { drafts: [draft] }))).toEqual([]);
    const leaked = site(
      {
        'feed.xml': FEED.replace('<title>A</title>', `<title>${draft.text}</title>`),
        [`og/${draft.id}.png`]: 'x',
      },
      { drafts: [draft] },
    );
    expect(checkDrafts(leaked)).toEqual([
      `the file name /og/${draft.id}.png holds the id of a post that isn't live (${draft.id})`,
      `/feed.xml holds the id or opening text of a post that isn't live (${draft.id})`,
    ]);
  });

  it('finds draft text with < > and quotes, as HTML and JSON escape it', () => {
    const draft = {
      id: 'e3fy3bduakfayo0mdegwxszvid',
      text: 'Why a < b matters for "pricing" & more',
    };
    const leaked = site(
      {
        'b/index.html': page('<p>Why a &lt; b matters for &quot;pricing&quot; &amp; more</p>'),
        '_shell/x.json': JSON.stringify({ text: draft.text }),
      },
      { drafts: [draft] },
    );
    expect(checkDrafts(leaked).sort()).toEqual([
      `/_shell/x.json holds the id or opening text of a post that isn't live (${draft.id})`,
      `/b/index.html holds the id or opening text of a post that isn't live (${draft.id})`,
    ]);
  });

  it('fails contrast warnings and a font choice over budget', () => {
    expect(checkContrast(site({}, { contrast: ['colors.light.accent: …'], fontFiles: 6 }))).toEqual(
      ['colors.light.accent: …', 'the fonts need 6 files on a page, and the budget is 4'],
    );
  });
});

describe('email', () => {
  const ADDRESS = '1 Example Street\nExample City';
  const html = (extra = '') =>
    `<html><body>${extra}<a href="%%UNSUBSCRIBE_URL%%">Unsubscribe</a><br>\n1 Example Street<br>\nExample City</body></html>`;
  const text = 'Hi\n\nUnsubscribe: %%UNSUBSCRIBE_URL%%\n1 Example Street\nExample City\n';
  const outbox = JSON.stringify({
    version: 1,
    builtAt: '2026-11-05T00:00:00Z',
    items: [{ postId: 'p1', html: '/_shell/email/p1.html', text: '/_shell/email/p1.txt' }],
  });
  const withPrivate = (build: Build, items: Record<string, string>) => {
    mkdirSync(join(build.root, '.shell/items'), { recursive: true });
    for (const [name, body] of Object.entries(items))
      writeFileSync(join(build.root, '.shell/items', name), body);
    return build;
  };

  it('is skipped when the build made no emails', () => {
    expect(checkEmails(site({}))).toEqual({ problems: [], skipped: 'the build made no emails' });
  });

  it('passes emails under 90 KB with the unsubscribe link, the address and a text part', () => {
    const build = site(
      { '_shell/outbox.json': outbox, '_shell/email/p1.html': html(), '_shell/email/p1.txt': text },
      { postalAddress: ADDRESS },
    );
    expect(checkEmails(withPrivate(build, { '0.html': html(), '0.txt': text }))).toEqual({
      problems: [],
    });
  });

  it('fails an email over 90 KB, or missing its link, address or text part', () => {
    const build = site(
      {
        '_shell/outbox.json': outbox,
        '_shell/email/p1.html': html('x'.repeat(92 * 1024)),
        '_shell/email/p1.txt': text,
      },
      { postalAddress: ADDRESS },
    );
    withPrivate(build, { '0.html': '<p>no link, no address</p>', '0.txt': 'no link' });
    expect(checkEmails(build).problems).toEqual([
      '/_shell/email/p1.html is 92.1 KB of HTML, over the budget of 90 KB',
      '.shell/items/0.html has no unsubscribe link (%%UNSUBSCRIBE_URL%%)',
      ".shell/items/0.html doesn't show the postal address",
      ".shell/items/0.html's text part has no unsubscribe link (%%UNSUBSCRIBE_URL%%)",
      ".shell/items/0.html's text part doesn't show the postal address",
    ]);
  });

  it('fails when the site has no postal address and an empty text part', () => {
    const build = withPrivate(site({}), { '0.html': html(), '0.txt': '' });
    expect(checkEmails(build).problems).toEqual([
      'site.json has no postalAddress, so the emails carry none; every newsletter must (§12.7)',
      '.shell/items/0.html has no plain-text part',
    ]);
  });
});

describe('the URL guard', () => {
  const LIVE_SITE = { siteUrl: 'https://blog.example.com' };
  const live =
    (posts: unknown[], pages: string[] = []) =>
    () =>
      Promise.resolve({ posts, pages } as never);

  it('skips a new site whose address is still the placeholder, without fetching it', async () => {
    let fetched = false;
    const result = await checkUrls(site({}), () => {
      fetched = true;
      return Promise.resolve(null);
    });
    expect(result.skipped).toContain('still https://example.com');
    expect(fetched).toBe(false);
  });

  it('skips with a notice when the live manifest is unreachable', async () => {
    expect(await checkUrls(site({}, LIVE_SITE), () => Promise.resolve(null))).toMatchObject({
      problems: [],
      skipped: expect.stringContaining('first deploy') as unknown,
    });
  });

  it('passes kept and redirected URLs, and fails a dropped one', async () => {
    const build = site({ _redirects: '/moved/ /a/ 301\n/p/:slug /:slug/ 301\n' }, LIVE_SITE);
    const result = await checkUrls(
      build,
      live([
        { visibility: 'public', url: 'https://example.com/a/' },
        { visibility: 'public', url: 'https://example.com/moved/' },
        { visibility: 'public', url: 'https://example.com/p/old-name' },
        { visibility: 'public', url: 'https://example.com/gone/' },
      ]),
    );
    expect(result.problems).toEqual([
      '/gone/ is live now, but this build neither has it nor redirects it',
    ]);
  });

  it('compares unlisted posts by hash alone', async () => {
    const result = await checkUrls(
      site({}, LIVE_SITE),
      live([{ visibility: 'unlisted', urlHash: 'a'.repeat(64) }]),
    );
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain('urlHash aaaaaaaaaaaa');
  });
});

describe('xmlProblems', () => {
  it.each([
    ['<a><b></a>', 'closes the wrong element'],
    ['<a>', 'is never closed'],
    ['<a/><b/>', '2 root elements'],
    ['<a x=1/>', 'malformed attribute'],
  ])('finds %s', (xml, problem) => {
    expect(xmlProblems(xml).join()).toContain(problem);
  });

  it('accepts CDATA, comments and entities', () => {
    expect(
      xmlProblems(
        '<?xml version="1.0"?><a><!-- c --><b x="1">&amp;&#38;</b><![CDATA[<p>&</p>]]></a>',
      ),
    ).toEqual([]);
  });
});

describe('runChecks', () => {
  it('says to build first, and refuses an unknown check name', async () => {
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: (l: string) => out.push(l) };
    expect(await runChecks(mkdtempSync(join(tmpdir(), 'empty-')), {}, io)).toBe(1);
    expect(out.join()).toContain('Run astro build first');
    expect(await runChecks('.', { only: ['nope'] }, io)).toBe(2);
  });
});
