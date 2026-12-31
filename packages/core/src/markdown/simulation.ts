// CP-0007, phase 4: the simulation block. The page holds a still picture; a reader's tap opens the
// writer's own HTML file in a sealed frame (csp/config.ts, FRAME_HEADERS). This file is pure: it
// reads the settings, draws the still and says which file is meant. content/frames.ts reads that
// file, and the build fills in its address once it knows the post is live. Browser-safe: the preview
// uses it too.
import {
  blockSettings,
  el,
  figure,
  image,
  line,
  link,
  paragraph,
  path,
  text,
  type Channel,
  type Node,
  type Picture,
} from './block-kinds.js';
import { INTERACTIVE_LINK } from './compare.js';

export interface SimulationBlock {
  kind: 'simulation';
  /** The self-contained HTML file, as written. */
  file: string;
  still: string;
  description: string;
  /** The frame's height in CSS pixels. */
  height: number;
}

/** What the loader needs of a simulation: its file, and its line in the body for warnings. */
export interface SimulationFact {
  file: string;
  line: number | null;
  /** For a sealed block (CP-0008): the values its document is filled with, as JSON. */
  settings?: string;
}

export const SIMULATION_HEIGHT = { min: 100, max: 2000, usual: 400 } as const;

export function readSimulation(source: string): SimulationBlock | null {
  const raw = blockSettings(source);
  if (raw === null) return null;
  const file = path(raw.file);
  const still = path(raw.still);
  const description = line(raw.description, 300, true);
  const height =
    typeof raw.height === 'string' && /^\d{3,4}$/.test(raw.height.trim()) ? Number(raw.height) : 0;
  if (file === null || still === null || description === null) return null;
  if (height < SIMULATION_HEIGHT.min || height > SIMULATION_HEIGHT.max) return null;
  return { kind: 'simulation', file, still, description, height };
}

export const SIMULATION_UNAVAILABLE = {
  notice: 'This simulation is unavailable.',
  warning: `This simulation could not be drawn. Give it an HTML file, a picture, a description, and a height from ${String(SIMULATION_HEIGHT.min)} to ${String(SIMULATION_HEIGHT.max)}.`,
};

export const FRAMES = '/_shell/frames/';
const START = 'Start the simulation';
const START_SEALED = 'Start';

export interface SimulationContext {
  channel: Channel;
  enabled: boolean;
  line: number | null;
  /** Its place among the post's simulations, which withFrames uses to find it again. */
  index: number;
  /** The post's address, for the link in email and feeds; null when the post isn't live. */
  postUrl: string | null;
}

/** What core draws of a sealed block itself (CP-0008): its picture, and the frame's height. */
export type SealedStill = Pick<SimulationBlock, 'still' | 'description' | 'height'>;

/**
 * The still picture. On the web it is a link the build points at the sealed frame, so it works
 * without JavaScript; simulation.js (cms/browser/start-simulation.ts) opens the frame in its place.
 */
export function drawSimulation(block: SimulationBlock, context: SimulationContext): Node[] {
  const still: Picture = { image: block.still, alt: block.description, caption: '' };
  const { channel, line: at } = context;
  if (channel !== 'web') {
    return [
      figure(still, at),
      ...(context.postUrl === null ? [] : [paragraph(link(context.postUrl, INTERACTIVE_LINK))]),
    ];
  }
  const picture = image(still, at);
  return [
    el('figure', { className: ['shell-block', 'shell-block-simulation'] }, [
      context.enabled
        ? el(
            'a',
            {
              className: ['shell-simulation-start'],
              href: FRAMES,
              dataShellFrame: String(context.index),
              dataHeight: String(block.height),
            },
            [picture, el('span', {}, [text(START)])],
          )
        : picture,
    ]),
  ];
}

// The picture is matched as one whole element: a description may itself hold < and >, never a bare ".
const LINK = new RegExp(
  `<a class="shell-simulation-start" href="${FRAMES}" data-shell-frame="(\\d+)"( data-height="\\d+")>(<shell-img(?: [a-z-]+="[^"]*")*></shell-img>)<span>${START}</span></a>`,
  'g',
);

/**
 * A sealed block (CP-0008): the same picture and frame, but no link. A file opened by its address
 * could send the reader on to another site, so a stranger's file opens only inside the post, where
 * it can't: simulation.js turns the span into a button. Without JavaScript the picture stands alone.
 */
export function drawSealed(name: string, block: SealedStill, context: SimulationContext): Node[] {
  if (context.channel !== 'web')
    return drawSimulation({ kind: 'simulation', file: '', ...block }, context);
  return [
    el('figure', { className: ['shell-block', 'shell-block-simulation'], dataShellKind: name }, [
      el(
        'span',
        {
          className: ['shell-simulation-start'],
          dataShellFrame: String(context.index),
          dataHeight: String(block.height),
        },
        [
          image({ image: block.still, alt: block.description, caption: '' }, context.line),
          el('span', { hidden: true }, [text(START_SEALED)]),
        ],
      ),
    ]),
  ];
}

const SEALED = new RegExp(
  `<span class="shell-simulation-start" data-shell-frame="(\\d+)"( data-height="\\d+")>(<shell-img(?: [a-z-]+="[^"]*")*></shell-img>)<span hidden(?:="")?>${START_SEALED}</span></span>`,
  'g',
);

/**
 * The body with each simulation's link pointing at its frame, or the still alone when it has none:
 * a file that couldn't be used, or a post that isn't live. The stored HTML can't hold the address,
 * as its cache is per body and the address changes with the file's bytes.
 */
export function withFrames(
  html: string,
  simulations: readonly { frame: { hash: string } | null }[],
): string {
  return html
    .replace(LINK, (_all, index: string, height: string, picture: string) => {
      const frame = simulations[Number(index)]?.frame;
      return frame
        ? `<a class="shell-simulation-start" href="${FRAMES}${frame.hash}.html"${height}>${picture}<span>${START}</span></a>`
        : picture;
    })
    .replace(SEALED, (_all, index: string, height: string, picture: string) => {
      const frame = simulations[Number(index)]?.frame;
      return frame
        ? `<span class="shell-simulation-start" data-frame="${FRAMES}${frame.hash}.html"${height}>${picture}<span hidden>${START_SEALED}</span></span>`
        : picture;
    });
}

const POSTS = 'src/content/posts/';

/** Why a file can't be used. The loader puts the post and line before it; the preview shows it too. */
export const FRAME_MESSAGES = {
  notHtml: (src: string) =>
    `the simulation file ${src} is not an HTML file, so only its picture shows. Its name must end in .html`,
  besidePage: (src: string) =>
    `the simulation file ${src} is beside a page, so only its picture shows. Upload a page’s files under Media and use their /media/ address`,
  outside: (src: string) =>
    `the simulation file ${src} is outside the post’s folder, so only its picture shows. Upload it beside the post`,
  missing: (src: string) =>
    `the simulation file ${src} is missing, so only its picture shows. Upload it again or remove the simulation`,
  unreadable: (src: string) =>
    `the simulation file ${src} holds no HTML that can be read, so only its picture shows. Save it as UTF-8 text and upload it again`,
  tooBig: (src: string) =>
    `the simulation file ${src} is over 10 MB, so only its picture shows. Make it smaller`,
  big: (src: string) =>
    `the simulation file ${src} is over 5 MB, so it is slow to start on a phone. Make it smaller if you can`,
  loads: (src: string, address: string) =>
    `the simulation file ${src} loads ${address}, which its sealed frame blocks. Put it inside the file instead`,
} as const;

/**
 * The repository file a simulation names: beside its post or in a folder inside that one, or under
 * /media/. Nothing may climb out with `..`, in any spelling.
 */
export function resolveFrameSrc(
  src: string,
  folder: string | null,
): { file: string } | { problem: string } {
  const outside = { problem: FRAME_MESSAGES.outside(src) };
  let decoded: string;
  try {
    decoded = decodeURI(src);
  } catch {
    decoded = src;
  }
  // A drive, a scheme, a backslash or a character no file name should hold.
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|[\\%]/i.test(decoded)) return outside;
  if (Array.from(decoded).some((c) => c.charCodeAt(0) < 0x20)) return outside;
  if (!/\.html?$/i.test(decoded)) return { problem: FRAME_MESSAGES.notHtml(src) };
  const media = decoded.startsWith('/media/');
  const parts = (media ? decoded.slice('/media/'.length) : decoded.replace(/^\.\//, '')).split('/');
  if (!media && decoded.startsWith('/')) return outside;
  if (!media && folder === null) return { problem: FRAME_MESSAGES.besidePage(src) };
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return outside;
  return { file: `${media ? 'public/media/' : `${POSTS}${folder ?? ''}/`}${parts.join('/')}` };
}
