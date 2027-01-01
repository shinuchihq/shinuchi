import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { leaveOutUnusedCss, usesLayers, withoutUnused } from '../src/looks/unused.js';

const used = new Set(['shell-card', 'shell-button']);
const trim = (css: string) => withoutUnused(`@layer components{${css}}`, used).slice(18, -1);

describe('withoutUnused', () => {
  it.each([
    ['a class on no page', '.shell-menu{color:red}'],
    ['a used class that also needs one on no page', '.shell-card .shell-menu{color:red}'],
    ['a list with nothing left to match', '.shell-menu,.shell-tab:hover{color:red}'],
    ['choices with nothing left to match', ':is(.shell-menu,.shell-tab a){color:red}'],
    ['an element that holds one', '.shell-card:has(>.shell-menu){color:red}'],
    ['a group left empty', '@media (min-width:1px){@supports (a:b){.shell-menu{color:red}}}'],
    ['braces in its text', String.raw`.shell-menu:before{content:"} .a{\"";color:red}`],
  ])('leaves out %s', (_, css) => {
    expect(trim(css)).toBe('');
    expect(trim(`a{b:c}${css}.shell-card{d:e}`)).toBe('a{b:c}.shell-card{d:e}');
  });

  it.each([
    ['a used class', '.shell-card>img{color:red}'],
    ['a list one part of which is used', '.shell-menu,.shell-card{color:red}'],
    ['choices one of which is used', ':where(.shell-menu,.shell-card){color:red}'],
    ['what :not() names', '.shell-card:not(.shell-menu){color:red}'],
    ['a class that isn’t core’s', '.katex .menu{color:red}'],
    ['a name in an attribute or a string', '[title=".shell-menu"]{color:red}'],
    ['a class written with an escape', String.raw`.shell-me\nu{color:red}`],
    ['keyframes and fonts', '@keyframes shell-menu{to{a:b}}@font-face{src:url(a;b{.woff2)}'],
  ])('keeps %s', (_, css) => {
    expect(trim(css)).toBe(css);
  });

  it('judges only core’s layers, and keeps their order', () => {
    const css =
      '/*! note; { */@layer base,components;@layer base{.shell-menu{a:b}}.shell-menu{a:b}@media print{.shell-menu{a:b}}@layer mine{.shell-menu{a:b}}';
    expect(withoutUnused(css, used)).toBe(
      css.replace('@layer base{.shell-menu{a:b}}', '@layer base{}'),
    );
  });

  it('leaves CSS it can’t follow whole', () => {
    const css = '@layer base{.shell-menu{a:"b}}';
    expect(withoutUnused(css, used)).toBe(css);
  });
});

it('sees when a writer’s CSS uses layers', () => {
  expect(usesLayers('@layer base { a { color: red } }')).toBe(true);
  expect(usesLayers('@import "a.css" layer(x);')).toBe(true);
  expect(usesLayers('.layer { color: red }')).toBe(false);
});

describe('leaveOutUnusedCss', () => {
  const site = (css: string) => {
    const dist = mkdtempSync(join(tmpdir(), 'unused-'));
    for (const folder of ['_astro', 'post', 'admin', '_shell']) mkdirSync(join(dist, folder));
    const page = '<link rel="stylesheet" href="/_astro/Layout.old.css"><p class="shell-card">';
    writeFileSync(join(dist, '_astro/Layout.old.css'), css);
    writeFileSync(join(dist, 'index.html'), page);
    writeFileSync(join(dist, 'post/index.html'), page);
    writeFileSync(join(dist, 'admin/index.html'), '<p class="shell-menu">');
    writeFileSync(join(dist, '_shell/copy.js'), 'b.className="shell-copy"');
    leaveOutUnusedCss(dist);
    const [name = ''] = readdirSync(join(dist, '_astro'));
    return {
      name,
      css: readFileSync(join(dist, '_astro', name), 'utf8'),
      pages: ['index.html', 'post/index.html'].map((p) => readFileSync(join(dist, p), 'utf8')),
    };
  };
  const css = (extra = '') =>
    `@layer components{.shell-card{a:b}.shell-copy{a:b}.shell-menu{a:b}${extra}}`;

  it('keeps what a script adds, and names the file after what is left', () => {
    const one = site(css());
    expect(one.css).toBe('@layer components{.shell-card{a:b}.shell-copy{a:b}}');
    expect(one.name).toMatch(/^Layout\.[\w-]{8}\.css$/);
    for (const page of one.pages) expect(page).toContain(`href="/_astro/${one.name}"`);
    expect(site(css()).name).toBe(one.name);
    expect(site(css('.shell-card{c:d}')).name).not.toBe(one.name);
  });

  it('changes nothing when every rule is used', () => {
    expect(site('@layer components{.shell-card{a:b}}').name).toBe('Layout.old.css');
  });
});

it('finds every class a page’s script adds, since scripts write the names whole', () => {
  const folder = resolve(import.meta.dirname, '../src/cms/browser');
  const scripts = readdirSync(folder).filter((name) => /^(?:start-|explorer|chart)/.test(name));
  expect(scripts.length).toBeGreaterThan(5);
  for (const name of scripts)
    expect(readFileSync(join(folder, name), 'utf8'), name).not.toMatch(/shell-(?:\$\{|['"`])/);
});
