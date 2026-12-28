// Sync Scrolling starts off (Writer and CMS tab, Admin page): the preview stays where the writer
// left it, and the editor's options menu (top right) turns it on. Sveltia has no setting for this
// default (sveltiacms.app/en/docs/ui/content-editor, User Settings). It keeps the menu's choices in
// the browser, in the IndexedDB database named for the repository ("github:owner/repo"), store
// "ui-settings", key "entry-view", and lays what it finds over its defaults (@sveltia/cms 5.8.0).
// So before the editor starts, this writes syncScrolling: false there, only when no choice is kept
// yet: a writer who turned it on keeps it. Sveltia is pinned to an exact version; check this name
// and shape again when it moves (editor-options.spec checks the write).

const STORE = 'ui-settings';
const KEY = 'entry-view';

/** How long the editor may wait for this. It is only a preference, so starting comes first. */
const WAIT_MS = 1_000;

/**
 * Opens the database, at a new version to add the store. While another tab holds an older version
 * open, the browser blocks that and reports no error, so this fails at once. The request can't be
 * withdrawn: when it opens after all, it only closes again and leaves the editor's own upgrades free.
 */
function open(name: string, signal: AbortSignal, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let waiting = true;
    const giveUp = (reason: string) => {
      waiting = false;
      reject(new Error(reason));
    };
    const request = indexedDB.open(name, version);
    signal.addEventListener('abort', () => {
      giveUp('IndexedDB took too long');
    });
    request.onblocked = () => {
      giveUp('Another tab holds the database open');
    };
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (waiting) resolve(db);
      else db.close();
    };
    request.onerror = () => {
      giveUp('IndexedDB could not open');
    };
  });
}

async function write(repo: string, service: string, signal: AbortSignal): Promise<void> {
  const name = `${service}:${repo}`;
  let db = await open(name, signal);
  try {
    if (!db.objectStoreNames.contains(STORE)) {
      // An editor used before keeps other stores; a new version adds this one beside them.
      const { version } = db;
      db.close();
      db = await open(name, signal, version + 1);
    }
    await new Promise<void>((resolve) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      const kept = store.get(KEY);
      kept.onsuccess = () => {
        // Past the wait the editor has started, and the choice is the writer's.
        if (kept.result === undefined && !signal.aborted) store.put({ syncScrolling: false }, KEY);
      };
      const done = () => {
        resolve();
      };
      transaction.oncomplete = done;
      transaction.onerror = done;
      transaction.onabort = done;
    });
  } finally {
    db.close();
  }
}

/** Writes the default for the repository's editor; any failure leaves Sveltia's own default. */
export async function syncScrollingOff(repo: string, service = 'github'): Promise<void> {
  const wait = new AbortController();
  const timer = setTimeout(() => {
    wait.abort();
  }, WAIT_MS);
  const late = new Promise<void>((resolve) => {
    wait.signal.addEventListener('abort', () => {
      resolve();
    });
  });
  // Private browsing without IndexedDB, or a blocked upgrade: Sveltia's default stands.
  const written = write(repo, service, wait.signal).catch(() => {});
  await Promise.race([written, late]);
  clearTimeout(timer);
}
