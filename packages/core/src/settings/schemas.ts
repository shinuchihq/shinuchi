// The seven settings files in src/settings/ (Interfaces tab, Settings schemas; §7.5). A missing
// optional key takes its default; an invalid value fails the build with a plain-language message.
import { z } from 'astro/zod';
import { isKnownTimeZone, parseDateTimeText } from '../content/dates.js';
import {
  DAYS,
  isDate,
  PLACE_KEY,
  PLACE_LIMITS,
  spansProblem,
  weekProblem,
  type Day,
} from '../markdown/place.js';
import { POST_ID, SLUG, SLUG_RULE } from '../content/slugs.js';
import { FEATURED_STYLES, HOME_POST_CAP, POSTS_STYLES, postsAskedFor } from '../layout/home.js';

const lengthOf = (input: unknown): string =>
  typeof input === 'string' ? input.length.toLocaleString('en') : '?';

export const text = (max: number, min = 0) =>
  z
    .string({ error: 'expected text' })
    .min(min, { error: 'is empty; write at least one character' })
    .max(max, {
      error: (iss) => `at most ${String(max)} characters; this one has ${lengthOf(iss.input)}`,
    });

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (fallback: string) =>
  z.string().regex(HEX, { error: 'expected a hex colour such as #b4232c' }).default(fallback);

const email = z.email({ error: 'expected an email address such as name@example.com' });
const optionalEmail = z.union([z.literal(''), email], {
  error: 'expected an email address such as name@example.com, or nothing',
});

function isHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      (value === url.origin || value === `${url.origin}/`) &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const httpsUrl = z.string().refine(isHttpsUrl, { error: 'expected an https:// address' });
const pathOrHttps = z
  .string()
  .refine((v) => (v.startsWith('/') && !v.startsWith('//')) || isHttpsUrl(v), {
    error: 'expected a path starting with / or an https:// address',
  });

const link = z.looseObject({ label: text(40, 1), url: httpsUrl });
const navItem = z.looseObject({ label: text(40, 1), url: pathOrHttps });

const mediaPath = z.string().refine((v) => v.startsWith('/media/'), {
  error: 'expected an image under /media/, such as /media/logo.png',
});

const dateTime = z.string().refine((v) => parseDateTimeText(v).ok, {
  error: (iss) => `${JSON.stringify(iss.input)} is not a date. Use the form 2026-11-02T09:00`,
});

/** design.json → theme, for Shinuchi's own look. */
export const DEFAULT_THEME = 'default';

export const DEFAULT_PALETTES = {
  light: {
    background: '#fbfaf7',
    text: '#1c1b19',
    muted: '#4f4b45',
    accent: '#b4232c',
    border: '#8a847b',
  },
  dark: {
    background: '#151413',
    text: '#ecebe6',
    muted: '#b8b3aa',
    accent: '#ff8f84',
    border: '#77726a',
  },
} as const;

const palette = (fallback: (typeof DEFAULT_PALETTES)['light' | 'dark']) =>
  z
    .looseObject({
      background: hex(fallback.background),
      text: hex(fallback.text),
      muted: hex(fallback.muted),
      accent: hex(fallback.accent),
      border: hex(fallback.border),
    })
    .prefault({});

const WEIGHT = /^[1-9]00$/;
const VARIABLE_RANGE = /^[1-9]00 [1-9]00$/;
const fontChoice = z
  .looseObject({
    family: text(100, 1),
    provider: z.enum(['fontsource', 'google'], { error: 'expected fontsource or google' }),
    weights: z
      .array(
        z.string().refine((w) => WEIGHT.test(w) || VARIABLE_RANGE.test(w), {
          error: 'expected a weight from 100 to 900, such as 400, or a range such as "200 900"',
        }),
      )
      .min(1, { error: 'list at least one weight, such as 400' }),
    styles: z
      .array(z.enum(['normal', 'italic'], { error: 'expected normal or italic' }))
      .min(1, { error: 'list at least one style, such as normal' }),
  })
  .nullable()
  .default(null);

export const siteSchema = z
  .looseObject({
    title: text(100, 1).default('My site'),
    tagline: text(200).default(''),
    url: z
      .string()
      .refine(isHttpsOrigin, {
        error:
          'expected the https:// address of the site with no path, such as https://example.com',
      })
      .transform((v) => v.replace(/\/$/, ''))
      .default('https://example.com'),
    language: z
      .string()
      .refine(
        (v) => {
          try {
            return Intl.getCanonicalLocales(v).length === 1;
          } catch {
            return false;
          }
        },
        { error: 'expected a language tag such as en, en-IN or hi' },
      )
      .default('en'),
    // CP-0002: any zone the runtime can format in, rather than Intl.supportedValuesOf('timeZone'),
    // which in Node 24 lists neither UTC (the default) nor Asia/Kolkata.
    timezone: z
      .string()
      .refine(isKnownTimeZone, {
        error: 'expected a time zone name such as Asia/Kolkata, Europe/London or UTC',
      })
      .default('UTC'),
    author: z.string().regex(SLUG, { error: 'expected an author key such as me' }).default('me'),
    logo: mediaPath.optional(),
    favicon: z
      .string()
      .refine((v) => v.startsWith('/') && !v.startsWith('//'), {
        error: 'expected the path of a file in public/, such as /favicon.svg',
      })
      .default('/favicon.svg'),
    social: z.array(link).max(10, { error: 'at most 10 links' }).default([]),
    footerNote: text(300).default(''),
    postalAddress: text(300).default(''),
    contactEmail: optionalEmail.default(''),
  })
  .prefault({});

export const designSchema = z
  .looseObject({
    // CP-0001. Any text is accepted: a name nobody installed is a warning (theme/choose.ts).
    theme: z
      .string({ error: 'expected the name of an installed theme, or default' })
      .default(DEFAULT_THEME),
    colors: z
      .looseObject({ light: palette(DEFAULT_PALETTES.light), dark: palette(DEFAULT_PALETTES.dark) })
      .prefault({}),
    fonts: z.looseObject({ body: fontChoice, heading: fontChoice }).prefault({}),
    scale: z
      .enum(['small', 'medium', 'large'], { error: 'expected small, medium or large' })
      .default('medium'),
    measure: z
      .number({ error: 'expected a whole number from 50 to 90' })
      .int({ error: 'expected a whole number from 50 to 90' })
      .min(50, { error: 'expected a whole number from 50 to 90' })
      .max(90, { error: 'expected a whole number from 50 to 90' })
      .default(68),
    homeLayout: z
      .enum(['list', 'cards', 'minimal'], { error: 'expected list, cards or minimal' })
      .default('list'),
    postWidth: z.enum(['narrow', 'wide'], { error: 'expected narrow or wide' }).default('narrow'),
    radius: z
      .number({ error: 'expected a whole number from 0 to 16' })
      .int({ error: 'expected a whole number from 0 to 16' })
      .min(0, { error: 'expected a whole number from 0 to 16' })
      .max(16, { error: 'expected a whole number from 0 to 16' })
      .default(4),
  })
  .prefault({});

export const navigationSchema = z
  .looseObject({
    header: z
      .array(navItem)
      .max(8, { error: 'at most 8 links' })
      .default([
        { label: 'Archive', url: '/archive/' },
        { label: 'Subscribe', url: '/subscribe/' },
      ]),
    footer: z
      .array(navItem)
      .max(12, { error: 'at most 12 links' })
      .default([
        { label: 'Privacy', url: '/privacy/' },
        { label: 'RSS', url: '/feed.xml' },
      ]),
  })
  .prefault({});

const DEFAULT_CONSENT_NOTICE =
  "We'll use your email address only to send you new posts from {site}. We keep your address, when and where you signed up, and your confirmation. You can leave at any time with the link in every email, and ask for your data to be erased by writing to {contact}. If you're in India, you can also complain to the Data Protection Board of India.";

const newsletterSchema = z
  .looseObject({
    enabled: z.boolean({ error: 'expected true or false' }).default(false),
    provider: z.enum(['resend', 'kit'], { error: 'expected resend or kit' }).default('resend'),
    fromName: text(100).default(''),
    fromEmail: optionalEmail.default(''),
    replyTo: optionalEmail.default(''),
    defaultSend: z.boolean({ error: 'expected true or false' }).default(true),
    testTo: optionalEmail.default(''),
    consentNotice: text(2000, 1).default(DEFAULT_CONSENT_NOTICE),
    // CP-0010: the subscribe box's own words, at the end of posts and on the subscribe page.
    subscribe: z
      .looseObject({ heading: text(100).default(''), text: text(300).default('') })
      .prefault({}),
    welcome: z
      .looseObject({
        enabled: z.boolean({ error: 'expected true or false' }).default(false),
        subject: text(150).default('Welcome to {site}'),
        body: text(5000).default(''),
      })
      .prefault({}),
    startedAt: dateTime.nullable().default(null),
    maxConfirmationsPerDay: z
      .number({ error: 'expected a whole number from 1 to 1,000' })
      .int({ error: 'expected a whole number from 1 to 1,000' })
      .min(1, { error: 'expected a whole number from 1 to 1,000' })
      .max(1000, { error: 'expected a whole number from 1 to 1,000' })
      .default(90),
    providerOptions: z
      .looseObject({
        resend: z.looseObject({ segmentId: z.string().default('') }).prefault({}),
        kit: z
          .looseObject({ formId: z.string().default(''), testTagId: z.string().default('') })
          .prefault({}),
      })
      .prefault({}),
  })
  .prefault({});

const signal = (fallback: 'yes' | 'no' | 'omit') =>
  z.enum(['yes', 'no', 'omit'], { error: 'expected yes, no or omit' }).default(fallback);

// CP-0007: saved places, which every place block and the home page's LocalBusiness JSON-LD draw.
const span = z.looseObject({ opens: z.string(), closes: z.string() });
const spans = z
  .array(span)
  .default([])
  .superRefine((value, ctx) => {
    const problem = spansProblem(value);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
  });
const PHONE = /^\+?[0-9 ().-]{3,30}$/;
const place = z.looseObject({
  key: z.string().regex(PLACE_KEY, {
    error: 'expected a short name of lowercase letters, digits and single hyphens, such as hall',
  }),
  name: text(100, 1),
  address: text(300, 1),
  phone: z
    .string()
    .refine((v) => v === '' || (PHONE.test(v) && (v.match(/\d/g) ?? []).length >= 3), {
      error: 'expected a phone number such as +44 20 7946 0000, or nothing',
    })
    .default(''),
  email: optionalEmail.default(''),
  timezone: z
    .string()
    .refine((v) => v === '' || isKnownTimeZone(v), {
      error: 'expected a time zone such as Europe/London, or nothing for the site’s',
    })
    .default(''),
  hours: z
    .looseObject(Object.fromEntries(DAYS.map((day) => [day, spans])) as Record<Day, typeof spans>)
    .prefault({})
    .superRefine((value, ctx) => {
      const problem = weekProblem(value);
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
    }),
  exceptions: z
    .array(
      z.looseObject({
        date: z.string().refine(isDate, { error: 'expected a date such as 2027-01-02' }),
        label: text(60).default(''),
        hours: spans,
      }),
    )
    .max(PLACE_LIMITS.exceptions, {
      error: `at most ${String(PLACE_LIMITS.exceptions)} dated changes`,
    })
    .default([])
    .superRefine((value, ctx) => {
      const dates = value.map((e) => e.date);
      const repeated = dates.find((d, i) => dates.indexOf(d) !== i);
      if (repeated !== undefined)
        ctx.addIssue({ code: 'custom', message: `${repeated} is listed twice; keep one` });
    }),
});

const featuresSchema = z
  .looseObject({
    blocks: z
      .looseObject({
        enabled: z.boolean({ error: 'expected true or false' }).default(false),
        places: z
          .array(place)
          .max(PLACE_LIMITS.places, { error: `at most ${String(PLACE_LIMITS.places)} places` })
          .default([])
          .superRefine((value, ctx) => {
            const keys = value.map((p) => p.key);
            const repeated = keys.find((k, i) => keys.indexOf(k) !== i);
            if (repeated !== undefined)
              ctx.addIssue({
                code: 'custom',
                message: `two places use the short name ${repeated}; give each its own`,
              });
          }),
      })
      .prefault({}),
    math: z.boolean({ error: 'expected true or false' }).default(false),
    contentSignals: z
      .looseObject({ search: signal('yes'), aiInput: signal('omit'), aiTrain: signal('no') })
      .prefault({}),
    frameOrigins: z
      .array(
        z
          .string()
          .refine(isHttpsOrigin, {
            error: 'expected an https:// origin such as https://www.youtube-nocookie.com',
          })
          .transform((v) => v.replace(/\/$/, '')),
      )
      .default([]),
  })
  .prefault({});

const REDIRECT_FROM = /^\/[^\s]*$/;
/** _redirects splits a line at spaces, and a browser can't decode a % that starts no escape. */
const BAD_PERCENT = /%(?![0-9a-f]{2})/i;
const PERCENT_ERROR = 'a % must start an escape such as %20; write a % sign as %25';
export const redirectsSchema = z
  .looseObject({
    rules: z
      .array(
        z.looseObject({
          from: z
            .string()
            .regex(REDIRECT_FROM, {
              error: 'expected a path starting with /, such as /old-name/',
            })
            .refine((v) => !BAD_PERCENT.test(v), { error: PERCENT_ERROR }),
          to: pathOrHttps
            .refine((v) => !/\s/.test(v), {
              error: 'expected no spaces; write a space in an address as %20',
            })
            .refine((v) => !BAD_PERCENT.test(v), { error: PERCENT_ERROR }),
          status: z
            .union([z.literal(301), z.literal(302)], { error: 'expected 301 or 302' })
            .default(301),
        }),
      )
      .default([]),
  })
  .prefault({});

// layout.json (CP-0009, D39; §7.5): the home page's sections, in order. Optional: without it, or with
// no sections, the home page follows design.json → homeLayout as it always has.

const TAG_SOURCE = new RegExp(`^tag:${SLUG_RULE}$`);
const whole = (min: number, max: number, fallback: number) => {
  const message = `expected a whole number from ${String(min)} to ${String(max)}`;
  return z
    .number({ error: message })
    .int({ error: message })
    .min(min, { error: message })
    .max(max, { error: message })
    .default(fallback);
};

const introSection = z.looseObject({ type: z.literal('intro'), note: text(500).default('') });
const featuredSection = z.looseObject({
  type: z.literal('featured'),
  post: z
    .string({ error: 'expected latest, tag: and a tag such as tag:essays, or a post ID' })
    .refine((v) => v === 'latest' || TAG_SOURCE.test(v) || POST_ID.test(v), {
      error: 'expected latest, tag: and a tag such as tag:essays, or a post ID',
    })
    .default('latest'),
  style: z.enum(FEATURED_STYLES, { error: 'expected side, stacked or overlay' }).default('side'),
});
const postsSection = z.looseObject({
  type: z.literal('posts'),
  from: z
    .string({ error: 'expected latest, or tag: and a tag such as tag:essays' })
    .refine((v) => v === 'latest' || TAG_SOURCE.test(v), {
      error: 'expected latest, or tag: and a tag such as tag:essays',
    })
    .default('latest'),
  style: z
    .enum(POSTS_STYLES, { error: 'expected list, cards, compact or minimal' })
    .default('list'),
  count: whole(1, HOME_POST_CAP, 10),
  heading: text(100).default(''),
  more: z.boolean({ error: 'expected true or false' }).default(true),
});
const subscribeSection = z.looseObject({
  type: z.literal('subscribe'),
  heading: text(100).default(''),
  text: text(300).default(''),
});
const tagsSection = z.looseObject({
  type: z.literal('tags'),
  heading: text(100).default(''),
  tags: z
    .array(z.string().regex(SLUG, { error: 'expected a tag such as essays' }))
    .max(50, { error: 'at most 50 tags' })
    .default([]),
});
const textSection = z.looseObject({ type: z.literal('text'), note: text(1000, 1) });

export const homeSection = z.discriminatedUnion(
  'type',
  [introSection, featuredSection, postsSection, subscribeSection, tagsSection, textSection],
  { error: 'expected a type: intro, featured, posts, subscribe, tags or text' },
);

export const layoutSchema = z
  .looseObject({
    home: z
      .array(homeSection)
      .max(20, { error: 'at most 20 sections' })
      .default([])
      .refine((home) => postsAskedFor(home) <= HOME_POST_CAP, {
        error: (iss) =>
          `the sections show ${String(postsAskedFor(iss.input as { type: string }[]))} posts in all; at most ${String(HOME_POST_CAP)}, so the home page stays within its size budget. Lower a count, or remove a section`,
      }),
  })
  .prefault({});

export type HomeSection = z.output<typeof homeSection>;
/** A section as layout.json may write it, with defaults left out. */
export type HomeSectionInput = z.input<typeof homeSection>;

export const settingsSchemas = {
  site: siteSchema,
  design: designSchema,
  navigation: navigationSchema,
  newsletter: newsletterSchema,
  features: featuresSchema,
  redirects: redirectsSchema,
  layout: layoutSchema,
} as const;

/** Files a site may leave out without a warning: everything in them has a meaning when absent. */
export const OPTIONAL_SETTINGS: readonly SettingsName[] = ['layout'];

export type SettingsName = keyof typeof settingsSchemas;
export const SETTINGS_NAMES = Object.keys(settingsSchemas) as SettingsName[];

export interface Settings {
  site: z.output<typeof siteSchema>;
  design: z.output<typeof designSchema>;
  navigation: z.output<typeof navigationSchema>;
  newsletter: z.output<typeof newsletterSchema>;
  features: z.output<typeof featuresSchema>;
  redirects: z.output<typeof redirectsSchema>;
  layout: z.output<typeof layoutSchema>;
}
