// Core's own view of its virtual modules, for compiling the runtime helpers. Sites get the same
// declarations through injectTypes (vite/virtual-modules.ts).
declare module 'virtual:shell/settings' {
  export const settings: import('./plan.js').SiteSettings;
  export const build: {
    time: string;
    commit: string | null;
    branch: string | null;
    repo: string | null;
  };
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

declare module 'virtual:shell/module-blocks' {
  type Component = (props: Record<string, unknown>) => unknown;
  export const components: Record<string, Component | undefined>;
  export const emails: Record<string, Component | undefined>;
}

declare module 'virtual:shell/media' {
  export const media: Record<string, import('./images/media-ref.js').MediaEntry>;
}

declare module 'virtual:shell/post-images' {
  export const images: Record<string, () => Promise<import('astro').ImageMetadata>>;
}
