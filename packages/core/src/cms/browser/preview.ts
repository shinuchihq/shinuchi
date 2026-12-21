// The CMS preview (Writer and CMS tab, Preview pane). Sveltia's preview pane draws each post and page
// as the published site will show it: the Markdown step runs in worker.js, the markup comes from
// ../preview/page.ts, and the site's header, footer and settings from /admin/preview/data.json,
// which the build writes. Beside the form it redraws a moment after typing stops; in Sveltia's
// single-pane mode it draws when the writer presses Preview.
//
// It is the one admin script that inserts HTML: the body HTML has been through the web stage's
// cleaning, as the published page's has, and /admin's policy runs no inline script.
import type { PipelineOptions } from '../../markdown/pipeline.js';
import type { RenderBody } from '../preview/markdown.js';
import { renderHomePreview } from '../preview/home.js';
import { renderPreview, type PreviewOutput } from '../preview/page.js';
import type { BodyResult, PreviewData, PreviewKind, PreviewNote } from '../preview/types.js';

/** How long after the last change the pane redraws. */
const DELAY_MS = 300;
/** How often, and how many times, to look again for images Sveltia is still fetching. */
const ASSET_RETRY_MS = 500;
const ASSET_RETRIES = 20;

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
  return data;
}

/** Where the Markdown step runs: the worker, or this page when the worker can't start. */
interface Engine {
  render(markdown: string, options: PipelineOptions): Promise<BodyResult>;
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
          render: (markdown, options) =>
            new Promise((done, fail) => {
              const id = nextId++;
              waiting.set(id, { resolve: done, reject: fail });
              worker.postMessage({ id, markdown, options });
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
    render: async (markdown, options) => {
      started ??= previewMarkdown(options);
      return (await started)(markdown);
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

async function renderBody(markdown: string, settings: PreviewData): Promise<BodyResult> {
  const { math, frameOrigins } = settings;
  return (await startEngine()).render(markdown, { math, frameOrigins });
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
      output: { article: home.main, page: home.page, hasMath: false, notes: home.notes },
      settings,
    };
  }
  const body = await renderBody(typeof fields.body === 'string' ? fields.body : '', settings);
  const output = await renderPreview({
    kind,
    data: fields,
    slug,
    body,
    asset,
    preview: settings,
    now: new Date(),
  });
  return { output, settings };
}

const plain = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'toJS' in value && typeof value.toJS === 'function'
    ? (value.toJS as () => unknown)()
    : value;

/** The frame's <html> and <body> attributes, the web fonts, and KaTeX's styles when there is math. */
function dress(doc: Document, settings: PreviewData, hasMath: boolean): void {
  const { frame } = settings;
  for (const [name, value] of Object.entries(frame.htmlAttributes))
    doc.documentElement.setAttribute(name, value);
  for (const [name, value] of Object.entries(frame.bodyAttributes))
    doc.body.setAttribute(name, value);
  if (frame.headStyles.length > 0 && doc.querySelector('style[data-shell-preview]') === null) {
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
    const first = useRef(true);
    const retries = useRef(0);

    useEffect(() => guard(props.document), [props.document]);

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
              dress(props.document, settings, output.hasMath);
              setDrawn({ page: output.page, notes: output.notes });
              setFailure(null);
              // Sveltia replaces an image's repository path with its file once fetched; look again.
              if (
                urls.some((u) => !/^(blob|data|https?):/.test(u)) &&
                retries.current < ASSET_RETRIES
              ) {
                retries.current += 1;
                setTimeout(() => {
                  if (!cancelled) setLook((n) => n + 1);
                }, ASSET_RETRY_MS);
              }
            },
            (error: unknown) => {
              if (!cancelled) setFailure(error instanceof Error ? error.message : String(error));
            },
          );
        },
        first.current ? 0 : DELAY_MS,
      );
      first.current = false;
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
}
