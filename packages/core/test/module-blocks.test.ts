// CP-0008, slice 5 (§14.1, §15.1): the kinds of block a site's modules add. The contract, its
// clashes and its mistakes; then the page, email and feed a use becomes, with the module on or off.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import almanac from '../../../examples/kitchen-sink/src/modules/almanac/index.js';
import { bundleBlockScripts } from '../src/cms/admin.js';
import { blockComponents, fileBlockComponent } from '../src/cms/browser/block-components.js';
import { reviewBlock } from '../src/cms/blocks/review.js';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { splitModuleBlocks } from '../src/content/body.js';
import { cspConfig, originsOf } from '../src/csp/config.js';
import { emailBody } from '../src/email/html.js';
import { bodyStyles } from '../src/email/styles.js';
import { componentValues, readModuleFields, readValues } from '../src/markdown/block-file.js';
import { drawBlock, readBlock } from '../src/markdown/block-kinds.js';
import { feedHtml } from '../src/markdown/feed.js';
import { blockOptions } from '../src/markdown/pipeline.js';
import { coreMarkdown } from '../src/markdown/processor.js';
import { blockKey, type ModuleUse } from '../src/markdown/remark-blocks.js';
import { takeHandoff } from '../src/machine/handoff.js';
import { planSite } from '../src/plan.js';
import type { BlockKind, ShellModule } from '../src/types.js';
import { moduleBlocksModule, settingsModule } from '../src/vite/virtual-modules.js';

const SETTINGS = resolve(import.meta.dirname, '../../../examples/kitchen-sink/src/settings');
const roots: string[] = [];
function site(features: Record<string, unknown> = {}, files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'shell-modules-'));
  roots.push(root);
  cpSync(SETTINGS, join(root, 'src/settings'), { recursive: true });
  const all = {
    'public/favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'src/List.astro': '',
    'src/settings/features.json': JSON.stringify({ blocks: { enabled: true }, ...features }),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
beforeAll(() => {
  vi.stubEnv('SHELL_REPO', 'owner/my-site');
});
afterAll(() => {
  vi.unstubAllEnvs();
});
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const list = (extra: Partial<BlockKind> = {}): BlockKind => ({
  kind: 'list',
  title: 'List',
  description: 'A list.',
  fields: [{ name: 'word', label: 'Word', widget: 'string' }],
  component: './src/List.astro',
  ...extra,
});
const module = (name: string, blocks?: BlockKind[], extra: Partial<ShellModule> = {}) =>
  ({
    name,
    settingsKey: name,
    degrade: 'Its words show.',
    ...(blocks ? { blocks } : {}),
    ...extra,
  }) satisfies ShellModule;
const on = (...names: string[]) =>
  Object.fromEntries(names.map((name) => [name, { enabled: true }]));
const planned = (modules: ShellModule[], features = {}, files = {}) =>
  planSite(site(features, files), { modules }, 'build');

describe('the contract', () => {
  it('leaves a module without blocks as it was', () => {
    const { plan, problems } = planned([module('search')], on('search'));
    expect(problems.errors).toEqual([]);
    expect(plan.modulesOn.map((m) => m.name)).toEqual(['blocks', 'search']);
    expect(plan.blockFiles.kinds).toEqual([]);
    expect(plan.moduleBlocks).toEqual({ components: {}, emails: {}, scripts: [] });
    expect(moduleBlocksModule(plan)).not.toContain('import ');
  });

  it('gives each kind its module’s name, so two modules may share a kind', () => {
    const { plan, problems } = planned(
      [
        module('bib', [list({ email: '@acme/bib/Email.astro' })]),
        module('zoo', [
          list({
            component: '@acme/zoo/List.astro',
            clientJs: { entry: '@acme/zoo', maxBytes: 9 },
          }),
        ]),
      ],
      on('bib', 'zoo'),
    );
    expect(problems.errors).toEqual([]);
    expect(plan.blockFiles.kinds.map((k) => [k.name, k.tier, k.off])).toEqual([
      ['bib/list', 'module', undefined],
      ['zoo/list', 'module', undefined],
    ]);
    expect(plan.moduleBlocks).toEqual({
      components: {
        'bib/list': join(plan.root, 'src/List.astro'),
        'zoo/list': '@acme/zoo/List.astro',
      },
      emails: { 'bib/list': '@acme/bib/Email.astro' },
      scripts: [
        { name: 'zoo/list', src: '/_shell/blocks/zoo/list.js', entry: '@acme/zoo', maxBytes: 9 },
      ],
    });
    expect(settingsModule(plan, 'x')).toContain(
      '"blockScripts":{"zoo/list":"/_shell/blocks/zoo/list.js"}',
    );
    // Every import is one the registry names.
    expect(moduleBlocksModule(plan).match(/from "[^"]+"/g)).toEqual([
      'from "virtual:shell/module-blocks/component/bib/list"',
      'from "virtual:shell/module-blocks/component/zoo/list"',
      'from "virtual:shell/module-blocks/email/bib/list"',
    ]);
  });

  it('keeps an off module’s labels, and none of its code', () => {
    const { plan, problems } = planned(
      [
        module('bib', [list({ clientJs: { entry: './src/List.astro', maxBytes: 9 } })], {
          origins: { script: ['https://cdn.example.com'] },
        }),
      ],
      { bib: { enabled: false } },
    );
    expect(problems.errors).toEqual([]);
    expect(plan.blockFiles.kinds).toMatchObject([{ name: 'bib/list', off: true }]);
    expect(plan.moduleBlocks).toEqual({ components: {}, emails: {}, scripts: [] });
    expect(plan.checks.origins).toEqual([]);
  });

  it('sends the origins a module declares to the policy and the privacy page', () => {
    const origins = { script: ['https://cdn.example.com'], connect: ['https://api.example.com'] };
    const { plan } = planned([module('bib', [list()], { origins })], on('bib'));
    const csp = cspConfig(originsOf(plan.modulesOn), []);
    expect(csp.scriptDirective.resources).toEqual(["'self'", 'https://cdn.example.com']);
    expect(csp.directives).toContain("connect-src 'self' https://api.example.com");
    expect(settingsModule(plan, 'x')).toContain(
      '"bib":["https://cdn.example.com","https://api.example.com"]',
    );
  });

  const FILE = `---
format: shell-block
version: 1
name: bib/list
title: List
description: A list.
author: Ada
license: CC0-1.0
tier: template
fields:
  - { name: word, label: Word, widget: string }
example:
  word: Hello
---
<p>{{word}}</p>
`;

  it.each([
    [
      'a file with the same name',
      [module('bib', [list()])],
      'The block bib/list: src/blocks/bib/list.block.html has the same name. Remove that file, or the module',
    ],
    [
      'one kind twice',
      [module('zoo', [list(), list()])],
      'The block zoo/list: the module names two blocks this. Rename one of them',
    ],
    [
      'a component that isn’t there',
      [module('zoo', [list({ component: './src/Gone.astro' })])],
      'The block zoo/list: its component, ./src/Gone.astro, is not a file of the site',
    ],
    [
      'an email version that isn’t there',
      [module('zoo', [list({ email: '/nowhere/Email.astro' })])],
      'The block zoo/list: its email, /nowhere/Email.astro, is not a file of the site',
    ],
    [
      'a script that isn’t there',
      [module('zoo', [list({ clientJs: { entry: './gone.ts', maxBytes: 10 } })])],
      'The block zoo/list: its clientJs.entry, ./gone.ts, is not a file of the site',
    ],
    [
      'an unknown widget',
      [module('zoo', [list({ fields: [{ name: 'a', label: 'A', widget: 'map' }] })])],
      "The block zoo/list: field a: the widget map isn't one of string, text, markdown, number, boolean, select, datetime, image, list, object",
    ],
    [
      'a setting the form doesn’t know',
      [
        module('zoo', [
          list({ fields: [{ name: 'a', label: 'A', widget: 'string', pattern: ['^a$', 'a'] }] }),
        ]),
      ],
      'The block zoo/list: field a: pattern is not a setting of a field',
    ],
    [
      'a picture',
      [module('zoo', [list({ fields: [{ name: 'a', label: 'A', widget: 'image' }] })])],
      'The block zoo/list: field a: a module’s block can’t have a field of the widget image. Use text, or an address in a string',
    ],
    [
      'no fields',
      [module('zoo', [list({ fields: [] })])],
      'The block zoo/list: fields must list at least one field',
    ],
    [
      'a name an object already has',
      [module('zoo', [list({ fields: [{ name: '__proto__', label: 'A', widget: 'string' }] })])],
      'The block zoo/list: field __proto__: a field name starts with a lowercase letter and uses only letters, digits and _, and constructor, prototype, extra and original are taken',
    ],
    [
      'a kind that isn’t a slug',
      [module('zoo', [list({ kind: '../x' })])],
      'shell(): options.modules[0].blocks[0].kind: expected a lowercase slug such as search',
    ],
    [
      'a component of another type',
      [module('zoo', [list({ component: './x.js' })])],
      'shell(): options.modules[0].blocks[0].component: expected the path or package specifier of an .astro file',
    ],
    [
      'a script over the page’s limit',
      [module('zoo', [list({ clientJs: { entry: './x.ts', maxBytes: 20_000 } })])],
      'shell(): options.modules[0].blocks[0].clientJs.maxBytes: the blocks of one page may load at most 16384 bytes of script between them',
    ],
    [
      'a long name',
      [module('z'.repeat(41), [list()])],
      `The block ${'z'.repeat(41)}/list: the module’s name and the kind may each have up to 40 characters`,
    ],
  ])('stops the build for %s', (_, modules, message) => {
    const { problems } = planned(modules, on('bib', 'zoo', 'z'.repeat(41)), {
      'src/blocks/bib/list.block.html': FILE,
    });
    expect(problems.errors).toEqual([`${message}.`]);
  });

  it('refuses to import a file a module already names', async () => {
    const review = await reviewBlock(FILE, {
      snapshot: { blocks: new Map(), content: new Map() } as never,
      content: [],
      folder: '',
      taken: ['bib/list'],
    });
    expect(review).toMatchObject({
      ok: false,
      errors: [{ message: 'a module of your site already has a block called bib/list' }],
    });
  });

  it('describes core’s own button, from its form to its drawing', () => {
    // CP-0008: core's kinds fit the same type. The adapter reads through the contract alone.
    const form = blockComponents.find((c) => c.id === 'button');
    const own = (form?.fields ?? []).filter((f) => f.widget !== 'hidden');
    const button: BlockKind = {
      kind: 'button',
      title: form?.label ?? '',
      description: 'A link that looks like a button.',
      fields: own,
      component: './src/List.astro',
    };
    const { plan, problems } = planned([module('core', [button])], on('core'));
    expect(problems.errors).toEqual([]);
    const kind = plan.blockFiles.kinds[0];
    const raw = { label: 'Book a table', href: '/visit/' };
    const { values, problems: wrong } = readValues(kind?.fields ?? [], raw);
    expect(wrong).toEqual([]);
    const props = componentValues(kind?.fields ?? [], values);
    expect(props).toEqual(raw);
    const context = { channel: 'web', enabled: true, line: 1, fragment: () => [], postUrl: null };
    const draw = (fence: string) =>
      drawBlock(readBlock('button', fence) as never, context as never);
    expect(draw(JSON.stringify(props))).toEqual(draw('label: Book a table\nhref: /visit/'));
  });
});

describe('fields and values', () => {
  it('reads settings written as code, and hands numbers and switches over as such', () => {
    const { fields, problems } = readModuleFields([
      { name: 'n', label: 'N', widget: 'number', value_type: 'float', min: 0.5, max: 9 },
      { name: 'yes', label: 'Yes', widget: 'boolean', required: false, default: false },
      { name: 'gone', label: 'Gone', widget: 'string', required: false, hint: undefined },
      {
        name: 'rows',
        label: 'Rows',
        widget: 'list',
        max: 2,
        fields: [
          { name: 'c', label: 'C', widget: 'select', options: ['a', { label: 'B', value: 'b' }] },
        ],
      },
    ]);
    expect(problems).toEqual([]);
    const { values } = readValues(fields, { n: '4.50', yes: 'true', rows: [{ c: 'b' }] });
    expect(componentValues(fields, values)).toEqual({ n: 4.5, yes: true, rows: [{ c: 'b' }] });
    expect(readValues(fields, { n: '0.1', rows: [{ c: 'z' }, { c: 'a' }] }).problems).toEqual([
      "N must be a number in the block's range",
      "Rows 1 → C must be one of the block's choices",
    ]);
  });

  it.each([null, 'x', {}, [null], [[]], [() => 1]])(
    'refuses fields of the wrong shape: %s',
    (raw) => {
      expect(readModuleFields(raw).problems.length).toBeGreaterThan(0);
    },
  );
});

describe('a use', () => {
  const fence = (kind: string, ...lines: string[]) =>
    ['```block ' + kind, ...lines, '```'].join('\n');
  const BED = fence('almanac/bed', 'plant: Thyme', 'length: 100', 'width: 100', 'spacing: 20');
  const kindsOf = (features: Record<string, unknown>) => {
    const { plan, problems } = planSite(site(features), { modules: [almanac] }, 'build');
    expect(problems.errors).toEqual([]);
    return plan;
  };
  const web = async (markdown: string, features: Record<string, unknown> = on('almanac')) => {
    const plan = kindsOf(features);
    const processor = await coreMarkdown({
      math: false,
      frameOrigins: [],
      blocks: blockOptions(plan.settings, plan.blockFiles.kinds),
    }).createRenderer({ syntaxHighlight: false } as never);
    const { code, metadata } = await processor.render(markdown);
    const front = metadata.frontmatter as {
      shellModuleBlocks?: ModuleUse[];
      shellWarnings?: { message: string }[];
    };
    return {
      html: code,
      uses: front.shellModuleBlocks ?? [],
      warnings: (front.shellWarnings ?? []).map((w) => w.message),
    };
  };

  it('leaves a place for the component, with the plain list inside it', async () => {
    const { html, uses, warnings } = await web(`Before.\n\n${BED}\n\nBetween.\n\n${BED}`);
    expect(warnings).toEqual([]);
    expect(uses.map(({ name, line, values }) => [name, line, values])).toEqual([
      ['almanac/bed', 3, { plant: 'Thyme', length: 100, width: 100, spacing: 20 }],
      ['almanac/bed', 12, { plant: 'Thyme', length: 100, width: 100, spacing: 20 }],
    ]);
    const parts = splitModuleBlocks(html);
    expect(parts.map((p) => (p.type === 'block' ? p.index : p.html.trim()))).toEqual([
      '<p>Before.</p>',
      0,
      '<p>Between.</p>',
      1,
    ]);
    expect(parts[1]?.type === 'block' && parts[1].fallback).toContain('Spacing, in cm');
  });

  it('works inside a list and a callout', async () => {
    const inside = (mark: string) =>
      BED.split('\n')
        .map((line) => mark + line)
        .join('\n');
    const { html, uses } = await web(`> [!TIP]\n${inside('> ')}\n\n- One\n\n${inside('  ')}`);
    expect(uses).toHaveLength(2);
    expect(splitModuleBlocks(html).filter((p) => p.type === 'block')).toHaveLength(2);
  });

  it('can’t be made to draw anything but itself by what a post says', async () => {
    const evil = '"></shell-block><shell-block data-use="7"><img src=x onerror=alert(1)>';
    const { html, uses } = await web(
      `${fence('almanac/references', 'sources:', `  - title: ${JSON.stringify(evil)}`)}\n\n<shell-block data-use="9">hand-written</shell-block>`,
    );
    expect(uses).toHaveLength(1);
    expect(uses[0]?.values).toEqual({ sources: [{ title: evil }] });
    expect(html).not.toContain('<img');
    // The hand-written one names no use, so BodyHtml shows what it holds.
    expect(splitModuleBlocks(html).flatMap((p) => (p.type === 'block' ? [p.index] : []))).toEqual([
      0, 9,
    ]);
  });

  it.each([
    ['the module off', { almanac: { enabled: false } }, []],
    ['Post blocks off', { blocks: { enabled: false }, ...on('almanac') }, []],
  ])('shows its labelled values with %s', async (_, features, warnings) => {
    const read = await web(BED, features);
    expect(read).toMatchObject({ uses: [], warnings });
    expect(read.html).not.toContain('shell-block data-use');
    expect(read.html.replace(/<[^>]+>/g, '').trim()).toMatch(
      /Plant: Thyme\s+Length, in cm: 100\s+Width, in cm: 100\s+Spacing, in cm: 20/,
    );
  });

  it('warns about a kind no module has, and a value that doesn’t fit', async () => {
    const { uses, warnings } = await web(
      `${fence('almanac/gone', 'a: 1')}\n\n${BED.replace('20', '4')}\n\n${fence('../../etc/passwd')}`,
    );
    expect(uses).toEqual([]);
    expect(warnings).toEqual([
      expect.stringContaining('no block called almanac/gone'),
      "The block almanac/bed shows as a plain list, because Spacing, in cm must be a number in the block's range",
      ...warnings.slice(2),
    ]);
  });

  it('sends the module’s email version, or the plain list, to email and feeds', async () => {
    const plan = kindsOf(on('almanac'));
    const use = {
      name: 'almanac/bed',
      values: { plant: 'Thyme', length: 100, width: 100, spacing: 20 },
    };
    const drawn = new Map([
      [
        blockKey(use),
        '<p style="margin:0">25 <a href="/thyme/">thyme</a></p><script>bad()</script>',
      ],
    ]);
    const shared = {
      postUrl: 'https://example.com/a/',
      images: {},
      math: false,
      kinds: plan.blockFiles.kinds,
      drawKinds: true,
      drawn,
    };
    const colors = {
      text: '#111',
      muted: '#555',
      accent: '#b00',
      background: '#fff',
      border: '#888',
    };
    expect(bodyStyles(colors).p).toBeTruthy();
    const other = BED.replace('Thyme', 'Box');
    const email = await emailBody(`${BED}\n\n${other}`, { ...shared, colors, embeds: {} });
    expect(email.html).toContain('<p style="margin:0">25 <a href="https://example.com/thyme/">');
    expect(email.html).not.toContain('<script');
    expect(email.html).toContain('<strong>Plant:</strong> Box');
    expect(email.text).toContain('Plant: Thyme');
    const feed = await feedHtml(BED, shared);
    expect(feed).toContain('25 <a href="https://example.com/thyme/">thyme</a>');
    expect(feed).not.toContain('<script');
    expect(await feedHtml(BED, { ...shared, drawKinds: false })).toContain('Plant:');
  });

  it('shows the plain list in the editor’s preview, and its form writes the same settings', async () => {
    const plan = kindsOf(on('almanac'));
    const draw = await previewMarkdown({
      math: false,
      frameOrigins: [],
      blocks: blockOptions(plan.settings, plan.blockFiles.kinds),
    });
    const preview = await draw(BED);
    expect(JSON.stringify(preview)).toContain('Thyme');
    const info = plan.blockFiles.kinds.find((k) => k.name === 'almanac/bed');
    if (info === undefined) throw new Error('no bed');
    const component = fileBlockComponent(info);
    const match = component.pattern.exec(BED);
    if (match === null) throw new Error('no match');
    const form = component.fromBlock(match);
    expect(component.toBlock(form)).toBe(BED);
  });
});

describe('what the build hands over', () => {
  it('reads each email version by its key, and none that came out empty', () => {
    const dist = mkdtempSync(join(tmpdir(), 'shell-modules-'));
    roots.push(dist);
    const dir = join(dist, '_shell/_private');
    const files = {
      ...Object.fromEntries(
        ['outbox', 'redirects', 'email', 'feed'].map((name) => [`${name}.json`, '{}']),
      ),
      'blocks.json': JSON.stringify([{ key: 'a' }, { key: 'b' }, { key: 'c' }]),
      'blocks/0/index.html': '<p>A</p>\n',
      'blocks/1/index.html': '\n',
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const taken = takeHandoff(dist);
    expect('handoff' in taken && taken.handoff.blocks).toEqual([{ key: 'a', html: '<p>A</p>' }]);
  });

  it('makes a module’s script one file with everything it imports, and names a broken one', async () => {
    const root = site(
      {},
      {
        'src/one.ts': "import { x } from './two'; document.title = x; void import('./three');",
        'src/two.ts': "export const x: string = 'two-marker';",
        'src/three.ts': "document.title = 'three-marker';",
        'src/bad.ts': "import './missing';",
      },
    );
    const script = (name: string, file: string) => ({
      name,
      src: `/_shell/blocks/${name}.js`,
      entry: join(root, file),
      maxBytes: 100,
    });
    const dist = join(root, 'dist');
    const files = await bundleBlockScripts(dist, [script('zoo/one', 'src/one.ts')]);
    expect(files.filter((f) => f.includes('zoo'))).toEqual(['/_shell/blocks/zoo/one.js']);
    const { readFileSync, readdirSync } = await import('node:fs');
    expect(readdirSync(join(dist, '_shell/blocks/zoo'))).toEqual(['one.js']);
    const code = readFileSync(join(dist, '_shell/blocks/zoo/one.js'), 'utf8');
    expect(code).toContain('two-marker');
    expect(code).toContain('three-marker');
    await expect(bundleBlockScripts(dist, [script('zoo/bad', 'src/bad.ts')])).rejects.toThrow(
      /The block zoo\/bad: its script, .*bad\.ts, can't be built/,
    );
  }, 30_000);
});
