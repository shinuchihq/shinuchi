// Get started at /admin/setup/ (CP-0004; Writer and CMS tab, Get started). Sveltia opens it in a
// same-origin frame through registerCustomPage. It lists what setup has done and what it still
// needs, from GET /api/admin/setup, and connects an email provider through POST /api/admin/provider.
// Requests use the shell_admin cookie, falling back once to the writer's GitHub token, as the
// subscriber tools do. Plain DOM, one script, no framework.

import { LIVE, publishLive } from './publish.js';
import { githubFetch, githubToken, liveToken } from './token.js';

export interface Facts {
  github: {
    connected: boolean;
    via: 'secrets' | 'app' | null;
    app: string | null;
    appUrl: string | null;
    tokens: 'expiring' | 'lasting' | null;
  };
  site: {
    url: string;
    customDomain: boolean;
    urlSet: boolean;
    titleSet: boolean;
    contactEmail: boolean;
    postalAddress: boolean;
  };
  newsletter: {
    enabled: boolean;
    provider: 'resend' | 'kit';
    fromEmail: boolean;
    testTo: boolean;
    /** A Kit test tag ID is set; older Workers leave it out (CP-0018 A5). */
    testTagId?: boolean;
    startedAt: boolean;
  };
  provider: {
    id: 'resend' | 'kit';
    /** `oauth`: Connect Resend's grant (CP-0018 A3). */
    key: 'secret' | 'stored' | 'oauth' | null;
    /** Resend ended Connect Resend's grant; older Workers leave it out (CP-0018 A3). */
    oauthEnded?: boolean;
    /** The other provider has a key; older Workers leave it out (CP-0018 A11). */
    otherKey?: boolean;
    segment: 'settings' | 'created' | null;
    webhook: 'secret' | 'created' | 'unavailable' | null;
    formId: boolean;
    domain: {
      name: string;
      status: string;
      records: { type: string; name: string; value: string; status: string; priority?: number }[];
      /** Domain Connect's link; older Workers leave it out (CP-0018 A3). */
      connect?: { url: string; dnsProvider: string } | null;
    } | null;
    error: string | null;
  };
  scheduling: 'deploy_hook' | 'github_app' | null;
  dmarc: string | null;
  problems?: string[];
}

export type Step = {
  id: string;
  state: 'done' | 'todo' | 'warn';
  title: string;
  text: string;
  link?: { href: string; text: string };
  /** A button the page wires up by its id, with a status line beside it. */
  button?: { id: string; text: string };
};

const GUIDE = 'https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/setup.md';
const NAMES = { resend: 'Resend', kit: 'Kit' } as const;
const EDITOR = (path: string) => ({ href: `/admin/#/collections/settings/entries/${path}` });

/**
 * Publish from the live branch (CP-0020): `live` when the live site was built from live, `other` when
 * a site that can publish from live was built from another branch, null when neither applies or is known.
 */
export type Publishing = 'live' | 'other' | null;

/** The checklist, in the order a writer works through it. */
export function steps(
  f: Facts,
  placeholderAuthors: readonly string[] = [],
  publishing: Publishing = null,
  live = LIVE,
  waits = publishing === 'live',
): Step[] {
  const out: Step[] = [];
  const name = NAMES[f.provider.id];
  out.push(
    f.github.connected
      ? {
          id: 'github',
          state: 'done',
          title: 'Connected to GitHub',
          text:
            f.github.via === 'app' && f.github.app !== null
              ? `Your editor saves through your site's GitHub App, ${f.github.app}.`
              : 'Your editor saves through the GitHub App in your Cloudflare secrets.',
        }
      : {
          id: 'github',
          state: 'todo',
          title: 'Connect GitHub',
          text: 'Open the editor at /admin and press Connect GitHub.',
        },
  );
  if (publishing !== null) out.push(publishingStep(publishing, live, waits));
  const missing = [
    ...(f.site.titleSet ? [] : ['the title']),
    ...(f.site.urlSet ? [] : ['the address']),
    ...(f.site.contactEmail ? [] : ['a contact email']),
    // Only email needs one (§12.1), so a site without a newsletter isn't asked for it.
    ...(f.site.postalAddress || !f.newsletter.enabled ? [] : ['a postal address']),
  ];
  out.push(
    missing.length === 0
      ? {
          id: 'site',
          state: 'done',
          title: 'Your settings',
          text: 'Site settings → Site is filled in.',
        }
      : {
          id: 'site',
          state: 'todo',
          title: 'Your settings',
          text: `Site settings → Site still needs ${list(missing)}.`,
          link: { ...EDITOR('site'), text: 'Open Site settings → Site' },
        },
  );
  // The template's author signs posts and emails "Your name" until the writer renames it (CP-0018 C3).
  for (const key of placeholderAuthors) {
    out.push({
      id: `author-${key}`,
      state: 'todo',
      title: 'Your name',
      text: 'Your posts and emails are signed “Your name”. Put your own name in Authors.',
      link: {
        href: `/admin/#/collections/authors/entries/${encodeURIComponent(key)}`,
        text: 'Open the author',
      },
    });
  }
  out.push(
    f.site.customDomain
      ? {
          id: 'domain',
          state: 'done',
          title: 'Your domain',
          text: `Your site lives at ${f.site.url}.`,
        }
      : {
          id: 'domain',
          state: 'todo',
          title: 'Your domain',
          text: 'Your site still uses its first address. Email needs a domain of your own: add it to Cloudflare and your Worker, add its sign-in address to your GitHub App, then put it in Site settings → Site.',
          link: { href: `${GUIDE}#step-5-your-domain`, text: 'How to add your domain' },
        },
  );
  // Until a key is connected, the default provider in Site settings isn't a choice the writer made,
  // so the wording names neither (CP-0018 A11).
  const other = f.provider.id === 'resend' ? NAMES.kit : NAMES.resend;
  const connected =
    f.provider.key !== null &&
    (f.provider.id === 'kit'
      ? f.provider.formId
      : f.provider.segment !== null && f.provider.webhook !== null);
  out.push(
    connected
      ? { id: 'provider', state: 'done', title: 'Email provider', text: `${name} is connected.` }
      : {
          id: 'provider',
          state: 'todo',
          title: 'Email provider',
          text:
            f.provider.key === null
              ? f.provider.otherKey === true
                ? `${other} is connected, but Site settings → Newsletter still names ${name}. Choose ${other} there as the email provider.`
                : f.provider.oauthEnded === true
                  ? 'Resend ended your site’s connection. Press Connect Resend below to connect again.'
                  : 'Connect your email provider below: press Connect Resend, or paste a Kit API key.'
              : f.provider.id === 'kit'
                ? 'Kit is connected. Put your form ID in Site settings → Newsletter.'
                : 'Press Set up Resend again below to finish.',
          ...(f.provider.key === null && f.provider.otherKey === true
            ? { link: { ...EDITOR('newsletter'), text: 'Open Site settings → Newsletter' } }
            : {}),
        },
  );
  if (f.provider.id === 'resend' && f.provider.domain !== null) {
    const verified = f.provider.domain.status === 'verified';
    out.push({
      id: 'dns',
      state: verified ? 'done' : 'todo',
      title: 'Your sending domain',
      text: verified
        ? `Resend has checked ${f.provider.domain.name}.`
        : `Add the DNS records below for ${f.provider.domain.name}, then wait for Resend to check them.`,
    });
  }
  // Kit sends tests to its test tag, Resend to the Test address (CP-0018 A5).
  const kit = f.newsletter.provider === 'kit';
  const testsReady = kit ? f.newsletter.testTagId === true : f.newsletter.testTo;
  const newsletter = f.newsletter.enabled && f.newsletter.fromEmail && testsReady;
  out.push(
    newsletter
      ? { id: 'newsletter', state: 'done', title: 'Your newsletter', text: 'The newsletter is on.' }
      : {
          id: 'newsletter',
          state: 'todo',
          title: 'Your newsletter',
          text: kit
            ? 'In Site settings → Newsletter, fill in the From address and, under Kit, the Test tag ID, set Started at to now, and turn the newsletter on.'
            : 'In Site settings → Newsletter, fill in the From address and the test address, set Started at to now, and turn the newsletter on.',
          link: { ...EDITOR('newsletter'), text: 'Open Site settings → Newsletter' },
        },
  );
  out.push(
    f.scheduling === null
      ? {
          id: 'scheduling',
          state: 'todo',
          title: 'Scheduled posts',
          text: "A scheduled post goes live when the site rebuilds itself, which needs the site's GitHub App or a deploy hook.",
          link: { href: `${GUIDE}#scheduled-posts`, text: 'How scheduling works' },
        }
      : {
          id: 'scheduling',
          state: 'done',
          title: 'Scheduled posts',
          text:
            f.scheduling === 'github_app'
              ? 'Your site rebuilds itself through its GitHub App when a scheduled post is due.'
              : 'Your site rebuilds itself through its deploy hook when a scheduled post is due.',
        },
  );
  return out;
}

/**
 * The one setting Deploy to Cloudflare can't make (CP-0020): Cloudflare builds the repository's
 * default branch. Publish Changes works either way (finish.ts, publishMode), but anything else that
 * builds main takes the waiting saves with it, which building from live prevents. In a folder of a
 * larger repository each save builds by itself until then.
 */
function publishingStep(publishing: 'live' | 'other', live: string, waits: boolean): Step {
  return publishing === 'live'
    ? {
        id: 'publishing',
        state: 'done',
        title: 'Publish Changes',
        text: `Your site is built from the branch ${live}: what you save goes live when you press Publish Changes.`,
      }
    : {
        id: 'publishing',
        state: 'todo',
        title: waits ? 'Keep unpublished changes private' : 'Publish from the live branch',
        text: `${
          waits
            ? 'Your saves wait until you press Publish Changes. One more setting makes sure nothing else puts them live: for now, a scheduled post or an update to your site does.'
            : 'Your saves go live as you make them. To check them over and put them live together with Publish Changes,'
        } ${waits ? 'Build' : 'build'} your site from the branch ${live}. In Cloudflare, open Workers & Pages, choose your Worker, then Settings → Builds. Set Production branch to ${live} and press Save. If ${live} isn't in the list, press Check publishing below, wait a minute and reload the Cloudflare page. Then select Previews Base beside Builds and turn off Builds for Preview branches. Last, press Check publishing: your site rebuilds from ${live}, with anything you've saved, in about 2 minutes, and this step is ticked.`,
        button: { id: 'check-publishing', text: 'Check publishing' },
      };
}

/** What Turn on the newsletter writes: blanks filled from Site settings, nothing overwritten. */
export interface NewsletterPlan {
  next: Record<string, unknown>;
  fromEmail: string;
  fromName: string;
  testTo: string;
  startedAt: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * Turn on the newsletter (CP-0018 A3): `enabled` on, and only the empty fields filled. The From
 * address is newsletter@ the site's domain, which the build requires; Resend's tests go to the
 * contact address; Started at is now, unless the writer set a later one, so only posts published
 * from now on are emailed.
 */
export function newsletterPlan(
  current: Record<string, unknown>,
  site: Record<string, unknown>,
  siteUrl: string,
  now: Date,
): NewsletterPlan {
  const host = new URL(text(site.url) || siteUrl).hostname.toLowerCase().replace(/^www\./, '');
  const fromEmail = text(current.fromEmail) || `newsletter@${host}`;
  const kit = current.provider === 'kit';
  const testTo = kit ? text(current.testTo) : text(current.testTo) || text(site.contactEmail);
  // Started at stays only when the writer set it ahead: an earlier one, as after turning the
  // newsletter off and on again, would email posts published meanwhile, which the plan says it won't.
  const chosen = text(current.startedAt);
  const ahead = chosen !== '' && Date.parse(chosen) > now.getTime();
  const startedAt = ahead ? chosen : `${now.toISOString().slice(0, 19)}Z`;
  return {
    next: {
      ...current,
      enabled: true,
      fromEmail,
      startedAt,
      ...(testTo === '' ? {} : { testTo }),
    },
    fromEmail,
    fromName: text(current.fromName) || text(site.title),
    testTo,
    startedAt,
  };
}

/** The sentence Get started shows before the writer turns the newsletter on. */
export function planText(plan: NewsletterPlan): string {
  const from = plan.fromName === '' ? plan.fromEmail : `${plan.fromName} <${plan.fromEmail}>`;
  const tests = plan.testTo === '' ? '' : ` Test emails go to ${plan.testTo}.`;
  return `Emails will come from ${from}.${tests} Posts you publish from now on are emailed to your subscribers; earlier posts never are. You can change any of this in Site settings → Newsletter.`;
}

const list = (items: string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`;

/** The cookie first, then the writer's GitHub token once, as the subscriber tools ask. */
async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if ((init.method ?? 'GET') === 'POST') {
    headers.set('X-Shell-Admin', '1');
    headers.set('Content-Type', 'application/json');
  }
  const send = () =>
    fetch(path, { ...init, headers, credentials: 'same-origin', cache: 'no-store' });
  let response = await send();
  const bearer = response.status === 403 ? await liveToken() : null;
  if (bearer !== null) {
    headers.set('Authorization', `Bearer ${bearer}`);
    response = await send();
  }
  return response;
}

async function errorText(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return body?.error?.message ?? `The site answered ${String(response.status)}. Try again.`;
}

const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

function el(tag: string, text?: string, attrs: Record<string, string> = {}): HTMLElement {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

const MARKS = { done: 'Done', todo: 'To do', warn: 'Worth doing' } as const;

function render(f: Facts): void {
  const listEl = $('checklist');
  listEl.replaceChildren();
  const placeholders = ($('setup').dataset.placeholderAuthors ?? '').split(' ').filter(Boolean);
  for (const step of steps(f, placeholders, publishing(), liveName())) {
    const item = el('li', undefined, { 'data-state': step.state, 'data-step': step.id });
    const head = el('p', undefined, { class: 'step-title' });
    head.append(
      el('span', MARKS[step.state], { class: 'step-mark' }),
      ' ',
      el('strong', step.title),
    );
    item.append(head, el('p', step.text));
    if (step.link !== undefined) {
      // Links into the editor leave the frame; links to GitHub open beside it.
      const inEditor = step.link.href.startsWith('/admin/');
      item.append(
        el('a', step.link.text, {
          href: step.link.href,
          target: inEditor ? '_top' : '_blank',
          ...(inEditor ? {} : { rel: 'noopener' }),
        }),
      );
    }
    if (step.button !== undefined) {
      item.append(
        el('button', step.button.text, { type: 'button', id: step.button.id }),
        el('p', notes[step.button.id] ?? '', { id: `${step.button.id}-result`, role: 'status' }),
      );
    }
    listEl.append(item);
  }

  const name = NAMES[f.provider.id];
  const choice = $('provider-choice') as HTMLSelectElement;
  const otherId = f.provider.id === 'resend' ? 'kit' : 'resend';
  choice.value = f.provider.key === null && f.provider.otherKey === true ? otherId : f.provider.id;
  $('provider-text').textContent =
    f.provider.key === 'secret'
      ? `Your ${name} API key is in your Cloudflare secrets.`
      : f.provider.key === 'oauth'
        ? 'Your site is connected to your Resend account. To use another account, connect again.'
        : f.provider.key === 'stored'
          ? `Your site keeps your ${name} API key. Paste a new one to replace it.`
          : f.provider.otherKey === true
            ? `${NAMES[otherId]} is connected. To send with it, choose ${NAMES[otherId]} in Site settings → Newsletter → Email provider.`
            : f.provider.oauthEnded === true
              ? 'Resend ended your site’s connection, so nothing is sent. Press Connect Resend to connect again.'
              : 'Choose your email provider, Resend or Kit. Press Connect Resend, or paste an API key (Resend’s needs full access). Your site sets up the rest.';
  showChoice();
  ($('provider-again') as HTMLButtonElement).hidden = !(
    f.provider.id === 'resend' && f.provider.key !== null
  );
  const problems = [
    ...(f.problems ?? []),
    ...(f.provider.error === null ? [] : [f.provider.error]),
  ];
  $('provider-problems').textContent = problems.join(' ');

  const domain = f.provider.domain;
  $('dns').hidden = !(f.provider.id === 'resend' && domain !== null);
  if (domain !== null) {
    const byButton =
      (domain.connect ?? null) === null
        ? ''
        : ` The button below adds the records at ${providerName(domain.connect?.dnsProvider ?? '')} for you. To add them by hand instead:`;
    $('dns-text').textContent =
      domain.status === 'missing'
        ? `${domain.name} isn't at Resend yet. Press Set up Resend again to add it.`
        : domain.status === 'verified'
          ? `Resend says ${domain.name} is verified, so your site can send email from it. The records are below for reference.`
          : `Resend says ${domain.name} is ${domain.status.replace(/_/g, ' ')}.${byButton} In Cloudflare, open your domain, then DNS → Records, and add each record below with Add record: copy its Type, Name and Value as shown, and for an MX record put the priority in its own box. Set Proxy status to DNS only, and leave TTL on Auto. Resend's Domains page may also offer Sign in to Cloudflare, which adds them for you.`;
    // Domain Connect: one approval at the DNS provider adds the records (CP-0018 A3).
    const connect = domain.connect ?? null;
    $('dns-connect').hidden = connect === null;
    if (connect !== null) {
      const where = providerName(connect.dnsProvider);
      const link = $('dns-connect-link') as HTMLAnchorElement;
      link.href = connect.url;
      link.textContent = `Add the records at ${where}`;
    }
    const row = (cells: string[]): HTMLElement => {
      const tr = el('tr');
      tr.append(...cells.map((text) => el('td', text)));
      return tr;
    };
    const body = $('dns-records').querySelector('tbody') as HTMLElement;
    body.replaceChildren(
      ...domain.records.map((r) =>
        row([
          r.type,
          r.name,
          r.priority === undefined ? r.value : `${r.value} (priority ${String(r.priority)})`,
          r.status.replace(/_/g, ' '),
        ]),
      ),
      ...(f.dmarc === null ? [] : [row(['TXT', '_dmarc', f.dmarc, 'Resend doesn’t check this'])]),
    );
    $('dmarc').textContent =
      f.dmarc === null
        ? ''
        : 'The _dmarc record tells mail services that email from your domain is really yours. Resend doesn’t check it. If your domain already has a _dmarc record, keep that one and skip this.';
  }
}

/** A DNS provider's name as Resend gives it, such as cloudflare, made readable. */
export function providerName(id: string): string {
  const known: Record<string, string> = {
    cloudflare: 'Cloudflare',
    godaddy: 'GoDaddy',
    ionos: 'IONOS',
  };
  const key = id.trim().toLowerCase();
  if (key === '') return 'your DNS provider';
  return known[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/** A settings file on GitHub, read with the writer's token: its JSON and its blob sha. */
async function readSettings(
  name: string,
): Promise<{ json: Record<string, unknown>; sha: string | null } | null> {
  const main = $('setup');
  const { repo, branch, settings } = main.dataset;
  const bearer = githubToken();
  if (repo === undefined || branch === undefined || settings === undefined || bearer === null)
    return null;
  const response = await githubFetch(
    `https://api.github.com/repos/${repo}/contents/${settings}/${name}?ref=${encodeURIComponent(branch)}`,
    {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${bearer}` },
    },
  );
  if (response.status === 404) return { json: {}, sha: null };
  if (!response.ok) return null;
  const file = (await response.json()) as { content?: unknown; sha?: unknown };
  const bytes = Uint8Array.from(
    atob((typeof file.content === 'string' ? file.content : '').replace(/\s/g, '')),
    (c) => c.charCodeAt(0),
  );
  const json = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  return {
    json: json !== null && typeof json === 'object' ? (json as Record<string, unknown>) : {},
    sha: typeof file.sha === 'string' ? file.sha : null,
  };
}

async function writeSettings(
  name: string,
  json: Record<string, unknown>,
  sha: string | null,
  message: string,
): Promise<Response> {
  const { repo, branch, settings } = $('setup').dataset;
  const bytes = new TextEncoder().encode(`${JSON.stringify(json, null, 2)}\n`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return githubFetch(
    `https://api.github.com/repos/${repo ?? ''}/contents/${settings ?? ''}/${name}`,
    {
      method: 'PUT',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${githubToken() ?? ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message,
        content: btoa(binary),
        branch,
        ...(sha === null ? {} : { sha }),
      }),
    },
  );
}

let siteUrl = '';
let planned = false;

/** Shows Turn on the newsletter once the provider is connected and the newsletter is still off. */
async function offerNewsletter(f: Facts): Promise<void> {
  const section = $('newsletter-on');
  const connected = steps(f).find((s) => s.id === 'provider')?.state === 'done';
  section.hidden = !(
    connected &&
    !f.newsletter.enabled &&
    githubToken() !== null &&
    $('setup').dataset.repo !== undefined
  );
  if (section.hidden || planned) return;
  planned = true;
  siteUrl = f.site.url;
  $('newsletter-on-text').textContent = 'Reading your settings…';
  try {
    const [newsletter, site] = await Promise.all([
      readSettings('newsletter.json'),
      readSettings('site.json'),
    ]);
    if (newsletter === null || site === null) throw new Error('unreadable');
    $('newsletter-on-text').textContent = planText(
      newsletterPlan(newsletter.json, site.json, siteUrl, new Date()),
    );
  } catch {
    section.hidden = true;
  }
}

/**
 * What Turn on the newsletter commits and then says. Where saves wait, this one waits for
 * Publish Changes like any other, marked as the editor marks its saves, and nothing is dispatched:
 * that would also put live every save the writer hasn't published yet (CP-0020, §9.4).
 */
export function turnedOn(waits: boolean): { commit: string; result: string } {
  return waits
    ? {
        commit: '[skip ci] Turn on the newsletter',
        result:
          'Saved. Your newsletter starts when you press Publish Changes at the top of the editor: your site puts it live about 2 minutes later, and then Get started shows it as done.',
      }
    : {
        commit: 'Turn on the newsletter',
        result:
          'The newsletter is on. Your site publishes the change in about 2 minutes; then Get started shows it as done.',
      };
}

/** Turn on the newsletter: one commit to newsletter.json, which publishes with the next build. */
async function turnOn(): Promise<void> {
  const button = $('newsletter-on-button') as HTMLButtonElement;
  const out = $('newsletter-on-result');
  button.disabled = true;
  out.textContent = 'Turning it on…';
  try {
    const [newsletter, site] = await Promise.all([
      readSettings('newsletter.json'),
      readSettings('site.json'),
    ]);
    if (newsletter === null || site === null) {
      out.textContent =
        "Your settings couldn't be read from GitHub. Sign in to the editor again, then retry.";
      return;
    }
    const plan = newsletterPlan(newsletter.json, site.json, siteUrl, new Date());
    const said = turnedOn(savesWait());
    const response = await writeSettings('newsletter.json', plan.next, newsletter.sha, said.commit);
    if (!response.ok) {
      out.textContent =
        response.status === 409
          ? 'Your newsletter settings changed meanwhile. Press the button again.'
          : `GitHub didn't save it (${String(response.status)}). Try again, or turn it on in Site settings → Newsletter.`;
      return;
    }
    out.textContent = said.result;
    button.hidden = true;
  } catch (error) {
    out.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    button.disabled = false;
  }
}

/** Send me a test shows once Resend is connected and the newsletter is on (CP-0018 A3). */
function offerTest(f: Facts): void {
  const connected = steps(f).find((s) => s.id === 'provider')?.state === 'done';
  $('send-test').hidden = !(
    connected &&
    f.provider.id === 'resend' &&
    f.newsletter.enabled &&
    f.newsletter.fromEmail
  );
}

/** Asks the Worker to send one test email through Resend, and says where it went. */
async function sendTest(): Promise<void> {
  const button = $('send-test-button') as HTMLButtonElement;
  const out = $('send-test-result');
  button.disabled = true;
  out.textContent = 'Sending…';
  try {
    const response = await api('/api/admin/test', { method: 'POST', body: '{}' });
    if (!response.ok) {
      out.textContent = await errorText(response);
      return;
    }
    const { to } = (await response.json()) as { to: string };
    out.textContent = `Sent to ${to}. It should arrive within a minute; look in spam too.`;
  } catch (error) {
    out.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    button.disabled = false;
  }
}

let extrasRead = false;

/** Says which of the optional workflows the repository already has, and hides their links. */
async function markExtras(): Promise<void> {
  const { repo, branch } = $('setup').dataset;
  const bearer = githubToken();
  if (extrasRead || document.getElementById('extras') === null) return;
  if (repo === undefined || branch === undefined || bearer === null) return;
  extrasRead = true;
  try {
    const response = await githubFetch(
      `https://api.github.com/repos/${repo}/contents/.github/workflows?ref=${encodeURIComponent(branch)}`,
      {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${bearer}` },
      },
    );
    if (!response.ok) return; // 404: the repository has none
    const names = new Set(((await response.json()) as { name?: string }[]).map((f) => f.name));
    for (const item of document.querySelectorAll<HTMLElement>('#extras [data-workflow]')) {
      const has = names.has(item.dataset.workflow);
      (item.querySelector('.add') as HTMLElement).hidden = has;
      (item.querySelector('.added') as HTMLElement).hidden = !has;
    }
  } catch {
    // Unknown: the links stay, and GitHub says so if the file is already there.
  }
}

function showSetup(facts: Facts): void {
  render(facts);
  void markExtras();
  $('steps').hidden = false;
  void offerNewsletter(facts);
  offerTest(facts);
}

/** The branch the live site was built from, from its build.json, or null when unknown. */
async function readBuiltBranch(): Promise<string | null> {
  try {
    const response = await fetch('/_shell/build.json', { cache: 'no-store' });
    const { branch } = response.ok ? ((await response.json()) as { branch?: unknown }) : {};
    return typeof branch === 'string' ? branch : null;
  } catch {
    return null;
  }
}

let builtBranch: string | null = null;
/** Status lines beside the checklist's buttons, by button id, kept across a re-render. */
const notes: Record<string, string> = {};

/** The branch this site publishes from: live, or its own in a folder of a larger repository. */
const liveName = (): string => $('setup').dataset.publish ?? LIVE;

/** Saves wait for Publish Changes, whichever branch the site is built from (finish.ts). */
const savesWait = (): boolean => $('setup').dataset.waits === 'true' || publishing() === 'live';

function publishing(): Publishing {
  if ($('setup').dataset.publish === undefined || builtBranch === null) return null;
  return builtBranch === liveName() ? 'live' : 'other';
}

function note(id: string, text: string): void {
  notes[id] = text;
  const out = document.getElementById(`${id}-result`);
  if (out !== null) out.textContent = text;
}

const CHECK_EVERY_MS = 20_000;
const CHECK_FOR_MS = 10 * 60_000;

/**
 * Check publishing (CP-0020): publishes as Publish Changes does, with the writer's GitHub token,
 * then watches build.json until the site reports the branch live.
 */
async function checkPublishing(): Promise<void> {
  const id = 'check-publishing';
  const { repo, branch = 'main' } = $('setup').dataset;
  const live = liveName();
  const signIn = githubToken();
  if (repo === undefined || signIn === null) {
    note(id, 'Sign in to the editor first, then press Check publishing again.');
    return;
  }
  const button = document.getElementById(id) as HTMLButtonElement | null;
  if (button !== null) button.disabled = true;
  note(id, `Asking your site to rebuild from ${live}…`);
  try {
    await publishLive(
      repo,
      { branch, live, both: savesWait() && builtBranch !== live },
      signIn,
      githubFetch,
    );
  } catch (error) {
    note(
      id,
      (error instanceof Error ? error.message : String(error)).replaceAll(
        'Publish Changes',
        'Check publishing',
      ),
    );
    return;
  } finally {
    if (button !== null) button.disabled = false;
  }
  note(
    id,
    `Rebuilding from ${live}. It takes about 2 minutes, and this step is ticked when it’s done.`,
  );
  const until = Date.now() + CHECK_FOR_MS;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
    builtBranch = await readBuiltBranch();
    if (builtBranch === live) {
      note(id, '');
      // The editor's line, above this frame, still says what it knew before (status.ts).
      if (window.parent !== window) window.parent.postMessage('shell-published', location.origin);
      await load();
      return;
    }
  }
  note(
    id,
    `Your site hasn't rebuilt from ${live} yet. In Cloudflare, check that Production branch is ${live} and that the latest build finished, then press Check publishing again.`,
  );
}

async function load(): Promise<void> {
  builtBranch = await readBuiltBranch();
  const response = await api('/api/admin/setup');
  if (!response.ok) throw new Error(await errorText(response));
  showSetup((await response.json()) as Facts);
}

/** Check again: asks Resend afresh, and says when it is checking and when it last checked. */
async function recheck(): Promise<void> {
  const button = $('dns-recheck') as HTMLButtonElement;
  const out = $('dns-checked');
  button.disabled = true;
  out.textContent = 'Checking with Resend…';
  try {
    await load();
    const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    out.textContent = `Checked at ${time}. Resend can take a few minutes to see new records.`;
  } catch (error) {
    out.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    button.disabled = false;
  }
}

/** Connect Resend shows for Resend; the key field is then the second way. */
function showChoice(): void {
  const resend = ($('provider-choice') as HTMLSelectElement).value === 'resend';
  $('resend-connect-box').hidden = !resend;
  $('provider-key-label').textContent = resend ? 'Or paste an API key' : 'API key';
}

/**
 * Connect Resend (CP-0018 A3): the Worker starts the sign-in and answers with Resend's address. The
 * whole editor goes there, since Resend's page can't open inside this frame, and Resend sends the
 * writer back to the site's callback, which links back here.
 */
async function connectResend(): Promise<void> {
  const out = $('provider-result');
  const button = $('resend-connect') as HTMLButtonElement;
  button.disabled = true;
  out.textContent = 'Opening Resend…';
  try {
    const response = await api('/api/admin/provider', {
      method: 'POST',
      body: JSON.stringify({ provider: 'resend', oauth: true }),
    });
    if (!response.ok) {
      out.textContent = await errorText(response);
      return;
    }
    const { authorize } = (await response.json()) as { authorize?: unknown };
    if (typeof authorize !== 'string' || !authorize.startsWith('https://api.resend.com/')) {
      out.textContent = 'Your site’s Worker is older than this editor. Paste an API key instead.';
      return;
    }
    (window.top ?? window).location.assign(authorize);
  } finally {
    button.disabled = false;
  }
}

async function connect(apiKey: string | null): Promise<void> {
  const out = $('provider-result');
  const button = $('provider-form').querySelector('button[type=submit]') as HTMLButtonElement;
  const provider = ($('provider-choice') as HTMLSelectElement).value;
  out.textContent = provider === 'resend' ? 'Setting up Resend…' : 'Checking the key…';
  button.disabled = true;
  try {
    const response = await api('/api/admin/provider', {
      method: 'POST',
      body: JSON.stringify({ provider, ...(apiKey === null ? {} : { apiKey }) }),
    });
    if (!response.ok) {
      out.textContent = await errorText(response);
      return;
    }
    const facts = (await response.json()) as Facts;
    const chosen = NAMES[provider === 'kit' ? 'kit' : 'resend'];
    out.textContent =
      (facts.problems ?? []).length > 0
        ? 'Some steps need another try; see below.'
        : provider !== facts.newsletter.provider
          ? `${chosen} is connected. Now choose ${chosen} in Site settings → Newsletter → Email provider, and save.`
          : `${chosen} is connected.`;
    ($('provider-key') as HTMLInputElement).value = '';
    showSetup(facts);
  } finally {
    button.disabled = false;
  }
}

export async function init(): Promise<void> {
  try {
    await load();
  } catch (error) {
    $('message').textContent = error instanceof Error ? error.message : String(error);
    $('message').hidden = false;
    return;
  }
  $('provider-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const key = ($('provider-key') as HTMLInputElement).value.trim();
    if (key === '') {
      $('provider-result').textContent = 'Paste the API key first.';
      return;
    }
    void connect(key);
  });
  // Back from GitHub's page in another tab, the file may be there now.
  window.addEventListener('focus', () => {
    extrasRead = false;
    void markExtras();
  });
  $('provider-again').addEventListener('click', () => void connect(null));
  $('resend-connect').addEventListener('click', () => void connectResend());
  $('newsletter-on-button').addEventListener('click', () => void turnOn());
  $('send-test-button').addEventListener('click', () => void sendTest());
  $('provider-choice').addEventListener('change', showChoice);
  $('dns-recheck').addEventListener('click', () => void recheck());
  $('checklist').addEventListener('click', (event) => {
    if (event.target instanceof HTMLElement && event.target.id === 'check-publishing') {
      void checkPublishing();
    }
  });
}

if (typeof document !== 'undefined' && document.getElementById('setup') !== null) void init();
