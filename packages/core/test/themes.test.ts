// The theme picker (CP-0001): which installed theme a build uses, what a theme's tokens change, and
// what Settings → Design offers and saves.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { followTheme } from '../src/cms/browser/status.js';
import { cmsConfig } from '../src/cms/config.js';
import { validateOptions } from '../src/options.js';
import { planSite } from '../src/plan.js';
import { DEFAULT_PALETTES } from '../src/settings/schemas.js';
import type { Field, ShellOptions, ShellTheme } from '../src/types.js';

const roots: string[] = [];

/** A site whose design.json holds `design`; undefined leaves the file out. */
function site(design?: unknown, files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'shell-themes-'));
  roots.push(root);
  const all: Record<string, string> = { 'public/favicon.svg': '<svg/>', ...files };
  if (design !== undefined) all['src/settings/design.json'] = JSON.stringify(design);
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const PAPER: ShellTheme = {
  name: 'paper',
  components: { Footer: './themes/paper/Footer.astro' },
  styles: ['./themes/paper/paper.css'],
};
const INK_LIGHT = {
  background: '#ffffff',
  text: '#101820',
  muted: '#3d4852',
  accent: '#0b4f9c',
  border: '#6b7785',
};
const INK: ShellTheme = {
  name: 'ink',
  components: {
    Footer: './themes/ink/Footer.astro',
    Callout: './themes/ink/Callout.astro',
  },
  styles: ['./themes/ink/ink.css'],
  tokens: {
    colors: { light: INK_LIGHT, dark: { ...DEFAULT_PALETTES.dark, accent: '#8ec5ff' } },
    measure: 72,
    radius: 0,
  },
};
const BOTH: ShellOptions = { themes: [PAPER, INK] };

const themeWarnings = (warnings: readonly string[]) => warnings.filter((w) => /theme/i.test(w));

beforeAll(() => {
  vi.stubEnv('SHELL_REPO', 'owner/my-site');
  vi.stubEnv('SHELL_BUILD_TIME', '2026-11-06T09:30:00Z');
});
afterAll(() => {
  vi.unstubAllEnvs();
});
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('choosing the theme', () => {
  const plan = (options: ShellOptions | undefined, design?: unknown) =>
    planSite(site(design), options, 'build');

  it('leaves a site with neither option as it was', () => {
    const { plan: made, problems } = plan(undefined);
    expect(made.options).toEqual({});
    expect(made.overridden).toEqual([]);
    expect(made.settings.design.colors).toEqual(DEFAULT_PALETTES);
    expect(made.themes).toMatchObject({ installed: [], pinned: null });
    expect(themeWarnings(problems.warnings)).toEqual([]);
  });

  it.each([
    ['no key', BOTH, {}, undefined],
    ['default', BOTH, { theme: 'default' }, undefined],
    ['an installed theme', BOTH, { theme: 'ink' }, INK],
    [
      'the code’s choice, whatever the file says',
      { ...BOTH, theme: PAPER },
      { theme: 'ink' },
      PAPER,
    ],
    ['a theme only the code names', { theme: INK }, {}, INK],
    ['the code’s choice, over a name nobody knows', { theme: INK }, { theme: 'gone' }, INK],
  ] as const)('uses %s', (_, options, design, expected) => {
    const { plan: made, problems } = plan(options, design);
    expect(problems.errors).toEqual([]);
    expect(themeWarnings(problems.warnings)).toEqual([]);
    expect(made.options.theme).toBe(expected);
    expect([...made.overridden].sort()).toEqual(Object.keys(expected?.components ?? {}).sort());
  });

  it.each(['missing-name', 'Ink', '../ink', '@someone/theme', '__proto__', ''])(
    'falls back to the default for %j, with one warning, and looks nothing up',
    (name) => {
      const { plan: made, problems } = plan({ themes: [PAPER] }, { theme: name });
      expect(problems.errors).toEqual([]);
      expect(made.options.theme).toBeUndefined();
      expect(themeWarnings(problems.warnings)).toEqual([
        `src/settings/design.json → theme: no theme named ${JSON.stringify(name)} is installed, so the site uses the default theme. Choose another under Design, or add it to shell({ themes }) in astro.config.ts.`,
      ]);
    },
  );

  it('refuses a theme that isn’t text', () => {
    const { problems } = plan(BOTH, { theme: ['ink'] });
    expect(problems.errors).toEqual([
      'src/settings/design.json → theme: expected the name of an installed theme, or default.',
    ]);
  });

  it('keeps src/overrides/ above the theme', () => {
    const root = site({ theme: 'ink' }, { 'src/overrides/Footer.astro': '<footer />' });
    const { plan: made } = planSite(root, BOTH, 'build');
    expect(made.overrides).toEqual(['Footer']);
    expect([...made.overridden].sort()).toEqual(['Callout', 'Footer']);
  });

  it('changes neither the caller’s options nor the next site', () => {
    const options: ShellOptions = structuredClone(BOTH);
    const before = structuredClone(options);
    const [one, two] = [site({ theme: 'ink' }), site({ theme: 'paper' })];
    const names = [one, two, two, one, site()].map(
      (root) => planSite(root, options, 'build').plan.options.theme?.name,
    );
    expect(names).toEqual(['ink', 'paper', 'paper', 'ink', undefined]);
    expect(options).toEqual(before);
  });
});

describe('checking shell({ themes })', () => {
  const errors = (themes: unknown) => validateOptions({ themes }).errors;

  it('names the member and the problem', () => {
    expect(errors([PAPER, { name: 'Ink!' }])).toEqual([
      expect.stringMatching(/^shell\(\): options\.themes\[1\]\.name: expected a lowercase slug/),
    ]);
    expect(errors([PAPER, { name: 'ink', components: { Sidebar: './S.astro' } }])).toEqual([
      expect.stringMatching(
        /^shell\(\): options\.themes\[1\]\.components: component names must be/,
      ),
    ]);
    expect(errors(PAPER)).toHaveLength(1);
  });

  it('refuses two themes with one name, and one named default', () => {
    expect(errors([PAPER, INK, { name: 'paper' }])).toEqual([
      'shell(): options.themes[2].name: another theme is already named "paper"',
    ]);
    expect(errors([{ name: 'default' }])).toEqual([
      'shell(): options.themes[0].name: default is the name of Shinuchi’s own look; choose another',
    ]);
  });

  it('checks each theme’s tokens as design.json is checked', () => {
    const wrong = { name: 'x', tokens: { colors: { light: { accent: 'red' } }, measure: 20 } };
    expect(errors([PAPER, wrong])).toEqual([
      'shell(): options.themes[1].tokens.colors.light.accent: expected a hex colour such as #b4232c',
      'shell(): options.themes[1].tokens.measure: expected a whole number from 50 to 90',
    ]);
    expect(validateOptions({ theme: wrong }).errors).toHaveLength(2);
  });
});

describe('a theme’s tokens', () => {
  const design = (raw: unknown, options: ShellOptions = BOTH) =>
    planSite(site(raw), options, 'build').plan.settings.design;

  it('are the defaults under design.json, key by key', () => {
    const made = design({ theme: 'ink', colors: { light: { accent: '#7a1f5c' } }, radius: 8 });
    expect(made.colors.light).toEqual({ ...INK_LIGHT, accent: '#7a1f5c' });
    expect(made.colors.dark.accent).toBe('#8ec5ff');
    expect(made).toMatchObject({ measure: 72, radius: 8, scale: 'medium', homeLayout: 'list' });
  });

  it('apply to a theme set in code too', () => {
    expect(design({}, { theme: INK }).colors.light).toEqual(INK_LIGHT);
  });

  it('take the default for what they leave out', () => {
    const tokens = { colors: { light: { accent: '#0b4f9c' } } } as unknown as ShellTheme['tokens'];
    expect(design({}, { theme: { name: 'x', ...(tokens && { tokens }) } }).colors).toEqual({
      ...DEFAULT_PALETTES,
      light: { ...DEFAULT_PALETTES.light, accent: '#0b4f9c' },
    });
  });

  it('give a font whole, which the file replaces whole or turns off', () => {
    const font = {
      family: 'Literata',
      provider: 'fontsource' as const,
      weights: ['200 900'],
      styles: ['normal' as const, 'italic' as const],
    };
    const theme: ShellTheme = { name: 'x', tokens: { fonts: { body: font, heading: font } } };
    const own = { family: 'Inter', provider: 'google', weights: ['400'], styles: ['normal'] };
    expect(design({}, { theme }).fonts).toEqual({ body: font, heading: font });
    expect(design({ fonts: { body: own, heading: null } }, { theme }).fonts).toEqual({
      body: own,
      heading: null,
    });
  });

  it('change only what a theme may set, and keep unknown settings', () => {
    const tokens = { homeLayout: 'cards', theme: 'paper', extra: 1 } as ShellTheme['tokens'];
    const made = design({ kept: 'yes' }, { theme: { name: 'x', ...(tokens && { tokens }) } });
    expect(made).toMatchObject({ homeLayout: 'list', theme: 'default', kept: 'yes' });
    expect(made).not.toHaveProperty('extra');
  });

  it('are what the contrast and font checks read', () => {
    const pale: ShellTheme = {
      name: 'pale',
      tokens: {
        colors: { light: { ...INK_LIGHT, text: '#cccccc' }, dark: { ...DEFAULT_PALETTES.dark } },
      },
    };
    const { plan, problems } = planSite(site({ theme: 'pale' }), { themes: [pale] }, 'build');
    expect(plan.checks.contrast.length).toBeGreaterThan(0);
    expect(problems.warnings.join('\n')).toContain('#cccccc');
    expect(planSite(site(), { themes: [pale] }, 'build').plan.checks.contrast).toEqual([]);
  });

  it('leave a broken design.json to its own error', () => {
    const { plan, problems } = planSite(site({ theme: 'ink', measure: 5 }), BOTH, 'build');
    expect(problems.errors).toHaveLength(1);
    expect(plan.settings.design.measure).toBe(68);
  });
});

describe('Settings → Design', () => {
  const form = (options: ShellOptions, design: unknown = {}) => {
    const { plan } = planSite(site(design), options, 'build');
    const config = cmsConfig({
      settings: plan.settings,
      repo: 'owner/my-site',
      branch: 'main',
      modules: [],
      themes: plan.themes,
    }) as { collections: { files?: { name: string; fields: Field[] }[] }[] };
    const file = config.collections.flatMap((c) => c.files ?? []).find((f) => f.name === 'design');
    return (file?.fields ?? []) as unknown as Record<string, unknown>[];
  };
  const field = (fields: Record<string, unknown>[], name: string) =>
    fields.find((f) => f.name === name);

  it('offers no choice while no theme is installed', () => {
    expect(field(form({}), 'theme')).toBeUndefined();
    expect(field(form({ theme: INK }), 'theme')).toBeUndefined();
  });

  it('lists the default and each installed theme once, first in the form', () => {
    const fields = form(BOTH);
    expect(fields[0]).toMatchObject({
      name: 'theme',
      widget: 'select',
      options: [
        { label: 'Default', value: 'default' },
        { label: 'paper', value: 'paper' },
        { label: 'ink', value: 'ink' },
      ],
      default: 'default',
    });
    expect(String(fields[0]?.hint)).not.toContain('astro.config.ts');
  });

  it('says why a choice has no effect while the code sets the theme', () => {
    expect(field(form({ ...BOTH, theme: PAPER }), 'theme')?.hint).toBe(
      'This site’s code sets the theme to paper, so a choice here changes nothing. To choose here, take theme out of shell() in astro.config.ts.',
    );
  });

  it('gives a way back while the file names a theme that is gone', () => {
    expect(field(form({}, { theme: 'gone' }), 'theme')?.options).toEqual([
      { label: 'Default', value: 'default' },
    ]);
  });

  it('starts each field from the theme in use', () => {
    const fields = form(BOTH, { theme: 'ink' });
    expect(field(fields, 'measure')?.default).toBe(72);
    expect(field(fields, 'radius')?.default).toBe(0);
    expect(JSON.stringify(field(fields, 'colors'))).toContain(INK_LIGHT.accent);
    expect(field(form(BOTH), 'measure')?.default).toBe(68);
  });
});

class FakeMap {
  constructor(private readonly value: Record<string, unknown>) {}
  get(key: string): unknown {
    return this.value[key];
  }
  has(key: string): boolean {
    return key in this.value;
  }
  set(key: string, value: unknown): FakeMap {
    return new FakeMap({ ...this.value, [key]: value });
  }
  delete(key: string): FakeMap {
    return new FakeMap(
      Object.fromEntries(Object.entries(this.value).filter(([name]) => name !== key)),
    );
  }
  plain(): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(this.value).map(([k, v]) => [k, v instanceof FakeMap ? v.plain() : v]),
    );
  }
}
const map = (value: Record<string, unknown>): FakeMap =>
  new FakeMap(
    Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        typeof v === 'object' && v !== null && !Array.isArray(v)
          ? map(v as Record<string, unknown>)
          : v,
      ]),
    ),
  );

describe('followTheme', () => {
  const defaults = planSite(site({ theme: 'default' }), BOTH, 'build').plan.themes.defaults;
  const save = (data: Record<string, unknown>, path = 'src/settings/design.json') => {
    const result = followTheme(defaults)({ entry: map({ path, data }) });
    return result === undefined ? undefined : (result as unknown as FakeMap).plain();
  };
  const filled = {
    theme: 'ink',
    colors: { light: { ...DEFAULT_PALETTES.light }, dark: { ...DEFAULT_PALETTES.dark } },
    fonts: { body: null, heading: null },
    scale: 'medium',
    measure: 68,
    homeLayout: 'list',
    postWidth: 'narrow',
    radius: 4,
    kept: 'yes',
  };

  it('saves only what differs from the theme, so the next theme brings its own look', () => {
    const saved = save(filled);
    expect(saved).toEqual({
      theme: 'ink',
      colors: { light: {}, dark: {} },
      fonts: {},
      homeLayout: 'list',
      postWidth: 'narrow',
      kept: 'yes',
    });
    const { plan } = planSite(site(saved), BOTH, 'build');
    expect(plan.settings.design.colors.light).toEqual(INK_LIGHT);
  });

  it('keeps the writer’s own choices, and reads a colour in either case', () => {
    const own = {
      ...filled,
      colors: {
        light: { ...DEFAULT_PALETTES.light, accent: '#7A1F5C' },
        dark: { ...DEFAULT_PALETTES.dark, text: DEFAULT_PALETTES.dark.text.toUpperCase() },
      },
      fonts: { body: { family: 'Inter' }, heading: null },
      measure: 60,
    };
    expect(save(own)).toMatchObject({
      colors: { light: { accent: '#7A1F5C' }, dark: {} },
      fonts: { body: { family: 'Inter' } },
      measure: 60,
    });
  });

  it('leaves other files, and a site with nothing to follow, alone', () => {
    expect(save(filled, 'src/settings/site.json')).toBeUndefined();
    expect(
      followTheme(undefined)({ entry: map({ path: 'src/settings/design.json', data: filled }) }),
    ).toBeUndefined();
  });
});
