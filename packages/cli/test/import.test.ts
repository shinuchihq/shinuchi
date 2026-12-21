// shinuchi import substack (Interfaces tab, Command line; §16.2; Tooling and release tab, The
// Substack importer): a Substack export, made here as a ZIP with posts.csv and posts/*.html, to posts.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { csvRecords, parseCsv } from '../src/import/csv.js';
import {
  fit,
  folderFor,
  importSubstack,
  newPostId,
  publicationOrigin,
  substackAnchor,
} from '../src/import/substack.js';
import { readZip, ZipError } from '../src/import/zip.js';

/** A ZIP file, as Substack's export would be: deflated entries, a central directory, its end record. */
function zip(
  files: Record<string, string | Buffer>,
  method: 0 | 8 = 8,
  /** A size to claim in place of an entry's real one, as a crafted archive would. */
  claims: Record<string, number> = {},
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const body = method === 8 ? deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(claims[name] ?? data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(claims[name] ?? data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const attrs = (value: object) => JSON.stringify(value).replace(/"/g, '&quot;');

const CSV = [
  'post_id,post_date,is_published,email_sent_at,inbox_sent_at,type,audience,title,subtitle,podcast_url',
  '101.first-light,2025-03-04T06:30:00.000Z,true,,,newsletter,everyone,First light,"A subtitle, with a comma",',
  '102.paid-notes,2025-04-01T10:00:00.000Z,true,,,newsletter,only_paid,"Paid notes: ""members""",,',
  '103.not-yet,,false,,,newsletter,everyone,Not yet,,',
  '104.archive,2025-05-01T10:00:00.000Z,true,,,newsletter,everyone,An archive of things,,',
  '105.no-file,2025-06-01T10:00:00.000Z,true,,,newsletter,everyone,No file,,',
].join('\n');

const FIRST = `<p>Morning. As I wrote in <a href="https://example.substack.com/p/archive">the archive</a>.<a class="footnote-anchor" data-component-name="FootnoteAnchorToDOM" id="footnote-anchor-1" href="#footnote-1" target="_self">1</a></p><div class="captioned-image-container"><figure><a class="image-link image2" href="https://substackcdn.com/x"><div class="image2-inset"><picture><img src="https://substackcdn.com/image/fetch/w_1456/a.png" data-attrs="${attrs({ src: 'https://substack-post-media.s3.amazonaws.com/public/images/a.png', alt: 'A wide field' })}"></picture></div></a><figcaption class="image-caption">The field at dawn</figcaption></figure></div><div class="captioned-image-container"><figure><img src="https://substack-post-media.s3.amazonaws.com/public/images/missing.png" alt=""></figure></div><div class="subscription-widget-wrap-editor" data-attrs="${attrs({ url: 'https://example.substack.com/subscribe?', text: 'Subscribe' })}" data-component-name="SubscribeWidgetToDOM"><div class="subscription-widget"><p class="cta-caption">Thanks for reading!</p></div></div><div class="footnote" data-component-name="FootnoteToDOM"><a id="footnote-1" href="#footnote-anchor-1" class="footnote-number" contenteditable="false" target="_self">1</a><div class="footnote-content"><p>A note.</p></div></div>`;

async function exportZip() {
  const png = await sharp({
    create: { width: 3000, height: 1000, channels: 3, background: '#336699' },
  })
    .png()
    .toBuffer();
  const file = join(mkdtempSync(join(tmpdir(), 'shinuchi-export-')), 'example-export.zip');
  writeFileSync(
    file,
    zip({
      'posts.csv': CSV,
      'posts/101.first-light.html': FIRST,
      'posts/102.paid-notes.html': '<p>For members.</p>',
      'posts/104.archive.html': '<p>Older things.</p>',
      'email_list.example.csv': 'email\nana@example.com\n',
    }),
  );
  const fetch = ((url: string) =>
    Promise.resolve(
      url.endsWith('/a.png')
        ? new Response(png, { status: 200 })
        : new Response('gone', { status: 404 }),
    )) as typeof globalThis.fetch;
  return { file, deps: { fetch, now: () => new Date('2026-11-14T00:00:00Z') } };
}

function site() {
  const root = mkdtempSync(join(tmpdir(), 'shinuchi-import-'));
  return root;
}

describe('the ZIP and CSV readers', () => {
  it('reads stored and deflated entries by name, leaving folders out', () => {
    for (const method of [0, 8] as const) {
      const entries = readZip(
        zip({ 'posts.csv': 'a,b\n1,2\n', 'posts/x.html': '<p>é</p>' }, method),
      );
      expect([...entries.keys()]).toEqual(['posts.csv', 'posts/x.html']);
      expect(entries.get('posts/x.html')?.toString('utf8')).toBe('<p>é</p>');
    }
  });

  it("refuses a file that isn't a ZIP", () => {
    expect(() => readZip(Buffer.from('not a zip at all, just some text'))).toThrow(/isn't a ZIP/);
  });

  it('reads quoted fields with commas, doubled quotes and line breaks', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi""\nthen"\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthen'],
    ]);
    expect(csvRecords('﻿post_id,title\n1.a,A\n')).toEqual([{ post_id: '1.a', title: 'A' }]);
  });
});

describe('the helpers', () => {
  it('makes ids as the CMS does: 26 lowercase base32 characters', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newPostId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[a-z2-7]{26}$/);
  });

  it('cuts long text at a word, with an ellipsis', () => {
    expect(fit('short', 10)).toBe('short');
    expect(fit('one two three four', 12)).toBe('one two…');
  });

  it("finds the publication's address from its subscribe widget", () => {
    const widget = `<div data-component-name="SubscribeWidgetToDOM" data-attrs="${attrs({ url: 'https://www.example.com/subscribe?' })}"></div>`;
    const other = '<p><a href="https://other.substack.com/p/x">x</a></p>';
    expect(publicationOrigin([widget, other, other])).toBe('https://www.example.com');
    expect(publicationOrigin([other])).toBe('https://other.substack.com');
    expect(publicationOrigin(['<p>none</p>'])).toBeNull();
  });

  it("spells a heading's anchor as Substack does: letters only, words joined by hyphens", () => {
    expect(substackAnchor('(1) The Scale Problem')).toBe('the-scale-problem');
    expect(substackAnchor('4.1 Key Variables & What They Represent')).toBe(
      'key-variables-and-what-they-represent',
    );
    expect(substackAnchor('(4) Formulating the Problem Statement(Mathematically)')).toBe(
      'formulating-the-problem-statementmathematically',
    );
    expect(substackAnchor("How It's Organized - (Code Based Navigation)")).toBe(
      'how-its-organized-code-based-navigation',
    );
    expect(substackAnchor('A 4K poster or the film in 1080p, not both')).toBe(
      'a-k-poster-or-the-film-in-p-not-both',
    );
  });

  it('turns a Substack slug that the loader would refuse into a folder name it takes', () => {
    const rules = {
      isSlug: (v: string) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) && v.length <= 80,
      isReserved: (v: string) => v === 'archive',
      max: 80,
    };
    const none = () => false;
    expect(folderFor('archive', none, rules)).toBe('archive-post');
    expect(folderFor('Café_Notes', none, rules)).toBe('cafe-notes');
    expect(folderFor('a'.repeat(50) + '-' + 'b'.repeat(50), none, rules)).toBe('a'.repeat(50));
    expect(folderFor('taken', (n) => n === 'taken', rules)).toBe('taken-2');
  });
});

describe('shinuchi import substack', () => {
  it('writes each published post with its images, and reports what it did', async () => {
    const { file, deps } = await exportZip();
    const root = site();
    const out: string[] = [];
    const code = await importSubstack(
      root,
      file,
      undefined,
      { out: (l) => out.push(l), err: (l) => out.push(l) },
      deps,
    );
    expect(code).toBe(0);
    const posts = join(root, 'src/content/posts');
    expect(readdirSync(posts).sort()).toEqual(['archive-post', 'first-light', 'paid-notes']);

    const first = readFileSync(join(posts, 'first-light/index.md'), 'utf8');
    const [, front = '', body] = /^---\n([\s\S]*?)---\n\n([\s\S]*)$/.exec(first) ?? [];
    const data = parse(front) as Record<string, unknown>;
    expect(data).toMatchObject({
      title: 'First light',
      subtitle: 'A subtitle, with a comma',
      date: '2025-03-04T06:30:00Z',
      draft: false,
      email: { send: false },
      import: { source: 'substack', id: '101', url: 'https://example.substack.com/p/first-light' },
    });
    expect(String(data.id)).toMatch(/^[a-z2-7]{26}$/);
    expect(body).toBe(
      'Morning. As I wrote in [the archive](/archive-post/).[^1]\n\n' +
        '![A wide field](./image-1.webp "The field at dawn")\n\n' +
        '![](https://substack-post-media.s3.amazonaws.com/public/images/missing.png)\n\n' +
        '[^1]: A note.\n',
    );
    const image = await sharp(join(posts, 'first-light/image-1.webp')).metadata();
    expect([image.format, image.width, image.height]).toEqual(['webp', 2400, 800]);

    const paid = parse(
      /^---\n([\s\S]*?)---/.exec(readFileSync(join(posts, 'paid-notes/index.md'), 'utf8'))?.[1] ??
        '',
    ) as Record<string, unknown>;
    expect(paid).toMatchObject({ title: 'Paid notes: "members"', draft: true });

    // "archive" is the site's own page, so the post moved, and its /p/ link follows it.
    expect(JSON.parse(readFileSync(join(root, 'src/settings/redirects.json'), 'utf8'))).toEqual({
      rules: [{ from: '/p/archive', to: '/archive-post/', status: 301 }],
    });

    const report = out.join('\n');
    expect(report).toContain('**3 posts** from https://example.substack.com');
    expect(report).toContain('`paid-notes`: Paid notes: "members"');
    expect(report).toContain("1 image couldn't be downloaded");
    expect(report).toContain('1 image has no description (alt text)');
    expect(report).toContain('`archive` → `archive-post`');
    // A draft is counted, never named: its title may be private, and the report is pushed and logged.
    expect(report).toContain('Drafts on Substack, which were never published: 1\n');
    expect(report).not.toContain('Not yet');
    expect(report).toContain('Posts with no text in the export: 1 (No file)');
    // The subscriber list in the ZIP is never written anywhere.
    expect(JSON.stringify(readdirSync(root, { recursive: true }))).not.toContain('.csv');
  });

  it('explains a ZIP without posts.csv, and a missing file', async () => {
    const root = site();
    const err: string[] = [];
    const io = { out: () => undefined, err: (l: string) => err.push(l) };
    const file = join(root, 'subscribers.zip');
    writeFileSync(file, zip({ 'email_list.csv': 'email\n' }));
    expect(await importSubstack(root, file, undefined, io)).toBe(1);
    expect(err.join()).toContain('has no posts.csv');
    expect(await importSubstack(root, 'nowhere.zip', undefined, io)).toBe(1);
    expect(err.join()).toContain("There's no file at");
  });

  it('refuses an entry that unpacks past its stated size, before it fills memory', () => {
    // 64 MB of zeros deflates to about 64 KB; the archive claims 1 KB.
    const bomb = zip({ 'posts.csv': Buffer.alloc(64 * 1024 * 1024) }, 8, { 'posts.csv': 1024 });
    const used = process.memoryUsage().arrayBuffers;
    expect(() => readZip(bomb)).toThrow(ZipError);
    expect(process.memoryUsage().arrayBuffers - used).toBeLessThan(16 * 1024 * 1024);
  });

  it('keeps every post inside the posts folder, whatever its Substack id says', async () => {
    const csv = [
      'post_id,post_date,is_published,email_sent_at,inbox_sent_at,type,audience,title,subtitle,podcast_url',
      '401.../../escape,2025-03-01T06:30:00.000Z,true,,,newsletter,everyone,Escape,,',
      '402./etc/passwd,2025-03-02T06:30:00.000Z,true,,,newsletter,everyone,Root,,',
    ].join('\r\n');
    const file = join(mkdtempSync(join(tmpdir(), 'shinuchi-export-')), 'export.zip');
    writeFileSync(
      file,
      zip({
        'posts.csv': `\uFEFF${csv}`,
        'posts/401.../../escape.html': '<p>one</p>',
        'posts/402./etc/passwd.html': '<p>two</p>',
      }),
    );
    const root = site();
    const io = { out: () => undefined, err: () => undefined };
    const deps = { fetch: globalThis.fetch, now: () => new Date('2026-11-14T00:00:00Z') };
    expect(await importSubstack(root, file, undefined, io, deps)).toBe(0);
    // Both land as folders of their own under the posts folder, and nothing else is written.
    const posts = join(root, 'src/content/posts');
    expect(readdirSync(posts)).toHaveLength(2);
    expect(readdirSync(root).sort()).toEqual(['src']);
    expect(readdirSync(join(root, 'src')).sort()).toEqual(['content', 'settings']);
  });

  it('reports a title as shortened only when it was, and names a blank title after its folder', async () => {
    const csv = [
      'post_id,post_date,is_published,email_sent_at,inbox_sent_at,type,audience,title,subtitle,podcast_url',
      '311.spring-notes,2025-03-01T06:30:00.000Z,true,,,newsletter,everyone,Notes\u00a0on  spring,,',
      '312.blank-title,2025-03-02T06:30:00.000Z,true,,,newsletter,everyone,   ,,',
    ].join('\n');
    const file = join(mkdtempSync(join(tmpdir(), 'shinuchi-export-')), 'export.zip');
    writeFileSync(
      file,
      zip({
        'posts.csv': csv,
        'posts/311.spring-notes.html': '<p>one</p>',
        'posts/312.blank-title.html': '<p>two</p>',
      }),
    );
    const root = site();
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: () => undefined };
    expect(
      await importSubstack(root, file, undefined, io, {
        fetch: globalThis.fetch,
        now: () => new Date('2026-11-14T00:00:00Z'),
      }),
    ).toBe(0);
    const posts = join(root, 'src/content/posts');
    const titles = readdirSync(posts)
      .map(
        (folder) =>
          /\ntitle: (.*)\n/.exec(readFileSync(join(posts, folder, 'index.md'), 'utf8'))?.[1],
      )
      .sort();
    expect(titles).toEqual(['Notes on spring', 'blank title']);
    expect(out.join('\n')).not.toContain('was shortened');
  });

  it('keeps a failed image whose address may grant access out of the post and the report', async () => {
    const csv = [
      'post_id,post_date,is_published,email_sent_at,inbox_sent_at,type,audience,title,subtitle,podcast_url',
      '501.signed,2025-03-01T06:30:00.000Z,true,,,newsletter,everyone,Signed,,',
    ].join('\n');
    const html =
      '<p><img alt="A field" src="https://example.com/field.jpg?sig=secret-marker"></p>' +
      '<div class="captioned-image-container"><figure><img src="https://ada:pw@example.com/b.png" alt=""><figcaption>Cap</figcaption></figure></div>' +
      '<p><img alt="Plain" src="https://example.com/plain.png"></p>';
    const file = join(mkdtempSync(join(tmpdir(), 'shinuchi-export-')), 'export.zip');
    writeFileSync(file, zip({ 'posts.csv': csv, 'posts/501.signed.html': html }));
    const root = site();
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: (l: string) => out.push(l) };
    const deps = {
      fetch: (() => Promise.resolve(new Response(null, { status: 503 }))) as typeof fetch,
      now: () => new Date('2026-11-14T00:00:00Z'),
    };
    expect(await importSubstack(root, file, undefined, io, deps)).toBe(0);
    const post = readFileSync(join(root, 'src/content/posts/signed/index.md'), 'utf8');
    const report = out.join('\n');
    for (const text of [post, report]) {
      expect(text).not.toContain('secret-marker');
      expect(text).not.toContain('ada:pw');
    }
    expect(post).toContain('\\[Image to upload again: A field]');
    expect(post).toContain('\\[Image to upload again]');
    // An ordinary address still becomes a link to the original, as before.
    expect(post).toContain('![Plain](https://example.com/plain.png)');
    expect(report).toContain('- 2 images couldn’t be downloaded'.replace('’', "'"));
    expect(report).toContain('`signed`: image 1');
    expect(report).toContain('`signed`: image 2');
  });

  it('leaves out posts imported before, so running it again adds no copies', async () => {
    const { file, deps } = await exportZip();
    const root = site();
    const io = { out: () => undefined, err: () => undefined };
    expect(await importSubstack(root, file, undefined, io, deps)).toBe(0);
    const posts = join(root, 'src/content/posts');
    const first = readdirSync(posts).sort();
    const redirects = join(root, 'src/settings/redirects.json');
    const rulesBefore = existsSync(redirects) ? readFileSync(redirects, 'utf8') : null;
    const out: string[] = [];
    const again = await importSubstack(
      root,
      file,
      undefined,
      { out: (l) => out.push(l), err: (l) => out.push(l) },
      deps,
    );
    expect(again).toBe(1);
    expect(readdirSync(posts).sort()).toEqual(first);
    expect(existsSync(redirects) ? readFileSync(redirects, 'utf8') : null).toBe(rulesBefore);
    expect(out.join('\n')).toContain('imported before');
  });

  it('gives posts with no slug or the same slug a folder each', async () => {
    const csv = [
      'post_id,post_date,is_published,email_sent_at,inbox_sent_at,type,audience,title,subtitle,podcast_url',
      '301,2025-03-01T06:30:00.000Z,true,,,newsletter,everyone,One,,',
      '302,2025-03-02T06:30:00.000Z,true,,,newsletter,everyone,Two,,',
      '303.same,2025-03-03T06:30:00.000Z,true,,,newsletter,everyone,Three,,',
      '304.same,2025-03-04T06:30:00.000Z,true,,,newsletter,everyone,Four,,',
    ].join('\n');
    const file = join(mkdtempSync(join(tmpdir(), 'shinuchi-export-')), 'export.zip');
    writeFileSync(
      file,
      zip({
        'posts.csv': csv,
        'posts/301.html': '<p>one</p>',
        'posts/302.html': '<p>two</p>',
        'posts/303.same.html': '<p>three</p>',
        'posts/304.same.html': '<p>four</p>',
      }),
    );
    const root = site();
    const io = { out: () => undefined, err: () => undefined };
    expect(
      await importSubstack(root, file, undefined, io, {
        fetch: globalThis.fetch,
        now: () => new Date('2026-11-14T00:00:00Z'),
      }),
    ).toBe(0);
    const posts = join(root, 'src/content/posts');
    const titles = readdirSync(posts)
      .map(
        (folder) =>
          /\ntitle: (.*)\n/.exec(readFileSync(join(posts, folder, 'index.md'), 'utf8'))?.[1],
      )
      .sort();
    expect(titles).toEqual(['Four', 'One', 'Three', 'Two']);
    // /p/same is the first post's address, so it gets no redirect to the second.
    expect(existsSync(join(root, 'src/settings/redirects.json'))).toBe(false);
  });

  it('takes a described opening image as the cover, links podcasts to their audio, and points heading links here', async () => {
    const png = await sharp({
      create: { width: 800, height: 400, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
    const pub = 'https://example.substack.com';
    const img = (name: string, alt: string) =>
      `<div class="captioned-image-container"><figure><img src="https://substack-post-media.s3.amazonaws.com/public/images/${name}.png" alt="${alt}"></figure></div>`;
    const csv = [
      'post_id,post_date,is_published,email_sent_at,inbox_sent_at,type,audience,title,subtitle,podcast_url',
      '201.cover-post,2025-03-04T06:30:00.000Z,true,,,newsletter,everyone,Cover post,,',
      '202.episode,2025-03-05T06:30:00.000Z,true,,,podcast,everyone,An episode,,',
    ].join('\n');
    const file = join(mkdtempSync(join(tmpdir(), 'shinuchi-export-')), 'export.zip');
    writeFileSync(
      file,
      zip({
        'posts.csv': csv,
        'posts/201.cover-post.html': `${img('a', 'A lake at dawn')}<h2>(1) The Scale Problem</h2><p>See <a href="${pub}/i/201/the-scale-problem">above</a>.</p><h2>4.1 Key Variables &amp; What They&nbsp;Represent</h2><p>Hi.</p>`,
        'posts/202.episode.html': `${img('b', '')}<p>Listen: <a href="${pub}/i/201/key-variables-and-what-they-represent">variables</a>, <a href="${pub}/i/201/gone">gone</a> and <a href="${pub}/p/cover-post">the post</a>.</p><div data-component-name="SubscribeWidgetToDOM" data-attrs="${attrs({ url: `${pub}/subscribe?` })}"></div>`,
      }),
    );
    const fetch = (() =>
      Promise.resolve(new Response(png, { status: 200 }))) as typeof globalThis.fetch;
    const root = site();
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: (l: string) => out.push(l) };
    expect(await importSubstack(root, file, undefined, io, { fetch, now: () => new Date() })).toBe(
      0,
    );
    const read = (slug: string) => {
      const [, front = '', body = ''] =
        /^---\n([\s\S]*?)---\n\n([\s\S]*)$/.exec(
          readFileSync(join(root, 'src/content/posts', slug, 'index.md'), 'utf8'),
        ) ?? [];
      return { front: parse(front) as Record<string, unknown>, body };
    };

    const cover = read('cover-post');
    expect(cover.front).toMatchObject({ cover: './image-1.webp', coverAlt: 'A lake at dawn' });
    expect(cover.body).toBe(
      '## (1) The Scale Problem\n\nSee [above](#1-the-scale-problem).\n\n' +
        '## 4.1 Key Variables & What They Represent\n\nHi.\n',
    );

    const episode = read('episode');
    expect(episode.front.cover).toBeUndefined();
    expect(episode.body).toBe(
      `[The audio is on the original post](${pub}/p/episode)\n\n![](./image-1.webp)\n\n` +
        'Listen: [variables](/cover-post/#41-key-variables--what-they-represent), ' +
        '[gone](/cover-post/) and [the post](/cover-post/).\n',
    );

    const report = out.join('\n');
    expect(report).toContain('1 post opens with an image that can be the cover');
    expect(report).toContain('Substack podcast episode, as a link to the original post: 1');
    expect(report).toContain('Link to a heading that is no longer there, as a link to its post: 1');
  });
});
