// @ts-check
// shinuchi.dev's pages are the guides (M6.4; Interfaces tab, Project websites). Before every build,
// each docs/guides/<name>.md becomes src/content/pages/<name>.md, served at /<name>/: its first-line
// heading becomes the title, its first paragraph the description, and its links to other guides
// point at their pages. The guides stay the one copy, readable on GitHub as they are.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const GUIDES = new URL('../../../docs/guides/', import.meta.url);
const PAGES = new URL('../src/content/pages/', import.meta.url);

/**
 * A guide as a page: front matter, then the guide without its title.
 * @param {string} file the guide's file name, such as setup.md
 * @param {string} text
 */
export function guidePage(file, text) {
  const heading = /^# (.+)\n+/.exec(text);
  if (heading?.[1] === undefined)
    throw new Error(`docs/guides/${file} has no "# Title" first line`);
  const body = text
    .slice(heading[0].length)
    .replace(
      /\]\(([a-z][a-z-]*)\.md(#[^)\s]*)?\)/g,
      (_, name, hash) => `](/${String(name)}/${hash === undefined ? '' : String(hash)})`,
    );
  const front = [
    '---',
    `title: ${JSON.stringify(heading[1])}`,
    `description: ${JSON.stringify(description(body))}`,
    // Stated, so the editor's Draft default never takes a page off the site (loader.ts, warnNoDraft).
    'draft: false',
    '---',
  ];
  return `${front.join('\n')}\n\n${body}`;
}

/**
 * The first paragraph as plain text, at most 300 characters (the page schema's limit).
 * @param {string} body
 */
function description(body) {
  const paragraph = body.split(/\n\s*\n/)[0] ?? '';
  const plain = paragraph
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= 300) return plain;
  const cut = plain.slice(0, 299);
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

if (process.argv[1] !== undefined && import.meta.filename === process.argv[1]) {
  rmSync(PAGES, { recursive: true, force: true });
  mkdirSync(PAGES, { recursive: true });
  const files = readdirSync(GUIDES).filter((name) => name.endsWith('.md'));
  for (const file of files) {
    writeFileSync(
      new URL(file, PAGES),
      guidePage(file, readFileSync(new URL(file, GUIDES), 'utf8')),
    );
  }
  console.log(`${String(files.length)} guides written as pages.`);
}
