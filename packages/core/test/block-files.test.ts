// CP-0008, slice 1: the block file format, its values, the files a site has, and the plain list
// readers get when a block can't be drawn.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readBlockFiles } from '../src/content/block-files.js';
import {
  BLOCK_FILE_LIMITS,
  parseBlockFile,
  readValues,
  type BlockField,
  type BlockInfo,
} from '../src/markdown/block-file.js';
import { feedHtml } from '../src/markdown/feed.js';
import { emailBody } from '../src/email/html.js';
import { bodyStyles } from '../src/email/styles.js';
import { fileBlockComponent } from '../src/cms/browser/block-components.js';
import { previewMarkdown } from '../src/cms/preview/markdown.js';

/** The sample printed in CP-0008, which the kitchen-sink carries byte for byte. */
const ROSEHIP = readFileSync(
  new URL(
    '../../../examples/kitchen-sink/src/blocks/rosehip/in-season.block.html',
    import.meta.url,
  ),
  'utf8',
);

const change = (from: string, to: string, source = ROSEHIP): string => {
  expect(source).toContain(from);
  return source.replace(from, () => to);
};
/** What the site keeps of a file: all but its example and its body. */
const infoOf = (source: string): BlockInfo => {
  const { name, title, description, author, license, tier, fields } = parsed(source);
  return { name, title, description, author, license, tier, fields };
};
const errorsOf = (source: string): string[] => {
  const read = parseBlockFile(source);
  return read.ok ? [] : read.errors.map((e) => e.message);
};
const parsed = (source: string) => {
  const read = parseBlockFile(source);
  if (!read.ok) throw new Error(read.errors.map((e) => e.message).join('\n'));
  return read.file;
};

describe('the block file', () => {
  it('reads the sample in CP-0008', () => {
    const file = parsed(ROSEHIP);
    expect(file).toMatchObject({
      name: 'rosehip/in-season',
      title: 'In season this week',
      author: 'Rosehip Flowers',
      license: 'CC0-1.0',
      tier: 'template',
    });
    expect(file.fields).toHaveLength(1);
    expect(file.fields[0]?.fields?.map((f) => [f.name, f.widget, f.required])).toEqual([
      ['name', 'string', true],
      ['price', 'string', true],
      ['photo', 'image', false],
      ['alt', 'string', false],
      ['note', 'string', false],
    ]);
    expect(file.example.flowers).toHaveLength(2);
    expect(file.body.startsWith('<ul class="flowers">')).toBe(true);
    // Line numbers in messages count from the top of the file.
    expect(ROSEHIP.split('\n')[file.bodyLine - 1]).toBe('<ul class="flowers">');
  });

  it('reads the same file with Windows line ends and a byte order mark', () => {
    expect(parsed('\uFEFF' + ROSEHIP.replace(/\n/g, '\r\n'))).toEqual(parsed(ROSEHIP));
  });

  it('keeps a line of hyphens in the template', () => {
    expect(parsed(ROSEHIP + '\n---\n<p>After</p>\n').body).toContain('\n---\n<p>After</p>');
  });

  it.each([
    ['no front matter', ROSEHIP.slice(4), 'must start with a line of three hyphens'],
    ['no end', '---\nformat: shell-block\n', 'has no second line of three hyphens'],
    ['bad YAML', change('version: 1', 'version: [1'), 'front matter'],
    ['a repeated key', change('version: 1', 'version: 1\nversion: 1'), 'front matter'],
    [
      'an alias',
      change('title: In season this week', 'title: &a x\nauthor2: *a'),
      'front matter|author2',
    ],
    ['another format', change('shell-block', 'other-block'), 'format must be shell-block'],
    ['a later version', change('version: 1', 'version: 2'), 'version 2'],
    ['a bare name', change('name: rosehip/in-season', 'name: in-season'), 'maker/kind'],
    ['a capital in the name', change('rosehip/in-season', 'Rosehip/in-season'), 'maker/kind'],
    ['a path in the name', change('rosehip/in-season', 'rosehip/../x'), 'maker/kind'],
    ['a third tier', change('tier: template', 'tier: module'), 'tier'],
    ['a licence that is no identifier', change('CC0-1.0', 'free for all'), 'license'],
    ['no title', change('title: In season this week\n', ''), 'title'],
    ['an unknown key', change('tier: template', 'tier: template\nscript: x'), 'script'],
    ['an unknown widget', change('widget: image', 'widget: code'), 'code'],
    ['an unsafe field name', change('{ name: note,', '{ name: __proto__,'), '__proto__'],
    ['a prototype key', change('{ name: note,', '{ name: constructor,'), 'constructor'],
    ['the editor’s own field', change('{ name: note,', '{ name: original,'), 'original'],
    ['a repeated field', change('{ name: note,', '{ name: price,'), 'price'],
    ['a field without a label', change('label: Note, ', ''), 'label'],
    ['an unknown field setting', change('label: Note, ', 'label: Note, pattern: x, '), 'pattern'],
    ['a list without fields', change('widget: string }', 'widget: list }'), 'fields'],
    [
      'an example that breaks its fields',
      change('{ name: Anemone, price: £2.50 a stem }', '{ name: Anemone }'),
      'example',
    ],
    ['an example that is a list', change('example:\n  flowers:', 'example:'), 'example'],
    ['nothing after the front matter', ROSEHIP.slice(0, ROSEHIP.indexOf('<ul')), 'template'],
  ])('refuses %s', (_, source, message) => {
    expect(errorsOf(source).join('\n')).toMatch(new RegExp(message));
  });

  it('names the line of a mistake in the front matter', () => {
    const source = change('widget: image', 'widget: code');
    const read = parseBlockFile(source);
    expect(read.ok ? [] : read.errors.map((e) => e.line)).toEqual([
      source.split('\n').findIndex((l) => l.includes('widget: code')) + 1,
    ]);
  });

  it('refuses a name made for a date’s own companion', () => {
    const when = '{ name: note, label: Note, widget: datetime, required: false }';
    const clash = `${when}\n      - { name: note_iso, label: Iso, widget: string, required: false }`;
    const line = '{ name: note, label: Note, widget: string, required: false }';
    expect(errorsOf(change(line, when)).join()).not.toContain('note_iso');
    expect(errorsOf(change(line, clash)).join()).toContain('note_iso');
  });

  it('bounds its size, its fields and their depth', () => {
    expect(errorsOf(ROSEHIP + ' '.repeat(BLOCK_FILE_LIMITS.templateBytes)).join()).toMatch(/KB/);
    const many = Array.from(
      { length: BLOCK_FILE_LIMITS.fields + 1 },
      (_, i) => `  - { name: f${String(i)}, label: F, widget: string, required: false }`,
    ).join('\n');
    expect(errorsOf(change('fields:\n', `fields:\n${many}\n`)).join()).toMatch(/fields/);
    let deep = '{ name: a, label: A, widget: string, required: false }';
    for (let i = 0; i < BLOCK_FILE_LIMITS.depth; i++)
      deep = `{ name: a, label: A, widget: object, required: false, fields: [${deep}] }`;
    expect(errorsOf(change('fields:\n', `fields:\n  - ${deep}\n`)).join()).toMatch(/deep/);
    // Deeper than any parser's stack: an answer, not a crash.
    expect(
      errorsOf(change('version: 1', `version: ${'['.repeat(200_000)}`)).length,
    ).toBeGreaterThan(0);
  });
});

const field = (over: Partial<BlockField> & Pick<BlockField, 'widget'>): BlockField => ({
  name: 'x',
  label: 'X',
  required: true,
  ...over,
});

describe('a use’s values', () => {
  const one = (f: BlockField, value: unknown) => readValues([f], { x: value });

  it.each<[string, BlockField, unknown, unknown]>([
    ['a price stays as written', field({ widget: 'string' }), '4.50', '4.50'],
    ['markup stays text', field({ widget: 'string' }), '<b>{{x}}</b>', '<b>{{x}}</b>'],
    ['zero stays', field({ widget: 'number' }), '0', '0'],
    ['false stays', field({ widget: 'boolean' }), 'false', false],
    ['a choice', field({ widget: 'select', options: [{ label: 'A', value: 'a' }] }), 'a', 'a'],
    ['a day', field({ widget: 'datetime' }), '2027-02-28', '2027-02-28'],
    ['a time', field({ widget: 'datetime' }), '2027-02-28T09:30', '2027-02-28T09:30'],
    ['a picture', field({ widget: 'image' }), './rose.webp', './rose.webp'],
  ])('%s', (_, f, value, want) => {
    expect(one(f, value)).toEqual({ values: { x: want }, problems: [] });
  });

  it.each<[string, BlockField, unknown]>([
    ['a missing value', field({ widget: 'string' }), undefined],
    ['an empty value', field({ widget: 'string' }), '  '],
    ['a list for text', field({ widget: 'string' }), ['a']],
    ['words for a number', field({ widget: 'number' }), 'ten'],
    ['an endless number', field({ widget: 'number' }), '1e999'],
    ['a fraction for a whole number', field({ widget: 'number', valueType: 'int' }), '1.5'],
    ['a number out of range', field({ widget: 'number', max: 5 }), '6'],
    ['yes for a switch', field({ widget: 'boolean' }), 'yes'],
    ['an invented choice', field({ widget: 'select', options: [{ label: 'A', value: 'a' }] }), 'b'],
    ['a day that isn’t', field({ widget: 'datetime' }), '2027-02-30'],
    ['a picture elsewhere', field({ widget: 'image' }), 'https://example.com/a.png'],
    ['a picture on another host', field({ widget: 'image' }), '//example.com/a.png'],
    ['a script as a picture', field({ widget: 'image' }), 'javascript:alert(1)'],
    ['a picture in the text', field({ widget: 'image' }), 'data:image/png;base64,AAAA'],
  ])('refuses %s', (_, f, value) => {
    expect(one(f, value).problems).toHaveLength(1);
  });

  it('names the item and field that is wrong', () => {
    const { fields } = parsed(ROSEHIP);
    expect(readValues(fields, { flowers: [{ name: 'a', price: '1' }, { name: 'b' }] }).problems)
      // The label the writer sees in the form, with the item's place.
      .toEqual(['Flowers 2 → Price is missing']);
  });

  it('leaves out what is empty and what the block doesn’t know, and counts items', () => {
    const { fields } = parsed(ROSEHIP);
    const read = readValues(fields, {
      flowers: [{ name: 'a', price: '1', note: '', other: 'x' }],
      constructor: 'x',
    });
    expect(read).toEqual({ values: { flowers: [{ name: 'a', price: '1' }] }, problems: [] });
    const many = Array.from({ length: BLOCK_FILE_LIMITS.items + 1 }, () => ({
      name: 'a',
      price: '1',
    }));
    expect(readValues(fields, { flowers: many }).problems.join()).toMatch(/at most/);
  });
});

describe('the files of a site', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'shell-blocks-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };

  it('finds none in a site without the folder', () => {
    expect(readBlockFiles(root)).toEqual({
      kinds: [],
      files: [],
      warnings: [],
      hashes: {},
    });
  });

  it('finds each file by its maker and kind, in one order', () => {
    put('src/blocks/rosehip/in-season.block.html', ROSEHIP);
    put('src/blocks/ada/in-season.block.html', change('rosehip/in-season', 'ada/in-season'));
    put('src/blocks/rosehip/notes.txt', 'mine');
    const { kinds, warnings } = readBlockFiles(root);
    expect(kinds.map((k) => k.name)).toEqual(['ada/in-season', 'rosehip/in-season']);
    expect(warnings).toEqual([]);
  });

  it('leaves out a file it can’t read, one under another name and one that leads outside', () => {
    put('src/blocks/rosehip/broken.block.html', 'no');
    put('src/blocks/rosehip/other.block.html', ROSEHIP);
    put('src/blocks/loose.block.html', ROSEHIP);
    put('src/blocks/Bad Name/x.block.html', ROSEHIP);
    put('secret/in-season.block.html', change('rosehip/in-season', 'linked/in-season'));
    symlinkSync(join(root, 'secret'), join(root, 'src/blocks/linked'));
    put('src/blocks/rosehip/bytes.block.html', '');
    writeFileSync(join(root, 'src/blocks/rosehip/bytes.block.html'), Buffer.from([0xff, 0xfe, 0]));
    const { kinds, warnings } = readBlockFiles(root);
    expect(kinds).toEqual([]);
    expect(warnings).toHaveLength(6);
    for (const [i, part] of [
      'src/blocks/Bad Name/',
      'src/blocks/linked/',
      'src/blocks/loose.block.html',
      'src/blocks/rosehip/broken.block.html, line 1',
      'src/blocks/rosehip/bytes.block.html',
      'src/blocks/rosehip/other.block.html',
    ].entries())
      expect(warnings[i]).toContain(part);
  });
});

const fence = (name: string, yaml: string) =>
  `Before.\n\n\`\`\`block ${name}\n${yaml}\n\`\`\`\n\nAfter.\n`;
const USE = 'flowers:\n  - name: <b>Ranunculus</b>\n    price: "0"\n    note: "{{name}} & co"';

describe('the plain list', () => {
  const kinds = () => [infoOf(ROSEHIP)];
  const render = async (markdown: string, blocks: object) =>
    (await previewMarkdown({ math: false, frameOrigins: [], blocks: blocks as never }))(markdown);

  it('stands in for a block the site doesn’t have, labelled from its keys', async () => {
    const { html, warnings } = await render(fence('rosehip/in-season', USE), { enabled: true });
    expect(html).toContain('<p>Before.</p>');
    expect(html).toContain('<p>After.</p>');
    expect(html).toMatch(/<div class="shell-block"><ul>\s*<li><strong>Flowers<\/strong>/);
    expect(html).toContain('<strong>Name:</strong> &#x3C;b>Ranunculus&#x3C;/b>');
    expect(html).toContain('<strong>Price:</strong> 0');
    expect(html).toContain('{{name}} &#x26; co');
    expect(html).not.toContain('```');
    expect(warnings).toEqual([
      'The site has no block called rosehip/in-season, so its values show as a plain list. Add its file under src/blocks, or remove the block',
    ]);
  });

  it('uses the block’s own labels while Post blocks are off', async () => {
    const labelled = kinds();
    if (labelled[0]?.fields[0]) labelled[0].fields[0].label = 'This week';
    const { html, warnings } = await render(fence('rosehip/in-season', USE), {
      enabled: false,
      kinds: labelled,
    });
    expect(html).toContain('<strong>This week</strong>');
    expect(warnings).toEqual([]);
  });

  it('says which value is wrong and shows the rest', async () => {
    const { html, warnings } = await render(
      fence('rosehip/in-season', 'flowers:\n  - name: Rose'),
      {
        enabled: true,
        kinds: kinds(),
      },
    );
    expect(html).toContain('<strong>Name:</strong> Rose');
    expect(warnings).toEqual([
      'The block rosehip/in-season shows as a plain list, because Flowers 1 → Price is missing',
    ]);
  });

  it('never shows settings it can’t read', async () => {
    const { html, warnings } = await render(fence('rosehip/in-season', 'flowers: [secret'), {
      enabled: true,
      kinds: kinds(),
    });
    expect(html).toContain('<p>This block is unavailable.</p>');
    expect(html).not.toContain('secret');
    expect(html).toContain('<p>After.</p>');
    expect(warnings).toHaveLength(1);
  });

  it('leaves other fences as code', async () => {
    const { html } = await render(
      '```block nope\na: 1\n```\n\n```html rosehip/in-season\nx\n```\n',
      {
        enabled: true,
      },
    );
    expect(html.match(/<pre/g)).toHaveLength(2);
  });

  it('bounds what a hostile use can draw', async () => {
    const deep = `a: ${'['.repeat(40)}x${']'.repeat(40)}`;
    const wide = `a: [${Array.from({ length: 6000 }, () => 'x').join(',')}]`;
    for (const yaml of [deep, wide]) {
      const { html } = await render(fence('who/knows', yaml), { enabled: true });
      expect(html).toContain('<p>After.</p>');
      expect(html.length).toBeLessThan(200_000);
    }
  });

  it('reads well in the feed and in email', async () => {
    const markdown = fence('rosehip/in-season', USE);
    const output = { postUrl: 'https://example.com/a/', images: {}, math: false };
    const feed = await feedHtml(markdown, output);
    expect(feed).toContain('<strong>Name:</strong> &#x3C;b>Ranunculus');
    const colors = {
      background: '#ffffff',
      text: '#111111',
      muted: '#444444',
      accent: '#0000aa',
      border: '#cccccc',
    };
    expect(bodyStyles(colors)).toBeDefined();
    const mail = await emailBody(markdown, { ...output, colors: colors, embeds: {} });
    expect(mail.html).toContain('Ranunculus');
    expect(mail.text).toContain('Name: <b>Ranunculus</b>');
    expect(mail.text).not.toContain('flowers:');
  });
});

describe('the editor’s form for a block file', () => {
  const component = () => {
    return fileBlockComponent(infoOf(ROSEHIP));
  };
  const open = (markdown: string) => {
    const { pattern, fromBlock } = component();
    const match = pattern.exec(markdown);
    if (match === null) throw new Error('no match');
    return fromBlock(match);
  };
  const block = (yaml: string) => `\`\`\`block rosehip/in-season\n${yaml}\`\`\``;

  it('asks for the block’s own fields', () => {
    const { id, label, fields } = component();
    expect([id, label]).toEqual(['rosehip/in-season', 'In season this week']);
    expect(fields[0]).toMatchObject({ name: 'flowers', widget: 'list', required: true });
    expect((fields[0]?.fields as { name: string }[]).map((f) => f.name)).toEqual([
      'name',
      'price',
      'photo',
      'alt',
      'note',
    ]);
  });

  it('writes one spelling, keeps settings it doesn’t know, and is stable', () => {
    const { toBlock } = component();
    const source = block(
      'season: spring\nflowers:\n- price: "4.50"\n  name: Rose\n  grower: Ada\n',
    );
    const once = toBlock(open(source));
    expect(once).toBe(
      block('flowers:\n  - name: Rose\n    price: "4.50"\n    grower: Ada\nseason: spring\n'),
    );
    expect(toBlock(open(once))).toBe(once);
  });

  it('leaves a fence it can’t show alone, and never reads past its end', () => {
    const { toBlock, pattern } = component();
    for (const odd of ['flowers: [a\n', 'flowers: roses\n'])
      expect(toBlock(open(block(odd)))).toBe(block(odd));
    expect(pattern.exec(`${block('')}\n\ntext\n\n\`\`\`js\nx\n\`\`\``)?.[0]).toBe(block(''));
  });

  it('gives numbers and switches their own types, and back', () => {
    const info = infoOf(ROSEHIP);
    const { fromBlock, toBlock, pattern } = fileBlockComponent({
      ...info,
      fields: [
        { name: 'share', label: 'Share', widget: 'number', required: true },
        { name: 'open', label: 'Open', widget: 'boolean', required: true },
      ],
    });
    const source = block('share: 12.5\nopen: false\n');
    const match = pattern.exec(source);
    const values = match === null ? {} : fromBlock(match);
    expect(values).toMatchObject({ share: 12.5, open: false });
    expect(toBlock(values)).toBe(source);
  });
});
