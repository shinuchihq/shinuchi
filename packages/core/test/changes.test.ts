// The Changes page (CP-0028): what it lists, what an undo takes with it, and the one commit it makes,
// against an in-memory GitHub (tests/fixtures/github.ts) whose branches are checked, not the calls.
import { describe, expect, it } from 'vitest';
import { FakeGitHub } from '../../../tests/fixtures/github.js';
import {
  changedItems,
  placeOf,
  putBack,
  readTree,
  withPut,
  type File,
  type Item,
} from '../src/cms/browser/changes-list.js';
import {
  planAll,
  planUndo,
  readFacts,
  SETTINGS,
  shows,
  standsApart,
  type Entry,
} from '../src/cms/browser/changes-plan.js';
import { changesRepository, UnsureError } from '../src/cms/browser/changes-repository.js';
import {
  doneText,
  messageFor,
  metaOf,
  questionFor,
  questionForAll,
} from '../src/cms/browser/changes-words.js';
import { settingsSchemas } from '../src/settings/schemas.js';

const tree = (files: Record<string, string>) =>
  new Map<string, File>(
    Object.entries(files).map(([path, sha]) => [path, { sha, mode: '100644' }]),
  );
const brief = (items: Item[]) =>
  items.map(({ key, state, was }) => `${key} ${state}${was === null ? '' : ` from ${was}`}`);

describe('what is listed', () => {
  it('counts a post and its pictures as one, and each other thing by its file', () => {
    const live = tree({
      'src/content/posts/boat/index.md': 'a',
      'src/content/posts/boat/fold.webp': 'b',
      'src/content/posts/sale/index.md': 'c',
      'src/content/posts/sale/shop.webp': 'd',
      'src/content/authors/ada.json': 'e',
      'src/settings/design.json': 'f',
      'src/content/pages/about.md': 'g',
      'package.json': 'h',
      'public/media/logo.svg': 'i',
    });
    const saved = tree({
      'src/content/posts/boat/index.md': 'a2',
      'src/content/posts/boat/fold.webp': 'b2',
      'src/content/posts/north/index.md': 'n',
      'src/content/authors/ada.json': 'e',
      'src/settings/design.json': 'f2',
      'src/content/pages/about.md': 'g',
      'src/content/tags/boats.json': 't',
      'src/blocks/maker/quiz.block.html': 'q',
      'src/content/recipes/soup/index.md': 'r',
      'src/styles/custom.css': 's',
      'package.json': 'h2',
      'pnpm-lock.yaml': 'l',
      'public/media/logo.svg': 'i2',
    });
    expect(brief(changedItems(live, saved)).sort()).toEqual([
      'block:maker/quiz new',
      'entry:recipes/soup new',
      'other: changed',
      'picture:logo.svg changed',
      'post:boat changed',
      'post:north new',
      'post:sale deleted',
      'settings:custom new',
      'settings:design changed',
      'tag:boats new',
    ]);
    expect(changedItems(live, live)).toEqual([]);
  });

  it('takes a post whose folder keeps a picture for deleted', () => {
    const live = tree({ 'src/content/posts/a/index.md': '1', 'src/content/posts/a/x.webp': '2' });
    expect(brief(changedItems(live, tree({ 'src/content/posts/a/x.webp': '2' })))).toEqual([
      'post:a deleted',
    ]);
    expect(brief(changedItems(live, tree({ 'src/content/posts/a/index.md': '1' })))).toEqual([
      'post:a changed',
    ]);
  });

  it('knows a post that moved by its text, or by its ID when that changed too', () => {
    const live = tree({
      'src/content/posts/old/index.md': '1',
      'src/content/posts/old/x.webp': 'p',
    });
    const moved = tree({
      'src/content/posts/new/index.md': '1',
      'src/content/posts/new/x.webp': 'p',
    });
    const [item] = changedItems(live, moved);
    expect(item).toMatchObject({ key: 'post:new', state: 'changed', was: 'old' });
    expect(withPut(moved, putBack(item?.paths ?? [], moved, live))).toEqual(live);
    const edited = tree({ 'src/content/posts/new/index.md': '2' });
    expect(changedItems(live, edited)).toHaveLength(2);
    expect(brief(changedItems(live, edited, () => true))).toEqual(['post:new changed from old']);
  });

  it('reads only the site’s folder of a repository, and no list GitHub cut short', () => {
    const answer = {
      truncated: false,
      tree: [
        { path: 'sites/blog/src', type: 'tree', sha: 'x', mode: '040000' },
        { path: 'sites/blog/src/settings/site.json', type: 'blob', sha: 'y', mode: '100644' },
        { path: 'sites/shop/src/settings/site.json', type: 'blob', sha: 'z', mode: '100644' },
      ],
    };
    expect([...(readTree(answer, 'sites/blog/') ?? [])]).toEqual([
      ['src/settings/site.json', { sha: 'y', mode: '100644' }],
    ]);
    expect(readTree({ ...answer, truncated: true }, '')).toBeNull();
    expect(readTree(null, '')).toBeNull();
  });

  it('names every settings file as the editor does', () => {
    const names = Object.keys(settingsSchemas);
    for (const name of names) {
      expect(placeOf(`src/settings/${name}.json`)).toEqual({ kind: 'settings', name });
      expect(SETTINGS).toHaveProperty(name);
    }
  });
});

/** A thing on the list, with its text on both sides; null where it isn't there. */
async function entry(
  key: string,
  live: string | null,
  saved: string | null,
  more: Partial<Entry> = {},
): Promise<Entry> {
  const [, kind = '', name = ''] = /^(\w+):(.*)$/.exec(key) ?? [];
  const item = {
    key,
    kind: kind as Entry['kind'],
    name,
    state: live === null ? 'new' : saved === null ? 'deleted' : 'changed',
    was: null,
    paths: [],
  } satisfies Item;
  const facts = async (text: string | null) =>
    text === null || item.kind === 'picture' ? null : readFacts(item, text);
  const [onLive, now] = [await facts(live), await facts(saved)];
  return {
    ...item,
    live: onLive,
    saved: now,
    title: (now ?? onLive)?.title ?? name,
    draft: standsApart(onLive, now),
    at: null,
    by: null,
    ...more,
  };
}
const post = (title: string, front = '', body = 'Words.') =>
  `---\ntitle: ${title}\n${front}---\n${body}\n`;
const keys = (entries: readonly Entry[]) => entries.map((e) => e.key);

describe('what an undo takes with it', () => {
  it('takes a new author and the posts by them together', async () => {
    const ada = await entry('author:ada', null, '{"name":"Ada"}');
    const north = await entry('post:north', null, post('Boats of the north', 'authors: [ada]\n'));
    const other = await entry('post:other', post('Other'), post('Other, longer'));
    const plan = planUndo([ada, north, other], ada);
    expect(keys(plan.undo)).toEqual(['author:ada', 'post:north']);
    expect(questionFor(ada, plan)).toEqual({
      title: 'Delete “Ada”?',
      body: [
        'It has never been published, so there is no older version to go back to.',
        '“Boats of the north” is by this author, and your site can’t be published without one.',
        'Undo both?',
      ],
      go: 'Undo both',
      cancel: 'Keep both',
    });
    // The post alone needs nothing else.
    expect(keys(planUndo([ada, north, other], north).undo)).toEqual(['post:north']);
  });

  it('brings a deleted author back with a post that was theirs', async () => {
    const ada = await entry('author:ada', '{"name":"Ada"}', null);
    const boat = await entry(
      'post:boat',
      post('Boat', 'authors: [ada]\n'),
      post('Boat', 'authors: [me]\n'),
    );
    const plan = planUndo([ada, boat], boat);
    expect(keys(plan.undo)).toEqual(['post:boat', 'author:ada']);
    expect(questionFor(boat, plan)?.body[1]).toBe(
      'Its author, “Ada”, has been deleted, and your site can’t be published without one.',
    );
  });

  it('follows the site’s main author', async () => {
    const ada = await entry('author:ada', null, '{"name":"Ada"}');
    const site = await entry('settings:site', '{"author":"me"}', '{"author":"ada"}');
    const plan = planUndo([ada, site], ada);
    expect(keys(plan.undo)).toEqual(['author:ada', 'settings:site']);
    expect(questionFor(ada, plan)?.body).toContain(
      'Site settings → Site names this author as the main author, and your site can’t be published without one.',
    );
  });

  it('never leaves two posts with one ID', async () => {
    const old = await entry('post:a', post('A', 'id: x1\n'), post('New A', 'id: x2\n'));
    const copy = await entry('post:b', null, post('B', 'id: x1\n'));
    expect(keys(planUndo([old, copy], old).undo)).toEqual(['post:a', 'post:b']);
  });

  it('takes a picture and the post that shows it together, and only names a photo or a block', async () => {
    const photo = await entry('picture:my boat.jpg', null, '');
    const list = await entry('picture:list.pdf', null, '');
    const quiz = await entry('block:maker/quiz', null, '---\ntitle: Quiz\n---\n');
    const north = await entry(
      'post:north',
      null,
      post(
        'North',
        '',
        '![A boat](/media/my%20boat.jpg) [List](/media/list.pdf)\n\n```block maker/quiz\n```',
      ),
    );
    const all = [photo, list, quiz, north];
    const both = planUndo(all, photo);
    expect(keys(both.undo)).toEqual(['picture:my boat.jpg', 'post:north']);
    expect(questionFor(photo, both)?.body[1]).toBe(
      '“North” shows this picture, and your site can’t be published without it.',
    );
    for (const used of [list, quiz]) {
      const plan = planUndo(all, used);
      expect(keys(plan.undo)).toEqual([used.key]);
      expect(questionFor(used, plan)?.body.at(-1)).toBe(
        '“North” uses this. It will be missing there.',
      );
    }
    expect(planUndo(all, north)).toMatchObject({ undo: [north], together: [], missing: [] });
    const ada = await entry('author:ada', '{}', '{"name":"Ada","avatar":"/media/my boat.jpg"}');
    expect(keys(planUndo([photo, ada], photo).undo)).toEqual(['picture:my boat.jpg']);
  });

  it('never leaves two at one address, or a redirect to nowhere', async () => {
    const moved = await entry(
      'post:fold',
      post('Boat', 'slug: boat\n'),
      post('Boat', 'slug: paper-boat\n'),
    );
    const taken = await entry('page:boat', null, '---\ntitle: The boat\n---\n');
    const plan = planUndo([moved, taken], moved);
    expect(keys(plan.undo)).toEqual(['post:fold', 'page:boat']);
    expect(questionFor(moved, plan)?.body[1]).toBe(
      '“The boat” has the same address as this post, and your site can’t be published with both.',
    );
    const hidden = await entry('page:boat', null, '---\ntitle: The boat\ndraft: true\n---\n');
    expect(keys(planUndo([moved, hidden], moved).undo)).toEqual(['post:fold']);

    const fresh = await entry('post:north', null, post('North'));
    const rules = (from: string, to: string) => JSON.stringify({ rules: [{ from, to }] });
    const led = await entry('settings:redirects', '{}', rules('/old/', '/north/'));
    const gone = planUndo([fresh, led], fresh);
    expect(keys(gone.undo)).toEqual(['post:north', 'settings:redirects']);
    expect(questionFor(fresh, gone)?.body[1]).toBe(
      'Site settings → Redirects sends readers to this, and your site can’t be published without it.',
    );
    expect(keys(planUndo([fresh, led], led).undo)).toEqual(['settings:redirects']);
    const was = await entry('settings:redirects', rules('/north/', '/'), '{}');
    expect(keys(planUndo([fresh, was], was).undo)).toEqual(['settings:redirects', 'post:north']);
  });

  it('tells a picture’s address from a longer one', () => {
    expect(shows('![x](/media/a.jpg)', 'a.jpg')).toBe(true);
    expect(shows('See /media/a.jpg.', 'a.jpg')).toBe(true);
    expect(shows('![x](/media/a.jpg.png)', 'a.jpg')).toBe(false);
    expect(shows('![x](/media/b/a.jpg)', 'a.jpg')).toBe(false);
  });

  it('undoes everything but the drafts and what they need', async () => {
    const ada = await entry('author:ada', null, '{"name":"Ada"}');
    const ben = await entry('author:ben', null, '{"name":"Ben"}');
    const draft = await entry('post:knots', null, post('Knots', 'draft: true\nauthors: [ada]\n'));
    const boat = await entry('post:boat', post('Boat'), post('Boat 2'));
    const north = await entry('post:north', null, post('North', 'authors: [ben]\n'));
    const files = await entry('other:', '', '');
    const { undo, stay } = planAll([ada, ben, draft, boat, north, files]);
    expect(keys(undo)).toEqual(['author:ben', 'post:boat', 'post:north']);
    expect(keys(stay)).toEqual(['author:ada']);
    expect(questionForAll(undo, stay, { drafts: 1, files: true })).toEqual({
      title: 'Undo all 3 changes?',
      body: [
        'Everything goes back to how it is on your site now.',
        'This deletes 1 new author, “Ben”; 1 new post, “North”.',
        'Your draft stays as it is.',
        '“Ada” stays too, because a draft needs it.',
        'The files changed on GitHub stay too.',
      ],
      go: 'Undo all',
      cancel: 'Keep my changes',
    });
  });

  it('keeps a post turned into a draft among the changes readers would see', async () => {
    const gone = await entry('post:a', post('A'), post('A', 'draft: true\n'));
    expect(gone.draft).toBe(false);
    expect(metaOf(gone, '2 hours ago')).toBe('Post, turned into a draft 2 hours ago');
    const still = await entry('post:b', post('B', 'draft: true\n'), post('B2', 'draft: true\n'));
    expect(still.draft).toBe(true);
  });
});

describe('the words', () => {
  it('say what happened to each thing', async () => {
    const boat = await entry('post:boat', post('Boat'), post('Boat 2'));
    expect(metaOf(boat, '10 minutes ago')).toBe('Post, changed 10 minutes ago');
    expect(metaOf({ ...boat, by: 'Ben' }, '1 day ago')).toBe('Post, changed by Ben 1 day ago');
    expect(metaOf({ ...boat, was: 'ship' }, null)).toBe('Post, address changed');
    expect(questionFor(boat, planUndo([boat], boat))).toEqual({
      title: 'Undo your changes to “Boat 2”?',
      body: [
        'The post goes back to how it is on your site now. Everything you saved in it since you last published goes away. Your site doesn’t change.',
      ],
      go: 'Undo',
      cancel: 'Keep my changes',
    });
    expect(doneText([boat])).toBe('Undone. “Boat 2” is as it is on your site.');
    const sale = await entry('post:sale', post('Sale'), null);
    expect(metaOf(sale, '1 day ago')).toBe('Post, deleted 1 day ago');
    expect(questionFor(sale, planUndo([sale], sale))).toBeNull();
    expect(doneText([sale])).toBe('Undone. “Sale” is back.');
    expect(messageFor([boat, sale])).toBe('Undo 2 unpublished changes');
    const layout = await entry('settings:layout', null, '{}');
    expect(metaOf(layout, null)).toBe('Changed');
    expect(questionFor(layout, planUndo([layout], layout))?.title).toBe(
      'Undo your changes to Site settings → Layout?',
    );
  });
});

describe('the commit', () => {
  const FILES = {
    'src/content/posts/boat/index.md': post('Boat'),
    'src/content/posts/sale/index.md': post('Sale'),
  };
  const site = (options: { folder?: string } = {}) => {
    const folder = options.folder ?? '';
    const github = new FakeGitHub(
      Object.fromEntries(Object.entries(FILES).map(([p, t]) => [folder + p, t])),
      { repo: 'o/s', branch: 'main', token: 't' },
    );
    github.publish();
    github.now = new Date('2027-01-01T10:00:00Z');
    const fetcher = ((url: string, init: RequestInit = {}) => {
      const answer = github.answer({
        method: init.method ?? 'GET',
        url,
        authorization: new Headers(init.headers).get('Authorization'),
        body: (init.body as string | undefined) ?? null,
      });
      return answer === null
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(new Response(answer.body, { status: answer.status }));
    }) as typeof fetch;
    const repository = changesRepository({
      repo: 'o/s',
      branch: 'main',
      live: 'live',
      folder,
      token: 't',
      fetcher,
    });
    return { github, repository };
  };
  const LIVE = { commit: null, branch: 'live' };

  it('gives the files their live version and leaves the rest, in any folder', async () => {
    for (const folder of ['', 'sites/blog/']) {
      const { github, repository } = site({ folder });
      const before = new Map(github.head.files);
      github.write(`${folder}src/content/posts/boat/index.md`, post('Boat 2'));
      github.write(`${folder}src/content/posts/sale/index.md`, null);
      github.write(`${folder}src/content/posts/new/index.md`, post('New'));
      const seen = await repository.read(LIVE);
      const items = changedItems(seen.liveTree, seen.savedTree);
      expect(items).toHaveLength(3);
      const puts = putBack(
        items.flatMap((i) => i.paths),
        seen.savedTree,
        seen.liveTree,
      );
      const done = await repository.put(seen, puts, '[skip ci] Undo');
      if (done === 'changed') throw new Error('changed');
      expect([...github.head.files].sort()).toEqual([...before].sort());
      expect(github.head.message).toBe('[skip ci] Undo');
      expect(changedItems(done.liveTree, done.savedTree)).toEqual([]);
      // And back again, on top of it.
      const back = putBack(
        [...done.savedTree.keys(), ...seen.savedTree.keys()],
        done.savedTree,
        seen.savedTree,
      );
      expect(await repository.put(done, back, 'Put back')).not.toBe('changed');
      expect(github.head.files.get(`${folder}src/content/posts/new/index.md`)).toBe(post('New'));
    }
  });

  it('undoes nothing when something was saved or published since', async () => {
    const { github, repository } = site();
    github.write('src/content/posts/boat/index.md', post('Boat 2'));
    const seen = await repository.read(LIVE);
    const puts = putBack(['src/content/posts/boat/index.md'], seen.savedTree, seen.liveTree);
    github.publish();
    expect(await repository.put(seen, puts, 'Undo')).toBe('changed');
    github.write('src/content/posts/boat/index.md', post('Boat 3'));
    expect(await repository.put(seen, puts, 'Undo')).toBe('changed');
    expect(github.head.files.get('src/content/posts/boat/index.md')).toBe(post('Boat 3'));
  });

  it('looks before it says anything when GitHub’s answer is lost, and says when it refused', async () => {
    const { github, repository } = site();
    github.write('src/content/posts/boat/index.md', post('Boat 2'));
    const seen = await repository.read(LIVE);
    const puts = putBack(['src/content/posts/boat/index.md'], seen.savedTree, seen.liveTree);
    github.next = 'refuse';
    await expect(repository.put(seen, puts, 'Undo')).rejects.toThrow('GitHub refused (403)');
    github.next = 'drop';
    await expect(repository.put(seen, puts, 'Undo')).rejects.not.toBeInstanceOf(UnsureError);
    expect(github.head.files.get('src/content/posts/boat/index.md')).toBe(post('Boat 2'));
    github.next = 'lost';
    expect(await repository.put(seen, puts, 'Undo')).not.toBe('changed');
    expect(github.head.files.get('src/content/posts/boat/index.md')).toBe(post('Boat'));
  });

  it('on a site still built from main, compares with the build, or a publish on its way', async () => {
    const { github, repository } = site();
    const built = { commit: github.head.oid.slice(0, 12), branch: 'main' };
    github.write('src/content/posts/boat/index.md', post('Boat 2'));
    // The editor makes live before the first publish, with the saves that wait.
    const publish = github.live;
    github.live = { ...github.head, message: '[skip ci] Update Post “boat”' };
    const waiting = await repository.read(built);
    expect(changedItems(waiting.liveTree, waiting.savedTree)).toHaveLength(1);
    expect(publish).not.toBeNull();
    github.now = new Date('2027-01-01T11:00:00Z');
    github.publish();
    const published = await repository.read(built);
    expect(changedItems(published.liveTree, published.savedTree)).toEqual([]);
    await expect(repository.read({ commit: null, branch: 'main' })).rejects.toThrow(
      'Press Publish Changes once',
    );
  });

  it('asks who saved each thing and when', async () => {
    const { github, repository } = site();
    github.author = 'ben';
    github.write('src/content/posts/boat/index.md', post('Boat 2'));
    const seen = await repository.read(LIVE);
    const sha = seen.savedTree.get('src/content/posts/boat/index.md')?.sha ?? '';
    const { texts, saves } = await repository.details(
      seen,
      [sha, sha],
      ['src/content/posts/boat', 'src/content/posts/none'],
    );
    expect(texts.get(sha)).toBe(post('Boat 2'));
    expect([...saves]).toEqual([
      ['src/content/posts/boat', { at: github.now, name: 'ben', login: 'ben' }],
    ]);
  });
});
