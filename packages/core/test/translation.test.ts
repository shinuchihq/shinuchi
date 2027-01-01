// A post's `translation` (CP-0023): what the field may say, and what a hidden translation leaves.
import { describe, expect, it } from 'vitest';
import { readTranslation } from '../src/content/translation.js';
import { withTranslation } from '../src/markdown/translation.js';

const POEM = [
  'Before.',
  '',
  '> El mar dobla  ',
  '> la carta.',
  '>',
  '> The sea folds  ',
  '> the letter.',
  '',
  '> One paragraph.',
  '',
  '```md',
  '> In code',
  '>',
  '> stays',
  '```',
  '',
  '- item',
  '',
  '  > Inside',
  '  >',
  '  > a list',
].join('\n');

describe('translation', () => {
  it('reads each choice, and the language of the original', () => {
    expect(readTranslation(undefined)).toEqual({ translation: null, warning: null });
    expect(readTranslation({ show: 'beside', from: 'ES' })).toEqual({
      translation: { show: 'beside', from: 'es' },
      warning: null,
    });
    expect(readTranslation({ show: 'stacked' }).translation).toEqual({
      show: 'stacked',
      from: null,
    });
  });

  it('warns about what it does not know, and never stops a build', () => {
    for (const value of ['beside', 7, ['es', 'en'], { show: 'left' }, {}]) {
      const { translation, warning } = readTranslation(value);
      expect(translation).toBeNull();
      expect(warning).toContain('expected beside, stacked, hidden');
    }
    expect(readTranslation({ show: 'beside', from: '"><b>' })).toMatchObject({
      translation: { show: 'beside', from: null },
      warning: expect.stringContaining('language code') as string,
    });
  });

  it('takes a hidden translation out of the text, and moves no line', async () => {
    const { body, warning } = await withTranslation(POEM, { show: 'hidden' });
    expect(warning).toBeNull();
    expect(body).toContain('la carta.');
    expect(body).not.toContain('The sea folds');
    expect(body).not.toContain('the letter.');
    expect(body.split('\n')).toHaveLength(POEM.split('\n').length);
    // Only quotations of the post itself: not code, not a list's.
    expect(body.slice(body.indexOf('> One'))).toBe(POEM.slice(POEM.indexOf('> One')));
  });

  it('changes no text otherwise, and says when nothing would match', async () => {
    for (const value of [undefined, { show: 'beside' }, { show: 'stacked' }])
      expect(await withTranslation(POEM, value)).toEqual({ body: POEM, warning: null });
    const none = await withTranslation('> One.', { show: 'hidden' });
    expect(none.body).toBe('> One.');
    expect(none.warning).toContain('exactly two paragraphs');
  });
});
