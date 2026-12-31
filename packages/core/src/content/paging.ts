// Numbered pages for a long tag or author list (CP-0025, §8.1): 300 posts to a page, which keeps each
// inside the 30 KB of §10.4. The first is the list's own address, and the next are <address>2/,
// <address>3/ and so on.
export const LIST_PAGE = 300;

export interface ListPage {
  /** 1 for the list's own address. */
  number: number;
  /** How many pages the list has. */
  count: number;
  path: string;
}

/** Every page of a list at `path`, such as /tags/essays/. An empty list still has its one page. */
export function listPages(path: string, posts: number): ListPage[] {
  const count = Math.max(1, Math.ceil(posts / LIST_PAGE));
  return Array.from({ length: count }, (_, i) => ({
    number: i + 1,
    count,
    path: i === 0 ? path : `${path}${String(i + 1)}/`,
  }));
}

/** The posts one page shows. */
export function onListPage<P>(posts: readonly P[], page: ListPage): P[] {
  return posts.slice((page.number - 1) * LIST_PAGE, page.number * LIST_PAGE);
}

/** A list's title on one of its pages, so no two pages share one. */
export function listPageTitle(title: string, page: ListPage): string {
  return page.number === 1 ? title : `${title}, page ${String(page.number)}`;
}
