// Which file a body image's src names (Build tab, Images, fonts and social cards; Build errors and
// warnings). The loader's checks, the web page, the feed, the email and the CMS preview all ask this
// one module, so the same src never means two things. Pure, with no Node imports: the preview runs
// it in the browser.
import { IMAGE_MESSAGES } from '../content/image-messages.js';

/** Every image a body, a cover or /media/ may hold; covers leave out SVG (content/schemas.ts). */
export const IMAGE_EXTENSIONS = [
  '.webp',
  '.jpg',
  '.jpeg',
  '.png',
  '.avif',
  '.gif',
  '.svg',
] as const;
/** The images that get WebP variants; GIF and SVG are served as they are. */
export const RASTER_EXTENSIONS = ['.webp', '.jpg', '.jpeg', '.png', '.avif'] as const;

export type ImageSrc =
  /** On another site: shown as a link, never loaded (§3.3). */
  | { kind: 'external'; href: string }
  /** Under public/media/: the decoded URL path, such as /media/team photo.jpg. */
  | { kind: 'media'; path: string }
  /** Beside a post: its key in virtual:shell/post-images, such as /src/content/posts/why/a.png. */
  | { kind: 'beside'; key: string }
  /** Never servable: the build stops with this message. */
  | { kind: 'invalid'; message: string };

/** `./photo.webp` or `photo.webp` → `photo.webp` (the CMS leaves out the ./). */
export function normalizeRelative(path: string): string {
  return path.replace(/^\.\//, '');
}

/**
 * The file a src names: without its query or fragment, then decoded. A broken escape, such as the
 * % in 100%.png, names the file as written.
 */
export function filePath(src: string): string {
  const bare = src.split(/[?#]/, 1)[0] ?? src;
  try {
    return decodeURI(bare);
  } catch {
    return bare;
  }
}

/** Whether a path ends in one of `extensions`, in any case. */
function hasExtension(path: string, extensions: readonly string[]): boolean {
  const lower = filePath(path).toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

/** A slash-separated path with its `.` and `..` segments applied; null when it climbs above the top. */
function normalize(path: string): string | null {
  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.pop() === undefined) return null;
    } else out.push(segment);
  }
  return out.join('/');
}

const POSTS = 'src/content/posts/';

/**
 * What a body image's src names. `folder` is the post's folder under src/content/posts/, or null
 * for a page, whose only images are under /media/.
 */
export function resolveImageSrc(src: string, folder: string | null): ImageSrc {
  if (/^(?:https?:)?\/\//i.test(src)) return { kind: 'external', href: src };
  if (!hasExtension(src, IMAGE_EXTENSIONS))
    return { kind: 'invalid', message: IMAGE_MESSAGES.unsupported(src) };
  if (src.startsWith('/media/')) return { kind: 'media', path: filePath(src) };
  if (folder === null) return { kind: 'invalid', message: IMAGE_MESSAGES.besidePage(src) };
  const file = normalize(`${POSTS}${folder}/${normalizeRelative(filePath(src))}`);
  if (file === null || !file.startsWith(POSTS))
    return { kind: 'invalid', message: IMAGE_MESSAGES.outside(src) };
  return { kind: 'beside', key: `/${file}` };
}
