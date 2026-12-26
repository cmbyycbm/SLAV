/** IndexedDB wrapper. `mounts` holds imported packages (as Blobs or folder handles), `kv` holds JSON documents. */
type Store = 'mounts' | 'kv';
let opening: Promise<IDBDatabase> | undefined;
const open = () => opening ??= new Promise((ok, no) => {
  const q = indexedDB.open('slav', 1);
  q.onupgradeneeded = () => { q.result.createObjectStore('mounts', { keyPath: 'id' }); q.result.createObjectStore('kv'); };
  q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
});
async function run<T>(store: Store, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((ok, no) => { const tx = db.transaction(store, mode), q = f(tx.objectStore(store)); tx.oncomplete = () => ok(q.result); tx.onabort = tx.onerror = () => no(tx.error ?? q.error); });
}
export const db = {
  all: <T>(s: Store) => run<T[]>(s, 'readonly', o => o.getAll()),
  get: <T>(s: Store, k: string) => run<T | undefined>(s, 'readonly', o => o.get(k)),
  put: (s: Store, v: unknown, k?: string) => run(s, 'readwrite', o => (k === undefined ? o.put(v) : o.put(v, k))),
  del: (s: Store, k: string) => run(s, 'readwrite', o => o.delete(k)),
};
