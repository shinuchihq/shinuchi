// Helpers for @shinuchi/cli (Interfaces tab, Command line): shinuchi doctor validates settings with
// the code the build runs. Not a public interface: it may change in any release, because the four
// packages always release together at one version (Tooling and release tab, Releases and upgrades),
// and ESLint bans importing it anywhere but the CLI.
export { loadSettings } from './settings/load.js';
// shinuchi check reads .shell/check.json, which the build writes in this shape.
export type { CheckFacts } from './machine/files.js';
// shinuchi import substack names its post folders by the rules the loader holds them to.
export { isReserved, isSlug, SLUG_MAX } from './content/slugs.js';
// shinuchi import substack points links to a heading at the id the site will give it: Astro's
// heading ids come from github-slugger, one slugger per page, in page order.
export { default as HeadingSlugger } from 'github-slugger';
