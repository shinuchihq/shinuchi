// A post's or page's `translation` (CP-0023, Poems and passages with a translation): how it shows a
// quotation of exactly two paragraphs, the original and then its translation. Pure: the editor's
// preview reads it too.
export const TRANSLATION_SHOWS = ['beside', 'stacked', 'hidden'] as const;

export interface Translation {
  show: (typeof TRANSLATION_SHOWS)[number];
  /** The original's language, for screen readers, hyphenation and fonts. */
  from: string | null;
}

/** Reads the field. A value it doesn't know is a warning, and the quotations stay as they are. */
export function readTranslation(value: unknown): {
  translation: Translation | null;
  warning: string | null;
} {
  const none = (warning: string | null) => ({ translation: null, warning });
  if (value === undefined || value === null) return none(null);
  const { show, from } = (typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const known = TRANSLATION_SHOWS.find((choice) => choice === show);
  if (known === undefined)
    return none(
      `translation → show: expected ${TRANSLATION_SHOWS.join(', ')}, so quotations stay as they are`,
    );
  const language = languageTag(from);
  return {
    translation: { show: known, from: language },
    warning:
      language === null && from !== undefined && from !== null
        ? `translation → from: ${JSON.stringify(from)} isn't a language code such as es, so the original's language isn't marked`
        : null,
  };
}

function languageTag(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    return Intl.getCanonicalLocales(value)[0] ?? null;
  } catch {
    return null;
  }
}
