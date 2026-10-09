/** 手绘页「参考图」持久化：图片 Blob 存 IndexedDB（localStorage 放不下大图），刷新页面后参考图还在。 */

export type StoredSketchRef = {
  id: string;
  name: string;
  createdAt: number;
  /** 粘贴/拖入的图片文件 */
  blob?: Blob;
  /** 从其他网页拖进来的图片地址（拿不到文件时只存 URL） */
  url?: string;
};

const DB_NAME = "sketch-page-refs";
const STORE = "refs";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise<T | undefined>((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(req ? req.result : undefined);
      };
      tx.onerror = () => {
        db.close();
        resolve(undefined);
      };
      tx.onabort = () => {
        db.close();
        resolve(undefined);
      };
    } catch {
      db.close();
      resolve(undefined);
    }
  });
}

export async function loadSketchRefs(): Promise<StoredSketchRef[]> {
  const rows = await withStore<StoredSketchRef[]>("readonly", (store) => store.getAll() as IDBRequest<StoredSketchRef[]>);
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => row && typeof row.id === "string" && (row.blob instanceof Blob || typeof row.url === "string"))
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveSketchRef(row: StoredSketchRef): Promise<void> {
  await withStore("readwrite", (store) => store.put(row));
}

export async function deleteSketchRef(id: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(id));
}

export async function clearSketchRefs(): Promise<void> {
  await withStore("readwrite", (store) => store.clear());
}
