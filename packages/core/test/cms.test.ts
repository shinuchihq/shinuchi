// The generated CMS configuration and the admin page (Writer and CMS tab; §9.2, §9.5).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { z } from 'astro/zod';
import { describe, expect, it } from 'vitest';
import {
  adminPage,
  adminScript,
  editorFontFace,
  setupPage,
  subscribersPage,
} from '../src/cms/admin.js';
import {
  ago,
  checkCoverAlt,
  COVER_ALT_MESSAGE,
  describe as status,
  pendingFrom,
  publishing,
} from '../src/cms/browser/status.js';
import { cmsConfigProblems } from '../src/cms/check-config.js';
import { insertBlocks } from '../src/cms/browser/insert-blocks.js';
import { publishMode } from '../src/finish.js';
import type { BlockInfo } from '../src/markdown/block-file.js';
import { collectionOf } from '../src/cms/browser/nav.js';
import { isPostEditor } from '../src/cms/browser/post-form.js';
import {
  cmsConfig,
  cmsConfigYaml,
  componentIds,
  extendCmsConfig,
  newEntryLabels,
  timeZoneOptions,
  URL_NAME_PATTERN,
} from '../src/cms/config.js';
import { authorSchema, pageSchema, postSchema, tagSchema } from '../src/content/schemas.js';
import { RESERVED_SLUGS } from '../src/content/slugs.js';
import {
  homeSection,
  layoutSchema,
  settingsSchemas,
  type Settings,
} from '../src/settings/schemas.js';
import { STARTING_POINTS } from '../src/looks/looks.js';
import type { ChosenLook } from '../src/looks/read.js';
import type { CmsConfig, Field } from '../src/types.js';
import { parse } from 'yaml';

const settings = Object.fromEntries(
  Object.entries(settingsSchemas).map(([name, schema]) => [name, schema.parse({})]),
) as unknown as Settings;

const config = (overrides: Partial<Parameters<typeof cmsConfig>[0]> = {}) =>
  cmsConfig({ settings, repo: 'owner/my-site', branch: 'main', modules: [], ...overrides }) as {
    backend: Record<string, unknown>;
    media_folder: string;
    collections: {
      name: string;
      folder?: string;
      fields?: Field[];
      files?: { name: string; file: string; fields: Field[] }[];
    }[];
  };

const collection = (name: string) => {
  const found = config().collections.find((c) => c.name === name);
  if (found === undefined) throw new Error(name);
  return found;
};

// The keys of a Zod object schema, unwrapping defaults, optionals, nullables and transforms.
type Def = { type: string; innerType?: Schema; in?: Schema; shape?: Record<string, Schema> };
type Schema = { _zod: { def: Def } };
function objectShape(schema: Schema): Record<string, Schema> | null {
  let def = schema._zod.def;
  while (def.type !== 'object') {
    const inner = def.innerType ?? def.in;
    if (inner === undefined) return null;
    def = inner._zod.def;
  }
  return def.shape ?? null;
}

/** Each key path in the schema, and each field path in the CMS, down through nested objects. */
function schemaPaths(schema: Schema, prefix = ''): string[] {
  const shape = objectShape(schema);
  if (shape === null) return [];
  return Object.entries(shape).flatMap(([key, value]) => {
    const nested = objectShape(value);
    return nested === null
      ? [prefix + key]
      : [prefix + key, ...schemaPaths(value, `${prefix}${key}.`)];
  });
}
/** The JSON settings files; Custom CSS edits src/styles/custom.css, which has no schema. */
function settingsFiles(input: Partial<Parameters<typeof cmsConfig>[0]> = {}) {
  const settingsCollection = config(input).collections.find((c) => c.name === 'settings');
  return (settingsCollection?.files ?? []).filter((f) => f.name !== 'custom-css');
}
function fieldPaths(fields: Field[], prefix = ''): string[] {
  return fields.flatMap((field) => {
    const name = prefix + String(field.name);
    return field.widget === 'object' && Array.isArray(field.fields)
      ? [name, ...fieldPaths(field.fields as Field[], `${name}.`)]
      : [name];
  });
}

describe('the CMS configuration follows the schemas (§9.2)', () => {
  const cases: [string, Schema, Field[]][] = [
    ['posts', postSchema, collection('posts').fields ?? []],
    ['pages', pageSchema, collection('pages').fields ?? []],
    ['authors', authorSchema, collection('authors').fields ?? []],
    ['tags', tagSchema, collection('tags').fields ?? []],
    // design.json has the Design screen in place of a form (CP-0023).
    ...settingsFiles().map((file): [string, Schema, Field[]] => [
      file.name,
      settingsSchemas[file.name as keyof typeof settingsSchemas] as unknown as Schema,
      file.fields,
    ]),
  ];

  // Layout's Start from a preset is the editor's alone: the save hook turns it into sections.
  const CMS_ONLY = new Set(['body', 'preset']);
  it.each(cases)('%s has a field for every key, and no other', (name, schema, fields) => {
    const fromSchema = schemaPaths(schema);
    const fromCms = fieldPaths(fields).filter((p) => !CMS_ONLY.has(p));
    expect(fromCms.sort(), name).toEqual(fromSchema.sort());
  });

  it('gives each home section type a form with a field for every key, and no other', () => {
    // With a tag, since a site without one has no tag field to choose from.
    const home = settingsFiles({
      choices: { posts: [], tags: [{ slug: 'essays', title: 'Essays' }] },
    })
      .find((f) => f.name === 'layout')
      ?.fields.find((f) => f.name === 'home') as
      { types: { name: string; fields?: Field[] }[] } | undefined;
    const options = (homeSection as unknown as { options: Schema[] }).options;
    const fromSchema = Object.fromEntries(
      options.map((option) => {
        const keys = schemaPaths(option);
        const type = (objectShape(option)?.type as unknown as { value: string }).value;
        return [type, keys.filter((k) => k !== 'type').sort()];
      }),
    );
    const fromCms = Object.fromEntries(
      (home?.types ?? []).map((t) => [t.name, fieldPaths(t.fields ?? []).sort()]),
    );
    expect(fromCms).toEqual(fromSchema);
  });

  it('offers the site’s posts and tags, and keeps values the layout already holds', () => {
    const layoutFields = (input: Partial<Parameters<typeof cmsConfig>[0]>) => {
      const file = config(input)
        .collections.find((c) => c.name === 'settings')
        ?.files?.find((f) => f.name === 'layout');
      const home = file?.fields.find((f) => f.name === 'home') as unknown as {
        types: { name: string; fields: { name: string; options?: { value: string }[] }[] }[];
      };
      const field = (type: string, name: string) =>
        (
          home.types.find((t) => t.name === type)?.fields.find((f) => f.name === name)?.options ??
          []
        ).map((o) => o.value);
      return { field };
    };
    const gone = 'x'.repeat(26);
    const { field } = layoutFields({
      settings: {
        ...settings,
        layout: layoutSchema.parse({
          home: [
            { type: 'featured', post: gone },
            { type: 'posts', from: 'tag:old' },
          ],
        }),
      },
      choices: {
        posts: [{ id: 'a'.repeat(26), title: 'A post' }],
        tags: [{ slug: 'essays', title: 'Essays' }],
      },
    });
    expect(field('posts', 'from')).toEqual(['latest', 'tag:essays', 'tag:old']);
    expect(field('featured', 'post')).toEqual([
      'latest',
      'tag:essays',
      'tag:old',
      'a'.repeat(26),
      gone,
    ]);
    expect(field('tags', 'tags')).toEqual(['essays']);
  });

  it('gives every select at least one option, on a new site too, or Sveltia refuses to load', () => {
    const empties = (value: unknown, path: string): string[] => {
      if (Array.isArray(value)) return value.flatMap((v, i) => empties(v, `${path}[${String(i)}]`));
      if (typeof value !== 'object' || value === null) return [];
      const record = value as Record<string, unknown>;
      const own =
        record.widget === 'select' &&
        (!Array.isArray(record.options) || record.options.length === 0)
          ? [`${path}.${String(record.name)}`]
          : [];
      return [
        ...own,
        ...Object.entries(record).flatMap(([key, v]) => empties(v, `${path}.${key}`)),
      ];
    };
    const site = { title: 'A site', url: 'https://writer.example.com' };
    const fresh = config({ settings: { ...settings, site: { ...settings.site, ...site } } });
    expect(empties(fresh, 'config')).toEqual([]);
    const tagged = config({
      choices: { posts: [], tags: [{ slug: 'essays', title: 'Essays' }] },
    });
    expect(empties(tagged, 'config')).toEqual([]);
  });

  it('names a new tag’s file after the tag, typed once and never changed (CP-0009)', () => {
    expect(collection('tags')).toMatchObject({
      folder: 'src/content/tags',
      format: 'json',
      slug: { template: '{{title}}', editable: ['create'] },
    });
  });

  it('covers every settings file but design.json, which the Design screen edits', () => {
    expect(
      settingsFiles()
        .map((f) => f.name)
        .sort(),
    ).toEqual(
      Object.keys(settingsSchemas)
        .filter((name) => name !== 'design')
        .sort(),
    );
  });

  it('edits custom.css as raw text in a CSS code editor (M2.6; Writer and CMS tab)', () => {
    const file = (collection('settings').files ?? []).find((f) => f.name === 'custom-css');
    expect(file).toMatchObject({
      label: 'Custom CSS',
      file: 'src/styles/custom.css',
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
    });
  });

  it('makes every settings field optional, so a missing key never blocks a save', () => {
    const required = (fields: Field[]): string[] =>
      fields.flatMap((f) => [
        ...(f.required === false ? [] : [String(f.name)]),
        ...(f.widget === 'object' ? required((f.fields as Field[] | undefined) ?? []) : []),
      ]);
    // A group with an On switch is always shown; the switch's default fills it
    // (tests/e2e/features.spec.ts).
    const shown: Record<string, string[]> = { features: ['blocks'], newsletter: ['welcome'] };
    for (const file of collection('settings').files ?? [])
      expect(required(file.fields)).toEqual(shown[file.name] ?? []);
  });

  it('accepts exactly the URL names the schema accepts', () => {
    const cms = new RegExp(URL_NAME_PATTERN);
    const samples = [
      'why-i-left',
      'a',
      'x'.repeat(80),
      'x'.repeat(81),
      'Why',
      'a--b',
      '-a',
      'a-',
      ...RESERVED_SLUGS,
      'archives',
      'pages',
    ];
    for (const slug of samples) {
      expect(cms.test(slug), slug).toBe(pageSchema.safeParse({ title: 't', slug }).success);
    }
  });

  it('accepts exactly the tags a post’s schema accepts', () => {
    const tags = (collection('posts').fields ?? []).find((f) => f.name === 'tags') as
      { field: { pattern: [string, string] } } | undefined;
    const cms = new RegExp(tags?.field.pattern[0] ?? '$^');
    const valid = (tag: string) =>
      postSchema.safeParse({ id: 'a'.repeat(26), title: 't', date: '2026-11-01', tags: [tag] })
        .success;
    for (const tag of [
      'essays',
      'a',
      'x'.repeat(40),
      'x'.repeat(41),
      'Essays',
      'a--b',
      '-a',
      'a b',
    ])
      expect(cms.test(tag), tag).toBe(valid(tag));
  });

  it('holds a new tag under Tags to the rule and message of a post’s tags', () => {
    const post = (collection('posts').fields ?? []).find((f) => f.name === 'tags') as
      { field: { pattern: [string, string] } } | undefined;
    const tags = collection('tags') as unknown as { slug: { pattern: [string, string] } };
    expect(tags.slug.pattern).toEqual(post?.field.pattern);
    const pattern = new RegExp(tags.slug.pattern[0]);
    expect(pattern.test('x'.repeat(40))).toBe(true);
    expect(pattern.test('x'.repeat(41))).toBe(false);
  });

  it('starts new posts as drafts, with Send as email from the newsletter setting', () => {
    const fields = collection('posts').fields ?? [];
    expect(fields.find((f) => f.name === 'draft')?.default).toBe(true);
    const email = fields.find((f) => f.name === 'email')?.fields as Field[];
    expect(email.find((f) => f.name === 'send')?.default).toBe(settings.newsletter.defaultSend);
  });

  it('adds the formula boxes only with math on', () => {
    const body = (math: boolean) =>
      (
        config({ settings: { ...settings, features: { ...settings.features, math } } })
          .collections[0]?.fields ?? []
      ).find((f) => f.name === 'body')?.editor_components;
    expect(body(false)).toEqual(['image', 'code-block', 'table', 'hr']);
    expect(body(true)).toEqual(['image', 'code-block', 'table', 'hr', 'math-block', 'math-inline']);
    // Checklists are off in Sveltia by default; the title is the only top heading.
    const buttons = config({ settings }).collections[0]?.fields?.find((f) => f.name === 'body')
      ?.buttons as string[];
    expect(buttons).toContain('task-list');
    expect(buttons).not.toContain('heading-one');
    // Sveltia 0.266+ would otherwise save a captioned image as raw <figure> HTML.
    expect(
      config({ settings }).collections[0]?.fields?.find((f) => f.name === 'body')?.captioned_images,
    ).toBe(false);
    expect(
      adminScript({ repo: 'o/n', siteUrl: 'https://example.com', math: true, timezone: 'UTC' }),
    ).toContain("id: 'math-inline'");
    expect(
      adminScript({ repo: 'o/n', siteUrl: 'https://example.com', math: false, timezone: 'UTC' }),
    ).not.toContain('registerEditorComponent');
  });

  it('puts every path under the site folder when the site is not at the repository root', () => {
    const c = config({ prefix: 'examples/kitchen-sink/' });
    expect(c.media_folder).toBe('examples/kitchen-sink/public/media');
    expect(c.collections.map((x) => x.folder).filter(Boolean)).toEqual([
      'examples/kitchen-sink/src/content/posts',
      'examples/kitchen-sink/src/content/pages',
      'examples/kitchen-sink/src/content/authors',
      'examples/kitchen-sink/src/content/tags',
    ]);
    expect(c.collections.find((x) => x.name === 'settings')?.files?.map((f) => f.file)[0]).toBe(
      'examples/kitchen-sink/src/settings/site.json',
    );
  });

  it('converts JPEG, PNG, WebP and HEIC uploads to WebP, and keeps GIF and SVG as they are', () => {
    const library = (
      config() as unknown as {
        media_libraries: { default: { config: { transformations: Record<string, unknown> } } };
      }
    ).media_libraries.default.config;
    expect(Object.keys(library.transformations).sort()).toEqual(['heic', 'jpeg', 'png', 'webp']);
    expect(library.transformations).not.toHaveProperty('raster_image');
    expect(library.transformations.jpeg).toEqual({
      format: 'webp',
      quality: 85,
      width: 2400,
      height: 2400,
    });
  });

  it('leaves the repository empty when the build cannot tell it', () => {
    expect(config({ repo: null }).backend.repo).toBe('');
  });

  it('skips the build on save only when saves wait for Publish Changes (CP-0019)', () => {
    expect(config({ publishChanges: true }).backend.skip_ci).toBe(true);
    expect(config().backend).not.toHaveProperty('skip_ci');
  });

  it('makes saves wait for Publish Changes from the start, built from main or live (CP-0020)', () => {
    expect(publishMode('', 'live')).toEqual({ canPublish: true, publishChanges: true });
    // Built from main, as the Deploy button leaves it: publishing puts its commit on main too.
    expect(publishMode('', 'main')).toEqual({ canPublish: true, publishChanges: true });
  });

  it('offers publishing from live to no other build, but follows one made by hand', () => {
    const never = { canPublish: false, publishChanges: false };
    expect(publishMode('', null)).toEqual(never);
    expect(publishMode('', 'some-preview')).toEqual(never);
    expect(publishMode('sites/blog/', 'live-sites-shop')).toEqual(never);
    expect(publishMode('sites/blog/', 'live')).toEqual({ canPublish: true, publishChanges: true });
  });

  it('gives a site in a folder of a larger repository a branch of its own', () => {
    expect(publishMode('sites/blog/', 'main')).toEqual({ canPublish: true, publishChanges: false });
    expect(publishMode('sites/blog/', 'live-sites-blog')).toEqual({
      canPublish: true,
      publishChanges: true,
    });
  });

  it('lists no stock photo service, since the admin policy blocks them', () => {
    expect(config()).toMatchObject({ media_libraries: { stock_assets: false } });
  });

  it('offers UTC and the site zone in the time zone picker (CP-0002)', () => {
    const zones = timeZoneOptions('Asia/Kolkata');
    expect(zones).toContain('UTC');
    expect(zones).toContain('Asia/Kolkata');
    expect(new Set(zones).size).toBe(zones.length);
  });

  it('lists zones under their current names, and keeps a site’s older one', () => {
    const zones = timeZoneOptions('UTC');
    expect(zones).toEqual(expect.arrayContaining(['Asia/Kolkata', 'Europe/Kyiv']));
    expect(zones).not.toContain('Asia/Calcutta');
    expect(timeZoneOptions('Asia/Calcutta')).toEqual(
      expect.arrayContaining(['Asia/Calcutta', 'Asia/Kolkata']),
    );
  });

  it('lets a fork extend a copy of the config', () => {
    const original = config();
    const yaml = cmsConfigYaml(original, (c) => ({ ...c, publish_mode: 'preview' }));
    expect(yaml).toContain('publish_mode: preview');
    expect(original).toHaveProperty('publish_mode', 'simple');
    expect(() => cmsConfigYaml(original, () => [] as unknown as Record<string, unknown>)).toThrow(
      /extend/,
    );
  });
});

// The finished file, after the settings, the modules and a fork have had their say.
describe('the finished configuration (§9.2)', () => {
  const math = { ...settings, features: { ...settings.features, math: true } };
  const choices = {
    posts: [{ id: 'a'.repeat(26), title: 'A post' }],
    tags: [{ slug: 'essays', title: 'Essays' }],
  };
  const module: Parameters<typeof cmsConfig>[0]['modules'][number] = {
    name: 'podcast',
    settingsKey: 'podcast',
    cmsFields: [
      {
        target: 'posts',
        fields: [{ name: 'audio', label: 'Audio', widget: 'string', required: false }],
      },
    ],
    degrade: 'The player is left out.',
  };
  const sites: Record<string, Partial<Parameters<typeof cmsConfig>[0]>> = {
    'a new, empty site': {},
    'a site with posts and tags': { choices },
    'math on': { settings: math },
    'Post blocks on, with a block file': {
      settings: {
        ...settings,
        features: { ...settings.features, blocks: { ...settings.features.blocks, enabled: true } },
      },
      blockKinds: ['maker/kind'],
    },
    'a site in a folder': { prefix: 'sites/blog/' },
    'Publish Changes on': { publishChanges: true },
    'a module on': { modules: [module] },
    'a layout whose post and tag are gone': {
      settings: {
        ...settings,
        layout: layoutSchema.parse({
          home: [
            { type: 'featured', post: 'z'.repeat(26) },
            { type: 'posts', from: 'tag:old' },
          ],
        }),
      },
      choices,
    },
  };
  const facts = (components = componentIds(false)) => ({
    repo: 'owner/my-site',
    branch: 'main',
    components,
  });

  // The schema Sveltia publishes with the pinned version, from the installed package.
  const schema = JSON.parse(
    readFileSync(
      new URL('../node_modules/@sveltia/cms/schema/sveltia-cms.json', import.meta.url),
      'utf8',
    ),
  ) as object;
  const valid = new Ajv({ strict: false, validateFormats: false }).compile(schema);

  it.each(Object.entries(sites))('is one Sveltia accepts: %s', (_, input) => {
    const file: unknown = parse(cmsConfigYaml(config(input)));
    valid(file);
    expect(valid.errors ?? []).toEqual([]);
    const { math: mathOn, blocks } = input.settings?.features ?? settings.features;
    const components = componentIds(mathOn, blocks.enabled, input.blockKinds);
    expect(cmsConfigProblems(file as CmsConfig, facts(components))).toEqual([]);
  });

  it('is checked against a schema that does refuse a mistake', () => {
    expect(valid({ ...config(), publish_mode: 'sometimes' })).toBe(false);
  });

  const broken = (change: (c: ReturnType<typeof config>) => void) => {
    const copy = structuredClone(config());
    change(copy);
    return cmsConfigProblems(copy, facts());
  };
  const posts = (c: ReturnType<typeof config>) =>
    c.collections.find((x) => x.name === 'posts')?.fields as Field[];

  it('names a repeated collection, field, type or choice', () => {
    expect(broken((c) => c.collections.push({ name: 'posts', fields: [] }))).toEqual([
      "The editor's configuration → collections: two are named posts. Give each its own name",
    ]);
    expect(broken((c) => posts(c).push({ name: 'title', label: 'T', widget: 'string' }))).toEqual([
      "The editor's configuration → posts: two fields are named title. Give each its own name",
    ]);
    expect(
      broken((c) =>
        posts(c).push({ name: 'mood', label: 'Mood', widget: 'select', options: ['a', 'a'] }),
      ),
    ).toEqual(["The editor's configuration → posts.mood: it offers a twice. Keep one"]);
  });

  it('names an empty choice, a relation to nothing, and a component nobody registers', () => {
    expect(
      broken((c) =>
        posts(c).push(
          { name: 'mood', label: 'Mood', widget: 'select', options: [] },
          { name: 'show', label: 'Show', widget: 'relation', collection: 'shows' },
          {
            name: 'by',
            label: 'By',
            widget: 'relation',
            collection: 'authors',
            value_field: 'nickname',
          },
          { name: 'note', label: 'Note', widget: 'markdown', editor_components: ['math-inline'] },
        ),
      ).map((p) => p.replace("The editor's configuration → ", '')),
    ).toEqual([
      'posts.mood: it has no options, and the editor would not start. Add one or drop the field',
      'posts.show: it looks in shows, which is not a collection. Correct it',
      'posts.by: authors has no field named nickname. Correct value_field',
      "posts.note: editor_components lists math-inline, which this editor doesn't have. Remove it",
    ]);
  });

  it('keeps the editor and Publish Changes on one repository and branch', () => {
    const problems = broken((c) => {
      c.backend.branch = 'drafts';
      c.backend.repo = 'owner/other';
    });
    expect(problems).toHaveLength(2);
    expect(problems.join()).toContain('saves would never go live');
    // A build that can't tell the repository starts no editor, so there is nothing to compare.
    expect(
      cmsConfigProblems(config({ repo: null }), { repo: null, branch: null, components: [] }),
    ).toEqual([]);
  });

  it('offers in the Insert menu exactly what the admin script registers', () => {
    for (const on of [false, true]) {
      const script = adminScript({
        repo: 'o/n',
        siteUrl: 'https://example.com',
        math: on,
        timezone: 'UTC',
      });
      const registered = [...script.matchAll(/registerEditorComponent\(\{\s*id: '([^']+)'/g)].map(
        (m) => m[1],
      );
      expect(registered).toEqual(componentIds(on));
    }
    const kind = {
      name: 'maker/kind',
      title: 'Kind',
      description: 'A block file.',
      author: 'Maker',
      license: 'MIT',
      tier: 1,
      fields: [],
    } as unknown as BlockInfo;
    expect(insertBlocks([kind]).map(({ id }) => id)).toEqual(
      componentIds(false, true, ['maker/kind']),
    );
  });
});

// The editor accepts nothing the build refuses: each CMS limit is at least as strict as the schema's.
// The schemas are read as JSON Schema (input side), so a limit is compared, not re-stated.
describe('the CMS limits are the schemas’ limits (§9.5)', () => {
  type Json = Record<string, unknown> & {
    properties?: Record<string, Json>;
    items?: Json;
    anyOf?: Json[];
    oneOf?: Json[];
    enum?: unknown[];
    const?: unknown;
    $ref?: string;
  };
  type CmsField = Field & {
    fields?: CmsField[];
    field?: CmsField;
    types?: (CmsField & { name: string })[];
  };
  const { toJSONSchema } = z;

  // Deliberate: a new entry starts as a draft, and Send as email follows Settings → Newsletter.
  const OWN_DEFAULTS = new Set(['posts:draft', 'pages:draft', 'posts:email.send']);

  function check(name: string, schema: unknown, fields: CmsField[]): string[] {
    const root = toJSONSchema(schema as z.ZodType, { io: 'input', unrepresentable: 'any' }) as Json;
    const defs = (root.$defs ?? {}) as Record<string, Json>;
    const plain = (node: Json | undefined): Json => {
      let n = node ?? {};
      if (n.$ref !== undefined) n = defs[n.$ref.split('/').pop() ?? ''] ?? {};
      const options = (n.anyOf ?? []).map(plain).filter((o) => o.type !== 'null');
      return options.length === 1 && options[0] !== undefined ? { ...n, ...options[0] } : n;
    };
    const problems: string[] = [];
    const walk = (list: CmsField[], node: Json, prefix: string) => {
      for (const field of list) {
        const path = `${prefix}${String(field.name)}`;
        const s = plain(node.properties?.[String(field.name)]);
        const at = `${name}:${path}`;
        const f = field as Record<string, unknown>;
        const num = (k: string) => (typeof f[k] === 'number' ? f[k] : undefined);
        const lim = (k: string) => (typeof s[k] === 'number' ? s[k] : undefined);
        // An empty optional field is left out of the file (omit_empty_optional_fields).
        const atLeast = (cms: number | undefined, min: number | undefined, label: string) => {
          if (min !== undefined && Math.max(cms ?? 0, 1) < min)
            problems.push(`${at}: ${label} ${String(cms)} below ${String(min)}`);
        };
        const atMost = (cms: number | undefined, max: number | undefined, label: string) => {
          if (max !== undefined && (cms === undefined || cms > max))
            problems.push(`${at}: ${label} ${String(cms)} above ${String(max)}`);
        };
        if (field.widget === 'number') {
          atLeast(num('min'), lim('minimum'), 'min');
          atMost(num('max'), lim('maximum'), 'max');
          if (s.type === 'integer' && f.value_type !== 'int')
            problems.push(`${at}: not an integer`);
        }
        const pattern = Array.isArray(f.pattern) ? String(f.pattern[0]) : '';
        const length = /^\^(?:\.|\[\\s\\S\])\{(\d+),(\d+)\}\$$/.exec(pattern);
        if (length !== null) {
          atLeast(Number(length[1]), lim('minLength'), 'shortest');
          atMost(Number(length[2]), lim('maxLength'), 'longest');
        } else if (
          s.type === 'string' &&
          lim('maxLength') !== undefined &&
          field.widget !== 'relation'
        ) {
          if (!/\{\d*,?\d+\}|\(\?=\.\{1,\d+\}\$\)/.test(pattern))
            problems.push(`${at}: no length limit, the schema's is ${String(lim('maxLength'))}`);
        }
        const values = (field.widget === 'select' ? ((f.options ?? []) as unknown[]) : []).map(
          (o) => (typeof o === 'object' && o !== null ? (o as { value: unknown }).value : o),
        );
        const allowed = field.multiple === true ? plain(s.items).enum : s.enum;
        if (field.widget === 'select' && allowed !== undefined) {
          if (JSON.stringify([...values].sort()) !== JSON.stringify([...allowed].sort()))
            problems.push(
              `${at}: options ${JSON.stringify(values)}, schema ${JSON.stringify(allowed)}`,
            );
        }
        if (field.widget === 'list' || field.multiple === true) {
          if (f.required !== false) atLeast(num('min'), lim('minItems'), 'fewest');
          else if ((lim('minItems') ?? 0) > 1) atLeast(num('min'), lim('minItems'), 'fewest');
          atMost(num('max'), lim('maxItems'), 'most');
        }
        if (f.default !== undefined && s.default !== undefined && !OWN_DEFAULTS.has(at)) {
          const cms = JSON.stringify(f.default);
          const own = JSON.stringify(s.default);
          if (cms !== own) problems.push(`${at}: default ${cms}, schema ${own}`);
        }
        if (field.widget === 'object' && field.fields) walk(field.fields, s, `${path}.`);
        const items = plain(s.items);
        if (field.widget === 'list' && field.fields) walk(field.fields, items, `${path}[].`);
        if (field.widget === 'list' && field.field)
          walk([field.field], { properties: { [String(field.field.name)]: items } }, `${path}[].`);
        for (const type of field.types ?? []) {
          const option = (items.oneOf ?? [])
            .map(plain)
            .find((o) => plain(o.properties?.type).const === type.name);
          if (option === undefined) problems.push(`${at}: no schema for the ${type.name} section`);
          else walk(type.fields ?? [], option, `${path}[${type.name}].`);
        }
      }
    };
    walk(fields, plain(root), '');
    return problems;
  }

  const cases: [string, unknown, CmsField[]][] = [
    ['posts', postSchema, collection('posts').fields ?? []],
    ['pages', pageSchema, collection('pages').fields ?? []],
    ['authors', authorSchema, collection('authors').fields ?? []],
    ['tags', tagSchema, collection('tags').fields ?? []],
    ...settingsFiles().map((file): [string, unknown, CmsField[]] => [
      file.name,
      settingsSchemas[file.name as keyof typeof settingsSchemas],
      file.fields as CmsField[],
    ]),
  ];

  it.each(cases)(
    '%s: lengths, ranges, options, list sizes and defaults',
    (name, schema, fields) => {
      expect(check(name, schema, fields)).toEqual([]);
    },
  );

  it('notices a limit that drifts', () => {
    const drifted = [
      { name: 'measure', widget: 'number', min: 40, max: 90, value_type: 'int' },
      { name: 'scale', widget: 'select', options: ['small', 'medium'], default: 'medium' },
      { name: 'radius', widget: 'number', min: 0, max: 16, default: 6, value_type: 'int' },
    ] as CmsField[];
    expect(check('design', settingsSchemas.design, drifted)).toEqual([
      'design:measure: min 40 below 50',
      'design:scale: options ["small","medium"], schema ["small","medium","large"]',
      'design:radius: default 6, schema 4',
    ]);
    const site = [
      { name: 'title', widget: 'string', pattern: ['^.{1,101}$', ''] },
      { name: 'social', widget: 'list', max: 11, fields: [{ name: 'label', widget: 'string' }] },
    ] as CmsField[];
    expect(check('site', settingsSchemas.site, site)).toEqual([
      'site:title: longest 101 above 100',
      'site:social: most 11 above 10',
      "site:social[].label: no length limit, the schema's is 40",
    ]);
  });
});

// M5.9: an editor a writer can find their way around (§2, §9).
describe('finding one’s way in the editor', () => {
  type Entry = Record<string, unknown>;
  const all = () => config().collections as unknown as Entry[];

  it('gives each collection and each settings screen an icon of its own', () => {
    const icons = all()
      .filter((c) => !('divider' in c))
      .map((c) => c.icon);
    expect(icons).toEqual(['edit_note', 'description', 'person', 'sell', 'settings']);
    const files = collection('settings').files as unknown as Entry[];
    const fileIcons = files.map((f) => f.icon);
    expect(fileIcons.every((icon) => typeof icon === 'string' && icon !== '')).toBe(true);
    expect(new Set(fileIcons).size).toBe(files.length);
  });

  it('puts a line between the writing and the site’s settings, and names them Site settings', () => {
    expect(all().map((c) => ('divider' in c ? '—' : c.name))).toEqual([
      'posts',
      'pages',
      'authors',
      'tags',
      '—',
      'settings',
    ]);
    expect(collection('settings')).toMatchObject({ label: 'Site settings' });
    for (const c of all().filter((c) => !('divider' in c)))
      expect(typeof c.description).toBe('string');
  });

  it('names the site on the sign-in page, with its logo or else its favicon', () => {
    const plain = config() as unknown as Entry;
    expect(plain.app_title).toBe(settings.site.title);
    expect(plain.logo).toEqual({ src: settings.site.favicon, show_in_header: false });
    const withLogo = config({
      settings: { ...settings, site: { ...settings.site, logo: '/media/logo.png' } },
    }) as unknown as Entry;
    expect(withLogo.logo).toEqual({ src: '/media/logo.png', show_in_header: false });
  });

  it('shows posts and pages as tables, with the publish date formatted', () => {
    expect(collection('posts')).toMatchObject({
      table_columns: [
        'title',
        { field: "{{date | date('D MMM YYYY')}}", label: 'Publish time' },
        'draft',
        'tags',
      ],
    });
    expect(collection('pages')).toMatchObject({ table_columns: ['title', 'draft', 'layout'] });
  });

  it('puts a post’s Body after its Subtitle and a page’s after Draft, and keeps the front matter’s keys in their saved order', () => {
    const names = (c: string) => (collection(c).fields ?? []).map((f) => String(f.name));
    // A post's settings follow its body, behind Post settings (CP-0018 A4).
    expect(names('posts').indexOf('body')).toBe(names('posts').indexOf('subtitle') + 1);
    expect(names('pages').indexOf('body')).toBe(names('pages').indexOf('draft') + 1);
    // Body isn't a front matter key, so the keys Sveltia writes keep the order they had before M5.9.
    expect(names('posts').filter((n) => n !== 'body')).toEqual([
      'id',
      'title',
      'subtitle',
      'date',
      'updated',
      'draft',
      'visibility',
      'authors',
      'tags',
      'description',
      'cover',
      'coverAlt',
      'slug',
      'aliases',
      'canonical',
      'email',
      'import',
    ]);
    expect(names('pages').filter((n) => n !== 'body')).toEqual([
      'title',
      'description',
      'draft',
      'slug',
      'layout',
    ]);
  });

  it('names each collection’s New button after what it makes, a fork’s collections included', () => {
    const extended = extendCmsConfig(config(), (c) => ({
      ...c,
      collections: [
        ...(c.collections as Entry[]),
        { name: 'notes', label: 'Notes', label_singular: 'Note', folder: 'src/content/notes' },
        { name: 'fixed', label: 'Fixed', folder: 'src/content/fixed', create: false },
      ],
    }));
    expect(newEntryLabels(extended)).toEqual({
      posts: 'New Post',
      pages: 'New Page',
      authors: 'New Author',
      tags: 'New Tag',
      notes: 'New Note',
    });
  });

  it('reads the collection from the editor’s address', () => {
    expect(collectionOf('#/collections/posts')).toBe('posts');
    expect(collectionOf('#/collections/posts/new')).toBe('posts');
    expect(collectionOf('#/collections/my%20notes?x=1')).toBe('my notes');
    expect(collectionOf('#/assets')).toBeUndefined();
  });
});

describe('the admin page', () => {
  it('writes a script that parses, with the formula code exactly as designed', () => {
    const script = adminScript({
      repo: 'o/n',
      siteUrl: 'https://example.com',
      math: true,
      timezone: 'UTC',
    });
    // The constructor of async functions parses a body that uses await, as a module may.
    const AsyncFunction = (
      Object.getPrototypeOf(async function () {}) as { constructor: new (body: string) => unknown }
    ).constructor;
    expect(() => new AsyncFunction(script)).not.toThrow();
    expect(script).toContain(String.raw`pattern: /^\$\$([\s\S]*?)\$\$$/m,`);
    expect(script).toContain("toBlock: (d) => '$$' + d.tex + '$$',");
    expect(script).toContain(
      String.raw`pattern: /(?<![\$\\\w])\$(?![\s$])([^$\n]*?[^\s$\\])\$(?![\d$])/,`,
    );
  });

  it('gives Get started and the subscriber tools the editor’s look, not the site’s (M5.9)', () => {
    for (const html of [setupPage('My site'), subscribersPage('My site')]) {
      expect(html).toContain('<link rel="stylesheet" href="/admin/admin-page.css">');
      expect(html).toContain('<script type="module" src="/admin/editor-look.js"></script>');
      expect(html).not.toContain('cms-preview.css');
    }
  });

  it('declares Sveltia’s interface font while its bundle carries it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-font-'));
    expect(editorFontFace(dir)).toBe('');
    mkdirSync(join(dir, 'assets'));
    expect(editorFontFace(dir)).toBe('');
    writeFileSync(join(dir, 'assets', 'source-sans-3-latin-wght-normal-Ab_1-Ab_1.woff2'), '');
    expect(editorFontFace(dir)).toContain(
      "src: url('/admin/sveltia/assets/source-sans-3-latin-wght-normal-Ab_1-Ab_1.woff2')",
    );
  });

  it('escapes the site title', () => {
    expect(adminPage('Ana & <Bo>')).toContain('<title>Admin – Ana &amp; &lt;Bo&gt;</title>');
  });

  it('writes the build constants into the start-up script', () => {
    const script = adminScript({
      repo: 'o/n',
      siteUrl: 'https://example.com',
      math: false,
      timezone: 'UTC',
    });
    expect(script.startsWith('// Written by @shinuchi/core at build.')).toBe(true);
    expect(script).toContain(
      'const SHELL = {"repo":"o/n","siteUrl":"https://example.com","math":false,"timezone":"UTC"};',
    );
    expect(script.indexOf('CMS_MANUAL_INIT')).toBeLessThan(
      script.indexOf("import('./sveltia/index.js')"),
    );
  });

  it('starts the page preview before the editor, and keeps the editor if the preview fails', () => {
    const script = adminScript({
      repo: 'o/n',
      siteUrl: 'https://example.com',
      math: false,
      timezone: 'UTC',
    });
    expect(script).toMatch(
      /try \{\n.*\n\s+\(await import\('\.\/preview\/preview\.js'\)\)\.register\(CMS\);\n\s+\} catch/,
    );
    expect(script.indexOf("import('./preview/preview.js')")).toBeLessThan(
      script.indexOf('CMS.init('),
    );
  });
});

describe('the status line (§9.4)', () => {
  const minute = 60_000;
  const t = Date.parse('2026-11-12T10:00:00Z');

  it.each([
    [{ builtAt: null, savedAt: null }, 'Checking the site…', 'plain'],
    [{ builtAt: t - 3 * minute, savedAt: null }, 'Site rebuilt 3 minutes ago.', 'plain'],
    [
      { builtAt: t - 3 * minute, savedAt: t - 20_000 },
      'Publishing… usually about 2 minutes.',
      'plain',
    ],
    [
      { builtAt: t - 3 * minute, savedAt: t - minute },
      'Publishing… usually about 2 minutes (1 minute so far).',
      'plain',
    ],
    [
      { builtAt: t - 5 * minute, savedAt: t - 4 * minute },
      'Publishing… taking longer than usual (4 minutes so far). Changes made while it publishes go live together in the next build.',
      'plain',
    ],
    [
      { builtAt: t - minute, savedAt: t - 2 * minute },
      'Your change is live. Site rebuilt 1 minute ago.',
      'good',
    ],
    [
      { builtAt: t - 20 * minute, savedAt: t - 10 * minute },
      "The site hasn't rebuilt since your change. Check the build log in Cloudflare.",
      'warn',
    ],
  ])('%j says %j', (state, text, tone) => {
    expect(status({ now: t, needsAttention: 0, ...state })).toEqual({ text, tone });
  });

  it('names the live branch when a site built from live has not rebuilt (CP-0020)', () => {
    // Publish Changes was pressed after the save, and no build has landed since.
    const stale = {
      now: t,
      needsAttention: 0,
      builtAt: t - 20 * minute,
      savedAt: t - 12 * minute,
      publishAt: t - 10 * minute,
    };
    expect(status({ ...stale, fromLive: true }).text).toBe(
      "The site hasn't rebuilt since your change. In Cloudflare, check the build log, and that Production branch is still live.",
    );
  });

  it('tells a site not yet built from live that saves go live, and where to set it up', () => {
    const message = status({
      now: t,
      needsAttention: 0,
      builtAt: t - 3 * minute,
      savedAt: null,
      publishSetup: true,
    });
    expect(message).toEqual({
      text: 'Site rebuilt 3 minutes ago. Your saves go live as you make them.',
      tone: 'plain',
      link: {
        href: '/admin/#/pages/setup',
        text: 'To publish them together with Publish Changes, finish Get started.',
      },
    });
  });

  it('waits for the build of the newest commit, not just a build that finished after the save', () => {
    // Saves queued behind a running build: the next build to finish can be of an older commit.
    const queued = { now: t, needsAttention: 0, builtAt: t - 10_000, savedAt: t - minute };
    const older = { ...queued, pending: { count: 2, building: true } };
    expect(status(older).text).toBe('Publishing… usually about 2 minutes (1 minute so far).');
    expect(publishing(older)).toBe(true);
    const newest = { ...queued, pending: { count: 0, building: false } };
    expect(status(newest).tone).toBe('good');
    expect(publishing(newest)).toBe(false);
    // Without GitHub's answer, the times decide.
    expect(status({ ...queued, pending: null }).tone).toBe('good');
  });

  it('never calls a save live by its time alone on a site built from live (CP-0020)', () => {
    // GitHub's answer is missing, and live was rebuilt (a scheduled post) after the save.
    const saved = {
      now: t,
      needsAttention: 0,
      builtAt: t - minute,
      savedAt: t - 2 * minute,
      pending: null,
      fromLive: true,
    };
    expect(status(saved)).toEqual({
      text: 'Saved. Select Publish Changes at the top to put your saved changes live.',
      tone: 'warn',
      publish: true,
    });
    expect(publishing(saved)).toBe(false);
    // Published after the save, and built after that: live.
    expect(status({ ...saved, publishAt: t - 90_000 }).tone).toBe('good');
    // A site built from main still goes by the times.
    expect(status({ ...saved, fromLive: false }).tone).toBe('good');
  });

  it('counts saves that skipped the build until Publish Changes is pressed (CP-0019)', () => {
    const saved = { now: t, needsAttention: 0, builtAt: t - 30 * minute, savedAt: t - 3_000 };
    expect(status({ ...saved, pending: { count: 1, building: false } })).toEqual({
      text: '1 saved change not published yet. Select Publish Changes at the top to put it live together.',
      tone: 'warn',
      publish: true,
    });
    const three = { ...saved, pending: { count: 3, building: false } };
    expect(status(three).text).toMatch(/^3 saved changes not published yet\./);
    // Waiting saves don't make the line check every 20 seconds, nor turn stale.
    expect(publishing(three)).toBe(false);
    expect(status({ ...three, now: t + 60 * minute }).tone).toBe('warn');
    expect(status({ ...three, now: t + 60 * minute }).text).toMatch(/not published yet/);
    // Pressed: publishing until GitHub shows the commit, then until its build lands.
    const asked = { ...three, publishAt: t };
    expect(status(asked).text).toBe('Publishing… usually about 2 minutes.');
    expect(publishing(asked)).toBe(true);
    expect(status({ ...asked, pending: { count: 4, building: true } }).text).toMatch(
      /^Publishing…/,
    );
    expect(status({ ...asked, pending: { count: 0, building: false } }).tone).toBe('good');
  });

  it('reads GitHub’s compare answer', () => {
    const commit = (message: string) => ({ commit: { message } });
    expect(
      pendingFrom({
        status: 'ahead',
        ahead_by: 2,
        commits: [commit('[skip ci] Update Post “a”'), commit('[skip ci] Create Post “b”')],
      }),
    ).toEqual({ count: 2, building: false });
    expect(
      pendingFrom({
        status: 'ahead',
        ahead_by: 2,
        commits: [commit('[skip ci] Update Post “a”'), commit('Publish changes')],
      }),
    ).toEqual({ count: 2, building: true });
    expect(pendingFrom({ status: 'identical', ahead_by: 0, commits: [] })).toEqual({
      count: 0,
      building: false,
    });
    // A rewritten branch, or an answer of another shape, leaves it to the times.
    expect(pendingFrom({ status: 'diverged', ahead_by: 1, commits: [] })).toBeNull();
    expect(pendingFrom({ message: 'Not Found' })).toBeNull();
  });

  it('counts every save as waiting on a site built from live (CP-0020)', () => {
    const commit = (message: string) => ({ commit: { message } });
    const saves = [commit('Update Post “a”'), commit('Create Post “b”')];
    expect(pendingFrom({ status: 'ahead', ahead_by: 2, commits: saves }, true)).toEqual({
      count: 2,
      building: false,
    });
    // After a scheduled post's empty rebuild commit on live, main's saves still count.
    expect(pendingFrom({ status: 'diverged', ahead_by: 2, commits: saves }, true)).toEqual({
      count: 2,
      building: false,
    });
  });

  it('puts a send that needs attention first', () => {
    expect(status({ now: t, builtAt: t, savedAt: null, needsAttention: 1 }).tone).toBe('bad');
  });

  it('counts time in plain words', () => {
    expect(ago(30_000)).toBe('less than a minute ago');
    expect(ago(90 * minute)).toBe('1 hour ago');
    expect(ago(50 * 60 * minute)).toBe('2 days ago');
  });

  const entry = (data: Record<string, unknown>) => ({
    get: (key: string) => (key === 'data' ? { get: (k: string) => data[k] } : undefined),
  });

  it('cancels a save with a cover and no description', () => {
    expect(() => {
      checkCoverAlt({ entry: entry({ cover: 'lake.webp', coverAlt: ' ' }) });
    }).toThrow(COVER_ALT_MESSAGE);
    expect(() => {
      checkCoverAlt({ entry: entry({ cover: 'lake.webp', coverAlt: 'A lake' }) });
    }).not.toThrow();
    expect(() => {
      checkCoverAlt({ entry: entry({}) });
    }).not.toThrow();
  });
});

describe('the writing-focused post form (CP-0018 A4)', () => {
  it('applies to a new or existing post only', () => {
    expect(isPostEditor('#/collections/posts/new')).toBe(true);
    expect(isPostEditor('#/collections/posts/entries/a-walk/index')).toBe(true);
    expect(isPostEditor('#/collections/posts')).toBe(false);
    expect(isPostEditor('#/collections/pages/new')).toBe(false);
    expect(isPostEditor('#/collections/settings/entries/site')).toBe(false);
  });
});

it('offers Post blocks even while off, and Chart in both body menus only when on', () => {
  for (const enabled of [false, true]) {
    const cms = config({
      settings: {
        ...settings,
        features: { ...settings.features, blocks: { enabled, places: [] } },
      },
    });
    const features = cms.collections
      .flatMap((c) => c.files ?? [])
      .find((f) => f.name === 'features');
    expect(features?.fields.find((f) => f.name === 'blocks')).toMatchObject({
      label: 'Post blocks',
      required: true,
      fields: [
        { name: 'enabled', default: false, required: false },
        { name: 'places', label_singular: 'Place', widget: 'list', required: false },
      ],
    });
    for (const name of ['posts', 'pages']) {
      const field = cms.collections
        .find((c) => c.name === name)
        ?.fields?.find((f) => f.name === 'body');
      expect((field?.editor_components as string[]).includes('chart')).toBe(enabled);
      expect((field?.editor_components as string[]).includes('explorer')).toBe(enabled);
    }
  }
});

describe('a post and a page under a look (CP-0023)', () => {
  const names = (kind: 'posts' | 'pages', look: ChosenLook | null) =>
    config({ settings: { ...settings, look } })
      .collections.find((c) => c.name === kind)
      ?.fields?.map((f) => f.name) ?? [];
  const chosen = (mode: ChosenLook['mode']): ChosenLook => ({
    name: 'Literary',
    look: STARTING_POINTS.Literary,
    mode,
  });

  it('offer Opening on posts, and Translation on both', () => {
    expect(names('posts', chosen('adaptive'))).toEqual(
      expect.arrayContaining(['composition', 'translation']),
    );
    expect(names('pages', chosen('adaptive'))).toContain('translation');
    expect(names('pages', chosen('adaptive'))).not.toContain('composition');
  });

  it('hide Opening when every cover opens the same way', () => {
    expect(names('posts', chosen('fixed'))).toContain('translation');
    expect(names('posts', chosen('fixed'))).not.toContain('composition');
  });

  it('leave the style of the home sections to the look', () => {
    const styles = (look: ChosenLook | null) =>
      settingsFiles({ settings: { ...settings, look } })
        .find((f) => f.name === 'layout')
        ?.fields.flatMap((f) => (f.types as { name: string; fields: Field[] }[] | undefined) ?? [])
        .filter(({ fields }) => fields.some((f) => f.name === 'style'))
        .map(({ name }) => name);
    expect(styles(null)).toEqual(['featured', 'posts']);
    expect(styles(chosen('adaptive'))).toEqual([]);
  });

  it('offer neither in the original design', () => {
    for (const kind of ['posts', 'pages'] as const) {
      expect(names(kind, null)).not.toContain('composition');
      expect(names(kind, null)).not.toContain('translation');
    }
  });
});
