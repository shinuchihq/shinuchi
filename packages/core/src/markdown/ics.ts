// CP-0007, phase 3: an event's calendar file, /_shell/events/<id>.ics, under RFC 5545
// (https://www.rfc-editor.org/rfc/rfc5545): one VEVENT in UTC, its UID the same across edits, TEXT
// values escaped (3.3.11), lines ended with CRLF and folded under 75 octets without splitting a
// character (3.1). The same event always makes the same bytes.
import { placeText, type EventFact } from './event.js';

const encoder = new TextEncoder();

/** RFC 5545 3.3.11: backslash, semicolon and comma escaped; a line break written as \n. */
export const escapeText = (value: string): string =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');

/** A content line folded at 75 octets: CRLF and a space before each continuation (3.1). */
export function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    // The first line holds 75 octets; each continuation's leading space takes one of its 75.
    const limit = parts.length === 0 ? 75 : 74;
    if (size + bytes > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** 20261212T190000Z */
export const icsTime = (iso: string): string => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export interface CalendarContext {
  /** The site's host, which makes the UID unique beyond this site. */
  host: string;
  /** The post or page's last change, UTC: the file's DTSTAMP, so a rebuild changes nothing. */
  stamp: string;
  /** The event's card, absolute. */
  url: string;
}

export function icsFile(fact: EventFact, context: CalendarContext): string {
  const description = [...fact.description, context.url].join('\n\n');
  const where = placeText(fact.place);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Shinuchi//Post blocks//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${fact.id}@${context.host}`,
    `DTSTAMP:${icsTime(context.stamp)}`,
    `DTSTART:${icsTime(fact.start)}`,
    `DTEND:${icsTime(fact.end)}`,
    `SUMMARY:${escapeText(fact.title)}`,
    `DESCRIPTION:${escapeText(description)}`,
    ...(where === '' ? [] : [`LOCATION:${escapeText(where)}`]),
    `URL:${context.url}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
