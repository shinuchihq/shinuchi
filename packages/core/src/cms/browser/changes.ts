// The Changes page (CP-0028; Writer and CMS tab, Changes page), opened inside the editor through
// registerCustomPage. It lists what is saved but not on the site, and puts any of it back to how
// readers have it, in one commit marked [skip ci], so the site itself never changes here. Plain DOM,
// no framework.
import { changedItems, putBack, textPath, type Item, type Put, type Tree } from './changes-list.js';
import {
  hasText,
  planAll,
  planUndo,
  readFacts,
  standsApart,
  type Entry,
  type Facts,
} from './changes-plan.js';
import {
  changesRepository,
  savedAt,
  UnsureError,
  type Build,
  type ChangesRepository,
  type Seen,
} from './changes-repository.js';
import {
  actionOf,
  doneText,
  messageFor,
  metaOf,
  nameOf,
  plural,
  questionFor,
  questionForAll,
  type Question,
} from './changes-words.js';
import { ago } from './status.js';
import { githubFetch, githubToken, storedUser } from './token.js';

const UNDO_UPGRADE =
  'https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/upgrading.md#undo-an-upgrade';
const MEANWHILE =
  'Something else was saved just now, so nothing was undone. Look at the list again.';
const NOT_PUT_BACK =
  'Something else was saved there just now, so nothing was put back. Look at the list again.';

type Child = Node | string | null;
function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children.filter((c) => c !== null));
  return element;
}
const $ = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`The page has no #${id}`);
  return element;
};
const said = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong. Reload the page and try again.';

const main = $('changes');
const { repo = '', branch = 'main', live = 'live', folder = '' } = main.dataset;
const waits = main.dataset.waits !== undefined;
const dialog = $('dialog') as HTMLDialogElement;
const go = $('dialog-go') as HTMLButtonElement;
const cancel = $('dialog-cancel') as HTMLButtonElement;
const all = $('all') as HTMLButtonElement;
const again = $('put-back') as HTMLButtonElement;

let repository: ChangesRepository | null = null;
let seen: Seen | null = null;
let entries: Entry[] = [];
/** One undo at a time, and no reading in the middle of one. */
let busy = false;
/** What each undo on this visit took away, newest last, for Put it back. */
let undone: { paths: string[]; before: Tree; after: Tree; entries: Entry[] }[] = [];

function say(text: string, focus = false): void {
  $('status').textContent = text;
  if (focus) $('status').focus();
}
function alarm(text: string | null): void {
  $('message').textContent = text;
  $('message').hidden = text === null;
}
function lock(on: boolean): void {
  busy = on;
  for (const button of document.querySelectorAll('button')) button.disabled = on;
}

// ---- The list ----

/** Where the editor opens it: an entry by its file's path in its folder, without the extension. */
function addressOf({ kind, name, state }: Entry): string | null {
  if (state === 'deleted') return null;
  const entry = encodeURIComponent(name);
  switch (kind) {
    case 'post':
      return `/admin/#/collections/posts/entries/${entry}/index`;
    case 'page':
    case 'author':
    case 'tag':
      return `/admin/#/collections/${kind}s/entries/${entry}`;
    case 'settings':
      return name === 'design'
        ? '/admin/#/pages/design'
        : `/admin/#/collections/settings/entries/${name === 'custom' ? 'custom-css' : entry}`;
    case 'block':
      return '/admin/#/pages/blocks';
    default:
      return null;
  }
}

function row(entry: Entry): HTMLLIElement {
  if (entry.kind === 'other') {
    const first = entry.paths[0] ?? '';
    const more = entry.paths.length > 1 ? ` and ${plural(entry.paths.length - 1, 'more')}` : '';
    return make(
      'li',
      {},
      make(
        'span',
        { className: 'what' },
        make('span', { className: 'title', textContent: 'Files changed on GitHub' }),
        make(
          'span',
          { className: 'meta' },
          `${first}${more.replace(/mores$/, 'more')}. This is an update, or an edit made on GitHub. `,
          make('a', {
            href: UNDO_UPGRADE,
            target: '_blank',
            rel: 'noopener',
            textContent: 'How to undo an update',
          }),
        ),
      ),
    );
  }
  const href = addressOf(entry);
  const name = entry.kind === 'settings' ? nameOf(entry) : entry.title;
  const title = make('span', { className: 'title' });
  title.append(href === null ? name : make('a', { href, target: '_top', textContent: name }));
  const when = entry.at === null ? null : ago(Date.now() - entry.at.getTime());
  const button = make('button', {
    type: 'button',
    className: 'quiet',
    textContent: actionOf(entry),
  });
  button.setAttribute('aria-label', `${actionOf(entry)}: ${name}`);
  button.addEventListener('click', () => {
    choose(entry);
  });
  return make(
    'li',
    {},
    make(
      'span',
      { className: 'what' },
      title,
      make('span', { className: 'meta', textContent: metaOf(entry, when) }),
    ),
    button,
  );
}

function draw(): void {
  const shown = entries.filter((e) => !e.draft);
  const drafts = entries.filter((e) => e.draft);
  $('list').replaceChildren(...shown.map(row));
  $('list').hidden = shown.length === 0;
  $('intro').hidden = shown.length === 0;
  $('draft-list').replaceChildren(...drafts.map(row));
  $('drafts').hidden = drafts.length === 0;
  const { undo } = planAll(entries);
  all.textContent = `Undo all ${plural(undo.length, 'change')}`;
  $('all-row').hidden = undo.length < 2;
  again.hidden = undone.length === 0;
}

const nothingWaits = (): string =>
  entries.length === 0
    ? 'Everything you’ve saved is on your site.'
    : entries.every((e) => e.draft)
      ? 'Apart from your drafts, everything you’ve saved is on your site.'
      : '';

/** Works the list out again from what was read, and reads the texts it hasn't seen. */
async function take(next: Seen): Promise<void> {
  if (repository === null) return;
  const { liveTree, savedTree } = next;
  const items = changedItems(liveTree, savedTree);
  const shaOf = (item: Item, tree: Tree): string | null => {
    if (!hasText(item.kind)) return null;
    // The whole folder, because a post whose picture changed has the same text on both sides.
    const own = item.kind === 'post' ? [item.name, item.was].filter((n) => n !== null) : [];
    const paths = [...item.paths, ...own.map((name) => `src/content/posts/${name}/index.md`)];
    const path = textPath(
      item,
      paths.filter((p) => tree.has(p)),
    );
    return path === null ? null : (tree.get(path)?.sha ?? null);
  };
  const shas = items.flatMap((i) => [shaOf(i, liveTree), shaOf(i, savedTree)]);
  const asked = items.map(savedAt).filter((p) => p !== null);
  const { texts, saves } = await repository.details(
    next,
    shas.filter((s) => s !== null),
    asked,
  );
  const factsOf = async (item: Item, tree: Tree): Promise<Facts | null> => {
    const sha = shaOf(item, tree);
    const text = sha === null ? undefined : texts.get(sha);
    return text === undefined ? null : readFacts(item, text);
  };
  const facts = new Map<string, { live: Facts | null; saved: Facts | null }>();
  for (const item of items)
    facts.set(item.key, {
      live: await factsOf(item, liveTree),
      saved: await factsOf(item, savedTree),
    });
  // A post whose address and words both changed is told by the ID its text keeps.
  const moved = changedItems(liveTree, savedTree, (gone, added) => {
    const id = facts.get(gone.key)?.live?.id ?? null;
    return id !== null && id === facts.get(added.key)?.saved?.id;
  });
  const me = storedUser()?.login;
  const found = moved.map((item): Entry => {
    const old = item.was === null ? undefined : facts.get(`${item.kind}:${item.was}`);
    const now = facts.get(item.key);
    const [onLive, saved] = [old?.live ?? now?.live ?? null, now?.saved ?? null];
    const path = savedAt(item);
    const save = path === null ? undefined : saves.get(path);
    return {
      ...item,
      live: onLive,
      saved,
      title: (saved ?? onLive)?.title ?? item.name.split('/').at(-1) ?? item.name,
      draft: standsApart(onLive, saved),
      at: save?.at ?? null,
      by: save === undefined || save.login === me || save.name === '' ? null : save.name,
    };
  });
  const order = (e: Entry): number => (e.kind === 'other' ? -1 : (e.at?.getTime() ?? 0));
  entries = found.sort((a, b) => order(b) - order(a));
  seen = next;
  draw();
}

async function load(note: string | null = null): Promise<void> {
  if (busy) return;
  alarm(null);
  if (!waits) {
    say('Each save goes live by itself on this site, so nothing waits here.');
    return;
  }
  const token = githubToken();
  if (token === null) {
    say('Sign in to the editor to see your changes.');
    return;
  }
  lock(true);
  say('Looking for your changes…');
  try {
    repository ??= changesRepository({ repo, branch, live, folder, token, fetcher: githubFetch });
    const response = await fetch('/_shell/build.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('Your site didn’t answer. Reload the page in a minute.');
    const built = (await response.json()) as Partial<Build>;
    await take(
      await repository.read({ commit: built.commit ?? null, branch: built.branch ?? null }),
    );
    say(note === null ? nothingWaits() : '');
    alarm(note);
  } catch (error) {
    say('');
    alarm(said(error));
  } finally {
    lock(false);
  }
}

// ---- Undoing ----

let press: (() => void) | null = null;

function ask(question: Question, then: () => void): void {
  $('dialog-title').textContent = question.title;
  $('dialog-body').replaceChildren(
    ...question.body.map((text) => make('p', { textContent: text })),
  );
  $('dialog-status').hidden = true;
  go.textContent = question.go;
  cancel.textContent = question.cancel;
  press = then;
  dialog.showModal();
  cancel.focus();
}

function choose(entry: Entry): void {
  const plan = planUndo(entries, entry);
  const question = questionFor(entry, plan);
  if (question === null) void undo(plan.undo);
  else ask(question, () => void undo(plan.undo));
}

/** The editor loads again when this page is left, and its line counts again (status.ts). */
function tellEditor(): void {
  if (window.parent !== window) window.parent.postMessage('shell-undone', location.origin);
}

/** One commit; answers whether it was made. */
async function commit(
  puts: readonly Put[],
  message: string,
  changed: string,
  doing: string,
): Promise<boolean> {
  if (repository === null || seen === null || busy) return false;
  lock(true);
  alarm(null);
  say(doing);
  let reread = false;
  try {
    const answer = await repository.put(seen, puts, `[skip ci] ${message}`);
    if (answer === 'changed') {
      reread = true;
      return false;
    }
    // Not read again: GitHub may answer the next read from before the commit.
    await take(answer);
    tellEditor();
    return true;
  } catch (error) {
    say('');
    alarm(said(error));
    if (error instanceof UnsureError) {
      seen = null; // it may be undone: never send it twice
      entries = [];
      draw();
    }
    return false;
  } finally {
    lock(false);
    if (reread) await load(changed);
  }
}

async function undo(which: readonly Entry[]): Promise<void> {
  if (seen === null) return;
  const before = seen.savedTree;
  const paths = which.flatMap((e) => e.paths);
  const puts = putBack(paths, before, seen.liveTree);
  if (!(await commit(puts, messageFor(which), MEANWHILE, 'Undoing…'))) return;
  undone.push({ paths, before, after: seen.savedTree, entries: [...which] });
  draw();
  say(doneText(which), true);
}

/** Undoes the last undo, unless one of its files was saved again since. */
async function putItBack(): Promise<void> {
  const last = undone.at(-1);
  if (last === undefined || seen === null) return;
  const clean = (tree: Tree): boolean => putBack(last.paths, tree, last.after).length === 0;
  for (let tries = 0; tries < 3; tries++) {
    const now = seen as Seen | null;
    if (now === null) return;
    if (!clean(now.savedTree)) {
      undone = undone.slice(0, -1);
      draw();
      alarm(NOT_PUT_BACK);
      return;
    }
    const puts = putBack(last.paths, now.savedTree, last.before);
    const names = `Put back ${last.entries.length === 1 && last.entries[0] ? nameOf(last.entries[0]) : plural(last.entries.length, 'unpublished change')}`;
    if (await commit(puts, names, '', 'Putting it back…')) {
      undone = undone.slice(0, -1);
      draw();
      say(
        last.entries.length === 1
          ? 'Put back, as you had saved it.'
          : 'Put back, as you had saved them.',
        true,
      );
      return;
    }
    if ($('message').textContent !== '') return; // it failed, and the page says why
  }
  alarm(NOT_PUT_BACK);
}

go.addEventListener('click', () => {
  const then = press;
  press = null;
  dialog.close();
  then?.();
});
cancel.addEventListener('click', () => {
  dialog.close();
});
all.addEventListener('click', () => {
  const { undo: which, stay } = planAll(entries);
  const question = questionForAll(which, stay, {
    drafts: entries.filter((e) => e.draft).length,
    files: entries.some((e) => e.kind === 'other'),
  });
  ask(question, () => void undo(which));
});
again.addEventListener('click', () => void putItBack());
// Publish Changes was pressed above this page, in the editor: what it listed is on its way.
window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.data !== 'shell-live-moved') return;
  undone = [];
  void load();
});

void load();
