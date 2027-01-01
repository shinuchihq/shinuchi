// astro:build:done (Build tab, Integration lifecycle, steps 1 to 10): everything written after Astro
// has rendered every page, from the plan and the private handoff. Any error fails the build, so
// nothing deploys.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { bundledFonts, writeCards, writerFont } from './cards/card.js';
import { editBranch, liveBranch } from './build-info.js';
import { bundleBlockScripts, writeAdmin } from './cms/admin.js';
import { cmsConfigProblems } from './cms/check-config.js';
import {
  cmsConfig,
  cmsConfigYaml,
  componentIds,
  extendCmsConfig,
  newEntryLabels,
} from './cms/config.js';
import { cssAround } from './cms/design/data.js';
import { previewData } from './cms/preview/data.js';
import { tagName } from './content/slugs.js';
import { writeFrames } from './content/frames.js';
import { allowFrames, headersText } from './csp/config.js';
import { writeChartImages } from './images/chart.js';
import { writeEmails } from './email/build.js';
import { Problems, problemsError } from './errors.js';
import { dropDraftMedia, dropDraftPostImages } from './images/draft-media.js';
import type { MediaLibrary } from './images/media.js';
import { PRESET_NAMES, homeSections, presetSections } from './layout/presets.js';
import { resolveHome, tagsByUse } from './layout/resolve.js';
import { failedSince, readOembedCache } from './content/oembed.js';
import { LOOK_STYLES } from './looks/css.js';
import { lookStyle } from './looks/files.js';
import { leaveOutUnusedCss, usesLayers } from './looks/unused.js';
import { checkFacts, countFiles, writePrivateOutbox } from './machine/files.js';
import { feedXml } from './machine/feed.js';
import { HANDOFF_DIR, takeHandoff } from './machine/handoff.js';
import { checkRedirects, isDynamic, redirectsText } from './machine/redirects.js';
import { feedHtml } from './markdown/feed.js';
import { blockSite } from './markdown/place.js';
import type { SitePlan } from './plan.js';
import { DEFAULT_THEME } from './settings/schemas.js';
import { CUSTOM_CSS } from './theme/custom-css.js';

const require = createRequire(import.meta.url);

/** The template's author name, which a writer is asked to replace (CP-0018 C3). */
const PLACEHOLDER_AUTHOR = 'Your name';

export interface BuildSummary {
  problems: Problems;
  /** The line the build prints, such as `1,284 files · 37 redirects (31 static) · email 3 public, 1 private`. */
  line: string;
  /**
   * What the build cache saved, such as `Social cards: 0 drawn, 7 from the build cache · images: 0
   * encoded`: on Workers Builds, 0 drawn shows the cache came back (build.md, Images).
   */
  cacheLine: string;
}

export async function finishBuild(input: {
  plan: SitePlan;
  dist: string;
  media: MediaLibrary;
  /** When this build began, so oEmbed failures from earlier builds aren't reported again. */
  startedAt: number;
  generator: string;
}): Promise<BuildSummary> {
  const { plan, dist, media } = input;
  const { root, settings, build, cacheDir } = plan;
  const problems = new Problems();

  // 1. Move the private files out of dist/ before anything can upload them (D21).
  const taken = takeHandoff(dist);
  if (!('handoff' in taken)) {
    throw problemsError([
      `The build didn't produce a readable ${taken.missing.map((name) => `dist/${HANDOFF_DIR}/${name}.json`).join(', ')}, so the Worker's private data can't be written. This is a bug in Shinuchi; please report it`,
    ]);
  }
  const { outbox, redirects, email, cards, feed, preview: content, check } = taken.handoff;
  const moduleHtml = new Map(taken.handoff.blocks.map(({ key, html = '' }) => [key, html]));

  // 2. The emails and their images, then the Worker's private data.
  const charts = await writeChartImages(dist, settings.design.colors.light, email.charts ?? []);
  const emails = await writeEmails({
    charts,
    kinds: plan.blockFiles.kinds,
    drawn: moduleHtml,
    drawKinds: settings.features.blocks.enabled,
    root,
    dist,
    cacheDir,
    builtAt: outbox.builtAt,
    email,
    problems,
  });
  writePrivateOutbox(join(root, '.shell'), { ...outbox, items: emails.privateItems });
  for (const url of failedSince(readOembedCache(join(cacheDir, 'oembed.json')), input.startedAt)) {
    problems.warn(
      `The video ${url} shows as a plain link card, because its title and thumbnail couldn't be fetched. The next build tries again.`,
    );
  }

  // 3. The /media/ variants, the social cards, then the feed.
  const encoded = await media.writeVariants(dist);
  const family = settings.design.fonts.body?.family;
  const own = family === undefined ? [] : await writerFont(family, join(cacheDir, 'fonts'));
  if (own === null) {
    problems.warn(
      `The social cards use Noto Sans, because the font ${family ?? ''} couldn't be fetched from Fontsource.`,
    );
  }
  const drawn = await writeCards({
    cards,
    colors: settings.design.colors.light,
    fonts: [...(own ?? []), ...bundledFonts()],
    dist,
    cacheDir: join(cacheDir, 'cards'),
    version: input.generator,
    publicDir: join(root, 'public'),
  });
  const items = await Promise.all(
    feed.items.map(async ({ markdown, images, recipes, events, ...item }) => ({
      ...item,
      html: await feedHtml(markdown, {
        postUrl: item.link,
        images,
        charts,
        math: feed.math,
        recipes,
        events: events ?? [],
        site: blockSite(settings),
        kinds: plan.blockFiles.kinds,
        drawn: moduleHtml,
        drawKinds: settings.features.blocks.enabled,
        now: outbox.builtAt,
      }),
    })),
  );
  writeFileSync(join(dist, 'feed.xml'), feedXml(feed.channel, items));

  // 4. _redirects, then its checks. 5. _headers.
  checkRedirects(
    {
      rules: redirects.rules,
      exists: (path) => existsInDist(dist, path),
      livePaths: new Set(redirects.livePaths),
    },
    problems,
  );
  writeFileSync(join(dist, '_redirects'), redirectsText(redirects.rules));
  // The sealed frames of live posts and pages, and the one rule that seals them (CP-0007).
  const frames = writeFrames(root, dist, check.frames ?? []);
  const framePages = frames.length === 0 ? [] : (check.framePages ?? []);
  for (const path of framePages) {
    const page = join(dist, decodeURI(path), 'index.html');
    writeFileSync(page, allowFrames(readFileSync(page, 'utf8')));
  }
  const headers = headersText(frames.length > 0);
  writeFileSync(join(dist, '_headers'), headers);

  // 6. The site's CSS under a stable name, for the CMS preview and the Worker's pages.
  const homeHtml = readFileSync(join(dist, 'index.html'), 'utf8');
  const siteCss = previewCss(dist, homeHtml);
  writeFileSync(join(dist, '_shell/cms-preview.css'), siteCss);

  // The home page's layout, against the posts the build published (CP-0009): a section whose post
  // or tag isn't there is a warning, and the choices Settings → Layout offers.
  const layoutTags = tagsByUse(content.posts);
  const presets = Object.fromEntries(
    PRESET_NAMES.map((name) => [name, presetSections(name, layoutTags)]),
  );
  const home = resolveHome(homeSections(settings), content.posts, (slug) =>
    tagName(slug, content.tagTitles[slug]),
  );
  for (const warning of home.warnings) problems.warn(warning);

  // 7. The admin files.
  const offered = settings.features.blocks.enabled
    ? plan.blockFiles.kinds.filter((kind) => kind.off !== true)
    : [];
  const { canPublish, publishChanges } = publishMode(build.prefix, build.branch);
  const saveBranch = editBranch(build.branch, build.prefix);
  const live = liveBranch(build.prefix, build.branch);
  const cms = extendCmsConfig(
    cmsConfig({
      settings,
      repo: build.repo,
      branch: saveBranch,
      prefix: build.prefix,
      modules: plan.modulesOn,
      blockKinds: offered.map((kind) => kind.name),
      publishChanges,
      choices: {
        posts: content.posts,
        tags: layoutTags.map((slug) => ({ slug, title: content.tagTitles[slug] ?? slug })),
      },
    }),
    plan.options.cms?.extend,
  );
  const broken = cmsConfigProblems(cms, {
    repo: build.repo,
    branch: saveBranch,
    components: componentIds(
      settings.features.math,
      settings.features.blocks.enabled,
      offered.map((kind) => kind.name),
    ),
  });
  if (broken.length > 0) throw problemsError(broken);
  await writeAdmin({
    dist,
    siteTitle: settings.site.title,
    configYaml: cmsConfigYaml(cms),
    shell: {
      repo: build.repo,
      branch: saveBranch,
      live,
      folder: build.prefix,
      siteUrl: settings.site.url,
      math: settings.features.math,
      blocks: settings.features.blocks.enabled,
      // The form needs the fields; the preview's data has the templates.
      blockKinds: offered.map(({ name, title, description, author, license, tier, fields }) => ({
        name,
        title,
        description,
        author,
        license,
        tier,
        fields,
      })),
      timezone: settings.site.timezone,
      publishChanges,
      canPublish,
      defaultSend: settings.newsletter.defaultSend,
      layoutPresets: presets,
      newLabels: newEntryLabels(cms),
    },
    settingsDir:
      build.repo === null
        ? null
        : {
            repo: build.repo,
            branch: saveBranch ?? 'main',
            path: `${build.prefix}src/settings`,
            folder: build.prefix,
          },
    placeholderAuthors: Object.entries(content.authors)
      .filter(([, name]) => name.trim() === PLACEHOLDER_AUTHOR)
      .map(([key]) => key),
    preview: previewData({
      settings,
      kinds: plan.blockFiles.kinds,
      hashes: plan.blockFiles.hashes,
      katexCss: plan.katex.css,
      overridden: plan.overridden,
      content,
      presets,
      // Under a look the home page's header is its title, so the frame comes from a plain page.
      frameHtml: settings.look ? readFileSync(join(dist, '404.html'), 'utf8') : homeHtml,
    }),
    design: {
      version: 1,
      file: textOf(join(root, 'src/settings/design.json')),
      live: settings.design.fonts,
      theme: plan.options.theme?.name ?? DEFAULT_THEME,
      home: settings.layout.home,
      themes: plan.themes.looks,
      pinned: plan.themes.pinned,
      css: {
        ...cssAround(siteCss),
        ...(plan.options.theme && { own: textOf(join(root, CUSTOM_CSS)) }),
      },
      parts: Object.fromEntries(LOOK_STYLES.map((name) => [name, lookStyle(name)])),
      samples: content.samples,
    },
  });

  // 8. KaTeX's CSS and fonts, only with math on.
  if (settings.features.math) copyKatex(dist, plan.katex.version);

  // The CSS of the blocks in src/blocks (CP-0008). Only the pages that use one link to its file.
  if (settings.features.blocks.enabled)
    for (const { href, css } of plan.blockFiles.styles) {
      mkdirSync(join(dist, dirname(href)), { recursive: true });
      writeFileSync(join(dist, href), css);
    }

  // A /media/ file only drafts name leaves dist/, once everything published or sent is written.
  dropDraftMedia({
    dist,
    drafts: check.draftFiles.flatMap((file) => {
      const full = isAbsolute(file) ? file : join(root, file);
      return existsSync(full) ? [readFileSync(full, 'utf8')] : [];
    }),
    published: [dist, join(root, '.shell')],
    index: await media.index(),
  });
  // So does the copy Vite makes of each image kept beside a post that isn't live.
  dropDraftPostImages({
    dist,
    draftFolders: check.draftFiles.flatMap((file) => {
      const full = isAbsolute(file) ? file : join(root, file);
      const folder = dirname(full);
      return basename(full) === 'index.md' && dirname(folder) === join(root, 'src/content/posts')
        ? [folder]
        : [];
    }),
    published: [dist, join(root, '.shell')],
  });

  // 9. What shinuchi check enforces; .shell/ is never served.
  const facts = checkFacts({
    siteUrl: settings.site.url,
    headers,
    checks: plan.checks,
    drafts: check.drafts,
    rules: redirects.rules,
    postalAddress: settings.site.postalAddress,
  });
  const blocks = plan.modulesOn.find((m) => m.name === 'blocks');
  const scripts = check.blockScripts ?? {};
  if (blocks?.clientJs && Object.keys(scripts).length > 0) {
    const loaded = new Set(Object.values(scripts).flat());
    const own = plan.moduleBlocks.scripts.filter(({ src }) => loaded.has(src));
    facts.blocks = {
      ...blocks.clientJs,
      pages: Object.keys(scripts),
      scripts,
      files: await bundleBlockScripts(dist, own),
      ...(own.length === 0
        ? {}
        : { modules: own.map(({ name, src, maxBytes }) => ({ name, src, maxBytes })) }),
    };
  }
  if (frames.length > 0) facts.frames = { files: frames, pages: framePages };
  // 10. The CSS no page uses goes, now that the preview has its full copy and the blocks' scripts, whose
  // classes count, are in place (CP-0023). A site whose own CSS uses layers keeps it all, since core's
  // rules couldn't be told from the writer's there. Then the files are counted.
  const ownStyles = [CUSTOM_CSS, ...(plan.options.theme?.styles ?? [])].map((path) =>
    isAbsolute(path) ? path : join(root, path),
  );
  if (
    settings.look !== null &&
    !ownStyles.some((path) => existsSync(path) && usesLayers(readFileSync(path, 'utf8')))
  )
    leaveOutUnusedCss(dist);
  const files = countFiles(dist, problems);
  writeFileSync(join(root, '.shell/check.json'), `${JSON.stringify(facts, null, 2)}\n`);
  const staticRules = redirects.rules.filter((r) => !isDynamic(r.from)).length;
  return {
    problems,
    line: `${files.toLocaleString('en')} files · ${String(redirects.rules.length)} redirects (${String(staticRules)} static) · email ${String(emails.publicItems.length)} public, ${String(emails.privateItems.length)} private`,
    cacheLine: `Social cards: ${String(drawn)} drawn, ${String(cards.length - drawn)} from the build cache · images: ${String(encoded)} encoded`,
  };
}

/** A file's text, or nothing when there is no such file. */
const textOf = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8') : '');

/** The stylesheets linked from the built home page, joined in order (Build tab, step 6). */
export function previewCss(dist: string, homeHtml: string): string {
  const hrefs = [...homeHtml.matchAll(/<link\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => /\brel="?stylesheet"?/.test(tag))
    .map((tag) => /\bhref="([^"]+)"/.exec(tag)?.[1])
    .filter((href): href is string => href?.startsWith('/') === true && !href.startsWith('//'));
  return hrefs
    .map((href) => readFileSync(join(dist, decodeURI(href.split(/[?#]/)[0] ?? '')), 'utf8'))
    .join('\n');
}

/** Whether a redirect's target is a file or page the build wrote. */
export function existsInDist(dist: string, path: string): boolean {
  let decoded = path;
  try {
    decoded = decodeURI(path);
  } catch {
    // A broken escape names no file as written; the redirects schema refuses it with a message.
  }
  const clean = decoded.replace(/^\/+/, '');
  if (clean === '') return existsSync(join(dist, 'index.html'));
  if (clean.endsWith('/')) return existsSync(join(dist, clean, 'index.html'));
  return existsSync(join(dist, clean)) || existsSync(join(dist, clean, 'index.html'));
}

/**
 * Copies KaTeX's CSS to /_astro/katex/<version>/katex.min.css with only its WOFF2 sources, and the
 * WOFF2 files beside it in fonts/ (Theme and visuals tab, Code highlighting and math).
 */
function copyKatex(dist: string, version: string): void {
  const katexDir = dirname(require.resolve('katex/package.json'));
  const out = join(dist, '_astro/katex', version);
  mkdirSync(join(out, 'fonts'), { recursive: true });
  const css = readFileSync(join(katexDir, 'dist/katex.min.css'), 'utf8').replace(
    /,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g,
    '',
  );
  writeFileSync(join(out, 'katex.min.css'), css);
  for (const font of readdirSync(join(katexDir, 'dist/fonts')).filter((f) => f.endsWith('.woff2')))
    cpSync(join(katexDir, 'dist/fonts', font), join(out, 'fonts', font));
}

/**
 * Whether saves wait for Publish Changes (CP-0019). They do from the first sign-in: on a site still
 * built from main, the Deploy button's choice, publishing puts its commit on main as well as live
 * (publish.ts, `both`), so a writer who never opens Cloudflare again publishes all the same
 * (owner's decision, 29 Dec 2026). In a folder of a larger repository that commit would build the
 * repository's other sites too, so there each save builds by itself until the site is built from its
 * own branch (CP-0020).
 *
 * The editor moves live itself (cms/browser/publish.ts), so any site built from main can be set up,
 * with no workflow in its repository. A site in a folder of a larger repository publishes from a
 * branch of its own (liveBranch, build-info.ts).
 */
export function publishMode(
  prefix: string,
  branch: string | null,
): { canPublish: boolean; publishChanges: boolean } {
  const fromLive = branch === liveBranch(prefix, branch);
  const fromMain = branch === 'main';
  return {
    canPublish: fromLive || fromMain,
    publishChanges: fromLive || (fromMain && prefix === ''),
  };
}
