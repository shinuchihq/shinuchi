// shell(): the Astro integration (Build tab, Integration lifecycle). The hooks wire Astro to core:
// astro:config:setup plans the build (plan.ts) and configures Astro from the plan, and
// astro:build:done writes what comes after the pages (finish.ts).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import type { AstroIntegration } from 'astro';
import { fontProviders } from 'astro/config';
import { bundleBlockScripts } from './cms/admin.js';
import { devFrames, frameBytes } from './content/frames.js';
import { cspConfig, FRAME_HEADERS, originsOf } from './csp/config.js';
import { problemsError } from './errors.js';
import { finishBuild } from './finish.js';
import { mediaLibrary, type MediaLibrary } from './images/media.js';
import { blockOptions, SHIKI_CONFIG } from './markdown/pipeline.js';
import { coreMarkdown } from './markdown/processor.js';
import { planSite, type SitePlan } from './plan.js';
import type { Settings } from './settings/schemas.js';
import { subsetsFor, withOwnBold } from './theme/fonts.js';
import { CUSTOM_CSS, prepareCustomCss } from './theme/custom-css.js';
import { tokensCss } from './tokens/tokens.js';
import { lookCss } from './looks/css.js';
import type { FontChoice, ShellOptions } from './types.js';
import { lookStyle } from './looks/files.js';
import { VIRTUAL_TYPES, virtualModules } from './vite/virtual-modules.js';
import { markdownRenders } from './content/loader.js';
import { refreshOnEdit } from './content/refresh.js';
import { allWarnings, recordWarnings } from './warnings.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const version = (
  JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { version: string }
).version;
const GENERATOR = `@shinuchi/core ${version}`;

/** Every route core injects (Build tab, Pages and Machine files). */
const ROUTES = [
  { pattern: '/', file: 'index.astro' },
  { pattern: '/[slug]', file: 'entry.astro' },
  { pattern: '/archive', file: 'archive.astro' },
  { pattern: '/tags', file: 'tags.astro' },
  { pattern: '/tags/[tag]/[...page]', file: 'tag.astro' },
  { pattern: '/authors/[key]/[...page]', file: 'author.astro' },
  { pattern: '/subscribe', file: 'subscribe.astro' },
  { pattern: '/subscribe/check-email', file: 'subscribe-check-email.astro' },
  { pattern: '/subscribe/confirmed', file: 'subscribe-confirmed.astro' },
  { pattern: '/subscribe/error', file: 'subscribe-error.astro' },
  { pattern: '/unsubscribed', file: 'unsubscribed.astro' },
  { pattern: '/privacy', file: 'privacy.astro' },
  { pattern: '/404', file: 'not-found.astro' },
  { pattern: '/_shell/build.json', file: 'build-json.ts' },
  { pattern: '/_shell/manifest.json', file: 'manifest-json.ts' },
  { pattern: '/_shell/print/[id]', file: 'print.astro' },
  { pattern: '/_shell/events/[id].ics', file: 'event-ics.ts' },
  { pattern: '/_shell/_private/[name].json', file: 'private-json.ts' },
  { pattern: '/_shell/_private/blocks/[n]', file: 'module-block.astro' },
  { pattern: '/sitemap-index.xml', file: 'sitemap-index-xml.ts' },
  { pattern: '/sitemap-[n].xml', file: 'sitemap-xml.ts' },
  { pattern: '/robots.txt', file: 'robots-txt.ts' },
] as const;

export default function shell(rawOptions?: ShellOptions): AstroIntegration {
  // When this build began, so oEmbed failures from earlier builds aren't reported again.
  const startedAt = Date.now();
  /** Set in astro:config:setup, read by every later hook. */
  let built: { plan: SitePlan; media: MediaLibrary } | null = null;

  return {
    name: '@shinuchi/core',
    hooks: {
      'astro:config:setup': ({
        config,
        command,
        updateConfig,
        addWatchFile,
        injectRoute,
        createCodegenDir,
        logger,
      }) => {
        const root = fileURLToPath(config.root);
        const { plan, problems } = planSite(
          root,
          rawOptions,
          command,
          fileURLToPath(config.cacheDir),
        );
        const { settings, options, modulesOn } = plan;
        const media = mediaLibrary(root, { dev: command === 'dev', cacheDir: plan.cacheDir });
        built = { plan, media };
        for (const file of [...plan.settingsFiles, ...plan.blockFiles.files]) addWatchFile(file);

        const codegen = fileURLToPath(createCodegenDir());
        mkdirSync(codegen, { recursive: true });
        const tokensFile = join(codegen, 'tokens.css');
        const stylesFile = join(codegen, 'styles.css');
        const look = settings.look?.look ?? null;
        writeFileSync(tokensFile, tokensCss(settings.design, look));
        // custom.css with error recovery: a rule that doesn't parse is a build warning (D17).
        const customCss = prepareCustomCss(root, codegen);
        for (const message of customCss.warnings) problems.warn(message);
        // The look's own layer first, then theme styles and custom.css, which are outside every layer.
        const lookFile = join(codegen, 'look.css');
        if (look !== null) writeFileSync(lookFile, lookCss(look, lookStyle));
        writeFileSync(
          stylesFile,
          stylesCss(
            root,
            [...(look === null ? [] : [lookFile]), ...(options.theme?.styles ?? [])],
            customCss.file,
          ),
        );
        if (existsSync(join(root, CUSTOM_CSS))) addWatchFile(join(root, CUSTOM_CSS));

        updateConfig({
          site: settings.site.url,
          trailingSlash: 'always',
          build: { format: 'directory', assets: '_astro', inlineStylesheets: 'never' },
          prefetch: false,
          markdown: {
            processor: coreMarkdown({
              math: settings.features.math,
              blocks: blockOptions(settings, plan.blockFiles.kinds),
              frameOrigins: settings.features.frameOrigins,
            }),
            shikiConfig: { ...SHIKI_CONFIG, themes: { ...SHIKI_CONFIG.themes } },
          },
          fonts: fontsConfig(settings),
          security: { csp: cspConfig(originsOf(modulesOn), settings.features.frameOrigins) },
          image: {
            remotePatterns: [
              { protocol: 'https', hostname: 'i.ytimg.com' },
              { protocol: 'https', hostname: 'i.vimeocdn.com' },
            ],
          },
          vite: {
            plugins: [
              tailwindcss(),
              virtualModules({
                plan,
                packageRoot,
                generator: GENERATOR,
                tokensFile,
                stylesFile,
                media,
              }),
            ],
            resolve: {
              alias: [
                {
                  find: '@shinuchi/core/internal',
                  replacement: join(packageRoot, 'dist/internal.js'),
                },
              ],
            },
          },
        });

        for (const route of ROUTES) {
          injectRoute({
            pattern: route.pattern,
            entrypoint: join(packageRoot, 'src/routes', route.file),
            prerender: true,
          });
        }
        for (const module of modulesOn)
          for (const page of module.pages ?? []) injectRoute({ ...page, prerender: true });

        logger.info(
          `${settings.look === null ? `theme ${options.theme?.name ?? 'default'}` : `look ${settings.look.name}`} · overrides ${plan.overrides.join(', ') || 'none'} · modules ${modulesOn.map((m) => m.name).join(', ') || 'none'}`,
        );
        recordWarnings('settings', problems.warnings);
        if (command === 'dev') for (const warning of problems.warnings) logger.warn(warning);
        problems.throwIfErrors();
      },

      'astro:config:done': ({ config, injectTypes }) => {
        if (config.output !== 'static') {
          throw problemsError([
            `Shinuchi builds a static site, but astro.config.ts sets output to "${config.output}". Remove the output setting`,
          ]);
        }
        injectTypes({ filename: 'shinuchi.d.ts', content: VIRTUAL_TYPES });
      },

      // https://docs.astro.build/en/reference/integrations-reference/#astroserversetup
      'astro:server:setup': async ({ server, refreshContent, logger }) => {
        if (built === null) return;
        if (refreshContent !== undefined)
          refreshOnEdit(built.plan.root, server.watcher, refreshContent, logger);
        if (!built.plan.settings.features.blocks.enabled) return;
        const dir = built.plan.cacheDir;
        const { styles } = built.plan.blockFiles;
        const files = await bundleBlockScripts(dir, built.plan.moduleBlocks.scripts);
        server.middlewares.use((req, res, next) => {
          const url = req.url?.split('?')[0];
          const style = styles.find((s) => s.href === url);
          if (style !== undefined) {
            res.setHeader('Content-Type', 'text/css; charset=utf-8');
            res.end(style.css);
            return;
          }
          // The page's script asks for a frame without .html, as the host serves it.
          const frame = devFrames.get(url ?? '') ?? devFrames.get(`${url ?? ''}.html`);
          if (frame !== undefined && existsSync(join(server.config.root, frame.file))) {
            for (const [, name = '', value = ''] of FRAME_HEADERS.matchAll(
              /^ {2}([\w-]+): (.+)$/gm,
            ))
              res.setHeader(name, value);
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(frameBytes(server.config.root, frame));
            return;
          }
          if (!url || !files.includes(url)) {
            next();
            return;
          }
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          res.end(readFileSync(join(dir, url)));
        });
      },

      'astro:build:done': async ({ dir, logger }) => {
        if (built === null) throw new Error('astro:build:done ran before astro:config:setup');
        const { problems, line, cacheLine } = await finishBuild({
          ...built,
          dist: fileURLToPath(dir),
          startedAt,
          generator: GENERATOR,
        });
        problems.throwIfErrors();
        logger.info(line);
        logger.info(cacheLine);
        const markdown = markdownRenders();
        logger.info(
          `Markdown: ${markdown.rendered.toLocaleString('en')} rendered, ${markdown.reused.toLocaleString('en')} from the build cache`,
        );
        for (const warning of [...allWarnings(), ...problems.warnings]) logger.warn(warning);
      },
    },
  };
}

/**
 * Theme styles, then the site's custom.css, after core's CSS (Interfaces tab, CSS order). `custom`
 * is custom.css itself or its repaired copy (prepareCustomCss), or null when the site has none.
 */
export function stylesCss(
  root: string,
  themeStyles: readonly string[],
  custom: string | null,
): string {
  const lines = ['/* Written by @shinuchi/core: theme styles, then src/styles/custom.css. */'];
  for (const style of themeStyles)
    lines.push(`@import ${JSON.stringify(isAbsolute(style) ? style : join(root, style))};`);
  if (custom !== null) lines.push(`@import ${JSON.stringify(custom)};`);
  return `${lines.join('\n')}\n`;
}

type Provider = ReturnType<typeof fontProviders.fontsource>;

/** A provider for headlines, which stay as their family draws them (withOwnBold). */
const forHeadlines = (provider: Provider): Provider => ({
  ...provider,
  // Astro keeps one provider for each name and config, and the text's has to stay as it is.
  config: { ...provider.config, use: 'headlines' },
  async resolveFont(options) {
    const found = await provider.resolveFont(options);
    return found && { ...found, fonts: withOwnBold(found.fonts) };
  },
});

/** Each non-null font choice becomes one entry in Astro's fonts config (Build tab, Fonts). */
function fontsConfig(settings: Settings) {
  const entry = (
    choice: FontChoice,
    cssVariable: '--shell-font-body' | '--shell-font-heading',
    fallback: string,
  ) => {
    const provider =
      choice.provider === 'google' ? fontProviders.google() : fontProviders.fontsource();
    return {
      provider: cssVariable === '--shell-font-heading' ? forHeadlines(provider) : provider,
      name: choice.family,
      cssVariable,
      weights: choice.weights,
      styles: choice.styles,
      subsets: subsetsFor(settings.site.language),
      fallbacks: [fallback],
    };
  };
  const { body, heading } = settings.design.fonts;
  return [
    ...(body === null ? [] : [entry(body, '--shell-font-body', 'serif')]),
    ...(heading === null ? [] : [entry(heading, '--shell-font-heading', 'sans-serif')]),
  ];
}
