// Core's virtual modules (Build tab, Integration lifecycle; Interfaces tab, overrides).
// - virtual:shell/settings     the validated settings and the build information
// - virtual:shell/post-images  import.meta.glob of every image under src/content/posts/
// - virtual:shell/media        the size and hash of every image under public/media/
// - virtual:shell/tokens.css   the design tokens, written to Astro's codegen folder
// - virtual:shell/styles.css   theme styles, then src/styles/custom.css, after core's CSS
// - virtual:shell/module-blocks  the components that draw the blocks of the site's modules (CP-0008)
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
const MODULE_BLOCKS = 'virtual:shell/module-blocks';
/** One component of a module's block: `<component or email>/<module name>/<kind>`. */
const MODULE_BLOCK_PREFIX = `${MODULE_BLOCKS}/`;
const COMPONENT_PREFIX = 'virtual:shell/components/';

export function virtualModules(state: VirtualState): VitePluginLike {
  return {
    name: '@shinuchi/core:virtual-modules',
    enforce: 'pre',
    async resolveId(id, importer) {
      if ([SETTINGS, POST_IMAGES, MEDIA, MODULE_BLOCKS].includes(id)) return `\0${id}`;
      if (id.startsWith(MODULE_BLOCK_PREFIX)) {
        const { root, moduleBlocks } = state.plan;
        const [part, ...name] = id.slice(MODULE_BLOCK_PREFIX.length).split('/');
        const path = moduleBlocks[part === 'email' ? 'emails' : 'components'][name.join('/')];
        if (path === undefined) return null;
        if (isAbsolute(path)) return path;
        const resolved = await this.resolve(path, join(root, 'astro.config.mjs'));
        if (resolved === null)
          throw new Error(
            `The block ${name.join('/')}: its ${part ?? ''}, ${path}, can't be found from the site. Check the module's package is installed and exports that file`,
          );
        return resolved.id;
      }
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
      if (id === `\0${MODULE_BLOCKS}`) return moduleBlocksModule(state.plan);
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

/** virtual:shell/module-blocks: only what the site's modules declared, never a word from a post. */
export function moduleBlocksModule({ moduleBlocks }: Pick<SitePlan, 'moduleBlocks'>): string {
  const imports: string[] = [];
  const map = (part: 'component' | 'email', paths: Record<string, string>): string =>
    Object.keys(paths)
      .map((name) => {
        const local = `C${String(imports.length)}`;
        imports.push(
          `import ${local} from ${JSON.stringify(`${MODULE_BLOCK_PREFIX}${part}/${name}`)};`,
        );
        return `${JSON.stringify(name)}: ${local}`;
      })
      .join(', ');
  const components = map('component', moduleBlocks.components);
  const emails = map('email', moduleBlocks.emails);
  return [
    ...imports,
    `export const components = { ${components} };`,
    `export const emails = { ${emails} };`,
  ].join('\n');
}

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
    assets: {
      katexCss: plan.katex.css,
      blockCss: Object.fromEntries(plan.blockFiles.styles.map((s) => [s.name, s.href])),
      blockScripts: Object.fromEntries(plan.moduleBlocks.scripts.map((s) => [s.name, s.src])),
    },
    cacheDir: plan.cacheDir,
    tagsDir: join(plan.root, 'src/content/tags'),
    pagesDir: join(plan.root, 'src/content/pages'),
    publicDir: join(plan.root, 'public'),
    overridden: plan.overridden,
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
  export const assets: {
    katexCss: string;
    blockCss: Record<string, string>;
    blockScripts: Record<string, string>;
  };
  /** The build cache: shinuchi/ inside Astro's cacheDir. */
  export const cacheDir: string;
  /** src/content/tags/ under the site's root (CP-0009). */
  export const tagsDir: string;
  /** src/content/pages/ under the site's root. */
  export const pagesDir: string;
  export const publicDir: string;
  /** The components the site or its theme replaces. */
  export const overridden: string[];
}
declare module 'virtual:shell/post-images' {
  export const images: Record<string, () => Promise<import('astro').ImageMetadata>>;
}
declare module 'virtual:shell/media' {
  export const media: Record<string, { hash: string; width: number; height: number; raster: boolean }>;
}
declare module 'virtual:shell/module-blocks' {
  type Component = (props: Record<string, unknown>) => unknown;
  export const components: Record<string, Component | undefined>;
  export const emails: Record<string, Component | undefined>;
}
declare module 'virtual:shell/tokens.css' {}
declare module 'virtual:shell/styles.css' {}
${OVERRIDABLE_NAMES.map(
  (name) =>
    `declare module 'virtual:shell/components/${name}' {\n  const component: (props: Record<string, unknown>) => unknown;\n  export default component;\n}`,
).join('\n')}
`;
