// Dev only: reads the content again when a file in it changes (Build tab, Content loading). One pass
// reads every collection, so any change refreshes all four together.
import { join, sep } from 'node:path';
import type { CollectionName } from './loader.js';

const LOADERS = (['posts', 'pages', 'authors', 'tags'] satisfies CollectionName[]).map(
  (name) => `@shinuchi/core:${name}`,
);
/** One save can touch several files, as a rename or a post with its images does. */
const SETTLE_MS = 100;

interface Watcher {
  on: (event: 'all', listener: (event: string, path: string) => void) => unknown;
}

export function refreshOnEdit(
  root: string,
  watcher: Watcher,
  refresh: (options: { loaders: string[] }) => Promise<void>,
  logger: { error: (message: string) => void },
): void {
  // An image added after the text that names it clears that error, so /media/ counts too.
  const folders = ['src/content', 'public/media'].map((dir) => join(root, dir) + sep);
  let timer: NodeJS.Timeout | undefined;
  watcher.on('all', (_event, path) => {
    if (!folders.some((folder) => path.startsWith(folder))) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      // A mistake in a file keeps the last good content on the page until the next save.
      refresh({ loaders: LOADERS }).catch((error: unknown) => {
        logger.error(error instanceof Error ? error.message : String(error));
      });
    }, SETTLE_MS);
  });
}
