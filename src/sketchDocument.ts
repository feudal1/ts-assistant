/** 手绘页文档：图层、蒙版、底图浓淡，以及本地记录 / 临时备份。 */

export type Point = { x: number; y: number };

export type Stroke = {
  id: number;
  points: Point[];
  color: string;
  width: number;
};

export type MaskStroke = {
  id: number;
  points: Point[];
  width: number;
  /** hide 把经过的颜色洗淡，reveal 把这块淡化擦掉、恢复原色 */
  mode: "hide" | "reveal";
};

export type SketchLayer = {
  id: string;
  name: string;
  visible: boolean;
  strokes: Stroke[];
  /** null 表示没有蒙版；空数组表示蒙版还没涂 */
  mask: MaskStroke[] | null;
  /** 蒙版浓淡 0–100。100 是原色，越小涂过的地方越淡，默认 90 */
  maskFade: number;
};

export type SketchDoc = {
  updatedAt: number;
  activeLayerId: string;
  /** 底图浓淡 0–100。100 是原色，越小越淡，默认 90 */
  baseFade: number;
  baseImageKey: string | null;
  layers: SketchLayer[];
};

export type SketchSnapKind = "temp" | "minute" | "saved";

export type SketchRefRecord = {
  id: string;
  name: string;
  createdAt: number;
  /** 图片本体在 images 表里的键；没有文件时只留 url */
  imageKey: string | null;
  url?: string;
};

export type SketchSnap = {
  id: string;
  kind: SketchSnapKind;
  at: number;
  doc: SketchDoc;
  refs?: SketchRefRecord[];
};

const DOC_KEY = "sketch-page-doc-v1";
const LEGACY_STROKES_KEY = "sketch-page-strokes-v1";
const DB_NAME = "sketch-page-doc";
const IMAGE_STORE = "images";
const SNAP_STORE = "snaps";
const MAX_MINUTE_SNAPS = 60;

let persistQueue: Promise<void> = Promise.resolve();

function clampFade(value: unknown): number {
  const n = typeof value === "number" ? value : 90;
  if (!Number.isFinite(n)) return 90;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function parsePoints(raw: unknown): Point[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (point): point is Point =>
      !!point &&
      typeof point === "object" &&
      typeof (point as Point).x === "number" &&
      typeof (point as Point).y === "number",
  );
}

function parseStroke(raw: unknown): Stroke | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<Stroke>;
  const points = parsePoints(row.points);
  if (points.length < 2 || typeof row.id !== "number") return null;
  return {
    id: row.id,
    points,
    color: typeof row.color === "string" ? row.color : "#1a1a1a",
    width: typeof row.width === "number" && row.width > 0 ? row.width : 3,
  };
}

function parseMaskStroke(raw: unknown): MaskStroke | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<MaskStroke>;
  const points = parsePoints(row.points);
  if (points.length < 2 || typeof row.id !== "number") return null;
  return {
    id: row.id,
    points,
    width: typeof row.width === "number" && row.width > 0 ? row.width : 12,
    mode: row.mode === "reveal" ? "reveal" : "hide",
  };
}

export function emptySketchDoc(): SketchDoc {
  const id = "layer-1";
  return {
    updatedAt: 0,
    activeLayerId: id,
    baseFade: 90,
    baseImageKey: null,
    layers: [{ id, name: "图层 1", visible: true, strokes: [], mask: null, maskFade: 90 }],
  };
}

export function parseDoc(raw: unknown): SketchDoc | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Partial<SketchDoc>;
  if (!Array.isArray(row.layers) || row.layers.length === 0) return null;
  const layers: SketchLayer[] = [];
  for (const item of row.layers) {
    if (!item || typeof item !== "object") continue;
    const layer = item as Partial<SketchLayer>;
    if (typeof layer.id !== "string" || !layer.id) continue;
    const strokes = Array.isArray(layer.strokes) ? layer.strokes.map(parseStroke).filter((stroke): stroke is Stroke => !!stroke) : [];
    const mask = Array.isArray(layer.mask) ? layer.mask.map(parseMaskStroke).filter((stroke): stroke is MaskStroke => !!stroke) : null;
    layers.push({
      id: layer.id,
      name: typeof layer.name === "string" && layer.name.trim() ? layer.name : `图层 ${layers.length + 1}`,
      visible: layer.visible !== false,
      strokes,
      mask,
      maskFade: clampFade(layer.maskFade),
    });
  }
  if (layers.length === 0) return null;
  const activeLayerId = layers.some((layer) => layer.id === row.activeLayerId) ? (row.activeLayerId as string) : layers[layers.length - 1].id;
  return {
    updatedAt: typeof row.updatedAt === "number" && Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
    activeLayerId,
    baseFade: clampFade(row.baseFade),
    baseImageKey: typeof row.baseImageKey === "string" && row.baseImageKey ? row.baseImageKey : null,
    layers,
  };
}

function docFromLegacyStrokes(raw: unknown): SketchDoc | null {
  if (!Array.isArray(raw)) return null;
  const strokes = raw.map(parseStroke).filter((stroke): stroke is Stroke => !!stroke);
  const doc = emptySketchDoc();
  doc.layers[0].strokes = strokes;
  return doc;
}

export function loadDocLocal(): SketchDoc {
  try {
    const current = localStorage.getItem(DOC_KEY);
    if (current) {
      const parsed = parseDoc(JSON.parse(current) as unknown);
      if (parsed) return parsed;
    }
    const legacy = localStorage.getItem(LEGACY_STROKES_KEY);
    if (legacy) {
      const parsed = docFromLegacyStrokes(JSON.parse(legacy) as unknown);
      if (parsed) return parsed;
    }
  } catch {
    /* 损坏的本地数据按空白文档打开 */
  }
  return emptySketchDoc();
}

export function saveDocLocal(doc: SketchDoc): void {
  localStorage.setItem(DOC_KEY, JSON.stringify(doc));
}

export function cloneDoc(doc: SketchDoc): SketchDoc {
  return {
    updatedAt: doc.updatedAt,
    activeLayerId: doc.activeLayerId,
    baseFade: doc.baseFade,
    baseImageKey: doc.baseImageKey,
    layers: doc.layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      maskFade: layer.maskFade,
      strokes: layer.strokes.map((stroke) => ({
        ...stroke,
        points: stroke.points.map((point) => ({ ...point })),
      })),
      mask: layer.mask
        ? layer.mask.map((stroke) => ({
            ...stroke,
            points: stroke.points.map((point) => ({ ...point })),
          }))
        : null,
    })),
  };
}

export function docSignature(doc: SketchDoc): string {
  return JSON.stringify(doc);
}

export function maxStrokeId(doc: SketchDoc): number {
  let max = 1;
  for (const layer of doc.layers) {
    for (const stroke of layer.strokes) max = Math.max(max, stroke.id);
    for (const stroke of layer.mask ?? []) max = Math.max(max, stroke.id);
  }
  return max;
}

export function activeLayer(doc: SketchDoc): SketchLayer {
  return doc.layers.find((layer) => layer.id === doc.activeLayerId) ?? doc.layers[doc.layers.length - 1];
}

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
        if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE, { keyPath: "key" });
        if (!db.objectStoreNames.contains(SNAP_STORE)) db.createObjectStore(SNAP_STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function withStore<T>(storeName: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise<T | undefined>((resolve) => {
    try {
      const tx = db.transaction(storeName, mode);
      const req = run(tx.objectStore(storeName));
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

/** 把写入串起来，避免每分钟记录和临时备份同时改同一张表。 */
export function enqueueSketchPersist<T>(task: () => Promise<T>): Promise<T> {
  const run = persistQueue.then(task, task);
  persistQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function putSketchImage(key: string, blob: Blob): Promise<boolean> {
  const saved = await withStore(IMAGE_STORE, "readwrite", (store) => store.put({ key, blob }));
  return saved !== undefined;
}

export async function getSketchImage(key: string): Promise<Blob | null> {
  const row = await withStore<{ key: string; blob: Blob } | undefined>(IMAGE_STORE, "readonly", (store) => store.get(key));
  return row?.blob instanceof Blob ? row.blob : null;
}

export async function saveSketchSnap(snap: SketchSnap): Promise<boolean> {
  const doc = parseDoc(snap.doc);
  if (!doc) return false;
  const saved = await withStore(SNAP_STORE, "readwrite", (store) => store.put({ ...snap, doc }));
  return saved !== undefined;
}

function parseRefRecords(raw: unknown): SketchRefRecord[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const records: SketchRefRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<SketchRefRecord>;
    if (typeof row.id !== "string" || !row.id) continue;
    records.push({
      id: row.id,
      name: typeof row.name === "string" && row.name.trim() ? row.name : "参考图",
      createdAt: typeof row.createdAt === "number" ? row.createdAt : 0,
      imageKey: typeof row.imageKey === "string" && row.imageKey ? row.imageKey : null,
      url: typeof row.url === "string" ? row.url : undefined,
    });
  }
  return records;
}

export async function loadSketchSnap(id: string): Promise<SketchSnap | null> {
  const row = await withStore<SketchSnap | undefined>(SNAP_STORE, "readonly", (store) => store.get(id));
  if (!row || (row.kind !== "temp" && row.kind !== "minute" && row.kind !== "saved") || typeof row.at !== "number") return null;
  const doc = parseDoc(row.doc);
  if (!doc) return null;
  return { id: row.id, kind: row.kind, at: row.at, doc, refs: parseRefRecords(row.refs) };
}

export async function listSketchSnaps(): Promise<SketchSnap[]> {
  const all = await withStore<SketchSnap[]>(SNAP_STORE, "readonly", (store) => store.getAll() as IDBRequest<SketchSnap[]>);
  if (!Array.isArray(all)) return [];
  const snaps: SketchSnap[] = [];
  for (const row of all) {
    const doc = parseDoc(row?.doc);
    if (!doc || (row.kind !== "temp" && row.kind !== "minute" && row.kind !== "saved")) continue;
    snaps.push({ id: row.id, kind: row.kind, at: row.at, doc, refs: parseRefRecords(row.refs) });
  }
  snaps.sort((a, b) => b.at - a.at);
  return snaps;
}

async function deleteSnap(id: string): Promise<void> {
  await withStore(SNAP_STORE, "readwrite", (store) => store.delete(id));
}

async function listImageKeys(): Promise<string[]> {
  const rows = await withStore<Array<{ key: string }>>(IMAGE_STORE, "readonly", (store) => store.getAll() as IDBRequest<Array<{ key: string }>>);
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => row.key).filter((key) => typeof key === "string");
}

/** 每分钟记录只留最近 60 条，并清掉已经没有任何记录引用的底图。 */
export async function pruneSketchHistory(extraImageKeys: string[]): Promise<void> {
  const snaps = await listSketchSnaps();
  const minutes = snaps.filter((snap) => snap.kind === "minute");
  const drop = minutes.slice(MAX_MINUTE_SNAPS);
  for (const snap of drop) await deleteSnap(snap.id);
  const dropped = new Set(drop.map((snap) => snap.id));
  const keepImages = new Set(extraImageKeys.filter(Boolean));
  for (const snap of snaps) {
    if (dropped.has(snap.id)) continue;
    if (snap.doc.baseImageKey) keepImages.add(snap.doc.baseImageKey);
    for (const ref of snap.refs ?? []) if (ref.imageKey) keepImages.add(ref.imageKey);
  }
  for (const key of await listImageKeys()) {
    if (!keepImages.has(key)) await withStore(IMAGE_STORE, "readwrite", (store) => store.delete(key));
  }
}
