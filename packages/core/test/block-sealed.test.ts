// CP-0008, slice 4: a sealed block's values reach its document as data and nothing else, whatever
// they hold, and its document is found, named and refused as the build and the Blocks page need.
// SEED and ROUNDS repeat or lengthen the random runs.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Element, Root } from 'hast';
import rehypeRaw from 'rehype-raw';
import { visit } from 'unist-util-visit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { devFrames, sealedFrame, writeFrames } from '../src/content/frames.js';
import { readBlockSource } from '../src/markdown/block-draw.js';
import {
  allFields,
  readValues,
  type BlockField,
  type BlockInfo,
} from '../src/markdown/block-file.js';
import {
  fillSealed,
  readSealed,
  sealedSettings,
  startTags,
  type SealedDocument,
} from '../src/markdown/block-sealed.js';
import { feedHtml } from '../src/markdown/feed.js';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { reviewBlock } from '../src/cms/blocks/review.js';
import { brokenUses } from '../src/cms/blocks/uses.js';
import { withFrames } from '../src/markdown/simulation.js';

const SLOT = '<script type="application/json" id="shell-settings"></script>';
const BOUQUET = readFileSync(
  new URL('../../../examples/kitchen-sink/src/blocks/rosehip/bouquet.block.html', import.meta.url),
  'utf8',
);
const change = (from: string, to: string, source = BOUQUET): string => {
  expect(source).toContain(from);
  return source.replace(from, () => to);
};
const infoOf = (source = BOUQUET): BlockInfo => {
  const read = readBlockSource(source);
  if (!read.ok) throw new Error(JSON.stringify(read.errors));
  return read.block.info;
};
const errorsOf = (source: string): string[] => {
  const read = readBlockSource(source);
  return read.ok ? [] : read.errors.map((e) => e.message);
};
const good = (body: string): SealedDocument => {
  const read = readSealed(body, true);
  if ('problem' in read) throw new Error(read.problem);
  return read;
};

/** The document as a browser reads it, from the parser Astro's own pipeline uses. */
function parse(html: string): Element[] {
  const tree = rehypeRaw()(
    { type: 'root', children: [{ type: 'doctype' }, { type: 'raw', value: html }] } as Root,
    { value: html } as never,
  );
  const all: Element[] = [];
  visit(tree, 'element', (node: Element) => {
    all.push(node);
  });
  return all;
}
const textOf = (node: Element): string =>
  node.children.map((c) => (c.type === 'text' ? c.value : '')).join('');
const scripts = (html: string): string[] =>
  parse(html)
    .filter((e) => e.tagName === 'script' && e.properties.type !== 'application/json')
    .map(textOf);
const settingsIn = (html: string): unknown => {
  const found = parse(html).filter((e) => e.properties.id === 'shell-settings');
  expect(found).toHaveLength(1);
  return JSON.parse(textOf(found[0] as Element));
};

const HOSTILE = [
  '</script><script>alert(1)</script>',
  '<!--<script>',
  '--></script>',
  '<!-- <script> </script>',
  '\\u003c/script\\u003e',
  '"},"x":{"',
  "'; alert(1); //",
  '${alert(1)}',
  '&lt;/script&gt;&quot;',
  '\u2028\u2029',
  '\ud800 alone',
  '$& $1 $` $$',
  '__proto__',
  ']]>',
  '\\',
  '\\"',
];

describe('the values', () => {
  const fields: BlockField[] = [
    { name: 'a', label: 'A', widget: 'text', required: false },
    { name: 'n', label: 'N', widget: 'number', required: false },
    { name: 'on', label: 'On', widget: 'boolean', required: false },
    {
      name: 'list',
      label: 'List',
      widget: 'list',
      required: false,
      fields: [{ name: 'b', label: 'B', widget: 'string', required: false }],
    },
  ];
  const page = `<!doctype html><html><body>${SLOT}<script>let a = 1;</script></body></html>`;

  it.each(HOSTILE)('carry %j back unchanged, and add no script', (value) => {
    const settings = sealedSettings(fields, { a: value, list: [{ b: value }] });
    expect(settings).not.toMatch(/[<>&\u2028\u2029]/);
    const filled = fillSealed(page, good(page), settings);
    expect(settingsIn(filled)).toEqual(
      JSON.parse(JSON.stringify({ a: value, list: [{ b: value }] })),
    );
    expect(scripts(filled)).toEqual(['let a = 1;']);
  });

  it('have their own types, and hold only the block’s own fields', () => {
    const info = infoOf();
    const { values, problems } = readValues(allFields(info), {
      still: './a.png',
      description: 'D',
      height: '300',
      currency: '£',
      flowers: [{ name: 'Rose', price: '2.50', secret: 'x' }],
      wrap: '4',
      token: 'x',
    });
    expect(problems).toEqual([]);
    expect(JSON.parse(sealedSettings(info.fields, values))).toEqual({
      currency: '£',
      flowers: [{ name: 'Rose', price: 2.5 }],
      wrap: 4,
    });
    expect(JSON.parse(sealedSettings(fields, { on: false, n: '0' }))).toEqual({ on: false, n: 0 });
  });
});

describe('the place for them', () => {
  it.each([
    ['none', '<p>x</p>', /needs <script type="application\/json" id="shell-settings">/],
    ['two', `${SLOT}${SLOT}`, /twice/],
    ['one that runs', '<script id="shell-settings"></script>', /must be the id of one/],
    ['another element', '<div id="shell-settings"></div>', /must be the id of one/],
    [
      'one with an address',
      '<script type="application/json" src="x" id="shell-settings"></script>',
      /must be/,
    ],
    ['one left open', '<p>x</p><script type="application/json" id="shell-settings">', /must be/],
    ['one in a comment', `<p>x</p><!-- ${SLOT} -->`, /needs/],
    ['one in a script', `<script>const a = '${SLOT.replace('</', '<\\/')}'</script>`, /needs/],
    ['one in a style', `<style>${SLOT}</style>`, /needs/],
    ['one in a textarea', `<textarea>${SLOT}</textarea>`, /needs/],
    ['no HTML at all', 'just words', /no HTML/],
  ])('refuses %s', (_, body, problem) => {
    const read = readSealed(body, true);
    expect('problem' in read ? read.problem : 'accepted').toMatch(problem);
  });

  it('takes the attributes in any order and spelling, and replaces what it held', () => {
    for (const slot of [
      SLOT,
      '<SCRIPT ID=\'shell-settings\' data-x=">" TYPE=\'Application/JSON\'>{"old":1}</SCRIPT >',
      '<script\n  id=shell-settings\n  type=application/json\n>\n</script>',
    ]) {
      const page = `<!-- ${SLOT} --><p>${slot}</p><script>1</script>`;
      expect(settingsIn(fillSealed(page, good(page), '{"a":1}'))).toEqual({ a: 1 });
    }
  });

  it('is not needed by a block without fields', () => {
    expect(readSealed('<p>x</p>', false)).toEqual({ slot: null, loads: null });
    expect(readSealed(SLOT, false)).toMatchObject({ slot: { from: SLOT.indexOf('</') } });
  });

  it('names the first address the frame would block, and no data', () => {
    expect(
      good(`${SLOT}<img src="data:image/png,x"><a href="https://a.example">x</a>`).loads,
    ).toBeNull();
    expect(good(`${SLOT}<!--<img src=x>--><script>'<img src=y>'</script><img src=z>`).loads).toBe(
      'z',
    );
    expect(good(`${SLOT}<script src="https://cdn.example/x.js"></script>`).loads).toBe(
      'https://cdn.example/x.js',
    );
  });
});

describe('finding tags as a browser does', () => {
  const seed = Number(process.env.SEED ?? Date.now() % 1e9);
  const rounds = Number(process.env.ROUNDS ?? 3000);
  let state = seed;
  const random = (n: number): number => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * n);
  };
  const PIECES = [
    SLOT,
    '<script>',
    '</script>',
    '</script ',
    '<script ',
    '<!--',
    '-->',
    '--!>',
    '<!-->',
    '<!--->',
    '<p>',
    '</p>',
    '<div class="a>b">',
    "<b title='<script>'>",
    '</div>',
    '<style>',
    '</style>',
    '<textarea>',
    '</textarea>',
    '<title>',
    '</title>',
    '<',
    '>',
    '"',
    "'",
    '=',
    '/',
    ' ',
    'a',
    '<!',
    '<?x>',
    '</ >',
    '</3>',
    '<br/>',
    '<img src=x>',
    '<a href=a/>',
    '<scripty>',
    '</scripty>',
    '<xmp>',
    '</xmp>',
    '<!doctype html>',
    '\n',
  ];

  /** Ends whatever is open, since the parser drops the text of an element the file never closes. */
  const CLOSED = `"'>--></script></script></style></textarea></title></xmp><p>`;

  it(`agrees with the HTML parser on every script (SEED=${String(seed)})`, () => {
    for (let round = 0; round < rounds; round++) {
      const html =
        Array.from({ length: 2 + random(14) }, () => PIECES[random(PIECES.length)]).join('') +
        CLOSED;
      const ours = [...startTags(html)]
        .filter((t) => t.name === 'script')
        .map((t) => html.slice(t.end, t.textEnd));
      const theirs = parse(html)
        .filter((e) => e.tagName === 'script')
        .map(textOf);
      expect(ours, html).toEqual(theirs);
    }
  });

  it(`puts values only where the parser sees the settings (SEED=${String(seed)})`, () => {
    let filled = 0;
    for (let round = 0; round < rounds; round++) {
      const pieces = Array.from({ length: 2 + random(10) }, () => PIECES[random(PIECES.length)]);
      const html = [...pieces, SLOT, PIECES[random(PIECES.length)]].join('') + CLOSED;
      const read = readSealed(html, true);
      if ('problem' in read) continue;
      filled += 1;
      const value = HOSTILE[random(HOSTILE.length)] ?? '';
      const field: BlockField = { name: 'a', label: 'A', widget: 'text', required: true };
      const out = fillSealed(html, read, sealedSettings([field], { a: value }));
      expect(settingsIn(out), html).toEqual(JSON.parse(JSON.stringify({ a: value })));
      expect(scripts(out), html).toEqual(scripts(html));
    }
    expect(filled).toBeGreaterThan(rounds / 20);
  });

  it('stays quick on files built to be slow', () => {
    const many = 400_000;
    for (const piece of [
      '<',
      '<a',
      '<a ',
      '<!--',
      '<script',
      '<script>',
      '"',
      '<a "',
      '<a b=',
      '<style>',
      '</script',
      '<!--<script>',
      '<img src=x>',
      '<p a=1 ',
    ]) {
      const started = performance.now();
      readSealed(SLOT + piece.repeat(many / piece.length), true);
      expect(performance.now() - started, piece).toBeLessThan(1500);
    }
  });
});

describe('the file', () => {
  it('reads the example, and tells its maker what to put right', () => {
    expect(infoOf().html).toBeUndefined();
    expect(errorsOf(change(SLOT, ''))).toEqual([expect.stringMatching(/needs/)]);
    expect(
      errorsOf(
        change('widget: number, min: 0 }\n  - { name: wrap', 'widget: image }\n  - { name: wrap'),
      ),
    ).toEqual([expect.stringMatching(/can’t show the writer’s pictures/)]);
    const read = readBlockSource(
      change('<form', '<img src="https://a.example/x.png" alt=""><form'),
    );
    expect(read.ok && read.block.removed.map((r) => r.message)).toEqual([
      expect.stringMatching(/loads https:\/\/a.example\/x.png/),
    ]);
  });

  it('breaks a use when a new version asks for more, and not for a new height', () => {
    const file = {
      path: 'p',
      title: 'P',
      kind: 'posts' as const,
      entry: 'p',
      state: 'Live' as const,
      uses: [
        {
          name: 'rosehip/bouquet',
          raw: {
            still: './a.png',
            description: 'D',
            currency: '£',
            flowers: [{ name: 'Rose', price: '2' }],
          },
        },
      ],
    };
    const next = infoOf(
      change(
        'label: Add wrapping, widget: number, min: 0, required: false',
        'label: Add wrapping, widget: number, min: 0',
      ),
    );
    expect(brokenUses(infoOf(), next, [file]).map((b) => b.problem)).toEqual([
      'Add wrapping is missing',
    ]);
    expect(brokenUses(infoOf(), infoOf(), [file])).toEqual([]);
  });

  it('is too big for the page to save above 1.5 MB', async () => {
    const options = {
      snapshot: { head: '', blocks: new Map(), content: new Map() },
      content: [],
      folder: '',
    };
    const big = change('</body>', `<!--${'x'.repeat(1.6 * 1024 * 1024)}--></body>`);
    const review = await reviewBlock(big, options);
    expect(!review.ok && review.errors[0]?.message).toMatch(/over 1\.5 MB/);
    expect((await reviewBlock(BOUQUET, options)).ok).toBe(true);
  });
});

const fence = (extra = '', name = 'Rose') =>
  `\`\`\`block rosehip/bouquet\nstill: ./a.png\ndescription: Stems and a total.\n${extra}currency: £\nflowers:\n  - name: ${name}\n    price: 2\n\`\`\``;

describe('in a post', () => {
  const render = async (body: string, enabled = true) =>
    (
      await previewMarkdown({
        blocks: { enabled, places: [], language: 'en', timeZone: 'UTC', kinds: [infoOf()] },
        math: false,
        frameOrigins: [],
      })
    )(body);
  const frame = { hash: 'a'.repeat(64), file: '' };

  it('shows its picture, and has no link to its file, script or no script', async () => {
    const { html, sealed, simulations, warnings } = await render(
      `${fence()}\n\n${fence('height: 300\n')}`,
    );
    expect(warnings).toEqual([]);
    expect(sealed).toBe(true);
    expect(simulations).toEqual([]);
    const placed = withFrames(html, [{ frame }, { frame }]);
    expect(placed).not.toContain('<a ');
    expect(placed.match(/data-frame="\/_shell\/frames\/a{64}\.html"/g)).toHaveLength(2);
    expect(placed).toMatch(/data-height="400"[\s\S]*data-height="300"/);
    expect(placed).toContain('<span hidden>Start</span>');
    const still = withFrames(html, [{ frame: null }, { frame: null }]);
    expect(still).not.toMatch(/Start|shell-simulation-start|data-frame/);
    expect(still.match(/<shell-img/g)).toHaveLength(2);
  });

  it('keeps a hostile description inside the attribute', async () => {
    const { html } = await render(
      fence().replace(
        'Stems and a total.',
        '\'"><script>x</script><span class="shell-simulation-start">\'',
      ),
    );
    expect(parse(html).map((e) => e.tagName)).not.toContain('script');
    expect(withFrames(html, [{ frame }]).match(/data-frame=/g)).toHaveLength(1);
  });

  it('shows a labelled list when it can’t run', async () => {
    const off = await render(fence(), false);
    expect(off.sealed).toBe(false);
    expect(off.html).toContain('Flowers');
    expect(off.html).toContain('Rose');
    const bad = await render(fence('height: 5\n'));
    expect(bad.warnings.join()).toMatch(/Height, in pixels must be a number/);
    expect(bad.html).not.toContain('shell-simulation-start');
    expect((await render(fence().replace('still: ./a.png\n', ''))).warnings.join()).toMatch(
      /Picture is missing/,
    );
  });

  it('gives feeds the picture and a link to the post, and never the file', async () => {
    const html = await feedHtml(fence().replace('./a.png', '/media/a.png'), {
      siteUrl: 'https://example.com',
      postUrl: 'https://example.com/p/',
      images: {},
      kinds: [infoOf()],
      drawKinds: true,
    } as never);
    expect(html).toContain('alt="Stems and a total."');
    expect(html).toContain('Open the interactive version on the web');
    expect(html).not.toMatch(/_shell\/frames|<script/);
  });
});

describe('the frames', () => {
  let root = '';
  const PATH = 'src/blocks/rosehip/bouquet.block.html';
  const write = (source: string) => {
    writeFileSync(join(root, PATH), source);
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sealed-'));
    mkdirSync(join(root, 'src/blocks/rosehip'), { recursive: true });
    write(BOUQUET);
  });
  afterEach(() => {
    rmSync(root, { recursive: true });
    devFrames.clear();
  });
  const place = (settings: string) => sealedFrame(root, PATH, settings, new Map());

  it('name each use by its document and its values together', () => {
    const [one, same, two] = [place('{"a":1}'), place('{"a":1}'), place('{"a":2}')];
    expect(one?.hash).toBe(same?.hash);
    expect(one?.hash).not.toBe(two?.hash);
    write(change('Total ', 'Sum '));
    expect(place('{"a":1}')?.hash).not.toBe(one?.hash);
  });

  it('write one file for each, holding its own values alone', () => {
    const frames = [place('{"a":1}'), place('{"a":2}'), place('{"a":1}')].filter((f) => f !== null);
    const dist = join(root, 'dist');
    expect(writeFrames(root, dist, frames)).toHaveLength(2);
    const files = readdirSync(join(dist, '_shell/frames')).map((name) =>
      readFileSync(join(dist, '_shell/frames', name), 'utf8'),
    );
    expect(
      files.map(settingsIn).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    ).toEqual([{ a: 1 }, { a: 2 }]);
    for (const file of files) expect(file).not.toMatch(/format: shell-block|Rosehip Flowers/);
    const [first] = frames;
    write(change('Total ', 'Sum '));
    expect(() => writeFrames(root, dist, first ? [first] : [])).toThrow(/changed while/);
  });

  it('open nothing once the file is gone, broken, or no longer sealed', () => {
    write(change(SLOT, ''));
    expect(place('{}')).toBeNull();
    write(change('tier: sealed', 'tier: template'));
    expect(place('{}')).toBeNull();
    rmSync(join(root, PATH));
    expect(place('{}')).toBeNull();
  });
});
