// The Blocks page (CP-0008; Writer and CMS tab, Blocks page), opened inside the editor through
// registerCustomPage. It reads the writer's repository with their own GitHub token, shows a block
// before anything is saved, and saves one commit made against the very files it checked. A block's
// own text only ever reaches this page as text; its example shows in a frame with no scripts and no
// origin. Plain DOM, no framework.
import {
  allFields,
  BLOCK_FILE_LIMITS,
  type BlockInfo,
  type FileError,
} from '../../markdown/block-file.js';
import {
  advisoryFor,
  githubGallery,
  readEntry,
  readGallery,
  sha256,
  type Advisory,
  type Gallery,
  type GalleryEntry,
} from '../blocks/gallery.js';
import {
  githubRepository,
  UnsureError,
  type Change,
  type Repository,
  type Snapshot,
} from '../blocks/repository.js';
import {
  describeField,
  exampleDocument,
  exampleHtml,
  installedBlocks,
  reviewBlock,
  versionText,
  type Installed,
  type Review,
} from '../blocks/review.js';
import { readContent, usedIn, type ContentFile } from '../blocks/uses.js';
import type { PreviewData } from '../preview/types.js';
import { blockComponents } from './block-components.js';
import { chartComponent } from './chart.js';
import { explorerComponent } from './explorer-component.js';
import { githubFetch, githubToken } from './token.js';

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
const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;
const said = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong. Reload the page and try again.';
const TIER = {
  template: 'Template, with no code of its own',
  sealed: 'Runs its own code, sealed off',
  module: 'From a module your site’s developer added',
};

const main = $('blocks');
const { repo = '', branch = 'main', folder = '' } = main.dataset;
const waits = main.dataset.waits !== undefined;
const dialog = $('dialog') as HTMLDialogElement;
const go = $('dialog-go') as HTMLButtonElement;
const cancel = $('dialog-cancel') as HTMLButtonElement;

let site: PreviewData;
let siteCss = '';
let repository: Repository | null = null;
/** The read under way, or the last one. It never rejects: the page says what went wrong. */
let reading: Promise<void> = Promise.resolve();
let gallery: Gallery | null = null;
let snapshot: Snapshot | null = null;
let content: ContentFile[] = [];
let installed: Installed[] = [];
/** SHA-256 of each installed file, by name. */
let hashes = new Map<string, string>();
/** The same of its text, which the live site's build records too. */
let versions = new Map<string, string>();
/** Which review is wanted: an answer for an older one is dropped. */
let generation = 0;
let saving = false;

function say(text: string, focus = false): void {
  $('status').textContent = text;
  if (focus) $('status').focus();
}
function alarm(text: string | null): void {
  $('message').textContent = text;
  $('message').hidden = text === null;
}

// ---- Lists ----

function entryLink({ kind, entry, title, state }: ContentFile): Node[] {
  // Sveltia names an entry by its file's path under the collection's folder, without the extension,
  // and a post's file is <name>/index.md (config.ts, each collection's `path`).
  const name = `${encodeURIComponent(entry)}${kind === 'posts' ? '/index' : ''}`;
  const link = make('a', {
    href: `/admin/#/collections/${kind}/entries/${name}`,
    target: '_top',
    textContent: title,
  });
  return state === 'Live' ? [link] : [link, document.createTextNode(` (${state.toLowerCase()})`)];
}

/** How much of a list of posts shows at first: a block can be in hundreds of them. */
const FIRST = 10;
function shortList(items: HTMLLIElement[]): HTMLElement {
  const first = make('ul', {}, ...items.slice(0, FIRST));
  const rest = items.slice(FIRST);
  if (rest.length === 0) return first;
  const more = make('summary', { textContent: `${String(rest.length)} more` });
  return make('div', {}, first, make('details', {}, more, make('ul', {}, ...rest)));
}

const usesList = (uses: { file: ContentFile; count: number }[]): HTMLElement =>
  shortList(
    uses.map(({ file, count }) =>
      make('li', {}, ...entryLink(file), count > 1 ? `, ${String(count)} times` : null),
    ),
  );

function usesOf(name: string): HTMLElement {
  const uses = usedIn(name, content);
  if (uses.length === 0) return make('p', { textContent: 'Not used yet.' });
  const summary = `Used in ${plural(uses.length, 'post or page', 'posts and pages')}`;
  return make('details', {}, make('summary', { textContent: summary }), usesList(uses));
}

const facts = (info: Pick<BlockInfo, 'name' | 'author' | 'license' | 'tier'>): HTMLElement =>
  make(
    'p',
    { className: 'meta' },
    make('code', { textContent: info.name }),
    info.tier === 'module'
      ? ` · ${TIER.module}`
      : ` · By ${info.author} · ${info.license} · ${TIER[info.tier]}`,
  );

const liveKind = (name: string): BlockInfo | undefined =>
  site.blocks?.kinds?.find((kind) => kind.name === name);

function stateOf(name: string, version: string | undefined): string {
  const live = liveKind(name);
  if (live !== undefined && site.blocks?.hashes?.[name] === version) return 'On your site.';
  const what = live === undefined ? 'Saved' : 'New version saved';
  return waits
    ? `${what}, not on your site yet. Press Publish Changes. About 2 minutes later, reload the editor to find it in the Insert menu.`
    : `${what}. Your site is updating. In about 2 minutes, reload the editor to find it in the Insert menu.`;
}

const problemList = (errors: readonly FileError[]): HTMLUListElement =>
  make(
    'ul',
    {},
    ...errors.map(({ line, message }) =>
      make('li', {
        textContent: line === null ? message : `Line ${String(line)}: ${message}`,
      }),
    ),
  );

const warningBox = (title: string, ...children: Child[]): HTMLElement =>
  make(
    'div',
    { className: 'warning' },
    make('p', {}, make('strong', { textContent: title })),
    ...children,
  );

const advisoryBox = (advisory: Advisory): HTMLElement =>
  warningBox('The gallery warns about this block', make('p', { textContent: advisory.message }));

function button(text: string, name: string, press: () => void, quiet = false): HTMLButtonElement {
  const element = make('button', { type: 'button', textContent: text });
  if (quiet) element.className = 'quiet';
  element.setAttribute('aria-label', `${text}: ${name}`);
  element.addEventListener('click', press);
  return element;
}

function installedCard(item: Installed): HTMLElement {
  const { name, block } = item;
  const title = block?.info.title ?? name;
  const hash = hashes.get(name) ?? '';
  const advisory = gallery === null ? undefined : advisoryFor(name, hash, gallery.advisories);
  const entry = gallery?.entries.find((e) => e.name === name);
  return make(
    'li',
    {},
    make('h3', { textContent: title }),
    ...(block === null
      ? [
          make('p', { className: 'meta' }, make('code', { textContent: name })),
          warningBox(
            'This file can’t be used, so its uses show as plain lists',
            problemList(item.errors),
          ),
        ]
      : [
          make('p', { textContent: block.info.description }),
          facts(block.info),
          make('p', { className: 'state', textContent: stateOf(name, versions.get(name)) }),
        ]),
    advisory === undefined ? null : advisoryBox(advisory),
    usesOf(name),
    make(
      'div',
      { className: 'buttons' },
      entry === undefined || entry.sha256 === hash
        ? null
        : button('See the gallery’s version', title, () => void fromGallery(entry)),
      button('Remove', title, () => void openRemove(name), true),
    ),
  );
}

function liveCard(info: BlockInfo, note: string): HTMLElement {
  return make(
    'li',
    {},
    make('h3', { textContent: info.title }),
    make('p', { textContent: info.description }),
    facts(info),
    make('p', { className: 'state', textContent: note }),
  );
}

const ofModules = (): BlockInfo[] =>
  (site.blocks?.kinds ?? []).filter((kind) => kind.tier === 'module');
const moduleNote = (info: BlockInfo): string =>
  info.off === true
    ? 'Switched off, so its uses show as plain lists.'
    : 'On your site. Only your site’s developer can remove it.';

function drawYours(): void {
  const gone = (site.blocks?.kinds ?? []).filter(
    (k) => k.tier !== 'module' && !installed.some((i) => i.name === k.name),
  );
  $('yours-list').replaceChildren(
    ...installed.map(installedCard),
    ...gone.map((info) =>
      liveCard(
        info,
        waits
          ? 'Removed. It stays on your site until you press Publish Changes.'
          : 'Removed. It leaves your site in about 2 minutes.',
      ),
    ),
    ...ofModules().map((info) => {
      const card = liveCard(info, moduleNote(info));
      card.append(usesOf(info.name));
      return card;
    }),
  );
  $('yours-empty').hidden = installed.length + gone.length + ofModules().length > 0;
  const missing = [...new Set(content.flatMap((f) => f.uses.map((u) => u.name)))]
    .filter((name) => name.includes('/') && !installed.some((i) => i.name === name))
    .filter((name) => !ofModules().some((info) => info.name === name))
    .sort();
  $('missing-list').replaceChildren(
    ...missing.map((name) =>
      make('li', {}, make('code', { textContent: name }), usesList(usedIn(name, content))),
    ),
  );
  $('missing').hidden = missing.length === 0;
  $('yours').hidden = false;
}

/** What each of core's blocks is for, in the words of the writer's guide. */
const ABOUT: Record<string, string> = {
  button: 'A link that stands out, such as Book a table.',
  chart: 'A line, bar, area or scatter chart from rows you paste.',
  compare: 'Two images with a divider readers drag.',
  contents: 'A list of the post’s headings, each a link.',
  details: 'Titles readers open to see the text under them.',
  event: 'A date and place readers can add to their calendar.',
  explorer: 'Sliders that change a number, a curve or a map.',
  gallery: 'Images readers swipe through.',
  menu: 'Dishes or services, with prices and tags.',
  place: 'A shop or venue you saved, with its hours and directions.',
  recipe: 'Ingredients that scale, and a method.',
  simulation: 'An interactive page of your own, sealed off from your site.',
  stepper: 'Numbered instructions, each with a picture, for how to do something.',
};

function drawIncluded(): void {
  $('included-list').replaceChildren(
    ...[chartComponent, explorerComponent, ...blockComponents]
      .map(({ id, label }) => ({ id, label }))
      .sort((a, b) => (a.label < b.label ? -1 : 1))
      .map(({ id, label }) => {
        const uses = usedIn(id, content);
        return make(
          'li',
          {},
          make('h3', { textContent: label }),
          make('p', { textContent: ABOUT[id] ?? '' }),
          uses.length === 0 ? null : usesOf(id),
        );
      }),
  );
  $('included').hidden = false;
}

function galleryCard(entry: GalleryEntry): HTMLElement {
  const here = installed.find((i) => i.name === entry.name);
  const advisory =
    gallery === null ? undefined : advisoryFor(entry.name, entry.sha256, gallery.advisories);
  const same = here !== undefined && hashes.get(entry.name) === entry.sha256;
  return make(
    'li',
    {},
    make('h3', { textContent: entry.title }),
    make('p', { textContent: entry.description }),
    make(
      'p',
      { className: 'meta' },
      make('code', { textContent: entry.name }),
      ` · ${entry.category} · ${entry.license} · ${TIER[entry.tier]} · Reviewed ${entry.updated}`,
      entry.formerly.length === 0
        ? null
        : ` · Now kept by ${entry.maintainers.join(', ')}, before by ${entry.formerly.join(', ')}`,
    ),
    advisory === undefined ? null : advisoryBox(advisory),
    same
      ? make('p', { className: 'state', textContent: 'You have this block.' })
      : button(
          here === undefined ? 'Look at it' : 'See the gallery’s version',
          entry.title,
          () => void fromGallery(entry),
        ),
  );
}

function drawGallery(): void {
  if (gallery === null) return;
  const chosen = ($('category') as HTMLSelectElement).value;
  $('gallery').replaceChildren(
    ...gallery.entries.filter((e) => chosen === '' || e.category === chosen).map(galleryCard),
  );
}

async function loadGallery(): Promise<void> {
  try {
    gallery = await readGallery(githubGallery(githubToken(), githubFetch));
  } catch {
    return; // Its part of the page stays hidden: no gallery is open (CP-0008).
  }
  const categories = [...new Set(gallery.entries.map((e) => e.category))].sort();
  $('category').replaceChildren(
    make('option', { value: '', textContent: 'All' }),
    ...categories.map((c) => make('option', { value: c, textContent: c })),
  );
  $('gallery-filter').hidden = categories.length < 2;
  $('from-gallery').hidden = false;
  $('gallery-status').textContent = plural(gallery.entries.length, 'block', 'blocks');
  drawGallery();
  if (snapshot !== null) drawYours(); // with any advisory
}

// ---- The dialog ----

let press: (() => Promise<void>) | null = null;

function dialogSays(text: string | null): void {
  $('dialog-status').textContent = text;
  $('dialog-status').hidden = text === null;
}

function openDialog(
  title: string,
  body: Child[],
  action: { text: string; ready: boolean; press: () => Promise<void> } | null,
  note: string | null,
): void {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(...body.filter((c) => c !== null));
  dialogSays(note);
  go.hidden = action === null;
  cancel.textContent = action === null ? 'Close' : 'Cancel';
  go.textContent = action?.text ?? '';
  go.disabled = action?.ready !== true;
  press = action?.press ?? null;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  $('dialog-title').focus();
}

function closeDialog(): void {
  if (saving) return; // its answer decides what happens next
  generation += 1;
  press = null;
  dialog.close();
}

/** Saves one change; `again` checks everything afresh when something else was saved meanwhile. */
async function save(
  change: Change,
  seen: Snapshot,
  done: string,
  again: (note: string) => Promise<void>,
): Promise<void> {
  if (saving || repository === null) return;
  saving = true;
  go.disabled = true;
  cancel.disabled = true;
  dialogSays(null);
  const label = go.textContent;
  go.textContent = 'Saving…';
  let answer: Snapshot | 'changed';
  try {
    answer = await repository.save(
      waits ? { ...change, message: `[skip ci] ${change.message}` } : change,
      seen,
    );
  } catch (error) {
    dialogSays(said(error));
    go.disabled = error instanceof UnsureError;
    return;
  } finally {
    saving = false;
    cancel.disabled = false;
    go.textContent = label;
  }
  if (answer === 'changed') {
    const mine = ++generation;
    try {
      await take(await repository.read());
    } catch (error) {
      dialogSays(said(error));
      return;
    }
    if (mine === generation)
      await again(
        'Something else was saved to your site just now, so nothing was changed. Look again, then save.',
      );
    return;
  }
  await take(answer);
  closeDialog();
  say(done, true);
  // The editor's own status line counts this save too (status.ts).
  if (window.parent !== window) window.parent.postMessage('shell-saved', location.origin);
}

type Ready = Extract<Review, { ok: true }>;

function reviewBody(review: Ready, frame: HTMLElement | null, warnings: string[]): Child[] {
  const { block, action, broken } = review;
  const { info } = block;
  const advisory =
    gallery === null ? undefined : advisoryFor(info.name, reviewedHash, gallery.advisories);
  return [
    make('p', { textContent: info.description }),
    make(
      'dl',
      {},
      ...(
        [
          ['Name', info.name],
          ['Made by', info.author],
          ['Licence', info.license],
          ['Kind', TIER[info.tier]],
          ['Saved at', review.path],
        ] as const
      ).flatMap(([term, value]) => [
        make('dt', { textContent: term }),
        make('dd', { textContent: value }),
      ]),
    ),
    advisory === undefined ? null : advisoryBox(advisory),
    broken.length === 0
      ? null
      : warningBox(
          'This version doesn’t fit posts you have, so it can’t be saved',
          shortList(
            broken.map(({ file, use, problem }) =>
              make('li', {}, ...entryLink(file), `, block ${String(use)}: ${problem}`),
            ),
          ),
          make('p', { textContent: 'Change those posts first, or keep the version you have.' }),
        ),
    block.removed.length === 0
      ? null
      : warningBox(
          info.tier === 'sealed'
            ? 'Part of this block won’t work'
            : 'Parts of this file aren’t allowed, so your site leaves them out',
          problemList(block.removed),
        ),
    info.tier === 'sealed' ? sealedWarning(action === 'update') : null,
    frame === null ? null : make('h3', { textContent: 'Example' }),
    frame,
    warnings.length === 0
      ? null
      : warningBox(
          'About the example',
          make('ul', {}, ...warnings.map((w) => make('li', { textContent: w }))),
        ),
    make('h3', { textContent: 'What you fill in' }),
    make('ul', {}, ...allFields(info).map((f) => make('li', { textContent: describeField(f) }))),
    action === 'same' ? make('p', { textContent: 'You have this version already.' }) : null,
  ];
}

/** What a stranger's code could do (CP-0008, What tier 2 can and can't do; §19). */
const sealedWarning = (update: boolean): HTMLElement =>
  warningBox(
    update ? 'This version runs its maker’s code' : 'This block runs its maker’s code',
    make('p', {
      textContent:
        'The code starts when a reader presses Start, in a frame sealed off from your site. It can’t read or change your page, your readers’ cookies or their other tabs.',
    }),
    make('p', {
      textContent:
        'In some browsers it could still send out a reader’s IP address and anything they type into the block. It can also keep their device busy while it runs.',
    }),
    make('p', {
      textContent:
        'It never runs here, in your editor. To try it, publish it in an unlisted post. Add it only if you trust whoever made it.',
    }),
  );

let reviewedHash = '';

async function openReview(source: string, note: string | null = null): Promise<void> {
  if (saving) return;
  const mine = ++generation;
  $('problems').hidden = true;
  // The form shows before the repository is read, and a block is only checked against all of it.
  if (snapshot === null) await reading;
  if (snapshot === null || mine !== generation) return;
  const [review, hash, version] = await Promise.all([
    reviewBlock(source, {
      snapshot,
      content,
      folder,
      taken: ofModules().map((info) => info.name),
    }),
    sha256(source),
    sha256(versionText(source)),
  ]);
  if (mine !== generation) return;
  if (!review.ok) {
    if (dialog.open) dialog.close();
    refuse('This block can’t be added', problemList(review.errors));
    return;
  }
  const { block, action, broken } = review;
  let frame: HTMLIFrameElement | null = null;
  let warnings: string[] = [];
  if (block.info.tier === 'template') {
    const example = await exampleHtml(block, site);
    if (mine !== generation) return;
    warnings = example.warnings;
    frame = make('iframe', { title: `${block.info.title}: example` });
    frame.setAttribute('sandbox', ''); // before srcdoc: no scripts, forms or origin
    frame.srcdoc = exampleDocument(example.html, block, site, siteCss);
  }
  reviewedHash = hash;
  const { title, name } = block.info;
  const verb = action === 'add' ? 'Add' : 'Update';
  let trust: HTMLElement | null = null;
  if (block.info.tier === 'sealed' && action !== 'same' && broken.length === 0) {
    const agree = make('input', { type: 'checkbox', id: 'trust' });
    agree.addEventListener('change', () => (go.disabled = !agree.checked || saving));
    trust = make(
      'p',
      { className: 'trust' },
      agree,
      make('label', { htmlFor: 'trust', textContent: 'I trust whoever made this block' }),
    );
  }
  openDialog(
    title,
    [...reviewBody(review, frame, warnings), trust],
    action === 'same'
      ? null
      : {
          text: `${verb} this block`,
          ready: broken.length === 0 && trust === null,
          press: () =>
            save(
              { path: review.path, source: review.source, message: `${verb} block “${name}”` },
              review.seen,
              `${title} is saved. ${stateOf(name, version)}`,
              (why) => openReview(source, why),
            ),
        },
    note,
  );
}

function refuse(title: string, ...children: Child[]): void {
  const box = $('problems');
  box.replaceChildren(
    make('p', {}, make('strong', { textContent: title })),
    ...children.filter((c) => c !== null),
  );
  box.hidden = false;
  box.focus();
}

async function fromGallery(entry: GalleryEntry): Promise<void> {
  const mine = ++generation;
  say(`Fetching ${entry.title}…`);
  let source: string;
  try {
    source = await readEntry(entry, githubGallery(githubToken(), githubFetch));
  } catch (error) {
    if (mine !== generation) return;
    say('');
    refuse(`${entry.title} can’t be fetched`, make('p', { textContent: said(error) }));
    return;
  }
  if (mine !== generation) return;
  say('');
  await openReview(source);
}

async function openRemove(name: string, note: string | null = null): Promise<void> {
  const item = installed.find((i) => i.name === name);
  generation += 1;
  if (item === undefined || snapshot === null || saving) {
    if (item === undefined && dialog.open) {
      closeDialog();
      say(`${name} is already removed.`, true);
    }
    return;
  }
  const title = item.block?.info.title ?? name;
  const uses = usedIn(name, content);
  const seen = snapshot;
  openDialog(
    `Remove ${title}?`,
    [
      uses.length === 0
        ? make('p', { textContent: 'No post or page uses it.' })
        : make('p', {
            textContent:
              'These posts and pages use it. Their words stay, and show as a plain list until you edit them. Add the block again to bring it back.',
          }),
      uses.length === 0 ? null : usesList(uses),
    ],
    {
      text: 'Remove this block',
      ready: true,
      press: () =>
        save(
          { path: item.path, source: null, message: `Remove block “${name}”` },
          seen,
          `${title} is removed.${waits ? ' Press Publish Changes to take it off your site.' : ''}`,
          (why) => openRemove(name, why),
        ),
    },
    note,
  );
  return Promise.resolve();
}

// ---- Start ----

/** Makes a snapshot the one the page shows and checks against. */
async function take(next: Snapshot): Promise<void> {
  const now = new Date();
  const files: ContentFile[] = [];
  for (const [path, source] of next.content) {
    const file = await readContent(path, source, { timeZone: site.timezone, now });
    if (file !== null) files.push(file);
  }
  files.sort((a, b) => (a.title < b.title ? -1 : 1));
  const blocks = installedBlocks(next);
  const sums = new Map(
    await Promise.all(blocks.map(async (b) => [b.name, await sha256(b.source)] as const)),
  );
  versions = new Map(
    await Promise.all(
      blocks.map(async (b) => [b.name, await sha256(versionText(b.source))] as const),
    ),
  );
  snapshot = next;
  content = files;
  installed = blocks;
  hashes = sums;
  drawYours();
  drawIncluded();
  drawGallery();
}

/** What the live site has, as its last build wrote it: all there is to show before GitHub answers. */
function drawLive(): void {
  const kinds = site.blocks?.kinds ?? [];
  $('yours-list').replaceChildren(
    ...kinds.map((info) =>
      liveCard(info, info.tier === 'module' ? moduleNote(info) : 'On your site.'),
    ),
  );
  $('yours-empty').hidden = kinds.length > 0 || githubToken() !== null;
  $('yours').hidden = false;
  drawIncluded();
}

async function load(): Promise<void> {
  alarm(null);
  say('Reading your blocks…');
  try {
    const ask = async (path: string): Promise<Response> => {
      const response = await fetch(path, { cache: 'no-cache' });
      if (!response.ok) throw new Error('Your site didn’t answer. Reload the page in a minute.');
      return response;
    };
    const signedIn = githubToken();
    // GitHub takes the longest, so it is asked at the same time as the site.
    let read: Promise<Snapshot> | null = null;
    if (signedIn !== null) {
      // Kept from one read to the next, for it doesn't ask again for a file it has.
      repository ??= githubRepository({
        repo,
        branch,
        folder,
        token: signedIn,
        fetcher: githubFetch,
      });
      read = repository.read();
      read.catch(() => undefined); // said below, once the site has answered
    }
    const [data, css] = await Promise.all([
      ask('/admin/preview/data.json'),
      ask('/_shell/cms-preview.css'),
    ]);
    site = (await data.json()) as PreviewData;
    siteCss = await css.text();
    if (snapshot === null) drawLive();
    if (read === null) {
      say('Sign in to the editor to add, update or remove blocks and see where they’re used.');
      return;
    }
    $('add').hidden = false;
    await take(await read);
  } catch (error) {
    if (snapshot === null) $('add').hidden = true;
    say('');
    alarm(said(error));
    return;
  }
  say('');
}
function start(): Promise<void> {
  reading = load();
  return reading;
}

go.addEventListener('click', () => void press?.());
cancel.addEventListener('click', closeDialog);
dialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeDialog();
});
$('refresh').addEventListener('click', () => void start());
$('category').addEventListener('change', drawGallery);
$('paste').addEventListener('submit', (event) => {
  event.preventDefault();
  void openReview(($('pasted') as HTMLTextAreaElement).value);
});
$('file').addEventListener('change', () => {
  const input = $('file') as HTMLInputElement;
  const file = input.files?.[0];
  if (file === undefined) return;
  const mine = ++generation;
  void (async () => {
    if (file.size > BLOCK_FILE_LIMITS.sealedBytes)
      throw new Error('The file is over 10 MB. Make it smaller.');
    const bytes = await file.arrayBuffer();
    input.value = ''; // so choosing the same file again is a change
    let source: string;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error(
        'The file isn’t UTF-8 text. A block is a text file that ends in .block.html.',
      );
    }
    if (mine === generation) await openReview(source);
  })().catch((error: unknown) => {
    if (mine === generation)
      refuse('This block can’t be added', make('p', { textContent: said(error) }));
  });
});

void start().then(() => (githubToken() === null ? undefined : loadGallery()));
