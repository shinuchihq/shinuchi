// Example posts for the Design screen (CP-0023; Writer and CMS tab, Design screen). A setting for tall
// covers shows nothing on a site without one, so what the writer's own posts lack is drawn here, from
// plain pictures. They are never saved and no reader sees them.
import { splitBody } from '../../content/body.js';
import { groupFigures } from '../../looks/flow.js';
import { isOpening, shapeOf, type Shape } from '../../looks/opening.js';
import type { SamplePost } from './data.js';

/**
 * What a setting needs on the page to show: a cover of one shape or of any, a group of pictures, or text
 * with no notes in its margin, which leave a long line no room.
 */
export type Need = Exclude<Shape, 'none'> | 'cover' | 'group' | 'plain';

export const hasGroup = (html: string): boolean =>
  html.includes('<shell-figure') &&
  groupFigures(splitBody(html)).some((segment) => segment.type === 'plates');

/** Whether a post shows it. A post that chose its own opening doesn't follow its cover's shape. */
export function shows(post: SamplePost, need: Need): boolean {
  if (need === 'group') return hasGroup(post.html);
  if (need === 'plain') return !post.html.includes('data-footnotes');
  const { cover, composition } = post.data;
  const picture = typeof cover === 'string' ? post.images[cover] : undefined;
  if (picture === undefined || isOpening(composition)) return false;
  return need === 'cover' || shapeOf(picture) === need;
}

/** A plain picture: a sky, a sun and two hills. */
function drawing(width: number, height: number, hue: number) {
  const [w, h] = [String(width), String(height)];
  const at = (x: number, y: number) =>
    `${String(Math.round(x * width))} ${String(Math.round(y * height))}`;
  const hill = (from: number, top: number, to: number, light: number) =>
    `<path fill="hsl(${String(hue)} 24% ${String(light)}%)" d="M0 ${h}L${at(0, from)}Q${at(0.4, top)} ${at(1, to)}L${w} ${h}Z"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path fill="hsl(${String(hue)} 30% 84%)" d="M0 0H${w}V${h}H0Z"/><circle cx="${String(Math.round(width * 0.68))}" cy="${String(Math.round(height * 0.3))}" r="${String(Math.round(Math.min(width, height) * 0.1))}" fill="hsl(${String(hue)} 40% 94%)"/>${hill(0.62, 0.42, 0.7, 64)}${hill(0.86, 0.94, 0.6, 46)}</svg>`;
  return { src: `data:image/svg+xml,${encodeURIComponent(svg)}`, width, height };
}

const COVERS = {
  wide: ['a wide cover', 1600, 900, 205],
  square: ['a square cover', 1200, 1200, 32],
  tall: ['a tall cover', 900, 1350, 150],
} as const;

const WORDS =
  '<p>This post is an example, so that you can see what the setting does. It isn’t on your site, and it is never saved.</p>';
const MORE =
  '<p>Text goes on under it as in any post of yours, at the size, the line length and in the fonts that you choose on the left.</p>';

function example(
  title: string,
  images: SamplePost['images'],
  html: string,
  cover?: string,
): SamplePost {
  return {
    slug: 'example',
    data: {
      id: '',
      title,
      subtitle: 'Not on your site',
      date: '2026-01-15T09:00:00.000Z',
      authors: [],
      tags: [],
      visibility: 'unlisted',
      ...(cover === undefined ? {} : { cover, coverAlt: 'Hills under a pale sky' }),
    },
    html,
    readingMinutes: 1,
    hasMath: false,
    blocks: [],
    events: [],
    images,
  };
}

/** An example for each thing none of the writer's own posts shows. */
export function examplesFor(posts: readonly SamplePost[]): SamplePost[] {
  const missing = (need: Need) => !posts.some((post) => shows(post, need));
  const covers = (Object.keys(COVERS) as (keyof typeof COVERS)[]).filter(missing).map((shape) => {
    const [name, width, height, hue] = COVERS[shape];
    const path = `./${shape}.svg`;
    return example(`Example: ${name}`, { [path]: drawing(width, height, hue) }, WORDS + MORE, path);
  });
  if (!missing('group')) return covers;
  const pictures = {
    './one.svg': drawing(1200, 800, 205),
    './two.svg': drawing(800, 1000, 32),
    './three.svg': drawing(1000, 1000, 150),
    './four.svg': drawing(1400, 800, 265),
    './five.svg': drawing(1000, 750, 350),
  };
  const group = Object.keys(pictures)
    .map(
      (path) =>
        `<shell-figure src="${path}" alt="Hills under a pale sky" data-line="1"></shell-figure>`,
    )
    .join('\n');
  return [...covers, example('Example: pictures side by side', pictures, WORDS + group + MORE)];
}
