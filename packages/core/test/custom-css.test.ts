// custom.css with error recovery (Theme and visuals tab, Custom CSS; D17).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stylesCss } from '../src/integration.js';
import { prepareCustomCss, relocateUrl } from '../src/theme/custom-css.js';

function site(css?: string) {
  const root = mkdtempSync(join(tmpdir(), 'shell-custom-css-'));
  const out = join(root, '.astro/integrations/core');
  mkdirSync(join(root, 'src/styles'), { recursive: true });
  mkdirSync(out, { recursive: true });
  if (css !== undefined) writeFileSync(join(root, 'src/styles/custom.css'), css);
  return { root, out };
}

describe('prepareCustomCss', () => {
  it('imports a file whose rules all parse as it is, with no copy and no warning', () => {
    const { root, out } = site('a { color: rebeccapurple; }\n.wide { max-width: 80ch; }\n');
    expect(prepareCustomCss(root, out)).toEqual({
      file: join(root, 'src/styles/custom.css'),
      warnings: [],
    });
  });

  it('keeps rules lightningcss does not know, such as a misspelt property, since browsers skip them', () => {
    const { root, out } = site('a { colr: red; }\n');
    expect(prepareCustomCss(root, out).warnings).toEqual([]);
  });

  it('has nothing to import when the site has no custom.css', () => {
    const { root, out } = site();
    expect(prepareCustomCss(root, out)).toEqual({ file: null, warnings: [] });
  });

  it('leaves out a rule that does not parse, and names its line', () => {
    const { root, out } = site(
      '/* Mine */\na { color: blue; }\n\n.oops { color red; }\np { margin: 0 }\n',
    );
    const result = prepareCustomCss(root, out);
    expect(result.file).toBe(join(out, 'custom.css'));
    expect(result.warnings).toEqual([
      'src/styles/custom.css line 4: this rule has a mistake, so the site left it out (Unexpected token Ident("red")). Fix it under Site settings → Custom CSS at /admin.',
    ]);
    const copy = readFileSync(join(out, 'custom.css'), 'utf8');
    expect(copy).not.toContain('oops');
    expect(copy).toContain('color: #00f');
    expect(copy).toMatch(/p \{\s*margin: 0;?\s*\}/);
  });

  it('gives one warning for each rule left out', () => {
    const { root, out } = site('a { color red; }\nb { color: blue; }\np { color }\n');
    expect(prepareCustomCss(root, out).warnings.map((w) => w.split(':')[0])).toEqual([
      'src/styles/custom.css line 1',
      'src/styles/custom.css line 3',
    ]);
  });

  it("points the copy's relative url()s and @imports at the files the original named", () => {
    const { root, out } = site(
      [
        '@import "./fonts.css";',
        "@import url('./base.css') layer;",
        '@import "../theme.css" layer(theme) supports(display: grid) screen;',
        '.a { background: url(./paper.png); }',
        '.b { background: url("../images/dot.svg?v=2#mark"); }',
        '.c { background: url(/media/cover.webp); }',
        '.d { background: url(https://example.com/x.png); }',
        '.e { background: url(data:image/gif;base64,R0lGODlhAQABAAAAACw=); }',
        '.oops { color red; }',
        '',
      ].join('\n'),
    );
    expect(prepareCustomCss(root, out).warnings).toHaveLength(1);
    const copy = readFileSync(join(out, 'custom.css'), 'utf8');
    expect(copy).toContain('@import "../../../src/styles/fonts.css";');
    expect(copy).toContain('@import "../../../src/styles/base.css" layer;');
    expect(copy).toContain(
      '@import "../../../src/theme.css" layer(theme) supports(display: grid) screen;',
    );
    expect(copy).toContain('url("../../../src/styles/paper.png")');
    expect(copy).toContain('url("../../../src/images/dot.svg?v=2#mark")');
    expect(copy).toContain('url("/media/cover.webp")');
    expect(copy).toContain('url("https://example.com/x.png")');
    expect(copy).toContain('url("data:image/gif;base64,R0lGODlhAQABAAAAACw=")');
  });
});

describe('relocateUrl', () => {
  it('rewrites relative URLs and leaves the rest', () => {
    expect(relocateUrl('bg.png', '/site/src/styles', '/site/.astro/x')).toBe(
      '../../src/styles/bg.png',
    );
    expect(relocateUrl('./a/b.png', '/site/src/styles', '/site/src/styles')).toBe('./a/b.png');
    for (const url of [
      '',
      '/media/a.png',
      '//cdn.example.com/a.png',
      'https://example.com/a',
      '#clip',
      'data:,x',
    ])
      expect(relocateUrl(url, '/site/src/styles', '/site/.astro/x')).toBe(url);
  });
});

describe('stylesCss', () => {
  it('imports theme styles, then custom.css or its copy, then nothing when there is none', () => {
    expect(stylesCss('/site', ['theme.css'], '/site/src/styles/custom.css')).toBe(
      '/* Written by @shinuchi/core: theme styles, then src/styles/custom.css. */\n@import "/site/theme.css";\n@import "/site/src/styles/custom.css";\n',
    );
    expect(stylesCss('/site', [], null)).toBe(
      '/* Written by @shinuchi/core: theme styles, then src/styles/custom.css. */\n',
    );
  });
});
