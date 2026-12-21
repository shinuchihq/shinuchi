// Core's virtual modules (Build tab, Integration lifecycle; Interfaces tab, overrides).
// - virtual:shell/settings     the validated settings and the build information
// - virtual:shell/post-images  import.meta.glob of every image under src/content/posts/
// - virtual:shell/media        the size and hash of every image under public/media/
// - virtual:shell/tokens.css   the design tokens, written to Astro's codegen folder
// - virtual:shell/styles.css   theme styles, then src/styles/custom.css, after core's CSS
// - virtual:shell/components/<Name>  an override beats a theme's component, which beats core's
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isoSeconds } from '../content/dates.js';
import { IMAGE_EXTENSIONS } from '../images/image-src.js';
import type { MediaLibrary } from '../images/media.js';
import type { SitePlan } from '../plan.js';
import { OVERRIDABLE_NAMES, type ShellTheme } from '../types.js';

/** The parts of a Vite plugin core uses; structural, so core needs no direct Vite dependency. */
export interface VitePluginLike {
  name: string;
  enforce?: 'pre' | 'post';
  resolveId?: (
    this: { resolve: (source: string, importer?: string) => Promise<{ id: string } | null> },
    id: string,
    importer?: string,
  ) => Promise<string | null | undefined> | string | null | undefined;
  load?: (id: string) => Promise<string | null | undefined> | string | null | undefined;
}

export interface VirtualState {
  plan: SitePlan;
  packageRoot: string;
  generator: string;
  /** Absolute paths of files written to Astro's codegen folder. */
  tokensFile: string;
  stylesFile: string;
  /** public/media/, scanned once per build for the pages and astro:build:done alike. */
  media: MediaLibrary;
}

const SETTINGS = 'virtual:shell/settings';
const POST_IMAGES = 'virtual:shell/post-images';
const MEDIA = 'virtual:shell/media';
const COMPONENT_PREFIX = 'virtual:shell/components/';

export function virtualModules(state: VirtualState): VitePluginLike {
  return {
    name: '@shinuchi/core:virtual-modules',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (id === SETTINGS || id === POST_IMAGES || id === MEDIA) return `\0${id}`;
      if (id === 'virtual:shell/tokens.css') return state.tokensFile;
      if (id === 'virtual:shell/styles.css') return state.stylesFile;
      if (id.startsWith(COMPONENT_PREFIX)) {
        const name = id.slice(COMPONENT_PREFIX.length);
        if (!(OVERRIDABLE_NAMES as readonly string[]).includes(name)) return null;
        const { root, options } = state.plan;
        const override = join(root, 'src/overrides', `${name}.astro`);
        if (existsSync(override)) return override;
        const fromTheme =
          options.theme?.components?.[name as keyof NonNullable<ShellTheme['components']>];
        if (fromTheme !== undefined) {
          if (isAbsolute(fromTheme)) return fromTheme;
          if (fromTheme.startsWith('.')) return join(root, fromTheme);
          return (await this.resolve(fromTheme, importer))?.id ?? null;
        }
        return join(state.packageRoot, 'src/components', `${name}.astro`);
      }
      return null;
    },
    async load(id) {
      if (id === `\0${SETTINGS}`) return settingsModule(state.plan, state.generator);
      if (id === `\0${MEDIA}`)
        return `export const media = ${JSON.stringify(await state.media.index())};\n`;
      if (id === `\0${POST_IMAGES}`) {
        // Every case of each extension, as the loader and the cover schema take Photo.Jpg too.
        return `export const images = import.meta.glob('/src/content/posts/**/*.${IMAGE_GLOB}', { import: 'default' });\n`;
      }
      return null;
    },
  };
}

/** {[wW][eE][bB][pP],…}: a glob can't ignore case, so each letter matches both. */
export const IMAGE_GLOB = `{${IMAGE_EXTENSIONS.map((ext) =>
  ext.slice(1).replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`),
).join(',')}}`;

/** virtual:shell/settings, as VIRTUAL_TYPES declares it. */
export function settingsModule(plan: SitePlan, generator: string): string {
  const { build, modulesOn } = plan;
  const values = {
    settings: plan.settings,
    build: {
      time: isoSeconds(build.time),
      commit: build.commit,
      branch: build.branch,
      repo: build.repo,
    },
    generator,
    modulesOn: modulesOn.map((m) => m.name),
    moduleOrigins: Object.fromEntries(
      modulesOn.map((m) => [m.name, [...new Set(Object.values(m.origins ?? {}).flat())]]),
    ),
    assets: { katexCss: plan.katex.css },
    cacheDir: plan.cacheDir,
    tagsDir: join(plan.root, 'src/content/tags'),
    pagesDir: join(plan.root, 'src/content/pages'),
  };
  return Object.entries(values)
    .map(([name, value]) => `export const ${name} = ${JSON.stringify(value)};`)
    .join('\n');
}

/** Declarations for injectTypes (Build tab, astro:config:done). */
export const VIRTUAL_TYPES = `declare module 'virtual:shell/settings' {
  export const settings: import('@shinuchi/core/internal').RuntimeSettings;
  export const build: { time: string; commit: string | null; branch: string | null; repo: string | null };
  export const generator: string;
  export const modulesOn: string[];
  /** Each module that is on, with the outside origins it declares (for /privacy/). */
  export const moduleOrigins: Record<string, string[]>;
  export const assets: { katexCss: string };
  /** The build cache: shinuchi/ inside Astro's cacheDir. */
  export const cacheDir: string;
  /** src/content/tags/ under the site's root (CP-0009). */
  export const tagsDir: string;
  /** src/content/pages/ under the site's root. */
  export const pagesDir: string;
}
declare module 'virtual:shell/post-images' {
  export const images: Record<string, () => Promise<import('astro').ImageMetadata>>;
}
declare module 'virtual:shell/media' {
  export const media: Record<string, { hash: string; width: number; height: number; raster: boolean }>;
}
declare module 'virtual:shell/tokens.css' {}
declare module 'virtual:shell/styles.css' {}
${OVERRIDABLE_NAMES.map(
  (name) =>
    `declare module 'virtual:shell/components/${name}' {\n  const component: (props: Record<string, unknown>) => unknown;\n  export default component;\n}`,
).join('\n')}
`;
