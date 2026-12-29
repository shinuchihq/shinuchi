// Get started's checklist and the admin page's Connect GitHub state (CP-0004; Writer and CMS tab).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { adminScript, setupPage, workflowLink } from '../src/cms/admin.js';
import {
  newsletterPlan,
  planText,
  providerName,
  steps,
  turnedOn,
  type Facts,
} from '../src/cms/browser/setup.js';

const FRESH: Facts = {
  github: {
    connected: true,
    via: 'app',
    app: 'my-site-cms',
    appUrl: 'https://github.com/settings/apps/my-site-cms',
    tokens: 'expiring',
  },
  site: {
    url: 'https://my-site.ana.workers.dev',
    customDomain: false,
    urlSet: true,
    titleSet: false,
    contactEmail: false,
    postalAddress: true,
  },
  newsletter: {
    enabled: false,
    provider: 'resend',
    fromEmail: false,
    testTo: false,
    startedAt: false,
  },
  provider: {
    id: 'resend',
    key: null,
    segment: null,
    webhook: null,
    formId: false,
    domain: null,
    error: null,
  },
  scheduling: 'github_app',
  dmarc: null,
};

const DONE: Facts = {
  github: { ...FRESH.github, tokens: 'lasting' },
  site: {
    url: 'https://fieldnotes.example.com',
    customDomain: true,
    urlSet: true,
    titleSet: true,
    contactEmail: true,
    postalAddress: true,
  },
  newsletter: { enabled: true, provider: 'resend', fromEmail: true, testTo: true, startedAt: true },
  provider: {
    id: 'resend',
    key: 'stored',
    segment: 'created',
    webhook: 'created',
    formId: false,
    domain: { name: 'fieldnotes.example.com', status: 'verified', records: [] },
    error: null,
  },
  scheduling: 'github_app',
  dmarc: 'v=DMARC1; p=none',
};

describe('the setup checklist', () => {
  it('lists what a fresh site still needs, in order', () => {
    const list = steps(FRESH);
    expect(list.map((s) => [s.id, s.state])).toEqual([
      ['github', 'done'],
      ['site', 'todo'],
      ['domain', 'todo'],
      ['provider', 'todo'],
      ['newsletter', 'todo'],
      ['scheduling', 'done'],
    ]);
    expect(list.find((s) => s.id === 'site')?.text).toBe(
      'Site settings → Site still needs the title and a contact email.',
    );
    expect(list.find((s) => s.id === 'site')?.link?.href).toBe(
      '/admin/#/collections/settings/entries/site',
    );
  });

  it('shows every step done on a finished site, with the sending domain checked', () => {
    const list = steps(DONE);
    expect(list.every((s) => s.state === 'done')).toBe(true);
    expect(list.map((s) => s.id)).toContain('dns');
  });

  it('asks for a Kit form ID once Kit is connected', () => {
    const kit = steps({
      ...DONE,
      newsletter: { ...DONE.newsletter, provider: 'kit' },
      provider: { ...DONE.provider, id: 'kit', domain: null, formId: false },
    });
    expect(kit.find((s) => s.id === 'provider')).toMatchObject({
      state: 'todo',
      text: 'Kit is connected. Put your form ID in Site settings → Newsletter.',
    });
  });

  it('names no provider until one is connected, and says when the other one is (CP-0018 A11)', () => {
    const fresh = steps({ ...DONE, provider: { ...DONE.provider, key: null } });
    expect(fresh.find((s) => s.id === 'provider')?.text).toBe(
      'Connect your email provider below: press Connect Resend, or paste a Kit API key.',
    );
    const kitOnly = steps({ ...DONE, provider: { ...DONE.provider, key: null, otherKey: true } });
    expect(kitOnly.find((s) => s.id === 'provider')).toMatchObject({
      text: 'Kit is connected, but Site settings → Newsletter still names Resend. Choose Kit there as the email provider.',
      link: { href: '/admin/#/collections/settings/entries/newsletter' },
    });
  });

  it('counts Connect Resend as connected, and asks again when Resend ended it (CP-0018 A3)', () => {
    expect(
      steps({ ...DONE, provider: { ...DONE.provider, key: 'oauth' } }).find(
        (s) => s.id === 'provider',
      ),
    ).toMatchObject({ state: 'done' });
    expect(
      steps({ ...DONE, provider: { ...DONE.provider, key: null, oauthEnded: true } }).find(
        (s) => s.id === 'provider',
      )?.text,
    ).toBe('Resend ended your site’s connection. Press Connect Resend below to connect again.');
  });

  it("asks for the writer's own name while an author is still “Your name” (CP-0018 C3)", () => {
    expect(steps(DONE).some((s) => s.id.startsWith('author-'))).toBe(false);
    expect(steps(DONE, ['me']).find((s) => s.id === 'author-me')).toMatchObject({
      state: 'todo',
      link: { href: '/admin/#/collections/authors/entries/me' },
    });
  });

  it('asks Kit for the test tag, not the Test address (CP-0018 A5)', () => {
    const kit = (testTo: boolean, testTagId: boolean) =>
      steps({
        ...DONE,
        newsletter: { ...DONE.newsletter, provider: 'kit', testTo, testTagId },
        provider: { ...DONE.provider, id: 'kit', domain: null, formId: true },
      }).find((s) => s.id === 'newsletter');
    expect(kit(false, true)?.state).toBe('done');
    expect(kit(true, false)).toMatchObject({
      state: 'todo',
      text: expect.stringContaining('under Kit, the Test tag ID') as unknown,
    });
  });
});

describe('the admin pages', () => {
  it('checks whether sign-in can start before it starts the editor, and lists Get started', () => {
    const script = adminScript({
      repo: 'owner/site',
      siteUrl: 'https://x',
      math: false,
      timezone: 'UTC',
    });
    expect(script).toContain(
      '} else if (!(await status.signInReady())) {\n  status.showConnect();',
    );
    expect(script).toContain(
      "CMS.registerCustomPage({ id: 'setup', label: 'Get started', icon: 'checklist', url: '/admin/setup/' });",
    );
  });

  it('gives Get started a labelled key field and a status line for results', () => {
    const html = setupPage('Field Notes');
    expect(html).toContain('<title>Get started – Field Notes</title>');
    expect(html).toContain('<label for="provider-key" id="provider-key-label">API key</label>');
    expect(html).toContain('<button type="button" id="resend-connect">Connect Resend</button>');
    expect(html).toContain('<input type="password" id="provider-key" autocomplete="off"');
    expect(html).toContain('<p id="provider-result" role="status"></p>');
  });
});

describe('Turn on the newsletter (CP-0018 A3)', () => {
  const now = new Date('2026-12-16T10:30:45.123Z');
  const site = { title: 'Field Notes', contactEmail: 'me@example.com' };

  it('fills only the blanks from Site settings, and keeps every other key', () => {
    const plan = newsletterPlan(
      { welcome: { enabled: true } },
      site,
      'https://www.example.com/',
      now,
    );
    expect(plan.next).toEqual({
      welcome: { enabled: true },
      enabled: true,
      fromEmail: 'newsletter@example.com',
      startedAt: '2026-12-16T10:30:45Z',
      testTo: 'me@example.com',
    });
    expect(planText(plan)).toBe(
      'Emails will come from Field Notes <newsletter@example.com>. Test emails go to me@example.com. Posts you publish from now on are emailed to your subscribers; earlier posts never are. You can change any of this in Site settings → Newsletter.',
    );
  });

  it('never overwrites what the writer chose', () => {
    const chosen = {
      fromName: 'Ana',
      fromEmail: 'ana@example.com',
      testTo: 'tests@example.com',
      startedAt: '2027-01-01T00:00',
    };
    expect(newsletterPlan(chosen, site, 'https://example.com', now).next).toEqual({
      ...chosen,
      enabled: true,
    });
  });

  it('starts again from now when turned back on, so posts from while it was off are never emailed', () => {
    const before = { enabled: false, provider: 'resend', startedAt: '2026-12-01T00:00:00Z' };
    const plan = newsletterPlan(before, site, 'https://example.com', now);
    expect(plan.next).toMatchObject({ enabled: true, startedAt: '2026-12-16T10:30:45Z' });
    expect(planText(plan)).toContain('earlier posts never are');
  });

  it('uses the saved site domain when the live build has an older one', () => {
    expect(
      newsletterPlan(
        {},
        { ...site, url: 'https://www.new.example.com' },
        'https://old.example.com',
        now,
      ).next.fromEmail,
    ).toBe('newsletter@new.example.com');
  });

  it('leaves the Test address alone for Kit, which tests by its tag', () => {
    const plan = newsletterPlan({ provider: 'kit' }, site, 'https://example.com', now);
    expect(plan.next).not.toHaveProperty('testTo');
    expect(planText(plan)).not.toContain('Test emails');
  });

  it('names the DNS provider readably', () => {
    expect(providerName('cloudflare')).toBe('Cloudflare');
    expect(providerName('namesilo')).toBe('Namesilo');
    expect(providerName('')).toBe('your DNS provider');
  });
});

describe('Publish from the live branch (CP-0020)', () => {
  const step = (publishing: 'live' | 'other' | null) =>
    steps(FRESH, [], publishing).find((s) => s.id === 'publishing');

  it('asks for the two Cloudflare settings and offers Check publishing', () => {
    const todo = step('other');
    expect(todo?.state).toBe('todo');
    expect(todo?.text).toContain('Set Production branch to live');
    expect(todo?.text).toContain('turn off Builds for Preview branches');
    expect(todo?.button).toEqual({ id: 'check-publishing', text: 'Check publishing' });
  });

  it('is done once the site is built from live, and absent without Publish Changes', () => {
    expect(step('live')?.state).toBe('done');
    expect(step('live')?.button).toBeUndefined();
    expect(step(null)).toBeUndefined();
  });

  it('comes after connecting GitHub and before the settings, which need it to go live', () => {
    const ids = steps(FRESH, [], 'other').map((s) => s.id);
    expect(ids.indexOf('publishing')).toBeGreaterThan(ids.indexOf('github'));
    expect(ids.indexOf('publishing')).toBe(ids.indexOf('site') - 1);
  });

  it('says Turn on the newsletter waits for Publish Changes where saves do', () => {
    expect(turnedOn(true)).toEqual({
      commit: '[skip ci] Turn on the newsletter',
      result: expect.stringContaining('when you press Publish Changes') as string,
    });
    expect(turnedOn(false).commit).toBe('Turn on the newsletter');
    expect(turnedOn(false).result).toContain('The newsletter is on.');
  });

  it('says what the setting is for: Publish Changes works without it', () => {
    const waiting = steps(FRESH, [], 'other', 'live', true).find((s) => s.id === 'publishing');
    expect(waiting?.title).toBe('Keep unpublished changes private');
    expect(waiting?.text).toContain('Your saves wait until you press Publish Changes.');
    expect(waiting?.text).toContain('Build your site from the branch live.');
    expect(step('other')?.text).toContain('Your saves go live as you make them.');
  });

  it('asks for a postal address only once the newsletter is on', () => {
    const site = { ...DONE.site, postalAddress: false };
    const text = (enabled: boolean) =>
      steps({ ...DONE, site, newsletter: { ...DONE.newsletter, enabled } }).find(
        (s) => s.id === 'site',
      )?.text;
    expect(text(false)).toBe('Site settings → Site is filled in.');
    expect(text(true)).toContain('a postal address');
  });

  it('marks the page of a site with Publish Changes', () => {
    expect(setupPage('Field Notes', [], null, 'live', true)).toContain(' data-waits="true">');
    expect(setupPage('Field Notes', [], null, 'live')).toContain(' data-publish="live">');
    expect(setupPage('Field Notes')).not.toContain('data-publish');
    const step = steps(DONE, [], 'other', 'live-sites-blog').find((s) => s.id === 'publishing');
    expect(step?.text).toContain('Set Production branch to live-sites-blog and press Save.');
  });
});

describe('Extras', () => {
  const dir = { repo: 'example/site', branch: 'main', path: 'src/settings', folder: '' };
  const template = (name: string) =>
    readFileSync(new URL(`../../../template/.github/workflows/${name}`, import.meta.url), 'utf8');

  it.each(['ci.yml', 'import-substack.yml'])('links to GitHub with %s filled in', (name) => {
    const link = workflowLink(dir, name);
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe('https://github.com/example/site/new/main');
    expect(url.searchParams.get('filename')).toBe(`.github/workflows/${name}`);
    // Core's copy is the template's file.
    expect(url.searchParams.get('value')).toBe(template(name));
    // GitHub answered 7,000 characters with an error (25 Dec 2026).
    expect(link.length).toBeLessThan(5_000);
    expect(setupPage('Field Notes', [], dir)).toContain(link.replaceAll('&', '&amp;'));
  });

  it('offers them only to a site at the root of a known repository', () => {
    expect(setupPage('Field Notes')).not.toContain('id="extras"');
    const inFolder = { ...dir, folder: 'sites/blog/' };
    expect(setupPage('Field Notes', [], inFolder)).not.toContain('id="extras"');
  });
});
