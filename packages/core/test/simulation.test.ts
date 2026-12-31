// CP-0007, phase 4: the simulation block, its file, and the sealed frame's headers.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { afterEach, describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { readFrameFile, writeFrames } from '../src/content/frames.js';
import { allowFrames, FRAME_HEADERS, HEADERS, headersText } from '../src/csp/config.js';
import { emailBody } from '../src/email/html.js';
import { feedHtml } from '../src/markdown/feed.js';
import { webPipeline } from '../src/markdown/pipeline.js';
import { readSimulation, resolveFrameSrc, withFrames } from '../src/markdown/simulation.js';

const SETTINGS =
  'file: ./demo.html\nstill: ./start.png\ndescription: A dial begins at zero.\nheight: 360\n';
const FENCE = '```block simulation\n' + SETTINGS + '```';
const postUrl = 'https://example.com/dial/';
const colors = { text: '#111', muted: '#555', accent: '#a00', border: '#ccc', background: '#fff' };
const render = async (markdown: string, enabled = true) =>
  (await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled } }))(markdown);

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function site(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'shell-frames-'));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}
const POST = 'src/content/posts/dial';
const HTML = '<!doctype html><title>Dial</title><p>0</p>';

describe('reading the settings', () => {
  it('takes a file, a still, a description and a height', () => {
    expect(readSimulation(SETTINGS)).toEqual({
      kind: 'simulation',
      file: './demo.html',
      still: './start.png',
      description: 'A dial begins at zero.',
      height: 360,
    });
  });

  it('refuses a missing or wrong value', () => {
    for (const bad of [
      SETTINGS.replace('description: A dial begins at zero.\n', ''),
      SETTINGS.replace('still: ./start.png\n', ''),
      SETTINGS.replace('file: ./demo.html\n', ''),
      SETTINGS.replace('360', '99'),
      SETTINGS.replace('360', '2001'),
      SETTINGS.replace('360', '3.5'),
      SETTINGS.replace('360', '1e3'),
      SETTINGS.replace('360', 'Infinity'),
      SETTINGS.replace('360', 'tall'),
      SETTINGS.replace('./demo.html', '[a, b]'),
      SETTINGS + 'height: 400\n',
      '',
      'just text',
    ])
      expect(readSimulation(bad), bad).toBeNull();
  });
});

describe('which file it names', () => {
  it('takes a file beside the post, in a folder inside it, or under /media/', () => {
    expect(resolveFrameSrc('./demo.html', 'dial')).toEqual({ file: `${POST}/demo.html` });
    expect(resolveFrameSrc('demo.HTM', 'dial')).toEqual({ file: `${POST}/demo.HTM` });
    expect(resolveFrameSrc('./sims/a%20b.html', 'dial')).toEqual({ file: `${POST}/sims/a b.html` });
    expect(resolveFrameSrc('/media/demo.html', null)).toEqual({ file: 'public/media/demo.html' });
  });

  it('refuses every other address', () => {
    for (const bad of [
      '../other/demo.html',
      './a/../../other/demo.html',
      './%2e%2e/other/demo.html',
      '..\\other\\demo.html',
      '/etc/passwd.html',
      '/media/../../secret.html',
      '/media/%2e%2e/%2e%2e/secret.html',
      'https://example.com/demo.html',
      '//example.com/demo.html',
      'file:///etc/a.html',
      'data:text/html,x.html',
      './demo.js',
      './demo.html\u0000.html',
      './demo.svg',
    ])
      expect(resolveFrameSrc(bad, 'dial'), bad).toHaveProperty('problem');
    expect(resolveFrameSrc('./demo.html', null)).toHaveProperty('problem');
  });
});

describe('reading the file', () => {
  it('names the frame by the SHA-256 of its bytes', () => {
    const root = site({ [`${POST}/demo.html`]: HTML, [`${POST}/copy.html`]: HTML });
    const hash = createHash('sha256').update(HTML).digest('hex');
    const read = readFrameFile(root, './demo.html', 'dial');
    expect(read).toEqual({ hash, file: `${POST}/demo.html`, warnings: [] });
    expect(readFrameFile(root, './copy.html', 'dial')).toMatchObject({ hash });
    writeFileSync(join(root, POST, 'demo.html'), HTML + '<!-- 2 -->');
    expect(readFrameFile(root, './demo.html', 'dial')).not.toMatchObject({ hash });
  });

  it('refuses a missing file, a folder, a file that is not text or HTML, and an escaping link', () => {
    const root = site({
      [`${POST}/index.md`]: '',
      [`${POST}/folder.html/x`]: '',
      [`${POST}/binary.html`]: Buffer.from([0x3c, 0xff, 0xfe, 0x00]),
      [`${POST}/text.html`]: 'just words',
      [`${POST}/empty.html`]: '',
      'secret.html': HTML,
      'src/content/posts/other/private.html': HTML,
    });
    symlinkSync(join(root, 'secret.html'), join(root, POST, 'link.html'));
    symlinkSync(join(root, 'src/content/posts/other'), join(root, POST, 'linked'));
    for (const name of ['none', 'folder', 'binary', 'text', 'empty', 'link', 'linked/private'])
      expect(readFrameFile(root, `./${name}.html`, 'dial'), name).toHaveProperty('problem');
  });

  it('warns above 5 MB and refuses above 10 MB', () => {
    const MB = 1024 * 1024;
    const of = (bytes: number) => HTML + ' '.repeat(bytes - HTML.length);
    const root = site({
      [`${POST}/five.html`]: of(5 * MB),
      [`${POST}/more.html`]: of(5 * MB + 1),
      [`${POST}/ten.html`]: of(10 * MB),
      [`${POST}/over.html`]: of(10 * MB + 1),
    });
    expect(readFrameFile(root, './five.html', 'dial')).toMatchObject({ warnings: [] });
    for (const name of ['more', 'ten']) {
      const read = readFrameFile(root, `./${name}.html`, 'dial');
      expect('warnings' in read && read.warnings).toHaveLength(1);
    }
    expect(readFrameFile(root, './over.html', 'dial')).toHaveProperty('problem');
  });

  it('warns when the file loads something from outside itself', () => {
    const cases: [string, boolean][] = [
      ['<script src="https://cdn.example.com/p5.js"></script>', true],
      ['<link rel=stylesheet href=style.css>', true],
      ["<img alt='' src='./a.png'>", true],
      ['<img src="data:image/png;base64,AA"><script>const src = "x"</script>', false],
      ['<a href="https://example.com/">Source</a><svg><use href="#dot"/></svg>', false],
    ];
    const root = site({});
    mkdirSync(join(root, POST), { recursive: true });
    for (const [body, warned] of cases) {
      writeFileSync(join(root, POST, 'demo.html'), HTML + body);
      const read = readFrameFile(root, './demo.html', 'dial');
      expect('warnings' in read && read.warnings.length > 0, body).toBe(warned);
    }
  });
});

describe('writing the frames', () => {
  it('writes one file for each different body, and none when nothing is live', () => {
    const root = site({ [`${POST}/a.html`]: HTML, [`${POST}/b.html`]: HTML });
    const dist = join(root, 'dist');
    const hash = createHash('sha256').update(HTML).digest('hex');
    expect(writeFrames(root, dist, [])).toEqual([]);
    expect(
      writeFrames(root, dist, [
        { hash, file: `${POST}/a.html` },
        { hash, file: `${POST}/b.html` },
      ]),
    ).toEqual([`/_shell/frames/${hash}.html`]);
  });

  it('stops when a file changed while the site was building', () => {
    const root = site({ [`${POST}/a.html`]: HTML });
    expect(() =>
      writeFrames(root, join(root, 'dist'), [{ hash: '0'.repeat(64), file: `${POST}/a.html` }]),
    ).toThrow(/changed/);
  });
});

describe('on the web', () => {
  const hash = 'a'.repeat(64);

  it('draws the still as a link that names no file until the build places it', async () => {
    const { html, warnings } = await render(FENCE + '\n\nAfter the dial.');
    expect(warnings).toEqual([]);
    expect(html).toContain('<figure class="shell-block shell-block-simulation">');
    expect(html).toContain('<shell-img src="./start.png" alt="A dial begins at zero."');
    expect(html).toContain('Start the simulation');
    expect(html).toContain('<p>After the dial.</p>');
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('demo.html');

    const placed = withFrames(html, [{ frame: { hash } }]);
    expect(placed).toContain(`href="/_shell/frames/${hash}.html" data-height="360"`);
    expect(placed).not.toContain('data-shell-frame');
    const none = withFrames(html, [{ frame: null }]);
    expect(none).not.toContain('<a ');
    expect(none).not.toContain('Start the simulation');
    expect(none).toContain('<shell-img src="./start.png" alt="A dial begins at zero."');
  });

  it('places two uses in one post apart', async () => {
    const { html } = await render(FENCE + '\n\n' + FENCE.replace('360', '500'));
    const placed = withFrames(html, [{ frame: null }, { frame: { hash } }]);
    expect(placed.match(/<a /g)).toHaveLength(1);
    expect(placed).toContain(`${hash}.html" data-height="500"`);
  });

  it('records each use with its line, only with Post blocks on', async () => {
    const facts = async (markdown: string, enabled: boolean) => {
      const processor = await createMarkdownProcessor(
        webPipeline({ math: false, frameOrigins: [], blocks: { enabled } }),
      );
      return (await processor.render(markdown)).metadata.frontmatter.shellSimulations as unknown;
    };
    expect(await facts('Hi.\n\n' + FENCE, true)).toEqual([{ file: './demo.html', line: 3 }]);
    expect(await facts(FENCE, false)).toBeUndefined();
  });

  it('shows the still alone with Post blocks off', async () => {
    const { html } = await render(FENCE, false);
    expect(html).toContain('<shell-img src="./start.png" alt="A dial begins at zero."');
    expect(html).not.toMatch(/<a |frames|demo\.html|Start the/);
  });

  it('says so when the settings do not read, and keeps the next paragraph', async () => {
    const { html, warnings } = await render('```block simulation\nfile: x\n```\n\nNext.');
    expect(html).toContain('<p>This simulation is unavailable.</p>');
    expect(html).toContain('<p>Next.</p>');
    expect(warnings).toHaveLength(1);
  });

  it('keeps a hostile description inside the attribute, and still finds the link', async () => {
    for (const hostile of [
      '"><script>alert(1)</script>',
      '" onerror="alert(1)',
      '<span>Start the simulation</span></a><a href="https://example.com/">',
    ]) {
      const { html } = await render(FENCE.replace('A dial begins at zero.', `'${hostile}'`));
      const placed = withFrames(html, [{ frame: { hash } }]);
      const bare = placed.replace(/="[^"]*"/g, '=""');
      expect(bare).not.toMatch(/script|onerror|https:/);
      expect(bare.match(/<a /g)).toHaveLength(1);
      expect(placed).toContain(`${hash}.html`);
    }
  });
});

describe('in email and feeds', () => {
  const email = (live: boolean) =>
    emailBody(FENCE, { postUrl, live, math: false, colors, images: {}, embeds: {} });
  it('shows the still, and a link only for a live post', async () => {
    const live = await email(true);
    expect(live.html).toContain('A dial begins at zero.');
    expect(live.html).toContain('Open the interactive version on the web');
    expect(live.text).toContain(postUrl);
    const draft = await email(false);
    expect(draft.html).not.toContain('interactive version');
    for (const part of [live.html, live.text, draft.html, draft.text])
      expect(part).not.toMatch(/iframe|_shell\/frames|demo\.html/);
  });
  it('links to the post from the feed', async () => {
    const html = await feedHtml(FENCE, { postUrl, images: {}, math: false });
    expect(html).toContain('alt="A dial begins at zero."');
    expect(html).toContain(`<a href="${postUrl}">Open the interactive version on the web</a>`);
    expect(html).not.toMatch(/iframe|_shell\/frames|demo\.html/);
  });
});

describe('the headers', () => {
  it('keep the site exactly as it was without a frame', () => {
    expect(headersText(false)).toBe(HEADERS);
    expect(HEADERS).not.toContain('frames');
  });

  it('add the rule of CP-0007, word for word, after the machine files', () => {
    expect(FRAME_HEADERS).toBe(`/_shell/frames/*
  ! Content-Security-Policy
  Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; webrtc 'block'
  X-DNS-Prefetch-Control: off
`);
    const blocks = headersText(true).split('\n\n');
    const paths = blocks.map((b) => b.split('\n')[0]);
    expect(paths.indexOf('/_shell/frames/*')).toBe(paths.indexOf('/_shell/*') + 1);
    expect(blocks.filter((b) => !b.startsWith('/_shell/frames/*')).join('\n\n')).toBe(HEADERS);
  });

  it('leave no stray none beside self in a page that holds a frame', () => {
    const page = (src: string) =>
      `<meta http-equiv="content-security-policy" content="default-src 'self'; frame-src ${src}; object-src 'none'"><p>frame-src 'none' 'self'</p>`;
    expect(allowFrames(page("'none' 'self'"))).toBe(page("'self'"));
    const own = page("https://www.youtube.com 'self'");
    expect(allowFrames(own)).toBe(own);
    expect(() => allowFrames(page("'none'"))).toThrow();
  });
});
