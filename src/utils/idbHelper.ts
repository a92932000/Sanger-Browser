export function openIdb(
  dbName: string,
  storeName: string,
  version = 1,
  onUpgrade?: (db: IDBDatabase) => void
): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName, version);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (onUpgrade) {
          onUpgrade(db);
        } else if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function withIdbStore<T>(
  dbName: string,
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore, tx: IDBTransaction) => Promise<T> | T,
  onUpgrade?: (db: IDBDatabase) => void
): Promise<{ ok: true; value: T } | { ok: false }> {
  const db = await openIdb(dbName, storeName, 1, onUpgrade);
  if (!db) return { ok: false };
  try {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const value = await fn(store, tx);
    return { ok: true, value };
  } catch {
    return { ok: false };
  } finally {
    db.close();
  }
}
