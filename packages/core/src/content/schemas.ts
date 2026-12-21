// Content schemas (Interfaces tab, Content schemas). Unknown keys are kept, so forks can add fields.
// Cross-file rules (authors exist, slugs are unique, the cover exists) are checked by the loader.
import { z } from 'astro/zod';
import { isHttpsUrl } from '../settings/schemas.js';
import { parseDateTimeText } from './dates.js';
import { IMAGE_EXTENSIONS, normalizeRelative } from '../images/image-src.js';
import { POST_ID, RESERVED_SLUGS, SLUG, SLUG_MAX, TAG_MAX } from './slugs.js';

const lengthOf = (input: unknown): string =>
  typeof input === 'string' ? input.length.toLocaleString('en') : '?';

const required = (expected: string) => (iss: { input: unknown }) =>
  iss.input === undefined ? 'is required' : expected;

const text = (max: number, min = 0) =>
  z
    .string({ error: required('expected text') })
    .min(min, { error: 'is empty; write at least one character' })
    .max(max, {
      error: (iss) => `at most ${String(max)} characters; this one has ${lengthOf(iss.input)}`,
    });

const dateTime = z
  .string({ error: required('expected a date such as 2026-11-02T09:00') })
  .refine((v) => parseDateTimeText(v).ok, {
    error: (iss) => `${JSON.stringify(iss.input)} is not a date. Use the form 2026-11-02T09:00`,
  });

const slug = (what: string) =>
  z
    .string({ error: required(`expected a ${what} such as why-i-left`) })
    .max(SLUG_MAX, { error: `a ${what} has at most ${String(SLUG_MAX)} characters` })
    .regex(SLUG, {
      error: (iss) =>
        `${JSON.stringify(iss.input)} may use only a–z, 0–9 and single hyphens, such as why-i-left`,
    });

const urlSlug = slug('slug').refine((v) => !RESERVED_SLUGS.has(v), {
  error: (iss) =>
    `${JSON.stringify(iss.input)} is reserved for the site's own pages. Choose another slug`,
});

const httpsUrl = z.string().refine(isHttpsUrl, { error: 'expected an absolute https:// address' });
const bool = z.boolean({ error: 'expected true or false' });

/** A cover is any body image but SVG, which social cards and email can't show. */
const COVER_EXTENSIONS = IMAGE_EXTENSIONS.filter((ext) => ext !== '.svg');

export const postSchema = z
  .looseObject({
    id: z
      .string({ error: required('expected an id of 26 lowercase letters and digits') })
      .regex(POST_ID, {
        error: 'expected 26 lowercase letters and digits, as the CMS writes it',
      }),
    title: text(200, 1),
    subtitle: text(300).optional(),
    date: dateTime,
    updated: dateTime.optional(),
    draft: bool.default(false),
    visibility: z
      .enum(['public', 'unlisted'], { error: 'expected public or unlisted' })
      .default('public'),
    authors: z.array(slug('author key')).min(1, { error: 'list at least one author' }).optional(),
    tags: z
      .array(
        slug('tag').refine((v) => v.length <= TAG_MAX, {
          error: `a tag has at most ${String(TAG_MAX)} characters`,
        }),
      )
      .max(20, { error: 'at most 20 tags' })
      .default([])
      .transform((tags) => [...new Set(tags)]),
    description: text(300).optional(),
    cover: z
      .string({ error: 'expected the name of an image beside index.md, such as ./photo.webp' })
      .transform(normalizeRelative)
      .refine((v) => v !== '' && !v.includes('/') && !v.includes('\\'), {
        error: 'expected the name of an image beside index.md, such as ./photo.webp',
      })
      .refine((v) => COVER_EXTENSIONS.some((ext) => v.toLowerCase().endsWith(ext)), {
        error: 'expected a WebP, JPEG, PNG, AVIF or GIF image',
      })
      .optional(),
    coverAlt: text(300, 1).optional(),
    slug: urlSlug.optional(),
    aliases: z.array(urlSlug).default([]),
    canonical: httpsUrl.optional(),
    email: z
      .looseObject({
        send: bool.default(false),
        subject: text(150).optional(),
        preheader: text(150).optional(),
        test: bool.default(false),
      })
      .prefault({}),
    import: z
      .looseObject({
        source: z.enum(['substack', 'wordpress', 'ghost'], {
          error: 'expected substack, wordpress or ghost',
        }),
        id: z.string().optional(),
        url: httpsUrl.optional(),
      })
      .optional(),
  })
  .superRefine((post, ctx) => {
    if (post.cover !== undefined && post.coverAlt === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['coverAlt'],
        message: 'required when cover is set. Describe the image in a sentence',
      });
    }
  });

export const pageSchema = z.looseObject({
  title: text(200, 1),
  description: text(300).optional(),
  draft: bool.default(false),
  slug: urlSlug.optional(),
  layout: z
    .enum(['default', 'wide', 'bare'], { error: 'expected default, wide or bare' })
    .default('default'),
});

export const authorSchema = z.looseObject({
  name: text(100, 1),
  bio: text(500).optional(),
  avatar: z
    .string()
    .refine((v) => v.startsWith('/media/'), {
      error: 'expected an image under /media/, such as /media/me.jpg',
    })
    .optional(),
  // CP-0011: a banner, and switches for the photo and banner, which show defaults when on and empty.
  banner: z
    .string()
    .refine((v) => v.startsWith('/media/'), {
      error: 'expected an image under /media/, such as /media/banner.jpg',
    })
    .optional(),
  showPhoto: bool.default(true),
  showBanner: bool.default(true),
  links: z
    .array(z.looseObject({ label: text(40, 1), url: httpsUrl }))
    .max(10, { error: 'at most 10 links' })
    .default([]),
});

// A tag's optional entry, src/content/tags/<slug>.json (CP-0009, §7.1): its display name, a note, the
// order its page lists posts in, and a cover. A tag without one works as before.
export const tagSchema = z
  .looseObject({
    title: text(100, 1),
    description: text(500).optional(),
    order: z.enum(['newest', 'oldest'], { error: 'expected newest or oldest' }).default('newest'),
    cover: z
      .string()
      .refine((v) => v.startsWith('/media/'), {
        error: 'expected an image under /media/, such as /media/series.jpg',
      })
      .optional(),
    coverAlt: text(300, 1).optional(),
  })
  .superRefine((tag, ctx) => {
    if (tag.cover !== undefined && tag.coverAlt === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['coverAlt'],
        message: 'required when cover is set. Describe the image in a sentence',
      });
    }
  });

export type PostFrontMatter = z.output<typeof postSchema>;
export type PageFrontMatter = z.output<typeof pageSchema>;
export type AuthorData = z.output<typeof authorSchema>;
export type TagData = z.output<typeof tagSchema>;
