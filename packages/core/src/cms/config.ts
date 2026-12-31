// The generated /admin/config.yml (Writer and CMS tab, Generated CMS configuration; §9.2). It is
// built from the same limits as the content and settings schemas, so the editor and the build
// never disagree; test/cms-config.test.ts walks the Zod schemas to keep the two in step.
import { stringify } from 'yaml';
import { isKnownTimeZone } from '../content/dates.js';
import { POST_ID, RESERVED_SLUGS, SLUG_MAX, SLUG_RULE, TAG_MAX } from '../content/slugs.js';
import { PRESET_LABELS, PRESET_NAMES } from '../layout/presets.js';
import { HOME_POST_CAP } from '../layout/home.js';
import { DAYS, PLACE_KEY, PLACE_LIMITS } from '../markdown/place.js';
import { DEFAULT_THEME, type Settings } from '../settings/schemas.js';
import { chooseTheme, type Themes } from '../theme/choose.js';
import type { CmsConfig, Field, ShellModule, ThemeDefaults } from '../types.js';

export interface CmsConfigInput {
  settings: Settings;
  repo: string | null;
  branch: string | null;
  /** The site's folder inside the repository, ending in /, or '' (BuildInfo.prefix). */
  prefix?: string;
  /** Modules that are on; their cmsFields join the config. */
  modules: readonly ShellModule[];
  /** The names of the blocks the site's files add, for the Insert menu (CP-0008). */
  blockKinds?: readonly string[];
  /** The posts and tags Settings → Layout offers (CP-0009); empty when the build has none. */
  choices?: LayoutChoices;
  /**
   * Whether saves wait for Publish Changes (CP-0019): the site was built from live (CP-0020). Saves
   * then skip the build, and the editor's Publish Changes button puts them live together.
   */
  publishChanges?: boolean;
  /** The installed themes, and the look Design starts from (CP-0001). */
  themes?: Themes;
}

interface LayoutChoices {
  /** Live public posts, newest first. */
  posts: readonly { id: string; title: string }[];
  /** Tags, most-used first. */
  tags: readonly { slug: string; title: string }[];
}

/** How many of the newest posts Featured post offers by name, besides any the layout already uses. */
const CHOSEN_POST_OPTIONS = 100;

/**
 * Settings → Layout (CP-0009; Writer and CMS tab, Settings → Layout): a preset to start from, then the
 * home page's sections as a list of typed items, each with its own small form, added, removed and
 * reordered with the list's own controls. Its post and tag choices come from the build, so they are
 * the site's own; a value the layout already holds stays offered even once its post or tag is gone,
 * so the form still opens, and the build names it in a warning.
 */
function layoutFile(
  file: string,
  layout: Settings['layout'],
  { posts, tags }: LayoutChoices,
): {
  name: string;
  label: string;
  icon: string;
  file: string;
  editor: { preview: boolean };
  fields: Field[];
} {
  const used = (key: 'post' | 'from') =>
    layout.home.flatMap((s) => (key in s ? [String((s as Record<string, unknown>)[key])] : []));
  const tagTitle = new Map(tags.map((t) => [t.slug, t.title]));
  const fromOptions = (latest: string) => {
    const values = [
      'latest',
      ...tags.map((t) => `tag:${t.slug}`),
      ...used('from').filter((v) => v.startsWith('tag:')),
      ...used('post').filter((v) => v.startsWith('tag:')),
    ];
    return [...new Set(values)].map((value) =>
      value === 'latest'
        ? { label: latest, value }
        : { label: `Tagged ${tagTitle.get(value.slice(4)) ?? value.slice(4)}`, value },
    );
  };
  const postTitle = new Map(posts.map((p) => [p.id, p.title]));
  const chosen = [
    ...new Set([
      ...posts.slice(0, CHOSEN_POST_OPTIONS).map((p) => p.id),
      ...used('post').filter((v) => POST_ID.test(v)),
    ]),
  ].map((id) => ({ label: postTitle.get(id) ?? `A post no longer published (${id})`, value: id }));
  const heading = (hint: string): Field => ({
    name: 'heading',
    label: 'Heading',
    widget: 'string',
    required: false,
    pattern: chars(100),
    hint,
  });
  const note = (max: number, required: boolean): Field => ({
    name: 'note',
    label: 'Note',
    widget: 'text',
    required,
    pattern: required
      ? [`^[\\s\\S]{1,${String(max)}}$`, `Use 1 to ${String(max)} characters`]
      : lines(max),
    hint: 'Links and emphasis allowed. A blank line starts a new paragraph.',
  });
  const tagOptions = [
    ...new Set([
      ...tags.map((t) => t.slug),
      ...layout.home.flatMap((s) => (s.type === 'tags' ? s.tags : [])),
    ]),
  ].map((slug) => ({ label: tagTitle.get(slug) ?? slug, value: slug }));
  // Sveltia refuses a select without options, and that stops the whole editor from loading. A new
  // site has no tags yet, so the field waits for the first one; until then the section lists every
  // tag, which is what an empty choice means anyway.
  const tagChoice: Field[] =
    tagOptions.length === 0
      ? []
      : [
          {
            name: 'tags',
            label: 'Tags',
            widget: 'select',
            multiple: true,
            required: false,
            max: 50,
            options: tagOptions,
            hint: 'None chosen lists every tag.',
          },
        ];
  return {
    name: 'layout',
    label: 'Layout',
    icon: 'view_quilt',
    file,
    // The one settings screen with a preview: the home page, drawn as published (phase 3).
    editor: { preview: true },
    fields: [
      {
        name: 'preset',
        label: 'Start from a preset',
        widget: 'select',
        required: false,
        options: PRESET_NAMES.map((value) => ({ label: PRESET_LABELS[value], value })),
        hint: 'The preview shows a preset as soon as you choose it. Saving replaces the sections below with it; leave this empty to keep your sections.',
      },
      {
        name: 'home',
        label: 'Sections',
        label_singular: 'Section',
        widget: 'list',
        required: false,
        max: 20,
        collapsed: 'auto',
        hint: `The home page, top to bottom. With no sections, it follows Design → Home page. It shows at most ${String(HOME_POST_CAP)} posts in all, and each post once.`,
        types: [
          {
            name: 'intro',
            label: 'Intro',
            description: "The site's title and tagline, and a note",
            fields: [note(500, false)],
          },
          {
            name: 'featured',
            label: 'Featured post',
            description: 'One post, large, with its cover',
            fields: [
              {
                name: 'post',
                label: 'Post',
                widget: 'select',
                default: 'latest',
                options: [...fromOptions('The latest post'), ...chosen],
              },
              {
                name: 'style',
                label: 'Style',
                widget: 'select',
                default: 'side',
                options: [
                  { label: 'Image beside the text', value: 'side' },
                  { label: 'Image above the text', value: 'stacked' },
                  { label: 'Text over the image', value: 'overlay' },
                ],
              },
            ],
          },
          {
            name: 'posts',
            label: 'Posts',
            description: 'A set of posts: the latest, or one tag’s',
            fields: [
              {
                name: 'from',
                label: 'From',
                widget: 'select',
                default: 'latest',
                options: fromOptions('The latest posts'),
              },
              {
                name: 'style',
                label: 'Style',
                widget: 'select',
                default: 'list',
                options: [
                  { label: 'List: title, date and description', value: 'list' },
                  { label: 'Cards: cover, title and description', value: 'cards' },
                  { label: 'Compact: a small cover beside the title', value: 'compact' },
                  { label: 'Minimal: title and date', value: 'minimal' },
                ],
              },
              {
                name: 'count',
                label: 'How many',
                widget: 'number',
                value_type: 'int',
                min: 1,
                max: HOME_POST_CAP,
                default: 10,
              },
              heading("Empty uses the tag's name, or no heading for the latest posts."),
              {
                name: 'more',
                label: 'Link to all of them',
                widget: 'boolean',
                default: true,
              },
            ],
          },
          {
            name: 'subscribe',
            label: 'Subscribe',
            description: 'The subscribe box, while the newsletter is on',
            fields: [
              heading('Optional.'),
              {
                name: 'text',
                label: 'Text',
                widget: 'string',
                required: false,
                pattern: chars(300),
              },
            ],
          },
          {
            name: 'tags',
            label: 'Tags',
            description: 'Links to tag pages, with their post counts',
            fields: [heading('Empty uses Tags.'), ...tagChoice],
          },
          {
            name: 'text',
            label: 'Text',
            description: 'A short note, such as where to start',
            fields: [note(1000, true)],
          },
        ],
      },
    ],
  };
}

const TEN_MB = 10 * 1024 * 1024;
const WEBP_2400 = { format: 'webp', quality: 85, width: 2400, height: 2400 };

const RESERVED = [...RESERVED_SLUGS].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
/** §7.2 and §8.1: a slug of at most 80 characters that is not a reserved word. */
export const URL_NAME_PATTERN = `^(?!(${RESERVED})$)(?=.{1,${String(SLUG_MAX)}}$)${SLUG_RULE}$`;
/** A tag, on a post or as its entry under Tags: a slug of at most TAG_MAX characters. */
const TAG_PATTERN: [string, string] = [
  `^(?=.{1,${String(TAG_MAX)}}$)${SLUG_RULE}$`,
  `Lowercase letters, digits and hyphens, up to ${String(TAG_MAX)}`,
];

const chars = (max: number, min = 0): [string, string] =>
  min > 0
    ? [`^.{${String(min)},${String(max)}}$`, `Use ${String(min)} to ${String(max)} characters`]
    : [`^.{0,${String(max)}}$`, `Use up to ${String(max)} characters`];
/** Like chars(), for multi-line text, where `.` would stop at a line break. */
const lines = (max: number): [string, string] => [
  `^[\\s\\S]{0,${String(max)}}$`,
  `Use up to ${String(max).replace(/\B(?=(\d{3})+$)/g, ',')} characters`,
];
const HTTPS: [string, string] = ['^https://', 'Start with https://'];
const ORIGIN: [string, string] = ['^https://[^/]+$', 'Like https://www.youtube-nocookie.com'];
const PATH_OR_HTTPS: [string, string] = [
  '^(/(?!/)|https://)',
  'A path starting with /, or an https:// address',
];

const urlName = (hint: string): Field => ({
  name: 'slug',
  label: 'URL name',
  widget: 'string',
  required: false,
  pattern: [
    URL_NAME_PATTERN,
    'Lowercase letters, digits and hyphens, and not a word the site reserves',
  ],
  hint,
});

const linkFields = (labelMax: number, url: [string, string]): Field[] => [
  { name: 'label', label: 'Label', widget: 'string', pattern: chars(labelMax, 1) },
  { name: 'url', label: 'Address', widget: 'string', pattern: url },
];

/** Core's blocks (CP-0007), in the Insert menu's order. */
const CORE_BLOCKS = [
  'chart',
  'explorer',
  'details',
  'button',
  'menu',
  'gallery',
  'stepper',
  'contents',
  'compare',
  'recipe',
  'event',
  'place',
  'simulation',
];

/**
 * The IDs the admin registers with Sveltia: what the Insert menu offers beside Sveltia's own
 * components. `kinds` are the names of the site's block files (CP-0008). cms.test.ts holds the
 * admin script and insert-blocks.ts to this list.
 */
export const componentIds = (
  math: boolean,
  blocks = false,
  kinds: readonly string[] = [],
): string[] => [
  ...(blocks ? [...CORE_BLOCKS, ...kinds] : []),
  ...(math ? ['math-block', 'math-inline'] : []),
];

const bodyField = (math: boolean, blocks: boolean, kinds: readonly string[]): Field => ({
  name: 'body',
  label: 'Body',
  widget: 'markdown',
  modes: ['rich_text', 'raw'],
  // The title is the page's only top heading, so the block menu starts at level 2. Checklists,
  // tables and section breaks are off in Sveltia by default; the build renders all three (§7.3).
  buttons: [
    'bold',
    'italic',
    'strikethrough',
    'code',
    'link',
    'heading-two',
    'heading-three',
    'heading-four',
    'bulleted-list',
    'numbered-list',
    'task-list',
    'quote',
  ],
  editor_components: ['image', 'code-block', 'table', 'hr', ...componentIds(math, blocks, kinds)],
  // Sveltia 0.266+ saves a captioned image as a raw <figure>, which the build, the feed and the
  // emails would carry as HTML a writer can't edit in rich text. Images keep alt text only.
  captioned_images: false,
});

const dateField = (name: string, label: string, timezone: string, extra: Field = {}): Field => ({
  name,
  label,
  widget: 'datetime',
  format: 'YYYY-MM-DDTHH:mm:ssZ',
  input_timezone: timezone,
  ...extra,
});

const CLOCK = {
  opens: '^([01]\\d|2[0-3]):[0-5]\\d$',
  closes: '^(([01]\\d|2[0-3]):[0-5]\\d|24:00)$',
};
const spansField = (name: string, label: string): Field => ({
  name,
  label,
  widget: 'list',
  required: false,
  max: PLACE_LIMITS.spans,
  summary: '{{fields.opens}}–{{fields.closes}}',
  fields: [
    {
      name: 'opens',
      label: 'Opens',
      widget: 'string',
      pattern: [CLOCK.opens, 'Use a 24-hour time such as 09:00.'],
    },
    {
      name: 'closes',
      label: 'Closes',
      widget: 'string',
      pattern: [CLOCK.closes, 'Use a 24-hour time such as 17:30, or 24:00 for midnight.'],
    },
  ],
});

/** Saved places (CP-0007): what the Place block and the home page's LocalBusiness facts show. */
function placesField(tz: string): Field {
  return {
    name: 'places',
    label: 'Places',
    label_singular: 'Place',
    widget: 'list',
    required: false,
    max: PLACE_LIMITS.places,
    summary: '{{fields.name}}',
    hint: 'Your shop, venue or office. The Place block shows one in a post, with its current hours.',
    fields: [
      {
        name: 'key',
        label: 'Short name',
        widget: 'string',
        pattern: [
          PLACE_KEY.source,
          'Use lowercase letters, digits and single hyphens, such as hall.',
        ],
        hint: 'How a Place or Event block names this place, such as hall.',
      },
      { name: 'name', label: 'Name', widget: 'string', pattern: chars(100, 1) },
      { name: 'address', label: 'Address', widget: 'text', pattern: chars(300, 1) },
      {
        name: 'phone',
        label: 'Phone',
        widget: 'string',
        required: false,
        hint: 'Such as +44 20 7946 0000. Readers can tap it to call.',
      },
      { name: 'email', label: 'Email', widget: 'string', required: false },
      {
        name: 'timezone',
        label: 'Time zone',
        widget: 'select',
        options: timeZoneOptions(tz),
        required: false,
        hint: 'Leave it empty to use the site’s.',
      },
      {
        name: 'hours',
        label: 'Opening hours',
        widget: 'object',
        hint: 'In 24-hour time. Hours past midnight, such as 18:00 to 01:00, belong to the day they start. Leave a day empty when closed.',
        fields: DAYS.map((day, i) => spansField(day, DAY_LABELS[i] ?? day)),
      },
      {
        name: 'exceptions',
        label: 'Changes to these hours',
        widget: 'list',
        required: false,
        max: PLACE_LIMITS.exceptions,
        summary: '{{fields.date}} {{fields.label}}',
        hint: 'Holidays and other days with different hours. Each replaces that whole day; leave its hours empty to close.',
        fields: [
          { name: 'date', label: 'Date', widget: 'datetime', type: 'date', picker_utc: true },
          {
            name: 'label',
            label: 'What for',
            widget: 'string',
            required: false,
            pattern: chars(60),
            hint: 'Such as New Year.',
          },
          spansField('hours', 'Hours'),
        ],
      },
    ],
  };
}
const DAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** A settings field and the fields of its objects, made optional; list items keep their rules. */
function optional(field: Field): Field {
  const fields = field.widget === 'object' ? (field.fields as Field[] | undefined) : undefined;
  return {
    ...field,
    required: false,
    ...(fields === undefined ? {} : { fields: fields.map(optional) }),
  };
}

/**
 * A settings field as its form shows it. Sveltia puts an optional group behind an "Add" tick, which on
 * a group with an On switch of its own looked like that switch and turned nothing on. Such a group
 * always shows: Post blocks, the welcome email and each module. The switch has a default, so a file
 * without the group still saves.
 */
function settingsField(field: Field): Field {
  if (field.name === 'theme') return field;
  const fields = field.widget === 'object' ? (field.fields as Field[] | undefined) : undefined;
  return { ...optional(field), required: fields?.some((f) => f.name === 'enabled') ?? false };
}

/** Every zone the picker offers: the runtime's list, plus UTC and the site's own zone (CP-0002). */
/**
 * Zones the runtime lists under a name IANA has since replaced (its `backward` file), so a writer
 * searching for Kolkata or Kyiv finds it. Both names are the same zone, and both stay valid.
 */
const CURRENT_ZONE_NAMES: Record<string, string> = {
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

export function timeZoneOptions(current: string): string[] {
  const listed = Intl.supportedValuesOf('timeZone').map((zone) => {
    const name = CURRENT_ZONE_NAMES[zone];
    return name !== undefined && isKnownTimeZone(name) ? name : zone;
  });
  return [...new Set([...listed, 'UTC', current])].sort();
}

/** A site with no installed theme: Design starts from Shinuchi's own look. */
const NO_THEMES = chooseTheme({}, DEFAULT_THEME).themes;

function palette(mode: 'light' | 'dark', { colors }: ThemeDefaults): Field {
  return {
    name: mode,
    label: mode === 'light' ? 'Light mode' : 'Dark mode',
    widget: 'object',
    fields: (['background', 'text', 'muted', 'accent', 'border'] as const).map((key) => ({
      name: key,
      label: key.charAt(0).toUpperCase() + key.slice(1),
      widget: 'color',
      default: colors[mode][key],
    })),
  };
}

/**
 * Design → Theme (CP-0001): the installed themes. A site with none has no such field, unless its
 * file names a theme that is gone, when Default is the way back.
 */
function themeField({ installed, pinned }: Themes, chosen: string): Field[] {
  if (installed.length === 0 && (pinned !== null || chosen === DEFAULT_THEME)) return [];
  return [
    {
      name: 'theme',
      label: 'Theme',
      widget: 'select',
      options: [
        { label: 'Default', value: DEFAULT_THEME },
        ...installed.map((name) => ({ label: name, value: name })),
      ],
      default: DEFAULT_THEME,
      required: true, // no (None): Default is that choice
      hint:
        pinned === null
          ? 'The look of the whole site. What you haven’t changed below follows the theme.'
          : `This site’s code sets the theme to ${pinned}, so a choice here changes nothing. To choose here, take theme out of shell() in astro.config.ts.`,
    },
  ];
}

function font(name: 'body' | 'heading', { fonts }: ThemeDefaults): Field {
  const own = fonts[name];
  return {
    name,
    label: name === 'body' ? 'Body font' : 'Heading font',
    widget: 'object',
    required: false,
    hint:
      own === null
        ? 'Leave empty for the system fonts, which load nothing.'
        : `Leave empty for the theme’s font, ${own.family}.`,
    fields: [
      { name: 'family', label: 'Family', widget: 'string', pattern: chars(100, 1) },
      {
        name: 'provider',
        label: 'From',
        widget: 'select',
        options: [
          { label: 'Fontsource', value: 'fontsource' },
          { label: 'Google Fonts', value: 'google' },
        ],
        default: 'fontsource',
      },
      {
        name: 'weights',
        label: 'Weights',
        widget: 'list',
        default: ['400', '700'],
        field: {
          name: 'weight',
          label: 'Weight',
          widget: 'string',
          pattern: ['^[1-9]00( [1-9]00)?$', 'A weight such as 400, or a range such as 200 900'],
        },
      },
      {
        name: 'styles',
        label: 'Styles',
        widget: 'select',
        multiple: true,
        options: ['normal', 'italic'],
        default: ['normal'],
      },
    ],
  };
}

function moduleFields(modules: readonly ShellModule[], target: 'posts' | 'pages'): Field[] {
  return modules.flatMap((m) =>
    (m.cmsFields ?? []).filter((g) => g.target === target).flatMap((g) => g.fields),
  );
}

export function cmsConfig({
  settings,
  repo,
  branch,
  prefix = '',
  modules,
  blockKinds = [],
  choices = { posts: [], tags: [] },
  publishChanges = false,
  themes = NO_THEMES,
}: CmsConfigInput): CmsConfig {
  const look = themes.defaults;
  const { site, newsletter, features } = settings;
  const math = features.math;
  const tz = site.timezone;

  const posts = {
    name: 'posts',
    label: 'Posts',
    label_singular: 'Post',
    icon: 'edit_note',
    description: 'Your writing. A new post starts as a draft; turn Draft off to publish it.',
    folder: `${prefix}src/content/posts`,
    path: '{{slug}}/index',
    extension: 'md',
    format: 'yaml-frontmatter',
    media_folder: '',
    public_folder: '',
    create: true,
    slug: '{{title}}',
    identifier_field: 'title',
    summary: '{{title}}',
    sortable_fields: {
      fields: ['date', 'title'],
      default: { field: 'date', direction: 'descending' },
    },
    // The table view (sveltiacms.app/en/docs/collections/entries/views#table-view): which posts are
    // drafts, and when each goes or went live, at a glance. A template column formats the date as a
    // summary template does (Sveltia's TableColumn type, 0.262).
    table_columns: [
      'title',
      { field: "{{date | date('D MMM YYYY')}}", label: 'Publish time' },
      'draft',
      'tags',
    ],
    view_filters: [
      { label: 'Drafts', field: 'draft', pattern: true },
      { label: 'Not drafts', field: 'draft', pattern: false },
    ],
    fields: [
      { name: 'id', label: 'ID', widget: 'uuid', use_b32_encoding: true, read_only: true },
      { name: 'title', label: 'Title', widget: 'string', pattern: chars(200, 1) },
      {
        name: 'subtitle',
        label: 'Subtitle',
        widget: 'string',
        required: false,
        pattern: chars(300),
      },
      // The writing comes after the title and subtitle, and the post's settings follow it
      // (CP-0018 A4). The body isn't a front matter key, so its place here changes the editor's
      // order only, never the order of a saved file's keys.
      bodyField(math, features.blocks.enabled, blockKinds),
      dateField('date', 'Publish time', tz, {
        hint: publishChanges
          ? `Times are in ${tz}. A future time schedules the post, once you publish your changes.`
          : `Times are in ${tz}. A future time schedules the post.`,
      }),
      dateField('updated', 'Updated', tz, { required: false }),
      {
        name: 'draft',
        label: 'Draft',
        widget: 'boolean',
        default: true,
        hint: publishChanges
          ? 'Drafts never appear on the site. Turn this off and save, then select Publish Changes at the top: everything you saved goes live together in about 2 minutes.'
          : 'Drafts never appear on the site. Turn this off to publish. Check the post in the preview first. A save goes live in about 2 minutes, and saves made meanwhile go out together.',
      },
      {
        name: 'visibility',
        label: 'Visibility',
        widget: 'select',
        default: 'public',
        options: [
          { label: 'Public', value: 'public' },
          { label: 'Unlisted: only people with the link', value: 'unlisted' },
        ],
      },
      {
        name: 'authors',
        label: 'Authors',
        widget: 'relation',
        collection: 'authors',
        value_field: '{{slug}}',
        search_fields: ['name'],
        display_fields: ['name'],
        multiple: true,
        required: false,
        hint: 'Empty means the site author.',
      },
      {
        name: 'tags',
        label: 'Tags',
        widget: 'list',
        required: false,
        max: 20,
        field: {
          name: 'tag',
          label: 'Tag',
          widget: 'string',
          pattern: TAG_PATTERN,
        },
      },
      {
        name: 'description',
        label: 'Description',
        widget: 'text',
        required: false,
        pattern: lines(300),
        hint: 'For search results and link previews. Empty uses the subtitle or the opening text.',
      },
      { name: 'cover', label: 'Cover image', widget: 'image', required: false, choose_url: false },
      {
        name: 'coverAlt',
        label: 'Cover description',
        widget: 'string',
        required: false,
        pattern: chars(300),
        hint: 'Required with a cover: say what the image shows, for people who cannot see it.',
      },
      urlName('Empty uses the folder name. Changing it later redirects the old address.'),
      {
        name: 'aliases',
        label: 'Old URL names',
        widget: 'list',
        required: false,
        field: {
          name: 'alias',
          label: 'URL name',
          widget: 'string',
          pattern: [
            URL_NAME_PATTERN,
            'Lowercase letters, digits and hyphens, and not a word the site reserves',
          ],
        },
      },
      {
        name: 'canonical',
        label: 'Original URL',
        widget: 'string',
        type: 'url',
        required: false,
        pattern: HTTPS,
        hint: 'Only for a post first published elsewhere.',
      },
      {
        name: 'email',
        label: 'Email',
        widget: 'object',
        fields: [
          {
            name: 'send',
            label: 'Send as email',
            widget: 'boolean',
            default: newsletter.defaultSend,
            hint: 'Sent once, when the post first goes live.',
          },
          {
            name: 'subject',
            label: 'Subject',
            widget: 'string',
            required: false,
            pattern: chars(150),
          },
          {
            name: 'preheader',
            label: 'Preview text',
            widget: 'string',
            required: false,
            pattern: chars(150),
          },
          {
            name: 'test',
            label: 'Send me a test',
            widget: 'boolean',
            default: false,
            hint: `After each ${publishChanges ? 'published' : 'saved'} change a test goes to the Test address, or with Kit to the Test tag, set in Site settings → Newsletter. Nothing is sent while that is empty. Turn it off when you are done.`,
          },
        ],
      },
      {
        name: 'import',
        label: 'Imported from',
        widget: 'object',
        required: false,
        fields: [
          { name: 'source', widget: 'hidden' },
          { name: 'id', widget: 'hidden' },
          { name: 'url', widget: 'hidden' },
        ],
      },
      ...moduleFields(modules, 'posts'),
    ],
  };

  const pages = {
    name: 'pages',
    label: 'Pages',
    label_singular: 'Page',
    icon: 'description',
    description:
      'Pages that stay put, such as About. They aren’t emailed or listed with your posts.',
    table_columns: ['title', 'draft', 'layout'],
    folder: `${prefix}src/content/pages`,
    path: '{{slug}}',
    extension: 'md',
    format: 'yaml-frontmatter',
    create: true,
    slug: '{{title}}',
    identifier_field: 'title',
    fields: [
      { name: 'title', label: 'Title', widget: 'string', pattern: chars(200, 1) },
      {
        name: 'description',
        label: 'Description',
        widget: 'text',
        required: false,
        pattern: lines(300),
      },
      { name: 'draft', label: 'Draft', widget: 'boolean', default: true },
      bodyField(math, features.blocks.enabled, blockKinds),
      urlName('Empty uses the file name.'),
      {
        name: 'layout',
        label: 'Layout',
        widget: 'select',
        default: 'default',
        options: [
          { label: 'Standard', value: 'default' },
          { label: 'Wide', value: 'wide' },
          { label: 'Bare: no header or footer', value: 'bare' },
        ],
      },
      ...moduleFields(modules, 'pages'),
    ],
  };

  const authors = {
    name: 'authors',
    label: 'Authors',
    label_singular: 'Author',
    icon: 'person',
    description: 'The people who write here: a name, a photo and a short bio for each.',
    folder: `${prefix}src/content/authors`,
    extension: 'json',
    format: 'json',
    create: true,
    slug: '{{name}}',
    identifier_field: 'name',
    fields: [
      { name: 'name', label: 'Name', widget: 'string', pattern: chars(100, 1) },
      { name: 'bio', label: 'Bio', widget: 'text', required: false, pattern: lines(500) },
      { name: 'avatar', label: 'Photo', widget: 'image', required: false, choose_url: false },
      // CP-0011: a banner, and switches that hide either picture, for a guest writer.
      {
        name: 'banner',
        label: 'Banner',
        widget: 'image',
        required: false,
        choose_url: false,
        hint: 'Shown across the top of the author’s page, 3 wide to 1 high. Empty shows a band in your accent colour.',
      },
      {
        name: 'showPhoto',
        label: 'Show a photo',
        widget: 'boolean',
        default: true,
        required: false,
        hint: 'Without a photo, the author’s initials show. Turn it off for a guest writer who needs only a name.',
      },
      {
        name: 'showBanner',
        label: 'Show a banner',
        widget: 'boolean',
        default: true,
        required: false,
        hint: 'Turn it off for a guest writer, or for anyone who doesn’t want one.',
      },
      {
        name: 'links',
        label: 'Links',
        widget: 'list',
        required: false,
        max: 10,
        fields: linkFields(40, HTTPS),
      },
    ],
  };

  // Tags (CP-0009): an optional entry per tag. The file name is the tag exactly as posts use it, so a
  // new entry asks for it, prefilled from the title, and it can't change once saved, which would
  // detach the entry from its posts.
  const tags = {
    name: 'tags',
    label: 'Tags',
    label_singular: 'Tag',
    icon: 'sell',
    description:
      'Optional: a title, description and cover for a tag’s page, or a series read in order.',
    folder: `${prefix}src/content/tags`,
    extension: 'json',
    format: 'json',
    create: true,
    editor: { preview: false },
    identifier_field: 'title',
    slug: {
      template: '{{title}}',
      editable: ['create'],
      pattern: TAG_PATTERN,
      hint: 'The tag exactly as your posts use it, such as field-notes. It can’t change later.',
    },
    fields: [
      {
        name: 'title',
        label: 'Title',
        widget: 'string',
        pattern: chars(100, 1),
        hint: 'How the tag is named on the site, such as Field notes [FN].',
      },
      {
        name: 'description',
        label: 'Description',
        widget: 'text',
        required: false,
        pattern: lines(500),
        hint: 'Shown at the top of the tag’s page. Links and emphasis allowed.',
      },
      {
        name: 'order',
        label: 'Order',
        widget: 'select',
        default: 'newest',
        options: [
          { label: 'Newest first', value: 'newest' },
          { label: 'Oldest first, for a series read in order', value: 'oldest' },
        ],
      },
      { name: 'cover', label: 'Cover image', widget: 'image', required: false, choose_url: false },
      {
        name: 'coverAlt',
        label: 'Cover description',
        widget: 'string',
        required: false,
        pattern: chars(300),
        hint: 'Required with a cover image: describe it in a sentence.',
      },
    ],
  };

  const siteFile = {
    name: 'site',
    label: 'Site',
    icon: 'web',
    file: `${prefix}src/settings/site.json`,
    fields: [
      { name: 'title', label: 'Title', widget: 'string', pattern: chars(100, 1) },
      { name: 'tagline', label: 'Tagline', widget: 'string', required: false, pattern: chars(200) },
      {
        name: 'url',
        label: 'Address',
        widget: 'string',
        type: 'url',
        pattern: ['^https://[^/]+/?$', 'Like https://example.com, with no path'],
        hint: 'Leave it at https://example.com, and your site’s own address is filled in when you save.',
      },
      {
        name: 'language',
        label: 'Language',
        widget: 'string',
        hint: 'A language tag such as en, en-IN or hi.',
      },
      {
        name: 'timezone',
        label: 'Time zone',
        widget: 'select',
        options: timeZoneOptions(tz),
        default: 'UTC',
      },
      {
        name: 'author',
        label: 'Main author',
        widget: 'relation',
        collection: 'authors',
        value_field: '{{slug}}',
        search_fields: ['name'],
        display_fields: ['name'],
      },
      { name: 'logo', label: 'Logo', widget: 'image', required: false, choose_url: false },
      {
        name: 'favicon',
        label: 'Favicon',
        widget: 'string',
        required: false,
        hint: 'A file in public/, such as /favicon.svg.',
      },
      {
        name: 'social',
        label: 'Social links',
        widget: 'list',
        required: false,
        max: 10,
        fields: linkFields(40, HTTPS),
      },
      {
        name: 'footerNote',
        label: 'Footer note',
        widget: 'string',
        required: false,
        pattern: chars(300),
      },
      {
        name: 'postalAddress',
        label: 'Postal address',
        widget: 'text',
        required: false,
        pattern: lines(300),
        hint: 'Shown in every email, as the law requires. Emails are held until it is set.',
      },
      {
        name: 'contactEmail',
        label: 'Contact email',
        widget: 'string',
        type: 'email',
        required: false,
      },
    ],
  };

  const designFile = {
    name: 'design',
    label: 'Design',
    icon: 'palette',
    file: `${prefix}src/settings/design.json`,
    fields: [
      ...themeField(themes, settings.design.theme),
      {
        name: 'colors',
        label: 'Colours',
        widget: 'object',
        fields: [palette('light', look), palette('dark', look)],
      },
      {
        name: 'fonts',
        label: 'Fonts',
        widget: 'object',
        fields: [font('body', look), font('heading', look)],
      },
      {
        name: 'scale',
        label: 'Text size',
        widget: 'select',
        options: ['small', 'medium', 'large'],
        default: look.scale,
      },
      {
        name: 'measure',
        label: 'Line length',
        widget: 'number',
        value_type: 'int',
        min: 50,
        max: 90,
        default: look.measure,
        hint: 'In characters.',
      },
      {
        name: 'homeLayout',
        label: 'Home page',
        widget: 'select',
        options: ['list', 'cards', 'minimal'],
        default: 'list',
        hint: 'Used while Site settings → Layout has no sections. Once it has some, they set the home page.',
      },
      {
        name: 'postWidth',
        label: 'Post width',
        widget: 'select',
        options: ['narrow', 'wide'],
        default: 'narrow',
      },
      {
        name: 'radius',
        label: 'Corner rounding',
        widget: 'number',
        value_type: 'int',
        min: 0,
        max: 16,
        default: look.radius,
        hint: 'In pixels.',
      },
    ],
  };

  const navigationFile = {
    name: 'navigation',
    label: 'Navigation',
    icon: 'menu',
    file: `${prefix}src/settings/navigation.json`,
    fields: [
      {
        name: 'header',
        label: 'Header links',
        widget: 'list',
        max: 8,
        fields: linkFields(40, PATH_OR_HTTPS),
      },
      {
        name: 'footer',
        label: 'Footer links',
        widget: 'list',
        max: 12,
        fields: linkFields(40, PATH_OR_HTTPS),
      },
    ],
  };

  const email = (name: string, label: string, hint?: string): Field => ({
    name,
    label,
    widget: 'string',
    type: 'email',
    required: false,
    ...(hint === undefined ? {} : { hint }),
  });

  const newsletterFile = {
    name: 'newsletter',
    label: 'Newsletter',
    icon: 'mail',
    file: `${prefix}src/settings/newsletter.json`,
    fields: [
      {
        name: 'enabled',
        label: 'Newsletter on',
        widget: 'boolean',
        default: false,
        hint: 'While off, subscribe forms are hidden.',
      },
      {
        name: 'provider',
        label: 'Email provider',
        widget: 'select',
        options: [
          { label: 'Resend', value: 'resend' },
          { label: 'Kit', value: 'kit' },
        ],
        default: 'resend',
      },
      {
        name: 'fromName',
        label: 'From name',
        widget: 'string',
        required: false,
        pattern: chars(100),
        hint: 'Empty uses the site title.',
      },
      email(
        'fromEmail',
        'From address',
        "Required while the newsletter is on, and on the site's own domain.",
      ),
      email('replyTo', 'Reply-to address'),
      {
        name: 'defaultSend',
        label: 'Send new posts as email',
        widget: 'boolean',
        default: true,
        hint: 'Pre-fills Send as email on new posts.',
      },
      email('testTo', 'Test address', 'Where test emails go. It never appears on the site.'),
      // CP-0010: the subscribe box's own words.
      {
        name: 'subscribe',
        label: 'Subscribe box',
        widget: 'object',
        hint: 'At the end of every post, and on the subscribe page. {site} is filled in.',
        fields: [
          {
            name: 'heading',
            label: 'Heading',
            widget: 'string',
            required: false,
            pattern: chars(100),
            hint: 'Why someone would subscribe, in a line. Empty shows “Subscribe to” and your site’s name.',
          },
          {
            name: 'text',
            label: 'Text',
            widget: 'text',
            required: false,
            pattern: lines(300),
            hint: 'Optional: what readers get and how often. Links and emphasis work.',
          },
        ],
      },
      {
        name: 'consentNotice',
        label: 'Consent notice',
        widget: 'text',
        pattern: lines(2000),
        hint: 'Shown beside the subscribe form. {site} and {contact} are filled in.',
      },
      {
        name: 'welcome',
        label: 'Welcome email',
        widget: 'object',
        hint: 'Resend only.',
        fields: [
          { name: 'enabled', label: 'Send a welcome email', widget: 'boolean', default: false },
          { name: 'subject', label: 'Subject', widget: 'string', pattern: chars(150) },
          { name: 'body', label: 'Body', widget: 'text', required: false, pattern: lines(5000) },
        ],
      },
      dateField('startedAt', 'Started at', tz, {
        required: false,
        hint: 'Required while the newsletter is on. Posts dated before it are never emailed.',
      }),
      {
        name: 'maxConfirmationsPerDay',
        label: 'Confirmation emails a day, at most',
        widget: 'number',
        value_type: 'int',
        min: 1,
        max: 1000,
        default: 90,
      },
      {
        name: 'providerOptions',
        label: 'Provider details',
        widget: 'object',
        fields: [
          {
            name: 'resend',
            label: 'Resend',
            widget: 'object',
            fields: [{ name: 'segmentId', label: 'Segment ID', widget: 'string', required: false }],
          },
          {
            name: 'kit',
            label: 'Kit',
            widget: 'object',
            fields: [
              { name: 'formId', label: 'Form ID', widget: 'string', required: false },
              {
                name: 'testTagId',
                label: 'Test tag ID',
                widget: 'string',
                required: false,
                hint: 'Kit sends tests to the subscribers with this tag. Without it no test is sent.',
              },
            ],
          },
        ],
      },
    ],
  };

  const signal = (name: string, label: string, fallback: string): Field => ({
    name,
    label,
    widget: 'select',
    options: ['yes', 'no', 'omit'],
    default: fallback,
  });

  const featuresFile = {
    name: 'features',
    label: 'Features',
    icon: 'toggle_on',
    file: `${prefix}src/settings/features.json`,
    fields: [
      { name: 'math', label: 'Math', widget: 'boolean', default: false },
      {
        name: 'contentSignals',
        label: 'AI and search signals',
        widget: 'object',
        fields: [
          signal('search', 'Search engines', 'yes'),
          signal('aiInput', 'AI answers', 'omit'),
          signal('aiTrain', 'AI training', 'no'),
        ],
      },
      {
        name: 'frameOrigins',
        label: 'Allowed embeds',
        widget: 'list',
        required: false,
        field: { name: 'origin', label: 'Origin', widget: 'string', pattern: ORIGIN },
      },
      {
        name: 'blocks',
        label: 'Post blocks',
        widget: 'object',
        fields: [
          { name: 'enabled', label: 'On', widget: 'boolean', default: false },
          placesField(tz),
        ],
      },
      ...modules
        .filter((m) => m.name !== 'blocks')
        .map((m) => ({
          name: m.settingsKey,
          label: m.name,
          widget: 'object',
          fields: [
            { name: 'enabled', label: 'On', widget: 'boolean', default: false },
            ...(m.cmsFields ?? []).filter((g) => g.target === 'settings').flatMap((g) => g.fields),
          ],
        })),
    ],
  };

  const redirectsFile = {
    name: 'redirects',
    label: 'Redirects',
    icon: 'alt_route',
    file: `${prefix}src/settings/redirects.json`,
    fields: [
      {
        name: 'rules',
        label: 'Rules',
        widget: 'list',
        required: false,
        fields: [
          {
            name: 'from',
            label: 'From',
            widget: 'string',
            pattern: ['^/\\S*$', 'A path starting with /, such as /old-name/'],
          },
          { name: 'to', label: 'To', widget: 'string', pattern: PATH_OR_HTTPS },
          {
            name: 'status',
            label: 'Kind',
            widget: 'select',
            options: [
              { label: 'Permanent (301)', value: 301 },
              { label: 'Temporary (302)', value: 302 },
            ],
            default: 301,
          },
        ],
      },
    ],
  };

  // Settings → Custom CSS (M2.6; Writer and CMS tab): Sveltia's raw format saves what the writer
  // types with one final newline, so the template's file round-trips byte for byte
  // (tests/e2e/custom-css.spec.ts). A rule with a mistake is left out at build (D17).
  const customCssFile = {
    name: 'custom-css',
    label: 'Custom CSS',
    icon: 'code',
    file: `${prefix}src/styles/custom.css`,
    format: 'raw',
    fields: [
      {
        name: 'body',
        label: 'CSS',
        widget: 'code',
        default_language: 'css',
        allow_language_selection: false,
        output_code_only: true,
      },
    ],
  };

  return {
    backend: {
      name: 'github',
      repo: repo ?? '',
      branch: branch ?? 'main',
      auth_endpoint: 'oauth/authorize',
      auth_methods: ['oauth', 'token'],
      // Each save's commit starts "[skip ci]", which Workers Builds skips (measured 16 Dec 2026), and
      // which makes Sveltia show Publish Changes (sveltiacms.app/docs/deployments). That button's
      // request is answered in the page (publish.ts): one empty commit on main's newest commit, with
      // live moved there, and Workers Builds builds live (CP-0020).
      ...(publishChanges ? { skip_ci: true } : {}),
    },
    publish_mode: 'simple',
    site_url: site.url,
    display_url: site.url,
    // The sign-in page and the browser tab name the site, not the editor's maker
    // (sveltiacms.app/en/docs/customization#custom-application-title, #custom-logo).
    app_title: site.title,
    logo: { src: site.logo ?? site.favicon, show_in_header: false },
    media_folder: `${prefix}public/media`,
    public_folder: '/media',
    media_libraries: {
      default: {
        config: {
          max_file_size: TEN_MB,
          slugify_filename: true,
          // JPEG, PNG, WebP and phone photos (HEIC) become WebP; GIF and AVIF are kept as they are
          // (§9.5; Writer and CMS tab, Media uploads). Sveltia falls back to raster_image for a format
          // with no key of its own, so naming the formats leaves a GIF, and its animation, untouched.
          transformations: Object.fromEntries(
            ['jpeg', 'png', 'webp', 'heic'].map((format) => [format, WEBP_2400]),
          ),
        },
      },
      // The admin policy blocks the stock photo services, so the image picker doesn't list them
      // (sveltiacms.app/docs/integrations/stock-photos).
      stock_assets: false,
    },
    // slug.maxlength replaces each collection's slug_length, which Sveltia 5.0 removed.
    slug: { encoding: 'ascii', clean_accents: true, sanitize_replacement: '-', maxlength: 60 },
    output: { omit_empty_optional_fields: true },
    collections: [
      posts,
      pages,
      authors,
      tags,
      // Writing above, the site's settings below (sveltiacms.app/en/docs/collections#dividers).
      { divider: true },
      {
        name: 'settings',
        label: 'Site settings',
        icon: 'settings',
        description: 'Your site’s name and address, its look, menus, newsletter and home page.',
        editor: { preview: false },
        // Every settings key has a default, so a file may leave any key out (§7.5); marking the
        // fields optional keeps a missing key from blocking the save of the whole file.
        files: [
          siteFile,
          designFile,
          navigationFile,
          newsletterFile,
          featuresFile,
          redirectsFile,
          layoutFile(`${prefix}src/settings/layout.json`, settings.layout, choices),
          customCssFile,
        ].map((file) => ({
          ...file,
          fields: file.fields.map(settingsField),
        })),
      },
    ],
  };
}

/** The config after the fork's shell({ cms: { extend } }). */
export function extendCmsConfig(
  config: CmsConfig,
  extend?: (config: CmsConfig) => CmsConfig,
): CmsConfig {
  const final = extend === undefined ? config : extend(structuredClone(config));
  if (typeof final !== 'object' || Array.isArray(final)) {
    throw new Error(
      'shell(): options.cms.extend must return the configuration object it was given, changed',
    );
  }
  return final;
}

/** The config after the fork's shell({ cms: { extend } }), as the YAML file Sveltia loads. */
export function cmsConfigYaml(
  config: CmsConfig,
  extend?: (config: CmsConfig) => CmsConfig,
): string {
  const final = extendCmsConfig(config, extend);
  return `# Written by @shinuchi/core at build. Every build rewrites it; change it through\n# shell({ cms: { extend } }) in astro.config.ts.\n${stringify(final, { lineWidth: 0 })}`;
}

/**
 * The name of each collection's New button, by collection: New Post, New Page and so on, from the
 * final config, so a fork's own collections are named too (M5.9; nav.ts). Sveltia's button says only
 * New, and no setting changes it. Collections of files, which have no New button, are left out.
 */
export function newEntryLabels(config: CmsConfig): Record<string, string> {
  const collections = Array.isArray(config.collections) ? config.collections : [];
  const labels: Record<string, string> = {};
  for (const c of collections as Record<string, unknown>[]) {
    if (typeof c.name !== 'string' || typeof c.folder !== 'string' || c.create === false) continue;
    const singular = [c.label_singular, c.label, c.name].find(
      (value): value is string => typeof value === 'string' && value !== '',
    );
    labels[c.name] = `New ${singular ?? c.name}`;
  }
  return labels;
}
