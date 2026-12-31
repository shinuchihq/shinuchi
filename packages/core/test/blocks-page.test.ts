// CP-0008, slice 3: what the Blocks page does without its page. It finds every use, never says a
// block fits when it can't know, saves exactly what was reviewed, and never overwrites or saves twice.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FakeGitHub } from '../../../tests/fixtures/github.js';
import {
  advisoryFor,
  githubGallery,
  parseAdvisories,
  parseCatalogue,
  readEntry,
  readGallery,
  sha256,
} from '../src/cms/blocks/gallery.js';
import { blocksPage } from '../src/cms/blocks/page.js';
import {
  githubRepository,
  RepositoryError,
  UnsureError,
  type Snapshot,
} from '../src/cms/blocks/repository.js';
import {
  describeField,
  exampleDocument,
  exampleFence,
  exampleHtml,
  installedBlocks,
  reviewBlock,
  type Review,
} from '../src/cms/blocks/review.js';
import { readContent, usedIn, usesOf, type ContentFile } from '../src/cms/blocks/uses.js';

const ROSEHIP = readFileSync(
  new URL(
    '../../../examples/kitchen-sink/src/blocks/rosehip/in-season.block.html',
    import.meta.url,
  ),
  'utf8',
);
const NAME = 'rosehip/in-season';
const PATH = `src/blocks/${NAME}.block.html`;
const change = (from: string, to: string, source = ROSEHIP): string => {
  expect(source).toContain(from);
  return source.replace(from, () => to);
};
const TOKEN = 'a-token';
const NOW = new Date('2027-01-10T12:00:00Z');

const use = (body = 'flowers:\n  - name: Ranunculus\n    price: £3\n') =>
  `\n\`\`\`block ${NAME}\n${body}\`\`\`\n`;
const post = (title: string, extra = '', body = use()) =>
  `---\ntitle: ${title}\ndate: 2027-01-01\n${extra}---\nWords.\n${body}`;

/** Two live posts, an unlisted one, a page, a draft and a post for later (CP-0008-3.md, 1). */
const SITE: Record<string, string> = {
  [PATH]: ROSEHIP,
  'src/content/posts/one/index.md': post('One'),
  'src/content/posts/two/index.md': post('Two', '', `${use()}\n${use()}`),
  'src/content/posts/hidden/index.md': post('Hidden', 'visibility: unlisted\n'),
  'src/content/posts/draft/index.md': post('Draft', 'draft: true\n'),
  'src/content/posts/later/index.md': post('Later', '').replace('2027-01-01', '2027-06-01T09:00'),
  'src/content/pages/shop.md': `---\ntitle: Shop\n---\n${use()}`,
  'src/content/posts/none/index.md': post('None', '', ''),
  'src/settings/site.json': '{}',
  'README.md': use(),
};

function world(files = SITE, folder = '') {
  const github = new FakeGitHub(
    Object.fromEntries(Object.entries(files).map(([path, text]) => [folder + path, text])),
    { repo: 'rosehip/site', branch: 'main', token: TOKEN },
  );
  const fetcher = ((url: string, init: RequestInit) => {
    const answer = github.answer({
      method: init.method ?? 'GET',
      url,
      authorization: new Headers(init.headers).get('authorization'),
      body: typeof init.body === 'string' ? init.body : null,
    });
    return answer === null
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve(new Response(answer.body, { status: answer.status }));
  }) as typeof fetch;
  const repository = githubRepository({
    repo: 'rosehip/site',
    branch: 'main',
    folder,
    token: TOKEN,
    fetcher,
  });
  return { github, repository, fetcher, folder };
}

async function contentOf(snapshot: Snapshot): Promise<ContentFile[]> {
  const files = await Promise.all(
    [...snapshot.content].map(([path, source]) =>
      readContent(path, source, { timeZone: 'Europe/London', now: NOW }),
    ),
  );
  return files.filter((f) => f !== null);
}
type Good = Extract<Review, { ok: true }>;
async function review(snapshot: Snapshot, source: string, folder = ''): Promise<Good> {
  const result = await reviewBlock(source, {
    snapshot,
    content: await contentOf(snapshot),
    folder,
  });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result;
}
const apply = (r: Good, repository: ReturnType<typeof world>['repository']) =>
  repository.save({ path: r.path, source: r.source, message: 'Add block' }, r.seen);

describe('finding uses', () => {
  it('counts real blocks, wherever Markdown allows them', async () => {
    const found = await usesOf(
      `${use()}\n- item\n\n  \`\`\`block rosehip/quiz\n  a: b\n  \`\`\`\n\n> ~~~~block menu\n> sections: []\n> ~~~~\n`,
    );
    expect(found.map((u) => u.name)).toEqual([NAME, 'rosehip/quiz', 'menu']);
    expect(found[1]?.raw).toEqual({ a: 'b' });
  });

  it('does not count examples inside code, comments or ordinary code blocks', async () => {
    const body = [
      `\`\`\`\`markdown${use()}\`\`\`\``,
      `<!--${use()}-->`,
      '    ```block rosehip/in-season\n    a: b\n    ```',
      '`block rosehip/in-season`',
      '```js block rosehip/in-season\n1\n```',
      '```block\na: b\n```',
    ].join('\n\n');
    expect(await usesOf(body)).toEqual([]);
  });

  it('keeps a use whose settings cannot be read', async () => {
    expect(await usesOf('```block a/b\nx: 1\nx: 2\n```')).toEqual([{ name: 'a/b', raw: null }]);
  });

  it('knows live, draft, scheduled and unlisted posts, and pages', async () => {
    const { repository } = world();
    const files = await contentOf(await repository.read());
    expect(
      Object.fromEntries(files.map((f) => [f.title, `${f.kind} ${f.entry} ${f.state}`])),
    ).toEqual({
      One: 'posts one Live',
      Two: 'posts two Live',
      Hidden: 'posts hidden Unlisted',
      Draft: 'posts draft Draft',
      Later: 'posts later Scheduled',
      Shop: 'pages shop Live',
      None: 'posts none Live',
    });
    const uses = usedIn(NAME, files).map((u) => [u.file.title, u.count]);
    expect(uses).toEqual([
      ['One', 1],
      ['Two', 2],
      ['Hidden', 1],
      ['Draft', 1],
      ['Later', 1],
      ['Shop', 1],
    ]);
  });
});

describe('reading the repository', () => {
  it('reads blocks and content at one commit, and nothing else', async () => {
    const { github, repository } = world({
      ...SITE,
      'src/blocks/x/link.block.html': 'symlink:../..',
    });
    const snapshot = await repository.read();
    expect(snapshot.head).toBe(github.head.oid);
    expect([...snapshot.blocks.keys()]).toEqual([PATH]);
    expect(snapshot.content.size).toBe(7);
    // A second read asks only for what changed.
    github.write('src/content/posts/one/index.md', post('One, edited'));
    github.asked = [];
    await repository.read();
    expect(github.asked).toEqual([
      'GET repos/rosehip/site/git/ref/heads/main',
      'GET repos/rosehip/site/git/trees/main?recursive=1',
      'query',
    ]);
  });

  it('asks by the commit when the branch’s files are another commit’s', async () => {
    const { github, repository } = world();
    github.write('src/content/posts/new/index.md', post('New'));
    github.treeBehind = 1;
    const snapshot = await repository.read();
    expect(snapshot.head).toBe(github.head.oid);
    expect(snapshot.content.has('src/content/posts/new/index.md')).toBe(true);
    expect(github.asked).toContain(
      `GET repos/rosehip/site/git/trees/${github.head.oid}?recursive=1`,
    );
  });

  it('reads every file of a big site, a few requests at a time', async () => {
    const posts = Object.fromEntries(
      Array.from({ length: 420 }, (_, i) => [
        `src/content/posts/p${String(i)}/index.md`,
        post(`Post ${String(i)}`),
      ]),
    );
    const { github, fetcher } = world({ ...SITE, ...posts });
    let now = 0;
    let most = 0;
    const slow = (async (url: string, init: RequestInit) => {
      now += 1;
      most = Math.max(most, now);
      await new Promise((resolve) => setTimeout(resolve, 1));
      now -= 1;
      return fetcher(url, init);
    }) as typeof fetch;
    const { content } = await githubRepository({
      repo: 'rosehip/site',
      branch: 'main',
      folder: '',
      token: TOKEN,
      fetcher: slow,
    }).read();
    expect(content.size).toBe(427);
    for (const [path, text] of Object.entries(posts)) expect(content.get(path)).toBe(text);
    expect(github.asked.filter((a) => a === 'query')).toHaveLength(9);
    expect(most).toBe(4);
  });

  it('keeps to the site’s own folder', async () => {
    const { github, repository, folder } = world(SITE, 'sites/blog/');
    github.write(PATH, ROSEHIP); // another site's, at the root
    const snapshot = await repository.read();
    expect([...snapshot.blocks.keys()]).toEqual([`sites/blog/${PATH}`]);
    expect((await review(snapshot, ROSEHIP, folder)).path).toBe(`sites/blog/${PATH}`);
  });

  it('refuses a partial answer rather than miss a use', async () => {
    const { github, repository } = world();
    github.truncateTree = true;
    await expect(repository.read()).rejects.toThrow(/only part/);
    github.truncateTree = false;
    github.missingBlobs = true;
    await expect(repository.read()).rejects.toThrow(/only part/);
    github.missingBlobs = false;
    github.readsFail = true;
    await expect(repository.read()).rejects.toThrow(/didn't answer/);
  });

  it('asks again for a long file GraphQL cut short', async () => {
    const { github, repository } = world();
    const long = SITE['src/content/posts/two/index.md'] ?? '';
    github.truncateBlob = long;
    const { content } = await repository.read();
    expect(content.get('src/content/posts/two/index.md')).toBe(long);
    expect(github.asked.filter((a) => a.includes('/git/blobs/'))).toHaveLength(1);
  });

  it('says when the sign-in ended', async () => {
    const { fetcher } = world();
    const other = githubRepository({
      repo: 'rosehip/site',
      branch: 'main',
      folder: '',
      token: 'old',
      fetcher,
    });
    await expect(other.read()).rejects.toThrow(/Sign in to the editor again/);
  });
});

describe('guarding every write', () => {
  const EMPTY = Object.fromEntries(Object.entries(SITE).filter(([path]) => path !== PATH));

  it('adds a new block as one file in one commit, byte for byte', async () => {
    const { github, repository } = world(EMPTY);
    const source = `${ROSEHIP}\r\n<!-- é 花 -->`;
    const r = await review(await repository.read(), source);
    expect(r).toMatchObject({ action: 'add', broken: [] });
    const before = github.head.files;
    const after = await apply(r, repository);
    expect(github.commits).toHaveLength(2);
    expect(github.head.files.get(PATH)).toBe(source);
    expect(github.head.files.size).toBe(before.size + 1);
    expect(after).toMatchObject({ head: github.head.oid });
    expect((after as Snapshot).blocks.get(PATH)).toBe(source);
  });

  it('refuses the same review twice, and then offers nothing to save', async () => {
    const { github, repository } = world(EMPTY);
    const r = await review(await repository.read(), ROSEHIP);
    const after = await apply(r, repository);
    // The same text is there, so it is saved; no second commit was made for it.
    expect(await apply(r, repository)).not.toBe('changed');
    expect(github.commits).toHaveLength(2);
    expect(await review(after as Snapshot, ROSEHIP)).toMatchObject({ action: 'same' });
  });

  it('updates with a new optional field, and touches just that file', async () => {
    const { github, repository } = world();
    const next = change(
      '      - { name: note, label: Note, widget: string, required: false }',
      '      - { name: note, label: Note, widget: string, required: false }\n      - { name: colour, label: Colour, widget: string, required: false }',
    );
    const r = await review(await repository.read(), next);
    expect(r).toMatchObject({ action: 'update', broken: [] });
    const before = github.head.files;
    await apply(r, repository);
    const changed = [...github.head.files].filter(([path, text]) => before.get(path) !== text);
    expect(changed.map(([path]) => path)).toEqual([PATH]);
  });

  it.each([
    [
      'a new required field',
      (s: string) =>
        change(
          '      - { name: price, label: Price, widget: string }',
          '      - { name: price, label: Price, widget: string }\n      - { name: stem, label: Stem, widget: string }',
          s,
        ).replace(/^(\s+- \{ name: (?:Ranunculus|Anemone))/gm, '$1, stem: long'),
      /Stem is missing/,
    ],
    [
      'a field of another type',
      (s: string) =>
        change(
          '{ name: price, label: Price, widget: string }',
          '{ name: price, label: Price, widget: number }',
          s,
        )
          .replace('£3 a stem', '3')
          .replace('£2.50 a stem', '2.5'),
      /Price must be a number/,
    ],
    [
      'a renamed field',
      (s: string) =>
        change(
          '{ name: price, label: Price, widget: string }',
          '{ name: cost, label: Cost, widget: string, required: false }',
          s,
        )
          .replaceAll('price:', 'cost:')
          .replaceAll('{{price}}', '{{cost}}'),
      /Price would no longer show/,
    ],
  ])('names every post %s would break, drafts too', async (_, edit, problem) => {
    const { repository } = world();
    const r = await review(await repository.read(), edit(ROSEHIP));
    expect(r.broken.map((b) => [b.file.title, b.use])).toEqual([
      ['One', 1],
      ['Two', 1],
      ['Two', 2],
      ['Hidden', 1],
      ['Draft', 1],
      ['Later', 1],
      ['Shop', 1],
    ]);
    for (const { problem: words } of r.broken) expect(words).toMatch(problem);
  });

  it('names posts that use a choice the new version drops', async () => {
    const choice = (options: string) =>
      change(
        '{ name: price, label: Price, widget: string }',
        `{ name: price, label: Price, widget: select, options: [${options}] }`,
      )
        .replace('£3 a stem', 'Low')
        .replace('£2.50 a stem', 'Low');
    const body = use('flowers:\n  - name: Rose\n    price: High\n');
    const { repository } = world({
      [PATH]: choice('Low, High'),
      'src/content/posts/one/index.md': post('One', '', body),
    });
    const r = await review(await repository.read(), choice('Low, Middle'));
    expect(r.broken).toMatchObject([
      { use: 1, problem: expect.stringMatching(/one of/) as string },
    ]);
  });

  it('does not blame an update for a use that was already broken', async () => {
    const { repository } = world({
      [PATH]: ROSEHIP,
      'src/content/posts/one/index.md': post('One', '', use('flowers: none\n')),
      'src/content/posts/two/index.md': post('Two', '', use('x: 1\nx: 2\n')),
    });
    const r = await review(await repository.read(), change('In season this week', 'In season'));
    expect(r.broken).toEqual([]);
  });

  it('removes only the definition', async () => {
    const { github, repository } = world();
    const seen = await repository.read();
    const size = github.head.files.size;
    const after = await repository.save({ path: PATH, source: null, message: 'Remove' }, seen);
    expect((after as Snapshot).blocks.has(PATH)).toBe(false);
    expect(github.head.files.has(PATH)).toBe(false);
    expect(github.head.files.size).toBe(size - 1);
  });

  it('stops when anything was saved since the check', async () => {
    const { github, repository } = world();
    const seen = await repository.read();
    const r = await review(seen, change('In season this week', 'In season'));
    github.write('src/content/posts/new/index.md', post('New'));
    const { head } = github;
    expect(await apply(r, repository)).toBe('changed');
    expect(await repository.save({ path: PATH, source: null, message: 'Remove' }, seen)).toBe(
      'changed',
    );
    expect(github.head).toBe(head);
  });

  it('never saves twice when GitHub’s answer is lost', async () => {
    const { github, repository } = world();
    const r = await review(await repository.read(), change('In season this week', 'In season'));
    github.next = 'lost';
    const after = await apply(r, repository);
    expect(after).toMatchObject({ head: github.head.oid });
    expect(github.commits).toHaveLength(2);
    expect(github.asked.filter((a) => a === 'mutation')).toHaveLength(1);
  });

  it('says nothing was saved when the request never arrived, and can try again', async () => {
    const { github, repository } = world();
    const r = await review(await repository.read(), change('In season this week', 'In season'));
    github.next = 'drop';
    await expect(apply(r, repository)).rejects.toThrow(/didn't answer/);
    expect(github.commits).toHaveLength(1);
    expect(await apply(r, repository)).toMatchObject({ head: github.head.oid });
    expect(github.commits).toHaveLength(2);
  });

  it('says so when nobody can tell', async () => {
    const { github, repository } = world();
    const r = await review(await repository.read(), change('In season this week', 'In season'));
    github.next = 'lost';
    github.readsFail = true;
    await expect(apply(r, repository)).rejects.toBeInstanceOf(UnsureError);
  });

  it('leaves the file when the writer may not save', async () => {
    const { github, repository } = world();
    const r = await review(await repository.read(), change('In season this week', 'In season'));
    github.next = 'refuse';
    const failed = apply(r, repository);
    await expect(failed).rejects.toBeInstanceOf(RepositoryError);
    await expect(failed).rejects.toThrow(/403/);
    expect(github.commits).toHaveLength(1);
  });
});

describe('the review', () => {
  const empty: Snapshot = { head: '', blocks: new Map(), content: new Map() };
  const errors = async (source: string, taken: string[] = []) => {
    const r = await reviewBlock(source, { snapshot: empty, content: [], folder: '', taken });
    return r.ok ? [] : r.errors.map((e) => e.message);
  };

  it('refuses what the build would leave out', async () => {
    expect(await errors('')).toHaveLength(1);
    expect(await errors('<p>Hello</p>')).toHaveLength(1);
    expect(await errors(change('tier: template', 'tier: magic'))).not.toEqual([]);
    expect(await errors(ROSEHIP.replace(/^example:[\s\S]*?^---/m, '---'))).not.toEqual([]);
    expect(
      await errors(change('name: rosehip/in-season', 'name: ../../settings/site')),
    ).not.toEqual([]);
    expect(await errors(ROSEHIP, [NAME])).toEqual([expect.stringMatching(/module/)]);
    const css = Array.from({ length: 900 }, (_, i) => {
      const h = createHash('md5').update(String(i)).digest('hex');
      return `.f${h.slice(0, 8)}{color:#${h.slice(8, 14)}}`;
    }).join('\n');
    expect(await errors(change('<style>', `<style>\n${css}\n`))).toEqual([
      expect.stringMatching(/4 KB/),
    ]);
  });

  it('describes fields in words', async () => {
    const r = await review(empty, ROSEHIP);
    expect(r.block.info.fields.map(describeField)).toEqual([
      'Flowers: a list of Name, Price, Photo, Photo description and Note',
    ]);
  });

  it('draws the example as a post would, whatever the example holds', async () => {
    const tricky = change(
      '    - { name: Ranunculus, price: £3 a stem, note: Until the end of March }',
      '    - { name: "~~~~ </style><script>alert(1)</script>", price: "yes", photo: /media/a.jpg, alt: A }',
    );
    const r = await review(empty, tricky);
    expect(exampleFence(r.block.info, r.block.file.example)).toMatch(/^~~~~~block /);
    const { html, warnings } = await exampleHtml(r.block, { language: 'en', timezone: 'UTC' });
    expect(warnings).toEqual([]);
    expect(html).toContain('data-shell-kind="rosehip/in-season"');
    expect(html).not.toContain('<script');
    expect(html).toContain('src="data:image/svg+xml');
    expect(html).not.toContain('/media/a.jpg');
  });

  it('keeps CSS inside its style element in the example’s page', async () => {
    const r = await review(empty, ROSEHIP);
    const page = exampleDocument(
      '<p>x</p>',
      {
        ...r.block,
        info: { ...r.block.info, css: 'a::after{content:"</style><script>1</script>"}' },
      },
      {
        language: 'en"><script>',
        frame: { htmlAttributes: {}, bodyAttributes: {} } as never,
      },
      'b{content:"</STYLE>"}<!--',
    );
    expect(page.match(/<\/style/gi)).toHaveLength(2);
    expect(page).not.toContain('<!--');
    expect(page).toContain('lang="en&quot;>');
  });

  it('shows a file that can’t be used, and one under another name', () => {
    const list = installedBlocks({
      ...empty,
      blocks: new Map([
        ['src/blocks/a/broken.block.html', 'nothing'],
        ['src/blocks/a/other.block.html', ROSEHIP],
        [PATH, ROSEHIP],
      ]),
    });
    expect(list.map((b) => [b.name, b.block !== null])).toEqual([
      ['a/broken', false],
      ['a/other', false],
      [NAME, true],
    ]);
  });
});

describe('the gallery', () => {
  const hash = createHash('sha256').update(ROSEHIP).digest('hex');
  const entry = {
    name: NAME,
    title: 'In season this week',
    description: 'Flowers.',
    license: 'CC0-1.0',
    tier: 'template',
    category: 'Shops',
    file: `blocks/${NAME}/in-season.block.html`,
    sha256: hash,
    updated: '2027-01-02',
    maintainers: ['rosehip'],
    formerly: [],
  };
  const catalogue = (...entries: object[]) => JSON.stringify({ version: 1, entries });

  it('lists newest first and leaves out what doesn’t read', () => {
    const list = parseCatalogue(
      catalogue(
        { ...entry, name: 'a/old', updated: '2026-01-01' },
        entry,
        { ...entry, name: '../x' },
        { ...entry, name: 'a/path', file: 'a/../../x.block.html' },
        { ...entry, name: 'a/away', file: 'https://thief.example/x.block.html' },
        { ...entry, name: 'a/hash', sha256: 'abc' },
        { ...entry, name: 'a/unread', tier: 'sealed' },
        { ...entry, name: 'a/read', tier: 'sealed', reviewed: true, updated: '2025-01-01' },
      ),
    );
    expect(list.map((e) => e.name)).toEqual([NAME, 'a/old', 'a/read']);
    expect(() => parseCatalogue('{"version":2,"entries":[]}')).toThrow();
    expect(() => parseCatalogue('not JSON')).toThrow();
  });

  it('gives only the version that was reviewed', async () => {
    const [good] = parseCatalogue(catalogue(entry));
    if (good === undefined) throw new Error('no entry');
    expect(await sha256(ROSEHIP)).toBe(hash);
    expect(await readEntry(good, () => Promise.resolve(ROSEHIP))).toBe(ROSEHIP);
    await expect(readEntry(good, () => Promise.resolve(`${ROSEHIP} `))).rejects.toThrow(/changed/);
  });

  it('matches advisories by version, or all of them', () => {
    const list = parseAdvisories(
      JSON.stringify({
        version: 1,
        advisories: [
          { name: NAME, sha256: [hash], date: '2027-01-03', message: 'Remove it.' },
          { name: 'a/b', sha256: [], date: '2027-01-03', message: 'Every version.' },
          { name: 'a/c' },
        ],
      }),
    );
    expect(list).toHaveLength(2);
    expect(advisoryFor(NAME, hash, list)?.message).toBe('Remove it.');
    expect(advisoryFor(NAME, 'f'.repeat(64), list)).toBeUndefined();
    expect(advisoryFor('a/b', 'f'.repeat(64), list)?.message).toBe('Every version.');
  });

  it('fails while the gallery is closed, and reads it once it opens', async () => {
    const { github, fetcher } = world();
    await expect(readGallery(githubGallery(TOKEN, fetcher))).rejects.toThrow('404');
    github.gallery = new Map([
      ['catalogue.json', catalogue(entry)],
      ['advisories.json', '{"version":1,"advisories":[]}'],
    ]);
    expect((await readGallery(githubGallery(TOKEN, fetcher))).entries).toHaveLength(1);
  });
});

it('the page carries the repository as text, never as markup', () => {
  const html = blocksPage({
    siteTitle: '<b>&"',
    repo: 'a/b"><script>',
    branch: 'main',
    folder: '',
    waits: false,
  });
  expect(html).not.toContain('<script>');
  expect(html).not.toContain('<b>');
  expect(html).not.toContain('data-waits');
});
