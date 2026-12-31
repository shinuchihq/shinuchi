// CP-0007, phase 3: saved places, the place and event blocks, calendar files, the page's settling
// against its build time, and the rebuild once an event ends.
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { publishEvents } from '../src/content/loader.js';
import { nextRebuild } from '../src/content/schedule.js';
import { emailBody } from '../src/email/html.js';
import {
  googleCalendarHref,
  readEvent,
  resolveEvent,
  type EventFact,
} from '../src/markdown/event.js';
import { feedHtml } from '../src/markdown/feed.js';
import { escapeText, fold, icsFile } from '../src/markdown/ics.js';
import { webPipeline } from '../src/markdown/pipeline.js';
import {
  directions,
  exceptionEnds,
  findPlace,
  readPlace,
  type BlockSite,
  type Place,
} from '../src/markdown/place.js';
import { settle } from '../src/markdown/settle.js';
import { settingsSchemas } from '../src/settings/schemas.js';

const week = (fri: [string, string][] = []) => ({
  mon: [],
  tue: [],
  wed: [],
  thu: [],
  fri: fri.map(([opens, closes]) => ({ opens, closes })),
  sat: [{ opens: '10:00', closes: '16:00' }],
  sun: [],
});
const HALL: Place = {
  key: 'hall',
  name: 'Town Hall',
  address: '4 River Lane\nKingston',
  phone: '+1 202 555 0100',
  email: 'hall@example.com',
  timezone: 'Europe/London',
  hours: week([
    ['10:00', '14:00'],
    ['18:00', '01:00'],
  ]),
  exceptions: [
    { date: '2027-01-02', label: 'New Year', hours: [] },
    { date: '2027-01-09', label: '', hours: [{ opens: '12:00', closes: '15:00' }] },
  ],
};
const MILL: Place = { ...HALL, key: 'mill', name: 'The Old Mill', timezone: '', exceptions: [] };
const SITE: BlockSite = { places: [HALL, MILL], timeZone: 'America/New_York', language: 'en-GB' };
const colors = { text: '#111', muted: '#555', accent: '#a00', border: '#ccc', background: '#fff' };
const postUrl = 'https://example.com/wine/';

const render = async (markdown: string, enabled = true, site: BlockSite = SITE) =>
  (
    await previewMarkdown({
      math: false,
      frameOrigins: [],
      blocks: { enabled, ...site },
    })
  )(markdown);
const facts = async (markdown: string, enabled: boolean) => {
  const processor = await createMarkdownProcessor(
    webPipeline({ math: false, frameOrigins: [], blocks: { enabled, ...SITE } }),
  );
  return (await processor.render(markdown)).metadata.frontmatter.shellEvents as unknown;
};
const flat = (html: string) => html.replace(/\s+/g, ' ');

const features = (places: unknown) =>
  settingsSchemas.features.safeParse({ blocks: { enabled: true, places } });
const issue = (places: unknown) => {
  const result = features(places);
  return result.success ? null : result.error.issues.map((i) => i.message).join('; ');
};

describe('saved places', () => {
  it('reads a place with split shifts, hours past midnight and dated changes', () => {
    const result = features([HALL, { key: 'mill', name: 'The Old Mill', address: 'Mill Road' }]);
    expect(result.success).toBe(true);
    const mill = result.data?.blocks.places[1];
    expect(mill).toMatchObject({ phone: '', email: '', timezone: '', exceptions: [] });
    expect(mill?.hours.mon).toEqual([]);
  });

  it('refuses hours it could not show truthfully', () => {
    const place = (hours: unknown, rest: object = {}) => [
      { key: 'hall', name: 'Hall', address: 'Lane', hours, ...rest },
    ];
    expect(
      issue(
        place({
          mon: [
            { opens: '09:00', closes: '13:00' },
            { opens: '12:00', closes: '17:00' },
          ],
        }),
      ),
    ).toBe('two spans overlap; give each its own hours');
    expect(
      issue(
        place({
          fri: [{ opens: '18:00', closes: '03:00' }],
          sat: [{ opens: '02:00', closes: '05:00' }],
        }),
      ),
    ).toBe("fri: its hours past midnight run into Saturday's");
    expect(
      issue(
        place({
          sun: [{ opens: '22:00', closes: '02:00' }],
          mon: [{ opens: '01:00', closes: '04:00' }],
        }),
      ),
    ).toBe("sun: its hours past midnight run into Monday's");
    expect(issue(place({ mon: [{ opens: '09:00', closes: '09:00' }] }))).toContain(
      'opens and closes at the same time',
    );
    expect(issue(place({ mon: [{ opens: '9:00', closes: '17:00' }] }))).toBe(
      'expected an opening time such as 09:00',
    );
    expect(issue(place({ mon: [{ opens: '00:00', closes: '24:00' }] }))).toBeNull();
    expect(issue(place({}, { timezone: 'Mars/Olympus' }))).toContain('expected a time zone');
    expect(issue(place({}, { key: 'Town Hall' }))).toContain('expected a short name');
    expect(issue(place({}, { phone: 'call us' }))).toContain('expected a phone number');
    expect(issue(place({}, { exceptions: [{ date: '2027-02-30', hours: [] }] }))).toContain(
      'expected a date such as 2027-01-02',
    );
    expect(
      issue(
        place(
          {},
          {
            exceptions: [
              { date: '2027-01-02', hours: [] },
              { date: '2027-01-02', hours: [] },
            ],
          },
        ),
      ),
    ).toBe('2027-01-02 is listed twice; keep one');
    expect(issue([HALL, HALL])).toBe('two places use the short name hall; give each its own');
  });

  it('finds the first place when a block names none, and a named one by its short name', () => {
    expect(readPlace('')).toEqual({ kind: 'place', place: '' });
    expect(readPlace('place: mill')).toEqual({ kind: 'place', place: 'mill' });
    expect(readPlace('place: The Mill')).toBeNull();
    expect(findPlace('', SITE.places)?.key).toBe('hall');
    expect(findPlace('mill', SITE.places)?.key).toBe('mill');
    expect(findPlace('barn', SITE.places)).toBeNull();
    expect(findPlace('', [])).toBeNull();
  });

  it('links directions to three maps only when tapped, the address encoded once', () => {
    expect(directions('4 River Lane\nKingston & Co').map((d) => d.href)).toEqual([
      'https://www.openstreetmap.org/search?query=4%20River%20Lane%2C%20Kingston%20%26%20Co',
      'https://maps.apple.com/directions?destination=4%20River%20Lane%2C%20Kingston%20%26%20Co',
      'https://www.google.com/maps/dir/?api=1&destination=4%20River%20Lane%2C%20Kingston%20%26%20Co',
    ]);
  });

  it('ends a dated change at midnight in the place’s zone, on either side of a clock change', () => {
    expect(exceptionEnds('2027-01-02', 'Europe/London')).toBe('2027-01-03T00:00:00.000Z');
    expect(exceptionEnds('2027-07-02', 'Europe/London')).toBe('2027-07-02T23:00:00.000Z');
    expect(exceptionEnds('2027-03-27', 'Europe/London')).toBe('2027-03-28T00:00:00.000Z');
  });
});

describe('the place block', () => {
  it('draws the card from the saved place, with tap-to-call, email, directions and the week', async () => {
    const { html, warnings } = await render('```block place\nplace: hall\n```');
    expect(warnings).toEqual([]);
    const card = flat(html);
    expect(card).toContain('<section class="shell-block shell-block-place">');
    expect(card).toContain('<strong>Town Hall</strong>');
    expect(card).toContain('4 River Lane<br>Kingston');
    expect(card).toContain('<a href="tel:+12025550100">+1 202 555 0100</a>');
    expect(card).toMatch(/<a href="mailto:hall@example.com"[^>]*>hall@example.com<\/a>/);
    expect(card).toContain('Directions: <a href="https://www.openstreetmap.org/search?query=');
    expect(card).toContain('<li>Friday: 10:00–14:00, 18:00–01:00</li>');
    expect(card).toContain('<li>Monday: Closed</li>');
    expect(card).toMatch(
      /<li data-shell-until="2027-01-03T00:00:00.000Z">Saturday,? 2 January 2027: Closed \(New Year\)<\/li>/,
    );
    expect(card).toMatch(/Saturday,? 9 January 2027: 12:00–15:00<\/li>/);
    expect(card).not.toMatch(/<script|<iframe/);
  });

  it('shows a notice for an unknown place or none saved, naming what to do', async () => {
    const unknown = await render('```block place\nplace: barn\n```');
    expect(unknown.html).toContain('<p>This place is unavailable.</p>');
    expect(unknown.warnings).toEqual([
      'No saved place is called barn, so this place could not be drawn. Saved places: hall, mill.',
    ]);
    const none = await render('```block place\n```', true, { ...SITE, places: [] });
    expect(none.warnings).toEqual([
      'This place could not be drawn because no places are saved. Add one under Settings → Features → Post blocks.',
    ]);
  });

  it('drops dated changes once their day has passed, on the page and in email', async () => {
    const { html } = await render('```block place\n```');
    const between = settle(html, new Date('2027-01-05T12:00:00Z'));
    expect(between).not.toContain('2 January 2027');
    expect(between).toContain('9 January 2027');
    expect(between).not.toContain('data-shell-until');
    const after = settle(html, new Date('2027-01-10T00:00:00Z'));
    expect(after).not.toContain('Changes to these hours');
    const mail = await emailBody('```block place\n```', {
      math: false,
      postUrl,
      live: true,
      recipes: [],
      colors,
      images: {},
      embeds: {},
      site: SITE,
      now: '2027-01-05T12:00:00Z',
    });
    expect(mail.text).toContain('Friday: 10:00–14:00, 18:00–01:00');
    expect(mail.text).not.toContain('2 January 2027');
    expect(mail.text).toMatch(/Saturday,? 9 January 2027: 12:00–15:00/);
  });
});

const EVENT = [
  'id: 7hq3vx',
  'title: Wine tasting night',
  'start: 2027-03-12T19:00',
  'end: 2027-03-12T22:00',
  'place: mill',
  'price: £30',
  'tickets: https://tickets.example.com/wine-night',
  'description: Six wines; cheese, too.',
  '',
].join('\n');
const block = (source: string) => '```block event\n' + source + '```';

describe('reading and resolving an event', () => {
  it('reads the CP’s example, and makes an id that stays while the title and start do', () => {
    expect(readEvent(EVENT)).toMatchObject({ id: '7hq3vx', place: 'mill', price: '£30' });
    const bare = 'title: Open day\nstart: 2027-05-01T10:00\nend: 2027-05-01T16:00';
    const id = readEvent(bare)?.id;
    expect(id).toMatch(/^e[a-z0-9]+$/);
    expect(readEvent(bare + '\nprice: Free')?.id).toBe(id);
    expect(readEvent(bare.replace('Open day', 'Open night'))?.id).not.toBe(id);
  });

  it('refuses what a calendar could not hold', () => {
    for (const source of [
      'title: A\nstart: 2027-05-01T10:00',
      'title: A\nstart: 2027-05-01\nend: 2027-05-02',
      'title: A\nstart: 2027-05-01T25:00\nend: 2027-05-01T26:00',
      'title: A\nstart: 2027-05-01T10:00\nend: 2027-05-01T11:00\ntimezone: Mars/Olympus',
      'title: A\nstart: 2027-05-01T10:00\nend: 2027-05-01T11:00\ntickets: javascript:alert(1)',
      'title: A\nstart: 2027-05-01T10:00\nend: 2027-05-01T11:00\nid: Not An Id',
      'start: 2027-05-01T10:00\nend: 2027-05-01T11:00',
    ])
      expect(readEvent(source)).toBeNull();
  });

  it('takes the event’s zone, else the saved place’s, else the site’s', () => {
    const at = (source: string) => resolveEvent(readEvent(source) as never, SITE).fact?.start;
    const base = 'title: A\nstart: 2027-07-01T19:00\nend: 2027-07-01T20:00';
    expect(at(base)).toBe('2027-07-01T23:00:00.000Z');
    expect(at(base + '\nplace: hall')).toBe('2027-07-01T18:00:00.000Z');
    expect(at(base + '\nplace: hall\ntimezone: Asia/Kolkata')).toBe('2027-07-01T13:30:00.000Z');
  });

  it('refuses a time the clocks skip, takes the earlier of a repeated one, and wants the end after the start', () => {
    const resolve = (start: string, end: string) =>
      resolveEvent(readEvent(`title: A\nstart: ${start}\nend: ${end}\nplace: hall`) as never, SITE);
    expect(resolve('2027-03-28T01:30', '2027-03-28T03:00').warning).toBe(
      "This event's start, 2027-03-28T01:30, doesn't happen in Europe/London because the clocks go forward then. Choose a time outside the change.",
    );
    expect(resolve('2027-10-31T01:30', '2027-10-31T03:00').fact?.start).toBe(
      '2027-10-31T00:30:00.000Z',
    );
    expect(resolve('2027-05-01T10:00', '2027-05-01T10:00').warning).toBe(
      'This event ends before it starts. Give it an end after its start.',
    );
  });

  it('shows a saved place by name and address, and an address as written', () => {
    const fact = resolveEvent(readEvent(EVENT) as never, SITE).fact;
    expect(fact?.place).toEqual({ name: 'The Old Mill', address: '4 River Lane, Kingston' });
    const typo = resolveEvent(readEvent(EVENT.replace('place: mill', 'place: mil')) as never, SITE);
    expect(typo.fact?.place).toEqual({ name: '', address: 'mil' });
    expect(typo.warning).toContain('No saved place is called mil');
    const written = resolveEvent(
      readEvent(EVENT.replace('place: mill', 'place: The Barn, Hill Road')) as never,
      SITE,
    );
    expect(written.warning).toBeNull();
    expect(written.fact?.place).toEqual({ name: '', address: 'The Barn, Hill Road' });
  });
});

describe('the event card', () => {
  it('draws the card, with calendar links only while Post blocks are on', async () => {
    const { html, warnings } = await render(block(EVENT));
    expect(warnings).toEqual([]);
    const card = flat(html);
    expect(card).toContain('<section class="shell-block shell-block-event" id="event-7hq3vx">');
    expect(card).toContain('<h2 id="wine-tasting-night">Wine tasting night</h2>');
    expect(card).toContain(
      '<p class="shell-event-passed" hidden data-shell-after="2027-03-13T03:00:00.000Z"><strong>This event has passed.</strong></p>',
    );
    expect(card).toMatch(/Friday[ ,]+12 March 2027[^<]*19:00[^<]*22:00[^<]*GMT-5/);
    expect(card).toContain('<p>The Old Mill, 4 River Lane, Kingston</p>');
    expect(card).toContain('<p>Price: £30</p>');
    expect(card).toContain(
      '<p class="shell-event-actions" data-shell-until="2027-03-13T03:00:00.000Z"><a href="/_shell/events/7hq3vx.ics">Add to calendar</a> · <a href="https://calendar.google.com/calendar/render?action=TEMPLATE&#x26;text=Wine%20tasting%20night&#x26;dates=20270313T000000Z/20270313T030000Z',
    );
    expect(card).toContain('<a href="https://tickets.example.com/wine-night">Tickets</a></p>');
    const off = flat((await render(block(EVENT), false)).html);
    expect(off).not.toContain('/_shell/events/');
    expect(off).toContain('<a href="https://tickets.example.com/wine-night">Tickets</a>');
  });

  it('records the event for the build only while Post blocks are on', async () => {
    expect(await facts(block(EVENT), false)).toBeUndefined();
    expect(await facts(block(EVENT), true)).toEqual([
      {
        id: '7hq3vx',
        title: 'Wine tasting night',
        start: '2027-03-13T00:00:00.000Z',
        end: '2027-03-13T03:00:00.000Z',
        timeZone: 'America/New_York',
        place: { name: 'The Old Mill', address: '4 River Lane, Kingston' },
        price: '£30',
        tickets: 'https://tickets.example.com/wine-night',
        description: ['Six wines; cheese, too.'],
      },
    ]);
  });

  it('says the event has passed from its end, and drops its links then', async () => {
    const { html } = await render(block(EVENT));
    const before = settle(html, new Date('2027-03-13T02:59:59Z'));
    expect(before).not.toContain('This event has passed');
    expect(before).toContain('Add to calendar');
    expect(before).not.toMatch(/data-shell-|hidden/);
    const at = settle(html, new Date('2027-03-13T03:00:00Z'));
    expect(at).toContain(
      '<p class="shell-event-passed"><strong>This event has passed.</strong></p>',
    );
    expect(at).not.toMatch(/Add to calendar|Tickets|data-shell-/);
    expect(at).toContain('Price: £30');
  });

  it('refuses a repeated calendar id in one post, and shows a notice for bad settings', async () => {
    const { html, warnings } = await render(block(EVENT) + '\n\n' + block(EVENT) + '\n\nAfter.');
    expect(html.match(/shell-block-event/g)).toHaveLength(1);
    expect(html).toContain('<p>This event is unavailable.</p>');
    expect(html).toContain('<p>After.</p>');
    expect(warnings).toEqual([
      'Two events in this post have the calendar id 7hq3vx, so the second is left out. Give each event its own id.',
    ]);
  });
});

describe('in email and feeds', () => {
  it('keeps the details and links, links the calendar file only when it is built, and never says passed', async () => {
    const options = {
      math: false,
      postUrl,
      live: true,
      recipes: [],
      colors,
      images: {},
      embeds: {},
      site: SITE,
      now: '2028-01-01T00:00:00Z',
    };
    const published = await emailBody(block(EVENT), { ...options, events: ['7hq3vx'] });
    expect(published.text).toContain(
      'Add to calendar (https://example.com/_shell/events/7hq3vx.ics)',
    );
    expect(published.text).toContain('Google Calendar (https://calendar.google.com/');
    expect(published.text).toContain('Tickets (https://tickets.example.com/wine-night)');
    expect(published.html).not.toContain('passed');
    const draft = await emailBody(block(EVENT), { ...options, events: [] });
    expect(draft.text).not.toMatch(/Add to calendar|Google Calendar/);
    expect(draft.text).toContain('Tickets');
    const feed = await feedHtml(block(EVENT), {
      math: false,
      postUrl,
      images: {},
      recipes: [],
      events: ['7hq3vx'],
      site: SITE,
    });
    expect(feed).toContain(
      '<a href="https://example.com/_shell/events/7hq3vx.ics">Add to calendar</a>',
    );
    expect(feed).not.toMatch(/shell-event|data-shell-|hidden/);
  });
});

const FACT: EventFact = {
  id: '7hq3vx',
  title: 'Wine, cheese; and \\ more',
  start: '2027-03-13T00:00:00.000Z',
  end: '2027-03-13T03:00:00.000Z',
  timeZone: 'America/New_York',
  place: { name: 'The Old Mill', address: '4 River Lane, Kingston' },
  price: '',
  tickets: '',
  description: ['Line one\nline two', 'Ünïcödé '.repeat(12).trim()],
};

describe('calendar files', () => {
  const file = icsFile(FACT, {
    host: 'example.com',
    stamp: '2027-02-01T09:30:00.000Z',
    url: 'https://example.com/wine/#event-7hq3vx',
  });

  it('writes one VEVENT in UTC with a stable UID, the same bytes every time', () => {
    expect(
      file.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Shinuchi//Post blocks//EN\r\n'),
    ).toBe(true);
    expect(file).toContain('\r\nUID:7hq3vx@example.com\r\n');
    expect(file).toContain('\r\nDTSTAMP:20270201T093000Z\r\n');
    expect(file).toContain('\r\nDTSTART:20270313T000000Z\r\nDTEND:20270313T030000Z\r\n');
    expect(file).toContain('\r\nSUMMARY:Wine\\, cheese\\; and \\\\ more\r\n');
    expect(file).toContain('\r\nLOCATION:The Old Mill\\, 4 River Lane\\, Kingston\r\n');
    expect(file.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n')).toBe(true);
    expect(file.replace(/\r\n/g, '')).not.toMatch(/\n|\r/);
    expect(
      icsFile(FACT, {
        host: 'example.com',
        stamp: '2027-02-01T09:30:00.000Z',
        url: 'https://example.com/wine/#event-7hq3vx',
      }),
    ).toBe(file);
  });

  it('folds lines under 75 octets without splitting a character, and unfolds to the same text', () => {
    const lines = file.split('\r\n');
    for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = file.replace(/\r\n /g, '');
    expect(unfolded).toContain(
      `DESCRIPTION:Line one\\nline two\\n\\n${'Ünïcödé '.repeat(12).trim()}\\n\\nhttps://example.com/wine/#event-7hq3vx`,
    );
    expect(
      fold('a'.repeat(150))
        .split('\r\n ')
        .map((p) => p.length),
    ).toEqual([75, 74, 1]);
    expect(escapeText('a\r\nb')).toBe('a\\nb');
  });

  it('builds the Google Calendar link from the same instants', () => {
    expect(googleCalendarHref(FACT)).toBe(
      'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Wine%2C%20cheese%3B%20and%20%5C%20more&dates=20270313T000000Z/20270313T030000Z&details=Line%20one%0Aline%20two%0A%0A' +
        encodeURIComponent('Ünïcödé '.repeat(12).trim()) +
        '&location=The%20Old%20Mill%2C%204%20River%20Lane%2C%20Kingston',
    );
  });

  it('go to the oldest live entry using an id; the others are warned and get none', () => {
    const entry = (id: string, date: string, ids: string[]) => ({
      id,
      filePath: `src/content/posts/${id}/index.md`,
      data: {
        shell: { date: new Date(date), events: ids.map((e) => ({ id: e, published: false })) },
      },
    });
    const older = entry('a', '2026-01-01', ['wine']);
    const newer = entry('b', '2026-02-01', ['wine']);
    const draft = entry('c', '2025-01-01', ['fair']);
    const page = {
      id: 'visit',
      filePath: 'src/content/pages/visit.md',
      data: { shell: { events: [{ id: 'fair', published: false }] } },
    };
    const warnings: string[] = [];
    publishEvents(
      [newer, older, draft] as never,
      [page] as never,
      [{ live: true }, { live: true }, { live: false }] as never,
      [{ live: true }] as never,
      { warn: (m: string) => warnings.push(m) } as never,
    );
    expect(older.data.shell.events[0]?.published).toBe(true);
    expect(newer.data.shell.events[0]?.published).toBe(false);
    expect(draft.data.shell.events[0]?.published).toBe(false);
    expect(page.data.shell.events[0]?.published).toBe(true);
    expect(warnings).toEqual([
      'src/content/posts/b/index.md: the event id wine is already used by src/content/posts/a/index.md, so this event gets no calendar file. Give it its own id',
    ]);
  });
});

describe('the rebuild after an event', () => {
  const now = new Date('2027-03-01T00:00:00Z');
  const post = (o: { live?: boolean; scheduled?: boolean; date?: string; ends?: string[] }) => ({
    live: o.live ?? true,
    scheduled: o.scheduled ?? false,
    shell: {
      date: new Date(o.date ?? '2027-01-01T00:00:00Z'),
      events: (o.ends ?? []).map((end) => ({ end })),
    },
  });
  const page = (ends: string[], live = true) => ({
    live,
    shell: { events: ends.map((end) => ({ end })) },
  });
  const at = (posts: ReturnType<typeof post>[], pages: ReturnType<typeof page>[] = []) =>
    nextRebuild(posts, pages, now)?.toISOString() ?? null;

  it('takes the earlier of the next scheduled post and the next event end', () => {
    expect(at([])).toBeNull();
    expect(
      at([
        post({ ends: ['2027-03-05T00:00:00Z'] }),
        post({ scheduled: true, live: false, date: '2027-03-09T00:00:00Z' }),
      ]),
    ).toBe('2027-03-05T00:00:00.000Z');
    expect(
      at([
        post({ ends: ['2027-03-09T00:00:00Z'] }),
        post({ scheduled: true, live: false, date: '2027-03-05T00:00:00Z' }),
      ]),
    ).toBe('2027-03-05T00:00:00.000Z');
    expect(
      at([
        post({ ends: ['2027-03-05T00:00:00Z', '2027-03-05T00:00:00Z'] }),
        post({ scheduled: true, live: false, date: '2027-03-05T00:00:00Z' }),
      ]),
    ).toBe('2027-03-05T00:00:00.000Z');
    expect(at([], [page(['2027-03-02T00:00:00Z'])])).toBe('2027-03-02T00:00:00.000Z');
  });

  it('ignores ends that have passed, including one equal to now, and events not yet public', () => {
    expect(at([post({ ends: ['2027-02-01T00:00:00Z', now.toISOString()] })])).toBeNull();
    expect(at([post({ live: false, ends: ['2027-03-05T00:00:00Z'] })])).toBeNull();
    expect(
      at([
        post({
          live: false,
          scheduled: true,
          date: '2027-03-10T00:00:00Z',
          ends: ['2027-03-05T00:00:00Z'],
        }),
      ]),
    ).toBe('2027-03-10T00:00:00.000Z');
    expect(at([], [page(['2027-03-02T00:00:00Z'], false)])).toBeNull();
  });
});
