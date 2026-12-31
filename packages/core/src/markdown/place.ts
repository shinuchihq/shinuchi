// CP-0007, phase 3: saved places and the place block. Places are kept once, in features.json →
// blocks.places, and every place block draws the current ones at each build, so an old post never
// shows last year's hours. The same rules check the settings (settings/schemas.ts) and the home
// page's LocalBusiness JSON-LD (internal.ts). Browser-safe: the preview worker uses it too.
import { resolveDateTime } from './dates.js';
import {
  blockSettings,
  el,
  link,
  paragraph,
  strong,
  text,
  type Channel,
  type Node,
} from './block-kinds.js';

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];

/** One span of opening hours. A span that closes at or before it opens runs past midnight. */
export interface Span {
  opens: string;
  closes: string;
}

export interface PlaceException {
  /** YYYY-MM-DD, in the place's time zone. Its hours replace that whole day's. */
  date: string;
  label: string;
  /** None: closed all day. */
  hours: Span[];
}

export interface Place {
  key: string;
  name: string;
  /** One line or several. */
  address: string;
  phone: string;
  email: string;
  /** Empty: the site's. */
  timezone: string;
  hours: Record<Day, Span[]>;
  exceptions: PlaceException[];
}

/** What blocks need from the site's settings, on every channel. */
export interface BlockSite {
  places: readonly Place[];
  /** site.timezone */
  timeZone: string;
  /** site.language */
  language: string;
}

export const DEFAULT_BLOCK_SITE: BlockSite = { places: [], timeZone: 'UTC', language: 'en' };

/** What email and feeds need of the site's settings to draw place and event blocks. */
export function blockSite(settings: {
  site: { timezone: string; language: string };
  features: { blocks: { places?: readonly Place[] } };
}): BlockSite {
  return {
    places: settings.features.blocks.places ?? [],
    timeZone: settings.site.timezone,
    language: settings.site.language,
  };
}

export const PLACE_LIMITS = { places: 20, spans: 4, exceptions: 60 };
export const PLACE_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const minutesOf = (clock: string): number =>
  clock === '24:00' ? 1440 : Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/** A day's spans as minutes from that day's midnight, in order. */
export function ranges(spans: readonly Span[]): [number, number][] {
  return spans
    .map((s): [number, number] => {
      const opens = minutesOf(s.opens);
      const closes = minutesOf(s.closes);
      return [opens, closes <= opens ? closes + 1440 : closes];
    })
    .sort((a, b) => a[0] - b[0]);
}

/** Why one day's spans can't be used, or null. */
export function spansProblem(spans: readonly Span[]): string | null {
  if (spans.length > PLACE_LIMITS.spans) return `at most ${String(PLACE_LIMITS.spans)} spans a day`;
  for (const span of spans) {
    if (!CLOCK.test(span.opens)) return 'expected an opening time such as 09:00';
    if (!CLOCK.test(span.closes) && span.closes !== '24:00')
      return 'expected a closing time such as 17:30, or 24:00 for midnight';
    if (span.opens === span.closes)
      return 'a span opens and closes at the same time; for the whole day write 00:00 to 24:00';
  }
  const sorted = ranges(spans);
  for (let i = 1; i < sorted.length; i++) {
    const [start] = sorted[i] ?? [0];
    const [, end] = sorted[i - 1] ?? [0, 0];
    if (start < end) return 'two spans overlap; give each its own hours';
  }
  return null;
}

const DAY_NAMES_EN = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
} as const;

/**
 * Why a week's hours can't be used, naming the day, or null. Each day's own spans are checked on
 * their own (spansProblem); this adds that hours past midnight close before the next day opens.
 */
export function weekProblem(hours: Record<Day, readonly Span[]>): string | null {
  if (DAYS.some((day) => spansProblem(hours[day]) !== null)) return null;
  for (const [i, day] of DAYS.entries()) {
    const next = DAYS[(i + 1) % 7] ?? 'mon';
    const spill = Math.max(0, ...ranges(hours[day]).map(([, end]) => end - 1440));
    const [first] = ranges(hours[next]);
    if (first !== undefined && spill > first[0])
      return `${day}: its hours past midnight run into ${DAY_NAMES_EN[next]}'s`;
  }
  return null;
}

/** Whether YYYY-MM-DD names a real day. */
export function isDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const [y = 0, m = 0, d = 0] = value.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  return day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d;
}

export interface PlaceBlock {
  kind: 'place';
  /** A saved place's key, or empty for the first. */
  place: string;
}

export function readPlace(source: string): PlaceBlock | null {
  const raw = blockSettings(source);
  if (raw === null) return null;
  const place = raw.place ?? '';
  if (typeof place !== 'string') return null;
  const key = place.trim();
  return key === '' || PLACE_KEY.test(key) ? { kind: 'place', place: key } : null;
}

export const PLACE_UNAVAILABLE = {
  notice: 'This place is unavailable.',
  warning:
    'This place could not be drawn. Name a saved place by its short name, such as hall, or leave it empty for the first.',
};

export const noPlacesWarning =
  'This place could not be drawn because no places are saved. Add one under Settings → Features → Post blocks.';

export const unknownPlaceWarning = (key: string, places: readonly Place[]): string =>
  `No saved place is called ${key}, so this place could not be drawn. Saved places: ${places
    .map((p) => p.key)
    .join(', ')}.`;

/** The saved place a block names, the first when it names none. */
export function findPlace(key: string, places: readonly Place[]): Place | null {
  return (key === '' ? places[0] : places.find((p) => p.key === key)) ?? null;
}

export const addressLines = (address: string): string[] =>
  address
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** The address on one line, for directions and calendars. */
export const oneLine = (address: string): string => addressLines(address).join(', ');

/** tel: keeps a leading + and the digits. */
export const telHref = (phone: string): string =>
  'tel:' + (phone.trim().startsWith('+') ? '+' : '') + phone.replace(/\D/g, '');

/**
 * Directions, opened only when a reader taps one (CP-0007). Apple Maps' /directions and Google Maps'
 * dir/?api=1 are documented (developer.apple.com/documentation/mapkit/unified-map-urls;
 * developers.google.com/maps/documentation/urls/get-started). OpenStreetMap documents no search
 * address, so its search page's query is used as its own site writes it.
 */
export function directions(address: string): { label: string; href: string }[] {
  const q = encodeURIComponent(oneLine(address));
  return [
    { label: 'OpenStreetMap', href: `https://www.openstreetmap.org/search?query=${q}` },
    { label: 'Apple Maps', href: `https://maps.apple.com/directions?destination=${q}` },
    { label: 'Google Maps', href: `https://www.google.com/maps/dir/?api=1&destination=${q}` },
  ];
}

const dayNames = new Map<string, string[]>();
/** Monday to Sunday in the site's language. */
export function dayNamesIn(language: string): string[] {
  let names = dayNames.get(language);
  if (names === undefined) {
    const format = new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' });
    // 1 January 2024 was a Monday.
    names = DAYS.map((_, i) => format.format(new Date(Date.UTC(2024, 0, 1 + i))));
    dayNames.set(language, names);
  }
  return names;
}

export const spansText = (spans: readonly Span[]): string =>
  spans.length === 0
    ? 'Closed'
    : [...spans]
        .sort((a, b) => minutesOf(a.opens) - minutesOf(b.opens))
        .map((s) => `${s.opens}–${s.closes}`)
        .join(', ');

/** Such as Saturday 2 January 2027, in the site's language. */
export function dateText(date: string, language: string): string {
  const [y = 0, m = 0, d = 0] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(language, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** The instant a dated exception's day ends in the place's zone, when it stops being shown. */
export function exceptionEnds(date: string, timeZone: string): string {
  const [y = 0, m = 0, d = 0] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return (resolveDateTime(`${next}T00:00`, timeZone) ?? new Date(0)).toISOString();
}

export const exceptionText = (e: PlaceException, language: string): string =>
  `${dateText(e.date, language)}: ${spansText(e.hours)}${e.label === '' ? '' : ` (${e.label})`}`;

export interface PlaceContext {
  channel: Channel;
  site: BlockSite;
  /** In email and feeds, the build time: dated exceptions that have passed are left out. */
  now: Date | null;
}

const bulletList = (items: Node[]): Node =>
  ({ type: 'list', ordered: false, spread: false, children: items }) as unknown as Node;
const bullet = (value: string): Node =>
  ({ type: 'listItem', spread: false, children: [paragraph(text(value))] }) as unknown as Node;

/**
 * A place's card. Dated exceptions are listed until their day ends: on the web each carries
 * data-shell-until, which the page's build removes once it has passed (settle.ts), since the
 * stored body is reused across builds; in email and feeds they are left out at the build.
 */
export function drawPlace(place: Place, context: PlaceContext): Node[] {
  const { channel, site } = context;
  const zone = place.timezone || site.timeZone;
  const names = dayNamesIn(site.language);
  const week = DAYS.map((day, i) => `${names[i] ?? day}: ${spansText(place.hours[day])}`);
  const coming = place.exceptions
    .map((e) => ({ e, until: exceptionEnds(e.date, zone) }))
    .filter(({ until }) => context.now === null || Date.parse(until) > context.now.getTime())
    .sort((a, b) => a.e.date.localeCompare(b.e.date));
  const contact = [
    ...(place.phone === '' ? [] : [link(telHref(place.phone), place.phone)]),
    ...(place.email === '' ? [] : [link(`mailto:${place.email}`, place.email)]),
  ];
  const ways = directions(place.address).flatMap((d, i) => [
    ...(i === 0 ? [text('Directions: ')] : [text(' · ')]),
    link(d.href, d.label),
  ]);

  if (channel !== 'web') {
    return [
      paragraph(strong(place.name)),
      paragraph(
        ...addressLines(place.address).flatMap((l, i) => [
          ...(i === 0 ? [] : [{ type: 'break' } as unknown as Node]),
          text(l),
        ]),
      ),
      ...(contact.length === 0
        ? []
        : [paragraph(...contact.flatMap((c, i) => (i === 0 ? [c] : [text(' · '), c])))]),
      paragraph(...ways),
      paragraph(strong('Opening hours')),
      bulletList(week.map(bullet)),
      ...(coming.length === 0
        ? []
        : [
            paragraph(strong('Changes to these hours')),
            bulletList(coming.map(({ e }) => bullet(exceptionText(e, site.language)))),
          ]),
    ];
  }

  const last = coming.at(-1);
  return [
    el('section', { className: ['shell-block', 'shell-block-place'] }, [
      el('p', { className: ['shell-place-name'] }, [strong(place.name)]),
      el('address', { className: ['shell-place-contact'] }, [
        ...addressLines(place.address).flatMap((l, i) => [
          ...(i === 0 ? [] : [el('br', {})]),
          text(l),
        ]),
        ...contact.flatMap((c) => [el('br', {}), c]),
      ]),
      el('p', { className: ['shell-place-directions'] }, ways),
      el('p', { className: ['shell-place-hours-title'] }, [strong('Opening hours')]),
      el(
        'ul',
        { className: ['shell-place-hours'] },
        week.map((w) => el('li', {}, [text(w)])),
      ),
      ...(last === undefined
        ? []
        : [
            el('div', { className: ['shell-place-changes'], dataShellUntil: last.until }, [
              el('p', {}, [strong('Changes to these hours')]),
              el(
                'ul',
                {},
                coming.map(({ e, until }) =>
                  el('li', { dataShellUntil: until }, [text(exceptionText(e, site.language))]),
                ),
              ),
            ]),
          ]),
    ]),
  ];
}
