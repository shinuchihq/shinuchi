// /_shell/events/<id>.ics (CP-0007, §8.1; Build tab, Pages): an event's calendar file, one for each
// event of a live post or page while Post blocks are on, whose id no older entry uses (loader.ts).
// A draft's events get none. robots.txt and _headers keep /_shell/ out of search engines.
import { calendarFiles } from '@shinuchi/core/internal';

export async function getStaticPaths() {
  return (await calendarFiles()).map((file) => ({
    params: { id: file.id },
    props: { body: file.body },
  }));
}

export function GET({ props }: { props: { body: string } }): Response {
  return new Response(props.body, { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } });
}
