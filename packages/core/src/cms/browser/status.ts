// The status line at the top of /admin (Writer and CMS tab, Status line; §9.4). It reads
// /_shell/build.json and /api/health on load and every 60 seconds, and corrects the browser's clock
// by the Date header of those responses, so a wrong clock on the writer's computer can't mislead it.
// An admin also sees the notices and the next scheduled post, from /api/admin/stats, asked on each
// refresh with the admin cookie and then with the writer's GitHub token. Only a notice the writer
// hasn't seen in Subscribers turns the line yellow (CP-0018 A9).

const REFRESH_MS = 60_000;
/** While a save is publishing, the line checks more often, so "live" shows soon after the deploy. */
const PUBLISHING_MS = 20_000;
/** A build usually takes about 2 minutes (F-DEPLOY: 1 m 30 s from push to deploy). */
const USUAL_MS = 2 * 60_000;
const STALE_MS = 10 * 60_000;
const SAVED_KEY = 'shell-status.savedAt';
/** The newest notice time the writer has seen in Subscribers, shared with subscribers.ts. */
export const SEEN_KEY = 'shell-notices.seenAt';
/** The event that opens Post settings, shared with post-form.ts (CP-0018 A4). */
export const OPEN_POST_SETTINGS = 'shell-open-post-settings';

type Tone = 'plain' | 'good' | 'warn' | 'bad';
export interface Message {
  text: string;
  tone: Tone;
  link?: { href: string; text: string };
}
export interface State {
  now: number;
  builtAt: number | null;
  savedAt: number | null;
  /** When the writer last pressed Publish Changes, or null. */
  publishAt?: number | null;
  /** The commits on the site's branch after the live build's, from GitHub, or null if unknown. */
  pending?: Pending | null;
  needsAttention: number;
  /** Admin only: the notice count, or null for someone who isn't an admin. */
  notices?: number | null;
  /** Admin only: the newest notice not yet seen in Subscribers, its first sentence, or null. */
  unseen?: string | null;
  /** Admin only: the next scheduled post's time and the site's time zone, or null. */
  nextScheduled?: { at: number; timeZone: string } | null;
  /** The repository has Publish Changes but the site is still built from main (CP-0020). */
  publishSetup?: boolean;
  /** The live build was made from the branch live (CP-0020). */
  fromLive?: boolean;
}

/** Commits after the live build: how many, and whether one of them will be built (CP-0019). */
export interface Pending {
  count: number;
  building: boolean;
}

const SUBSCRIBERS = '/admin/#/pages/subscribers';
const GET_STARTED = '/admin/#/pages/setup';
/** Until the site is built from live, each save builds by itself (CP-0020). */
export const GOES_LIVE = 'Your saves go live as you make them.';
const FINISH_SETUP = {
  href: GET_STARTED,
  text: 'To publish them together with Publish Changes, finish Get started.',
};
/** The branch the site is built from once Publish Changes is set up (CP-0020; build-info.ts). */
const LIVE = 'live';
/** Sveltia's mark on a commit that Workers Builds skips (measured 16 Dec 2026; CP-0019). */
const SKIP = /\[skip ci\]/i;

/** Server time minus browser time, in milliseconds, from the last response with a Date header. */
let clockOffset = 0;
let builtAt: number | null = null;
let builtCommit: string | null = null;
let builtBranch: string | null = null;
let pending: Pending | null = null;
let publishAt: number | null = null;
let siteRepo: string | null = null;
/** The branch the editor saves to: main when the site is built from live (CP-0020). */
let saveBranch: string | null = null;
/** Saves wait for Publish Changes (CP-0019): each is marked [skip ci] and never builds by itself. */
let publishChanges = false;
/** The repository has publish.yml, so the site can be set up to publish from live (CP-0020). */
let publishWorkflow = false;
let needsAttention = 0;
let savedAt: number | null = readSaved();
let timer: ReturnType<typeof setTimeout> | undefined;
let refreshGeneration = 0;
/** What the last save kept as the file had it (keepUnwritten), shown until the next save. */
let kept: Message | null = null;
let keptUntil = 0;
const KEPT_MS = 60_000;

function readSaved(): number | null {
  try {
    const value = Number(sessionStorage.getItem(SAVED_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeSaved(value: number): void {
  try {
    sessionStorage.setItem(SAVED_KEY, String(value));
  } catch {
    // Storage can be blocked; the status line then forgets the save on reload, which is harmless.
  }
}

const now = (): number => Date.now() + clockOffset;

export function ago(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'less than a minute ago';
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${String(days)} day${days === 1 ? '' : 's'} ago`;
}

/** The first sentence of the newest notice newer than `seenAt`, or null when all were seen. */
export function unseenNotice(
  alerts: readonly { at: string; message: string }[],
  seenAt: string | null,
): string | null {
  const fresh = alerts.find((a) => seenAt === null || a.at > seenAt);
  if (fresh === undefined) return null;
  return /^.*?[.!?](?=\s|$)/.exec(fresh.message)?.[0] ?? fresh.message;
}

/**
 * The scheduled post: its time and zone, or once that has passed, that it goes live within minutes,
 * since the site checks for a due post every minute and then rebuilds (CP-0018 A2, A9).
 */
function scheduledText(state: State): string {
  const next = state.nextScheduled;
  if (next === null || next === undefined) return '';
  if (state.now < next.at)
    return ` Next scheduled post: ${scheduleTime(new Date(next.at).toISOString(), next.timeZone)} ${zoneName(next.at, next.timeZone)}.`;
  return ' A scheduled post is due. The site rebuilds to put it live within a few minutes.';
}

/** UTC, or GMT+5:30: the zone's short name at that moment. */
function zoneName(at: number, timeZone: string): string {
  const part = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'short' })
    .formatToParts(new Date(at))
    .find((p) => p.type === 'timeZoneName');
  return part?.value ?? timeZone;
}

/** What the line says, from the state (Writer and CMS tab, the status table). */
export function describe(state: State): Message {
  const base = describeBuild(state);
  if (state.needsAttention > 0 || base.link !== undefined) return base;
  const text = `${base.text}${scheduledText(state)}`;
  const notices = state.notices ?? 0;
  if (notices === 0 && state.publishSetup === true)
    return { ...base, text: `${text} ${GOES_LIVE}`, link: FINISH_SETUP };
  if (notices === 0) return { ...base, text };
  const count = `${String(notices)} notice${notices === 1 ? '' : 's'}`;
  const unseen = state.unseen ?? null;
  if (unseen !== null) {
    return {
      text,
      tone: base.tone === 'plain' || base.tone === 'good' ? 'warn' : base.tone,
      link: { href: SUBSCRIBERS, text: `New: ${unseen} See ${count} in Subscribers.` },
    };
  }
  // Seen ones stay a link, without the colour.
  return { ...base, text, link: { href: SUBSCRIBERS, text: `${count}.` } };
}

/** 8 Nov, 09:00 in the site's time zone. */
export function scheduleTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(
    date,
  );
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(date);
  return `${day}, ${time}`;
}

function describeBuild(state: State): Message {
  if (state.needsAttention > 0) {
    return {
      text: 'A newsletter send needs attention.',
      tone: 'bad',
      link: { href: SUBSCRIBERS, text: 'Open Subscribers for details.' },
    };
  }
  if (state.builtAt === null) return { text: 'Checking the site…', tone: 'plain' };
  const rebuilt = `Site rebuilt ${ago(state.now - state.builtAt)}.`;
  const started = startedAt(state);
  if (live(state)) {
    return started === null
      ? { text: rebuilt, tone: 'plain' }
      : { text: `Your change is live. ${rebuilt}`, tone: 'good' };
  }
  const waiting = state.pending?.building === false ? state.pending.count : 0;
  if (waiting > 0 && !publishAsked(state)) {
    const changes = waiting === 1 ? '1 saved change' : `${String(waiting)} saved changes`;
    return {
      text: `${changes} not published yet. Select Publish Changes at the top to put ${waiting === 1 ? 'it' : 'them'} live together.`,
      tone: 'warn',
    };
  }
  if (started === null) return { text: rebuilt, tone: 'plain' };
  if ((state.pending ?? null) === null && savedSincePublish(state)) {
    return {
      text: 'Saved. Select Publish Changes at the top to put your saved changes live.',
      tone: 'warn',
    };
  }
  if (state.now - started >= STALE_MS) {
    return {
      text:
        state.fromLive === true
          ? "The site hasn't rebuilt since your change. Check the email from GitHub, and in Cloudflare the build log and that Production branch is still live."
          : "The site hasn't rebuilt since your change. Check the email from GitHub, or the build log in Cloudflare.",
      tone: 'warn',
    };
  }
  // Workers Builds' Free plan runs one build at a time; saves made while a build runs wait, and only
  // the newest of them is built next (measured on a test site, 16 Dec 2026; CP-0019).
  const elapsed = state.now - started;
  const minutes = Math.floor(elapsed / 60_000);
  const soFar = minutes < 1 ? '' : ` (${String(minutes)} minute${minutes === 1 ? '' : 's'} so far)`;
  return elapsed < USUAL_MS
    ? { text: `Publishing… usually about 2 minutes${soFar}.`, tone: 'plain' }
    : {
        text: `Publishing… taking longer than usual${soFar}. Changes made while it publishes go live together in the next build.`,
        tone: 'plain',
      };
}

type BuildState = Pick<State, 'builtAt' | 'savedAt' | 'now' | 'publishAt' | 'pending' | 'fromLive'>;

/** A save since the last Publish Changes, on a site built from live: it waits for the button. */
function savedSincePublish(state: BuildState): boolean {
  const at = state.publishAt ?? null;
  return state.fromLive === true && state.savedAt !== null && (at === null || at < state.savedAt);
}

/** The later of the last save and the last Publish Changes, or null when neither happened here. */
function startedAt(state: BuildState): number | null {
  const times = [state.savedAt, state.publishAt ?? null].filter((t): t is number => t !== null);
  return times.length === 0 ? null : Math.max(...times);
}

/** Publish Changes was pressed lately, and the commit it makes may not have landed yet. */
function publishAsked(state: BuildState): boolean {
  const at = state.publishAt ?? null;
  return (
    at !== null && state.now - at < STALE_MS && (state.savedAt === null || at >= state.savedAt)
  );
}

/**
 * Whether the live site holds everything on the branch. GitHub's list of the commits after the live
 * build's decides when known: a build that started after a save can still be of an older commit, and
 * a save that skipped the build never makes one. Otherwise the times decide.
 */
export function live(state: BuildState): boolean {
  if (state.builtAt === null) return false;
  const known = state.pending ?? null;
  if (known !== null) return known.count === 0;
  // Without GitHub's answer the times decide, except that on a site built from live a save is never
  // in a build by its time alone: a scheduled post's rebuild of live doesn't hold it (CP-0020).
  if (savedSincePublish(state)) return false;
  const started = startedAt(state);
  return started === null || state.builtAt >= started;
}

/** Whether a change is on its way to the site, so the line checks more often. */
export function publishing(state: BuildState): boolean {
  const started = startedAt(state);
  if (started === null || live(state) || state.now - started >= STALE_MS) return false;
  if ((state.pending ?? null) === null && savedSincePublish(state)) return false;
  const known = state.pending ?? null;
  return known === null || known.building || publishAsked(state);
}

let measured = false;

/**
 * The line wraps on a narrow screen rather than cut off its end, which holds the link to a notice,
 * so the editor below starts at the line's measured height (--shell-status-height, shell-admin.css).
 */
function measure(line: HTMLElement): void {
  if (measured || typeof ResizeObserver === 'undefined') return;
  measured = true;
  new ResizeObserver(() => {
    document.documentElement.style.setProperty(
      '--shell-status-height',
      `${String(line.getBoundingClientRect().height)}px`,
    );
  }).observe(line);
}

function show(message: Message): void {
  const line = document.getElementById('shell-status');
  if (line === null) return;
  measure(line);
  line.dataset.tone = message.tone;
  line.textContent = message.text;
  if (message.link !== undefined) {
    const a = document.createElement('a');
    a.href = message.link.href;
    a.textContent = message.link.text;
    line.append(' ', a);
  }
}

let notices: number | null = null;
let unseen: string | null = null;
let nextScheduled: { at: number; timeZone: string } | null = null;
let siteZone = 'UTC';
/** Whether the stats answered once, so later refreshes ask again; a non-admin isn't asked twice. */
let admin = false;

const render = (): void => {
  if (kept !== null && now() < keptUntil) {
    show(kept);
    return;
  }
  show(
    describe({
      now: now(),
      builtAt,
      savedAt,
      publishAt,
      pending,
      needsAttention,
      notices,
      unseen,
      nextScheduled,
      publishSetup: publishSetup(),
      fromLive: builtBranch === LIVE,
    }),
  );
};

/** The repository has Publish Changes, and the live build reports a branch other than live (CP-0020). */
function publishSetup(): boolean {
  return publishWorkflow && builtBranch !== null && builtBranch !== LIVE;
}

let liveAsked = false;

/**
 * Makes the branch live at the commit the site serves, if it doesn't exist yet, so that Cloudflare
 * offers it as the production branch (CP-0020). Asked of GitHub once a session, with the writer's
 * token; a network failure asks again at the next refresh, and publish.yml makes live too.
 */
async function ensureLive(commit: string): Promise<void> {
  const token = githubToken();
  if (liveAsked || siteRepo === null || token === null) return;
  liveAsked = true;
  const api = `https://api.github.com/repos/${siteRepo}`;
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` };
  try {
    const branch = await fetch(`${api}/branches/${LIVE}`, { cache: 'no-store', headers });
    if (branch.status !== 404) return;
    // build.json names the commit by a short id; a new branch needs the whole one.
    const found = await fetch(`${api}/commits/${encodeURIComponent(commit)}`, { headers });
    if (!found.ok) return;
    const { sha } = (await found.json()) as { sha?: unknown };
    if (typeof sha !== 'string') return;
    await fetch(`${api}/git/refs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ref: `refs/heads/${LIVE}`, sha }),
    });
  } catch {
    liveAsked = false;
  }
}

let syncAsked = false;

/**
 * Until the site is built from live (CP-0020), the editor keeps live at main: once a session and
 * after each save it sends the event Publish Changes sends, so publish.yml moves live up to main.
 * Then whichever branch Cloudflare builds holds every save: main builds the save itself, and a
 * writer who has set Production branch to live but not yet rebuilt gets a build from live, which
 * finishes the set-up. A failure is left to the next save or session.
 */
async function keepLiveAtMain(): Promise<void> {
  const token = githubToken();
  if (siteRepo === null || token === null) return;
  syncAsked = true;
  try {
    // An editor left open while the site moved to live still thinks it builds from main. Its event
    // would put every waiting save live, so it asks the live site first and sends nothing unless
    // that is still built from another, known branch.
    const response = await fetch('/_shell/build.json', { cache: 'no-store' });
    const { branch } = response.ok ? ((await response.json()) as { branch?: unknown }) : {};
    if (typeof branch !== 'string' || branch === LIVE) return;
    await fetch(`https://api.github.com/repos/${siteRepo}/dispatches`, {
      method: 'POST',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ event_type: 'sveltia-cms-publish' }),
    });
  } catch {
    // The next save asks again.
  }
}

/** live first, so that publish.yml never finds live made while it runs. */
async function setUpLive(commit: string): Promise<void> {
  await ensureLive(commit);
  if (!syncAsked) await keepLiveAtMain();
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function githubToken(): string | null {
  try {
    const user = JSON.parse(localStorage.getItem('sveltia-cms.user') ?? 'null') as {
      token?: unknown;
    } | null;
    return typeof user?.token === 'string' ? user.token : null;
  } catch {
    return null;
  }
}

/** The cookie, then the token; a 403 means not an admin. */
async function loadAdmin(): Promise<void> {
  try {
    let response = await fetch('/api/admin/stats', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const token = githubToken();
    if (response.status === 403 && token !== null) {
      response = await fetch('/api/admin/stats', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
    if (!response.ok) return;
    const stats = (await response.json()) as {
      alerts?: { at: string; message: string }[];
      nextScheduledAt?: string | null;
    };
    admin = true;
    const alerts = Array.isArray(stats.alerts) ? stats.alerts : [];
    notices = alerts.length;
    unseen = unseenNotice(alerts, readSeen());
    const at = typeof stats.nextScheduledAt === 'string' ? Date.parse(stats.nextScheduledAt) : NaN;
    nextScheduled = Number.isFinite(at) ? { at, timeZone: siteZone } : null;
    render();
  } catch {
    // Not an admin, or the Worker is unreachable: the admin parts stay hidden.
  }
}

async function fetchJson(path: string, generation: number): Promise<unknown> {
  try {
    const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin' });
    const date = Date.parse(response.headers.get('Date') ?? '');
    if (generation === refreshGeneration && Number.isFinite(date)) clockOffset = date - Date.now();
    return response.ok ? ((await response.json()) as unknown) : null;
  } catch {
    return null;
  }
}

async function refresh(): Promise<void> {
  const generation = ++refreshGeneration;
  clearTimeout(timer);
  const [build, health] = await Promise.all([
    fetchJson('/_shell/build.json', generation),
    fetchJson('/api/health', generation),
  ]);
  if (generation !== refreshGeneration) return;
  let nextBuiltAt = builtAt;
  let nextCommit = builtCommit;
  let nextBranch = builtBranch;
  if (build !== null && typeof build === 'object' && 'builtAt' in build) {
    const time = Date.parse(String(build.builtAt));
    if (Number.isFinite(time)) nextBuiltAt = time;
    const fields = build as { commit?: unknown; branch?: unknown };
    nextCommit = typeof fields.commit === 'string' ? fields.commit : null;
    nextBranch = typeof fields.branch === 'string' ? fields.branch : null;
  }
  const nextPending = await readPending(nextCommit, nextBranch);
  if (generation !== refreshGeneration) return;
  builtAt = nextBuiltAt;
  builtCommit = nextCommit;
  builtBranch = nextBranch;
  pending = nextPending;
  if (publishSetup() && builtCommit !== null) void setUpLive(builtCommit);
  if (health !== null && typeof health === 'object' && 'needsAttention' in health) {
    needsAttention = Number(health.needsAttention) || 0;
  }
  if (admin) await loadAdmin();
  if (generation !== refreshGeneration) return;
  render();
  timer = setTimeout(
    () => void refresh(),
    publishing({ builtAt, savedAt, publishAt, pending, now: now(), fromLive: builtBranch === LIVE })
      ? PUBLISHING_MS
      : REFRESH_MS,
  );
}

/**
 * What GitHub's compare answer says about the commits after the live build's, or null. On a site
 * built from live (CP-0020) no save builds by itself: only Publish Changes moves live.
 */
export function pendingFrom(answer: unknown, fromLive = false): Pending | null {
  if (answer === null || typeof answer !== 'object') return null;
  const {
    status,
    ahead_by: ahead,
    commits,
  } = answer as {
    status?: unknown;
    ahead_by?: unknown;
    commits?: unknown;
  };
  // live may hold a scheduled post's empty rebuild commit that main lacks: its saves still count.
  const known = status === 'ahead' || status === 'identical' || (fromLive && status === 'diverged');
  if (!known || typeof ahead !== 'number') return null;
  const messages = (Array.isArray(commits) ? commits : []).map((c: unknown) => {
    const commit = (c as { commit?: { message?: unknown } } | null)?.commit;
    return typeof commit?.message === 'string' ? commit.message : '';
  });
  return { count: ahead, building: !fromLive && messages.some((m) => !SKIP.test(m)) };
}

/**
 * The commits on the site's branch after the live build's, asked of GitHub with the writer's token
 * (the admin CSP allows api.github.com). Left unknown on any failure, so the times decide.
 */
async function readPending(commit: string | null, branch: string | null): Promise<Pending | null> {
  const token = githubToken();
  if (siteRepo === null || token === null || commit === null) return null;
  try {
    const response = await fetch(
      `https://api.github.com/repos/${siteRepo}/compare/${commit}...${encodeURIComponent(saveBranch ?? branch ?? 'main')}`,
      {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
      },
    );
    return response.ok
      ? pendingFrom(await response.json(), branch !== null && branch !== (saveBranch ?? branch))
      : null;
  } catch {
    return null;
  }
}

/** Sveltia's Publish Changes button, found by its name, since it sends no event (CP-0019). */
function watchPublish(): void {
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const control = target?.closest('button, [role="menuitem"]');
    if (control?.textContent.trim() !== 'Publish Changes') return;
    refreshGeneration += 1;
    publishAt = now();
    kept = null; // the publish is the news now
    render();
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), PUBLISHING_MS);
  });
}

/** Starts the line. Called by shell-admin.js once the editor is set up. */
export function start(
  shell: {
    timezone?: string;
    repo?: string | null;
    branch?: string | null;
    publishChanges?: boolean;
    publishWorkflow?: boolean;
  } = {},
): void {
  siteZone = shell.timezone ?? 'UTC';
  siteRepo = shell.repo ?? null;
  saveBranch = shell.branch ?? null;
  publishChanges = shell.publishChanges === true;
  publishWorkflow = publishChanges || shell.publishWorkflow === true;
  show({ text: 'Checking the site…', tone: 'plain' });
  watchPublish();
  void refresh();
  // After sign-in the token exists; a short wait lets Sveltia store it on a fresh load.
  setTimeout(() => void loadAdmin(), 3_000);
}

/** Sveltia's postSave event: remember the save, in server time, and recheck the build. */
export function markSaved(): void {
  refreshGeneration += 1;
  savedAt = now();
  // With Publish Changes the save builds nothing, so it waits; GitHub's count replaces this guess.
  pending = publishChanges ? { count: (pending?.count ?? 0) + 1, building: false } : null;
  writeSaved(savedAt);
  if (publishSetup()) void keepLiveAtMain();
  render();
  clearTimeout(timer);
  // Soon, so a save that skipped the build shows as waiting for Publish Changes, not as publishing.
  timer = setTimeout(() => void refresh(), 2_000);
}

/**
 * Whether sign-in can start (GET /oauth/setup/status, CP-0004). Anything but a clear no starts the
 * editor, so an older Worker or a network hiccup never hides it.
 */
export async function signInReady(): Promise<boolean> {
  try {
    const response = await fetch('/oauth/setup/status', { cache: 'no-store' });
    if (!response.ok) return true;
    const body = (await response.json()) as { connected?: unknown };
    return body.connected !== false;
  } catch {
    return true;
  }
}

/** Shown instead of the editor until the site has a GitHub App: one button to Connect GitHub. */
export function showConnect(): void {
  show({ text: "Your site isn't connected to GitHub yet.", tone: 'warn' });
  const root = document.getElementById('nc-root');
  if (root === null) return;
  const panel = document.createElement('div');
  panel.id = 'shell-connect';
  const title = document.createElement('h1');
  title.textContent = 'Connect your site to GitHub';
  const text = document.createElement('p');
  text.textContent =
    "Your editor saves your writing to your site's repository on GitHub. Connect it once: it takes about two minutes, with nothing to copy.";
  const button = document.createElement('a');
  button.href = '/oauth/setup';
  button.className = 'shell-connect-button';
  button.textContent = 'Connect GitHub';
  panel.append(title, text, button);
  root.replaceChildren(panel);
}

/** Shown instead of the editor while the build can't tell which repository the site lives in. */
export function showSetupMessage(): void {
  show({
    text: "This site doesn't know its GitHub repository yet. Set the build variable SHELL_REPO to owner/name, then rebuild.",
    tone: 'warn',
  });
}

/** Which of the fields the editor fills by default a post's file leaves out (§9.5). */
export interface Unwritten {
  draft: boolean;
  send: boolean;
}

/**
 * Reads a Markdown file's front matter for a `draft:` line and `email.send`, block or flow style,
 * with each key bare or quoted. Only the shapes the editor and the importers write, plus hand-written
 * ones like them. A `draft` key at any depth counts as written: a wrong guess then keeps the post a
 * draft, never publishes it (§9.5).
 */
export function unwritten(file: string): Unwritten {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(file);
  const lines = (match?.[1] ?? '').split(/\r?\n/);
  const draft = lines.some((line) => /^\s*(["']?)draft\1\s*:/.test(line));
  let send = false;
  const at = lines.findIndex((line) => /^(["']?)email\1\s*:/.test(line));
  if (at !== -1) {
    const first = lines[at] ?? '';
    if (/^(["']?)email\1\s*:\s*\{/.test(first)) send = /[{,]\s*(["']?)send\1\s*:/.test(first);
    else {
      for (const line of lines.slice(at + 1)) {
        if (!/^\s/.test(line) && line.trim() !== '') break;
        if (/^\s+(["']?)send\1\s*:/.test(line)) send = true;
      }
    }
  }
  return { draft: !draft, send: !send };
}

export const KEPT_LIVE = 'Saved as live: the file had no Draft line, so the site showed it.';
export const KEPT_UNSENT =
  'Saved with Send as email off: the file had no such line, so it was off. To send it, turn Send as email on and save again.';

/**
 * Sveltia's preSave event (§9.5, interfaces.md: the editor pre-fills email.send on new posts). Sveltia
 * also fills a field's default into an existing entry that lacks the field, so a post that the build
 * treats as live and not emailed would be saved as a draft and as an email. Before saving an existing
 * post or page, this reads its file on GitHub; a field the file left out keeps the build's value.
 * Any failure leaves the save as it is.
 */
export function keepUnwritten(shell: { branch?: string | null; defaultSend?: boolean }) {
  return async ({ entry }: { entry: ImmutableLike }): Promise<ImmutableMap | undefined> => {
    kept = null;
    const collection = entry.get('collection');
    const path = entry.get('path');
    const data = entry.get('data') as ImmutableMap | undefined;
    if (entry.get('newRecord') === true || typeof path !== 'string' || !data) return;
    if (collection !== 'posts' && collection !== 'pages') return;
    const email = data.get('email') as ImmutableMap | undefined;
    const draftOn = data.get('draft') === true;
    const sendOn =
      collection === 'posts' && shell.defaultSend !== false && email?.get('send') === true
        ? email
        : undefined;
    if (!draftOn && sendOn === undefined) return;
    const file = await readFile(path, shell.branch ?? 'main');
    if (file === null) return;
    const missing = unwritten(file);
    let next = data;
    const notes: string[] = [];
    if (draftOn && missing.draft) {
      next = next.set('draft', false);
      notes.push(KEPT_LIVE);
    }
    if (sendOn !== undefined && missing.send) {
      next = next.set('email', sendOn.set('send', false));
      notes.push(KEPT_UNSENT);
    }
    if (notes.length === 0) return;
    kept = { text: notes.join(' '), tone: 'warn' };
    keptUntil = now() + KEPT_MS;
    return next;
  };
}

/** A file's text on the branch, with the writer's token, or null when it can't be read. */
async function readFile(path: string, branch: string): Promise<string | null> {
  const token = githubToken();
  if (siteRepo === null || token === null) return null;
  try {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(
      `https://api.github.com/repos/${siteRepo}/contents/${encoded}?ref=${encodeURIComponent(branch)}`,
      {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${token}` },
      },
    );
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

export const COVER_ALT_MESSAGE =
  "Add a cover description: say what the image shows, for people who can't see it.";

interface ImmutableLike {
  get(key: string): unknown;
}

/**
 * Sveltia's preSave event (§9.5): a cover needs a description. Sveltia has no conditional required
 * fields, so throwing here cancels the save; the build's own check is the guard behind it. Sveltia
 * passes the entry as an Immutable.js map, as Decap CMS does.
 */
interface ImmutableMap extends ImmutableLike {
  set(key: string, value: unknown): ImmutableMap;
  delete(key: string): ImmutableMap;
  has(key: string): boolean;
}

/**
 * Settings → Layout's Start from a preset (CP-0009): a choice there replaces the sections with the
 * preset's when the writer saves, and is itself never saved, so layout.json holds only `home`. The
 * presets come from the build, which knows the site's most-used tags for the Sections preset.
 */
export function applyLayoutPreset(presets: Record<string, unknown[]>) {
  return ({ entry }: { entry: ImmutableLike }): ImmutableMap | undefined => {
    const path = entry.get('path');
    const data = entry.get('data') as ImmutableMap | undefined;
    if (typeof path !== 'string' || !path.endsWith('src/settings/layout.json') || !data) return;
    if (!data.has('preset')) return;
    const preset = data.get('preset');
    const sections = typeof preset === 'string' ? presets[preset] : undefined;
    return (sections === undefined ? data : data.set('home', sections)).delete('preset');
  };
}

export function checkCoverAlt({ entry }: { entry: ImmutableLike }): void {
  const data = entry.get('data') as ImmutableLike | undefined;
  const cover = data?.get('cover');
  const alt = data?.get('coverAlt');
  if (typeof cover === 'string' && cover !== '' && (typeof alt !== 'string' || alt.trim() === '')) {
    // The description field may be folded away behind Post settings: open them (post-form.ts).
    if (typeof document !== 'undefined') document.dispatchEvent(new Event(OPEN_POST_SETTINGS));
    throw new Error(COVER_ALT_MESSAGE);
  }
}
