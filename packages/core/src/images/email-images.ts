// Email images (Build tab, Images, fonts and social cards): 960 px, or the original width when
// narrower; JPEG at quality 80, PNG when the source has transparency, GIF copied unchanged; written
// to `/_astro/email/<h>.<ext>`, where <h> is the first 16 hex characters of the SHA-256 of the
// source bytes followed by the text `|email-960`. Names come from the source bytes, not the encoded
// output, so a later Sharp release cannot change the address of an image in an email already sent.
// Outlook for Windows shows no WebP, hence JPEG or PNG. Output is reused from the cache folder.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { type Metadata } from 'sharp';

const EMAIL_WIDTH = 960;

interface EmailImageFile {
  /** `/_astro/email/<h>.<ext>` */
  path: string;
  width: number;
  height: number;
}

export function emailImageHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).update('|email-960').digest('hex').slice(0, 16);
}

export interface EmailImageWriter {
  /** The email copy of an image's bytes, or null when Sharp can't read them. */
  fromBytes(bytes: Uint8Array): Promise<EmailImageFile | null>;
  /** The email copy of a file under the site's root. */
  fromFile(source: string): Promise<EmailImageFile | null>;
  /** The email copy of a video thumbnail, fetched once and cached. */
  fromUrl(url: string): Promise<EmailImageFile | null>;
  /** How many files were encoded afresh. */
  encoded(): number;
}

export function emailImageWriter(options: {
  root: string;
  dist: string;
  cacheDir: string;
  fetch?: typeof fetch;
}): EmailImageWriter {
  const cache = join(options.cacheDir, 'images');
  const thumbs = join(options.cacheDir, 'thumbnails');
  const out = join(options.dist, '_astro/email');
  const done = new Map<string, Promise<EmailImageFile | null>>();
  const fetcher = options.fetch ?? fetch;
  let encoded = 0;

  const encode = async (bytes: Uint8Array): Promise<EmailImageFile | null> => {
    const hash = emailImageHash(bytes);
    let meta: Metadata;
    try {
      meta = await sharp(bytes).metadata();
    } catch {
      return null;
    }
    // EXIF orientations 5 to 8 turn the image a quarter, so its stored sides swap.
    const turned = (meta.orientation ?? 1) >= 5;
    const fullWidth = turned ? meta.height : meta.width;
    const fullHeight = turned ? meta.width : meta.height;
    mkdirSync(cache, { recursive: true });
    mkdirSync(out, { recursive: true });
    if (meta.format === 'gif') {
      const name = `${hash}.gif`;
      writeFileSync(join(out, name), bytes);
      return { path: `/_astro/email/${name}`, width: fullWidth, height: fullHeight };
    }
    const width = Math.min(EMAIL_WIDTH, fullWidth);
    const height = Math.round((fullHeight * width) / fullWidth);
    let ext = ['jpg', 'png'].find((e) => existsSync(join(cache, `email-${hash}.${e}`)));
    if (ext === undefined) {
      const { isOpaque } = await sharp(bytes).stats();
      ext = isOpaque ? 'jpg' : 'png';
      const pipeline = sharp(bytes).rotate().resize({ width });
      await (
        ext === 'png'
          ? pipeline.png({ compressionLevel: 9 })
          : pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: 80, mozjpeg: true })
      ).toFile(join(cache, `email-${hash}.${ext}`));
      encoded += 1;
    }
    const name = `${hash}.${ext}`;
    copyFileSync(join(cache, `email-${hash}.${ext}`), join(out, name));
    return { path: `/_astro/email/${name}`, width, height };
  };

  const once = (key: string, make: () => Promise<EmailImageFile | null>) => {
    let promise = done.get(key);
    if (promise === undefined) {
      promise = make();
      done.set(key, promise);
    }
    return promise;
  };

  const writer: EmailImageWriter = {
    fromBytes: (bytes) => encode(bytes),
    fromFile: (source) =>
      once(`file:${source}`, async () => {
        const file = join(options.root, source);
        return existsSync(file) ? encode(readFileSync(file)) : null;
      }),
    fromUrl: (url) =>
      once(`url:${url}`, async () => {
        const file = join(thumbs, createHash('sha256').update(url).digest('hex').slice(0, 32));
        if (!existsSync(file)) {
          try {
            const response = await fetcher(url, { signal: AbortSignal.timeout(10_000) });
            if (!response.ok) return null;
            mkdirSync(thumbs, { recursive: true });
            writeFileSync(file, new Uint8Array(await response.arrayBuffer()));
          } catch {
            return null;
          }
        }
        return encode(readFileSync(file));
      }),
    encoded: () => encoded,
  };
  return writer;
}
