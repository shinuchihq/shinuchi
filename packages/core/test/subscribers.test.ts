// The subscriber tools' parsing and the status line's admin parts (Writer and CMS tab, Status line and
// subscriber tools; §12.6).
import { describe, expect, it } from 'vitest';
import { adminScript, subscribersPage } from '../src/cms/admin.js';
import {
  describe as describeStatus,
  scheduleTime,
  unseenNotice,
} from '../src/cms/browser/status.js';
import {
  emailColumn,
  exportPageError,
  joinPages,
  limitLine,
  limitWarning,
  readSaved,
  timeLeft,
  waitingLine,
  optedOut,
  parseCsv,
  readImport,
  resultsCsv,
  switchFrom,
} from '../src/cms/browser/subscribers.js';

describe('CSV parsing (RFC 4180)', () => {
  it('reads quoted fields with commas, doubled quotes and line breaks, and CRLF or LF rows', () => {
    expect(
      parseCsv(
        '\uFEFFemail,name\r\n"a@example.com","Ana, ""A"""\n"b@example.com","two\nlines"\n\n',
      ),
    ).toEqual([
      ['email', 'name'],
      ['a@example.com', 'Ana, "A"'],
      ['b@example.com', 'two\nlines'],
    ]);
  });

  it('finds the email column by name, ignoring case, spaces and underscores', () => {
    expect(emailColumn(['Name', 'Email'])).toBe(1);
    expect(emailColumn(['email_address'])).toBe(0);
    expect(emailColumn(['Email Address', 'email'])).toBe(0);
    expect(emailColumn(['mail'])).toBe(-1);
  });

  it('skips rows the file marks as opted out: Substack, Kit and Ghost', () => {
    expect(optedOut(['email', 'email_disabled'], ['a', 'true'])).toBe(true);
    expect(optedOut(['email', 'status'], ['a', 'Cancelled'])).toBe(true);
    expect(optedOut(['email', 'status'], ['a', 'active'])).toBe(false);
    expect(optedOut(['email', 'unsubscribed'], ['a', 'TRUE'])).toBe(true);
    expect(optedOut(['email', 'subscribed_to_emails'], ['a', 'false'])).toBe(true);
    expect(optedOut(['email', 'subscribed_to_emails'], ['a', 'true'])).toBe(false);
  });

  it('reads an import file into addresses to send and those that opted out', () => {
    expect(
      readImport('Email,status\na@example.com,active\nb@example.com,unsubscribed\n,active\n'),
    ).toEqual({
      emails: ['a@example.com'],
      optedOut: ['b@example.com'],
      unconfirmed: [],
    });
    expect(readImport('name\nAna\n').error).toBe(
      'The file has no column named email, email_address or email address.',
    );
    expect(readImport('').error).toBe('The file is empty.');
  });

  it('leaves out readers a Shinuchi backup holds as pending, so an import never activates them (§12.2)', () => {
    const header = 'id,email,status,source,created_at,confirmed_at,ended_at,consent_events';
    const file = readImport(
      [
        header,
        '1,waiting@example.com,pending,web,2026-01-01,,,[]',
        '2,ready@example.com,active,web,2026-01-01,2026-01-02,,[]',
        '3,gone@example.com,unsubscribed,web,2026-01-01,2026-01-02,2026-02-01,[]',
        '4,,erased,web,2026-01-01,,2026-03-01,[]',
        '5,later@example.com,Unconfirmed,import:list.csv,2026-01-01,,,[]',
      ].join('\r\n'),
    );
    expect(file).toEqual({
      emails: ['ready@example.com'],
      optedOut: ['gone@example.com'],
      unconfirmed: ['waiting@example.com', 'later@example.com'],
    });
  });
});

describe('export and results files', () => {
  it('joins export pages with the header once', () => {
    expect(joinPages(['id,email\r\nA,a@example.com\r\n', 'id,email\r\nB,b@example.com\r\n'])).toBe(
      'id,email\r\nA,a@example.com\r\nB,b@example.com\r\n',
    );
  });

  it('refuses an export page that failed or lacks the header, so a partial backup never downloads (§2 G4)', () => {
    const header = 'id,email,status,source,created_at,confirmed_at,ended_at,consent_events';
    const page = `${header}\r\n1,a@example.com,active,web,,,,[]\r\n`;
    expect(exportPageError(1, 200, page, null)).toBeNull();
    expect(exportPageError(2, 200, page, header)).toBeNull();
    expect(exportPageError(2, 503, 'Service Unavailable', header)).toBe(
      'The export stopped at page 2: the site answered 503. Nothing was downloaded, so try again.',
    );
    expect(exportPageError(2, 200, '<!doctype html><p>Oops', header)).not.toBeNull();
    expect(exportPageError(2, 200, 'id,email,status\r\n', header)).not.toBeNull();
  });

  it('writes the per-row results as CSV', () => {
    expect(
      resultsCsv([
        { email: 'a@example.com', result: 'skipped', reason: 'unsubscribed' },
        { email: 'x,y', result: 'invalid' },
      ]),
    ).toBe('email,result,reason\r\na@example.com,skipped,unsubscribed\r\n"x,y",invalid,\r\n');
  });
});

describe('counts and the provider switch', () => {
  it('describes the contact limit and offers the switch only while contacts sit at another provider', () => {
    expect(
      limitLine({ provider: 'resend', contactLimit: 1000, activeByProvider: { resend: 812 } }),
    ).toBe("812 of 1,000 contacts on Resend's free plan");
    expect(limitLine({ provider: 'resend', contactLimit: 1000, activeByProvider: {} })).toBe(
      'No contacts at your email provider yet.',
    );
    expect(switchFrom({ provider: 'kit', activeByProvider: { resend: 812, kit: 3 } })).toBe(
      'resend',
    );
    expect(switchFrom({ provider: 'resend', activeByProvider: { resend: 812 } })).toBeNull();
  });
});

describe('the import limit warning (CP-0018 A12)', () => {
  const resend = { provider: 'resend', contactLimit: 1000, activeByProvider: { resend: 990 } };
  it('warns only when the file could take the list past the free limit', () => {
    expect(limitWarning(resend, 10)).toBeNull();
    expect(limitWarning(resend, 11)).toContain("past Resend's free limit of 1,000 contacts");
    expect(limitWarning(resend, 11)).toContain('Kit, which is free up to 10,000 subscribers');
    expect(limitWarning({ ...resend, contactLimit: null }, 5000)).toBeNull();
  });
  it('names Kit’s own limit for Kit', () => {
    expect(
      limitWarning({ provider: 'kit', contactLimit: 10000, activeByProvider: { kit: 9999 } }, 2),
    ).toContain("Kit's free limit of 10,000 subscribers");
  });
});

describe('a reload-proof import (CP-0018 A6)', () => {
  it('resumes only a well-formed, unfinished import', () => {
    const saved = { file: 'a.csv', emails: ['a@example.com', 'b@example.com'], results: [] };
    expect(readSaved(JSON.stringify(saved))).toEqual(saved);
    const done = {
      ...saved,
      results: [
        { email: 'a', result: 'added' },
        { email: 'b', result: 'added' },
      ],
    };
    expect(readSaved(JSON.stringify(done))).toBeNull();
    expect(readSaved('{"file":1}')).toBeNull();
    expect(readSaved('not json')).toBeNull();
    expect(readSaved(null)).toBeNull();
  });
  it('estimates the time left from the batches so far', () => {
    expect(timeLeft(200, 6_000)).toBe('Less than a minute left.');
    expect(timeLeft(4000, 6_000)).toBe('About 10 minutes left.');
  });
  it('says how many subscribers wait to reach the provider', () => {
    expect(waitingLine({ provider: 'resend', waiting: 0 })).toBeNull();
    expect(waitingLine({ provider: 'resend' })).toBeNull();
    expect(waitingLine({ provider: 'resend', waiting: 39 })).toMatch(
      /^39 subscribers waiting to reach Resend\./,
    );
    expect(waitingLine({ provider: 'kit', waiting: 1000 })).toMatch(
      /^1,000 or more subscribers waiting to reach Kit/,
    );
  });
});

describe('the page and its registration', () => {
  it('registers the Subscribers page in the CMS and links the editor’s look and its own files', () => {
    expect(
      adminScript({ repo: 'o/s', siteUrl: 'https://example.com', math: false, timezone: 'UTC' }),
    ).toContain(
      "CMS.registerCustomPage({ id: 'subscribers', label: 'Subscribers', icon: 'group', url: '/admin/subscribers/' });",
    );
    const page = subscribersPage('My <site>');
    expect(page).toContain('<title>Subscribers – My &lt;site&gt;</title>');
    expect(page).toContain('<link rel="stylesheet" href="/admin/admin-page.css">');
    expect(page).toContain(
      '<script type="module" src="/admin/subscribers/subscribers.js"></script>',
    );
    expect(page).not.toMatch(/<script>|\son[a-z]+="/);
  });
});

describe("the status line's admin parts", () => {
  const base = {
    now: Date.parse('2026-11-13T10:00:00Z'),
    builtAt: Date.parse('2026-11-13T09:57:00Z'),
    savedAt: null,
    needsAttention: 0,
  };

  it('adds the next scheduled post, with its zone, and a link to the notices for an admin', () => {
    const next = { at: Date.parse('2026-11-20T03:30:00Z'), timeZone: 'Asia/Kolkata' };
    expect(
      describeStatus({ ...base, notices: 2, unseen: 'Something failed.', nextScheduled: next }),
    ).toEqual({
      text: 'Site rebuilt 3 minutes ago. Next scheduled update: 20 Nov, 09:00 GMT+5:30.',
      tone: 'warn',
      link: {
        href: '/admin/#/pages/subscribers',
        text: 'New: Something failed. See 2 notices in Subscribers.',
      },
    });
    expect(describeStatus({ ...base, notices: 0, nextScheduled: null })).toEqual({
      text: 'Site rebuilt 3 minutes ago.',
      tone: 'plain',
    });
  });

  it('keeps notices already seen as a link, without the colour (CP-0018 A9)', () => {
    expect(describeStatus({ ...base, notices: 1, unseen: null })).toEqual({
      text: 'Site rebuilt 3 minutes ago.',
      tone: 'plain',
      link: { href: '/admin/#/pages/subscribers', text: '1 notice.' },
    });
    const alerts = [
      { at: '2026-11-13T09:00:00Z', message: 'Newest one. More detail.' },
      { at: '2026-11-12T09:00:00Z', message: 'Older one.' },
    ];
    expect(unseenNotice(alerts, null)).toBe('Newest one.');
    expect(unseenNotice(alerts, '2026-11-12T09:00:00Z')).toBe('Newest one.');
    expect(unseenNotice(alerts, '2026-11-13T09:00:00Z')).toBeNull();
  });

  it('says when a scheduled post is due, which the minutely check rebuilds (CP-0018 A2, A9)', () => {
    const next = { at: Date.parse('2026-11-13T09:50:00Z'), timeZone: 'UTC' };
    expect(describeStatus({ ...base, nextScheduled: next }).text).toBe(
      'Site rebuilt 3 minutes ago. A scheduled update is due, such as a post going live or an event ending. The site rebuilds within a few minutes.',
    );
  });

  it('keeps a send needing attention above everything, linking to the Subscribers page', () => {
    expect(describeStatus({ ...base, needsAttention: 1, notices: 3 }).link?.href).toBe(
      '/admin/#/pages/subscribers',
    );
  });

  it('formats the scheduled time in the site’s time zone', () => {
    expect(scheduleTime('2026-11-20T03:30:00Z', 'Asia/Kolkata')).toBe('20 Nov, 09:00');
  });
});
