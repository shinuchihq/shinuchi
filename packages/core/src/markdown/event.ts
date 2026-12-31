// CP-0007, phase 3: the event block. One fence is read once into checked values, then resolved in
// its time zone and drawn: a card on the web, the same details in email and feeds. With Post blocks
// on, the build also writes /_shell/events/<id>.ics (ics.ts, routes/events.ts), adds Event JSON-LD
// while it is coming (internal.ts), and rebuilds once it ends so the card says it has passed.
// Browser-safe: the preview worker uses it too.
import { isKnownTimeZone, isSkippedTime, parseDateTimeText, resolveDateTime } from './dates.js';
import {
  blockSettings,
  el,
  line,
  link,
  paragraph,
  strong,
  text,
  type Channel,
  type Node,
} from './block-kinds.js';
import { findPlace, oneLine, PLACE_KEY, type BlockSite } from './place.js';

export interface EventBlock {
  kind: 'event';
  id: string;
  title: string;
  /** As written: a date and time, such as 2027-03-12T19:00. */
  start: string;
  end: string;
  /** Empty: the saved place's zone, else the site's. */
  timezone: string;
  /** A saved place's key, an address, or empty. */
  place: string;
  price: string;
  tickets: string;
  description: string[];
}

/** An event resolved in its zone: what the card, calendar file and JSON-LD are made from. */
export interface EventFact {
  id: string;
  title: string;
  /** UTC, ISO 8601. */
  start: string;
  end: string;
  timeZone: string;
  place: { name: string; address: string } | null;
  price: string;
  tickets: string;
  description: string[];
}

export const EVENT_LIMITS = { days: 366, description: 2000 };
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?$/;

const optional = (value: unknown) =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** A short id for an event written without one: stays the same while its title and start do. */
export function eventIdFrom(title: string, start: string): string {
  // FNV-1a, 32 bits (http://www.isthe.com/chongo/tech/comp/fnv/).
  let hash = 0x811c9dc5;
  for (const char of `${title}\n${start}`)
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return `e${hash.toString(36)}`;
}

function dateTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const written = value.trim();
  return DATE_TIME.test(written) && parseDateTimeText(written).ok ? written : null;
}

/** A tickets link: http or https only, with a host and no spaces. */
function ticketsHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const href = value.trim();
  if (href.length > 2000 || /\s/.test(href)) return null;
  try {
    const url = new URL(href);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.host !== '' ? href : null;
  } catch {
    return null;
  }
}

export function readEvent(source: string): EventBlock | null {
  const raw = blockSettings(source);
  if (raw === null) return null;
  const title = line(raw.title, 150, true);
  const start = dateTime(raw.start);
  const end = dateTime(raw.end);
  if (title === null || start === null || end === null) return null;
  const id = optional(raw.id)
    ? eventIdFrom(title, start)
    : typeof raw.id === 'string'
      ? raw.id.trim()
      : '';
  if (!ID.test(id) || id.length > 40) return null;
  const timezone = line(raw.timezone, 64, false);
  if (timezone === null || (timezone !== '' && !isKnownTimeZone(timezone))) return null;
  const place = line(raw.place, 300, false);
  const price = line(raw.price, 60, false);
  const tickets = optional(raw.tickets) ? '' : ticketsHref(raw.tickets);
  if (place === null || price === null || tickets === null) return null;
  let description: string[] = [];
  if (!optional(raw.description)) {
    if (typeof raw.description !== 'string' || raw.description.length > EVENT_LIMITS.description)
      return null;
    description = raw.description
      .split(/\n\s*\n/)
      .map((part) => line(part, EVENT_LIMITS.description, false))
      .filter((part): part is string => part !== null && part !== '');
  }
  return { kind: 'event', id, title, start, end, timezone, place, price, tickets, description };
}

export const EVENT_UNAVAILABLE = {
  notice: 'This event is unavailable.',
  warning:
    'This event could not be drawn. Give it a title, a start and an end such as 2027-03-12T19:00, and if you add them, a time zone such as Europe/London and a tickets link starting with https://. A calendar id uses only lowercase letters, digits and single hyphens.',
};

export const duplicateEventWarning = (id: string): string =>
  `Two events in this post have the calendar id ${id}, so the second is left out. Give each event its own id.`;

export const unknownEventPlaceWarning = (key: string): string =>
  `No saved place is called ${key}, so the event shows it as written. Check the place's short name under Settings → Features → Post blocks.`;

/** The event in its zone, or the warning that says why it can't be drawn. */
export function resolveEvent(
  block: EventBlock,
  site: BlockSite,
): { fact: EventFact; warning: string | null } | { fact: null; warning: string } {
  const saved = block.place === '' ? null : findPlace(block.place, site.places);
  const zone = block.timezone || saved?.timezone || site.timeZone;
  for (const [which, written] of [
    ['start', block.start],
    ['end', block.end],
  ] as const) {
    if (isSkippedTime(written, zone))
      return {
        fact: null,
        warning: `This event's ${which}, ${written}, doesn't happen in ${zone} because the clocks go forward then. Choose a time outside the change.`,
      };
  }
  const start = resolveDateTime(block.start, zone);
  const end = resolveDateTime(block.end, zone);
  if (start === null || end === null) return { fact: null, warning: EVENT_UNAVAILABLE.warning };
  if (end.getTime() <= start.getTime())
    return {
      fact: null,
      warning: 'This event ends before it starts. Give it an end after its start.',
    };
  if (end.getTime() - start.getTime() > EVENT_LIMITS.days * 86_400_000)
    return {
      fact: null,
      warning: `This event lasts more than ${String(EVENT_LIMITS.days)} days. Check its start and end.`,
    };
  const looksLikeKey = block.place !== '' && PLACE_KEY.test(block.place);
  return {
    fact: {
      id: block.id,
      title: block.title,
      start: start.toISOString(),
      end: end.toISOString(),
      timeZone: zone,
      place:
        saved !== null
          ? { name: saved.name, address: oneLine(saved.address) }
          : block.place === ''
            ? null
            : { name: '', address: block.place },
      price: block.price,
      tickets: block.tickets,
      description: block.description,
    },
    warning: looksLikeKey && saved === null ? unknownEventPlaceWarning(block.place) : null,
  };
}

export const calendarPath = (id: string): string => `/_shell/events/${id}.ics`;
export const eventCardId = (id: string): string => `event-${id}`;

/** The place on one line: a saved place's name and address, or the address as written. */
export const placeText = (place: EventFact['place']): string =>
  place === null ? '' : [place.name, place.address].filter(Boolean).join(', ');

const compact = (iso: string): string => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * Google Calendar's event template link. Google documents no such link (checked 21 Dec 2026), so
 * this depends on the form its own Share event links use; the .ics file is the documented path.
 */
export function googleCalendarHref(fact: EventFact): string {
  const enc = encodeURIComponent;
  const details = fact.description.join('\n\n').slice(0, 1000);
  return (
    'https://calendar.google.com/calendar/render?action=TEMPLATE' +
    `&text=${enc(fact.title)}` +
    `&dates=${compact(fact.start)}/${compact(fact.end)}` +
    (details === '' ? '' : `&details=${enc(details)}`) +
    (fact.place === null ? '' : `&location=${enc(placeText(fact.place))}`)
  );
}

/** Such as Saturday 12 December 2026, 19:00 – 22:00 GMT, in the site's language. */
export function whenText(fact: EventFact, language: string): string {
  const format = new Intl.DateTimeFormat(language, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: fact.timeZone,
    timeZoneName: 'short',
  });
  return format.formatRange(new Date(fact.start), new Date(fact.end));
}

export const PASSED = 'This event has passed.';
export const ADD_TO_CALENDAR = 'Add to calendar';
export const GOOGLE_CALENDAR = 'Google Calendar';
export const TICKETS = 'Tickets';

export interface EventContext {
  channel: Channel;
  enabled: boolean;
  site: BlockSite;
  /** In email and feeds, the calendar file's absolute address when it is public; otherwise null. */
  calendarUrl: string | null;
}

/**
 * The event's card. On the web, "This event has passed" waits hidden and the links carry
 * data-shell-until: the page's build shows the one and removes the others once the event has
 * ended (settle.ts), as the stored body is reused across builds. Email and feeds keep the links
 * and never say the event has passed, since they are read later.
 */
export function drawEvent(fact: EventFact, context: EventContext): Node[] {
  const { channel, enabled, site } = context;
  const where = placeText(fact.place);
  const details = [
    paragraph(text(whenText(fact, site.language))),
    ...(where === '' ? [] : [paragraph(text(where))]),
    ...(fact.price === '' ? [] : [paragraph(text(`Price: ${fact.price}`))]),
    ...fact.description.map((part) => paragraph(text(part))),
  ];
  const calendar =
    channel === 'web' ? (enabled ? calendarPath(fact.id) : null) : context.calendarUrl;
  const links = [
    ...(calendar === null
      ? []
      : [link(calendar, ADD_TO_CALENDAR), link(googleCalendarHref(fact), GOOGLE_CALENDAR)]),
    ...(fact.tickets === '' ? [] : [link(fact.tickets, TICKETS)]),
  ].flatMap((l, i) => (i === 0 ? [l] : [text(' · '), l]));

  if (channel !== 'web')
    return [
      paragraph(strong(fact.title)),
      ...details,
      ...(links.length ? [paragraph(...links)] : []),
    ];

  const [when, ...rest] = details;
  return [
    el('section', { className: ['shell-block', 'shell-block-event'], id: eventCardId(fact.id) }, [
      { type: 'heading', depth: 2, children: [text(fact.title)] } as unknown as Node,
      el('p', { className: ['shell-event-passed'], hidden: true, dataShellAfter: fact.end }, [
        strong(PASSED),
      ]),
      el('p', { className: ['shell-event-when'] }, when ? [when].flatMap(childrenOf) : []),
      ...rest,
      ...(links.length === 0
        ? []
        : [el('p', { className: ['shell-event-actions'], dataShellUntil: fact.end }, links)]),
    ]),
  ];
}

const childrenOf = (node: Node): Node[] => ('children' in node ? node.children : [node]);
