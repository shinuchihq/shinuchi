// @ts-check
import { describe, expect, it } from 'vitest';
import { isAllowed, parseExpression } from './licence-scan.mjs';

// A few real entries from the SPDX list: these are OSI-approved; CC0-1.0, CC-BY-4.0 and WTFPL are not.
const osi = new Set([
  'mit',
  'apache-2.0',
  'isc',
  'bsd-3-clause',
  'mpl-2.0',
  'blueoak-1.0.0',
  'gpl-2.0',
]);

describe('parseExpression', () => {
  it('parses a single licence', () => {
    expect(parseExpression('MIT')).toEqual({ type: 'licence', id: 'MIT' });
  });

  it('binds AND tighter than OR, and respects parentheses', () => {
    expect(parseExpression('MIT OR ISC AND Apache-2.0')).toEqual({
      type: 'or',
      left: { type: 'licence', id: 'MIT' },
      right: {
        type: 'and',
        left: { type: 'licence', id: 'ISC' },
        right: { type: 'licence', id: 'Apache-2.0' },
      },
    });
    expect(parseExpression('(MIT OR ISC) AND Apache-2.0')).toMatchObject({ type: 'and' });
  });

  it('drops a WITH exception and a trailing plus', () => {
    expect(parseExpression('Apache-2.0 WITH LLVM-exception')).toEqual({
      type: 'licence',
      id: 'Apache-2.0',
    });
    expect(parseExpression('GPL-2.0+')).toEqual({ type: 'licence', id: 'GPL-2.0' });
  });

  it('returns null for text that is not an SPDX expression', () => {
    expect(parseExpression('SEE LICENSE IN LICENSE.md')).toBeNull();
    expect(parseExpression('')).toBeNull();
    expect(parseExpression('(MIT')).toBeNull();
    expect(parseExpression('MIT OR')).toBeNull();
    expect(parseExpression('Custom: https://example.com/licence')).toBeNull();
  });
});

describe('isAllowed', () => {
  it('accepts OSI-approved licences, ignoring case', () => {
    expect(isAllowed('MIT', 'a', osi)).toBe(true);
    expect(isAllowed('mit', 'a', osi)).toBe(true);
    expect(isAllowed('MPL-2.0', 'satori', osi)).toBe(true);
  });

  it('accepts a choice when one side is approved', () => {
    expect(isAllowed('(MIT OR CC0-1.0)', 'a', osi)).toBe(true);
    expect(isAllowed('(WTFPL OR MIT)', 'a', osi)).toBe(true);
  });

  it('needs every part of a conjunction to be approved', () => {
    expect(isAllowed('MIT AND ISC', 'a', osi)).toBe(true);
    expect(isAllowed('MIT AND CC-BY-4.0', 'a', osi)).toBe(false);
  });

  it('accepts CC0-1.0 only for the listed data packages', () => {
    expect(isAllowed('CC0-1.0', 'mdn-data', osi)).toBe(true);
    expect(isAllowed('CC0-1.0', 'some-library', osi)).toBe(false);
  });

  it('refuses unknown, missing and non-SPDX licences', () => {
    expect(isAllowed('Unknown', 'a', osi)).toBe(false);
    expect(isAllowed('', 'a', osi)).toBe(false);
    expect(isAllowed('SEE LICENSE IN LICENSE', 'a', osi)).toBe(false);
    expect(isAllowed('CC-BY-4.0', 'caniuse-lite', osi)).toBe(false);
  });
});
