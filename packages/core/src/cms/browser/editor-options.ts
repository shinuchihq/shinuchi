// Sync Scrolling starts off (Writer and CMS tab, Admin page): the preview stays where the writer
// left it, and the editor's options menu (top right) turns it on. Sveltia has no setting for this
// default (sveltiacms.app/en/docs/ui/content-editor, User Settings). It keeps the menu's choices in
// the browser, in the IndexedDB database named for the repository ("github:owner/repo"), store
// "ui-settings", key "entry-view", and lays what it finds over its defaults (@sveltia/cms 0.269.0).
// So before the editor starts, this writes syncScrolling: false there, only when no choice is kept
// yet: a writer who turned it on keeps it. Sveltia is pinned to an exact version; check this name
// and shape again when it moves (editor-options.spec checks the write).

const STORE = 'ui-settings';
const KEY = 'entry-view';

function open(name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB'));
    };
  });
}

/** Writes the default for the repository's editor; any failure leaves Sveltia's own default. */
export async function syncScrollingOff(repo: string, service = 'github'): Promise<void> {
  try {
    const name = `${service}:${repo}`;
    let db = await open(name);
    if (!db.objectStoreNames.contains(STORE)) {
      // An editor used before keeps other stores; a new version adds this one beside them.
      const { version } = db;
      db.close();
      db = await open(name, version + 1);
    }
    await new Promise<void>((resolve) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      const kept = store.get(KEY);
      kept.onsuccess = () => {
        if (kept.result === undefined) store.put({ syncScrolling: false }, KEY);
      };
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onerror = () => {
        resolve();
      };
      transaction.onabort = () => {
        resolve();
      };
    });
    db.close();
  } catch {
    // Private browsing without IndexedDB, or a blocked upgrade: Sveltia's default stands.
  }
}
