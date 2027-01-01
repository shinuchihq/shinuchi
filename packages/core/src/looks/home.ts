// The home page of a look (CP-0023): layout.json's sections in their order, with the lead post and
// the list after it side by side where the look asks for that. Pure: the editor's preview shares it.
import type { ResolvedSection } from '../layout/resolve.js';
import type { Look } from './looks.js';

type Section<P> = ResolvedSection<P>;
type Of<P, T extends Section<P>['type']> = Extract<Section<P>, { type: T }>;

export type HomeRow<P> =
  | { type: 'beside'; index: number; lead: Of<P, 'featured'>; posts: Of<P, 'posts'> }
  | { type: 'one'; index: number; section: Section<P> };

/** Only a list straight after the lead sits beside it; a story on its own keeps the full width. */
export function homeRows<P>(sections: readonly Section<P>[], look: Look): HomeRow<P>[] {
  const out: HomeRow<P>[] = [];
  for (let index = 0; index < sections.length; index++) {
    const section = sections[index] as Section<P>;
    const next = sections[index + 1];
    if (look.posts === 'beside' && section.type === 'featured' && next?.type === 'posts') {
      out.push({ type: 'beside', index, lead: section, posts: next });
      index++;
    } else out.push({ type: 'one', index, section });
  }
  return out;
}

/** The posts two by two, as `spreads` lays them out. */
export function inPairs<T>(items: readonly T[]): T[][] {
  return items.flatMap((_, n) => (n % 2 === 0 ? [items.slice(n, n + 2)] : []));
}
