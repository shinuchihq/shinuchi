// The files of /admin/ (Writer and CMS tab, Admin page), written by astro:build:done step 7. None is
// an Astro page, because Astro's page CSP would block the editor; /admin/* has its own policy in
// _headers.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ModuleScript } from '../content/module-blocks.js';
import type { BlockInfo } from '../markdown/block-file.js';
import { blocksPage } from './blocks/page.js';
import { changesPage } from './changes/page.js';
import { LIVE_BRANCH } from '../build-info.js';
import type { DesignData } from './design/data.js';
import { designPage } from './design/page.js';
import { previewJson } from './preview/data.js';
import type { PreviewData } from './preview/types.js';

const require = createRequire(import.meta.url);
// status.js is compiled from src/cms/browser/status.ts beside this file; the CSS ships as source.
const compiledDir = fileURLToPath(new URL('./browser/', import.meta.url));
const sourceDir = fileURLToPath(new URL('../../src/cms/browser/', import.meta.url));
/** Copies of the template's workflows, which the Deploy button leaves out (F-DEPLOY). */
const workflowsDir = fileURLToPath(new URL('../../workflows/', import.meta.url));

export interface AdminInput {
  dist: string;
  siteTitle: string;
  configYaml: string;
  shell: {
    repo: string | null;
    /** The branch the editor saves to (CP-0020). */
    branch?: string | null;
    /** The branch the site publishes from: live, or its own in a folder (build-info.ts). */
    live?: string;
    /** The site's folder in its repository, such as `sites/blog/`, or '' at the root. */
    folder?: string;
    siteUrl: string;
    math: boolean;
    blocks?: boolean;
    /** The blocks the site's files add, whose forms the editor makes (CP-0008). */
    blockKinds?: readonly BlockInfo[];
    timezone: string;
    /** Saves wait for Publish Changes (CP-0019): the site was built from live (CP-0020). */
    publishChanges?: boolean;
    /** The site can be set up to publish from live, or already is (CP-0020; publishMode). */
    canPublish?: boolean;
    /** newsletter.defaultSend: what the editor fills into Send as email. */
    defaultSend?: boolean;
    /** Each preset's sections, for Settings → Layout's Start from a preset (CP-0009). */
    layoutPresets?: Record<string, unknown[]>;
    /** The name of each collection's New button, such as New Post (M5.9; nav.ts). */
    newLabels?: Record<string, string>;
  };
  /** Authors still named the template's "Your name", for Get started (CP-0018 C3). */
  placeholderAuthors?: string[];
  /** Where Settings live on GitHub, for Get started's Turn on the newsletter (CP-0018 A3). */
  settingsDir?: SettingsDir | null;
  preview: PreviewData;
  /** What the Design screen draws the site from (CP-0023). */
  design: DesignData;
}

const GUIDES = 'https://github.com/shinuchihq/shinuchi/blob/main/docs/guides';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

export function adminPage(siteTitle: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Admin – ${escapeHtml(siteTitle)}</title>
<link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="/admin/shell-admin.css">
<script type="module" src="/admin/shell-admin.js"></script>
</head>
<body>
<div id="shell-status" role="status" aria-live="polite"></div>
<div id="nc-root"></div>
</body>
</html>
`;
}

/** The subscriber tools (Writer and CMS tab, Status line and subscriber tools). */
export function subscribersPage(siteTitle: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Subscribers – ${escapeHtml(siteTitle)}</title>
<link rel="stylesheet" href="/admin/admin-page.css">
<link rel="stylesheet" href="/admin/subscribers/subscribers.css">
<script type="module" src="/admin/editor-look.js"></script>
<script type="module" src="/admin/subscribers/subscribers.js"></script>
</head>
<body>
<main id="subscribers">
<h1>Subscribers</h1>
<p id="message" role="alert" hidden></p>
<div id="tools" hidden>
<section aria-labelledby="counts-title">
<h2 id="counts-title">Counts</h2>
<dl id="counts"></dl>
<p id="limit"></p>
<p id="waiting" hidden></p>
<meter id="meter" min="0" aria-labelledby="limit"></meter>
</section>
<section aria-labelledby="notices-title">
<h2 id="notices-title">Notices</h2>
<p>A dismissed notice comes back the next day if its cause is still there.</p>
<ul id="notices" tabindex="-1"></ul>
<button type="button" id="notices-all" hidden>Dismiss all</button>
</section>
<section aria-labelledby="export-title">
<h2 id="export-title">Export</h2>
<p>Download every subscriber, with their consent records, as one CSV file. Keep it somewhere private.</p>
<button type="button" id="export-button">Export CSV</button>
<p id="export-status" role="status"></p>
</section>
<section aria-labelledby="import-title">
<h2 id="import-title">Import</h2>
<p>A CSV file from Substack, Kit, Ghost or anywhere else, with an email column. People who left, bounced, complained or were erased are never brought back.</p>
<label for="import-file">CSV file</label>
<div id="import-resume" class="warning" hidden>
<p id="import-resume-text"></p>
<button type="button" id="import-resume-button">Resume</button>
<button type="button" id="import-discard">Discard</button>
</div>
<input type="file" id="import-file" accept=".csv,text/csv">
<p id="import-summary" role="status"></p>
<p id="import-warning" class="warning" role="alert" hidden></p>
<button type="button" id="import-start" disabled>Import</button>
<progress id="import-progress" hidden aria-labelledby="import-title"></progress>
<p id="import-time" role="status"></p>
<div id="import-results"></div>
</section>
<section aria-labelledby="erase-title">
<h2 id="erase-title">Erase</h2>
<p>Removes one person's address for good, when they ask you to.</p>
<form id="erase-form">
<label for="erase-email">Address</label>
<input type="email" id="erase-email" required autocomplete="off">
<button type="submit">Erase</button>
</form>
<p id="erase-result" role="status"></p>
</section>
<section id="switch" aria-labelledby="switch-title" hidden>
<h2 id="switch-title">Switch provider</h2>
<p id="switch-text"></p>
<button type="button" id="switch-button">Move subscribers</button>
<p id="switch-result" role="status"></p>
</section>
</div>
</main>
</body>
</html>
`;
}

/** Get started (CP-0004; Writer and CMS tab, Get started): the setup checklist and the provider. */
/** The repository, branch and folder of src/settings, as the build knows them. */
export interface SettingsDir {
  repo: string;
  branch: string;
  path: string;
  /** The site's folder in its repository, or '' at the root. */
  folder?: string;
}

/**
 * GitHub's page for a new file, with its name and contents filled in, so the writer only presses
 * Commit changes. GitHub refuses links of about 7,000 characters (measured 25 Dec 2026), which the
 * workflows stay well below.
 */
export function workflowLink({ repo, branch }: SettingsDir, name: string): string {
  const contents = readFileSync(join(workflowsDir, name), 'utf8');
  return `https://github.com/${repo}/new/${encodeURIComponent(branch)}?filename=.github/workflows/${name}&value=${encodeURIComponent(contents)}`;
}

/**
 * The two optional workflows the Deploy button can't copy. Each is one link and one press on GitHub.
 * They run at the root of a repository, so a site in a folder isn't offered them.
 */
function extrasSection(dir: SettingsDir | null): string {
  if (dir === null || (dir.folder ?? '') !== '') return '';
  const item = (name: string, title: string, text: string, link: string) =>
    `<li data-workflow="${name}">
<h3>${title}</h3>
<p>${text}</p>
<a class="add" href="${escapeHtml(workflowLink(dir, name))}" target="_blank" rel="noopener">${link}</a>
<p class="added" hidden>Added to your repository.</p>
</li>`;
  return `<section id="extras" aria-labelledby="extras-title">
<h2 id="extras-title">Extras</h2>
<p>Both are optional and run on GitHub. Each link opens GitHub with the file filled in: press Commit changes there, and again in the box that opens.</p>
<ul>
${item('ci.yml', 'Checks', 'Look for broken links, missing image descriptions and other mistakes on each update and each time you publish. GitHub emails you when one fails.', 'Add the checks')}
${item('import-substack.yml', 'Import from Substack', `Brings your Substack posts over. After adding it, follow <a href="${GUIDES}/substack.md" target="_blank" rel="noopener">Moving from Substack</a>.`, 'Add the import')}
</ul>
</section>
`;
}

export function setupPage(
  siteTitle: string,
  placeholderAuthors: readonly string[] = [],
  settingsDir: SettingsDir | null = null,
  live: string | null = null,
  waits = false,
): string {
  const settingsAttrs =
    settingsDir === null
      ? ''
      : ` data-repo="${escapeHtml(settingsDir.repo)}" data-branch="${escapeHtml(settingsDir.branch)}" data-settings="${escapeHtml(settingsDir.path)}"`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Get started – ${escapeHtml(siteTitle)}</title>
<link rel="stylesheet" href="/admin/admin-page.css">
<link rel="stylesheet" href="/admin/setup/setup.css">
<script type="module" src="/admin/editor-look.js"></script>
<script type="module" src="/admin/setup/setup.js"></script>
</head>
<body>
<main id="setup"${placeholderAuthors.length === 0 ? '' : ` data-placeholder-authors="${escapeHtml(placeholderAuthors.join(' '))}"`}${settingsAttrs}${live === null ? '' : ` data-publish="${escapeHtml(live)}"`}${waits ? ' data-waits="true"' : ''}>
<h1>Get started</h1>
<p id="message" role="alert" hidden></p>
<div id="steps" hidden>
<ol id="checklist"></ol>
<section aria-labelledby="provider-title">
<h2 id="provider-title">Email provider</h2>
<p id="provider-text"></p>
<form id="provider-form">
<label for="provider-choice">Provider</label>
<select id="provider-choice">
<option value="resend">Resend</option>
<option value="kit">Kit</option>
</select>
<div id="resend-connect-box">
<button type="button" id="resend-connect">Connect Resend</button>
<p class="hint">Resend asks you to sign in and approve. Nothing to copy.</p>
</div>
<label for="provider-key" id="provider-key-label">API key</label>
<input type="password" id="provider-key" autocomplete="off" spellcheck="false">
<button type="submit">Connect</button>
</form>
<button type="button" id="provider-again" hidden>Set up Resend again</button>
<p id="provider-result" role="status"></p>
<p id="provider-problems"></p>
</section>
<section id="newsletter-on" aria-labelledby="newsletter-on-title" hidden>
<h2 id="newsletter-on-title">Turn on the newsletter</h2>
<p id="newsletter-on-text"></p>
<button type="button" id="newsletter-on-button">Turn on the newsletter</button>
<p id="newsletter-on-result" role="status"></p>
</section>
<section id="send-test" aria-labelledby="send-test-title" hidden>
<h2 id="send-test-title">Send me a test</h2>
<p>Resend sends one short email to your Test address, or your contact address, so you can see it arrive.</p>
<button type="button" id="send-test-button">Send me a test</button>
<p id="send-test-result" role="status"></p>
</section>
<section id="dns" aria-labelledby="dns-title" hidden>
<h2 id="dns-title">Your sending domain</h2>
<p id="dns-text"></p>
<div id="dns-connect" hidden>
<a id="dns-connect-link" class="button" target="_blank" rel="noopener"></a>
<p class="hint">Sign in there and approve the records. Then come back and press Check again.</p>
</div>
<div class="table">
<table id="dns-records">
<thead><tr><th scope="col">Type</th><th scope="col">Name</th><th scope="col">Value</th><th scope="col">Status</th></tr></thead>
<tbody></tbody>
</table>
</div>
<p id="dmarc"></p>
<button type="button" id="dns-recheck">Check again</button>
<p id="dns-checked" role="status"></p>
</section>
${extrasSection(settingsDir)}</div>
</main>
</body>
</html>
`;
}

/**
 * The formula boxes (§9.2, D22): each formula shows as a small box of TeX and is saved exactly as
 * typed. Registered only with features.math on.
 */
const MATH_COMPONENTS = String.raw`
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  CMS.registerEditorComponent({
    id: 'math-block', label: 'Formula',
    fields: [{ name: 'tex', label: 'TeX', widget: 'text' }],
    pattern: /^\$\$([\s\S]*?)\$\$$/m,
    fromBlock: (m) => ({ tex: m[1] }),
    toBlock: (d) => '$$' + d.tex + '$$',
    toPreview: (d) => '<pre>' + esc(d.tex) + '</pre>',
  });
  CMS.registerEditorComponent({
    id: 'math-inline', label: 'Inline formula', mode: 'inline',
    fields: [{ name: 'tex', label: 'TeX', widget: 'string' }],
    pattern: /(?<![\$\\\w])\$(?![\s$])([^$\n]*?[^\s$\\])\$(?![\d$])/,
    fromBlock: (m) => ({ tex: m[1] }),
    toBlock: (d) => '$' + d.tex + '$',
    toPreview: (d) => '<code>' + esc(d.tex) + '</code>',
  });
`;

export function adminScript(shell: AdminInput['shell']): string {
  return `// Written by @shinuchi/core at build. Every build rewrites it.
const SHELL = ${JSON.stringify(shell)};
window.CMS_MANUAL_INIT = true; // set before Sveltia loads, so it waits for init()
const status = await import('./status.js');

if (!SHELL.repo) {
  status.showSetupMessage(); // the editor is not started
} else if (!(await status.signInReady())) {
  status.showConnect(); // Connect GitHub makes the site's app first (CP-0004)
} else {
  // Sync Scrolling starts off; the editor's options menu turns it on.
  await (await import('./editor-options.js')).syncScrollingOff(SHELL.repo);
  const { default: CMS } = await import('./sveltia/index.js');
  CMS.registerPreviewStyle('/_shell/cms-preview.css');
${
  shell.blocks
    ? `  try {
    // The Insert menu's blocks, apart from the preview, so neither takes the other down.
    (await import('./preview/insert-blocks.js')).register(CMS, SHELL.blockKinds);
  } catch (error) {
    console.error('The block forms could not start; blocks stay as they are, as code.', error);
  }
`
    : ''
}  try {
    // Posts and pages preview as the published site shows them (Writer and CMS tab, Preview pane).
    (await import('./preview/preview.js')).register(CMS);
  } catch (error) {
    console.error('The page preview could not start; the editor shows its own.', error);
  }
${SHELL_MATH_PLACEHOLDER}
${
  shell.publishChanges === true
    ? "  CMS.registerCustomPage({ id: 'changes', label: 'Changes', icon: 'undo', url: '/admin/changes/' });\n"
    : ''
}  CMS.registerCustomPage({ id: 'design', label: 'Design', icon: 'palette', url: '/admin/design/' });
  CMS.registerCustomPage({ id: 'setup', label: 'Get started', icon: 'checklist', url: '/admin/setup/' });
${
  shell.blocks
    ? "  CMS.registerCustomPage({ id: 'blocks', label: 'Blocks', icon: 'widgets', url: '/admin/blocks/' });\n"
    : ''
}  CMS.registerCustomPage({ id: 'subscribers', label: 'Subscribers', icon: 'group', url: '/admin/subscribers/' });
  CMS.registerEventListener({ name: 'preSave', handler: status.checkCoverAlt });
  // A post's file without a draft or email.send line keeps the build's value (live, not sent).
  CMS.registerEventListener({ name: 'preSave', handler: status.keepUnwritten(SHELL) });
  CMS.registerEventListener({ name: 'preSave', handler: status.applyLayoutPreset(SHELL.layoutPresets ?? {}) });
  CMS.registerEventListener({ name: 'preSave', handler: status.fillAddress() });
  CMS.registerEventListener({ name: 'postSave', handler: status.markSaved });

  CMS.init({ config: { backend: { base_url: location.origin } } }); // merged into config.yml
  status.start(SHELL);
  status.hearPublished(); // Get started's Check publishing
  status.hearSaves(); // the Design screen and the Blocks page save outside Sveltia
  status.hearUndone(); // the Changes page puts saves back (CP-0028)
  (await import('./nav.js')).nameNewButtons(SHELL.newLabels ?? {}); // New Post, not just New
  (await import('./post-form.js')).writingMode(); // Title, Subtitle and Body; the rest behind Post settings
}
` // A function, so the $$ and $' in the formula code aren't read as replacement patterns.
    .replace(SHELL_MATH_PLACEHOLDER, () => (shell.math ? MATH_COMPONENTS : ''));
}
const SHELL_MATH_PLACEHOLDER = '/*math*/';

/**
 * Sveltia's npm build imports some libraries by bare name (Immutable.js for event hooks, Turndown for
 * pasted HTML, PDF.js, exifr, svgo, the Shiki languages), so it must go through a bundler before a
 * browser can load it. This runs Astro's own Vite over it into dist/admin/sveltia/, so every file
 * comes from the site itself and the editor makes no request to a CDN.
 */
async function astroVite(): Promise<{ build(config: Record<string, unknown>): Promise<unknown> }> {
  const astroRequire = createRequire(require.resolve('astro/package.json'));
  return (await import(pathToFileURL(astroRequire.resolve('vite')).href)) as {
    build(config: Record<string, unknown>): Promise<unknown>;
  };
}

async function bundleSveltia(outDir: string): Promise<void> {
  const vite = await astroVite();
  const entry = require.resolve('@sveltia/cms');
  const packageDir = dirname(dirname(entry));
  rmSync(outDir, { recursive: true, force: true });
  await vite.build({
    configFile: false,
    envFile: false,
    publicDir: false,
    root: packageDir,
    // Relative, so the fonts, workers and WebAssembly load from /admin/sveltia/, beside the chunks.
    base: './',
    logLevel: 'error',
    css: { postcss: {} },
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
      minify: true,
      copyPublicDir: false,
      assetsInlineLimit: 0,
      modulePreload: false,
      chunkSizeWarningLimit: 100_000,
      // The packages Vite bundles beside Sveltia's own code, with their licences.
      license: { fileName: 'LICENSES.md' },
      rollupOptions: {
        input: entry,
        preserveEntrySignatures: 'exports-only',
        output: {
          format: 'es',
          entryFileNames: 'index.js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  });
  copyFileSync(join(packageDir, 'LICENSE.txt'), join(outDir, 'LICENSE.txt'));
}

export async function writeAdmin(input: AdminInput): Promise<void> {
  const admin = join(input.dist, 'admin');
  mkdirSync(admin, { recursive: true });
  writeFileSync(join(admin, 'index.html'), adminPage(input.siteTitle));
  writeFileSync(join(admin, 'config.yml'), input.configYaml);
  writeFileSync(join(admin, 'shell-admin.js'), adminScript(input.shell));
  writeFileSync(join(admin, 'status.js'), readFileSync(join(compiledDir, 'status.js')));
  writeFileSync(join(admin, 'changes-list.js'), readFileSync(join(compiledDir, 'changes-list.js')));
  // Imported by status.js here and by setup.js in its own folder, each from beside itself.
  for (const dir of [admin, join(admin, 'setup')]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'publish.js'), readFileSync(join(compiledDir, 'publish.js')));
  }
  for (const dir of [admin, join(admin, 'setup'), join(admin, 'subscribers')]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'token.js'), readFileSync(join(compiledDir, 'token.js')));
  }
  writeFileSync(join(admin, 'nav.js'), readFileSync(join(compiledDir, 'nav.js')));
  writeFileSync(join(admin, 'post-form.js'), readFileSync(join(compiledDir, 'post-form.js')));
  writeFileSync(
    join(admin, 'editor-options.js'),
    readFileSync(join(compiledDir, 'editor-options.js')),
  );
  writeFileSync(join(admin, 'shell-admin.css'), readFileSync(join(sourceDir, 'shell-admin.css')));
  const subscribers = join(admin, 'subscribers');
  mkdirSync(subscribers, { recursive: true });
  writeFileSync(join(subscribers, 'index.html'), subscribersPage(input.siteTitle));
  writeFileSync(
    join(subscribers, 'subscribers.js'),
    readFileSync(join(compiledDir, 'subscribers.js')),
  );
  writeFileSync(
    join(subscribers, 'subscribers.css'),
    readFileSync(join(sourceDir, 'subscribers.css')),
  );
  const setup = join(admin, 'setup');
  mkdirSync(setup, { recursive: true });
  writeFileSync(
    join(setup, 'index.html'),
    setupPage(
      input.siteTitle,
      input.placeholderAuthors ?? [],
      input.settingsDir ?? null,
      input.shell.canPublish === true || input.shell.publishChanges === true
        ? (input.shell.live ?? LIVE_BRANCH)
        : null,
      input.shell.publishChanges === true,
    ),
  );
  writeFileSync(join(setup, 'setup.js'), readFileSync(join(compiledDir, 'setup.js')));
  writeFileSync(join(setup, 'setup.css'), readFileSync(join(sourceDir, 'setup.css')));
  const { shell } = input;
  if (shell.repo !== null) {
    const page = {
      siteTitle: input.siteTitle,
      repo: shell.repo,
      branch: shell.branch ?? 'main',
      folder: shell.folder ?? '',
      waits: shell.publishChanges === true,
    };
    const design = join(admin, 'design');
    mkdirSync(design, { recursive: true });
    writeFileSync(join(design, 'index.html'), designPage(page));
    writeFileSync(join(design, 'data.json'), `${JSON.stringify(input.design)}\n`);
    writeFileSync(join(design, 'design.css'), readFileSync(join(sourceDir, 'design.css')));
    const changes = join(admin, 'changes');
    mkdirSync(changes, { recursive: true });
    writeFileSync(
      join(changes, 'index.html'),
      changesPage({ ...page, live: shell.live ?? LIVE_BRANCH }),
    );
    writeFileSync(join(changes, 'changes.css'), readFileSync(join(sourceDir, 'changes.css')));
    if (shell.blocks === true) {
      const blocks = join(admin, 'blocks');
      mkdirSync(blocks, { recursive: true });
      writeFileSync(join(blocks, 'index.html'), blocksPage(page));
      writeFileSync(join(blocks, 'blocks.css'), readFileSync(join(sourceDir, 'blocks.css')));
    }
  }
  const preview = join(admin, 'preview');
  await Promise.all([bundleSveltia(join(admin, 'sveltia')), bundlePreview(preview)]);
  writeFileSync(join(admin, 'editor-look.js'), readFileSync(join(compiledDir, 'editor-look.js')));
  writeFileSync(
    join(admin, 'admin-page.css'),
    editorFontFace(join(admin, 'sveltia')) +
      readFileSync(join(sourceDir, 'admin-page.css'), 'utf8'),
  );
  writeFileSync(join(preview, 'data.json'), previewJson(input.preview));
  writeFileSync(join(preview, 'preview.css'), readFileSync(join(sourceDir, 'preview.css')));
}

/**
 * Sveltia's interface font, Source Sans 3, which its bundle carries under a hashed name, declared for
 * Get started and the subscriber tools so they share the editor's type. Without the file, as after a
 * Sveltia release that drops it, the pages fall back to the system's sans-serif.
 */
export function editorFontFace(sveltiaDir: string): string {
  let file: string | undefined;
  try {
    file = readdirSync(join(sveltiaDir, 'assets')).find((name) =>
      /^source-sans-3-latin-wght-normal-.*\.woff2$/.test(name),
    );
  } catch {
    return '';
  }
  return file === undefined
    ? ''
    : `@font-face {\n  font-family: 'Source Sans 3';\n  src: url('/admin/sveltia/assets/${file}') format('woff2');\n  font-weight: 200 900;\n  font-display: swap;\n}\n\n`;
}

/**
 * The preview's modules (Writer and CMS tab, Preview pane): preview.js, which Sveltia's preview pane
 * runs, worker.js, the Markdown step in a Web Worker, the Blocks page's blocks.js, the Design screen's design.js and the Changes page's changes.js. They import core's Markdown code and
 * Astro's processor by bare name, so they go through Astro's own Vite, as Sveltia does.
 */
async function bundlePreview(outDir: string): Promise<void> {
  const vite = await astroVite();
  rmSync(outDir, { recursive: true, force: true });
  await vite.build({
    configFile: false,
    envFile: false,
    publicDir: false,
    root: compiledDir,
    base: './',
    logLevel: 'error',
    css: { postcss: {} },
    // Astro's processor reads this once as it loads; a browser has no process.
    define: { 'process.env.ASTRO_PERFORMANCE_BENCHMARK': 'false' },
    resolve: {
      // A package's worker build before its browser one: micromark's entity decoder has a browser
      // build that needs a page, and the Markdown step runs in a worker.
      conditions: ['worker', 'module', 'browser', 'production'],
      alias: [
        {
          find: '@astrojs/prism/dist/highlighter',
          replacement: join(compiledDir, 'no-prism.js'),
        },
      ],
    },
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
      minify: true,
      copyPublicDir: false,
      assetsInlineLimit: 0,
      modulePreload: false,
      chunkSizeWarningLimit: 100_000,
      target: 'es2022',
      // The bundled packages' licences, which their MIT, ISC and BSD terms ask copies to carry.
      license: { fileName: 'LICENSES.md' },
      rollupOptions: {
        input: {
          preview: join(compiledDir, 'preview.js'),
          'insert-blocks': join(compiledDir, 'insert-blocks.js'),
          worker: join(compiledDir, 'preview-worker.js'),
          blocks: join(compiledDir, 'blocks.js'), // the Blocks page shares their code (CP-0008)
          design: join(compiledDir, 'design.js'), // and so does the Design screen (CP-0023)
          changes: join(compiledDir, 'changes.js'), // and the Changes page (CP-0028)
        },
        preserveEntrySignatures: 'exports-only',
        output: {
          format: 'es',
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  });
}

// https://vite.dev/guide/api-javascript#build — use Astro's Vite as for the editor.
// Separate entries keep the YAML parser and the editor out of the reader bundle, and keep the Copy
// button's script apart from the explorer's.
// A module's script is one file with everything it imports, so its size is its whole cost.
export async function bundleBlockScripts(
  dist: string,
  modules: readonly ModuleScript[] = [],
): Promise<string[]> {
  const vite = await astroVite();
  const outDir = join(dist, '_shell/blocks');
  await vite.build({
    root: compiledDir,
    configFile: false,
    envFile: false,
    publicDir: false,
    base: './',
    logLevel: 'error',
    build: {
      outDir,
      emptyOutDir: true,
      target: 'es2022',
      minify: true,
      modulePreload: false,
      rollupOptions: {
        input: {
          start: join(compiledDir, 'start-explorer.js'),
          copy: join(compiledDir, 'start-copy.js'),
          compare: join(compiledDir, 'start-compare.js'),
          recipe: join(compiledDir, 'start-recipe.js'),
          simulation: join(compiledDir, 'start-simulation.js'),
        },
        output: { format: 'es', entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js' },
      },
    },
  });
  const files = readdirSync(outDir)
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((name) => '/_shell/blocks/' + name);
  for (const { name, src, entry } of modules) {
    try {
      await vite.build({
        configFile: false,
        envFile: false,
        publicDir: false,
        logLevel: 'error',
        build: {
          outDir: dirname(join(dist, src)),
          emptyOutDir: false,
          copyPublicDir: false,
          target: 'es2022',
          minify: true,
          modulePreload: false,
          rollupOptions: {
            input: entry,
            output: { format: 'es', entryFileNames: basename(src), codeSplitting: false },
          },
        },
      });
    } catch (error) {
      throw new Error(`The block ${name}: its script, ${entry}, can't be built`, { cause: error });
    }
    files.push(src);
  }
  return files;
}
