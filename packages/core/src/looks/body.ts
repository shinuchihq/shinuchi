// Everything a look does to a post's finished HTML, in order (CP-0023). The build and the editor's
// preview both call this, so they can't differ.
import { readTranslation } from '../content/translation.js';
import type { EventFact } from '../markdown/event.js';
import { dressBlocks } from './blocks.js';
import { isRtl, moveNotes, pairTranslations } from './flow.js';
import type { Look } from './looks.js';

export interface LookBody {
  html: string;
  /** Some notes sit in the margin. */
  margin: boolean;
  /** Its text reads from right to left. */
  rtl: boolean;
}

export function lookBody(
  html: string,
  from: {
    look: Look;
    events: readonly EventFact[];
    language: string;
    /** The post's own `translation`. */
    translation: unknown;
  },
): LookBody {
  const { translation } = readTranslation(from.translation);
  const dressed = pairTranslations(dressBlocks(html, from.events, from.language), translation);
  return { ...moveNotes(dressed, from.look.measure), rtl: isRtl(dressed) };
}
