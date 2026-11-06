/**
 * 考研题库手机本地镜像（IndexedDB）。
 * Capacitor APK（isCapacitorNative）里联网拉题库/文件夹成功时顺带整包落库；
 * 断网再打开时 history/folders 直接读本地镜像——纯离线也能翻题、做题、看解析。
 * 出题 / AI 批改 / 导入 / 移动分组这类要连电脑的操作不走这里，离线时报错提示。
 * 桌面 / 隧道网页不经过本模块，行为不变。
 */

const DB_NAME = "kaoyan-local-bank";
const DB_VERSION = 1;
const Q_STORE = "questions";
const F_STORE = "folders";
const META_STORE = "meta";

export type BankQuestion = {
  id: string;
  date: string;
  generatedAt: string;
  subject: string;
  folder?: string;
  [k: string]: unknown;
};

export type BankFolder = { id: string; name: string; createdAt: string };

export type BankMeta = { questionsAt?: string; foldersAt?: string; count?: number };

function openBank(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("无 indexedDB"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(Q_STORE)) {
        const qs = db.createObjectStore(Q_STORE, { keyPath: "id" });
        qs.createIndex("subject", "subject", { unique: false });
      }
      if (!db.objectStoreNames.contains(F_STORE)) {
        db.createObjectStore(F_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("打开本地题库失败"));
  });
}

async function withStore<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (st: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await openBank();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const st = tx.objectStore(store);
      let request: IDBRequest<T> | undefined;
      const result = fn(st);
      if (result) request = result;
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error ?? new Error("本地题库读写失败"));
      tx.onabort = () => reject(tx.error ?? new Error("本地题库事务中止"));
    });
  } finally {
    db.close();
  }
}

/** 整包替换某科目的本地题（服务器快照是权威全量，直接清该科再写入） */
export async function saveQuestions(subject: string, items: BankQuestion[]): Promise<void> {
  const db = await openBank();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(Q_STORE, "readwrite");
      const st = tx.objectStore(Q_STORE);
      const idx = st.index("subject");
      const cursorReq = idx.openCursor(IDBKeyRange.only(subject));
      cursorReq.onsuccess = () => {
        const cur = cursorReq.result;
        if (cur) {
          cur.delete();
          cur.continue();
        }
      };
      tx.oncomplete = () => {
        const tx2 = db.transaction(Q_STORE, "readwrite");
        const st2 = tx2.objectStore(Q_STORE);
        for (const item of items) st2.put({ ...item, subject });
        tx2.oncomplete = () => resolve();
        tx2.onerror = () => reject(tx2.error ?? new Error("写入本地题库失败"));
      };
      tx.onerror = () => reject(tx.error ?? new Error("清理本地题库失败"));
    });
  } finally {
    db.close();
  }
}

export async function loadQuestions(subject: string): Promise<BankQuestion[]> {
  try {
    const items = (await withStoreAll(Q_STORE, "readonly", (st) =>
      st.index("subject").getAll(subject),
    )) as BankQuestion[];
    // 与服务器 history 同序：日期倒序，同日内生成时间倒序
    items.sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return a.generatedAt < b.generatedAt ? 1 : -1;
    });
    return items;
  } catch {
    return [];
  }
}

// getAll 泛型走一次单独封装（避免 withStore 的 request 类型纠缠）
function withStoreAll<T>(store: string, mode: IDBTransactionMode, fn: (st: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return withStore<T>(store, mode, (st) => fn(st)) as Promise<T>;
}

export async function saveFolders(list: BankFolder[]): Promise<void> {
  const db = await openBank();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(F_STORE, "readwrite");
      const st = tx.objectStore(F_STORE);
      st.clear();
      for (const f of list) st.put(f);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("写入本地文件夹失败"));
    });
  } finally {
    db.close();
  }
}

export async function loadFolders(): Promise<BankFolder[]> {
  try {
    return (await withStoreAll(F_STORE, "readonly", (st) => st.getAll())) as BankFolder[];
  } catch {
    return [];
  }
}

export async function saveMeta(meta: BankMeta): Promise<void> {
  const db = await openBank();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, "readwrite");
      const st = tx.objectStore(META_STORE);
      for (const [key, value] of Object.entries(meta)) {
        if (value !== undefined) st.put({ key, value });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("写入本地题库元信息失败"));
    });
  } finally {
    db.close();
  }
}

export async function loadMeta(): Promise<BankMeta> {
  const out: BankMeta = {};
  try {
    const rows = (await withStoreAll(META_STORE, "readonly", (st) => st.getAll())) as {
      key: string;
      value: string | number;
    }[];
    for (const row of rows) {
      (out as Record<string, unknown>)[row.key] = row.value;
    }
  } catch {
    // 无元信息 = 从未同步过
  }
  return out;
}
