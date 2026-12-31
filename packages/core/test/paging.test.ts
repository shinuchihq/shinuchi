// Numbered pages for a long tag or author list (CP-0025).
import { describe, expect, it } from 'vitest';
import { listPages, listPageTitle, onListPage } from '../src/content/paging.js';

const posts = Array.from({ length: 601 }, (_, i) => i);

describe('listPages', () => {
  it('leaves a list of 300 posts or fewer at its one address', () => {
    for (const count of [0, 1, 300]) {
      expect(listPages('/tags/essays/', count)).toEqual([
        { number: 1, count: 1, path: '/tags/essays/' },
      ]);
    }
  });

  it('numbers the pages after the first', () => {
    expect(listPages('/authors/ada/', 601).map((page) => page.path)).toEqual([
      '/authors/ada/',
      '/authors/ada/2/',
      '/authors/ada/3/',
    ]);
  });

  it('shows every post once, in order, with a title of its own for each page', () => {
    const pages = listPages('/tags/essays/', posts.length);
    expect(pages.flatMap((page) => onListPage(posts, page))).toEqual(posts);
    expect(pages.map((page) => onListPage(posts, page).length)).toEqual([300, 300, 1]);
    expect(pages.map((page) => listPageTitle('Essays', page))).toEqual([
      'Essays',
      'Essays, page 2',
      'Essays, page 3',
    ]);
  });
});
