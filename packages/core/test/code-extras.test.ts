// CP-0007, phase 3: titles, marked lines and tabs on fenced code, with Post blocks on.
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { emailBody } from '../src/email/html.js';
import { MAX_TABS, readCodeExtras } from '../src/markdown/code-extras.js';
import { feedHtml } from '../src/markdown/feed.js';
import { webPipeline } from '../src/markdown/pipeline.js';

const render = async (markdown: string, enabled = true) =>
  (await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled } }))(markdown);
const fence = (meta: string, code: string, lang = 'sh') =>
  '```' + lang + ' ' + meta + '\n' + code + '\n```';
const SIX = 'one()\ntwo()\nthree()\nfour()\nfive()\nsix()';
const MARKED = fence('title="app.js" {2,4-6} ins={3} del={5}', SIX, 'js');
const TABS = fence('tab="npm"', 'npm install') + '\n\n' + fence('tab="pnpm"', 'pnpm install');

describe('reading the metadata', () => {
  it('reads titles, tabs and line ranges, and ignores words it does not know', () => {
    expect(readCodeExtras('title="app.js" {2,4-6} ins={3} del={5} showLineNumbers', 6)).toEqual({
      title: 'app.js',
      tab: '',
      mark: [2, 4, 5, 6],
      ins: [3],
      del: [5],
    });
    expect(readCodeExtras("tab='npm' mark={ 1 - 2 }", 3)).toMatchObject({
      tab: 'npm',
      mark: [1, 2],
    });
    expect(readCodeExtras('frame="none"', 3)).toBeNull();
    expect(readCodeExtras('', 3)).toBeNull();
    expect(readCodeExtras(undefined, 3)).toBeNull();
  });

  it('stops a range at the last line without counting through it', () => {
    expect(readCodeExtras('{2-99999}', 3)).toMatchObject({ mark: [2, 3] });
  });

  it.each([
    ['a range that starts past the last line', '{4}'],
    ['a reversed range', '{3-1}'],
    ['empty braces', '{}'],
    ['a zero', '{0}'],
    ['a word in a range', '{a}'],
    ['a range left open', '{2-}'],
    ['a number too long to be a line', '{1234567}'],
    ['a key given twice', 'title="a" title="b"'],
    ['a line both added and removed', 'ins={1} del={1}'],
    ['an empty title', 'title=""'],
    ['a title with no quotes', 'title=app.js'],
    ['a tab name over 40 characters', `tab="${'x'.repeat(41)}"`],
  ])('refuses %s', (_name, meta) => {
    expect(readCodeExtras(meta, 3)).toBe('invalid');
  });
});

describe('on the web', () => {
  it('names the file and marks lines after Shiki has drawn them', async () => {
    const { html, warnings } = await render(MARKED);
    expect(warnings).toEqual([]);
    expect(html).toMatch(
      /^<figure class="shell-code"><figcaption>app.js<\/figcaption><pre class="astro-code/,
    );
    const lines = [...html.matchAll(/<span class="line([^"]*)">/g)].map((m) => (m[1] ?? '').trim());
    expect(lines).toEqual([
      '',
      'shell-line-mark',
      'shell-line-ins',
      'shell-line-mark',
      'shell-line-mark shell-line-del',
      'shell-line-mark',
    ]);
    expect(html).not.toContain('data-shell-');
  });

  it('turns tabbed fences side by side into one set of radio tabs, the first chosen', async () => {
    const { html } = await render(TABS);
    expect(html).toContain('<div class="shell-code-tabs">');
    expect(html).toContain(
      '<input type="radio" name="shell-tabs-1" id="shell-tabs-1-1" class="shell-tab-radio" checked><label for="shell-tabs-1-1">npm</label>',
    );
    expect(html).toContain('<label for="shell-tabs-1-2">pnpm</label>');
    expect(html.match(/class="shell-tab-panel"/g)).toHaveLength(2);
    expect(html).toContain('<p class="shell-tab-name">pnpm</p>');
  });

  it('gives each set its own name, ends a set at prose, and splits one longer than the limit', async () => {
    const many = Array.from({ length: MAX_TABS + 1 }, (_, i) =>
      fence(`tab="t${String(i)}"`, 'x'),
    ).join('\n\n');
    const { html } = await render(TABS + '\n\nBetween.\n\n' + TABS + '\n\nAfter.\n\n' + many);
    expect(html.match(/class="shell-code-tabs"/g)).toHaveLength(3);
    expect(html).toContain('name="shell-tabs-2"');
    expect(html).toContain('name="shell-tabs-3"');
    expect(html.match(/name="shell-tabs-3"/g)).toHaveLength(MAX_TABS);
    // The last of the long run stands alone, captioned with its tab's name.
    expect(html).toContain(`<figcaption>t${String(MAX_TABS)}</figcaption>`);
  });

  it('keeps a single tabbed fence readable, named by its tab', async () => {
    const { html } = await render(fence('tab="npm" title="setup.sh"', 'npm install'));
    expect(html).toContain('<figcaption>npm — setup.sh</figcaption>');
    expect(html).not.toContain('type="radio"');
  });

  it('leaves plain fences, math and blocks alone', async () => {
    const { html } = await render('```js\nx\n```\n\n```math\nx\n```');
    expect(html).not.toMatch(/shell-code|shell-line/);
  });

  it('shows the code plainly, with a warning, when the metadata does not read', async () => {
    const { html, warnings } = await render(fence('{9}', 'only one line'));
    expect(html).not.toMatch(/shell-code|shell-line/);
    expect(html).toContain('>only</span>');
    expect(warnings).toEqual([expect.stringContaining('could not be read')]);
  });

  it('does nothing while Post blocks are off', async () => {
    const { html, warnings } = await render(
      MARKED + '\n\n' + TABS + '\n\n' + fence('{9}', 'x'),
      false,
    );
    expect(html).not.toMatch(/shell-code|shell-line|shell-tab|figcaption/);
    expect(warnings).toEqual([]);
  });

  it('tells the page whether it has code for the Copy button, only with Post blocks on', async () => {
    const facts = async (markdown: string, enabled: boolean) => {
      const processor = await createMarkdownProcessor(
        webPipeline({ math: false, frameOrigins: [], blocks: { enabled } }),
      );
      return (await processor.render(markdown)).metadata.frontmatter.shellCode as unknown;
    };
    expect(await facts('```js\nx\n```', true)).toBe(true);
    expect(await facts('Prose only.\n\n```math\nx\n```', true)).toBe(false);
    expect(await facts('```js\nx\n```', false)).toBeUndefined();
  });
});

describe('in email and feeds', () => {
  it('puts each tab and title in bold above plain code', async () => {
    const colors = {
      text: '#111',
      muted: '#555',
      accent: '#a00',
      border: '#ccc',
      background: '#fff',
    };
    const { html, text } = await emailBody(MARKED + '\n\n' + TABS, {
      math: false,
      postUrl: 'https://example.com/post/',
      colors,
      images: {},
      embeds: {},
    });
    expect(text).toContain('app.js\n\n    one()\n    two()');
    expect(text).toContain('npm\n\n    npm install\n\npnpm\n\n    pnpm install');
    expect(html).toContain('<strong>app.js</strong>');
    expect(html).not.toMatch(/shell-|type="radio"/);
    const feed = await feedHtml(TABS, {
      math: false,
      postUrl: 'https://example.com/post/',
      images: {},
    });
    expect(feed).toContain(
      '<p><strong>npm</strong></p>\n<pre><code class="language-sh">npm install\n</code></pre>',
    );
  });
});
