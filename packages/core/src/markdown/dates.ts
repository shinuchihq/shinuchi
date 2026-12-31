// Date-times in front matter and settings (Interfaces tab, Content schemas; Build tab, Content
// loading). A value without an offset is a wall-clock time in `site.timezone`, resolved like
// Temporal's `disambiguation: 'compatible'`: a time skipped by a clock change moves forward by the
// gap, and a time that happens twice takes the earlier instant.

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?(Z|[+-]\d{2}:\d{2})?$/;
const DAY_MS = 86_400_000;

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export type ParsedDateTime =
  { ok: true; wall: WallClock; offsetMinutes: number | null } | { ok: false };

/** Reads the text form and checks every part is in range; the time zone is applied later. */
export function parseDateTimeText(text: string): ParsedDateTime {
  const match = DATE_TIME.exec(text);
  if (!match) return { ok: false };
  const [, y, mo, d, h = '00', mi = '00', s = '00', offset] = match;
  const wall: WallClock = {
    year: Number(y),
    month: Number(mo),
    day: Number(d),
    hour: Number(h),
    minute: Number(mi),
    second: Number(s),
  };
  if (wall.month < 1 || wall.month > 12) return { ok: false };
  if (wall.day < 1 || wall.day > daysInMonth(wall.year, wall.month)) return { ok: false };
  if (wall.hour > 23 || wall.minute > 59 || wall.second > 59) return { ok: false };
  let offsetMinutes: number | null = null;
  if (offset === 'Z') offsetMinutes = 0;
  else if (offset !== undefined) {
    const sign = offset.startsWith('-') ? -1 : 1;
    const oh = Number(offset.slice(1, 3));
    const om = Number(offset.slice(4, 6));
    if (oh > 23 || om > 59) return { ok: false };
    offsetMinutes = sign * (oh * 60 + om);
  }
  return { ok: true, wall, offsetMinutes };
}

/** The instant a front-matter date-time names, or null when the text is not a valid date-time. */
export function resolveDateTime(text: string, timeZone: string): Date | null {
  const parsed = parseDateTimeText(text);
  if (!parsed.ok) return null;
  const { wall, offsetMinutes } = parsed;
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  if (offsetMinutes !== null) return new Date(asUtc - offsetMinutes * 60_000);
  return new Date(wallClockToInstant(asUtc, timeZone));
}

/**
 * `wallMs` is the wall-clock time written as if it were UTC. Returns the instant, with Temporal's
 * 'compatible' disambiguation. Assumes at most one offset change within a day either side, which
 * holds for every zone in the IANA database.
 */
function wallClockToInstant(wallMs: number, timeZone: string): number {
  const before = offsetAt(wallMs - DAY_MS, timeZone);
  const after = offsetAt(wallMs + DAY_MS, timeZone);
  const early = wallMs - before;
  const late = wallMs - after;
  const earlyValid = offsetAt(early, timeZone) === before;
  const lateValid = offsetAt(late, timeZone) === after;
  if (earlyValid && lateValid) return Math.min(early, late); // a repeated time: the earlier one
  if (earlyValid) return early;
  if (lateValid) return late;
  return early; // a skipped time: forward by the gap, using the offset in force before it
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The zone's offset from UTC at an instant, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, format);
  }
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const part of format.formatToParts(new Date(instant))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  const local = Date.UTC(
    parts.year ?? 1970,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  const wholeSeconds = Math.floor(instant / 1000) * 1000;
  return local - wholeSeconds;
}

/**
 * Whether a wall-clock date-time without an offset falls in a gap the zone's clocks skip, such as
 * 01:30 on the night they go forward in Europe/London. resolveDateTime moves such a time forward;
 * an event block refuses it instead (CP-0007).
 */
export function isSkippedTime(text: string, timeZone: string): boolean {
  const parsed = parseDateTimeText(text);
  if (!parsed.ok || parsed.offsetMinutes !== null) return false;
  const { wall } = parsed;
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const instant = wallClockToInstant(asUtc, timeZone);
  return instant + offsetAt(instant, timeZone) !== asUtc;
}

/** Whether the runtime can format dates in this zone (see CP-0002). */
export function isKnownTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** UTC ISO 8601 to the second, ending in Z (Interfaces tab, Machine files). */
export function isoSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
