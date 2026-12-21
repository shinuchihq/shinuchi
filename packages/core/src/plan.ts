// What a build knows before Astro renders a page (Build tab, Integration lifecycle, astro:config:setup
// steps 1 to 5): the options, the settings, the build information, the modules that are on, the
// overrides and the facts shinuchi check enforces. astro:config:setup works it out once and every
// later step reads it, so nothing is half-known between hooks.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readBuildInfo, type BuildInfo } from './build-info.js';
import { originsOf } from './csp/config.js';
import { Problems } from './errors.js';
import { loadSettings } from './settings/load.js';
import type { Settings } from './settings/schemas.js';
import { checkContrast, contrastMessage } from './theme/contrast.js';
import { validateOptions } from './options.js';
import {
  OVERRIDABLE_NAMES,
  type OverridableName,
  type ShellModule,
  type ShellOptions,
} from './types.js';

const require = createRequire(import.meta.url);

/** First-party modules ship inside core and start after 1.0 (§14). */
const FIRST_PARTY_MODULES: ShellModule[] = [];

/** The font files a page may load (§10.4): weights times styles, a variable range counting once. */
const FONT_FILE_BUDGET = 4;

export interface SitePlan {
  root: string;
  options: ShellOptions;
  settings: Settings;
  build: BuildInfo;
  /** The settings files read, for astro dev to watch. */
  settingsFiles: string[];
  /** The modules features.json turns on, first-party ones first. */
  modulesOn: ShellModule[];
  /** Components with a file in src/overrides/. */
  overrides: OverridableName[];
  /** Components an override or the theme replaces; the CMS preview draws core's in their place. */
  overridden: OverridableName[];
  /** KaTeX's version, and its stylesheet under /_astro/katex/<version>/. */
  katex: { version: string; css: string };
  /**
   * shinuchi/ inside Astro's cacheDir (node_modules/.astro/ unless the site changes it), the folder
   * Workers Builds keeps between builds once Build cache is on.
   */
  cacheDir: string;
  /** What shinuchi check enforces, found while planning (written to .shell/check.json). */
  checks: { contrast: string[]; fontFiles: number; origins: string[] };
}

/**
 * Plans a build of the site at `root`. Every problem is collected rather than thrown, so the build
 * reports them together; the plan is complete even when there are errors.
 */
export function planSite(
  root: string,
  rawOptions: ShellOptions | undefined,
  command: 'dev' | 'build' | 'preview' | 'sync',
  astroCacheDir: string = join(root, 'node_modules/.astro'),
): { plan: SitePlan; problems: Problems } {
  const problems = new Problems();
  const { options, errors } = validateOptions(rawOptions);
  for (const error of errors) problems.error(error);

  const loaded = loadSettings({ root, command });
  problems.absorb(loaded.problems);
  const { settings } = loaded;

  // The contrast check: a warning in the build, a failure in shinuchi check (§10.3).
  const contrast = checkContrast(settings.design.colors).map(contrastMessage);
  for (const message of contrast) problems.warn(message);
  const fontFiles = [settings.design.fonts.body, settings.design.fonts.heading].reduce(
    (sum, f) => sum + (f === null ? 0 : f.weights.length * f.styles.length),
    0,
  );
  if (fontFiles > FONT_FILE_BUDGET) {
    problems.warn(
      `src/settings/design.json → fonts: these choices need ${String(fontFiles)} font files on a page, and the budget is ${String(FONT_FILE_BUDGET)}. Choose fewer weights or styles, or a variable font, which holds every weight in one file.`,
    );
  }

  const build = readBuildInfo(root);
  if (build.repo === null) {
    problems.warn(
      'The repository could not be found, so /admin cannot sign in until SHELL_REPO is set. Set it as a build variable, such as owner/my-site',
    );
  }

  const modules = [...FIRST_PARTY_MODULES, ...(options.modules ?? [])];
  for (const key of ['name', 'settingsKey'] as const) {
    const seen = new Set<string>();
    for (const module of modules) {
      if (seen.has(module[key])) {
        problems.error(
          `Two modules are named "${module[key]}". Remove one of them from shell({ modules })`,
        );
      }
      seen.add(module[key]);
    }
  }
  const features = settings.features as Record<string, unknown>;
  const modulesOn = modules.filter(
    (m) => (features[m.settingsKey] as { enabled?: unknown } | undefined)?.enabled === true,
  );
  const declared = originsOf(modulesOn);
  const origins = [
    ...new Set([
      ...declared.script,
      ...declared.frame,
      ...declared.connect,
      ...declared.img,
      ...settings.features.frameOrigins,
    ]),
  ];

  const overrides = OVERRIDABLE_NAMES.filter((name) =>
    existsSync(join(root, 'src/overrides', `${name}.astro`)),
  );
  const overridden = OVERRIDABLE_NAMES.filter(
    (name) => overrides.includes(name) || options.theme?.components?.[name] !== undefined,
  );

  const katexVersion = (
    JSON.parse(readFileSync(require.resolve('katex/package.json'), 'utf8')) as { version: string }
  ).version;

  return {
    plan: {
      root,
      options,
      settings,
      build,
      settingsFiles: loaded.files,
      modulesOn,
      overrides,
      overridden,
      katex: { version: katexVersion, css: `/_astro/katex/${katexVersion}/katex.min.css` },
      cacheDir: join(astroCacheDir, 'shinuchi'),
      checks: { contrast, fontFiles, origins },
    },
    problems,
  };
}
