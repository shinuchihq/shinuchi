// CP-0007, phase 3: the contents block lists a post's headings and links to their ids.
import { describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { emailBody } from '../src/email/html.js';
import { readContents } from '../src/markdown/contents.js';
import { feedHtml } from '../src/markdown/feed.js';

const render = async (markdown: string, enabled = true) =>
  (await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled } }))(markdown);
const contents = (settings = '') => '```block contents\n' + settings + '```';

const POST = [
  'Opening words.[^1]',
  '## Setup',
  'Text.',
  '### The `init` step',
  '#### Fine print',
  '## Setup',
  '## Café au lait',
  '```md\n## Not a heading\n```',
  '[^1]: A note.',
].join('\n\n');

const ids = (html: string) => [...html.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
const hrefs = (html: string) =>
  [...html.matchAll(/<nav[^>]*>[\s\S]*?<\/nav>/g)].flatMap((nav) =>
    // Browsers decode a fragment before looking for its id (HTML, "the indicated part").
    [...nav[0].matchAll(/href="#([^"]*)"/g)].map((m) => decodeURIComponent(m[1] ?? '')),
  );
const labels = (html: string) =>
  [...html.matchAll(/<nav[^>]*>[\s\S]*?<\/nav>/g)].flatMap((nav) =>
    [...nav[0].matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((m) => m[1]),
  );

describe('reading the settings', () => {
  it('takes nothing, or a depth of 2, 3 or 4', () => {
    expect(readContents('')).toEqual({ kind: 'contents', depth: 3 });
    expect(readContents('depth: 2\n')).toEqual({ kind: 'contents', depth: 2 });
    expect(readContents('depth: 4\n')).toEqual({ kind: 'contents', depth: 4 });
    for (const bad of ['depth: 1\n', 'depth: 5\n', 'depth: three\n', 'depth: [3]\n', 'deep: 3\n'])
      expect(readContents(bad), bad).toBeNull();
    expect(readContents('- 3\n')).toBeNull();
  });
});

describe('on the web', () => {
  it('links to each heading in order, nested, and every link finds exactly one id', async () => {
    const { html, warnings } = await render(contents() + '\n\n' + POST);
    expect(warnings).toEqual([]);
    expect(labels(html)).toEqual(['Setup', 'The init step', 'Setup', 'Café au lait']);
    const all = ids(html);
    for (const href of hrefs(html)) expect(all.filter((id) => id === href)).toHaveLength(1);
    expect(hrefs(html)).toEqual(['setup', 'the-init-step', 'setup-1', 'café-au-lait']);
    expect(html).toMatch(
      /<nav class="shell-block shell-block-contents" aria-label="Contents"><p class="shell-contents-title">Contents<\/p>\s*<ul>\s*<li><a href="#setup">Setup<\/a>\s*<ul>\s*<li><a href="#the-init-step">/,
    );
    expect(html).not.toContain('Not a heading</a>');
  });

  it('gives headings the ids Astro would, so existing links keep working', async () => {
    const without = ids((await render(POST)).html);
    const withList = ids((await render(contents() + '\n\n' + POST)).html);
    expect(withList).toEqual(without);
  });

  it('lists down to the depth asked for, and nests a skipped level one step', async () => {
    const two = await render(contents('depth: 2\n') + '\n\n' + POST);
    expect(labels(two.html)).toEqual(['Setup', 'Setup', 'Café au lait']);
    const four = await render(contents('depth: 4\n') + '\n\n## A\n\n#### Deep\n\n### B');
    expect(labels(four.html)).toEqual(['A', 'Deep', 'B']);
    expect(four.html).toMatch(
      /<li><a href="#a">A<\/a>\s*<ul>\s*<li><a href="#deep">Deep<\/a><\/li>\s*<li><a href="#b">B<\/a><\/li>\s*<\/ul>/,
    );
  });

  it('leaves link markup, footnote marks and closed answers out of the list', async () => {
    const { html } = await render(
      contents() +
        '\n\n## See [the docs](/docs/)[^n]\n\n```block details\nitems:\n  - title: Q\n    body: |\n      ## Hidden answer\n```\n\n[^n]: Note.',
    );
    expect(labels(html)).toEqual(['See the docs']);
  });

  it('repeats without repeating an id, and works the same with Post blocks off', async () => {
    const twice = (await render(contents() + '\n\n## One\n\n' + contents('depth: 2\n'))).html;
    expect(twice.match(/<nav /g)).toHaveLength(2);
    const all = ids(twice);
    expect(new Set(all).size).toBe(all.length);
    const off = await render(contents() + '\n\n## One', false);
    expect(labels(off.html)).toEqual(['One']);
  });

  it('warns and shows nothing when there is nothing to list', async () => {
    const { html, warnings } = await render(contents() + '\n\nJust prose.\n\n#### Too deep');
    expect(html).not.toContain('<nav');
    expect(warnings).toEqual([expect.stringContaining('no headings to link to')]);
  });

  it('shows a notice and keeps the next paragraph when the settings do not read', async () => {
    const { html, warnings } = await render(contents('depth: 9\n') + '\n\nNext paragraph.');
    expect(html).toContain('<p>This contents list is unavailable.</p>');
    expect(html).toContain('<p>Next paragraph.</p>');
    expect(warnings).toEqual([expect.stringContaining('set depth to 2, 3 or 4')]);
  });

  it('follows a renamed heading', async () => {
    const before = await render(contents() + '\n\n## Old name');
    const after = await render(contents() + '\n\n## New name');
    expect(hrefs(before.html)).toEqual(['old-name']);
    expect(hrefs(after.html)).toEqual(['new-name']);
  });
});

describe('in email and feeds', () => {
  it('links to the sections of the post on the web', async () => {
    const markdown = contents() + '\n\n## Setup\n\n## Setup';
    const postUrl = 'https://example.com/post/';
    const { html, text } = await emailBody(markdown, {
      math: false,
      postUrl,
      colors: {
        text: '#111',
        muted: '#555',
        accent: '#a00',
        border: '#ccc',
        background: '#fff',
      },
      images: {},
      embeds: {},
    });
    expect(html).toContain('<strong>Contents</strong>');
    expect(html).toContain('href="https://example.com/post/#setup-1"');
    expect(text).toContain('Setup (https://example.com/post/#setup-1)');
    const feed = await feedHtml(markdown, { math: false, postUrl, images: {} });
    expect(feed).toContain('<p><strong>Contents</strong></p>');
    expect(feed).toContain('<a href="https://example.com/post/#setup">Setup</a>');
    expect(feed).toContain('id="setup-1"');
    expect(feed).not.toContain('data-shell-absolute');
  });
});
