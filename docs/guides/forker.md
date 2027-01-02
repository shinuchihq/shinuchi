# Changing the code

Your site is a small repository: your content and settings, plus the few files that wire in Shinuchi's packages. You can change anything, at the depth you need, and keep taking upgrades. This guide is for people who write code; writers need only [Writing](writer.md).

## Working on your machine

You need Node.js 24 (the repository's `.node-version` names it) and pnpm, which Node's Corepack provides at the exact version `package.json` names.

```sh
corepack enable
pnpm install
pnpm dev          # the site at http://localhost:4321, rebuilt as you edit
pnpm dev:worker   # the built site with its Worker, local database and all, at http://localhost:8787
pnpm check        # astro check, the build, then shinuchi check, as CI runs them
```

For `pnpm dev:worker`, copy `.dev.vars.example` to `.dev.vars` (git-ignored) and fill in the secrets you need. A push to `main` deploys through Workers Builds, so you never deploy by hand.

## What's yours, and what an upgrade touches

| Path | Owner | What an upgrade does to it |
| --- | --- | --- |
| `node_modules/@shinuchi/*` | Shinuchi | Replaces it; never edit it |
| `src/content/`, `src/settings/` | The writer, through the editor | Nothing: the content format holds for all of 1.x |
| `src/overrides/`, `src/styles/`, `public/`, `worker/` | You | Nothing |
| `astro.config.ts`, `wrangler.jsonc`, `package.json`, `src/content.config.ts`, `pnpm-workspace.yaml`, `scripts/ping.ts` (`ping.mjs` on a site made before 1.2.1), `.github/workflows/` | Shared | Release notes name any edit, and `pnpm shinuchi doctor` checks it |
| `.shell/` | The build | Rewritten by every build, and never committed |

## Changing the look

From the lightest touch to the deepest:

1. **Settings.** Looks, colours, fonts, sizes and layouts, under **Design** in the editor, and the menus under **Site settings** → **Navigation**. No code. A [look](writer.md#your-design) arranges the whole site. It is saved under `edition` in `src/settings/design.json`, and a saved look can be copied from one site's file to another's.
2. **CSS.** Anything in `src/styles/custom.css`, which loads after Shinuchi's CSS. The theme's values are CSS custom properties named `--shell-*`, such as `--shell-color-accent` and `--shell-measure`; setting one restyles everything that uses it. To style one part of the page, select its class from the list below: those names stay the same through every 1.x update.
3. **Overrides.** A component in `src/overrides/` with the same name as one of Shinuchi's replaces it everywhere: `BaseHead`, `Header`, `Footer`, `PostHeader`, `PostFooter`, `PostCard`, `Byline`, `TagList`, `SubscribeForm`, `Figure`, `EmbedCard`, `Callout`, `ArchiveList` or `AuthorCard`. Start from Shinuchi's own with `pnpm shinuchi eject PostHeader`. Each component's props stay the same through version 1, so overrides survive upgrades; the build log lists the overrides it found.
4. **A theme.** A package or folder that exports `{ name, components, styles, tokens }`, passed as `shell({ theme })` in `astro.config.ts`. Your `src/overrides/` still beats a theme's component of the same name. To let the writer choose, install several with `shell({ themes: [paper, ink] })` instead: the editor lists them under **Design** → **Theme**, and the choice is saved in `src/settings/design.json`. Themes belong to the **Original** design: while the site has a look, a theme the writer chose isn't used. Setting `theme` in code turns looks off.

   Give each theme a name of its own; `default` is Shinuchi's. `tokens` are the theme's own colours, fonts, text size, line length and corner rounding, and what the writer sets under **Design** wins over them. Setting `theme` in code wins over the writer's choice. If you remove a theme the site was using, the site goes back to the default look and the build says so.
5. **Eject everything.** `pnpm shinuchi eject --all` copies all of Shinuchi's site code into `src/shell/` and points `astro.config.ts` at it. From then on it's yours to look after, and upgrades become manual merges. The copy keeps Shinuchi's [licence](https://github.com/shinuchihq/shinuchi/blob/main/LICENSING.md).

Pages ship no JavaScript, apart from small scripts on posts with moving blocks or a **Copy** button. They load nothing from other sites, and must stay within the page budgets: 50 KB for a post, one CSS file of at most 15 KB, and at most 4 font files. `pnpm check` measures them, with accessibility, contrast, links and Lighthouse, and CI runs it on every push.

### Class names that stay the same

These classes keep their names, and the parts of the page they mark, through every 1.x update, so CSS that selects them keeps working. Inside `.shell-prose`, which holds a post's text, the usual HTML elements are safe to select too: `.shell-prose h2`, `.shell-prose a`, `.shell-prose img` and so on. Any other class starting with `shell-` may change in an update, so prefer the `--shell-*` values first and these classes second.

| Area | Classes |
| --- | --- |
| Every page | `shell-header`, `shell-site-title`, `shell-nav`, `shell-main`, `shell-footer`, `shell-column`, `shell-wide`, `shell-button` |
| Home | `shell-home-title`, `shell-home-tagline`, `shell-home-posts`, `shell-list`, `shell-list-list`, `shell-list-cards`, `shell-list-minimal`, `shell-card`, `shell-card-title`, `shell-card-meta`, `shell-card-description` |
| Post | `shell-post-header`, `shell-post-title`, `shell-post-subtitle`, `shell-byline`, `shell-reading-time`, `shell-post-cover`, `shell-post-body`, `shell-prose`, `shell-post-footer`, `shell-tags`, `shell-post-nav`, `shell-more-posts` |
| Page | `shell-page-title`, `shell-page-body` |
| Inside posts and pages | `shell-figure`, `shell-callout`, `shell-callout-title`, `shell-embed`, `shell-table` |
| Archive, tags, authors | `shell-archive`, `shell-archive-list`, `shell-tag-index`, `shell-author`, `shell-author-bio`, `shell-author-links` |
| Subscribe | `shell-subscribe`, `shell-consent` |

### When the site has a look

The classes above stay on the page under a look, though some parts move: the home page's title and tagline, for example, are inside the header. Select the class itself, such as `.shell-home-title`, rather than where it sits. A look adds four classes and three values that stay the same through every 1.x update too:

| Name | What it is |
| --- | --- |
| `shell-opener` | The box around a post's title and cover |
| `shell-noted` | A paragraph together with its footnotes |
| `shell-notes` | The footnotes beside or under that paragraph |
| `shell-plates` | A group of pictures with no text between them |
| `--shell-frame` | The widest layout, such as `84rem` |
| `--shell-gutter` | The gap between picture and title |
| `--shell-display` | The size of a post's headline |

The look's CSS and yours share the limit of 15 KB. `pnpm check` says when they go over.

## Adding behaviour

- **Worker routes.** `createWorker({ routes: { hello: handler } })` in `worker/index.ts` serves `handler` at `/api/x/hello`, beside Shinuchi's own routes. A handler is `(request, env, ctx) => Promise<Response>`. Keep each one to 10 outside calls or fewer and no work that grows with your subscriber count: the Free plan allows 10 ms of CPU and 50 outside calls per request.
- **Blocks.** Writers can add blocks to the **Insert** menu from one text file, with no code change. A module adds blocks drawn by your own Astro components, with data fetched at build or a small script: pass it as `shell({ modules: [almanac] })` and turn it on in `src/settings/features.json`. [Making a block](blocks.md) covers both.
- **The editor.** `shell({ cms: { extend: (config) => config } })` lets you change the editor's generated configuration, for example to add a field. **Design** is a screen of its own, so `extend` can't change it. Content stays plain Markdown files, so the editor can change without touching them.
- **Pages of your own.** Astro pages in `src/pages/` build like any Astro site's. Keep them off the addresses Shinuchi uses, such as `/archive/`, `/tags/`, `/subscribe/` and `/admin/`, and off your posts' addresses.

## Checking your site

- `pnpm shinuchi doctor` checks the setup: Node, package versions, the shared files, `wrangler.jsonc`, `.gitignore` and the settings.
- `pnpm shinuchi check` runs the site checks against `dist/` after a build; `--only links,feed` runs a few of them.
- `pnpm shinuchi --help` lists every command.

## Working with AI coding assistants

If you use one, give it the rules Shinuchi is built to: no JavaScript on pages, no outside requests, the Worker's limits on Cloudflare's Free plan (10 ms of CPU and 50 subrequests a request), and that the content format, settings, URLs and the Worker's API don't change. Let it change anything that's yours, and run `pnpm shinuchi doctor` and `pnpm check` before you push.
