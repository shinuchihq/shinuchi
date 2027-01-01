// The status line at the top of /admin (Writer and CMS tab, Status line; §9.4). It reads
// /_shell/build.json and /api/health on load and every 60 seconds, and corrects the browser's clock
// by the Date header of those responses, so a wrong clock on the writer's computer can't mislead it.
// An admin also sees the notices and the next scheduled post, from /api/admin/stats, asked on each
// refresh with the admin cookie and then with the writer's GitHub token. Only a notice the writer
// hasn't seen in Subscribers turns the line yellow (CP-0018 A9).
import { changedItems, readTree, type Tree } from './changes-list.js';
import { answerPublish, LIVE, makeLive, PublishError, publishLive } from './publish.js';
import { githubFetch, githubToken, liveToken, storedUser } from './token.js';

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
  /** Saves wait for Publish Changes, so the line offers it when Sveltia's own button can't. */
  publish?: boolean;
  /** The link to the Changes page, which comes before `after` (CP-0028). */
  changes?: string;
  after?: string;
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
  /** The site can publish from live but is still built from main (CP-0020). */
  publishSetup?: boolean;
  /** Saves wait for Publish Changes, whichever branch the site is built from. */
  waits?: boolean;
  /** The live build was made from the site's live branch (CP-0020). */
  fromLive?: boolean;
  /** That branch: live, or a folder site's own. */
  live?: string;
}

/**
 * What waits after the live build: how many things changed (CP-0028), or commits when that can't be
 * told, and whether one of them will be built (CP-0019).
 */
export interface Pending {
  count: number;
  building: boolean;
}

/** Sveltia's name for its button, which the line's own shares. */
const PUBLISH = 'Publish Changes';
const SUBSCRIBERS = '/admin/#/pages/subscribers';
const GET_STARTED = '/admin/#/pages/setup';
const CHANGES = '#/pages/changes';
/** In a folder of a larger repository, each save builds by itself until the site is built from live. */
export const GOES_LIVE = 'Your saves go live as you make them.';
const FINISH_SETUP = {
  href: GET_STARTED,
  text: 'To publish them together with Publish Changes, finish Get started.',
};
/** On a site still built from main, a scheduled post's rebuild takes the waiting saves with it. */
const KEEP_SEPARATE = {
  href: GET_STARTED,
  text: 'It takes your unpublished changes live with it. To stop that, finish Get started.',
};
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
/** The branch the site publishes from: live, or its own in a folder of a larger repository. */
let liveName = LIVE;
/** The site's folder in its repository, such as `sites/blog/`, or '' at the root. */
let folder = '';
/** Saves wait for Publish Changes (CP-0019; finish.ts, publishMode): each is marked [skip ci]. */
let publishChanges = false;
/** The site can be set up to publish from live (CP-0020; finish.ts, publishMode). */
let canPublish = false;
/** The editor's last commit was marked [skip ci], or null before one: Save and Publish isn't. */
let commitWaited: boolean | null = null;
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
 * The next scheduled update, a post going live or an event ending (CP-0007): its time and zone, or
 * once that has passed, that the site rebuilds within minutes, since it checks every minute
 * (CP-0018 A2, A9).
 */
function scheduledText(state: State): string {
  const next = state.nextScheduled;
  if (next === null || next === undefined) return '';
  if (state.now < next.at)
    return ` Next scheduled update: ${scheduleTime(new Date(next.at).toISOString(), next.timeZone)} ${zoneName(next.at, next.timeZone)}.`;
  return ' A scheduled update is due, such as a post going live or an event ending. The site rebuilds within a few minutes.';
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
  const scheduled = scheduledText(state);
  if (base.changes !== undefined && scheduled !== '') base.after = scheduled.trim();
  const text = base.changes === undefined ? `${base.text}${scheduled}` : base.text;
  const notices = state.notices ?? 0;
  if (notices === 0 && state.publishSetup === true && state.waits === true)
    return (state.nextScheduled ?? null) === null
      ? { ...base, text }
      : { ...base, text, link: KEEP_SEPARATE };
  if (notices === 0 && state.publishSetup === true)
    return { ...base, text: `${text} ${GOES_LIVE}`, link: FINISH_SETUP };
  if (notices === 0) return { ...base, text };
  const count = `${String(notices)} notice${notices === 1 ? '' : 's'}`;
  const unseen = state.unseen ?? null;
  if (unseen !== null) {
    return {
      ...base,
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
    // A save that was put back, or undone by hand, is no change that went live (CP-0028).
    return started === null || (state.builtAt < started && !publishAsked(state))
      ? { text: rebuilt, tone: 'plain' }
      : { text: `Your change is live. ${rebuilt}`, tone: 'good' };
  }
  const waiting = state.pending?.building === false ? state.pending.count : 0;
  if (waiting > 0 && !publishAsked(state)) {
    const changes = waiting === 1 ? '1 saved change' : `${String(waiting)} saved changes`;
    return {
      text: `${changes} not published yet. Select Publish Changes at the top to put ${waiting === 1 ? 'it' : 'them'} live together.`,
      tone: 'warn',
      publish: true,
      ...(state.waits === true ? { changes: `See or undo ${waiting === 1 ? 'it' : 'them'}` } : {}),
    };
  }
  if (started === null) return { text: rebuilt, tone: 'plain' };
  if ((state.pending ?? null) === null && savedSincePublish(state)) {
    return {
      text: 'Saved. Select Publish Changes at the top to put your saved changes live.',
      tone: 'warn',
      publish: true,
    };
  }
  if (state.now - started >= STALE_MS) {
    return {
      text:
        state.fromLive === true
          ? `The site hasn't rebuilt since your change. In Cloudflare, check the build log, and that Production branch is still ${state.live ?? LIVE}.`
          : "The site hasn't rebuilt since your change. Check the build log in Cloudflare.",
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

type BuildState = Pick<
  State,
  'builtAt' | 'savedAt' | 'now' | 'publishAt' | 'pending' | 'fromLive' | 'waits'
>;

/** A save since the last Publish Changes, on a site whose saves wait for the button. */
function savedSincePublish(state: BuildState): boolean {
  const at = state.publishAt ?? null;
  const waits = state.waits === true || state.fromLive === true;
  return waits && state.savedAt !== null && (at === null || at < state.savedAt);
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
  // Without GitHub's answer the times decide, except that a save that waits for Publish Changes is
  // never in a build by its time alone: a scheduled post's rebuild of live doesn't hold it (CP-0020).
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
  const focused = document.activeElement?.className === 'shell-publish';
  line.dataset.tone = message.tone;
  line.textContent = message.text;
  const link = (href: string, text: string): void => {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = text;
    line.append(' ', a);
  };
  if (message.changes !== undefined) link(`/admin/${CHANGES}`, message.changes);
  if (message.after !== undefined) line.append(` ${message.after}`);
  if (message.link !== undefined) link(message.link.href, message.link.text);
  if (message.publish === true && !sveltiaPublishes()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shell-publish';
    button.textContent = PUBLISH;
    button.addEventListener('click', () => {
      publishPressed().catch(() => {}); // the line says why
    });
    line.append(' ', button);
    if (focused) button.focus();
  }
}

/**
 * Whether Sveltia's own Publish Changes can be pressed. Sveltia turns it off when the branch's last
 * commit isn't marked [skip ci], taking it as published: after a deletion, which it never marks, and
 * after a pull request merged on GitHub (Sveltia 5.8.0). Those wait too on a site built from live, and
 * a deletion also on one built from main, where the editor marks it (publish.ts, markAll).
 */
const sveltiaPublishes = (): boolean => pressed !== null || sveltiaButton() !== undefined;

function sveltiaButton(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('#nc-root button')].find(
    (button) => !button.disabled && button.textContent.trim() === PUBLISH,
  );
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
      waits: publishChanges,
      fromLive: builtBranch === liveName,
      live: liveName,
    }),
  );
};

/** The site can publish from live, and the live build reports another branch (CP-0020). */
function publishSetup(): boolean {
  return canPublish && builtBranch !== null && builtBranch !== liveName;
}

/**
 * Saves wait, but Cloudflare still builds the branch they go to. True as well while the live build is
 * unknown: publishing to both branches is right for either.
 */
const builtFromSaves = (): boolean => publishChanges && folder === '' && builtBranch !== liveName;

/** One publish at a time in this tab, so two never race to move live. */
let moving: Promise<unknown> = Promise.resolve();

/** Moves live up to the branch the editor saves to (publish.ts), with the writer's token. */
async function moveLive(): Promise<void> {
  const token = githubToken();
  const repo = siteRepo;
  if (repo === null || token === null)
    throw new PublishError('Sign in to the editor again, then press Publish Changes.', 401);
  const run = moving.then(() =>
    publishLive(
      repo,
      { branch: saveBranch ?? 'main', live: liveName, both: builtFromSaves() },
      token,
      githubFetch,
    ),
  );
  moving = run.catch(() => {});
  await run;
}

/** The publish the writer's press started, until it ends: pressing again joins it. */
let pressed: Promise<void> | null = null;

/**
 * Sveltia's button pressed (publish.ts). Sveltia turns the button off only once GitHub has answered,
 * some seconds later, so a writer who sees nothing happen presses again. It goes off at the press
 * here, and comes back as the publish ends, when Sveltia turns it off itself or shows what failed.
 * Sveltia draws a button grey by its aria-disabled, not by disabled alone (5.8.0).
 */
function publishPressed(): Promise<void> {
  if (pressed !== null) return pressed;
  const button = sveltiaButton();
  const turnOff = (off: boolean): void => {
    if (button === undefined) return;
    button.disabled = off;
    button.ariaDisabled = String(off);
  };
  turnOff(true);
  pressed = publishNow().finally(() => {
    pressed = null;
    turnOff(false);
  });
  return pressed;
}

/**
 * Publish Changes: the line says it is publishing, or why it stopped. After Save and Publish, the
 * save's own note (keepUnwritten) stays up first.
 */
async function publishNow(saved = false): Promise<void> {
  refreshGeneration += 1;
  publishAt = now();
  if (!saved) kept = null; // the publish is the news now
  render();
  clearTimeout(timer);
  timer = setTimeout(() => void refresh(), PUBLISHING_MS);
  try {
    await moveLive();
    tellPages();
  } catch (error) {
    publishAt = null;
    kept = {
      text: error instanceof PublishError ? error.message : `Publishing failed: ${String(error)}`,
      tone: 'bad',
    };
    keptUntil = now() + KEPT_MS;
    render();
    throw error;
  }
}

let liveOffered = false;

/**
 * Until the site is built from live (CP-0020), the editor makes the branch once a session, so that
 * Cloudflare offers it as the production branch. In a folder of a larger repository only Check
 * publishing makes it, since the repository holds other work and may run checks on every new branch.
 */
async function offerLive(): Promise<void> {
  const token = githubToken();
  if (siteRepo === null || folder !== '' || token === null) return;
  liveOffered = true;
  try {
    await makeLive(siteRepo, { branch: saveBranch ?? 'main', live: liveName }, token, githubFetch);
  } catch {
    // The next session asks again, and Publish Changes makes it too.
  }
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

/** The kind of backend the writer signed in with: github, or local or test-repo on a developer's computer. */
function signedInWith(): string | null {
  const name = storedUser()?.backendName;
  return name === 'proxy' ? 'local' : typeof name === 'string' ? name : null;
}

/** The cookie, then the token; a 403 means not an admin. */
async function loadAdmin(): Promise<void> {
  try {
    let response = await fetch('/api/admin/stats', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const token = response.status === 403 ? await liveToken() : null;
    if (token !== null) {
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
  if (publishSetup() && !liveOffered) void offerLive();
  if (health !== null && typeof health === 'object' && 'needsAttention' in health) {
    needsAttention = Number(health.needsAttention) || 0;
  }
  if (admin) await loadAdmin();
  if (generation !== refreshGeneration) return;
  render();
  timer = setTimeout(
    () => void refresh(),
    publishing({
      builtAt,
      savedAt,
      publishAt,
      pending,
      now: now(),
      waits: publishChanges,
      fromLive: builtBranch === liveName,
    })
      ? PUBLISHING_MS
      : REFRESH_MS,
  );
}

/**
 * What GitHub's compare answer says about the commits after the live build's, or null. On a site
 * built from live (CP-0020) no save builds by itself: only Publish Changes moves live. `inFolder`
 * names the commits that touch the site's folder, so the rest of a larger repository isn't counted.
 */
export function pendingFrom(
  answer: unknown,
  fromLive = false,
  inFolder: ReadonlySet<string> | null = null,
): Pending | null {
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
  const counted = (Array.isArray(commits) ? commits : [])
    .map((c: unknown) => c as { sha?: unknown; commit?: { message?: unknown } } | null)
    .filter((c) => inFolder === null || inFolder.has(String(c?.sha)));
  const messages = counted.map((c) =>
    typeof c?.commit?.message === 'string' ? c.commit.message : '',
  );
  return {
    count: inFolder === null ? ahead : counted.length,
    building: !fromLive && messages.some((m) => !SKIP.test(m)),
  };
}

/**
 * The commits on the site's branch after the live build's, asked of GitHub with the writer's token
 * (the admin CSP allows api.github.com). Left unknown on any failure, so the times decide.
 */
async function readPending(commit: string | null, branch: string | null): Promise<Pending | null> {
  const token = githubToken();
  if (siteRepo === null || token === null || commit === null) return null;
  const saves = encodeURIComponent(saveBranch ?? branch ?? 'main');
  const ask = async (path: string): Promise<unknown> => {
    const response = await githubFetch(`https://api.github.com/repos/${siteRepo ?? ''}/${path}`, {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  };
  try {
    const answer = await ask(`compare/${commit}...${saves}`);
    const fromLive = branch !== null && branch !== (saveBranch ?? branch);
    const all = pendingFrom(answer, fromLive);
    if (publishChanges && all !== null && !all.building && all.count > 0) {
      const count = await countItems(answer, saves, ask).catch(() => null);
      if (count !== null) return { count, building: false };
    }
    if (folder === '' || all === null || all.count === 0) return all;
    const touching = (await ask(
      `commits?sha=${saves}&path=${encodeURIComponent(folder.replace(/\/$/, ''))}&per_page=100`,
    )) as { sha: string }[];
    return pendingFrom(answer, fromLive, new Set(touching.map((c) => c.sha)));
  } catch {
    return null;
  }
}

/** The files of the trees last compared, which never change under their hash. */
const trees = new Map<string, Tree>();

/**
 * How many things differ between the live build and what is saved, as the Changes page lists them: a
 * post saved three times is one, and one put back is none (CP-0028). Null when GitHub's compare
 * answer doesn't name both trees, or lists a tree in part.
 */
async function countItems(
  answer: unknown,
  saves: string,
  ask: (path: string) => Promise<unknown>,
): Promise<number | null> {
  interface Listed {
    commit?: { tree?: { sha?: string } };
  }
  const {
    base_commit: base,
    commits = [],
    ahead_by: ahead,
  } = answer as { base_commit?: Listed; commits?: Listed[]; ahead_by?: number };
  const before = base?.commit?.tree?.sha;
  // GitHub lists the newest commit last, but not every commit of a long list.
  const after = commits.length === ahead ? commits.at(-1)?.commit?.tree?.sha : saves;
  if (before === undefined || after === undefined) return null;
  const treeOf = async (at: string): Promise<Tree | null> =>
    trees.get(at) ?? readTree(await ask(`git/trees/${at}?recursive=1`), folder);
  const [live, saved] = await Promise.all([treeOf(before), treeOf(after)]);
  if (live === null || saved === null) return null;
  trees.clear();
  trees.set(before, live);
  if (after !== saves) trees.set(after, saved);
  return changedItems(live, saved).length;
}

/** Starts the line. Called by shell-admin.js once the editor is set up. */
export function start(
  shell: {
    timezone?: string;
    repo?: string | null;
    branch?: string | null;
    live?: string;
    folder?: string;
    publishChanges?: boolean;
    canPublish?: boolean;
  } = {},
): void {
  siteZone = shell.timezone ?? 'UTC';
  siteRepo = shell.repo ?? null;
  saveBranch = shell.branch ?? null;
  liveName = shell.live ?? LIVE;
  folder = shell.folder ?? '';
  publishChanges = shell.publishChanges === true;
  canPublish = publishChanges || shell.canPublish === true;
  show({ text: 'Checking the site…', tone: 'plain' });
  if (siteRepo !== null) {
    answerPublish(globalThis, siteRepo, {
      publish: publishPressed,
      markAll: builtFromSaves,
      committed: (waits) => (commitWaited = waits),
    });
  }
  void refresh();
  // After sign-in the token exists; a short wait lets Sveltia store it on a fresh load.
  setTimeout(() => void loadAdmin(), 3_000);
}

/** The Blocks page saves by itself, in its frame, and says so (CP-0008). */
export function hearSaves(win: Pick<Window, 'addEventListener' | 'location'> = window): void {
  win.addEventListener('message', (event) => {
    if (event.origin !== win.location.origin || event.data !== 'shell-saved') return;
    commitWaited = null; // it wasn't Sveltia's commit
    markSaved();
  });
}

/**
 * The Changes page, in its frame, has put saves back (CP-0028). Nothing was saved then that could go
 * live, so the line counts again; and the editor, which read the repository when it loaded, loads
 * again as the writer leaves the page, so it can't show, or save, the text that was undone.
 */
export function hearUndone(win: Pick<Window, 'addEventListener' | 'location'> = window): void {
  let stale = false;
  win.addEventListener('message', (event) => {
    if (event.origin !== win.location.origin || event.data !== 'shell-undone') return;
    stale = true;
    savedAt = null;
    try {
      sessionStorage.removeItem(SAVED_KEY);
    } catch {
      // Storage can be blocked; then nothing was kept there either.
    }
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 1_000);
  });
  win.addEventListener('hashchange', () => {
    if (stale && !win.location.hash.startsWith(CHANGES)) win.location.reload();
  });
}

/** Tells the Changes page, when it is open, that what it lists has just been published. */
function tellPages(): void {
  for (const frame of document.querySelectorAll<HTMLIFrameElement>('#nc-root iframe'))
    frame.contentWindow?.postMessage('shell-live-moved', location.origin);
}

/**
 * Get started, in its frame, says when Check publishing has seen the site rebuilt (CP-0020). The line
 * then looks at once, and not up to a minute later.
 */
export function hearPublished(win: Pick<Window, 'addEventListener' | 'location'> = window): void {
  win.addEventListener('message', (event) => {
    if (event.origin === win.location.origin && event.data === 'shell-published') void refresh();
  });
}

/** Sveltia's postSave event: remember the save, in server time, and recheck the build. */
export function markSaved(): void {
  refreshGeneration += 1;
  savedAt = now();
  // With Publish Changes the save builds nothing, so it waits. GitHub's count follows: this may be
  // the same post saved again, which is still one change.
  pending = publishChanges ? { count: Math.max(pending?.count ?? 0, 1), building: false } : null;
  writeSaved(savedAt);
  // Save and Publish leaves its commit unmarked and does nothing else, which builds main, not live.
  if (publishChanges && commitWaited === false) {
    commitWaited = null; // one save can end in several postSave events
    publishNow(true).catch(() => {}); // the line says why
    return;
  }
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

export const UNCHECKED_POST =
  'We couldn’t check the saved Draft and email settings. Your edits are still here. Try saving again when GitHub is available.';
export const UNCHECKED_PAGE =
  'We couldn’t check the saved Draft setting. Your edits are still here. Try saving again when GitHub is available.';
export const KEPT_UNCHECKED =
  'Saved to your local folder. Check the Draft and Send as email lines in the file before you publish it.';

/**
 * Sveltia's preSave event (§9.5, interfaces.md: the editor pre-fills email.send on new posts). Sveltia
 * also fills a field's default into an existing entry that lacks the field, so a post that the build
 * treats as live and not emailed would be saved as a draft and as an email. Before saving an existing
 * post or page, this reads its file on GitHub; a field the file left out keeps the build's value.
 * When the file can't be read, nothing tells the writer's own choice from a filled-in default, so
 * throwing cancels the save: neither guess is safe, and the edits stay in the form for another try.
 * A local folder or the test backend has no file on GitHub to compare with, so those saves go
 * ahead, and a local one says what wasn't checked.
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
    const service = signedInWith();
    if (githubToken() === null && (service === 'local' || service === 'test-repo')) {
      if (service === 'local') keep(KEPT_UNCHECKED);
      return;
    }
    // Sveltia gives the path it is about to write. After Edit Slug, GitHub still has the old one.
    const branch = shell.branch ?? 'main';
    const before = openedPath(path, typeof location === 'undefined' ? '' : location.hash);
    const file =
      (await readFile(path, branch)) ?? (before === path ? null : await readFile(before, branch));
    if (file === null) throw new Error(collection === 'posts' ? UNCHECKED_POST : UNCHECKED_PAGE);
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
    keep(notes.join(' '));
    return next;
  };
}

/**
 * The path of the entry open in the editor, from the editor's address, given the path it saves to:
 * the two differ once the writer changes the slug. Without an open entry, the same path.
 */
export function openedPath(path: string, hash: string): string {
  const open = /^#\/collections\/[^/]+\/entries\/([^?]+)/.exec(hash)?.[1];
  if (open === undefined) return path;
  let slug: string;
  try {
    slug = decodeURIComponent(open).replace(/\/index$/, '');
  } catch {
    return path;
  }
  return path.replace(/[^/]+(\/index\.md|\.md)$/, (_, end: string) => `${slug}${end}`);
}

/** Puts a note about the save on the line for a while. */
function keep(text: string): void {
  kept = { text, tone: 'warn' };
  keptUntil = now() + KEPT_MS;
}

/** How long a save waits for GitHub to answer with the file. */
export const READ_TIMEOUT_MS = 10_000;

/** A file's text on the branch, with the writer's token, or null when it can't be read. */
async function readFile(path: string, branch: string): Promise<string | null> {
  const token = githubToken();
  if (siteRepo === null || token === null) return null;
  try {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    const response = await githubFetch(
      `https://api.github.com/repos/${siteRepo}/contents/${encoded}?ref=${encodeURIComponent(branch)}`,
      {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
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

/** The starter site's address, until the writer gives the site its own (template/src/settings/site.json). */
const PLACEHOLDER = 'https://example.com';

/**
 * Site settings → Site: an Address still at the starter's placeholder becomes the address the editor is
 * open at, so a writer doesn't have to copy it. A local editor has no address worth keeping.
 */
export function fillAddress(origin: string = location.origin) {
  return ({ entry }: { entry: ImmutableLike }): ImmutableMap | undefined => {
    const path = entry.get('path');
    const data = entry.get('data') as ImmutableMap | undefined;
    if (typeof path !== 'string' || !path.endsWith('src/settings/site.json') || !data) return;
    const url = data.get('url');
    if (typeof url !== 'string' || url.replace(/\/$/, '') !== PLACEHOLDER) return;
    return origin.startsWith('https://') ? data.set('url', origin) : undefined;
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
