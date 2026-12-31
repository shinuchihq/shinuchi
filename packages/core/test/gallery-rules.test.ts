// CP-0008, The gallery: its checks, and the five journeys a block takes from it to a site, over made-up
// files in tests/fixtures/gallery. Nothing here reaches a network, and no gallery exists.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  approved,
  checkChange,
  formerMaintainers,
  nextStep,
  sum,
  type Change,
  type GalleryReview,
  type Waiting,
} from '../../../tests/fixtures/gallery-rules.js';
import {
  advisoryFor,
  readEntry,
  readGallery,
  type ReadGalleryFile,
} from '../src/cms/blocks/gallery.js';
import { reviewBlock } from '../src/cms/blocks/review.js';
import type { Snapshot } from '../src/cms/blocks/repository.js';
import { readContent, type ContentFile } from '../src/cms/blocks/uses.js';
import { emailBody } from '../src/email/html.js';
import { readBlockSource } from '../src/markdown/block-draw.js';
import { feedHtml } from '../src/markdown/feed.js';

const ROOT = resolve(import.meta.dirname, '../../../tests/fixtures/gallery');
const file = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const V1 = file('rosehip/in-season/v1.block.html');
const V2 = file('rosehip/in-season/v2-compatible.block.html');
const V3 = file('rosehip/in-season/v3-breaking.block.html');
const COUNTER = file('sealed/counter/v1.block.html');
const NAME = 'rosehip/in-season';
const reviews = JSON.parse(file('rosehip/in-season/reviews.json')) as GalleryReview[];

beforeAll(() => {
  vi.stubGlobal('fetch', () => {
    throw new Error('a request left the test');
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const change = (extra: Partial<Change> = {}): Change => ({
  submitter: 'rosehip',
  organizations: [],
  entries: [NAME],
  source: V1,
  license: 'Creative Commons Legal Code\n\nCC0 1.0 Universal',
  maintainers: ['rosehip'],
  category: 'Shops',
  open: 0,
  usedAt: 'https://flowers.example.com/this-week/',
  before: null,
  reviews: [],
  ...extra,
});
const before = {
  name: NAME,
  tier: 'template' as const,
  maintainers: ['rosehip'],
  source: V1,
};
const counter = (source = COUNTER): Change =>
  change({
    submitter: 'sealed',
    entries: ['sealed/counter'],
    maintainers: ['sealed'],
    license: 'MIT No Attribution',
    source,
  });
const inCounter = (code: string) =>
  counter(COUNTER.replace('  let total = 0;', () => `  let total = 0;\n${code}`));

describe('the checks on a change', () => {
  it('pass a good new entry, a new version, an organisation’s block and a sealed one', () => {
    for (const good of [
      change(),
      change({ submitter: 'RoseHip' }),
      change({ source: V2, before }),
      change({ submitter: 'ada', organizations: ['rosehip'], maintainers: ['ada'] }),
      counter(),
    ])
      expect(checkChange(good)).toEqual([]);
  });

  const mismatch = JSON.parse(file('invalid/owner-mismatch.json')) as Partial<Change>;
  it.each<[string, Change, string]>([
    [
      'another maker’s name',
      change({ ...mismatch, maintainers: ['someone-else'] }),
      'identity: someone-else may not publish as rosehip',
    ],
    [
      'the project’s name',
      change({ source: V1.replace('title: In season this week', 'title: Shinuchi flowers') }),
      'identity: a name or title may not say shinuchi or official',
    ],
    [
      'a look-alike of official',
      change({
        source: V1.replace('title: In season this week', 'title: Ｏｆｆｉｃｉａｌ flowers'),
      }),
      'identity: a name or title may not say shinuchi or official',
    ],
    [
      'a folder that isn’t the block’s',
      change({ entries: ['rosehip/roses'] }),
      'identity: the folder and the file name two blocks',
    ],
    [
      'an owner change its owner didn’t start',
      change({
        submitter: 'buyer',
        organizations: ['rosehip'],
        maintainers: ['buyer'],
        before,
      }),
      'ownership: only a maintainer may change this entry, or hand it on',
    ],
    [
      'a block that swaps its kind',
      change({ before: { ...before, tier: 'sealed' } }),
      'ownership: a block keeps its kind. Submit a new one',
    ],
    [
      'another licence',
      change({ source: V1.replace('CC0-1.0', 'GPL-3.0-only') }),
      'licence: GPL-3.0-only is not CC0-1.0 or MIT-0',
    ],
    [
      'no licence file',
      change({ license: '' }),
      'licence: the licence file is missing, or is another licence',
    ],
    [
      'a licence file that disagrees',
      change({ license: 'MIT No Attribution' }),
      'licence: the licence file is missing, or is another licence',
    ],
    [
      'two entries',
      change({ entries: [NAME, 'rosehip/b'] }),
      'scope: a change may touch one entry',
    ],
    ['a fourth change', change({ open: 3 }), 'scope: rosehip has three changes waiting'],
    ['an unknown category', change({ category: 'Best' }), 'scope: the category is not in the list'],
    ['no page that uses it', change({ usedAt: null }), 'use: name a page where you use this block'],
    [
      'an unknown version',
      change({ source: V1.replace('version: 1', 'version: 2') }),
      'file: this file is version 2, and this site reads version 1. Update Shinuchi, or use an older file',
    ],
  ])('refuse %s', (_, bad, problem) => {
    expect(checkChange(bad)).toEqual([problem]);
  });

  it('send a block that loses anything to the cleaning back to its maker', () => {
    const problems = checkChange(
      change({
        source: file('invalid/requires-cleaning.block.html'),
        entries: ['rosehip/banner'],
      }),
    );
    expect(problems.length).toBeGreaterThanOrEqual(2);
    expect(problems.every((p) => p.startsWith('hygiene: '))).toBe(true);
  });

  it.each([
    ["  fetch('/x');", 'sealed: the code names fetch'],
    ['  new RTCPeerConnection();', 'sealed: the code names RTCPeerConnection'],
    ["  import('./x.js');", 'sealed: the code names import('],
    ["  eval('1');", 'sealed: the code hides what it does'],
    ["  self['\\x66\\x65\\x74\\x63\\x68']('/x');", 'sealed: the code hides what it does'],
    [
      `  const x = [${'1,'.repeat(200)}];`,
      'sealed: the code is minified, and no published library has this file',
    ],
  ])('stop sealed code that does what a person must not have to find: %s', (code, problem) => {
    expect(checkChange(inCounter(code))).toEqual([problem]);
  });

  it('find code in an attribute, and take a library only byte for byte', () => {
    expect(
      checkChange(counter(COUNTER.replace('<output id', '<output onclick="go()" id'))),
    ).toEqual(['sealed: the output element has code in an attribute']);
    const library = `const L=[${'2,'.repeat(300)}];`;
    const carrying = counter(
      COUNTER.replace('<script>\n', () => `<script>${library}</script>\n<script>\n`),
    );
    expect(checkChange(carrying)).toHaveLength(1);
    expect(checkChange(carrying, new Map([[sum(library), 'L 1.0.0']]))).toEqual([]);
    expect(checkChange(carrying, new Map([[sum(`${library} `), 'L 1.0.0']]))).toHaveLength(1);
  });
});

describe('a person’s review', () => {
  const by = (extra: Partial<GalleryReview> = {}): GalleryReview => ({
    sha256: sum(COUNTER),
    reviewer: 'keeper',
    kind: 'human',
    everyLine: true,
    ...extra,
  });

  it('is of one version, by someone else, and never a machine’s', () => {
    const template = (source: string) => approved(change({ source, reviews }), 'template');
    expect([V1, V2, V3].map(template)).toEqual([true, true, false]);
    expect(
      approved(change({ reviews: [by({ sha256: sum(V1), kind: 'machine' })] }), 'template'),
    ).toBe(false);
    expect(
      approved(change({ reviews: [by({ sha256: sum(V1), reviewer: 'Rosehip' })] }), 'template'),
    ).toBe(false);
  });

  it('of a sealed block covers every line, and one changed byte asks for another', () => {
    const sealed = (source: string, review: GalleryReview) =>
      approved({ ...counter(source), reviews: [review] }, 'sealed');
    expect(sealed(COUNTER, by())).toBe(true);
    expect(sealed(COUNTER, by({ everyLine: false }))).toBe(false);
    expect(sealed(COUNTER.replace('total += 1', 'total += 2'), by())).toBe(false);
  });
});

describe('the queue', () => {
  const day = (n: number) => new Date(Date.UTC(2027, 0, n));
  const waiting = (extra: Partial<Waiting> = {}): Waiting => ({
    tier: 'template',
    opened: day(1),
    firstReply: null,
    lastReply: null,
    lastFromMaker: day(1),
    ...extra,
  });

  it('answers within seven days, and closes after three weeks without the maker', () => {
    expect(nextStep(waiting(), day(8))).toBe('review');
    expect(nextStep(waiting(), day(9))).toBe('reply is late');
    const asked = waiting({ firstReply: day(3) });
    expect(nextStep(asked, day(23))).toBe('wait for the maker');
    expect(nextStep(asked, day(24))).toBe('close');
    expect(nextStep({ ...asked, lastFromMaker: day(20) }, day(40))).toBe('review');
  });

  it('pauses sealed blocks alone', () => {
    expect(nextStep(waiting({ tier: 'sealed' }), day(2), true)).toBe('paused');
    expect(nextStep(waiting(), day(2), true)).toBe('review');
  });

  it('names who kept an entry before', () => {
    expect(formerMaintainers(['Rosehip', 'ada'], ['ada', 'buyer'])).toEqual(['Rosehip']);
  });
});

describe('from the gallery to a site', () => {
  const PATH = `src/blocks/${NAME}.block.html`;
  const post = (title: string, front = '') =>
    `---\ntitle: ${title}\ndate: 2027-01-01\n${front}---\n\n\`\`\`block ${NAME}\nflowers:\n  - name: Anemone\n    price: £2\n\`\`\`\n`;
  const site = (block: string | null, posts: Record<string, string>): Snapshot =>
    ({
      commit: 'a',
      blocks: new Map(block === null ? [] : [[PATH, block]]),
      content: new Map(Object.entries(posts)),
    }) as unknown as Snapshot;
  const review = async (source: string, snapshot: Snapshot) => {
    const content: ContentFile[] = [];
    for (const [path, text] of snapshot.content) {
      const read = await readContent(path, text, {
        timeZone: 'UTC',
        now: new Date('2027-02-15T00:00:00Z'),
      });
      if (read !== null) content.push(read);
    }
    const result = await reviewBlock(source, { snapshot, content, folder: '' });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return result;
  };
  const LIVE = { 'src/content/posts/one/index.md': post('One') };
  const DRAFT = { 'src/content/posts/secret/index.md': post('Secret plans', 'draft: true\n') };
  const read: ReadGalleryFile = (path) => Promise.resolve(file(path));

  it('1. adds a block once: the same file again is not a change', async () => {
    expect((await review(V1, site(null, LIVE))).action).toBe('add');
    expect((await review(V1, site(V1, LIVE))).action).toBe('same');
  });

  it('2. updates to a version with one more optional field, and old posts still fit', async () => {
    const update = await review(V2, site(V1, { ...LIVE, ...DRAFT }));
    expect(update).toMatchObject({ action: 'update', broken: [] });
  });

  it('3. names the draft a new version would break, to the writer alone', async () => {
    const update = await review(V3, site(V1, DRAFT));
    expect(update.broken).toHaveLength(1);
    expect(update.broken[0]).toMatchObject({ file: { title: 'Secret plans', state: 'Draft' } });
    // What goes to the site is the file as reviewed; the draft's name is in none of it.
    expect(update.source).not.toContain('Secret');
  });

  it('4. gives only the reviewed bytes, warns about a bad version, and does without the gallery', async () => {
    const gallery = await readGallery(read);
    expect(gallery.entries.map((e) => e.name)).toEqual([NAME, 'sealed/counter']);
    const entry = gallery.entries[0];
    if (entry === undefined) throw new Error('no entry');
    expect(await readEntry(entry, read)).toBe(V2);
    await expect(readEntry(entry, () => Promise.resolve(`${V2} `))).rejects.toThrow('changed');
    expect(advisoryFor(NAME, sum(V2), gallery.advisories)?.message).toContain('wrong county');
    expect(advisoryFor(NAME, sum(V1), gallery.advisories)).toBeUndefined();

    await expect(readGallery(() => Promise.reject(new Error('down')))).rejects.toThrow('down');
    const block = readBlockSource(V2);
    if (!block.ok) throw new Error('v2 must read');
    const drawn = {
      postUrl: 'https://example.com/a/',
      images: {},
      math: false,
      kinds: [block.block.info],
      drawKinds: true,
    };
    const body = post('One').split('---\n').at(-1) ?? '';
    expect(await feedHtml(body, drawn)).toContain('Anemone');
    const colors = {
      text: '#111',
      muted: '#555',
      accent: '#b00',
      background: '#fff',
      border: '#888',
    };
    expect((await emailBody(body, { ...drawn, colors, embeds: {} })).text).toContain('Anemone');
  });

  it('5. lists a sealed block only while a person’s review covers it', async () => {
    const catalogue = JSON.parse(file('catalogue.json')) as { entries: Record<string, unknown>[] };
    for (const entry of catalogue.entries) if (entry.tier === 'sealed') entry.reviewed = false;
    const { entries } = await readGallery((path) =>
      path === 'catalogue.json' ? Promise.resolve(JSON.stringify(catalogue)) : read(path),
    );
    expect(entries.map((e) => e.name)).toEqual([NAME]);
  });
});
