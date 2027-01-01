// The stable class names (CP-0005; Interfaces tab, Stable class names). Core's markup must still
// write every one. tests/e2e/stable-classes.spec.ts checks the built example's pages; this test also
// covers the classes that only appear with settings the example doesn't use: the `cards` and
// `minimal` home layouts, the subscribe form, and the older-posts list of a long tag page.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { designSchema } from '../src/settings/schemas.js';
import { STABLE_CLASSES, STABLE_CLASS_LIST } from '../src/theme/stable-classes.js';

const SRC = join(import.meta.dirname, '../src');

// The site's own markup: its components and routes, and the Markdown plugins that add classes. The
// editor's preview keeps twins of some of it (cms/preview), which must not stand in for the site.
function markup(dir: string): string {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && /\.(astro|ts)$/.test(f.name))
    .map((f) => readFileSync(join(f.parentPath, f.name), 'utf8'))
    .join('\n');
}

const source = ['components', 'routes', 'markdown', 'looks']
  .map((d) => markup(join(SRC, d)))
  .join('\n');
const asToken = (name: string) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`);

describe('stable class names', () => {
  it('lists each class once', () => {
    expect(new Set(STABLE_CLASS_LIST).size).toBe(STABLE_CLASS_LIST.length);
    expect(STABLE_CLASS_LIST).toHaveLength(71);
    expect(STABLE_CLASSES.insidePosts).toEqual(
      expect.arrayContaining(['shell-block', 'shell-block-chart']),
    );
  });

  it.each(STABLE_CLASS_LIST.filter((c) => !c.startsWith('shell-list-')))(
    '%s is still written by core',
    (name) => {
      expect(source).toMatch(asToken(name));
    },
  );

  it('the home page names each list after its style, and each homeLayout style is stable', () => {
    expect(source).toContain('`shell-list-${section.style}`');
    const layouts = designSchema
      .unwrap()
      .shape.homeLayout.unwrap()
      .options.map((l) => `shell-list-${l}`);
    expect(layouts.sort()).toEqual(
      STABLE_CLASSES.home.filter((c) => c.startsWith('shell-list-')).sort(),
    );
  });
});
