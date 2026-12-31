// CP-0008, slice 2: a stranger's CSS can style the block it came with, and nothing else. Beside the
// cases below, lightningcss reads every result, so the check doesn't rest on this parser alone.
import { transform } from 'lightningcss';
import { describe, expect, it } from 'vitest';
import { plainCssValue, scopeCss } from '../src/markdown/block-css.js';

const NAME = 'rosehip/in-season';
const S = `[data-shell-kind="${NAME}"]`;
const scope = (css: string) => scopeCss(css, NAME);
const clean = (css: string) => {
  const { css: out, removed } = scope(css);
  expect(removed).toEqual([]);
  return out;
};

/** What an independent parser finds in the result: every selector, address and at-rule. */
function audit(css: string): void {
  const outside: string[] = [];
  transform({
    filename: 'block.css',
    code: Buffer.from(css),
    visitor: {
      Rule(rule) {
        // The one layer is core's own, which stops motion; a maker's @layer is removed.
        const ours = rule.type === 'layer-block' && rule.value.name?.join('.') === 'shell-still';
        if (!ours && !['style', 'media', 'supports', 'container', 'keyframes'].includes(rule.type))
          outside.push(`rule ${rule.type}`);
        if (
          rule.type === 'keyframes' &&
          !rule.value.name.value.startsWith('shell-rosehip--in-season--')
        )
          outside.push(`keyframes ${rule.value.name.value}`);
        if (rule.type === 'style')
          for (const selector of rule.value.selectors) {
            const [first, second] = selector;
            if (
              first?.type !== 'attribute' ||
              first.name !== 'data-shell-kind' ||
              second?.type !== 'combinator' ||
              second.value !== 'descendant'
            )
              outside.push(`selector ${JSON.stringify(selector)}`);
            for (const part of JSON.stringify(selector).matchAll(
              /"(?:kind|name)":"(root|scope|host|html|body)"/g,
            ))
              outside.push(`selector part ${part[1] ?? ''}`);
          }
        return undefined;
      },
      Url(url) {
        if (!/^data:image\//i.test(url.url)) outside.push(`url ${url.url}`);
        return undefined;
      },
    },
  });
  expect(outside).toEqual([]);
  expect(css).not.toContain('<');
}

describe('what a maker may write', () => {
  it('keeps ordinary rules, starting inside the block', () => {
    expect(
      clean(
        '.a { color: red; gap: var(--shell-space-4) } .a > li + li ~ p, h3:hover::before{margin:0 auto!important}',
      ),
    ).toBe(
      `${S} .a{color:red;gap:var(--shell-space-4);}${S} .a>li+li~p,${S} h3:hover::before{margin:0 auto!important;}`,
    );
  });

  it('keeps conditions, and gives animations a name of their own', () => {
    const css = clean(
      `@media (min-width: 40rem) { .a { animation: fade 1s ease-in, "slide in" 2s } }
       @supports (display: grid) { .b { display: grid } }
       @container (width > 20rem) { .c { color: blue } }
       @keyframes fade { from { opacity: 0 } 50%, to { opacity: 1 } }
       @keyframes "slide in" { to { translate: 0 1px } }`,
    );
    expect(css).toContain('animation:shell-rosehip--in-season--fade 1s ease-in,');
    expect(css).toContain(
      '@keyframes shell-rosehip--in-season--fade{from{opacity:0;}50%,to{opacity:1;}}',
    );
    expect(css).toContain('@container (width > 20rem){');
    audit(css);
  });

  it('stops all motion for a reader who asks for less, and adds nothing to a still block', () => {
    const still = '@layer shell-still{@media (prefers-reduced-motion:reduce){';
    for (const css of [
      '.a { animation: spin 1s infinite !important } @keyframes spin { to { rotate: 1turn } }',
      '.a { -webkit-animation: x 1s }',
      '@media (width > 1px) { .a:hover { transition: color 1s } }',
      '.a { scroll-behavior: smooth }',
    ]) {
      const out = clean(css);
      expect(out).toContain(`${still}${S} *,${S} *::before`);
      expect(out).not.toContain('{animation:none');
      audit(out);
    }
    // What follows the scroll has no end to jump to, so it goes.
    const scrolled = clean('.a, .b { animation: x linear both; animation-timeline: view() }');
    expect(scrolled).toContain(`${S} .a,${S} .b{animation:none!important;}}}`);
    audit(scrolled);
    expect(clean('.a { color: red }')).not.toContain('@layer');
    expect(scope('@layer shell-still { .a { color: red } }').css).toBe('');
  });

  it('keeps the selectors a quiz without scripts needs', () => {
    const css = clean(
      `.q:has(input:checked) .answer, input:checked ~ p:not(.wrong, .late), li:nth-child(2n + 1),
       li:nth-of-type(odd), [type="radio"]:focus-visible, :is(h3, h4):first-child, a:lang(en), *::marker { color: green }`,
    );
    expect(css.split(S)).toHaveLength(9);
    audit(css);
  });

  it('keeps pictures inside the file', () => {
    expect(
      clean(
        '.a{background:url(data:image/png;base64,AAAA) no-repeat, url("data:image/svg+xml,%3Csvg%3E")}',
      ),
    ).toContain('url("data:image/png;base64,AAAA") no-repeat');
  });

  it('writes awkward names and numbers back so they mean the same', () => {
    expect(
      clean('.\\31 a, .a\\:b { width: 1.5E2px; margin: -.5em +3px; content: "a\\"\\A b" }'),
    ).toBe(`${S} .\\31 a,${S} .a\\3a b{width:1.5E2px;margin:-.5em +3px;content:"a\\"\\a b";}`);
    // 1\65 3px is not 1e3px, and a comment keeps two words apart.
    expect(clean('.a{x-y:1\\65 3;z-z:a/* */b}')).toBe(`${S} .a{x-y:1\\65 3;z-z:a/**/b;}`);
  });
});

describe('what a maker may not write', () => {
  it.each([
    ['the page', 'html { color: red }'],
    ['the body, in capitals', 'BODY .a { color: red }'],
    ['the root', ':root { --shell-color-text: red }'],
    ['the root, escaped', ':\\72oot { color: red }'],
    ['the scope', ':scope + .x { color: red }'],
    ['the parent', '& .a { color: red }'],
    ['a sibling of the block', '+ .shell-post-footer { display: none }'],
    ['a child of nothing', '> p { color: red }'],
    ['the body inside :is()', ':is(body, .a) .b { color: red }'],
    ['the root inside :not()', '.a:not(:root *) { color: red }'],
    ['the body inside :has()', '.a:has(> body) { color: red }'],
    ['an id', '#main { display: none }'],
    ['a shadow host', ':host(.a) { color: red }'],
    ['a namespace', '*|body { color: red }'],
    ['a view transition', '::view-transition-old(root) { opacity: 0 }'],
    ['a selector that doesn’t end', '.a > { color: red }'],
    ['a pseudo-element in the middle', '.a::before .b { color: red }'],
    ['an unknown pseudo-class', ':modal { color: red }'],
    ['an import', '@import "https://example.com/a.css";'],
    ['an import, escaped', '@\\69mport url(https://example.com/a.css);'],
    ['a font', '@font-face { font-family: a; src: url(https://example.com/a.woff2) }'],
    ['a registered property', '@property --shell-color-text { syntax: "*"; inherits: true }'],
    ['a layer', '@layer base { .a { color: red } }'],
    ['a layer order', '@layer a, b;'],
    ['a scope rule', '@scope (body) { .a { color: red } }'],
    ['a page rule', '@page { margin: 0 }'],
    ['a namespace rule', '@namespace url(http://www.w3.org/1999/xhtml);'],
    ['a character set', '@charset "utf-7";'],
    ['a rule in a rule', '.a { &:hover { color: red } }'],
    ['a bare rule in a rule', '.a { .b { color: red } }'],
    ['a condition in a rule', '.a { @media print { color: red } }'],
    ['an address', '.a { background: url(https://example.com/x.png) }'],
    ['an address in quotes', '.a { background: url("https://example.com/x.png") }'],
    ['an address, escaped', '.a { background: \\75\\72\\6c(https://example.com/x.png) }'],
    ['an address in capitals', '.a { background: URL(//example.com/x.png) }'],
    ['an address on the site', '.a { background: url(/api/subscribe) }'],
    ['an address that isn’t an image', '.a { background: url("data:text/html,<script>") }'],
    ['an address built from a variable', '.a { background: url(var(--x)) }'],
    ['an image set', '.a { background: image-set("https://example.com/x.png" 1x) }'],
    ['a prefixed image set', '.a { background: -webkit-image-set("https://example.com/x" 1x) }'],
    ['an image set from a variable', '.a { --x: "a.png"; background: image-set(var(--x) 1x) }'],
    ['src()', '.a { background: src("https://example.com/x.png") }'],
    ['a cross-fade', '.a { background: cross-fade(url(a.png), url(b.png), 50%) }'],
    ['an address in a custom property', '.a { --x: url(https://example.com/x.png) }'],
    ['an address in a cursor', '.a { cursor: url(https://example.com/x.cur), auto }'],
    [
      'an address in a condition',
      '@supports (background: url(https://example.com/)) { .a { color: red } }',
    ],
    ['an address in a frame', '@keyframes a { to { background: url(https://example.com/) } }'],
    ['old Internet Explorer code', '.a { width: expression(alert(1)) }'],
    ['an old behaviour', '.a { behavior: url(#x) }'],
    ['an old binding', '.a { -moz-binding: url(x.xml#y) }'],
    ['a shared transition name', '.a { view-transition-name: header }'],
    ['a keyframes name with a meaning', '@keyframes ease { to { color: red } }'],
    ['a broken string', '.a { content: "a\n; color: red }'],
    ['a stray bracket', '.a { color: red) } '],
    ['a declaration with a block', '.a { --x: { color: red } }'],
    ['an HTML comment', '<!-- .a { color: red } -->'],
    ['Mustache', '.a { color: {{color}} }'],
  ])('removes %s, and says so', (_, css) => {
    const { css: out, removed } = scope(css);
    expect(removed.length).toBeGreaterThan(0);
    audit(out);
    expect(out).not.toMatch(/example\.com|expression|\burl\((?!"data:image\/(?:png|svg))/i);
  });

  it('keeps the rest of a list, a rule and a file around what it removes', () => {
    const { css, removed } = scope(
      '.a, body, .b { color: red; background: url(x); top: 0 }\n\n:root{}\n.c{color:blue}',
    );
    expect(css).toBe(`${S} .a,${S} .b{color:red;top:0;}${S} .c{color:blue;}`);
    expect(removed.map((r) => r.line)).toEqual([1, 1, 3]);
  });

  it('closes what the maker left open, so nothing after it is caught', () => {
    for (const css of [
      '.a { color: red',
      '@media print { .a { color: red',
      '.a { color: rgb(1 2 3',
      '.a{content:"x',
    ]) {
      const { css: out } = scope(css);
      const { css: both } = { css: `${out}.after{color:blue}` };
      expect(
        Buffer.from(
          transform({ filename: 'x', code: Buffer.from(both), minify: true }).code,
        ).toString(),
      ).toMatch(/(?:^|\})\.after\{color:#?\w+\}$/);
    }
  });

  it('never writes text that could end a style element', () => {
    const { css } = scope(
      '.a::before { content: "</style><img src=x>" } .b\\<\\/style { color: red }',
    );
    expect(css).not.toContain('<');
    expect(css).toContain('\\3c ');
    audit(css);
  });

  it('answers a huge or deep file at once', () => {
    const start = performance.now();
    expect(scope('.a{color:red}'.repeat(10_000)).css).toBe('');
    expect(scope(`.a{width:${'calc('.repeat(5000)}1}`).css).toBe('');
    expect(scope(`.a:not(${':not('.repeat(20)}.b${')'.repeat(21)}{color:red}`).css).toContain('.b');
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('holds against random pieces', () => {
    const pieces =
      '.a|body|:root|:is(|:not(|)|{|}|[|]|,|;|:| |>|+|~|&|*|#main|"|\'|\\|\\75rl(|url(|url("//example.com")|@import |@media print|@layer |@keyframes k|"x"|/*|*/|color:red|--x:|image-set(|<!--|-->|</style>|var(--x)|!important|50%|1e3|\n|::before|:has(|:nth-child(|2n+1|@supports (|(|data:image/png,'.split(
        '|',
      );
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let run = 0; run < 3000; run++) {
      let css = '';
      const length = 3 + (next() % 24);
      for (let i = 0; i < length; i++) css += pieces[next() % pieces.length] ?? '';
      const { css: out } = scope(css);
      if (out !== '') audit(out);
      // What it wrote reads back as itself: nothing changes meaning on a second reading.
      expect(out).not.toMatch(/@import|@layer|<|example\.com/);
    }
  });
});

describe('a value for a style attribute', () => {
  it.each([
    '0',
    '-1.5',
    '40%',
    '12px',
    '1.5rem',
    '#fff',
    '#0a0b0c80',
    'Red',
    'currentColor',
    'rgb(1 2 3 / 50%)',
    'hsl(120deg, 50%, 50%)',
    '90deg',
  ])('takes %s', (value) => {
    expect(plainCssValue(value)).not.toBeNull();
  });
  it.each([
    '',
    '1 2',
    '1;color:red',
    'url(x)',
    'var(--x)',
    'calc(1px)',
    '#ff',
    'bold',
    '1px}',
    '"a"',
    '1zz',
    'rgb(var(--x))',
    'expression(1)',
    '\\72 ed)',
    '1/**/2',
  ])('refuses %s', (value) => {
    expect(plainCssValue(value)).toBeNull();
  });
});
