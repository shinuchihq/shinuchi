// The subscriber tools at /admin/subscribers/ (§12.6; Writer and CMS tab, Status line and subscriber
// tools). Sveltia opens the page in a same-origin frame through registerCustomPage, so it can read the
// writer's GitHub token from localStorage. Every request uses the shell_admin cookie, falling back
// once to the token; every POST sends X-Shell-Admin: 1. Plain DOM, one script, no framework.

export interface Stats {
  counts: Record<string, number>;
  provider: string;
  contactLimit: number | null;
  activeByProvider: Record<string, number>;
  nextScheduledAt: string | null;
  lastDispatchAt: string | null;
  alerts: { kind: string; key: string; at: string; message: string }[];
  /** Active subscribers the provider doesn't hold yet, at most 1,000 (CP-0018 A6). */
  waiting?: number;
}

export type ImportResult = { email: string; result: string; reason?: string };

const STATUSES = ['active', 'pending', 'unsubscribed', 'bounced', 'complained', 'erased'];
const PROVIDERS: Record<string, string> = { resend: 'Resend', kit: 'Kit' };
const BATCH = 40;
/** status.ts's SEEN_KEY: the newest notice time seen here, which the status line reads. */
const SEEN_KEY = 'shell-notices.seenAt';
/** The import under way, kept for this tab only, so a reload can resume it (CP-0018 A6). */
const RESUME_KEY = 'shell-import';

/** RFC 4180: quoted fields may hold commas, quotes (doubled) and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const c = source[i] ?? '';
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

const norm = (header: string) =>
  header
    .toLowerCase()
    .replace(/[\s_]+/g, ' ')
    .trim();

/** The first column named email, email_address or email address, ignoring case and spaces. */
export function emailColumn(header: readonly string[]): number {
  return header.findIndex((h) => ['email', 'email address'].includes(norm(h)));
}

const truthy = (value: string | undefined) => /^(true|yes|1)$/i.test((value ?? '').trim());
const falsy = (value: string | undefined) => /^(false|no|0)$/i.test((value ?? '').trim());

/**
 * Whether the file marks the row as opted out: email_disabled true (Substack), a status of
 * unsubscribed, cancelled, bounced, complained, inactive, erased or cleaned, unsubscribed true, or
 * subscribed_to_emails false (Ghost).
 */
export function optedOut(header: readonly string[], row: readonly string[]): boolean {
  const cell = (name: string) => {
    const i = header.findIndex((h) => norm(h) === name);
    return i === -1 ? undefined : row[i];
  };
  const status = (cell('status') ?? '').trim().toLowerCase();
  return (
    truthy(cell('email disabled')) ||
    [
      'unsubscribed',
      'cancelled',
      'bounced',
      'complained',
      'inactive',
      'erased',
      'cleaned',
    ].includes(status) ||
    truthy(cell('unsubscribed')) ||
    falsy(cell('subscribed to emails'))
  );
}

/**
 * Whether the file marks the row as never confirmed: a status of pending (a Shinuchi backup, Mailchimp)
 * or unconfirmed. An import makes a row active, so these stay out (§12.2).
 */
export function unconfirmed(header: readonly string[], row: readonly string[]): boolean {
  const i = header.findIndex((h) => norm(h) === 'status');
  return i !== -1 && ['pending', 'unconfirmed'].includes((row[i] ?? '').trim().toLowerCase());
}

export interface ImportFile {
  emails: string[];
  optedOut: string[];
  unconfirmed: string[];
  error?: string;
}

/** The addresses to send, those the file marks as opted out, and those it marks as never confirmed. */
export function readImport(text: string): ImportFile {
  const none = { emails: [], optedOut: [], unconfirmed: [] };
  const [header, ...rows] = parseCsv(text);
  if (header === undefined) return { ...none, error: 'The file is empty.' };
  const column = emailColumn(header);
  if (column === -1)
    return {
      ...none,
      error: 'The file has no column named email, email_address or email address.',
    };
  const file: ImportFile = { emails: [], optedOut: [], unconfirmed: [] };
  for (const row of rows) {
    const email = (row[column] ?? '').trim();
    if (email === '') continue;
    if (optedOut(header, row)) file.optedOut.push(email);
    else if (unconfirmed(header, row)) file.unconfirmed.push(email);
    else file.emails.push(email);
  }
  return file;
}

/**
 * Why a page of the export can't be used, or null. Every page must be a successful answer that starts
 * with the first page's header, so an error answer is never joined in as rows (§2 G4).
 */
export function exportPageError(
  page: number,
  status: number,
  text: string,
  header: string | null,
): string | null {
  const first = text.split('\r\n', 1)[0] ?? '';
  const ok =
    status >= 200 && status < 300 && /^id,email(,|$)/.test(first) && (header ?? first) === first;
  return ok
    ? null
    : `The export stopped at page ${String(page)}: the site answered ${String(status)}. Nothing was downloaded, so try again.`;
}

/** Export pages joined into one CSV: the header once, CRLF line ends. */
export function joinPages(pages: readonly string[]): string {
  const lines: string[] = [];
  pages.forEach((page, n) => {
    const pageLines = page.split('\r\n').filter((line) => line !== '');
    lines.push(...(n === 0 ? pageLines : pageLines.slice(1)));
  });
  return `${lines.join('\r\n')}\r\n`;
}

const cell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

export function resultsCsv(results: readonly ImportResult[]): string {
  const lines = [
    'email,result,reason',
    ...results.map((r) => [r.email, r.result, r.reason ?? ''].map(cell).join(',')),
  ];
  return `${lines.join('\r\n')}\r\n`;
}

export function limitLine(
  stats: Pick<Stats, 'provider' | 'contactLimit' | 'activeByProvider'>,
): string {
  const active = stats.activeByProvider[stats.provider] ?? 0;
  const name = PROVIDERS[stats.provider] ?? stats.provider;
  // An empty list doesn't name a provider the writer may not have chosen yet (CP-0018 A11).
  if (Object.values(stats.activeByProvider).every((n) => n === 0))
    return 'No contacts at your email provider yet.';
  return stats.contactLimit === null
    ? `${active.toLocaleString('en')} contacts on ${name}`
    : `${active.toLocaleString('en')} of ${stats.contactLimit.toLocaleString('en')} contacts on ${name}'s free plan`;
}

/**
 * A warning when importing `rows` addresses could take the list past the provider's free limit, or
 * null (CP-0018 A12). Rows already active are skipped by the import, so this is the worst case.
 * Resend keeps accepting contacts past 1,000 and then refuses every newsletter (F-RESEND); Kit's free
 * plan stops sending past 10,000 until the account upgrades (help.kit.com/en/articles/16627071).
 */
export function limitWarning(
  stats: Pick<Stats, 'provider' | 'contactLimit' | 'activeByProvider'>,
  rows: number,
): string | null {
  if (stats.contactLimit === null || rows === 0) return null;
  const active = stats.activeByProvider[stats.provider] ?? 0;
  if (active + rows <= stats.contactLimit) return null;
  const limit = stats.contactLimit.toLocaleString('en');
  const now = `You have ${active.toLocaleString('en')} and the file has ${rows.toLocaleString('en')}.`;
  return stats.provider === 'resend'
    ? `This import could take your list past Resend's free limit of ${limit} contacts. ${now} Above the limit, Resend refuses every newsletter until you're back under it. For a bigger list, switch to Kit, which is free up to 10,000 subscribers, or move to a paid Resend plan first.`
    : `This import could take your list past ${PROVIDERS[stats.provider] ?? stats.provider}'s free limit of ${limit} subscribers. ${now} Above the limit, your newsletter stops until you move to a paid plan.`;
}

/** "12 subscribers waiting to reach Resend", or null when none are (CP-0018 A6). */
export function waitingLine(stats: Pick<Stats, 'provider' | 'waiting'>): string | null {
  const n = stats.waiting ?? 0;
  if (n === 0) return null;
  const count = n >= 1000 ? '1,000 or more' : n.toLocaleString('en');
  const name = PROVIDERS[stats.provider] ?? stats.provider;
  return `${count} subscriber${n === 1 ? '' : 's'} waiting to reach ${name}. The site adds them a few at a time, every 15 minutes, so ${name}'s own count catches up.`;
}

/** "About 4 minutes left", from the time the batches so far took (CP-0018 A6). */
export function timeLeft(rowsLeft: number, msPerBatch: number): string {
  const minutes = Math.ceil((Math.ceil(rowsLeft / BATCH) * msPerBatch) / 60_000);
  return minutes <= 1 ? 'Less than a minute left.' : `About ${String(minutes)} minutes left.`;
}

/** An import under way: its file, every address to send, and the results of those sent so far. */
export interface SavedImport {
  file: string;
  emails: string[];
  results: ImportResult[];
}

/** The saved import, if it is well formed and unfinished. */
export function readSaved(text: string | null): SavedImport | null {
  try {
    const saved = JSON.parse(text ?? 'null') as Partial<SavedImport> | null;
    if (
      typeof saved?.file !== 'string' ||
      !Array.isArray(saved.emails) ||
      !Array.isArray(saved.results) ||
      saved.results.length >= saved.emails.length
    )
      return null;
    return saved as SavedImport;
  } catch {
    return null;
  }
}

/** The provider active contacts are still synced to, when it isn't the one now set. */
export function switchFrom(stats: Pick<Stats, 'provider' | 'activeByProvider'>): string | null {
  const other = Object.entries(stats.activeByProvider).find(
    ([id, n]) => id !== stats.provider && n > 0,
  );
  return other?.[0] ?? null;
}

// The page.

function token(): string | null {
  try {
    const user = JSON.parse(localStorage.getItem('sveltia-cms.user') ?? 'null') as {
      token?: unknown;
    } | null;
    return typeof user?.token === 'string' ? user.token : null;
  } catch {
    return null;
  }
}

class Refused extends Error {}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if ((init.method ?? 'GET') === 'POST') {
    headers.set('X-Shell-Admin', '1');
    headers.set('Content-Type', 'application/json');
  }
  let response = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const bearer = token();
  if (response.status === 403 && bearer !== null) {
    headers.set('Authorization', `Bearer ${bearer}`);
    response = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  }
  if (response.status === 403) {
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Refused(body?.error?.message ?? "You aren't allowed to manage subscribers.");
  }
  return response;
}

const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

function el(tag: string, text?: string, attrs: Record<string, string> = {}): HTMLElement {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = el('a', '', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const today = () => new Date().toISOString().slice(0, 10);

function renderStats(stats: Stats): void {
  const counts = $('counts');
  counts.replaceChildren(
    ...STATUSES.map((status) => {
      const item = el('div');
      item.append(
        el('dt', (status[0] ?? '').toUpperCase() + status.slice(1)),
        el('dd', (stats.counts[status] ?? 0).toLocaleString('en')),
      );
      return item;
    }),
  );
  $('limit').textContent = limitLine(stats);
  const meter = $('meter') as HTMLMeterElement;
  if (stats.contactLimit === null) meter.hidden = true;
  else {
    meter.max = stats.contactLimit;
    meter.high = stats.contactLimit * 0.9;
    meter.value = stats.activeByProvider[stats.provider] ?? 0;
  }
  renderNotices(stats.alerts);
  const from = switchFrom(stats);
  $('switch').hidden = from === null;
  if (from !== null) {
    $('switch-text').textContent =
      `${(stats.activeByProvider[from] ?? 0).toLocaleString('en')} active subscribers are still on ${PROVIDERS[from] ?? from}. Move them to ${PROVIDERS[stats.provider] ?? stats.provider}.`;
    $('switch-button').dataset.from = from;
  }
}

/**
 * The notices, each with Dismiss, and Dismiss all (CP-0018 A9). Showing them marks them seen, so the
 * status line stops turning yellow for them.
 */
function renderNotices(alerts: Stats['alerts']): void {
  const notices = $('notices');
  notices.replaceChildren(
    ...(alerts.length === 0
      ? [el('li', 'No notices.')]
      : alerts.map((a) => {
          const item = el('li');
          const button = el('button', 'Dismiss', {
            type: 'button',
            'aria-label': `Dismiss: ${a.message.slice(0, 80)}`,
          });
          button.addEventListener(
            'click',
            guard(() => dismissNotices({ kind: a.kind, key: a.key })),
          );
          item.append(
            el('time', new Date(a.at).toLocaleString(), { datetime: a.at }),
            document.createTextNode(` ${a.message} `),
            button,
          );
          return item;
        })),
  );
  $('notices-all').hidden = alerts.length < 2;
  const newest = alerts[0]?.at;
  if (newest !== undefined) {
    try {
      const seen = localStorage.getItem(SEEN_KEY);
      if (seen === null || newest > seen) localStorage.setItem(SEEN_KEY, newest);
    } catch {
      // Storage can be blocked; the status line then keeps its colour, which is harmless.
    }
  }
}

async function dismissNotices(which: { kind: string; key: string } | { all: true }): Promise<void> {
  const response = await api('/api/admin/alerts/dismiss', {
    method: 'POST',
    body: JSON.stringify(which),
  });
  if (!response.ok) throw new Error("The notice couldn't be dismissed. Try again.");
  renderNotices(((await response.json()) as { alerts: Stats['alerts'] }).alerts);
  $('notices').focus();
}

/** The latest stats, for the import's limit warning. */
let latest: Stats | null = null;

async function loadStats(): Promise<void> {
  const response = await api('/api/admin/stats?waiting=1');
  latest = (await response.json()) as Stats;
  const waiting = waitingLine(latest);
  $('waiting').textContent = waiting ?? '';
  $('waiting').hidden = waiting === null;
  renderStats(latest);
}

async function exportAll(): Promise<void> {
  const status = $('export-status');
  const pages: string[] = [];
  let next: string | null = '/api/admin/subscribers';
  while (next !== null) {
    status.textContent = `Fetching page ${String(pages.length + 1)}…`;
    const response = await api(next);
    const text = await response.text();
    const error = exportPageError(
      pages.length + 1,
      response.status,
      text,
      pages[0]?.split('\r\n', 1)[0] ?? null,
    );
    if (error !== null) {
      status.textContent = '';
      throw new Error(error);
    }
    pages.push(text);
    next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('Link') ?? '')?.[1] ?? null;
  }
  download(`subscribers-${today()}.csv`, joinPages(pages));
  status.textContent = 'Downloaded.';
}

let pending: { file: string; emails: string[] } | null = null;

async function chooseFile(): Promise<void> {
  const input = $('import-file') as HTMLInputElement;
  const file = input.files?.[0];
  const summary = $('import-summary');
  const warning = $('import-warning');
  warning.hidden = true;
  $('import-results').replaceChildren();
  pending = null;
  ($('import-start') as HTMLButtonElement).disabled = true;
  if (file === undefined) return;
  const parsed = readImport(await file.text());
  if (parsed.error !== undefined) {
    summary.textContent = parsed.error;
    return;
  }
  summary.textContent = `${parsed.emails.length.toLocaleString('en')} addresses to import${
    parsed.optedOut.length > 0
      ? `; ${parsed.optedOut.length.toLocaleString('en')} opted out in the file, which stay out`
      : ''
  }${
    parsed.unconfirmed.length > 0
      ? `; ${parsed.unconfirmed.length.toLocaleString('en')} never confirmed, which stay out`
      : ''
  }. Import only people who agreed to get your emails.`;
  const over = latest === null ? null : limitWarning(latest, parsed.emails.length);
  warning.textContent = over ?? '';
  warning.hidden = over === null;
  pending = { file: file.name.slice(0, 200), emails: parsed.emails };
  ($('import-start') as HTMLButtonElement).disabled = parsed.emails.length === 0;
}

function saveImport(state: SavedImport | null): void {
  try {
    if (state === null) sessionStorage.removeItem(RESUME_KEY);
    else sessionStorage.setItem(RESUME_KEY, JSON.stringify(state));
  } catch {
    // Storage can be full or blocked; the import still runs, it just can't resume after a reload.
  }
}

/** The unfinished import this tab kept, or null; blocked storage has nothing to resume. */
function storedImport(): SavedImport | null {
  try {
    return readSaved(sessionStorage.getItem(RESUME_KEY));
  } catch {
    return null;
  }
}

/** While an import runs, leaving the page asks first. */
function holdPage(event: BeforeUnloadEvent): void {
  event.preventDefault();
}

async function runImport(): Promise<void> {
  if (pending === null) return;
  await sendRows({ file: pending.file, emails: pending.emails, results: [] });
}

async function resumeImport(): Promise<void> {
  const saved = storedImport();
  $('import-resume').hidden = true;
  if (saved !== null) await sendRows(saved);
}

function discardImport(): void {
  saveImport(null);
  $('import-resume').hidden = true;
}

/** Sends the rows not yet done, 40 at a time, saving after each batch so a reload can resume. */
async function sendRows(state: SavedImport): Promise<void> {
  const { file, emails, results } = state;
  const progress = $('import-progress') as HTMLProgressElement;
  const left = $('import-time');
  progress.hidden = false;
  progress.max = emails.length;
  progress.value = results.length;
  ($('import-start') as HTMLButtonElement).disabled = true;
  left.textContent = 'Keep this tab open until the import finishes.';
  saveImport(state);
  addEventListener('beforeunload', holdPage);
  const started = Date.now();
  const first = results.length;
  try {
    for (let i = results.length; i < emails.length; i += BATCH) {
      const response = await api('/api/admin/import', {
        method: 'POST',
        body: JSON.stringify({
          file,
          rows: emails.slice(i, i + BATCH).map((email) => ({ email })),
        }),
      });
      if (!response.ok)
        throw new Error(
          `The import stopped at row ${String(i + 1)}: the site answered ${String(response.status)}.`,
        );
      results.push(...((await response.json()) as { results: ImportResult[] }).results);
      saveImport(state);
      progress.value = results.length;
      const batches = Math.ceil((results.length - first) / BATCH);
      left.textContent = `${timeLeft(emails.length - results.length, (Date.now() - started) / batches)} Keep this tab open until the import finishes.`;
    }
  } catch (error) {
    left.textContent = '';
    offerResume();
    throw error;
  } finally {
    removeEventListener('beforeunload', holdPage);
  }
  saveImport(null);
  left.textContent = '';
  const counts = new Map<string, number>();
  for (const r of results) counts.set(r.result, (counts.get(r.result) ?? 0) + 1);
  $('import-summary').textContent =
    `Done: ${[...counts].map(([k, n]) => `${String(n)} ${k.replace('_', ' ')}`).join(', ')}.`;
  const table = el('table');
  const head = el('tr');
  head.append(el('th', 'Address', { scope: 'col' }), el('th', 'Result', { scope: 'col' }));
  table.append(head);
  for (const r of results) {
    const row = el('tr');
    row.append(
      el('td', r.email),
      el('td', r.reason === undefined ? r.result : `${r.result} (${r.reason})`),
    );
    table.append(row);
  }
  const save = el('button', 'Download results', { type: 'button' });
  save.addEventListener('click', () => {
    download(`import-results-${today()}.csv`, resultsCsv(results));
  });
  $('import-results').replaceChildren(table, save);
  pending = null;
  await loadStats();
}

/** An import a reload or an error stopped: offer to finish it. */
function offerResume(): void {
  const saved = storedImport();
  if (saved === null) return;
  $('import-resume-text').textContent =
    `An import of ${saved.file} stopped after ${saved.results.length.toLocaleString('en')} of ${saved.emails.length.toLocaleString('en')} rows. Resume sends the rest; rows already added are skipped.`;
  $('import-resume').hidden = false;
}

async function runErase(event: Event): Promise<void> {
  event.preventDefault();
  const email = ($('erase-email') as HTMLInputElement).value.trim();
  if (email === '') return;
  if (
    !confirm(
      `Erase ${email}? Their address is replaced by a hash and can't be recovered. They won't get emails again unless they subscribe anew.`,
    )
  )
    return;
  const response = await api('/api/admin/erase', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
  const body = (await response.json()) as {
    id?: string | null;
    provider?: string;
    error?: { message: string };
  };
  const out = $('erase-result');
  if (!response.ok) out.textContent = body.error?.message ?? 'The erase failed.';
  else if (body.id === null) out.textContent = 'No subscriber has that address.';
  else if (body.provider === 'unsubscribed')
    out.textContent =
      "Erased here. Kit can't delete people through its API. To finish erasing, delete this subscriber in Kit.";
  else out.textContent = body.provider === 'deleted' ? 'Erased here and at Resend.' : 'Erased.';
  await loadStats();
}

async function runSwitch(): Promise<void> {
  const button = $('switch-button') as HTMLButtonElement;
  const from = button.dataset.from ?? '';
  button.disabled = true;
  let pulled = 0;
  let pushed = 0;
  let cursor: string | null = null;
  const out = $('switch-result');
  do {
    const query: string = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
    const response = await api(`/api/admin/sync${query}`, {
      method: 'POST',
      body: JSON.stringify({ from }),
    });
    const body = (await response.json()) as {
      pulled?: number;
      pushed?: number;
      next?: string | null;
      error?: { message: string };
    };
    if (!response.ok) {
      out.textContent = body.error?.message ?? 'The switch stopped.';
      button.disabled = false;
      return;
    }
    pulled += body.pulled ?? 0;
    pushed += body.pushed ?? 0;
    out.textContent = `Pulled ${String(pulled)} changes, moved ${String(pushed)} subscribers…`;
    cursor = body.next ?? null;
  } while (cursor !== null);
  out.textContent = `Done: pulled ${String(pulled)} changes, moved ${String(pushed)} subscribers.`;
  await loadStats();
}

function guard(fn: (event: Event) => Promise<void>) {
  return (event: Event) => {
    fn(event).catch((error: unknown) => {
      $('message').textContent = error instanceof Error ? error.message : String(error);
      $('message').hidden = false;
    });
  };
}

export async function init(): Promise<void> {
  try {
    await loadStats();
  } catch (error) {
    $('message').textContent = error instanceof Error ? error.message : String(error);
    $('message').hidden = false;
    $('tools').hidden = true;
    return;
  }
  $('tools').hidden = false;
  $('export-button').addEventListener('click', guard(exportAll));
  $('import-file').addEventListener('change', guard(chooseFile));
  $('import-start').addEventListener('click', guard(runImport));
  $('import-resume-button').addEventListener('click', guard(resumeImport));
  $('import-discard').addEventListener('click', discardImport);
  offerResume();
  $('erase-form').addEventListener('submit', guard(runErase));
  $('switch-button').addEventListener('click', guard(runSwitch));
  $('notices-all').addEventListener(
    'click',
    guard(() => dismissNotices({ all: true })),
  );
}

if (typeof document !== 'undefined' && document.getElementById('subscribers') !== null) void init();
