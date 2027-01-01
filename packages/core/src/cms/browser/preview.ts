// The CMS preview (Writer and CMS tab, Preview pane). Sveltia's preview pane draws each post and page
// as the published site will show it: the Markdown step runs in worker.js, the markup comes from
// ../preview/page.ts, and the site's header, footer and settings from /admin/preview/data.json,
// which the build writes. Beside the form it redraws a moment after typing stops; in Sveltia's
// single-pane mode it draws when the writer presses Preview.
//
// It is the one admin script that inserts HTML: the body HTML has been through the web stage's
// cleaning, as the published page's has, and /admin's policy runs no inline script.
import { activate } from './explorer.js';
import type { PipelineOptions } from '../../markdown/pipeline.js';
import { FRAME_MESSAGES } from '../../markdown/simulation.js';
import type { RenderBody } from '../preview/markdown.js';
import { renderHomePreview } from '../preview/home.js';
import { renderPreview, type PreviewOutput } from '../preview/page.js';
import type { BodyResult, PreviewData, PreviewKind, PreviewNote } from '../preview/types.js';

/** How long after the last change the pane redraws. */
const DELAY_MS = 300;
/** How long to wait before each new look for images Sveltia is still fetching: about 16 s in all. */
const ASSET_RETRY_MS = [50, 100, 200, 400, ...Array<number>(31).fill(500)];

// What Sveltia hands a preview template (Sveltia's CustomPreviewTemplateProps), as far as it's used.
interface EntryLike {
  get(key: string): unknown;
}
interface TemplateProps {
  entry: EntryLike;
  getAsset: (path: string) => { url: string } | undefined;
  document: Document;
}
interface ReactLike {
  createElement: (
    type: unknown,
    props: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown;
  useState: <T>(initial: T) => [T, (next: T | ((previous: T) => T)) => void];
  useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => void;
  useRef: <T>(initial: T) => { current: T };
}
export interface CmsLike {
  React: ReactLike;
  registerPreviewStyle(href: string): void;
  registerPreviewTemplate(name: string, component: unknown): void;
}

let data: Promise<PreviewData> | undefined;
function loadData(): Promise<PreviewData> {
  data ??= fetch('/admin/preview/data.json', { cache: 'no-cache' }).then(async (response) => {
    if (!response.ok)
      throw new Error(`/admin/preview/data.json answered ${String(response.status)}`);
    return (await response.json()) as PreviewData;
  });
  data.catch(() => {
    data = undefined; // tried again on the next draw
  });
  return data;
}

/** Where the Markdown step runs: the worker, or this page when the worker can't start. */
interface Engine {
  render(markdown: string, options: PipelineOptions, translation: unknown): Promise<BodyResult>;
  where: 'worker' | 'page';
}
interface Waiting {
  resolve: (result: BodyResult) => void;
  reject: (error: Error) => void;
}
type Answer = { ready: true } | { id: number; result?: BodyResult; error?: string };

/** How long the worker may take to say it is listening before the page does the work itself. */
const START_TIMEOUT_MS = 15_000;

/**
 * The worker, once it has said it is listening: nothing is sent before then, because a browser may
 * hand a starting module worker messages before its code has run, and drop them (preview-worker.ts).
 */
function workerEngine(): Promise<Engine> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker('/admin/preview/worker.js', { type: 'module' });
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const waiting = new Map<number, Waiting>();
    let nextId = 0;
    let ready = false;
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error('The preview worker did not start'));
    }, START_TIMEOUT_MS);
    worker.onmessage = (event: MessageEvent<Answer>) => {
      const answer = event.data;
      if ('ready' in answer) {
        ready = true;
        clearTimeout(timer);
        resolve({
          where: 'worker',
          render: (markdown, options, translation) =>
            new Promise((done, fail) => {
              const id = nextId++;
              waiting.set(id, { resolve: done, reject: fail });
              worker.postMessage({ id, markdown, options, translation });
            }),
        });
        return;
      }
      const entry = waiting.get(answer.id);
      waiting.delete(answer.id);
      if (answer.result === undefined)
        entry?.reject(new Error(answer.error ?? 'The Markdown step failed'));
      else entry?.resolve(answer.result);
    };
    worker.onerror = (event) => {
      const error = new Error(event.message || 'The preview worker stopped');
      for (const entry of waiting.values()) entry.reject(error);
      waiting.clear();
      worker.terminate();
      clearTimeout(timer);
      if (ready)
        engine = undefined; // the next draw starts a new worker
      else reject(error);
    };
  });
}

/** The same Markdown step on this page, for a browser whose worker won't start. */
async function pageEngine(): Promise<Engine> {
  const { previewMarkdown } = await import('../preview/markdown.js');
  let started: Promise<RenderBody> | undefined;
  return {
    where: 'page',
    render: async (markdown, options, translation) => {
      started ??= previewMarkdown(options);
      return (await started)(markdown, translation);
    },
  };
}

let engine: Promise<Engine> | undefined;
function startEngine(): Promise<Engine> {
  engine ??= workerEngine()
    .catch(() => pageEngine())
    .catch((error: unknown) => {
      engine = undefined; // tried again on the next draw
      throw error;
    });
  return engine;
}

/** The last body drawn, so a look for images doesn't run the Markdown step again. */
let last: { key: string; result: BodyResult } | undefined;

async function renderBody(
  markdown: string,
  settings: PreviewData,
  translation?: unknown,
): Promise<BodyResult> {
  // How a translation is shown changes the body too, with its text the same.
  const key = JSON.stringify([markdown, translation]);
  if (last?.key === key) return last.result;
  const { math, frameOrigins, blocks = { enabled: false } } = settings;
  const result = await (
    await startEngine()
  ).render(
    markdown,
    {
      math,
      frameOrigins,
      blocks: { ...blocks, timeZone: settings.timezone, language: settings.language },
    },
    translation,
  );
  last = { key, result };
  return result;
}

/**
 * Starts the worker and loads its Markdown code while the editor starts, so the first post opened
 * doesn't wait for five files, one after another. A failure here is met again, and shown, by the draw.
 */
function warmUp(): void {
  loadData()
    .then((settings) => renderBody('', settings))
    .catch(() => undefined);
}

/** Where the Markdown step runs now, for tests/e2e/preview.spec.ts. */
export async function previewEngine(): Promise<Engine['where']> {
  return (await startEngine()).where;
}

/** A post or page from the fields the editor holds; tests/e2e/preview.spec.ts calls it too. */
export async function previewPage(
  kind: PreviewKind,
  fields: Record<string, unknown>,
  slug: string,
  asset: (path: string) => string | undefined,
): Promise<{ output: PreviewOutput; settings: PreviewData }> {
  const settings = await loadData();
  if (kind === 'home') {
    const home = renderHomePreview(fields, settings);
    return {
      output: {
        article: home.main,
        page: home.page,
        hasMath: false,
        blocks: [],
        notes: home.notes,
      },
      settings,
    };
  }
  const body = await renderBody(
    typeof fields.body === 'string' ? fields.body : '',
    settings,
    fields.translation,
  );
  const output = await renderPreview({
    kind,
    data: fields,
    slug,
    body,
    asset,
    measure,
    preview: settings,
    now: new Date(),
  });
  for (const src of body.simulations ?? []) {
    const size = await fileSize(asset(src));
    if (size > FRAME_WARN_BYTES)
      output.notes.push({
        level: 'warning',
        message: (size > FRAME_MAX_BYTES ? FRAME_MESSAGES.tooBig : FRAME_MESSAGES.big)(src),
      });
  }
  return { output, settings };
}

const measured = new Map<string, Promise<{ width: number; height: number }>>();
/** A picture's own size, which a look arranges it by. One that can't load yet has none. */
function measure(url: string): Promise<{ width: number; height: number }> {
  let size = measured.get(url);
  if (size === undefined) {
    size = new Promise((resolve) => {
      const image = new Image();
      image.onload = () => {
        resolve({ width: image.naturalWidth, height: image.naturalHeight });
      };
      image.onerror = () => {
        measured.delete(url); // Sveltia may still be fetching it
        resolve({ width: 0, height: 0 });
      };
      image.src = url;
    });
    measured.set(url, size);
  }
  return size;
}

/** §7.4's limits, as content/frames.ts applies them at build. */
const FRAME_WARN_BYTES = 5 * 1024 * 1024;
const FRAME_MAX_BYTES = 10 * 1024 * 1024;
const sizes = new Map<string, number>();
/** The size of a file the editor holds, read once; 0 while it isn't there to read. */
async function fileSize(url: string | undefined): Promise<number> {
  if (url?.startsWith('blob:') !== true) return 0;
  const known = sizes.get(url);
  if (known !== undefined) return known;
  try {
    const { size } = await (await fetch(url)).blob();
    sizes.set(url, size);
    return size;
  } catch {
    return 0;
  }
}

const plain = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'toJS' in value && typeof value.toJS === 'function'
    ? (value.toJS as () => unknown)()
    : value;

/** The frame's <html> and <body> attributes, the web fonts, and KaTeX's styles when there is math. */
function dress(
  doc: Document,
  settings: PreviewData,
  hasMath: boolean,
  blocks: readonly string[],
): void {
  const { frame } = settings;
  for (const [name, value] of Object.entries(frame.htmlAttributes))
    doc.documentElement.setAttribute(name, value);
  for (const [name, value] of Object.entries(frame.bodyAttributes))
    doc.body.setAttribute(name, value);
  if (
    frame.headStyles.length > 0 &&
    doc.querySelector('style[data-shell-preview="fonts"]') === null
  ) {
    const style = doc.createElement('style');
    style.dataset.shellPreview = 'fonts';
    style.textContent = frame.headStyles.join('\n');
    doc.head.append(style);
  }
  if (
    hasMath &&
    settings.katexCss !== '' &&
    doc.querySelector('link[data-shell-preview]') === null
  ) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = settings.katexCss;
    link.dataset.shellPreview = 'katex';
    doc.head.append(link);
  }
  // The CSS each block's file gives it, already limited to the block (CP-0008).
  const css = (settings.blocks?.kinds ?? [])
    .filter((kind) => blocks.includes(kind.name))
    .map((kind) => kind.css ?? '')
    .join('\n');
  let style = doc.querySelector<HTMLStyleElement>('style[data-shell-preview="blocks"]');
  if (style === null && css !== '') {
    style = doc.createElement('style');
    style.dataset.shellPreview = 'blocks';
    doc.head.append(style);
  }
  if (style !== null && style.textContent !== css) style.textContent = css;
}

/**
 * Links and forms in the preview go nowhere: a click on Subscribe must not subscribe anyone. Sveltia's
 * frame has <base href="(site)" target="_blank">, so an in-page link such as a footnote's would open
 * the site in a new tab; the preview scrolls to its target instead.
 */
function guard(doc: Document): () => void {
  const click = (event: Event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link === null) return;
    event.preventDefault();
    const href = link.getAttribute('href') ?? '';
    if (href.startsWith('#') && href.length > 1) {
      doc.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView();
    }
  };
  const submit = (event: Event) => {
    event.preventDefault();
  };
  doc.addEventListener('click', click, true);
  doc.addEventListener('submit', submit, true);
  return () => {
    doc.removeEventListener('click', click, true);
    doc.removeEventListener('submit', submit, true);
  };
}

const HEADINGS: Record<PreviewNote['level'], string> = {
  error: 'The site won’t update until these are fixed',
  warning: 'When this is published',
  info: 'About this preview',
};

function template(CMS: CmsLike, kind: PreviewKind) {
  const { createElement: h, useState, useEffect, useRef } = CMS.React;

  function Notes({ notes }: { notes: PreviewNote[] }) {
    const groups = (['error', 'warning', 'info'] as const)
      .map((level) => ({
        level,
        messages: [...new Set(notes.filter((n) => n.level === level).map((n) => n.message))],
      }))
      .filter((group) => group.messages.length > 0);
    if (groups.length === 0) return null;
    return h(
      'aside',
      { className: 'shell-preview-notes', 'aria-label': 'Preview notes' },
      ...groups.map((group) =>
        h(
          'section',
          { key: group.level, className: `shell-preview-notes-${group.level}` },
          h('h2', null, HEADINGS[group.level]),
          h(
            'ul',
            null,
            ...group.messages.map((message) =>
              h('li', { key: message }, message.charAt(0).toUpperCase() + message.slice(1)),
            ),
          ),
        ),
      ),
    );
  }

  return function ShellPreview(props: TemplateProps) {
    const fields = (plain(props.entry.get('data')) ?? {}) as Record<string, unknown>;
    const entrySlug = props.entry.get('slug');
    const slug = typeof entrySlug === 'string' ? entrySlug : '';
    const key = JSON.stringify(fields);
    const [drawn, setDrawn] = useState<{ page: string; notes: PreviewNote[] } | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [look, setLook] = useState(0);
    const drawnKey = useRef<string | null>(null);
    const retries = useRef(0);

    useEffect(() => guard(props.document), [props.document]);
    useEffect(() => {
      props.document.querySelectorAll<HTMLElement>('shell-explorer').forEach(activate);
      return undefined;
    }, [props.document, drawn]);

    useEffect(() => {
      let cancelled = false;
      const timer = setTimeout(
        () => {
          const urls: string[] = [];
          const asset = (path: string) => {
            const url = props.getAsset(path)?.url;
            if (url !== undefined) urls.push(url);
            return url;
          };
          previewPage(kind, fields, slug, asset).then(
            ({ output, settings }) => {
              if (cancelled) return;
              dress(props.document, settings, output.hasMath, output.blocks);
              setDrawn({ page: output.page, notes: output.notes });
              setFailure(null);
              // Sveltia replaces an image's repository path with its file once fetched; look again.
              const wait = ASSET_RETRY_MS[retries.current];
              if (wait !== undefined && urls.some((u) => !/^(blob|data|https?):/.test(u))) {
                retries.current += 1;
                setTimeout(() => {
                  if (!cancelled) setLook((n) => n + 1);
                }, wait);
              }
            },
            (error: unknown) => {
              if (!cancelled) setFailure(error instanceof Error ? error.message : String(error));
            },
          );
        },
        // Only typing waits: the first draw and a new look for images start at once.
        drawnKey.current === null || drawnKey.current === key ? 0 : DELAY_MS,
      );
      drawnKey.current = key;
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
      // The fields' text stands for the fields; look counts the image retries.
    }, [key, look]);

    if (failure !== null) {
      return h(
        'p',
        { className: 'shell-preview-note' },
        `The preview couldn’t be drawn: ${failure}`,
      );
    }
    if (drawn === null) return h('p', { className: 'shell-preview-note' }, 'Drawing the preview…');
    return h(
      'div',
      { className: 'shell-preview' },
      h(Notes, { notes: drawn.notes }),
      h('div', {
        className: 'shell-preview-page',
        dangerouslySetInnerHTML: { __html: drawn.page },
      }),
    );
  };
}

export function register(CMS: CmsLike): void {
  CMS.registerPreviewStyle('/admin/preview/preview.css');
  for (const kind of ['posts', 'pages'] as const) {
    CMS.registerPreviewTemplate(kind, template(CMS, kind));
  }
  // Settings → Layout, by its file's name (CP-0009).
  CMS.registerPreviewTemplate('layout', template(CMS, 'home'));
  warmUp();
}
