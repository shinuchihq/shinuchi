import { describe, expect, it } from 'vitest';
import {
  isKnownTimeZone,
  isoSeconds,
  parseDateTimeText,
  resolveDateTime,
} from '../src/content/dates.js';

const at = (text: string, zone: string) => {
  const date = resolveDateTime(text, zone);
  return date === null ? null : isoSeconds(date);
};

describe('parseDateTimeText', () => {
  it.each([
    '2026-11-02',
    '2026-11-02T09:00',
    '2026-11-02T09:00:30',
    '2026-11-02T09:00Z',
    '2026-11-02T09:00+05:30',
    '2024-02-29',
  ])('accepts %s', (text) => {
    expect(parseDateTimeText(text).ok).toBe(true);
  });

  it.each([
    '2026-13-02',
    '2026-02-30',
    '2025-02-29',
    '2026-11-02T24:00',
    '2026-11-02T09:60',
    '2026-11-02 09:00',
    '2026-11-02T9:00',
    '02/11/2026',
    '2026-11-02T09:00+24:00',
    '',
  ])('refuses %s', (text) => {
    expect(parseDateTimeText(text).ok).toBe(false);
  });
});

describe('resolveDateTime', () => {
  it('uses an explicit offset as written', () => {
    expect(at('2026-11-02T09:00+05:30', 'America/New_York')).toBe('2026-11-02T03:30:00Z');
    expect(at('2026-11-02T09:00Z', 'Asia/Kolkata')).toBe('2026-11-02T09:00:00Z');
  });

  it('reads a time without an offset in the site time zone', () => {
    expect(at('2026-11-02T09:00', 'Asia/Kolkata')).toBe('2026-11-02T03:30:00Z');
    expect(at('2026-11-02T09:00', 'UTC')).toBe('2026-11-02T09:00:00Z');
  });

  it('reads a date alone as midnight in the site time zone', () => {
    expect(at('2026-11-02', 'Asia/Kolkata')).toBe('2026-11-01T18:30:00Z');
  });

  it('moves a skipped time forward by the gap (spring forward in New York)', () => {
    // 8 Mar 2026: clocks jump from 02:00 EST to 03:00 EDT, so 02:30 does not exist; it becomes 03:30 EDT.
    expect(at('2026-03-08T02:30', 'America/New_York')).toBe('2026-03-08T07:30:00Z');
  });

  it('takes the earlier instant of a repeated time (fall back in New York)', () => {
    // 1 Nov 2026: 01:30 happens in EDT and again in EST; the earlier one is 01:30 EDT.
    expect(at('2026-11-01T01:30', 'America/New_York')).toBe('2026-11-01T05:30:00Z');
  });

  it('returns null for text that is not a date', () => {
    expect(resolveDateTime('2026-13-02', 'UTC')).toBeNull();
  });
});

describe('isKnownTimeZone (CP-0002)', () => {
  it('accepts UTC and modern names that Intl.supportedValuesOf leaves out', () => {
    expect(isKnownTimeZone('UTC')).toBe(true);
    expect(isKnownTimeZone('Asia/Kolkata')).toBe(true);
    expect(isKnownTimeZone('Asia/Calcutta')).toBe(true);
  });

  it('refuses names the runtime does not know', () => {
    expect(isKnownTimeZone('Mars/Olympus_Mons')).toBe(false);
  });
});
