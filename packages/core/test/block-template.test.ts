// CP-0008, slice 2: the template language, the cleaning of a stranger's HTML, and one use drawn for
// the page, email and feeds. Hostile templates and hostile values are run through the page's whole
// Markdown pipeline, and what comes out is parsed again and checked against rules written here, not
// taken from the code.
import { readFileSync } from 'node:fs';
import type { ElementContent, Root } from 'hast';
import rehypeRaw from 'rehype-raw';
import { describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { emailBody } from '../src/email/html.js';
import { readBlockSource } from '../src/markdown/block-draw.js';
import type { BlockInfo } from '../src/markdown/block-file.js';
import { drawTemplate, parseTemplate } from '../src/markdown/block-template.js';
import { feedHtml } from '../src/markdown/feed.js';

const ROSEHIP = readFileSync(
  new URL(
    '../../../examples/kitchen-sink/src/blocks/rosehip/in-season.block.html',
    import.meta.url,
  ),
  'utf8',
);

const FIELDS = `
  - { name: words, label: Words, widget: string, required: false }
  - { name: other, label: Other, widget: string, required: false }
  - { name: on, label: On, widget: boolean, required: false }
  - { name: size, label: Size, widget: number, required: false }
  - { name: day, label: Day, widget: datetime, required: false }
  - { name: notes, label: Notes, widget: markdown, required: false }
  - { name: photo, label: Photo, widget: image, required: false }
  - name: rows
    label: Rows
    widget: list
    required: false
    fields:
      - { name: word, label: Word, widget: string, required: false }
      - { name: pick, label: Pick, widget: boolean, required: false }
  - name: one
    label: One
    widget: object
    required: false
    fields:
      - { name: word, label: Word, widget: string, required: false }`;
const file = (body: string, name = 'evil/box'): string => `---
format: shell-block
version: 1
name: ${name}
title: A box
description: A box.
author: Someone
license: CC0-1.0
tier: template
fields:${FIELDS}
---
${body}
`;
/** The first line of a template made by file(). */
const FIRST = file('').split('\n').indexOf('---', 1) + 2;

const read = (body: string) => {
  const result = readBlockSource(file(body));
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('\n'));
  return result.block;
};
const errors = (body: string) => {
  const result = readBlockSource(file(body));
  return result.ok ? [] : result.errors;
};
const removed = (body: string): string[] => read(body).removed.map((r) => r.message);

const pageOf = async (kinds: BlockInfo[], markdown: string) =>
  (
    await previewMarkdown({
      blocks: { enabled: true, places: [], timeZone: 'Europe/London', language: 'en-GB', kinds },
      math: false,
      frameOrigins: [],
    })
  )(markdown);
const use = (values: Record<string, unknown>, name = 'evil/box'): string =>
  `\`\`\`block ${name}\n${JSON.stringify(values, (_, v: unknown) => (typeof v === 'boolean' || typeof v === 'number' ? String(v) : v))}\n\`\`\``;
const draw = async (body: string, values: Record<string, unknown> = {}) =>
  pageOf([read(body).info], use({ words: 'hello', ...values }));
const inside = async (body: string, values: Record<string, unknown> = {}): Promise<string> => {
  const { html } = await draw(body, values);
  const match = /^<div class="shell-block" data-shell-kind="evil\/box">([\s\S]*)<\/div>$/.exec(
    html.trim(),
  );
  if (match === null) throw new Error(`not one box: ${html}`);
  return (match[1] ?? '').trim();
};

const values = (template: string, given: Record<string, unknown>): string => {
  const { info } = read('<p>x</p>');
  const { nodes, errors: found } = parseTemplate(template, info.fields);
  expect(found).toEqual([]);
  const drawn = drawTemplate(nodes, info.fields, given as never);
  if (drawn === null) throw new Error('too much');
  return drawn.html.replace(/\uE000(\d+)\uE001/g, (_, i: string) => {
    const value = drawn.placed[Number(i)]?.value;
    return `[${String(value)}]`;
  });
};

describe('the template language', () => {
  it.each([
    ['a value', '{{words}}', { words: 'a' }, '[a]'],
    [
      'spaces inside the braces',
      '{{ words }}{{# on }}y{{/ on }}',
      { words: 'a', on: true },
      '[a]y',
    ],
    ['a value that isn’t set', 'a{{words}}b', {}, 'a[null]b'],
    [
      'a list',
      '{{#rows}}<{{word}}>{{/rows}}',
      { rows: [{ word: 'a' }, { word: 'b' }] },
      '<[a]><[b]>',
    ],
    ['an empty list', '{{#rows}}x{{/rows}}{{^rows}}none{{/rows}}', { rows: [] }, 'none'],
    ['an empty text', '{{#words}}x{{/words}}{{^words}}none{{/words}}', { words: '' }, 'none'],
    ['false', '{{#on}}x{{/on}}{{^on}}off{{/on}}', { on: false }, 'off'],
    ['true', '{{#on}}x{{/on}}{{^on}}off{{/on}}', { on: true }, 'x'],
    [
      'zero, which is a number that is set',
      '{{#size}}x{{/size}}{{^size}}no{{/size}}',
      { size: '0' },
      'x',
    ],
    ['an object', '{{#one}}{{word}}{{/one}}', { one: { word: 'a' } }, '[a]'],
    [
      'an outer field from inside a list',
      '{{#rows}}{{words}}{{/rows}}',
      { words: 'o', rows: [{}, {}] },
      '[o][o]',
    ],
    [
      'an inner field over an outer one',
      '{{#one}}{{#rows}}{{word}}{{/rows}}{{/one}}',
      { one: { word: 'o' }, rows: [{ word: 'i' }, {}] },
      '[i][null]',
    ],
    [
      'a text that looks like a tag',
      '{{words}}',
      { words: '{{other}}{{/on}}' },
      '[{{other}}{{/on}}]',
    ],
  ])('reads %s', (_, template, given, expected) => {
    expect(values(template, given)).toBe(expected);
  });

  it.each([
    ['{{{words}}}', /isn’t|not supported/],
    ['{{&words}}', /not supported/],
    ['{{>partial}}', /not supported/],
    ['{{!note}}', /not supported/],
    ['{{=<% %>=}}', /not supported/],
    ['{{.}}', /names no field/],
    ['{{words.length}}', /names no field/],
    ['{{constructor}}', /names no field/],
    ['{{__proto__}}', /names no field/],
    ['{{nope}}', /names no field/],
    ['{{word}}', /names no field/],
    ['{{words_iso}}', /names no field/],
    ['{{#nope}}x{{/nope}}', /names no field/],
    ['{{rows}}', /holds other values/],
    ['{{#on}}x', /never closed/],
    ['x{{/on}}', /never opened/],
    ['{{#on}}{{#words}}{{/on}}{{/words}}', /still open/],
    ['{{words', /never closed/],
    ['\uE0000\uE001', /may not use/],
    ['<{{words}}>x</{{words}}>', /can’t be read|element/],
    ['<p>a</p><style>p{}</style><style>p{}</style>', /second <style>/],
  ])('refuses %s', (body, message) => {
    expect(
      errors(body)
        .map((e) => e.message)
        .join('\n'),
    ).toMatch(message);
  });

  it('names the line of the file a mistake is on', () => {
    expect(errors('<p>a</p>\n<p>{{nope}}</p>')).toEqual([
      { line: FIRST + 1, message: '{{nope}} names no field of the block' },
    ]);
    expect(
      read(
        '<p>a</p>\n<style>\n  p{color:red}\n  body{color:red}\n</style>\n<form>x</form>',
      ).removed.map((r) => r.line),
    ).toEqual([FIRST + 3, FIRST + 5]);
  });

  it('bounds what a use can grow to', async () => {
    const body = `{{#rows}}${'<p>{{word}}</p>'.repeat(200)}{{/rows}}`;
    const { html, warnings } = await draw(body, {
      rows: Array.from({ length: 200 }, () => ({ word: 'x' })),
    });
    expect(warnings.join()).toMatch(/would hold too much/);
    expect(html).toContain('<strong>Rows</strong>');
    expect(html.length).toBeLessThan(60_000);
  });
});

describe('the cleaning', () => {
  it('leaves the sample in CP-0008 alone', () => {
    const result = readBlockSource(ROSEHIP);
    expect(result.ok && result.block.removed).toEqual([]);
  });

  it('keeps what a block may use', async () => {
    const body = `<div class="a b" lang="fr" dir="ltr" title="T"><h2>x</h2><ul><li>a</li></ul>
<table><caption>c</caption><thead><tr><th scope="col" colspan="2">h</th></tr></thead><tbody><tr><td>1</td><td rowspan="2">2</td></tr></tbody></table>
<figure><figcaption>f</figcaption></figure><details open><summary>s</summary>d</details>
<time datetime="2027-01-02">t</time><data value="3">three</data><abbr title="long">l</abbr><mark>m</mark>
<meter min="0" max="10" value="5">5</meter><progress max="10" value="5">5</progress>
<svg viewBox="0 0 10 10" role="img" aria-label="A dot"><title>t</title><g transform="rotate(4)"><circle cx="5" cy="5" r="4" fill="var(--shell-color-accent)" stroke-width="2"/><text x="1" y="1" text-anchor="middle">w<tspan>n</tspan></text></g></svg>
<p style="--share: 40%; --tint: #ff0000">p</p><ol start="3" reversed type="a"><li value="4">x</li></ol>
<ruby>a<rt>b</rt></ruby><q>q</q><kbd>k</kbd><pre>  two
    lines</pre></div>`;
    expect(removed(body)).toEqual([]);
    const html = await inside(body);
    for (const part of [
      'class="a b"',
      'lang="fr"',
      'viewBox="0 0 10 10"',
      'stroke-width="2"',
      '<tspan>n</tspan>',
      'text-anchor="middle"',
      'colspan="2"',
      'style="--share:40%;--tint:#ff0000"',
      '  two\n    lines',
      '<details open',
      'reversed',
      'aria-label="A dot"',
    ])
      expect(html).toContain(part);
  });

  it.each([
    ['<script>alert(1)</script>', 'script'],
    ['<SCRIPT src=//e.example></SCRIPT>', 'script'],
    ['<iframe src="https://e.example"></iframe>', 'iframe'],
    ['<object data="x"></object>', 'object'],
    ['<embed src="x">', 'embed'],
    ['<link rel="stylesheet" href="//e.example">', 'link'],
    ['<meta http-equiv="refresh" content="0;url=//e.example">', 'meta'],
    ['<base href="//e.example">', 'base'],
    ['<form action="//e.example"><p>x</p></form>', 'form'],
    ['<button>x</button>', 'button'],
    ['<textarea>x</textarea>', 'textarea'],
    ['<select><option>x</option></select>', 'select'],
    ['<video src="//e.example" autoplay></video>', 'video'],
    ['<audio src="//e.example"></audio>', 'audio'],
    ['<picture><source srcset="//e.example"></picture>', 'source'],
    ['<template><p>x</p></template>', 'template'],
    ['<svg><use href="//e.example#a"/></svg>', 'use'],
    ['<svg><image href="//e.example"/></svg>', 'image'],
    ['<svg><a href="//e.example"><text>x</text></a></svg>', 'a'],
    ['<svg><animate attributeName="href" to="x"/></svg>', 'animate'],
    ['<svg><set attributeName="href" to="x"/></svg>', 'set'],
    ['<svg><filter id="a"><feImage href="//e.example"/></filter></svg>', 'filter'],
    ['<svg><foreignObject><p>x</p></foreignObject></svg>', 'foreignObject'],
    ['<math><mtext>x</mtext></math>', 'math'],
    ['<shell-figure src="x"></shell-figure>', 'shell-figure'],
    ['<h1>x</h1>', 'h1'],
  ])('removes %s, and says so', async (body, tag) => {
    const report = removed(`<p>a</p>${body}`);
    expect(report.join('\n')).toContain(`<${tag}>`);
    expect(await inside(`<p>a</p>${body}`)).not.toMatch(new RegExp(`<${tag}\\b`, 'i'));
  });

  it.each([
    ['<p onclick="x()">a</p>', 'onclick'],
    ['<p oNmOuSeOver=x>a</p>', 'onmouseover'],
    ['<svg onload="x()"></svg>', 'onload'],
    ['<p data-shell-frame="0">a</p>', 'data-shell-frame'],
    ['<p tabindex="1">a</p>', 'tabindex'],
    ['<p accesskey="s">a</p>', 'accesskey'],
    ['<p contenteditable>a</p>', 'contenteditable'],
    ['<p popover>a</p>', 'popover'],
    ['<a href="/a" target="_blank">a</a>', 'target'],
    ['<a href="/a" ping="//e.example">a</a>', 'ping'],
    ['<a href="/a" download>a</a>', 'download'],
    ['<input type="radio" autofocus>', 'autofocus'],
    ['<input type="radio" form="subscribe">', 'form'],
    ['<img src="{{photo}}" srcset="//e.example 1x" alt="">', 'srcset'],
    ['<p class="shell-subscribe x">a</p>', 'class'],
    ['<p role="dialog">a</p>', 'role'],
    ['<p role="alert">a</p>', 'role'],
    ['<p aria-live="assertive">a</p>', 'aria-live'],
    ['<p style="color:red">a</p>', 'style'],
    ['<p style="--a: url(//e.example)">a</p>', 'style'],
    ['<svg><path fill="url(//e.example)"/></svg>', 'fill'],
    ['<svg><path fill="u\\72l(//e.example)"/></svg>', 'fill'],
    ['<svg><path filter="url(#a)"/></svg>', 'filter'],
    ['<a href="javascript:alert(1)">a</a>', 'href'],
    ['<a href="&#x6A;ava&#10;script:alert(1)">a</a>', 'href'],
    ['<a href="data:text/html,x">a</a>', 'href'],
    ['<a href="//e.example">a</a>', 'href'],
    ['<label for="main">a</label>', 'for'],
    ['<a href="#main">a</a>', 'href'],
    ['<p aria-labelledby="main">a</p>', 'aria-labelledby'],
    ['<td colspan="9999">a</td>', ''],
    ['<table><tr><td colspan="9999">a</td></tr></table>', 'colspan'],
  ])('removes the attribute in %s, and says so', async (body, name) => {
    if (name === '') return;
    expect(removed(body).join('\n')).toContain(`${name} on <`.replace(/ on <$/, ' on '));
    const html = await inside(body, { photo: './p.jpg' });
    if (name !== 'class' && name !== 'href') expect(html.toLowerCase()).not.toContain(` ${name}=`);
    expect(html).not.toMatch(/e\.example|shell-subscribe|alert/);
  });

  it('takes pictures only from an image field or the file itself', async () => {
    const dot = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    for (const src of [
      'https://e.example/a.png',
      '/media/a.png',
      '{{words}}',
      '{{photo}}x',
      '//e.example/{{photo}}',
      'data:image/svg+xml,<svg/>',
      '',
    ])
      expect(removed(`<img src='${src}' alt="">`).join()).toMatch(/its picture must be/);
    const body = `<img class="round" src="{{photo}}" alt="{{words}}"><img src="${dot}" alt="dot">`;
    expect(removed(body)).toEqual([]);
    const html = await inside(body, { photo: './p.jpg', words: 'A "cat" <b>' });
    expect(html).toContain(
      '<shell-img src="./p.jpg" alt="A &#x22;cat&#x22; <b>" data-line="1" data-class="round">',
    );
    expect(html).toContain(`src="${dot}"`);
    expect(await inside(body)).not.toContain('shell-img');
  });

  it('gives two copies of a quiz their own names, labels and targets', async () => {
    const quiz = `<h3 id="t">Q</h3><div role="radiogroup" aria-labelledby="t none">
{{#rows}}<input type="radio" name="q" id="a{{word}}"><label for="a{{word}}">{{word}}</label>{{/rows}}</div>
<details name="d"><summary>s</summary><a href="#t">up</a></details>`;
    const block = read(quiz);
    const rows = [{ word: '1' }, { word: '2' }];
    const { html, warnings } = await pageOf([block.info], `${use({ rows })}\n\n${use({ rows })}`);
    const ids = [...html.matchAll(/ id="([^"]*)"/g)].map((m) => m[1] ?? '');
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    expect(ids.every((id) => /^shell-b[12]-/.test(id))).toBe(true);
    for (const m of html.matchAll(/ for="([^"]*)"/g)) expect(ids).toContain(m[1]);
    for (const m of html.matchAll(/ href="#([^"]*)"/g)) expect(ids).toContain(m[1]);
    expect(new Set([...html.matchAll(/ name="([^"]*)"/g)].map((m) => m[1]))).toEqual(
      new Set(['shell-b1-q', 'shell-b2-q', 'shell-b1-d', 'shell-b2-d']),
    );
    expect(html).toContain('aria-labelledby="shell-b1-t"');
    expect(warnings).toEqual([]);
  });

  it('drops a second element with the same id, for that use', async () => {
    const { html, warnings } = await draw('{{#rows}}<p id="x">{{word}}</p>{{/rows}}', {
      rows: [{ word: 'a' }, { word: 'b' }],
    });
    expect(html.match(/ id=/g)).toHaveLength(1);
    expect(warnings.join()).toMatch(/a second id="x"/);
  });
});

describe('the values', () => {
  const NASTY = [
    '<script>alert(1)</script>',
    '"><img src=//e.example onerror=alert(1)>',
    "' onclick='alert(1)",
    '</div></article><h1>out</h1>',
    '&lt;script&gt;',
    '{{words}}{{#rows}}',
    '\uE0000\uE001',
    'javascript:alert(1)',
    '#main',
    '40%; background: url(//e.example)',
    '<!--',
    ']]>',
    '--></style>',
  ];
  const everywhere =
    '<p title="{{words}}" class="k-{{words}}" id="{{words}}">{{words}}</p><a href="{{words}}">l</a><b style="--a: {{words}}">b</b><svg><path fill="{{words}}" d="{{words}}"/><text>{{words}}</text></svg><pre>{{words}}</pre>';

  it.each(NASTY)('shows %s as written', async (words) => {
    const html = await inside(everywhere, { words });
    expect(visibleText(html)).toContain(words);
    audit(html);
  });

  it('puts a plain value into a custom property and nothing else', async () => {
    const body = '<p style="--share: {{words}}%">x</p>';
    expect(await inside(body, { words: '42' })).toBe('<p style="--share:42%">x</p>');
    for (const words of ['1;color:red', '1/**/', 'var(--x)', '1%;--b:2', 'calc(1)', '\\31'])
      expect(await inside(body, { words })).toBe('<p>x</p>');
    expect((await draw(body, { words: 'lots' })).warnings.join()).toMatch(
      /--share must be one plain/,
    );
  });

  it('writes a date in the site’s language and zone, and for machines', async () => {
    const body = '<time datetime="{{day_iso}}">{{day}}</time>';
    expect(await inside(body, { day: '2027-07-12' })).toBe(
      '<time datetime="2027-07-12">12 July 2027</time>',
    );
    expect(await inside(body, { day: '2027-07-12T19:00' })).toBe(
      '<time datetime="2027-07-12T18:00:00Z">12 July 2027 at 19:00</time>',
    );
  });

  it('puts a markdown field where paragraphs fit, and its words where they don’t', async () => {
    const notes = 'One **two** [three](/x)\n\nFour';
    expect(await inside('<p>{{notes}}</p>', { notes })).toMatch(
      /^<div><p>One <strong>two<\/strong> <a href="\/x">three<\/a><\/p>\s*<p>Four<\/p><\/div>$/,
    );
    expect(await inside('<p>So: {{notes}}</p>', { notes })).toMatch(
      /^<p>So: One <strong>two<\/strong> <a href="\/x">three<\/a><br>\s*Four<\/p>$/,
    );
    expect(await inside('<a href="/y">{{notes}}</a>', { notes })).toBe(
      '<a href="/y">One two three Four</a>',
    );
    expect(removed('<p title="{{notes}}">x</p>').join()).toMatch(/can only go in the text/);
  });

  it('lets no HTML through a markdown field', async () => {
    const { html, warnings } = await draw('<section>{{notes}}</section>', {
      notes:
        'a <b onclick="x">b</b> </section></div><img src="https://e.example/a.png">\n\n<div class="shell-x">\n\nc\n\n</div>\n\n```block evil/box\nwords: again\n```',
    });
    expect(html).not.toMatch(/<b|e\.example|shell-x|onclick/);
    expect(html.match(/data-shell-kind/g)).toHaveLength(1);
    expect(warnings.join()).toMatch(/HTML written in a Markdown field is left out/);
  });
});

// ---- Hostile templates, checked from outside ----

const parseAgain = (html: string): Root =>
  (rehypeRaw() as unknown as (t: unknown, f: unknown) => Root)(
    { type: 'root', children: [{ type: 'raw', value: html }] },
    { value: html },
  );
const visibleText = (html: string): string => {
  const text = (n: ElementContent | Root): string =>
    n.type === 'text'
      ? n.value
      : 'children' in n
        ? (n.children as ElementContent[]).map(text).join('')
        : '';
  return text(parseAgain(html));
};

const HTML_OK =
  /^(?:p|span|div|section|h[2-4]|strong|em|b|i|s|u|small|sub|sup|mark|abbr|cite|q|dfn|code|kbd|samp|var|pre|blockquote|br|wbr|hr|bdi|bdo|ruby|rt|rp|del|ins|ul|ol|li|dl|dt|dd|table|caption|colgroup|col|thead|tbody|tfoot|tr|td|th|figure|figcaption|img|a|details|summary|time|data|meter|progress|label|input|svg|g|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|title|desc|shell-img)$/;

/** Every rule a drawn block must keep, whatever the template and its values were. */
function audit(html: string): void {
  const ids = new Set<string>();
  const wanted: string[] = [];
  const walk = (node: ElementContent | Root): void => {
    if (node.type === 'element') {
      const { tagName, properties } = node;
      expect(tagName).toMatch(HTML_OK);
      for (const [key, given] of Object.entries(properties)) {
        const value = Array.isArray(given) ? given.join(' ') : String(given);
        const at = `${tagName} ${key}=${value}`;
        // The site's own frame around a wide table (rehypeTables).
        if (tagName === 'div' && properties.role === 'region') continue;
        expect(key, at).not.toMatch(
          /^on|srcset|srcdoc|action|formaction|xlink|tabIndex|autoFocus|popover|target|ping|download/i,
        );
        if (/^data[A-Z]/.test(key))
          expect(
            (tagName === 'shell-img' && /^data(?:Line|Class)$/.test(key)) ||
              (tagName === 'div' && properties.role === 'region'),
            at,
          ).toBe(true);
        if (key === 'className' && !(tagName === 'div' && properties.role === 'region'))
          for (const c of value.split(' '))
            if (c !== 'shell-bare-link') expect(c, at).not.toMatch(/^shell-/i);
        if (key === 'href' && !value.startsWith('#'))
          expect(value, at).toMatch(
            /^(?:https?:\/\/[^\s]+|mailto:.+|tel:.+|(?!\/\/)(?![a-z][a-z0-9+.-]*:)\S+)$/i,
          );
        if (key === 'src')
          expect(tagName === 'shell-img' || value.startsWith('data:image/'), at).toBe(true);
        if (key === 'style')
          for (const d of value.split(';'))
            expect(d, at).toMatch(/^--[a-z][\w-]*:[#\w%.+-]+(?:\([\w%\s.,/+-]*\))?$/i);
        if (/^(?:fill|stroke)$/.test(key)) expect(value, at).not.toMatch(/url|\\/i);
        if (key === 'id') {
          expect(value, at).toMatch(/^shell-b\d+-/);
          expect(ids.has(value), at).toBe(false);
          ids.add(value);
        }
        if (key === 'name') expect(value, at).toMatch(/^shell-b\d+-/);
        if (key === 'htmlFor') wanted.push(value);
      }
    }
    if ('children' in node) for (const child of node.children) walk(child as ElementContent);
  };
  walk(parseAgain(html));
  for (const id of wanted) expect(ids.has(id), id).toBe(true);
}

describe('hostile templates', () => {
  it.each([
    '</div></div></article><p class="shell-subscribe">out</p>',
    '<p><div></p></div></div></div>x',
    '<table><p>a<tr><td><table><b>x</table></div>',
    '<svg><p>out</p><style>*{}</style></svg>',
    '<svg><title><p onclick=x>y</p></title><desc><img src=x onerror=x></desc></svg>',
    '<svg></p><img src=x onerror=x></svg>',
    '<math><mi><style><!--</style><img title="--&gt;&lt;img src=x onerror=x&gt;"></mi></math>',
    '<noscript><p title="</noscript><img src=x onerror=x>"></noscript>',
    '<a href="/a"><a href="/b"><p>x<a href="/c">y</p></a>',
    '<b><i><p>x</b>y</i>z</p>',
    '<li><li></ul></li><dd><dt>',
    '<img src="{{photo}}" alt="a" id="p" title="t" onload="x">',
    '<input type="radio" type="submit" name="a"><input type="{{words}}"><input>',
    '<label for="a"><input type=checkbox id=a checked="{{on}}"></label>',
    '<p id="a"><p id="a"><p id=" "><p id="{{words}}">',
    '{{#rows}}<div>{{/rows}}</div></div></div>',
    '<body onload=x class=y><html lang=x><head><title>t</title>',
    '<frameset><frame src=x></frameset>',
    "<p title='\"><script>alert(1)</script>'>x</p>",
    '<p {{#on}}onclick="x"{{/on}} {{^on}}class="{{words}}"{{/on}}>x</p>',
    '<p title="{{#rows}}{{word}}{{/rows}}" lang="{{words}}" dir="{{words}}">x</p>',
  ])('keeps %s in its box', async (body) => {
    const block = read(body);
    const given = {
      words: 'zz" onclick="x',
      on: 'true',
      rows: [{ word: '"' }, { word: '>' }],
      photo: './p.jpg',
    };
    const { html } = await pageOf([block.info], `before\n\n${use(given)}\n\nafter`);
    const parts =
      /^<p>before<\/p>\s*(<div class="shell-block" data-shell-kind="evil\/box">[\s\S]*<\/div>)\s*<p>after<\/p>$/.exec(
        html.trim(),
      );
    expect(parts, html).not.toBeNull();
    // Parsed again, the box is still one element: nothing inside closes it.
    const again = parseAgain(parts?.[1] ?? '').children;
    expect(again).toHaveLength(1);
    audit(/^<div[^>]*>([\s\S]*)<\/div>$/.exec(parts?.[1] ?? '')?.[1] ?? '');
  });

  it.each([
    ['unclosed elements', '<b class=x>'.repeat(3000) + '<p>x</p>'.repeat(3000)],
    [
      'different unclosed elements',
      Array.from({ length: 3000 }, (_, i) => `<b id=${String(i)}>`).join('') + '<p>x'.repeat(5000),
    ],
    [
      'ends that close nothing',
      Array.from({ length: 1500 }, (_, i) => `<b id=${String(i)}><table><td></b></table>`).join(
        '',
      ) + '<p>x'.repeat(3000),
    ],
    [
      'ends hidden in a comment',
      Array.from({ length: 1500 }, (_, i) => `<b id=${String(i)}><!--</b>-->`).join('') +
        '<p>x'.repeat(3000),
    ],
    [
      'ends hidden in a value',
      Array.from({ length: 1500 }, (_, i) => `<b id=${String(i)} title="</b>">`).join('') +
        '<p>x'.repeat(3000),
    ],
    [
      'ends hidden in a title',
      Array.from({ length: 1200 }, (_, i) => `<b id=${String(i)}><title></b></title>`).join('') +
        '<p>x'.repeat(3000),
    ],
    [
      'ends hidden in a stray tag',
      Array.from({ length: 1500 }, (_, i) => `<b id=${String(i)}></ </b>`).join('') +
        '<p>x'.repeat(3000),
    ],
    ['deep nesting', '<div>'.repeat(10_000)],
    ['a list item that a second parse moves out of the box', '<li><table><div><li><h2>x'],
  ])('refuses %s, and quickly', (_, body) => {
    const start = performance.now();
    expect(
      errors(body)
        .map((e) => e.message)
        .join(),
    ).toMatch(/can’t be read/);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it('refuses the same made by a list', async () => {
    const block = read('{{#rows}}<b id="{{word}}">{{/rows}}{{#rows}}<p>x</p>{{/rows}}');
    const rows = Array.from({ length: 200 }, (_, i) => ({ word: String(i) }));
    const { warnings } = await pageOf([block.info], use({ rows }));
    expect(warnings.join()).toMatch(/would hold too much/);
  });

  it('keeps every rule for thousands of random templates', async () => {
    let seed = Number(process.env.SEED ?? 20261225);
    const next = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const pick = <T>(list: readonly T[]): T => list[next(list.length)] as T;
    const pieces = [
      '<div>',
      '</div>',
      '<p>',
      '</p>',
      '<b>',
      '</b>',
      '<a href="{{words}}">',
      '<a href="#a">',
      '</a>',
      '<svg>',
      '</svg>',
      '<title>',
      '</title>',
      '<desc>',
      '</desc>',
      '<table>',
      '<tr>',
      '<td>',
      '</td>',
      '</table>',
      '<li>',
      '<ul>',
      '</ul>',
      '<style',
      '<script>',
      '</script>',
      '<textarea>',
      '</textarea>',
      '<!--',
      '-->',
      '<math>',
      '</math>',
      '<img src="{{photo}}" alt=x>',
      '<img src=//e.example/x onerror=x>',
      '<input type=radio name=a id=a>',
      '<label for=a>',
      '</label>',
      ' onclick=x ',
      ' id="{{words}}"',
      ' class="shell-x {{other}}"',
      ' style="--a:{{words}};b:c"',
      '{{words}}',
      '{{notes}}',
      '{{other}}',
      '{{#on}}',
      '{{/on}}',
      '"',
      "'",
      '>',
      '<',
      '/',
      '=',
      'x',
      ' ',
      '\n',
      '<foreignObject>',
      '<path fill="{{words}}">',
      '<h2>',
      '</h2>',
      '<h1>',
      '<form>',
      '<p ',
      '<svg ',
      '&lt;',
      '&#x6A;avascript:',
      '<details>',
      '<summary>',
      '</details>',
      '<pre>',
      '</pre>',
      '<noscript>',
      '<template>',
    ];
    const words = [
      'x',
      '"><i onclick=x>',
      'javascript:x',
      '</div>',
      '#a',
      '4%',
      'red;x:y',
      '<!--',
      ' ',
    ];
    let drawn = 0;
    for (let round = 0; round < Number(process.env.ROUNDS ?? 1500); round++) {
      let body = '';
      for (let i = 2 + next(14); i > 0; i--) body += pick(pieces);
      const result = readBlockSource(file(`${body}.`));
      if (!result.ok) continue;
      const { html } = await pageOf(
        [result.block.info],
        use({
          words: pick(words),
          other: pick(words),
          on: 'true',
          notes: pick(['a **b**', '- x\n\n1. y', '<b>x</b></div>']),
          photo: './p.jpg',
        }),
      );
      const box = /^<div class="shell-block" data-shell-kind="evil\/box">([\s\S]*)<\/div>$/.exec(
        html.trim(),
      );
      if (box === null) throw new Error(`${body}\n→ ${html}`);
      expect(parseAgain(html.trim()).children, `${body}\n→ ${html}`).toHaveLength(1);
      try {
        audit(box[1] ?? '');
      } catch (error) {
        throw new Error(`${body}\n→ ${html}\n${String(error)}`, { cause: error });
      }
      drawn++;
    }
    expect(drawn).toBeGreaterThan(400);
  }, 60_000);
});

describe('in email and feeds', () => {
  const body = `<style>p{color:red}</style><section><h3>{{words}}</h3><p>Pick  <em>one</em>:
{{#rows}}<label><input type="radio" name="q" id="{{word}}"> {{word}}</label>{{/rows}}</p>
<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td><p>2</p></td></tr></table>
<details><summary>Answer</summary>{{notes}}</details><svg><text>gone</text></svg><span aria-hidden="true">★</span>
<img src="{{photo}}" alt="A cat"><meter value="3" max="5"></meter><dl><dt>t</dt><dd>d</dd></dl></section>`;
  const markdown = () =>
    use({
      words: 'Q & A',
      rows: [{ word: 'yes' }, { word: 'no' }],
      notes: '**Yes**',
      photo: './p.jpg',
    });
  const shared = () => ({
    postUrl: 'https://example.com/a/',
    images: {},
    kinds: [read(body).info],
    live: true,
    drawKinds: true,
    math: false,
  });

  it('reads well as plain words', async () => {
    const colors = {
      text: '#000000',
      muted: '#555555',
      accent: '#0000ee',
      border: '#cccccc',
      background: '#ffffff',
    };
    const { html, text } = await emailBody(markdown(), { ...shared(), colors, embeds: {} });
    expect(text).toBe(
      [
        '### Q & A',
        'Pick one: ○ yes\n○ no',
        'a | b\n1 | 2',
        'Answer',
        'Yes',
        '[Image: A cat]3 / 5',
        't',
        'd',
        'Open the interactive version on the web (https://example.com/a/)',
      ].join('\n\n'),
    );
    expect(html).toMatch(/<h3 style="[^"]+font-size:20px[^"]*">Q &#x26; A<\/h3>/);
    expect(html).not.toMatch(/<svg|<input|<style|data-shell-kind|class=/);
  });

  it('reads well in a feed', async () => {
    const html = await feedHtml(markdown(), shared());
    expect(html).toContain('<h3 id="q--a">Q &#x26; A</h3>');
    expect(html).toContain('<img src="https://example.com/a/p.jpg" alt="A cat">');
    expect(html).not.toMatch(/<svg|<input|<style|data-shell-kind|class=/);
  });
});
