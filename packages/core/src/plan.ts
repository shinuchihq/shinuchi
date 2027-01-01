// What a build knows before Astro renders a page (Build tab, Integration lifecycle, astro:config:setup
// steps 1 to 5): the options, the settings, the build information, the modules that are on, the
// overrides and the facts shinuchi check enforces. astro:config:setup works it out once and every
// later step reads it, so nothing is half-known between hooks.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readBuildInfo, type BuildInfo } from './build-info.js';
import { originsOf } from './csp/config.js';
import {
  blockStyles,
  readBlockFiles,
  type BlockFiles,
  type BlockStyle,
} from './content/block-files.js';
import { readModuleBlocks, type ModuleBlocks } from './content/module-blocks.js';
import { Problems } from './errors.js';
import { loadSettings } from './settings/load.js';
import type { Settings } from './settings/schemas.js';
import { designUnder } from './looks/design.js';
import { readEdition, type ChosenLook } from './looks/read.js';
import { chooseTheme, designWith, type Themes } from './theme/choose.js';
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
const FIRST_PARTY_MODULES: ShellModule[] = [
  {
    name: 'blocks',
    settingsKey: 'blocks',
    clientJs: { pages: [], maxBytes: 8 * 1024 },
    degrade:
      'Charts keep their tables, explorers keep their settings and formulas, and simulations keep their pictures.',
  },
];

/** The font files a page may load (§10.4): weights times styles, a variable range counting once. */
const FONT_FILE_BUDGET = 4;

/** The settings a build uses. Under a look, `design` holds the look's colours, fonts and sizes. */
export interface SiteSettings extends Settings {
  /** The look design.json chooses, or null for the original design (CP-0023). */
  look: ChosenLook | null;
}

export interface SitePlan {
  root: string;
  /** The options as given, but `theme` is the one this build uses (CP-0001). */
  options: ShellOptions;
  /** The themes Settings → Design offers, and what its fields start from. */
  themes: Themes;
  settings: SiteSettings;
  /** design.json's own settings, which a look replaces; the editor's forms hold these. */
  original: Settings['design'];
  build: BuildInfo;
  /** The settings files read, for astro dev to watch. */
  settingsFiles: string[];
  /** The modules features.json turns on, first-party ones first. */
  modulesOn: ShellModule[];
  /** Components with a file in src/overrides/. */
  overrides: OverridableName[];
  /** Components an override or the theme replaces; the CMS preview draws core's in their place. */
  overridden: OverridableName[];
  /** The blocks the site's files and modules add, and those files (CP-0008). */
  blockFiles: Pick<BlockFiles, 'kinds' | 'files' | 'hashes'> & { styles: BlockStyle[] };
  /** What draws the blocks of the modules that are on (CP-0008, tier 3). */
  moduleBlocks: Pick<ModuleBlocks, 'components' | 'emails' | 'scripts'>;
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
  const { options: given, errors } = validateOptions(rawOptions);
  for (const error of errors) problems.error(error);

  const loaded = loadSettings({ root, command });
  problems.absorb(loaded.problems);

  // One theme for the whole build (CP-0001), its tokens under what design.json says.
  const chosen = chooseTheme(given, loaded.settings.design.theme);
  const { themes } = chosen;
  if (chosen.warning !== undefined) problems.warn(chosen.warning);
  const original = designWith(chosen.options.theme?.tokens, loaded.design);

  // The one place design.edition is read (CP-0023). Without a look nothing of the engine runs.
  const edition = readEdition(loaded.design.edition);
  for (const error of edition.errors) problems.error(error);
  for (const message of edition.warnings) problems.warn(message);
  const look = lookFor(edition.chosen, chosen.options, given, problems);
  const options = look === null ? chosen.options : given;
  const settings: SiteSettings = {
    ...loaded.settings,
    design: look === null ? original : designUnder(look, original),
    look,
  };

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

  // Read even while Post blocks are off: a use's plain list takes its labels from the file.
  const blockFiles = readBlockFiles(root);
  for (const message of blockFiles.warnings) problems.warn(message);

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
  const moduleBlocks = readModuleBlocks(
    root,
    modules,
    modulesOn,
    blockFiles.kinds.map((kind) => kind.name),
  );
  for (const message of moduleBlocks.errors) problems.error(message);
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
      themes,
      settings,
      original,
      build,
      settingsFiles: loaded.files,
      modulesOn,
      overrides,
      overridden,
      blockFiles: {
        kinds: [...blockFiles.kinds, ...moduleBlocks.kinds],
        files: blockFiles.files,
        hashes: blockFiles.hashes,
        styles: blockStyles(blockFiles.kinds),
      },
      moduleBlocks: {
        components: moduleBlocks.components,
        emails: moduleBlocks.emails,
        scripts: moduleBlocks.scripts,
      },
      katex: { version: katexVersion, css: `/_astro/katex/${katexVersion}/katex.min.css` },
      cacheDir: join(astroCacheDir, 'shinuchi'),
      checks: { contrast, fontFiles, origins },
    },
    problems,
  };
}

/** The look this build uses: a theme fixed in the site's code beats it, and it beats a chosen one. */
function lookFor(
  look: ChosenLook | null,
  options: ShellOptions,
  given: ShellOptions,
  problems: Problems,
): ChosenLook | null {
  if (look === null) return null;
  if (given.theme !== undefined) {
    problems.warn(
      `src/settings/design.json → edition.look: the site's code fixes the theme ${given.theme.name}, so the look ${look.name} isn't used. Take theme out of shell() in astro.config.ts to use it`,
    );
    return null;
  }
  if (options.theme !== undefined)
    problems.warn(
      `src/settings/design.json → theme: the look ${look.name} is on, so the theme ${options.theme.name} isn't used. Choose one of the two under Design`,
    );
  return look;
}
