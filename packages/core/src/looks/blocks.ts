// What a look adds to core's own blocks (CP-0023, Blocks in a look): a date beside each event, and
// opening hours whose days and times line up. Like the notes (flow.ts), it works on the finished
// HTML, so a new look never renders a post again, and a site without a look never comes here.
import type { EventFact } from '../markdown/event.js';

const EVENT = /<section class="shell-block shell-block-event" id="event-([a-z0-9-]+)">/g;
const HOURS = /<ul class="shell-place-hours">[\s\S]*?<\/ul>/g;
const CHANGES = /<div class="shell-place-changes">[\s\S]*?<\/div>/g;

/** The event's first day in its own zone, in the site's language. */
function dateTile(fact: EventFact, language: string): string {
  const start = new Date(fact.start);
  const part = (options: Intl.DateTimeFormatOptions, type: 'month' | 'day') =>
    new Intl.DateTimeFormat(language, { ...options, timeZone: fact.timeZone })
      .formatToParts(start)
      .find((p) => p.type === type)?.value ?? '';
  const month = part({ month: 'short', day: 'numeric' }, 'month');
  const day = part({ day: 'numeric' }, 'day');
  // The card gives the whole date in words, so this one is only for the eye.
  return `<p class="shell-event-date" aria-hidden="true"><span>${month}</span><span>${day}</span></p>`;
}

/** "Monday: 09:00–17:00" as two parts; the colon stays for screen readers and copied text. */
const inColumns = (list: string): string =>
  list.replace(
    /<li>([^<:]+): ([^<]+)<\/li>/g,
    '<li><span>$1<span class="sr-only">: </span></span><span>$2</span></li>',
  );

export const dressBlocks = (html: string, events: readonly EventFact[], language: string): string =>
  html
    .replace(EVENT, (tag, id: string) => {
      const fact = events.find((event) => event.id === id);
      return fact === undefined ? tag : tag + dateTile(fact, language);
    })
    .replace(HOURS, inColumns)
    .replace(CHANGES, inColumns);
