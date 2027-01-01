// Core's blocks under a look (CP-0023, Blocks in a look): what the step adds to the finished HTML.
// The cards are the real ones, so a change to their markup that the step would miss fails here.
import { describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { dressBlocks } from '../src/looks/blocks.js';
import { topLevel } from '../src/looks/flow.js';
import type { EventFact } from '../src/markdown/event.js';
import type { BlockSite, Place } from '../src/markdown/place.js';
import { settle } from '../src/markdown/settle.js';

const HALL: Place = {
  key: 'hall',
  name: 'Town Hall',
  address: '4 River Lane',
  phone: '',
  email: '',
  timezone: 'Europe/London',
  hours: {
    mon: [],
    tue: [
      { opens: '10:00', closes: '14:00' },
      { opens: '18:00', closes: '01:00' },
    ],
    wed: [],
    thu: [],
    fri: [],
    sat: [],
    sun: [],
  },
  exceptions: [{ date: '2030-01-02', label: 'New Year: late', hours: [] }],
};
const SITE: BlockSite = { places: [HALL], timeZone: 'America/New_York', language: 'en-GB' };
/** A body as the page has it by then: settled against the build's time. */
const draw = async (markdown: string) =>
  settle(
    (
      await (
        await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled: true, ...SITE } })
      )(markdown)
    ).html,
    new Date('2029-01-01'),
  );
const FAIR = {
  id: 'fair',
  start: '2030-06-01T02:00:00.000Z',
  timeZone: 'Europe/London',
} as EventFact;
const EVENT =
  '```block event\nid: fair\ntitle: Fair\nstart: 2030-06-01T03:00\nend: 2030-06-01T05:00\n```';

describe('dressBlocks', () => {
  it('puts the day beside an event, hidden from screen readers, which hear the whole date', async () => {
    const html = dressBlocks(await draw(EVENT), [FAIR], 'en-GB');
    expect(html).toContain(
      'id="event-fair"><p class="shell-event-date" aria-hidden="true"><span>Jun</span><span>1</span></p><h2',
    );
    expect(topLevel(html)).not.toBeNull();
  });

  it('takes the day from the event’s own zone, in the site’s language', async () => {
    const html = await draw(EVENT);
    const zone = { ...FAIR, timeZone: 'America/New_York' };
    expect(dressBlocks(html, [zone], 'de')).toContain('<span>Mai</span><span>31</span>');
    expect(dressBlocks(html, [FAIR], 'ja')).toContain('<span>1</span></p>');
  });

  it('parts each day from its hours, and keeps the words as they were', async () => {
    const html = await draw('```block place\nplace: hall\n```');
    const dressed = dressBlocks(html, [], 'en-GB');
    const colon = '<span class="sr-only">: </span></span><span>';
    expect(dressed).toContain(`<li><span>Tuesday${colon}10:00–14:00, 18:00–01:00</span></li>`);
    expect(dressed).toContain(`2 January 2030${colon}Closed (New Year: late)</span></li>`);
    const words = (text: string) => text.replace(/<[^>]*>/g, '');
    expect(words(dressed)).toBe(words(html));
  });

  it('leaves everything else alone', async () => {
    const html = await draw(
      '- Monday: rest\n\n```block details\nitems:\n  - title: A\n    body: B\n```',
    );
    expect(dressBlocks(html, [FAIR], 'en-GB')).toBe(html);
    expect(dressBlocks(await draw(EVENT), [], 'en-GB')).toBe(await draw(EVENT));
  });
});
