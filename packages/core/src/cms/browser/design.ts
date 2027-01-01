// The Design screen (CP-0023; Writer and CMS tab, Design screen), opened inside the editor through
// registerCustomPage. It draws the writer's own home page, posts and archive in the design being
// tried, from what the last build published, and saves design.json as one commit made against the very
// file it read. The preview's frame runs no script. Plain DOM, no framework.
import {
  githubRepository,
  UnsureError,
  type Repository,
  type Snapshot,
} from '../blocks/repository.js';
import { designCss, inScheme, type Scheme } from '../design/css.js';
import type { DesignData, SamplePost } from '../design/data.js';
import {
  designFile,
  mixedLook,
  nameProblem,
  originalOf,
  readDesignFile,
  savedLooks,
  withLook,
  withOriginal,
  withoutLook,
  withTheme,
  type Defaults,
  type OriginalKey,
} from '../design/edit.js';
import { examplesFor, shows, type Need } from '../design/examples.js';
import {
  FONT_LIST,
  fontFaces,
  fontFiles,
  isListed,
  listedFont,
  listWeights,
  type FontFile,
} from '../design/fonts.js';
import { designUnder } from '../../looks/design.js';
import {
  isStartingPoint,
  LIMITS,
  STARTING_POINTS,
  type LimitName,
  type Look,
  type Mode,
} from '../../looks/looks.js';
import { NO_LOOK, readEdition, readLook } from '../../looks/read.js';
import type { Settings } from '../../settings/schemas.js';
import { checkContrast } from '../../theme/contrast.js';
import type { FontChoice, Palette } from '../../types.js';
import { renderHomePreview } from '../preview/home.js';
import { archiveHtml } from '../preview/look.js';
import { escapeHtml, renderPreview } from '../preview/page.js';
import type { PreviewData } from '../preview/types.js';
import { morphChildren } from './morph.js';
import { githubFetch, githubToken } from './token.js';

type Design = Settings['design'];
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
const button = (id: string) => $(id) as HTMLButtonElement;
const said = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong. Reload the page and try again.';

const main = $('design');
const { repo = '', branch = 'main', folder = '' } = main.dataset;
const waits = main.dataset.waits !== undefined;
const DESIGN = `${folder}src/settings/design.json`;
/** A drawn look before it has a name. It can't be one a writer gives (isLookName). */
const MIXED = '*';

const ROLES = ['background', 'text', 'muted', 'accent', 'border'] as const;
const ROLE_NAMES: Record<keyof Palette, string> = {
  background: 'Background',
  text: 'Text',
  muted: 'Quiet text',
  accent: 'Links and buttons',
  border: 'Lines',
};
const SCHEMES = ['light', 'dark'] as const;

let site: PreviewData;
let data: DesignData;
let repository: Repository | null = null;
let snapshot: Snapshot | null = null;
/** design.json as saved, and as it stands with the original design's controls changed. */
let saved: Record<string, unknown> = {};
let values: Record<string, unknown> = {};
/** The fonts the live site loads, which its own pages bring. */
let live: Design['fonts'];
/** The look being tried: a name, and its choices unless it is the original design. */
let name = NO_LOOK;
let look: Look | null = null;
let mode: Mode = 'adaptive';
let mixed: Look | null = null;
/** The writer has changed the look being tried, even if every value is back where it was. */
let touched = false;
/** The writer's sample posts, then an example for each thing none of them shows. */
let samples: SamplePost[] = [];
let saving = false;

// ---- What is chosen ----

const DEFAULT_THEME = NO_LOOK;
const themeOf = (from: Record<string, unknown>): string => {
  const chosen = data.pinned ?? from.theme;
  return typeof chosen === 'string' && Object.hasOwn(data.themes, chosen) ? chosen : DEFAULT_THEME;
};
const defaultsOf = (from: Record<string, unknown>): Defaults => ({
  ...(data.themes[themeOf(from)] as Defaults),
  homeLayout: 'list',
  postWidth: 'narrow',
});
const originalDesign = (): Design => {
  const defaults = defaultsOf(values);
  const get = (key: OriginalKey) => originalOf(values, key, defaults);
  const colours = (scheme: Scheme) =>
    Object.fromEntries(ROLES.map((role) => [role, get(`colors.${scheme}.${role}`)]));
  return {
    ...values,
    colors: { light: colours('light'), dark: colours('dark') },
    fonts: { body: get('fonts.body'), heading: get('fonts.heading') },
    scale: get('scale'),
    measure: get('measure'),
    radius: get('radius'),
    homeLayout: get('homeLayout'),
    postWidth: get('postWidth'),
    theme: themeOf(values),
  } as unknown as Design;
};

/** A look by name, as saved. */
function lookNamed(which: string): Look | null {
  if (which === MIXED) return mixed;
  if (isStartingPoint(which)) return STARTING_POINTS[which];
  const raw = savedLooks(values)[which];
  return raw === undefined ? null : readLook(raw, '').look;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const nameField = $('name') as HTMLInputElement;
const lookChanged = (): boolean => look !== null && !same(look, lookNamed(name));
/**
 * Whether the look can have a name: a mix, or a starting point the writer has changed. The field stays
 * once it is there, so a slider that passes its old value on the way doesn't make it come and go.
 */
const asksName = (): boolean =>
  look !== null && (name === MIXED || (isStartingPoint(name) && touched));
/** Whether a save makes a look of the writer's own: not when nothing is different and no name given. */
const needsName = (): boolean =>
  asksName() && (name === MIXED || lookChanged() || nameField.value.trim() !== '');

/** design.json with everything on the screen in it. */
function wanted(): Record<string, unknown> {
  if (look === null) return withLook(values, { name: NO_LOOK, mode: 'adaptive' });
  const as = needsName() ? nameField.value.trim() : name;
  return withLook(values, {
    name: as,
    mode,
    ...(lookChanged() || needsName() ? { save: look } : {}),
  });
}
const changed = (): boolean => needsName() || !same(wanted(), saved);

// ---- The preview ----

const frame = $('frame') as HTMLIFrameElement;
const checked = (group: string): string =>
  document.querySelector<HTMLInputElement>(`input[name="${group}"]:checked`)?.value ?? '';
const SCREENS: Record<string, number> = { laptop: 1280, large: 1920, phone: 390 };
const PHONE_HEIGHT = 844;
/** The preview stands above the settings, in a strip that stays in view (design.css has the same). */
const narrow = window.matchMedia('(width < 52rem)');
/** How much smaller than life the frame is drawn. */
let scale = 1;

const attributes = (map: Record<string, string>): string =>
  Object.entries(map)
    .map(([key, value]) => ` ${key}="${escapeHtml(value)}"`)
    .join('');

async function samplePage(post: SamplePost, preview: PreviewData): Promise<string> {
  const { page } = await renderPreview({
    kind: 'posts',
    data: post.data,
    slug: post.slug,
    body: { ...post, warnings: [] },
    asset: (path) => post.images[path]?.src,
    measure: (src) =>
      Promise.resolve(
        Object.values(post.images).find((image) => image.src === src) ?? { width: 0, height: 0 },
      ),
    preview,
    now: new Date(),
  });
  return page;
}

// ---- Fonts the preview loads ----

/** Each file asked for so far, and whether it came. A browser keeps it, so the frame has it at once. */
const asked = new Map<string, Promise<boolean>>();
function comes({ family, url, weight, style }: FontFile): Promise<boolean> {
  const before = asked.get(url);
  if (before !== undefined) return before;
  const coming = new FontFace(family, `url('${url}')`, { weight, style }).load().then(
    () => true,
    () => false,
  );
  asked.set(url, coming);
  return coming;
}
/** Whether a font can be shown: its first script is there in every weight and style. */
async function canShow(choice: FontChoice): Promise<boolean> {
  const files = fontFiles(choice, site.language);
  const [first] = files;
  if (first === undefined) return false;
  const came = await Promise.all(files.filter((f) => f.range === first.range).map(comes));
  return came.every(Boolean);
}
/** The @font-face rules of the fonts in use that the site doesn't load itself. */
async function facesOf({ body, heading }: Design['fonts']): Promise<string> {
  const wanted = [
    ...(body !== null && body.family !== live.body?.family ? [body] : []),
    ...(heading !== null && heading.family !== live.heading?.family ? [heading] : []),
  ];
  const there = await Promise.all(
    wanted.map(async (choice) => ((await canShow(choice)) ? fontFiles(choice, site.language) : [])),
  );
  const files = new Map(there.flat().map((file) => [file.url, file]));
  return fontFaces([...files.values()]);
}

// ---- Drawing ----

/** The empty page that every drawing goes into, so that it never goes blank between two. */
let blank: Promise<Document> | null = null;
function framePage(): Promise<Document> {
  return (blank ??= new Promise((resolve) => {
    const { htmlAttributes, bodyAttributes, headStyles } = site.frame;
    frame.addEventListener(
      'load',
      () => {
        const page = frame.contentDocument as Document;
        page.addEventListener('click', stay, true);
        resolve(page);
      },
      { once: true },
    );
    const link =
      site.katexCss === '' ? '' : `<link rel="stylesheet" href="${escapeHtml(site.katexCss)}">`;
    frame.srcdoc = `<!doctype html><html${attributes({ lang: site.language, ...htmlAttributes })}><head><meta charset="utf-8"><title>Preview</title><style>${headStyles.join('\n')}</style><style id="shell-fonts"></style><style id="shell-design"></style>${samples.some((post) => post.hasMath) ? link : ''}</head><body${attributes(bodyAttributes)}></body></html>`;
  }));
}
function setStyle(page: Document, id: string, css: string): void {
  const style = page.getElementById(id);
  // The same text again would make the browser work out the whole page again.
  if (style !== null && style.textContent !== css) style.textContent = css;
}

/**
 * Brings a part of the page into the frame's view, without moving the screen around it. At once,
 * even if the site's own CSS scrolls smoothly: the next measurement must not catch it on its way.
 */
function bringIntoView(target: Element | null): void {
  const view = frame.contentWindow;
  if (target === null || view === null) return;
  // In a narrow window the stage shows only a part of a phone's screen.
  const stage = $('stage');
  const seen = Math.min(view.innerHeight, stage.clientHeight / scale);
  const from = () => target.getBoundingClientRect().top - stage.scrollTop / scale;
  const top = from();
  if (top < seen * 0.7 && top + target.getBoundingClientRect().height > seen * 0.1) return;
  view.scrollBy({ top: top - seen * 0.12, behavior: 'instant' });
  // At the end of the page the frame can go no further, so the stage goes the rest of the way.
  stage.scrollTop += (from() - seen * 0.12) * scale;
}

/** Which drawing is wanted: an older one that finishes late is dropped. */
let drawing = 0;
let shownPage = '';
let shownBody = '';
/** The part of the page the last setting changes, for the next drawing to bring into view. */
let lookAt: { at: string } | null = null;
let queued = false;
/** Draws once before the browser's next picture, however many changes came since the last. */
function drawSoon(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    void draw();
  });
}
async function draw(): Promise<void> {
  const mine = ++drawing;
  // Another setting may ask for another part while this drawing waits; that one is for the next.
  const target = lookAt;
  const scheme = checked('scheme') as Scheme;
  const page = checked('page');
  const original = originalDesign();
  const design = look === null ? original : designUnder({ look }, original);
  const plain = { ...site };
  delete plain.look; // the live one
  const preview: PreviewData = {
    ...plain,
    ...(look === null ? {} : { look: { name, look, mode } }),
    postWidth: design.postWidth,
    home: { ...site.home, homeLayout: design.homeLayout },
  };
  const at = ($('sample') as HTMLSelectElement).value;
  const sample = samples[Number(at)];
  let body: string;
  if (page === 'post' && sample !== undefined) body = await samplePage(sample, preview);
  else if (page === 'archive')
    body = `${site.frame.skip}${site.frame.header}${site.frame.main}${archiveHtml(look ?? undefined, preview)}</main>${site.frame.footer}`;
  else body = renderHomePreview({ home: data.home }, preview).page;
  const [faces, frameDocument] = await Promise.all([facesOf(design.fonts), framePage()]);
  if (mine !== drawing) return;

  const blocks = (site.blocks?.kinds ?? [])
    .filter((kind) => page === 'post' && sample?.blocks.includes(kind.name))
    .map((kind) => kind.css ?? '')
    .join('\n');
  setStyle(frameDocument, 'shell-fonts', faces);
  // A phone's scrollbar takes no room, so its page is as wide as its screen.
  frameDocument.documentElement.style.scrollbarWidth =
    checked('screen') === 'phone' ? 'none' : 'auto';
  setStyle(
    frameDocument,
    'shell-design',
    `${designCss(data, { design, look, theme: themeOf(values), scheme, live })}\n${blocks}`,
  );
  const next = inScheme(body, scheme);
  if (next !== shownBody)
    morphChildren(
      frameDocument.body,
      new DOMParser().parseFromString(`<body>${next}</body>`, 'text/html').body,
    );
  shownBody = next;
  const now = page === 'post' ? `post ${at}` : page;
  if (now !== shownPage) {
    frame.contentWindow?.scrollTo({ top: 0, behavior: 'instant' });
    $('stage').scrollTop = 0;
  }
  shownPage = now;
  if (target !== null) bringIntoView(frameDocument.querySelector(target.at));
  if (lookAt === target) lookAt = null;
}

/** Links in the preview go nowhere but to their place on the page. */
function stay(event: Event): void {
  const target = event.target as Element | null;
  const link = target?.closest('a');
  if (!link) return;
  event.preventDefault();
  const href = link.getAttribute('href') ?? '';
  if (href.startsWith('#') && href.length > 1)
    bringIntoView(link.ownerDocument.getElementById(decodeURIComponent(href.slice(1))));
}

/** Where a setting shows. Using one turns the preview to it, and leaves what already fits as it is. */
interface Where {
  page?: 'home' | 'post' | 'archive';
  /** `wide` is any screen but a phone. */
  screen?: 'phone' | 'large' | 'wide';
  scheme?: Scheme;
  /** What the post must have. */
  need?: Need;
  /** The part of the page it changes. */
  at?: string;
}
const ROUNDED: Where = { page: 'post', need: 'cover', at: '.shell-post-cover' };
/** A colour shows in the light or dark it is for; the one for links, where there is a link. */
const whereColour = (scheme: Scheme, role: keyof Palette): Where => ({
  scheme,
  ...(role === 'accent'
    ? {
        ...(checked('page') === 'archive' ? { page: 'post' } : {}),
        at: '.shell-lead-label, .shell-post-kicker, .shell-all-posts a, .shell-prose a',
      }
    : {}),
});
function choosePreview(group: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(
    `input[name="${group}"][value="${value}"]`,
  );
  if (input !== null) input.checked = true;
}
function show({ page, screen, scheme, need, at }: Where): void {
  const before = previewed();
  if (page !== undefined) choosePreview('page', page);
  if (scheme !== undefined) choosePreview('scheme', scheme);
  if (screen === 'wide' ? checked('screen') === 'phone' : screen !== undefined)
    choosePreview('screen', screen === 'wide' ? 'laptop' : (screen ?? 'laptop'));
  const picker = $('sample') as HTMLSelectElement;
  const now = samples[Number(picker.value)];
  if (need !== undefined && (now === undefined || !shows(now, need))) {
    const fits = samples.findIndex((post) => shows(post, need));
    if (fits !== -1) picker.value = String(fits);
  }
  if (at !== undefined) lookAt = { at };
  if (previewed() !== before) {
    turned();
    $('showing').textContent = `Preview: ${previewed()}`;
  }
}
/** What the preview shows, in words. */
const previewed = (): string =>
  [
    ...['page', 'screen', 'scheme'].map(
      (group) =>
        document
          .querySelector(`input[name="${group}"]:checked`)
          ?.closest('label')
          ?.textContent.trim() ?? '',
    ),
    ...(checked('page') === 'post'
      ? [($('sample') as HTMLSelectElement).selectedOptions[0]?.textContent ?? '']
      : []),
  ].join(', ');
/** The preview shows another page or screen now. */
function turned(): void {
  $('sample-row').hidden = checked('page') !== 'post';
  fit();
}

/**
 * The frame is as wide as the screen it stands for, and drawn smaller to fit. A phone shows whole
 * beside the settings; above them it is as wide as the strip, which scrolls, so it can be read.
 */
function fit(): void {
  const screen = checked('screen');
  const width = SCREENS[screen] ?? 1280;
  const stage = $('stage');
  const phone = screen === 'phone';
  scale = Math.min(
    1,
    stage.clientWidth / width,
    ...(phone && !narrow.matches ? [stage.clientHeight / PHONE_HEIGHT] : []),
  );
  stage.style.overflowY = phone && narrow.matches ? 'auto' : 'hidden';
  frame.style.width = `${String(width)}px`;
  const height = phone ? PHONE_HEIGHT : stage.clientHeight / scale;
  frame.style.height = `${String(height)}px`;
  // It keeps its full size in the layout, so the strip would scroll past its end.
  frame.style.marginBlockEnd = `${String(height * (scale - 1))}px`;
  frame.style.transform = `scale(${String(scale)})`;
  frame.style.marginInlineStart = `${String(Math.max(0, (stage.clientWidth - width * scale) / 2))}px`;
}

// ---- Controls ----

let ids = 0;
/** Redraws whatever depends on a choice, but not the control being used. */
function update(): void {
  drawNotes();
  drawSaving();
  drawSoon();
}

function row(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const id = `c${String(++ids)}`;
  control.id = id;
  const about = hint === undefined ? null : make('span', { className: 'hint', textContent: hint });
  if (about !== null) {
    about.id = `${id}-hint`;
    control.setAttribute('aria-describedby', about.id);
  }
  return make(
    'p',
    { className: 'row' },
    make('label', { htmlFor: id, textContent: label }),
    control,
    about,
  );
}

function select<T extends string>(
  label: string,
  options: Record<T, string>,
  value: T,
  set: (value: T) => void,
  { hint, redraw = false, where }: { hint?: string; redraw?: boolean; where?: Where } = {},
): HTMLElement {
  const control = make(
    'select',
    {},
    ...(Object.entries(options) as [T, string][]).map(([key, text]) =>
      make('option', { value: key, textContent: text, selected: key === value }),
    ),
  );
  control.addEventListener('change', () => {
    set(control.value as T);
    if (where !== undefined) show(where);
    if (redraw) drawGroups(control.id);
    update();
  });
  return row(label, control, hint);
}

function range(
  label: string,
  [least, most, step]: readonly [number, number, number],
  value: number,
  unit: string,
  set: (value: number) => void,
  { hint, where }: { hint?: string; where?: Where } = {},
): HTMLElement {
  const control = make('input', { type: 'range' });
  Object.assign(control, { min: String(least), max: String(most), step: String(step) });
  control.value = String(value);
  const output = make('output', { textContent: `${String(value)} ${unit}` });
  const element = row(label, control, hint);
  output.htmlFor.add(control.id);
  control.after(output);
  control.setAttribute('aria-valuetext', output.textContent);
  control.addEventListener('input', () => {
    set(Number(control.value));
    output.textContent = `${control.value} ${unit}`;
    control.setAttribute('aria-valuetext', output.textContent);
    if (where !== undefined) show(where);
    update();
  });
  return element;
}

function colours(
  palettes: Record<Scheme, Palette>,
  set: (scheme: Scheme, role: keyof Palette, value: string) => void,
) {
  return SCHEMES.map((scheme) =>
    make(
      'fieldset',
      { className: 'colours' },
      make('legend', { textContent: scheme === 'light' ? 'Light' : 'Dark' }),
      ...ROLES.map((role) => {
        const control = make('input', {
          type: 'color',
          value: palettes[scheme][role].toLowerCase(),
        });
        const code = make('input', {
          type: 'text',
          value: palettes[scheme][role].toLowerCase(),
          maxLength: 7,
          spellcheck: false,
        });
        code.setAttribute('aria-label', `${ROLE_NAMES[role]}, ${scheme}: code`);
        control.addEventListener('input', () => {
          code.value = control.value;
          set(scheme, role, control.value);
          show(whereColour(scheme, role));
          update();
        });
        code.addEventListener('input', () => {
          const fine = /^#[0-9a-f]{6}$/i.test(code.value);
          code.setAttribute('aria-invalid', String(!fine));
          if (!fine) return;
          control.value = code.value.toLowerCase();
          set(scheme, role, control.value);
          show(whereColour(scheme, role));
          update();
        });
        const element = row(ROLE_NAMES[role], control);
        element.append(code);
        return element;
      }),
    ),
  );
}

const SLOWER =
  'The reader’s own fonts load nothing. A web font made our test pages about half a second slower.';

const OTHER = '*'; // no font is called that

/** One font: none, one of the list, or any other by its name, with what to load of it. */
function font(
  label: string,
  use: 'body' | 'heading',
  value: FontChoice | null,
  none: string,
  set: (value: FontChoice | null) => void,
): HTMLElement {
  const picker = make(
    'select',
    {},
    make('option', { value: '', textContent: none }),
    ...Object.entries(FONT_LIST).map(([title, fonts]) =>
      make(
        'optgroup',
        { label: title },
        ...fonts.map(([family]) => make('option', { value: family, textContent: family })),
      ),
    ),
    make('option', { value: OTHER, textContent: 'Another font…' }),
  );
  picker.value = value === null ? '' : isListed(value) ? value.family : OTHER;
  const family = make('input', { type: 'text', value: value?.family ?? '', maxLength: 100 });
  const provider = make(
    'select',
    {},
    make('option', { value: 'fontsource', textContent: 'Fontsource' }),
    make('option', { value: 'google', textContent: 'Google Fonts' }),
  );
  provider.value = value?.provider ?? 'fontsource';
  const weights = make('input', {
    type: 'text',
    value: (value?.weights ?? ['400', '700']).join(', '),
  });
  const italic = make('input', {
    type: 'checkbox',
    checked: value?.styles.includes('italic') === true,
  });
  const more = make(
    'div',
    { className: 'other', hidden: picker.value !== OTHER },
    row(
      use === 'body' ? 'Name of the text font' : 'Name of the headline font',
      family,
      'As fontsource.org or fonts.google.com writes it, such as Alegreya.',
    ),
    row('From', provider),
    row('Weights', weights, 'Such as 400, 700, or a range such as 200 900.'),
    make('p', { className: 'row' }, make('label', {}, italic, ' Load italics too')),
  );
  const note = make('p', { className: 'hint' });
  note.setAttribute('role', 'status');
  let latest = 0;
  /** Says when the preview can't show the font, which is most often a name spelt another way. */
  const tell = async (choice: FontChoice | null) => {
    const mine = ++latest;
    note.textContent = '';
    if (choice === null) return;
    const slow = setTimeout(() => {
      if (mine === latest) note.textContent = `Getting ${choice.family}…`;
    }, 300);
    const there = await canShow(choice);
    clearTimeout(slow);
    if (mine !== latest) return;
    note.textContent = there
      ? ''
      : `${choice.family} didn’t load, so the preview shows the reader’s own font. Check its name and weights before you save.`;
  };
  const choose = (choice: FontChoice | null) => {
    set(choice);
    void tell(choice);
    update();
  };
  const typed = () => {
    const chosen = family.value.trim();
    const list = listWeights(weights.value);
    const fine = list.every((w) => /^[1-9]00(?: [1-9]00)?$/.test(w));
    weights.setAttribute('aria-invalid', String(!fine));
    if (chosen === '' || !fine) return;
    choose({
      family: chosen,
      provider: provider.value as FontChoice['provider'],
      weights: list,
      styles: italic.checked ? ['normal', 'italic'] : ['normal'],
    });
  };
  picker.addEventListener('change', () => {
    more.hidden = picker.value !== OTHER;
    if (picker.value === OTHER) {
      family.value = '';
      family.focus();
    } else choose(picker.value === '' ? null : listedFont(picker.value, use));
  });
  for (const control of [family, provider, weights, italic])
    control.addEventListener('change', typed);
  return make('div', {}, row(label, picker), more, note);
}

const group = (title: string, where: Where | null, ...children: Child[]): HTMLElement => {
  const summary = make('summary', { textContent: title });
  const element = make('details', { open: opened.has(title) }, summary, ...children);
  element.dataset.group = title;
  element.addEventListener('toggle', () => {
    if (element.open) opened.add(title);
    else opened.delete(title);
  });
  // The page a group is about shows when the writer opens it, not when it is drawn open again.
  summary.addEventListener('click', () => {
    if (element.open || where === null) return;
    show(where);
    drawSoon();
  });
  return element;
};
/** The groups about one kind of page: choosing that page above the preview opens its group. */
const PAGE_GROUPS: Record<string, string> = { home: 'Home', post: 'Posts', archive: 'Archive' };
const opened = new Set<string>();

const OPENING_NAMES = {
  book: 'Stacked, in a narrow column',
  panorama: 'Full width',
  split: 'Side by side, uneven',
  portrait: 'Side by side, equal',
};
const SCALES = { small: 'Small', medium: 'Medium', large: 'Large' };

const limit = (key: LimitName, step: number) => [LIMITS[key][0], LIMITS[key][1], step] as const;

function lookGroups(l: Look): HTMLElement[] {
  const set = (change: Partial<Look>) => {
    look = { ...(look as Look), ...change };
    touched = true;
  };
  const size = (change: Partial<Look['size']>) => {
    set({ size: { ...(look as Look).size, ...change } });
  };
  const headline = (change: Partial<Look['size']['headline']>) => {
    size({ headline: { ...(look as Look).size.headline, ...change } });
  };
  const covers = (change: Partial<Look['covers']>) => {
    set({ covers: { ...(look as Look).covers, ...change } });
  };
  const HEADLINES = '.shell-page-title, .shell-post-title, .shell-lead-title';
  const opening = (need: Need): Where => ({
    page: 'post',
    screen: 'wide',
    need,
    at: '.shell-opener',
  });
  const logo = /<a class="shell-site-title"[^>]*>\s*<img/.test(site.frame.header);
  return [
    make('h2', { textContent: 'Whole site' }),
    group(
      'Layout',
      null,
      select(
        'Top of the page',
        {
          simple: 'Simple line',
          banner: 'Large banner',
          rail: 'Column at the side',
          strip: 'Thin strip',
        },
        l.header,
        (header) => {
          set({ header });
        },
        { redraw: true, where: { at: '.shell-site-title' } },
      ),
      // Only these two headers draw one, and a logo takes its place.
      !logo && (l.header === 'rail' || l.header === 'strip')
        ? select(
            'Mark beside your site’s name',
            { shown: 'Show', hidden: 'Hide' },
            l.mark,
            (mark) => {
              set({ mark });
            },
            { where: { at: '.shell-site-title' } },
          )
        : null,
      select(
        'Headlines',
        {
          centered: 'Centred',
          bold: 'Large and bold',
          caption: 'Like a caption',
          label: 'Like a label',
        },
        l.headline,
        (h) => {
          set({ headline: h });
        },
        { hint: 'Titles of posts and pages, and the headings above lists.' },
      ),
      range(
        'Widest page',
        limit('size.width', 1),
        l.size.width,
        'rem',
        (width) => {
          size({ width });
        },
        { hint: 'Shows on a large screen. 16 pixels make 1 rem.', where: { screen: 'large' } },
      ),
      range(
        'Rounded corners',
        limit('radius', 1),
        l.radius,
        'px',
        (radius) => {
          set({ radius });
        },
        { hint: 'On pictures, boxes and buttons.', where: ROUNDED },
      ),
    ),
    group(
      'Fonts and sizes',
      null,
      select(
        'Fonts',
        {
          system: 'The reader’s own fonts',
          book: 'Newsreader',
          press: 'Archivo and Newsreader',
          grotesk: 'Space Grotesk',
          mono: 'IBM Plex Mono and Space Grotesk',
        },
        l.type,
        (type) => {
          set({ type });
        },
        { hint: SLOWER },
      ),
      font('Font for text', 'body', l.fonts.body, 'As chosen in Fonts', (body) => {
        set({ fonts: { ...(look as Look).fonts, body } });
      }),
      font('Font for headlines', 'heading', l.fonts.heading, 'As chosen in Fonts', (heading) => {
        set({ fonts: { ...(look as Look).fonts, heading } });
      }),
      range(
        'Text size',
        limit('size.text', 1),
        l.size.text,
        'px',
        (text) => {
          size({ text });
        },
        { hint: 'On a laptop. A phone shows it a little smaller.' },
      ),
      range(
        'Headline on a phone',
        limit('size.headline.min', 0.1),
        l.size.headline.min,
        'rem',
        (min) => {
          headline({ min });
        },
        {
          hint: 'A very long word can make it smaller, so that it fits.',
          where: { screen: 'phone', at: HEADLINES },
        },
      ),
      range(
        'Headline on a large screen',
        limit('size.headline.max', 0.1),
        l.size.headline.max,
        'rem',
        (max) => {
          headline({ max });
        },
        {
          hint: 'A long title beside a picture stays smaller, so that it fits.',
          where: { screen: 'large', at: HEADLINES },
        },
      ),
    ),
    group(
      'Colours',
      null,
      ...colours(l.colors, (scheme, role, value) => {
        const { colors } = look as Look;
        set({ colors: { ...colors, [scheme]: { ...colors[scheme], [role]: value } } });
      }),
    ),
    make('h2', { textContent: 'One kind of page' }),
    group(
      'Home',
      { page: 'home' },
      select(
        'Arrangement of posts',
        {
          rows: 'Rows',
          cards: 'Cards',
          grid: 'Grid of pictures',
          beside: 'Beside the first post',
          spreads: 'Uneven pairs',
        },
        l.posts,
        (posts) => {
          set({ posts });
        },
        {
          redraw: true,
          hint: 'The posts after the first one.',
          where: { page: 'home', at: '.shell-section-posts' },
        },
      ),
      l.posts === 'beside'
        ? range(
            'Posts beside the first',
            limit('count.beside', 1),
            l.count.beside,
            'at most',
            (beside) => {
              set({ count: { ...(look as Look).count, beside } });
            },
            { where: { page: 'home', screen: 'wide', at: '.shell-beside' } },
          )
        : null,
      make('p', {
        className: 'hint',
        textContent: 'The first post is arranged by its cover, under Covers.',
      }),
    ),
    group(
      'Posts',
      { page: 'post' },
      select(
        'Text of a post',
        {
          initial: 'Large first letter',
          pullquote: 'Large quotations',
          pictures: 'Wide pictures',
          ruled: 'Lines between parts',
        },
        l.text,
        (text) => {
          set({ text });
        },
        { where: { page: 'post', at: '.shell-post-body' } },
      ),
      range(
        'Line length',
        limit('measure', 1),
        l.measure,
        'characters',
        (measure) => {
          set({ measure });
        },
        { where: { page: 'post', screen: 'wide', need: 'plain', at: '.shell-post-body' } },
      ),
      select(
        'Pictures side by side',
        { rows: 'Rows of one height', tiles: 'Tiles' },
        l.gallery,
        (gallery) => {
          set({ gallery });
        },
        {
          redraw: true,
          hint: 'For two or more pictures with no text between them.',
          where: { page: 'post', screen: 'wide', need: 'group', at: '.shell-plates' },
        },
      ),
      l.gallery === 'rows'
        ? range(
            'Pictures in a row',
            limit('count.row', 1),
            l.count.row,
            'at most',
            (r) => {
              set({ count: { ...(look as Look).count, row: r } });
            },
            { where: { page: 'post', screen: 'wide', need: 'group', at: '.shell-plates' } },
          )
        : null,
    ),
    group(
      'Covers',
      opening('cover'),
      make('p', {
        className: 'hint',
        textContent: 'The top of every post, and of the first post on Home.',
      }),
      select(
        'Arrange each post by',
        { adaptive: 'The shape of its cover', fixed: 'One way for every post' },
        mode,
        (m) => {
          mode = m;
        },
        { redraw: true, where: opening('cover') },
      ),
      ...(mode === 'fixed'
        ? [
            select(
              'Every post',
              OPENING_NAMES,
              l.covers.fixed,
              (fixed) => {
                covers({ fixed });
              },
              { where: opening('cover') },
            ),
          ]
        : [
            select(
              'A wide cover',
              OPENING_NAMES,
              l.covers.wide,
              (wide) => {
                covers({ wide });
              },
              { where: opening('wide') },
            ),
            select(
              'A square cover',
              OPENING_NAMES,
              l.covers.square,
              (square) => {
                covers({ square });
              },
              { where: opening('square') },
            ),
          ]),
      select(
        'Order of picture and title',
        { picture: 'Picture first', title: 'Title first' },
        l.covers.first,
        (first) => {
          covers({ first });
        },
        { where: { page: 'post', need: 'cover', at: '.shell-opener' } },
      ),
      range(
        'Space between picture and title',
        limit('size.gap', 0.1),
        l.size.gap,
        'rem',
        (gap) => {
          size({ gap });
        },
        { where: opening('cover') },
      ),
      make('h3', { textContent: 'Tall covers' }),
      make('p', {
        className: 'hint',
        textContent:
          'A cover is tall when it is at least a fifth higher than it is wide, such as a phone photo held upright.',
      }),
      mode === 'fixed'
        ? null
        : select(
            'A tall cover',
            OPENING_NAMES,
            l.covers.tall,
            (tall) => {
              covers({ tall });
            },
            { where: opening('tall') },
          ),
      range(
        'Tallest it can be on a phone',
        limit('covers.phone', 1),
        l.covers.phone,
        '% of the screen',
        (phone) => {
          covers({ phone });
        },
        {
          hint: 'The whole picture gets smaller, never cropped. On a short phone it takes less, so that the text starts on the first screen.',
          where: { page: 'post', screen: 'phone', need: 'tall', at: '.shell-opener img' },
        },
      ),
    ),
    group(
      'Archive',
      { page: 'archive' },
      select(
        'Arrangement of the archive',
        { list: 'List', years: 'Large years', contact: 'Small pictures', numbered: 'Numbered' },
        l.archive,
        (archive) => {
          set({ archive });
        },
        { where: { page: 'archive' } },
      ),
    ),
  ];
}

function originalGroups(): HTMLElement[] {
  const design = originalDesign();
  const set = (key: OriginalKey, value: unknown) => {
    values = withOriginal(values, key, value, defaultsOf(values));
  };
  const own = defaultsOf(values).fonts;
  const names = Object.keys(data.themes);
  // A theme that is gone stays chosen until the writer picks one there is.
  const gone =
    typeof values.theme === 'string' && !names.includes(values.theme) ? values.theme : null;
  return [
    data.pinned === null && (names.length > 1 || gone !== null)
      ? select(
          'Theme',
          {
            ...Object.fromEntries(names.map((n) => [n, n === DEFAULT_THEME ? 'Default' : n])),
            ...(gone === null ? {} : { [gone]: `${gone} (no longer installed)` }),
          },
          gone ?? themeOf(values),
          (theme) => {
            values = withTheme(values, theme, defaultsOf(values));
          },
          { redraw: true, hint: 'What you haven’t changed below follows the theme.' },
        )
      : make('div'),
    group(
      'Layout',
      null,
      select(
        'Home page',
        { list: 'List', cards: 'Cards', minimal: 'Minimal' },
        design.homeLayout,
        (v) => {
          set('homeLayout', v);
        },
        {
          hint: 'Used while Site settings → Layout has no sections.',
          where: { page: 'home' },
        },
      ),
      select(
        'Post width',
        { narrow: 'Narrow', wide: 'Wide' },
        design.postWidth,
        (v) => {
          set('postWidth', v);
        },
        { where: { page: 'post', screen: 'wide' } },
      ),
      range(
        'Rounded corners',
        limit('radius', 1),
        design.radius,
        'px',
        (v) => {
          set('radius', v);
        },
        { where: ROUNDED },
      ),
    ),
    group(
      'Fonts and sizes',
      null,
      font(
        'Font for text',
        'body',
        design.fonts.body,
        own.body?.family ?? 'The reader’s own',
        (v) => {
          set('fonts.body', v ?? own.body);
        },
      ),
      font(
        'Font for headlines',
        'heading',
        design.fonts.heading,
        own.heading?.family ?? 'The reader’s own',
        (v) => {
          set('fonts.heading', v ?? own.heading);
        },
      ),
      make('p', { className: 'hint', textContent: SLOWER }),
      select('Text size', SCALES, design.scale, (v) => {
        set('scale', v);
      }),
      range(
        'Line length',
        limit('measure', 1),
        design.measure,
        'characters',
        (v) => {
          set('measure', v);
        },
        { where: { page: 'post', screen: 'wide', at: '.shell-post-body' } },
      ),
    ),
    group(
      'Colours',
      null,
      ...colours(design.colors, (scheme, role, value) => {
        set(`colors.${scheme}.${role}`, value);
      }),
    ),
  ];
}

/** The groups, with the control `keep` named still in use after they are drawn again. */
function drawGroups(keep?: string): void {
  const controls = [...$('groups').querySelectorAll<HTMLElement>('[id]')].map((c) => c.id);
  const place = keep === undefined ? -1 : controls.indexOf(keep);
  const label =
    keep === undefined ? null : document.querySelector(`label[for="${keep}"]`)?.textContent;
  ids = 0;
  $('groups').replaceChildren(...(look === null ? originalGroups() : lookGroups(look)));
  if (place === -1) return;
  [...$('groups').querySelectorAll<HTMLLabelElement>('label')]
    .find((l) => l.textContent === label)
    ?.control?.focus();
}

function drawLooks(): void {
  const own = Object.keys(savedLooks(values));
  const option = (value: string, title: string, note: string) => {
    const input = make('input', { type: 'radio', value, checked: value === name });
    input.name = 'look';
    input.disabled = data.pinned !== null && value !== NO_LOOK;
    input.addEventListener('change', () => {
      choose(value);
    });
    const tag = make('span', { className: 'tag' });
    tag.dataset.look = value;
    return make(
      'label',
      {},
      input,
      make('span', {}, title, ' ', tag, make('span', { className: 'hint', textContent: note })),
    );
  };
  const inUse = $('look-list').contains(document.activeElement);
  $('look-list').replaceChildren(
    option('Literary', 'Literary', 'Quiet and centred, for stories and poems'),
    option('Editorial', 'Editorial', 'Large headlines and cards, like a magazine'),
    option('Photographic', 'Photographic', 'Pictures first, with a column at the side'),
    option('Fieldbook', 'Fieldbook', 'Ruled and labelled, like a notebook'),
    ...own.map((n) => option(n, n, 'Your look')),
    ...(mixed === null ? [] : [option(MIXED, 'A new mix', 'Not saved yet')]),
    option(NO_LOOK, 'Original', 'One plain column, just the words'),
  );
  // The arrow keys go on from the look just chosen.
  if (inUse) $('look-list').querySelector<HTMLElement>(':checked')?.focus({ preventScroll: true });
  button('mix').disabled = data.pinned !== null;
}

function choose(which: string): void {
  name = which;
  look = lookNamed(which);
  if (which === NO_LOOK) look = null;
  // Which arrangement every post takes stands beside the look in the file, not in it.
  const now = readEdition(saved.edition).chosen;
  mode = now?.name === which ? now.mode : 'adaptive';
  touched = false;
  nameField.value = '';
  drawLooks();
  drawGroups();
  update();
}

const warning = (title: string, ...children: Child[]): HTMLElement =>
  make(
    'div',
    { className: 'warning' },
    make('p', {}, make('strong', { textContent: title })),
    ...children,
  );

function drawNotes(): void {
  const colors: Record<Scheme, Palette> = (look ?? originalDesign()).colors;
  const failures = checkContrast(colors);
  const custom = [...(snapshot?.content.values() ?? [])]
    .join('')
    .replace(/\/\*[^]*?\*\//g, '')
    .trim();
  const was = usedName();
  $('notes').replaceChildren(
    ...(data.pinned === null
      ? []
      : [
          make('p', {
            className: 'hint',
            textContent: `Your site’s code sets the theme to ${data.pinned}, so no look or theme can be chosen here. To choose one, take theme out of shell() in astro.config.ts.`,
          }),
        ]),
    ...(look === null && themeOf(values) !== themeOf(saved)
      ? [
          make('p', {
            className: 'hint',
            textContent:
              'The preview shows this theme’s colours and fonts. Its own layout shows once your site has updated.',
          }),
        ]
      : []),
    ...(custom !== '' && name !== was
      ? [
          make('p', {
            className: 'hint',
            textContent:
              'Your site has custom CSS. It stays on in every look and may need changes to fit this one.',
          }),
        ]
      : []),
    ...(failures.length === 0
      ? []
      : [
          warning(
            'Some colours are hard to read',
            make(
              'ul',
              {},
              ...failures.map(({ mode: scheme, key, color, suggestion }) => {
                const item = make(
                  'li',
                  {},
                  `${ROLE_NAMES[key]}, ${scheme}: ${color} is too close to the background. `,
                );
                if (suggestion !== null) {
                  const fix = make('button', {
                    type: 'button',
                    className: 'quiet',
                    textContent: `Use ${suggestion}`,
                  });
                  fix.addEventListener('click', () => {
                    touched = true;
                    if (look === null)
                      values = withOriginal(
                        values,
                        `colors.${scheme}.${key}`,
                        suggestion,
                        defaultsOf(values),
                      );
                    else
                      look = {
                        ...look,
                        colors: {
                          ...look.colors,
                          [scheme]: { ...look.colors[scheme], [key]: suggestion },
                        },
                      };
                    drawGroups();
                    update();
                    say(`${ROLE_NAMES[key]} is ${suggestion} now.`, true);
                  });
                  item.append(fix);
                }
                return item;
              }),
            ),
          ),
        ]),
  );
}

function say(text: string, focus = false): void {
  $('status').textContent = text;
  if (focus) $('status').focus();
}
function alarm(text: string | null): void {
  $('message').textContent = text;
  $('message').hidden = text === null;
}

function drawSaving(): void {
  const asks = needsName();
  $('name-row').hidden = !asksName();
  if (!asks) {
    $('name-problem').hidden = true;
    nameField.removeAttribute('aria-invalid');
  }
  for (const tag of document.querySelectorAll<HTMLElement>('#look-list .tag'))
    tag.textContent = tagOf(tag.dataset.look ?? '');
  const save = button('save');
  save.disabled = saving || snapshot === null || !changed();
  save.textContent = saving ? 'Saving…' : asks ? 'Save as my look' : 'Save';
  button('undo').disabled = saving || !(changed() || asksName());
  const own = Object.hasOwn(savedLooks(values), name);
  const used = usedName() === name;
  $('delete').hidden = !own || used || snapshot === null;
  button('delete').disabled = saving;
  $('mine').hidden = look === null;
  $('mix-label').textContent = mixed === null ? 'Mix a new look' : 'Mix again';
}

/** A word beside a look in the list: the one the site uses, and the one being changed. */
function tagOf(of: string): string {
  if (of === name && of !== MIXED) {
    if (lookChanged() && isStartingPoint(of)) return 'Your version, not saved';
    if (lookChanged() || (usedName() === of && changed())) return 'Changed, not saved';
  }
  if (usedName() !== of) return '';
  return isLive() ? 'On your site' : 'Saved, not on your site yet';
}
/** Whether the live site was built from the saved design. */
const isLive = (): boolean => designFile(saved) === designFile(readDesignFile(data.file));
const usedName = (): string => readEdition(saved.edition).chosen?.name ?? NO_LOOK;

// ---- Saving ----

/** Starts the screen again from design.json as `source` has it. */
function start(source: string | undefined): void {
  saved = readDesignFile(source);
  values = saved;
  const { chosen } = readEdition(saved.edition);
  name = data.pinned === null ? (chosen?.name ?? NO_LOOK) : NO_LOOK;
  look = chosen !== null && data.pinned === null ? chosen.look : null;
  mode = chosen?.mode ?? 'adaptive';
  mixed = null;
  touched = false;
  nameField.value = '';
  drawLooks();
  drawGroups();
  update();
}

/**
 * Saves design.json. When something else was saved meanwhile, it is saved again on top as long as
 * this file is the one the writer started from.
 */
async function commit(next: Record<string, unknown>, message: string, done: string): Promise<void> {
  if (saving || repository === null || snapshot === null) return;
  saving = true;
  alarm(null);
  drawSaving();
  const from = snapshot.files.get(DESIGN);
  const change = {
    path: DESIGN,
    source: designFile(next),
    message: waits ? `[skip ci] ${message}` : message,
  };
  try {
    let answer = await repository.save(change, snapshot);
    for (let tries = 0; answer === 'changed'; tries++) {
      const now = await repository.read();
      if (now.files.get(DESIGN) !== from || tries === 3) {
        alarm(
          'Your design was changed somewhere else while this page was open, so nothing was saved. Reload the page to start from the newest one.',
        );
        return;
      }
      snapshot = now;
      answer = await repository.save(change, now);
    }
    snapshot = answer;
  } catch (error) {
    alarm(said(error));
    if (error instanceof UnsureError) snapshot = null; // it may be saved: never send it twice
    return;
  } finally {
    saving = false;
    drawSaving();
  }
  start(change.source);
  say(
    `${done} ${waits ? 'It isn’t on your site yet: press Publish Changes.' : 'Your site updates in about 2 minutes.'}`,
    true,
  );
  // The editor's own status line counts this save too (status.ts).
  if (window.parent !== window) window.parent.postMessage('shell-saved', location.origin);
}

$('controls').addEventListener('submit', (event) => {
  event.preventDefault();
  if (button('save').disabled) return;
  const as = needsName() ? nameField.value.trim() : name;
  const problem = needsName() ? nameProblem(as, Object.keys(savedLooks(values))) : null;
  $('name-problem').textContent = problem;
  $('name-problem').hidden = problem === null;
  nameField.setAttribute('aria-invalid', String(problem !== null));
  if (problem !== null) {
    nameField.focus();
    return;
  }
  const title = look === null ? 'the original design' : `the look “${as}”`;
  void commit(wanted(), `Use ${title}`, `Saved: your site uses ${title}.`);
});
nameField.addEventListener('input', drawSaving);
$('undo').addEventListener('click', () => {
  start(snapshot?.files.get(DESIGN) ?? designFile(saved));
  say('Back to the design you have.', true);
});
$('delete').addEventListener('click', () => {
  if (!window.confirm(`Delete the look ${name}? Your posts stay as they are.`)) return;
  void commit(withoutLook(saved, name), `Delete the look “${name}”`, `${name} is deleted.`);
});
$('mix').addEventListener('click', () => {
  mixed = mixedLook();
  choose(MIXED);
});
$('mine').addEventListener('click', () => {
  if (look === null) return;
  const { colors, fonts } = originalDesign();
  look = { ...look, colors, fonts };
  touched = true;
  drawGroups();
  update();
  say('This look has the colours and fonts of your original design now.', true);
});
$('views').addEventListener('change', ({ target }) => {
  const { name: changedGroup, value } = target as HTMLInputElement;
  if (changedGroup === 'page')
    for (const element of document.querySelectorAll<HTMLDetailsElement>('#groups details'))
      if (Object.values(PAGE_GROUPS).includes(element.dataset.group ?? ''))
        element.open = element.dataset.group === PAGE_GROUPS[value];
  turned();
  drawSoon();
});

async function load(): Promise<void> {
  const ask = async (path: string): Promise<unknown> => {
    const response = await fetch(path, { cache: 'no-cache' });
    if (!response.ok) throw new Error('Your site didn’t answer. Reload the page in a minute.');
    return response.json();
  };
  try {
    [site, data] = (await Promise.all([
      ask('/admin/preview/data.json'),
      ask('/admin/design/data.json'),
    ])) as [PreviewData, DesignData];
    live = data.live;
    const token = githubToken();
    if (token !== null) {
      repository = githubRepository({
        repo,
        branch,
        folder,
        token,
        fetcher: githubFetch,
        sort: (path) =>
          path === 'src/settings/design.json'
            ? 'files'
            : path === 'src/styles/custom.css'
              ? 'content'
              : null,
      });
      snapshot = await repository.read();
    }
    const examples = examplesFor(data.samples);
    samples = [...data.samples, ...examples];
    const options = (posts: readonly SamplePost[], from: number) =>
      posts.map((post, n) =>
        make('option', { value: String(from + n), textContent: String(post.data.title) }),
      );
    $('sample').replaceChildren(
      ...options(data.samples, 0),
      ...(examples.length === 0
        ? []
        : [
            make(
              'optgroup',
              { label: 'Not on your site' },
              ...options(examples, data.samples.length),
            ),
          ]),
    );
    if (narrow.matches) choosePreview('screen', 'phone');
    $('screen').hidden = false;
    start(snapshot === null ? data.file : snapshot.files.get(DESIGN));
    fit();
    new ResizeObserver(fit).observe($('stage'));
    say(token === null ? 'Sign in to the editor to save a design. You can try them all here.' : '');
  } catch (error) {
    say('');
    alarm(said(error));
  }
}
void load();
