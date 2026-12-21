import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { authorSchema, pageSchema, postSchema } from '../src/content/schemas.js';
import { loadSettings } from '../src/settings/load.js';
import {
  designSchema,
  navigationSchema,
  redirectsSchema,
  siteSchema,
} from '../src/settings/schemas.js';

const firstIssue = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => {
  const issue = result.error?.issues[0];
  return issue ? `${issue.path.join('.')}: ${issue.message}` : null;
};

const minimalPost = {
  id: 'pm3fqk7c2xw5ze4tb6nd3ryla2',
  title: 'Why I left',
  date: '2026-11-02T09:00',
};

describe('post schema', () => {
  it('fills the defaults', () => {
    const post = postSchema.parse(minimalPost);
    expect(post).toMatchObject({
      draft: false,
      visibility: 'public',
      tags: [],
      aliases: [],
      email: { send: false, test: false },
    });
  });

  it('keeps unknown keys, so forks can add fields', () => {
    expect(postSchema.parse({ ...minimalPost, mood: 'calm' })).toHaveProperty('mood', 'calm');
  });

  it('says how long a title is when it is too long', () => {
    expect(firstIssue(postSchema.safeParse({ ...minimalPost, title: 'x'.repeat(214) }))).toBe(
      'title: at most 200 characters; this one has 214',
    );
  });

  it('names a date that does not exist', () => {
    expect(firstIssue(postSchema.safeParse({ ...minimalPost, date: '2026-13-02' }))).toBe(
      'date: "2026-13-02" is not a date. Use the form 2026-11-02T09:00',
    );
  });

  it('says a missing required field is required', () => {
    expect(firstIssue(postSchema.safeParse({ id: minimalPost.id, date: minimalPost.date }))).toBe(
      'title: is required',
    );
  });

  it('requires coverAlt with cover, and drops the leading ./ the CMS leaves out', () => {
    expect(firstIssue(postSchema.safeParse({ ...minimalPost, cover: './photo.webp' }))).toBe(
      'coverAlt: required when cover is set. Describe the image in a sentence',
    );
    expect(
      postSchema.parse({ ...minimalPost, cover: './photo.webp', coverAlt: 'A lake' }).cover,
    ).toBe('photo.webp');
    expect(
      postSchema.parse({ ...minimalPost, cover: 'photo.webp', coverAlt: 'A lake' }).cover,
    ).toBe('photo.webp');
  });

  it('refuses a cover that is not an image beside index.md', () => {
    expect(
      postSchema.safeParse({ ...minimalPost, cover: './talk.pdf', coverAlt: 'x' }).success,
    ).toBe(false);
    expect(
      postSchema.safeParse({ ...minimalPost, cover: '../other/photo.webp', coverAlt: 'x' }).success,
    ).toBe(false);
  });

  it('refuses reserved slugs and aliases (§8.1)', () => {
    expect(firstIssue(postSchema.safeParse({ ...minimalPost, slug: 'archive' }))).toBe(
      'slug: "archive" is reserved for the site\'s own pages. Choose another slug',
    );
    expect(postSchema.safeParse({ ...minimalPost, aliases: ['admin'] }).success).toBe(false);
    // The not-found page's own address (CP-0015).
    expect(postSchema.safeParse({ ...minimalPost, slug: '404' }).success).toBe(false);
  });

  it('drops duplicate tags and allows at most 20', () => {
    expect(postSchema.parse({ ...minimalPost, tags: ['essay', 'essay', 'notes'] }).tags).toEqual([
      'essay',
      'notes',
    ]);
    const tooMany = Array.from({ length: 21 }, (_, i) => `t${String(i)}`);
    expect(firstIssue(postSchema.safeParse({ ...minimalPost, tags: tooMany }))).toBe(
      'tags: at most 20 tags',
    );
  });

  it('checks the id the CMS writes', () => {
    expect(postSchema.safeParse({ ...minimalPost, id: 'PM3FQK7C2XW5ZE4TB6ND3RYLA2' }).success).toBe(
      false,
    );
  });
});

describe('page and author schemas', () => {
  it('fills page defaults and checks the layout', () => {
    expect(pageSchema.parse({ title: 'About' })).toMatchObject({ draft: false, layout: 'default' });
    expect(firstIssue(pageSchema.safeParse({ title: 'About', layout: 'full' }))).toBe(
      'layout: expected default, wide or bare',
    );
  });

  it('checks author links and avatar paths', () => {
    // CP-0011: both pictures are shown unless switched off; a banner is a /media/ path like the photo.
    expect(authorSchema.parse({ name: 'Ada' })).toEqual({
      name: 'Ada',
      links: [],
      showPhoto: true,
      showBanner: true,
    });
    expect(authorSchema.safeParse({ name: 'Ada', banner: '/media/b.webp' }).success).toBe(true);
    expect(authorSchema.safeParse({ name: 'Ada', banner: 'b.webp' }).success).toBe(false);
    expect(
      authorSchema.safeParse({ name: 'Ada', avatar: 'https://example.com/a.jpg' }).success,
    ).toBe(false);
    expect(
      authorSchema.safeParse({ name: 'Ada', links: [{ label: 'Site', url: 'http://example.com' }] })
        .success,
    ).toBe(false);
  });
});

describe('settings schemas', () => {
  it('fills every default from an empty file', () => {
    expect(siteSchema.parse({})).toMatchObject({
      title: 'My site',
      url: 'https://example.com',
      timezone: 'UTC',
      author: 'me',
      favicon: '/favicon.svg',
    });
    expect(navigationSchema.parse({}).header).toEqual([
      { label: 'Archive', url: '/archive/' },
      { label: 'Subscribe', url: '/subscribe/' },
    ]);
    expect(designSchema.parse({})).toMatchObject({
      scale: 'medium',
      measure: 68,
      homeLayout: 'list',
      radius: 4,
    });
  });

  it('fills the rest of a palette that sets one colour', () => {
    const design = designSchema.parse({ colors: { light: { accent: '#0055aa' } } });
    expect(design.colors.light).toEqual({
      background: '#fbfaf7',
      text: '#1c1b19',
      muted: '#4f4b45',
      accent: '#0055aa',
      border: '#8a847b',
    });
    expect(design.colors.dark.accent).toBe('#ff8f84');
  });

  it('gives the design’s message for a bad colour (§7.5)', () => {
    expect(firstIssue(designSchema.safeParse({ colors: { light: { accent: 'red' } } }))).toBe(
      'colors.light.accent: expected a hex colour such as #b4232c',
    );
  });

  it('accepts a site address with or without the final slash, and nothing else', () => {
    expect(siteSchema.parse({ url: 'https://example.com/' }).url).toBe('https://example.com');
    expect(siteSchema.safeParse({ url: 'https://example.com/blog' }).success).toBe(false);
    expect(siteSchema.safeParse({ url: 'http://example.com' }).success).toBe(false);
  });

  it('accepts UTC and Asia/Kolkata as time zones (CP-0002)', () => {
    expect(siteSchema.parse({ timezone: 'Asia/Kolkata' }).timezone).toBe('Asia/Kolkata');
    expect(siteSchema.safeParse({ timezone: 'Mars/Olympus_Mons' }).success).toBe(false);
  });
});

describe('redirect rules', () => {
  const rule = (to: string, from = '/old/') =>
    firstIssue(redirectsSchema.safeParse({ rules: [{ from, to }] }));

  it("refuses a target that _redirects would split or a browser couldn't decode", () => {
    expect(rule('/new/')).toBeNull();
    expect(rule('/50%25-off/')).toBeNull();
    expect(rule('/my page/')).toBe(
      'rules.0.to: expected no spaces; write a space in an address as %20',
    );
    expect(rule('/50%-off/')).toBe(
      'rules.0.to: a % must start an escape such as %20; write a % sign as %25',
    );
    expect(rule('/new/', '/100%zz/')).toBe(
      'rules.0.from: a % must start an escape such as %20; write a % sign as %25',
    );
  });
});

describe('loadSettings', () => {
  let root = '';
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  const site = (files: Record<string, string>, favicon = true) => {
    root = mkdtempSync(join(tmpdir(), 'shinuchi-settings-'));
    mkdirSync(join(root, 'src', 'settings'), { recursive: true });
    mkdirSync(join(root, 'public'), { recursive: true });
    if (favicon) writeFileSync(join(root, 'public', 'favicon.svg'), '<svg/>');
    for (const [name, body] of Object.entries(files))
      writeFileSync(join(root, 'src', 'settings', name), body);
    return root;
  };

  it('warns about missing files and takes their defaults', () => {
    const { settings, problems } = loadSettings({ root: site({}), command: 'dev' });
    expect(settings.site.title).toBe('My site');
    expect(problems.errors).toEqual([]);
    expect(problems.warnings).toContain(
      'src/settings/design.json is missing, so every setting in it takes its default.',
    );
  });

  it('names the line and column of invalid JSON', () => {
    const { problems } = loadSettings({
      root: site({ 'site.json': '{\n  "title": "x",\n}\n' }),
      command: 'dev',
    });
    expect(problems.errors[0]).toMatch(
      /^src\/settings\/site\.json: this file isn't valid JSON \(line 3, column \d+\)\. Undo the last change/,
    );
  });

  it('reports a field error in the design’s form', () => {
    const { problems } = loadSettings({
      root: site({ 'design.json': '{"colors":{"light":{"accent":"red"}}}' }),
      command: 'dev',
    });
    expect(problems.errors).toEqual([
      'src/settings/design.json → colors.light.accent: expected a hex colour such as #b4232c.',
    ]);
  });

  it('requires a favicon that exists in public/', () => {
    const { problems } = loadSettings({ root: site({}, false), command: 'dev' });
    expect(problems.errors).toEqual([
      "src/settings/site.json → favicon: /favicon.svg isn't a file in public/. Upload it, or choose another file.",
    ]);
  });

  it('checks the newsletter keys only while it is on', () => {
    const files = {
      'site.json': '{"url":"https://writer.example.com"}',
      'newsletter.json': '{"enabled":true,"fromEmail":"me@elsewhere.example.org"}',
    };
    const { problems } = loadSettings({ root: site(files), command: 'dev' });
    expect(problems.errors).toEqual([
      "src/settings/newsletter.json → fromEmail: me@elsewhere.example.org isn't on the site's domain, writer.example.com. Use an address on that domain.",
      'src/settings/newsletter.json → startedAt: required while the newsletter is on. Posts dated before it are never emailed.',
    ]);
  });

  it('takes Resend without a segment id, since the Worker uses the one Get started made', () => {
    const files = {
      'site.json': '{"url":"https://writer.example.com","postalAddress":"1 Example Road"}',
      'newsletter.json':
        '{"enabled":true,"provider":"resend","fromEmail":"me@writer.example.com","startedAt":"2026-12-12T00:00"}',
    };
    expect(loadSettings({ root: site(files), command: 'dev' }).problems.errors).toEqual([]);
  });

  it('warns about the example address only in a production build', () => {
    expect(
      loadSettings({ root: site({}), command: 'build' }).problems.warnings.some((w) =>
        w.includes('still https://example.com'),
      ),
    ).toBe(true);
    expect(
      loadSettings({ root: site({}), command: 'dev' }).problems.warnings.some((w) =>
        w.includes('still https://example.com'),
      ),
    ).toBe(false);
  });
});
