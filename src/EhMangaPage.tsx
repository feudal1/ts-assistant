/** cache-bust: eh-manga-chinese-20261118 */
import { useCallback, useEffect, useRef, useState } from "react";
import "./ehentai.css";
import {
  type EhContentFilters,
  DEFAULT_EH_CONTENT_FILTERS,
  applyContentFiltersToUrl,
  contentFilterEmptyHint,
  contentFilterSummary,
  galleryPassesUserContentFilter,
} from "./ehContentFilters";

/** Minimal FSA types for environments where DOM lib lacks them. */
type FileSystemFileHandle = {
  createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
  getFile: () => Promise<File>;
};

/** Same-origin vite/chat path → local eh-proxy (8801). */
const EH_PROXY_PREFIX = "/eh-proxy";

/** How tapping a gallery opens it: page-by-page online, stitch+download strip, or zip of pages. */
type EhOpenMode = "direct" | "strip" | "zip";
const EH_OPEN_MODE_KEY = "eh-manga.openMode.v1";

/** Tailscale mesh: 100.x CGNAT, MagicDNS *.ts.net, or :8080 on a 100.* bind. */
function isTailscaleAccess(): boolean {
  try {
    const host = String(window.location.hostname || "").toLowerCase();
    if (host.endsWith(".ts.net")) return true;
    if (/^100\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

function readStoredOpenMode(): EhOpenMode | null {
  try {
    const v = localStorage.getItem(EH_OPEN_MODE_KEY);
    if (v === "direct" || v === "strip" || v === "zip") return v;
  } catch {
    /* ignore */
  }
  return null;
}

function defaultOpenMode(): EhOpenMode {
  return readStoredOpenMode() ?? (isTailscaleAccess() ? "direct" : "strip");
}

function persistOpenMode(mode: EhOpenMode): void {
  try {
    localStorage.setItem(EH_OPEN_MODE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export type EhGallery = {
  gid: number;
  token: string;
  title: string;
  category: string;
  rating: number;
  pages: number | null;
  posted: string;
  uploader: string;
  tags: string[];
  path: string;
  url: string;
  thumb: string;
};

type ListResponse = {
  ok: boolean;
  error?: string;
  blocked?: boolean;
  page?: number;
  minRating?: number | null;
  search?: string;
  count?: number;
  galleries?: EhGallery[];
  upstream?: string;
  /** Parsed "Found [about] N results". */
  resultCount?: number | null;
  pageSize?: number | null;
  /** How many pages the filtered search has (1-based). */
  pageCount?: number | null;
  /** 0-based last page index. Random draws 0..lastPage inclusive. */
  lastPage?: number | null;
};

type GalleryPageInfo = {
  index: number;
  thumb: string;
  viewPath: string;
  /** Proxied /__ehimg/... when known (from server prefetch). */
  src?: string;
  /** Reading-optimized /__ehxfer/... for phone transfer (smaller webp). */
  xferSrc?: string;
};

type ReaderSlot = GalleryPageInfo & {
  src: string;
  phase: "idle" | "loading" | "done" | "error";
};

const STAR_OPTIONS: { label: string; value: number | null }[] = [
  { label: "不限星级", value: null },
  { label: "≥ 2★", value: 2 },
  { label: "≥ 3★", value: 3 },
  { label: "≥ 4★", value: 4 },
  { label: "≥ 5★", value: 5 },
];

const CONTENT_FILTER_KIND = "manga" as const;

/**
 * Used only when the proxy did not return lastPage/pageCount.
 * Much wider than the old 0–80 window; the parsed catalog size is preferred.
 */
const RANDOM_PAGE_FALLBACK_MAX = 20000;
/** Empty / fully-duplicate draws before this scroll (or first load) gives up. */
const RANDOM_EMPTY_RETRIES = 12;
const READER_CONCURRENCY = 3;
/** Concurrent browser blob pulls while transferring server cache to the phone. */
const PRELOAD_CONCURRENCY = 12;

/** Client reinforce: Chinese Manga only; minor filter stays locked; AI / gay / custom follow settings. */
function galleryPassesContentFilter(g: EhGallery, filters: EhContentFilters): boolean {
  return galleryPassesUserContentFilter(g, filters, CONTENT_FILTER_KIND);
}

function galleryKey(g: EhGallery): string {
  return `${g.gid}-${g.token}`;
}

function fisherYates<T>(items: T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

/** Uniform among indexes in [0, lastPage] not yet drawn this session. */
function pickUnusedPage(used: Set<number>, lastPage: number): number | null {
  const last = Math.max(0, lastPage);
  const total = last + 1;
  let usedInRange = 0;
  for (const p of used) {
    if (p >= 0 && p <= last) usedInRange += 1;
  }
  if (usedInRange >= total) return null;
  // Rejection sampling for large catalogs (avoid allocating 30k+ arrays).
  if (total > 4096 && usedInRange / total < 0.55) {
    for (let i = 0; i < 80; i++) {
      const p = Math.floor(Math.random() * total);
      if (!used.has(p)) return p;
    }
  }
  const free: number[] = [];
  for (let i = 0; i <= last; i++) {
    if (!used.has(i)) free.push(i);
  }
  if (!free.length) return null;
  return free[Math.floor(Math.random() * free.length)] ?? null;
}

function catalogLastFrom(data: ListResponse): number | null {
  if (typeof data.lastPage === "number" && Number.isFinite(data.lastPage) && data.lastPage >= 0) {
    return Math.floor(data.lastPage);
  }
  if (typeof data.pageCount === "number" && Number.isFinite(data.pageCount) && data.pageCount >= 1) {
    return Math.floor(data.pageCount) - 1;
  }
  return null;
}


function thumbSrc(thumb: string): string {
  if (!thumb) return "";
  if (thumb.startsWith("http")) return thumb;
  return `${EH_PROXY_PREFIX}${thumb.startsWith("/") ? "" : "/"}${thumb}`;
}

function galleryHref(path: string): string {
  return `${EH_PROXY_PREFIX}${path.startsWith("/") ? "" : "/"}${path}`;
}

type AuthorTag = { namespace: "artist" | "group"; name: string; query: string };

/** artist: / group: tags as EH search queries (`artist:"name"`). Artists first. */
function authorTagsFrom(tags: string[] | undefined): AuthorTag[] {
  const out: AuthorTag[] = [];
  const seen = new Set<string>();
  const list = tags || [];
  const ordered = [
    ...list.filter((t) => /^artist\s*:/i.test(String(t || ""))),
    ...list.filter((t) => /^group\s*:/i.test(String(t || ""))),
  ];
  for (const raw of ordered) {
    const m = /^(artist|group)\s*:\s*(.+)$/i.exec(String(raw || "").trim());
    if (!m) continue;
    const namespace = m[1].toLowerCase() as "artist" | "group";
    const name = m[2].trim().replace(/^"+|"+$/g, "");
    if (!name) continue;
    const query = `${namespace}:"${name.replace(/"/g, "")}"`;
    const key = query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ namespace, name, query });
  }
  return out.slice(0, 4);
}

function AuthorTagButtons({
  tags,
  onSearch,
}: {
  tags: string[];
  onSearch: (query: string) => void;
}) {
  const authors = authorTagsFrom(tags);
  if (!authors.length) return null;
  return (
    <div className="eh-author-row">
      {authors.map((a) => (
        <button
          key={a.query}
          type="button"
          className="eh-author-tag"
          title={`按标签搜索 ${a.query}`}
          aria-label={`按标签搜索 ${a.namespace === "group" ? "社团" : "作者"} ${a.name}`}
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onSearch(a.query);
          }}
        >
          {a.namespace === "group" ? "♣" : "✎"}
        </button>
      ))}
    </div>
  );
}


const HISTORY_KEY = "eh-manga.history.v1";
const FAVORITES_KEY = "eh-manga.favorites.v1";
const HISTORY_CAP = 100;

export type EhSavedItem = {
  gid: number;
  token: string;
  title: string;
  thumb: string;
  rating: number;
  path: string;
  openedAt?: number;
  savedAt?: number;
  /** artist:/group: tags only. undefined = not looked up yet (old favorites). */
  tags?: string[];
};

function authorOnlyTags(tags: string[] | undefined): string[] {
  return (tags || []).map((t) => String(t)).filter((t) => /^(artist|group)\s*:/i.test(t.trim()));
}

function loadJsonList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function saveJsonList<T>(key: string, items: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    /* quota / private mode */
  }
}

type SavableGallery = Pick<EhGallery, "gid" | "token" | "title" | "thumb" | "rating" | "path"> & { tags?: string[] };

function toSavedItem(g: SavableGallery): EhSavedItem {
  const item: EhSavedItem = {
    gid: g.gid,
    token: g.token,
    title: g.title || "",
    thumb: g.thumb || "",
    rating: typeof g.rating === "number" ? g.rating : 0,
    path: g.path || `/g/${g.gid}/${g.token}/`,
  };
  const known = authorOnlyTags(g.tags);
  if (g.tags && g.tags.length) item.tags = known;
  return item;
}

function savedToGallery(item: EhSavedItem): EhGallery {
  return {
    gid: item.gid,
    token: item.token,
    title: item.title,
    category: "Manga",
    rating: item.rating,
    pages: null,
    posted: "",
    uploader: "",
    tags: item.tags || [],
    path: item.path || `/g/${item.gid}/${item.token}/`,
    url: "",
    thumb: item.thumb,
  };
}

function readHistory(): EhSavedItem[] {
  return loadJsonList<EhSavedItem>(HISTORY_KEY)
    .filter((x) => x && typeof x.gid === "number" && typeof x.token === "string")
    .sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0))
    .slice(0, HISTORY_CAP);
}

function pushHistory(g: EhGallery): EhSavedItem[] {
  const next = toSavedItem(g);
  next.openedAt = Date.now();
  const prev = readHistory().filter((x) => !(x.gid === next.gid && x.token === next.token));
  const list = [next, ...prev].slice(0, HISTORY_CAP);
  saveJsonList(HISTORY_KEY, list);
  enqueueStoreOp({ kind: "history", item: next });
  return list;
}

function readFavorites(): EhSavedItem[] {
  return loadJsonList<EhSavedItem>(FAVORITES_KEY)
    .filter((x) => x && typeof x.gid === "number" && typeof x.token === "string")
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

function isFavorite(list: EhSavedItem[], g: { gid: number; token: string }): boolean {
  return list.some((x) => x.gid === g.gid && x.token === g.token);
}

function toggleFavorite(g: SavableGallery): EhSavedItem[] {
  const prev = readFavorites();
  const exists = prev.some((x) => x.gid === g.gid && x.token === g.token);
  let list: EhSavedItem[];
  if (exists) {
    list = prev.filter((x) => !(x.gid === g.gid && x.token === g.token));
  } else {
    const item = toSavedItem(g);
    item.savedAt = Date.now();
    // Only trust tags from a real list/API item; empty means "unknown", so leave undefined for lazy fill.
    const known = authorOnlyTags(g.tags);
    if (g.tags && g.tags.length) item.tags = known;
    list = [item, ...prev];
  }
  saveJsonList(FAVORITES_KEY, list);
  const changed = exists ? toSavedItem(g) : list[0];
  enqueueStoreOp({ kind: "favorite", item: changed, on: !exists });
  return list;
}

/** Write looked-up artist/group tags back onto stored favorites without touching other fields. */
function patchFavoriteTags(gid: number, token: string, tags: string[]): EhSavedItem[] {
  const list = readFavorites().map((x) => (x.gid === gid && x.token === token ? { ...x, tags } : x));
  saveJsonList(FAVORITES_KEY, list);
  const item = list.find((x) => x.gid === gid && x.token === token);
  if (item) enqueueStoreOp({ kind: "favorite", item, on: true });
  return list;
}

/** Same as patchFavoriteTags for history entries (keeps openedAt, so order is unchanged). */
function patchHistoryTags(gid: number, token: string, tags: string[]): EhSavedItem[] {
  const list = readHistory().map((x) => (x.gid === gid && x.token === token ? { ...x, tags } : x));
  saveJsonList(HISTORY_KEY, list);
  const item = list.find((x) => x.gid === gid && x.token === token);
  if (item) enqueueStoreOp({ kind: "history", item });
  return list;
}

// ---------- server-side store sync (data/ehentai-store.json via eh-proxy) ----------
// localStorage is only an offline cache; the server store is the source of truth.
const STORE_QUEUE_KEY = "eh-manga.storeQueue.v1";
const STORE_MIGRATED_KEY = "eh-manga.storeMigrated.v1";

type StoreOp =
  | { kind: "favorite"; item: EhSavedItem; on: boolean }
  | { kind: "history"; item: EhSavedItem }
  | { kind: "merge"; favorites: EhSavedItem[]; history: EhSavedItem[] };

type StoreSnapshot = EhApiBase & { favorites?: EhSavedItem[]; history?: EhSavedItem[]; updatedAt?: number };

let storeListener: ((s: { favorites: EhSavedItem[]; history: EhSavedItem[] }) => void) | null = null;
let storeFlushing = false;

function storeApiUrl(sub = ""): string {
  return new URL(`${EH_PROXY_PREFIX}/api/manga-store${sub}`, window.location.origin).toString();
}

function applyServerStore(snap: StoreSnapshot): void {
  const fav = (snap.favorites || [])
    .filter((x) => x && typeof x.gid === "number" && typeof x.token === "string")
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  const hist = (snap.history || [])
    .filter((x) => x && typeof x.gid === "number" && typeof x.token === "string")
    .sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0))
    .slice(0, HISTORY_CAP);
  saveJsonList(FAVORITES_KEY, fav);
  saveJsonList(HISTORY_KEY, hist);
  storeListener?.({ favorites: fav, history: hist });
}

function enqueueStoreOp(op: StoreOp): void {
  const q = loadJsonList<StoreOp>(STORE_QUEUE_KEY);
  q.push(op);
  saveJsonList(STORE_QUEUE_KEY, q);
  void flushStoreQueue();
}

/** Send queued ops in order; each one is removed only after the server accepted it. */
async function flushStoreQueue(): Promise<void> {
  if (storeFlushing) return;
  storeFlushing = true;
  try {
    for (;;) {
      const q = loadJsonList<StoreOp>(STORE_QUEUE_KEY);
      const op = q[0];
      if (!op) return;
      const sub = op.kind === "merge" ? "/merge" : `/${op.kind}`;
      const body =
        op.kind === "merge"
          ? { favorites: op.favorites, history: op.history }
          : op.kind === "favorite"
            ? { item: op.item, on: op.on }
            : { item: op.item };
      const { ok, data } = await fetchEhJson<StoreSnapshot>(storeApiUrl(sub), undefined, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!ok || !data.ok) {
        // 4xx = malformed op; drop it so it can't block the queue forever.
        if (!ok) {
          const rest = loadJsonList<StoreOp>(STORE_QUEUE_KEY).slice(1);
          saveJsonList(STORE_QUEUE_KEY, rest);
          continue;
        }
        return;
      }
      const rest = loadJsonList<StoreOp>(STORE_QUEUE_KEY).slice(1);
      saveJsonList(STORE_QUEUE_KEY, rest);
      // Only adopt the server view once nothing local is still pending (avoids flicker).
      if (!rest.length) applyServerStore(data);
    }
  } catch {
    /* offline / proxy down: ops stay queued for the next sync */
  } finally {
    storeFlushing = false;
  }
}

/** Mount-time sync: load server store, migrate this origin's localStorage once, flush queue. */
async function initStoreSync(): Promise<void> {
  if (!localStorage.getItem(STORE_MIGRATED_KEY)) {
    const favorites = readFavorites();
    const history = readHistory();
    if (favorites.length || history.length) {
      const q = loadJsonList<StoreOp>(STORE_QUEUE_KEY);
      q.unshift({ kind: "merge", favorites, history });
      saveJsonList(STORE_QUEUE_KEY, q);
    }
    try {
      localStorage.setItem(STORE_MIGRATED_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  }
  if (loadJsonList<StoreOp>(STORE_QUEUE_KEY).length) {
    await flushStoreQueue();
    if (!loadJsonList<StoreOp>(STORE_QUEUE_KEY).length) return;
    return; // still offline: keep showing the local cache
  }
  try {
    const { ok, data } = await fetchEhJson<StoreSnapshot>(storeApiUrl());
    if (ok && data.ok && !loadJsonList<StoreOp>(STORE_QUEUE_KEY).length) applyServerStore(data);
  } catch {
    /* offline: local cache stays */
  }
}



const EH_RETRY_DELAYS_MS = [800, 1600, 3000, 3000, 3000, 3000];
const IMG_RETRY_DELAYS_MS = [500, 1000, 2000, 3000, 4000];
const LOAD_FAIL_TEXT = "加载失败，点此重试";

type EhApiBase = { ok?: boolean; error?: string; blocked?: boolean };

/** Thrown when /eh-proxy/api/* gave no usable JSON after all retries. */
class EhApiError extends Error {}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        window.clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

/**
 * Fetch /eh-proxy/api/* defensively: read text, JSON.parse in try/catch, and retry
 * (0.8s / 1.6s / 3s) on network errors, 5xx/429, empty bodies, or bad JSON.
 * A parsed 2xx/4xx JSON body is returned as-is so callers can show ok:false / blocked.
 */
async function fetchEhJson<T extends EhApiBase>(
  url: string,
  signal?: AbortSignal,
  init?: RequestInit,
): Promise<{ status: number; ok: boolean; data: T }> {
  let lastErr = "";
  for (let attempt = 0; attempt <= EH_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await sleepMs(EH_RETRY_DELAYS_MS[attempt - 1], signal);
    let status = 0;
    try {
      const res = await fetch(url, { ...(init || {}), credentials: "omit", signal });
      status = res.status;
      const text = await res.text();
      let data: T | null = null;
      if (text.trim()) {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (parsed && typeof parsed === "object") data = parsed as T;
        } catch {
          data = null;
        }
      }
      // The public tunnel sometimes answers 400 with an empty body; treat that as transient too.
      const transient = status >= 500 || status === 429 || (status === 400 && !text.trim());
      if (data && !transient) return { status, ok: res.ok, data };
      lastErr = data?.error || (text.trim() ? `HTTP ${status} 非 JSON 响应` : `HTTP ${status} 空响应`);
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw err;
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  console.warn(`[eh] ${url} failed after retries: ${lastErr}`);
  throw new EhApiError(lastErr || "加载失败");
}

function withRetryParam(src: string, n: number): string {
  if (!n) return src;
  return `${src}${src.includes("?") ? "&" : "?"}r=${n}`;
}

const IMG_FETCH_CONCURRENCY = 6;
type ImgPool = { limit: number; active: number; waiters: { prio: number; wake: () => void }[] };
/** Grid thumbnails share 6 slots; reader pages get 3 so the page in view arrives first. */
const IMG_POOLS: Record<"grid" | "reader", ImgPool> = {
  grid: { limit: IMG_FETCH_CONCURRENCY, active: 0, waiters: [] },
  reader: { limit: READER_CONCURRENCY, active: 0, waiters: [] },
};

function wakeNext(pool: ImgPool): void {
  if (!pool.waiters.length) return;
  // Lowest priority number first (reader: page order), FIFO among equals.
  let best = 0;
  for (let i = 1; i < pool.waiters.length; i++) if (pool.waiters[i].prio < pool.waiters[best].prio) best = i;
  pool.waiters.splice(best, 1)[0].wake();
}

/** Run fn holding a slot of the pool; aborted jobs give their turn to the next waiter. */
async function withImgSlot<T>(
  signal: AbortSignal,
  fn: () => Promise<T>,
  poolName: "grid" | "reader" = "grid",
  prio = 0,
): Promise<T> {
  const pool = IMG_POOLS[poolName];
  while (pool.active >= pool.limit) {
    await new Promise<void>((resolve) => pool.waiters.push({ prio, wake: resolve }));
    if (signal.aborted) {
      wakeNext(pool);
      throw new DOMException("Aborted", "AbortError");
    }
  }
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  pool.active += 1;
  try {
    return await fn();
  } finally {
    pool.active -= 1;
    wakeNext(pool);
  }
}

function isSameOriginUrl(src: string): boolean {
  try {
    return new URL(src, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Image that loads through fetch (so the global ngrok header is sent) → blob → object URL.
 * Lazy (only when near the viewport), max 6 concurrent, 5 retries with ?r=N
 * (0.5s…4s), text/html responses count as failures. After the last failure the
 * blank area is tappable to retry; that tap never bubbles to a parent (the card
 * button that opens the reader). onFinalError lets the reader refetch instead.
 * Cross-origin srcs fall back to a plain <img>.
 */
function RetryImg({
  src,
  className,
  alt = "",
  lazy,
  onFinalError,
  pool = "grid",
  priority = 0,
}: {
  src: string;
  className?: string;
  alt?: string;
  lazy?: boolean;
  onFinalError?: () => void;
  pool?: "grid" | "reader";
  priority?: number;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [objUrl, setObjUrl] = useState("");
  const [visible, setVisible] = useState(false);
  const holderRef = useRef<HTMLSpanElement | null>(null);
  const objUrlRef = useRef("");
  const timerRef = useRef<number | null>(null);
  const onFinalRef = useRef(onFinalError);
  onFinalRef.current = onFinalError;
  const viaFetch = isSameOriginUrl(src);
  void lazy; // every image is lazy now; prop kept for call sites

  const setBlobUrl = (u: string) => {
    if (objUrlRef.current) URL.revokeObjectURL(objUrlRef.current);
    objUrlRef.current = u;
    setObjUrl(u);
  };

  // Reset on src change; revoke on unmount.
  useEffect(() => {
    setAttempt(0);
    setFailed(false);
    setBlobUrl("");
    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      if (objUrlRef.current) URL.revokeObjectURL(objUrlRef.current);
      objUrlRef.current = "";
    };
  }, [src]);

  // Only start fetching once the placeholder is near the viewport.
  useEffect(() => {
    if (visible) return;
    const el = holderRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible(true);
      },
      { rootMargin: "600px 0px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  });

  const fail = useCallback(
    (tries: number) => {
      if (tries >= IMG_RETRY_DELAYS_MS.length) {
        if (onFinalRef.current) onFinalRef.current();
        else setFailed(true);
        return;
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setAttempt((n) => n + 1);
      }, IMG_RETRY_DELAYS_MS[tries]);
    },
    [],
  );

  useEffect(() => {
    if (!viaFetch || !visible || failed || objUrlRef.current) return;
    const ac = new AbortController();
    const tries = attempt % (IMG_RETRY_DELAYS_MS.length + 1);
    void withImgSlot(ac.signal, async () => {
      const res = await fetch(withRetryParam(src, attempt), { credentials: "omit", signal: ac.signal });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (!res.ok || ct.includes("text/html")) throw new Error(`bad image ${res.status} ${ct}`);
      const blob = await res.blob();
      if (!blob.size) throw new Error("empty image");
      return blob;
    }, pool, priority)
      .then((blob) => {
        if (ac.signal.aborted) return;
        setBlobUrl(URL.createObjectURL(blob));
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        fail(tries);
      });
    return () => ac.abort();
  }, [src, attempt, visible, failed, viaFetch, fail, pool, priority]);

  if (failed) {
    const retry = (e: { stopPropagation: () => void; preventDefault: () => void }) => {
      e.stopPropagation();
      e.preventDefault();
      setFailed(false);
      setAttempt((n) => n + 1);
    };
    return (
      <span
        role="button"
        tabIndex={0}
        className={`${className || ""} eh-img-failed`}
        title="图片加载失败，点此重试"
        onClick={retry}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") retry(e);
        }}
      >
        点此重试
      </span>
    );
  }

  if (!viaFetch) {
    return (
      <img
        className={className}
        src={withRetryParam(src, attempt)}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => fail(attempt % (IMG_RETRY_DELAYS_MS.length + 1))}
      />
    );
  }

  if (!objUrl) {
    return <span ref={holderRef} className={`${className || ""} eh-img-waiting`} aria-hidden="true" />;
  }
  return (
    <img
      className={className}
      src={objUrl}
      alt={alt}
      onError={() => {
        // Blob decoded badly (e.g. an HTML page slipped through): drop it and retry.
        setBlobUrl("");
        fail(attempt % (IMG_RETRY_DELAYS_MS.length + 1));
      }}
    />
  );
}

function buildGalleryUrl(pageNum: number, minRating: number | null, search: string, filters: EhContentFilters): URL {
  const url = new URL(`${EH_PROXY_PREFIX}/api/galleries`, window.location.origin);
  url.searchParams.set("page", String(pageNum));
  url.searchParams.set("category", "manga");
  if (minRating != null) url.searchParams.set("minRating", String(minRating));
  if (search.trim()) url.searchParams.set("search", search.trim());
  applyContentFiltersToUrl(url, filters);
  return url;
}



// ---------- reader cache (in-memory LRU + sessionStorage for metadata) ----------
const READER_CACHE_MAX_GALLERIES = 6;
const READER_CACHE_MAX_BYTES = 200 * 1024 * 1024;
const READER_META_SS_KEY = "eh-manga.readerMeta.v1";

type ReaderGalleryMeta = {
  title: string;
  tags: string[];
  fileCount: number | null;
  pages: GalleryPageInfo[];
};

type ReaderCacheEntry = {
  key: string;
  meta: ReaderGalleryMeta;
  images: Map<number, Blob>;
  bytes: number;
  lastAccess: number;
};

const readerCache = new Map<string, ReaderCacheEntry>();
let readerCacheBytes = 0;
/** While preloading, never evict this gallery — large books must stay complete. */
let readerCacheProtectedKey: string | null = null;
/** Server disk prefetch finished for this session; reader may open without all browser blobs. */
const serverPrefetchReady = new Set<string>();

function readerCacheKey(gid: number, token: string): string {
  return `${gid}-${token}`;
}

function touchReaderCache(entry: ReaderCacheEntry): void {
  entry.lastAccess = Date.now();
  readerCache.delete(entry.key);
  readerCache.set(entry.key, entry);
}

function evictReaderCache(): void {
  while (readerCache.size > READER_CACHE_MAX_GALLERIES || readerCacheBytes > READER_CACHE_MAX_BYTES) {
    let oldest: ReaderCacheEntry | null = null;
    for (const e of readerCache.values()) {
      if (e.key === readerCacheProtectedKey) continue;
      if (!oldest || e.lastAccess < oldest.lastAccess) oldest = e;
    }
    if (!oldest) break;
    readerCacheBytes -= oldest.bytes;
    readerCache.delete(oldest.key);
  }
}

function getReaderCache(gid: number, token: string): ReaderCacheEntry | null {
  const e = readerCache.get(readerCacheKey(gid, token));
  if (!e) return null;
  touchReaderCache(e);
  return e;
}

function isGalleryFullyCached(gid: number, token: string): boolean {
  const e = getReaderCache(gid, token);
  return Boolean(e && e.meta.pages.length > 0 && e.images.size >= e.meta.pages.length);
}

/** Open reader when fully blob-cached, or server prefetch done with page meta (lazy load). */
function isGalleryReadyToOpen(gid: number, token: string): boolean {
  if (isGalleryFullyCached(gid, token)) return true;
  const key = readerCacheKey(gid, token);
  if (!serverPrefetchReady.has(key)) return false;
  const e = getReaderCache(gid, token);
  return Boolean(e && e.meta.pages.length > 0);
}

function putReaderMeta(gid: number, token: string, meta: ReaderGalleryMeta): ReaderCacheEntry {
  const key = readerCacheKey(gid, token);
  let e = readerCache.get(key);
  if (!e) {
    e = { key, meta, images: new Map(), bytes: 0, lastAccess: Date.now() };
    readerCache.set(key, e);
  } else {
    e.meta = meta;
    touchReaderCache(e);
  }
  try {
    const raw = sessionStorage.getItem(READER_META_SS_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, ReaderGalleryMeta>) : {};
    all[key] = meta;
    const keys = Object.keys(all);
    if (keys.length > 40) {
      for (const k of keys.slice(0, keys.length - 40)) delete all[k];
    }
    sessionStorage.setItem(READER_META_SS_KEY, JSON.stringify(all));
  } catch {
    /* quota */
  }
  evictReaderCache();
  return e;
}

function getReaderMetaFromSession(gid: number, token: string): ReaderGalleryMeta | null {
  try {
    const raw = sessionStorage.getItem(READER_META_SS_KEY);
    if (!raw) return null;
    const all = JSON.parse(raw) as Record<string, ReaderGalleryMeta>;
    return all[readerCacheKey(gid, token)] || null;
  } catch {
    return null;
  }
}

function putReaderImage(gid: number, token: string, index: number, blob: Blob): void {
  const key = readerCacheKey(gid, token);
  let e = readerCache.get(key);
  if (!e) {
    e = {
      key,
      meta: { title: "", tags: [], fileCount: null, pages: [] },
      images: new Map(),
      bytes: 0,
      lastAccess: Date.now(),
    };
    readerCache.set(key, e);
  }
  const prev = e.images.get(index);
  if (prev) {
    e.bytes -= prev.size;
    readerCacheBytes -= prev.size;
  }
  e.images.set(index, blob);
  e.bytes += blob.size;
  readerCacheBytes += blob.size;
  touchReaderCache(e);
  evictReaderCache();
}

async function fetchReaderImageBlob(srcPath: string, signal?: AbortSignal): Promise<Blob> {
  const url = srcPath.startsWith("http")
    ? srcPath
    : `${window.location.origin}${srcPath.startsWith("/") ? "" : "/"}${srcPath}`;
  const res = await fetch(url, { credentials: "omit", signal });
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (!res.ok || ct.includes("text/html")) throw new Error(`bad image ${res.status}`);
  const blob = await res.blob();
  if (!blob.size) throw new Error("empty image");
  return blob;
}

/** Prefer /__ehxfer reading copy; derive from /__ehimg when needed. */
function resolveXferPath(page: GalleryPageInfo): string {
  if (page.xferSrc) return page.xferSrc;
  const src = page.src || "";
  if (src.startsWith("/__ehimg/")) return src.replace("/__ehimg/", "/__ehxfer/");
  return "";
}

/** Download one page into the reader cache via reading-optimized /__ehxfer (not fullimg). */
async function downloadPageToCache(
  gid: number,
  token: string,
  page: GalleryPageInfo,
  signal: AbortSignal,
): Promise<void> {
  const cached = getReaderCache(gid, token)?.images.get(page.index);
  if (cached) return;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (attempt > 0) await sleepMs(Math.min(3000, 500 * 2 ** (attempt - 1)), signal);
    try {
      let srcPath = page.src || "";
      let xferPath = resolveXferPath(page);
      if (!xferPath && !srcPath) {
        const url = new URL(`${EH_PROXY_PREFIX}/api/gallery-image`, window.location.origin);
        url.searchParams.set("view", page.viewPath);
        const { status, ok, data } = await fetchEhJson<{ ok?: boolean; src?: string; error?: string }>(
          url.toString(),
          signal,
        );
        if (!ok || !data.ok || !data.src) throw new Error(data.error || `HTTP ${status}`);
        srcPath = data.src;
        xferPath = resolveXferPath({ ...page, src: srcPath });
      }
      const fetchPath = xferPath || srcPath;
      if (!fetchPath) throw new Error("no image path");
      const blob = await fetchReaderImageBlob(thumbSrc(fetchPath), signal);
      putReaderImage(gid, token, page.index, blob);
      return;
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) throw err;
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

type PrefetchPageTiming = {
  index: number;
  ms: number;
  via: string;
  bytes?: number;
};

type PrefetchTimings = {
  startedAt?: number;
  listingMs?: number;
  downloadMs?: number;
  totalMs?: number;
  pagesDone?: number;
  pagesTotal?: number;
  fullimgOk?: number;
  imgFallback?: number;
  cacheHits?: number;
  avgPageMs?: number;
  maxPageMs?: number;
  /** Cumulative original image bytes finished downloading on the box. */
  bytesDone?: number;
  /** Wall-clock download throughput (bytes/sec) from download start. */
  downloadBps?: number;
  lastPage?: PrefetchPageTiming;
  slowest?: PrefetchPageTiming[];
};

type StripPhase = "idle" | "building" | "uploading" | "ready" | "error";

type PrefetchStatus = {
  ok?: boolean;
  error?: string;
  phase?: "listing" | "downloading" | "done" | "error" | "idle";
  done?: number;
  total?: number;
  title?: string;
  tags?: string[];
  fileCount?: number | null;
  pages?: GalleryPageInfo[];
  timings?: PrefetchTimings;
  stripPhase?: StripPhase;
  stripBytes?: number;
  stripMs?: number;
  stripUrl?: string;
  viaTunnel?: boolean;
  stripError?: string;
  stripWidth?: number;
  stripQuality?: number;
  stripPagesDone?: number;
  stripAttempt?: number;
  stripAttemptTotal?: number;
  stripUploadDone?: number;
  stripUploadTotal?: number;
  stripSkipped?: number;
  stripPartCount?: number;
  stripParts?: { index: number; url: string; bytes?: number; width?: number; height?: number }[];
  /** Server served on-disk strip.json without re-download/stitch. */
  stripCached?: boolean;
  stripFormat?: string;
  stripExt?: string;
  /** HTML reader shell (no attachment) — open in a tab to read. */
  stripViewUrl?: string;
  zipPhase?: "idle" | "building" | "ready" | "error";
  zipUrl?: string;
  zipBytes?: number;
  zipMs?: number;
  zipPages?: number;
  zipSkipped?: number;
  zipError?: string;
  zipName?: string;
  zipCached?: boolean;
};

type ZipReadyInfo = {
  zipUrl: string;
  zipBytes: number;
  zipPages?: number;
  zipSkipped?: number;
  zipName?: string;
  zipCached?: boolean;
};

type StripReadyInfo = {
  stripUrl: string;
  viaTunnel: boolean;
  stripBytes: number;
  stripMs?: number;
  stripPartCount?: number;
  stripParts?: { index: number; url: string; bytes?: number; width?: number; height?: number }[];
  stripCached?: boolean;
  /** Server encode format: jpeg | png | webp (PNG when taller than JPEG max). */
  stripFormat?: string;
  stripExt?: string;
  stripViewUrl?: string;
};

function absoluteStripUrl(url: string): string {
  const u = String(url || "").trim();
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  return `${window.location.origin}${u.startsWith("/") ? "" : "/"}${u}`;
}

/** Derive HTML reader URL from a /api/gallery-strip download URL. */
function stripViewUrlFromDownload(url: string): string {
  const u = String(url || "").trim();
  if (!u) return "";
  if (/\/api\/gallery-strip-view\b/i.test(u)) return u;
  return u.replace(/\/api\/gallery-strip\b/i, "/api/gallery-strip-view");
}

/** Auto-open strip: viewer pages in a new tab (keep list SPA); binary strips download. */
function isStripViewerPage(href: string): boolean {
  if (/\/api\/gallery-strip-view\b/i.test(href)) return true;
  if (/\.(jpe?g|png|webp)(\?|$)/i.test(href)) return false;
  if (/\/api\/gallery-strip\b/i.test(href)) return false;
  return true;
}

/** @returns true if viewer tab was opened via window.open (overlay may dismiss). */
function triggerStripAutoDownload(url: string, filename: string): boolean {
  try {
    (window as unknown as { __feudalStripDlAt?: number }).__feudalStripDlAt = Date.now();
  } catch {
    /* ignore */
  }
  const href = absoluteStripUrl(url);
  if (!href) return false;
  if (isStripViewerPage(href)) {
    // InfinityFree HTML viewer: open a new tab so this SPA (list scroll/filters) stays put.
    // Do not use location.href — leaving origin breaks Back into a fresh home.
    try {
      // Omit noopener in features: some browsers then return null even when a tab opened.
      const opened = window.open(href, "_blank");
      if (opened) {
        try {
          opened.opener = null;
        } catch {
          /* ignore */
        }
        return true;
      }
    } catch {
      /* popup blocked — overlay keeps backup link */
    }
    // Anchor fallback may still open; treat as blocked so overlay keeps a clickable link.
    try {
      const a = document.createElement("a");
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      /* ignore */
    }
    return false;
  }
  // Image/strip URL: ONE save only. Never open the network URL in a tab —
  // /api/gallery-strip sends Content-Disposition: attachment, so target=_blank
  // would trigger a second download.
  // IMPORTANT: use exactly ONE transfer. Firing both <a download> and a hidden
  // iframe started 2 parallel downloads on Android and halved effective speed
  // on a slow mobile path. Prefer iframe so Chrome's download
  // manager gets Content-Disposition:attachment; fall back to <a download>.
  try {
    const iframe = document.createElement("iframe");
    iframe.style.display = "none";
    iframe.setAttribute("aria-hidden", "true");
    iframe.src = href;
    document.body.appendChild(iframe);
    window.setTimeout(() => {
      try {
        iframe.remove();
      } catch {
        /* ignore */
      }
    }, 1_800_000);
    return true;
  } catch {
    /* fall through */
  }
  try {
    const a = document.createElement("a");
    a.href = href;
    a.download = filename || "gallery-strip.jpg";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

/** Fetch a strip part as a Blob (same-origin /eh-proxy). */
async function fetchStripPartBlob(url: string): Promise<Blob> {
  const href = absoluteStripUrl(url);
  const res = await fetch(href, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`strip part HTTP ${res.status}`);
  return await res.blob();
}

/** Stack JPEG part blobs into one baseline JPEG when the device canvas allows it. */
async function mergeStripPartBlobs(blobs: Blob[]): Promise<Blob> {
  if (blobs.length === 1) return blobs[0];
  const bitmaps = await Promise.all(blobs.map((b) => createImageBitmap(b)));
  try {
    const width = Math.max(...bitmaps.map((b) => b.width));
    const height = bitmaps.reduce((s, b) => s + b.height, 0);
    if (!width || !height) throw new Error("empty merge geometry");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    let y = 0;
    for (const bm of bitmaps) {
      ctx.drawImage(bm, Math.max(0, Math.floor((width - bm.width) / 2)), y);
      y += bm.height;
    }
    const out = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
        "image/jpeg",
        0.92,
      );
    });
    return out;
  } finally {
    for (const bm of bitmaps) {
      try {
        bm.close();
      } catch {
        /* ignore */
      }
    }
  }
}

type StripDeliverResult = {
  opened: boolean;
  saved: boolean;
  objectUrl?: string;
  /** How the file was opened / optionally saved. */
  mode?: "fsa" | "download" | "open-picker" | "viewer" | "blob-tab";
  /** Need a user click when popup was blocked (re-open / optional download). */
  needsLocalGesture?: boolean;
  /** Bytes kept for rare multi-part blob download fallback. */
  blob?: Blob;
  filename?: string;
};

/** Keep object URLs alive for the read tab; revoke only after a long delay. */
function scheduleStripBlobRevoke(objectUrl: string): void {
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {
      /* ignore */
    }
  }, 60 * 60_000);
}

function stripFilename(baseName: string, ext?: string): string {
  const e = String(ext || "jpg").replace(/^\./, "").toLowerCase() || "jpg";
  return `${baseName}.${e}`;
}

/**
 * Open an already-saved local File/Blob in a new tab for reading.
 * Use an HTML shell with <img> so mobile browsers do not treat a large image
 * blob navigation as another download. Never open network strip URLs here.
 */
function openObjectUrlInTab(objectUrl: string): boolean {
  try {
    const safeSrc = String(objectUrl || "").replace(/"/g, "&quot;");
    if (!safeSrc) return false;
    const html =
      "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
      "<title>长图</title>" +
      "<style>html,body{margin:0;background:#111;min-height:100%}" +
      "img{display:block;width:100%;height:auto}</style></head>" +
      "<body><img src=\"" +
      safeSrc +
      "\" alt=\"strip\"/></body></html>";
    const pageUrl = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    scheduleStripBlobRevoke(pageUrl);
    const w = window.open(pageUrl, "_blank");
    if (w) {
      try {
        w.opener = null;
      } catch {
        /* ignore */
      }
      return true;
    }
  } catch {
    /* popup blocked */
  }
  // Last resort: navigate directly to the image blob (may still download on some phones).
  try {
    const w = window.open(objectUrl, "_blank");
    if (w) {
      try {
        w.opener = null;
      } catch {
        /* ignore */
      }
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function downloadBlobViaAnchor(blob: Blob, filename: string): boolean {
  try {
    const objectUrl = URL.createObjectURL(blob);
    scheduleStripBlobRevoke(objectUrl);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename || "gallery-strip.jpg";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

/** Open strip bytes in a new tab for reading only — no save / download / FSA picker. */
function openStripBlobInTab(blob: Blob, filename?: string): StripDeliverResult {
  const objectUrl = URL.createObjectURL(blob);
  scheduleStripBlobRevoke(objectUrl);
  const opened = openObjectUrlInTab(objectUrl);
  return {
    opened,
    saved: false,
    objectUrl,
    mode: "blob-tab",
    needsLocalGesture: !opened,
    blob,
    filename,
  };
}

/**
 * Optional manual save (overlay 「下载长图」 backup). Silent <a download> only — no FSA picker.
 */
async function downloadStripBlobOptional(
  blob: Blob,
  filename: string,
): Promise<StripDeliverResult> {
  const saved = downloadBlobViaAnchor(blob, filename);
  return { opened: false, saved, blob, filename, mode: "download" };
}

/** Re-open an already-fetched strip blob in a new tab (user gesture / overlay). */
function reopenStripBlobInTab(blob: Blob, filename?: string): StripDeliverResult {
  return openStripBlobInTab(blob, filename);
}

function localizeClientStripError(msg: string): string {
  const m = String(msg || "");
  if (!m) return "拼长图失败";
  if (/too large for the JPEG/i.test(m)) return "长图尺寸超出 JPEG 限制，请重试（将自动改用 PNG）";
  if (/empty strip geometry/i.test(m)) return "拼图尺寸无效";
  if (m === "cancelled" || /已取消/.test(m)) return "已取消";
  if (/[\u4e00-\u9fff]/.test(m)) return m;
  return m;
}

/**
 * Deliver strip as ONE image: silent native download into Downloads only.
 * No FSA / showSaveFilePicker. Do NOT auto-open gallery-strip-view or any new tab.
 * Overlay 「重新下载长图」 is the retry path if the browser blocked auto-download.
 * Reading via strip-view remains optional (secondary overlay control), never primary.
 */
async function triggerStripPartsDownload(
  strip: StripReadyInfo,
  baseName: string,
  _existingHandle?: FileSystemFileHandle | null,
): Promise<StripDeliverResult> {
  const parts =
    Array.isArray(strip.stripParts) && strip.stripParts.length
      ? strip.stripParts
      : strip.stripUrl
        ? [{ index: 0, url: strip.stripUrl }]
        : [];
  if (!parts.length) return { opened: false, saved: false };
  const ext = strip.stripExt || (strip.stripFormat === "png" ? "png" : strip.stripFormat === "webp" ? "webp" : "jpg");
  const fileName = stripFilename(baseName, ext);
  const firstHref = absoluteStripUrl(parts[0].url);
  // InfinityFree / site HTML viewer: do NOT auto-open — caller adds to ready list; user clicks to open.
  if (parts.length === 1 && isStripViewerPage(firstHref)) {
    return {
      opened: false,
      saved: false,
      mode: "viewer",
      needsLocalGesture: true,
      filename: fileName,
      objectUrl: firstHref || undefined,
    };
  }
  // Single-part strip (normal tunnel path): NEVER fetch 100MB+ into JS memory.
  // <a download> + hidden iframe + Content-Disposition:attachment → system Downloads.
  if (parts.length === 1) {
    const viewRel =
      strip.stripViewUrl || stripViewUrlFromDownload(parts[0].url) || "";
    const viewAbs = viewRel ? absoluteStripUrl(viewRel) : "";
    let saved = false;
    try {
      saved = triggerStripAutoDownload(parts[0].url, fileName);
    } catch (err) {
      console.warn("[eh] native strip download failed", err);
    }
    return {
      opened: false,
      saved,
      objectUrl: viewAbs || undefined,
      mode: "download",
      // Gesture needed only when auto-download likely failed — overlay shows 「重新下载长图」.
      needsLocalGesture: !saved,
      filename: fileName,
    };
  }
  // Multi-part only: merge in memory (rare; prefs prefer one unsplit image).
  try {
    const blobs = await Promise.all(parts.map((p) => fetchStripPartBlob(p.url)));
    const out = await mergeStripPartBlobs(blobs);
    const typed =
      out.type && out.type !== "application/octet-stream"
        ? out
        : new Blob([out], {
            type: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg",
          });
    const saved = downloadBlobViaAnchor(typed, fileName);
    return {
      opened: false,
      saved,
      mode: "download",
      needsLocalGesture: !saved,
      blob: typed,
      filename: fileName,
    };
  } catch (err) {
    console.warn("[eh] fetch/download strip failed", err);
  }
  return { opened: false, saved: false, needsLocalGesture: true, mode: "download", filename: fileName };
}

function formatStripBytes(n: number | undefined): string {
  const b = typeof n === "number" && Number.isFinite(n) ? Math.max(0, n) : 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

function formatPrefetchMs(ms: number | undefined): string {
  const n = typeof ms === "number" && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (n < 1000) return `${Math.round(n)}ms`;
  return `${(n / 1000).toFixed(1)}s`;
}

/** Human download speed for Chinese UI (KB/s or MB/s). */
function formatDownloadSpeed(bps: number | undefined): string {
  const n = typeof bps === "number" && Number.isFinite(bps) ? Math.max(0, bps) : 0;
  if (n <= 0) return "—";
  if (n < 1024) return `${Math.round(n)} B/s`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB/s`;
  return `${(n / 1024 / 1024).toFixed(2)} MB/s`;
}

/** Client clock: open tap → reader visible (optional debug). */
let ehOpenTapAt = 0;
let ehLastTimingsLogKey = "";

/**
 * Phase 1: poll server-side gallery prefetch (box downloads originals).
 * Phase 2: wait for vertical long-image stitch on the box; deliver via tunnel HTTPS.
 * Caller auto-starts strip download when ready; optional 在线试看 uses lazy reader.
 */
async function preloadGallery(
  gallery: EhGallery,
  signal: AbortSignal,
  onProgress: (
    done: number,
    total: number,
    timings?: PrefetchTimings,
    stage?: "server" | "strip" | "ready",
    strip?: StripReadyInfo | null,
    stripMeta?: {
      stripAttempt?: number;
      stripAttemptTotal?: number;
      stripPhase?: StripPhase | string;
      stripSkipped?: number;
      downloadDone?: number;
      downloadTotal?: number;
      uploadDone?: number;
      uploadTotal?: number;
      stripCached?: boolean;
    },
  ) => void,
  opts?: { retryStrip?: boolean },
): Promise<{ meta: ReaderGalleryMeta; strip: StripReadyInfo }> {
  onProgress(0, 0, undefined, "server", null);
  const protectKey = readerCacheKey(gallery.gid, gallery.token);
  readerCacheProtectedKey = protectKey;
  const statusUrl = new URL(`${EH_PROXY_PREFIX}/api/gallery-prefetch`, window.location.origin);
  statusUrl.searchParams.set("gid", String(gallery.gid));
  statusUrl.searchParams.set("token", gallery.token);
  if (opts?.retryStrip) statusUrl.searchParams.set("retryStrip", "1");

  const fireCancel = () => {
    const cancelUrl = new URL(statusUrl.toString());
    cancelUrl.searchParams.set("cancel", "1");
    void fetch(cancelUrl.toString(), { credentials: "omit", cache: "no-store" }).catch(() => {});
  };

  try {
    if (signal.aborted) {
      fireCancel();
      throw new DOMException("Aborted", "AbortError");
    }
    // Box avoids TS control-flow treating lastMeta as always-null inside while(true).
    const metaBox: { current: ReaderGalleryMeta | null } = { current: null };
    let lastTimingsKey = "";
    let serverTimings: PrefetchTimings | undefined;

    const applyPages = (data: PrefetchStatus) => {
      if (!Array.isArray(data.pages) || !data.pages.length) return;
      metaBox.current = {
        title: data.title || gallery.title || metaBox.current?.title || "",
        tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : metaBox.current?.tags || [],
        fileCount:
          typeof data.fileCount === "number" ? data.fileCount : metaBox.current?.fileCount ?? null,
        pages: data.pages.map((p) => ({
          index: p.index,
          viewPath: p.viewPath,
          thumb: p.thumb || "",
          ...(p.src ? { src: p.src } : {}),
          ...(p.xferSrc ? { xferSrc: p.xferSrc } : {}),
        })),
      };
      putReaderMeta(gallery.gid, gallery.token, metaBox.current);
    };

    while (true) {
      if (signal.aborted) {
        fireCancel();
        throw new DOMException("Aborted", "AbortError");
      }
      const { status, ok, data } = await fetchEhJson<PrefetchStatus>(statusUrl.toString(), signal);
      if (!ok || !data.ok) throw new Error(data.error || `HTTP ${status}`);
      const done = typeof data.done === "number" ? data.done : 0;
      const total = typeof data.total === "number" ? data.total : 0;
      const timings = data.timings;
      if (timings) serverTimings = timings;
      applyPages(data);

      if (timings) {
        const key = `${timings.pagesDone}|${timings.totalMs}|${timings.listingMs}|${timings.downloadMs}|${data.stripPhase}|${data.stripBytes}`;
        if (key !== lastTimingsKey) {
          lastTimingsKey = key;
          ehLastTimingsLogKey = key;
          console.info("[eh] prefetch timings", timings, {
            stripPhase: data.stripPhase,
            stripBytes: data.stripBytes,
            stripUrl: data.stripUrl,
          });
        }
      }

      if (data.phase === "error") {
        throw new Error(data.error || "下载失败");
      }

      const sp = (data.stripPhase || "idle") as StripPhase | string;
      const stitchDone =
        typeof data.stripPagesDone === "number" && data.stripPagesDone > 0
          ? data.stripPagesDone
          : typeof data.stripUploadDone === "number"
            ? data.stripUploadDone
            : 0;
      const stitchTotalRaw =
        typeof data.stripUploadTotal === "number" && data.stripUploadTotal > 0
          ? data.stripUploadTotal
          : total > 0
            ? total
            : done;
      const uploadTotal = stitchTotalRaw;
      const uploadDone = stitchDone;
      const skipped = typeof data.stripSkipped === "number" ? data.stripSkipped : 0;
      // Leave "本机下载" as soon as stitch/upload is in progress (or phase already done).
      const uploadActive =
        sp === "uploading" ||
        sp === "building" ||
        (uploadTotal > 0 && sp !== "ready" && sp !== "error" && sp !== "idle" && (uploadDone > 0 || sp === "building"));
      const dualMeta = {
        stripSkipped: skipped,
        downloadDone: done,
        downloadTotal: total,
        uploadDone,
        uploadTotal,
        stripAttempt: typeof data.stripAttempt === "number" ? data.stripAttempt : 0,
        stripAttemptTotal:
          typeof data.stripAttemptTotal === "number" ? data.stripAttemptTotal : 0,
        stripPhase: sp,
      };

      // Ready can arrive while phase is still downloading (fast path) or after phase=done.
      if (sp === "ready" && data.stripUrl) {
        serverPrefetchReady.add(protectKey);
        if (!metaBox.current?.pages.length) {
          // Listing may not have landed in pages[] yet — synthesize from totals.
          metaBox.current = {
            title: data.title || gallery.title || "",
            tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : [],
            fileCount: typeof data.fileCount === "number" ? data.fileCount : total || null,
            pages: Array.from({ length: Math.max(total, done, 1) }, (_, i) => ({
              index: i + 1,
              viewPath: "",
              thumb: "",
            })),
          };
        }
        putReaderMeta(gallery.gid, gallery.token, metaBox.current);
        const stripParts = Array.isArray(data.stripParts)
          ? data.stripParts.map((p, i) => ({
              index: typeof p.index === "number" ? p.index : i,
              url: String(p.url || ""),
              bytes: typeof p.bytes === "number" ? p.bytes : undefined,
              width: typeof p.width === "number" ? p.width : undefined,
              height: typeof p.height === "number" ? p.height : undefined,
            })).filter((p) => p.url)
          : [];
        const strip: StripReadyInfo = {
          stripUrl: data.stripUrl,
          viaTunnel: Boolean(data.viaTunnel),
          stripBytes: typeof data.stripBytes === "number" ? data.stripBytes : 0,
          stripMs: typeof data.stripMs === "number" ? data.stripMs : undefined,
          stripPartCount:
            typeof data.stripPartCount === "number" ? data.stripPartCount : stripParts.length || 1,
          stripParts,
          stripCached: Boolean(data.stripCached),
          stripFormat: typeof data.stripFormat === "string" ? data.stripFormat : undefined,
          stripExt: typeof data.stripExt === "string" ? data.stripExt : undefined,
          stripViewUrl:
            typeof data.stripViewUrl === "string" && data.stripViewUrl
              ? data.stripViewUrl
              : stripViewUrlFromDownload(data.stripUrl),
        };
        const pagesLen = metaBox.current.pages.length;
        onProgress(pagesLen, pagesLen, serverTimings || timings, "ready", strip, {
          ...dualMeta,
          downloadDone: pagesLen,
          downloadTotal: pagesLen,
          uploadDone: uploadTotal > 0 ? uploadTotal : pagesLen,
          uploadTotal: uploadTotal > 0 ? uploadTotal : pagesLen,
          stripPhase: "ready",
          stripCached: Boolean(data.stripCached),
        });
        return { meta: metaBox.current, strip };
      }

      if (sp === "error") {
        throw new Error(localizeClientStripError(data.stripError || "拼长图失败"));
      }

      if (uploadActive || data.phase === "done") {
        serverPrefetchReady.add(protectKey);
        if (metaBox.current?.pages.length) putReaderMeta(gallery.gid, gallery.token, metaBox.current);

        // building → 拼长图进度；uploading kept for optional FTP opt-in
        onProgress(done, total, serverTimings || timings, "strip", null, {
          ...dualMeta,
          stripPhase: sp === "building" ? "building" : sp === "uploading" ? "uploading" : sp,
        });
        await sleepMs(data.phase === "done" ? 250 : 200, signal);
        continue;
      }

      // Pure download; stitch not started yet.
      onProgress(done, total, timings, "server", null, dualMeta);
      await sleepMs(200, signal);
    }
  } finally {
    if (signal.aborted) fireCancel();
    if (readerCacheProtectedKey === protectKey) readerCacheProtectedKey = null;
  }
}


/**
 * Zip path: poll server-side gallery prefetch (mode=zip) until a ZIP of
 * page-numbered originals is ready, then the caller triggers a download.
 */
async function preloadGalleryZip(
  gallery: EhGallery,
  signal: AbortSignal,
  onProgress: (
    done: number,
    total: number,
    timings?: PrefetchTimings,
    stage?: "server" | "strip" | "ready",
    zip?: ZipReadyInfo | null,
    meta?: {
      downloadDone?: number;
      downloadTotal?: number;
      uploadDone?: number;
      uploadTotal?: number;
      zipPhase?: string;
      zipCached?: boolean;
    },
  ) => void,
  opts?: { retryZip?: boolean },
): Promise<{ meta: ReaderGalleryMeta; zip: ZipReadyInfo }> {
  onProgress(0, 0, undefined, "server", null);
  const protectKey = readerCacheKey(gallery.gid, gallery.token);
  readerCacheProtectedKey = protectKey;
  const statusUrl = new URL(`${EH_PROXY_PREFIX}/api/gallery-prefetch`, window.location.origin);
  statusUrl.searchParams.set("gid", String(gallery.gid));
  statusUrl.searchParams.set("token", gallery.token);
  statusUrl.searchParams.set("mode", "zip");
  if (opts?.retryZip) statusUrl.searchParams.set("retryZip", "1");

  const fireCancel = () => {
    const cancelUrl = new URL(statusUrl.toString());
    cancelUrl.searchParams.set("cancel", "1");
    void fetch(cancelUrl.toString(), { credentials: "omit", cache: "no-store" }).catch(() => {});
  };

  try {
    if (signal.aborted) {
      fireCancel();
      throw new DOMException("Aborted", "AbortError");
    }
    const metaBox: { current: ReaderGalleryMeta | null } = { current: null };
    let serverTimings: PrefetchTimings | undefined;

    const applyPages = (data: PrefetchStatus) => {
      if (!Array.isArray(data.pages) || !data.pages.length) return;
      metaBox.current = {
        title: data.title || gallery.title || metaBox.current?.title || "",
        tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : metaBox.current?.tags || [],
        fileCount:
          typeof data.fileCount === "number" ? data.fileCount : metaBox.current?.fileCount ?? null,
        pages: data.pages.map((p) => ({
          index: p.index,
          viewPath: p.viewPath,
          thumb: p.thumb || "",
          ...(p.src ? { src: p.src } : {}),
          ...(p.xferSrc ? { xferSrc: p.xferSrc } : {}),
        })),
      };
      putReaderMeta(gallery.gid, gallery.token, metaBox.current);
    };

    while (true) {
      if (signal.aborted) {
        fireCancel();
        throw new DOMException("Aborted", "AbortError");
      }
      const { status, ok, data } = await fetchEhJson<PrefetchStatus>(statusUrl.toString(), signal);
      if (!ok || !data.ok) throw new Error(data.error || `HTTP ${status}`);
      if (data.phase === "error") {
        throw new Error(data.error === "cancelled" ? "已取消" : data.error || "下载失败");
      }
      const done = typeof data.done === "number" ? data.done : 0;
      const total = typeof data.total === "number" ? data.total : 0;
      if (data.timings) serverTimings = data.timings;
      applyPages(data);

      const zp = data.zipPhase || "idle";
      if (zp === "error") {
        throw new Error(data.zipError || "打包 ZIP 失败");
      }

      if (zp === "ready" && data.zipUrl) {
        serverPrefetchReady.add(protectKey);
        if (!metaBox.current?.pages.length) {
          const n = Math.max(total, done, typeof data.zipPages === "number" ? data.zipPages : 1, 1);
          metaBox.current = {
            title: data.title || gallery.title || "",
            tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : [],
            fileCount: typeof data.fileCount === "number" ? data.fileCount : n,
            pages: Array.from({ length: n }, (_, i) => ({
              index: i + 1,
              viewPath: "",
              thumb: "",
            })),
          };
        }
        putReaderMeta(gallery.gid, gallery.token, metaBox.current);
        const zip: ZipReadyInfo = {
          zipUrl: data.zipUrl,
          zipBytes: typeof data.zipBytes === "number" ? data.zipBytes : 0,
          zipPages: typeof data.zipPages === "number" ? data.zipPages : undefined,
          zipSkipped: typeof data.zipSkipped === "number" ? data.zipSkipped : undefined,
          zipName: typeof data.zipName === "string" && data.zipName ? data.zipName : undefined,
          zipCached: Boolean(data.zipCached),
        };
        const pagesLen = metaBox.current.pages.length;
        onProgress(pagesLen, pagesLen, serverTimings, "ready", zip, {
          downloadDone: pagesLen,
          downloadTotal: pagesLen,
          uploadDone: zip.zipPages || pagesLen,
          uploadTotal: zip.zipPages || pagesLen,
          zipPhase: "ready",
          zipCached: Boolean(data.zipCached),
        });
        return { meta: metaBox.current, zip };
      }

      const packing = zp === "building" || data.phase === "done";
      onProgress(done, total, serverTimings || data.timings, packing ? "strip" : "server", null, {
        downloadDone: done,
        downloadTotal: total,
        uploadDone: packing ? (typeof data.zipPages === "number" ? data.zipPages : 0) : 0,
        uploadTotal: packing ? Math.max(total, done) : 0,
        zipPhase: zp,
      });
      await sleepMs(data.phase === "done" ? 250 : 200, signal);
    }
  } finally {
    if (signal.aborted) fireCancel();
    if (readerCacheProtectedKey === protectKey) readerCacheProtectedKey = null;
  }
}

/**
 * Online-read path: server prefetch (mode=read, no strip) then pull every page into
 * the browser blob cache. Caller opens the reader only when fully cached (or early).
 */
async function preloadGalleryForRead(
  gallery: EhGallery,
  signal: AbortSignal,
  onProgress: (
    done: number,
    total: number,
    timings?: PrefetchTimings,
    stage?: "server" | "client" | "ready",
    meta?: {
      downloadDone?: number;
      downloadTotal?: number;
      clientDone?: number;
      clientTotal?: number;
      clientBps?: number;
      failed?: number;
    },
  ) => void,
): Promise<ReaderGalleryMeta> {
  onProgress(0, 0, undefined, "server");
  const protectKey = readerCacheKey(gallery.gid, gallery.token);
  readerCacheProtectedKey = protectKey;

  const statusUrl = new URL(`${EH_PROXY_PREFIX}/api/gallery-prefetch`, window.location.origin);
  statusUrl.searchParams.set("gid", String(gallery.gid));
  statusUrl.searchParams.set("token", gallery.token);
  statusUrl.searchParams.set("mode", "read");

  const fireCancel = () => {
    const cancelUrl = new URL(statusUrl.toString());
    cancelUrl.searchParams.set("cancel", "1");
    void fetch(cancelUrl.toString(), { credentials: "omit", cache: "no-store" }).catch(() => {});
  };

  try {
    if (signal.aborted) {
      fireCancel();
      throw new DOMException("Aborted", "AbortError");
    }

    // Already fully in browser memory — skip network.
    if (isGalleryFullyCached(gallery.gid, gallery.token)) {
      const hit = getReaderCache(gallery.gid, gallery.token)!;
      const n = hit.meta.pages.length;
      serverPrefetchReady.add(protectKey);
      onProgress(n, n, undefined, "ready", {
        downloadDone: n,
        downloadTotal: n,
        clientDone: n,
        clientTotal: n,
      });
      return hit.meta;
    }

    const metaBox: { current: ReaderGalleryMeta | null } = { current: null };
    let serverTimings: PrefetchTimings | undefined;

    const applyPages = (data: PrefetchStatus) => {
      if (!Array.isArray(data.pages) || !data.pages.length) return;
      metaBox.current = {
        title: data.title || gallery.title || metaBox.current?.title || "",
        tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : metaBox.current?.tags || [],
        fileCount:
          typeof data.fileCount === "number" ? data.fileCount : metaBox.current?.fileCount ?? null,
        pages: data.pages.map((p) => ({
          index: p.index,
          viewPath: p.viewPath,
          thumb: p.thumb || "",
          ...(p.src ? { src: p.src } : {}),
          ...(p.xferSrc ? { xferSrc: p.xferSrc } : {}),
        })),
      };
      putReaderMeta(gallery.gid, gallery.token, metaBox.current);
    };

    // Phase 1: wait for box to finish downloading originals (+xfer).
    while (true) {
      if (signal.aborted) {
        fireCancel();
        throw new DOMException("Aborted", "AbortError");
      }
      const { status, ok, data } = await fetchEhJson<PrefetchStatus>(statusUrl.toString(), signal);
      if (!ok || !data.ok) throw new Error(data.error || `HTTP ${status}`);
      if (data.phase === "error") {
        throw new Error(
          data.error === "cancelled" ? "已取消" : data.error || "下载失败",
        );
      }
      const done = typeof data.done === "number" ? data.done : 0;
      const total = typeof data.total === "number" ? data.total : 0;
      if (data.timings) serverTimings = data.timings;
      applyPages(data);
      onProgress(done, total, serverTimings || data.timings, "server", {
        downloadDone: done,
        downloadTotal: total,
      });
      if (data.phase === "done" && metaBox.current?.pages.length) {
        serverPrefetchReady.add(protectKey);
        break;
      }
      // phase=done with empty pages (shouldn't happen in read mode) — fall through to /api/gallery
      if (data.phase === "done") break;
      await sleepMs(200, signal);
    }

    // Fallback listing if prefetch returned no pages.
    if (!metaBox.current?.pages.length) {
      const url = new URL(`${EH_PROXY_PREFIX}/api/gallery`, window.location.origin);
      url.searchParams.set("gid", String(gallery.gid));
      url.searchParams.set("token", gallery.token);
      const { status, ok, data } = await fetchEhJson<{
        ok?: boolean;
        error?: string;
        title?: string;
        fileCount?: number;
        tags?: string[];
        pages?: GalleryPageInfo[];
      }>(url.toString(), signal);
      if (!ok || !data.ok) throw new Error(data.error || `HTTP ${status}`);
      metaBox.current = {
        title: data.title || gallery.title || "",
        tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : [],
        fileCount: typeof data.fileCount === "number" ? data.fileCount : null,
        pages: data.pages || [],
      };
      putReaderMeta(gallery.gid, gallery.token, metaBox.current);
    }

    const pages = metaBox.current.pages;
    if (!pages.length) throw new Error("未获取到页面列表");

    // Phase 2: pull each page into the phone browser blob cache.
    const total = pages.length;
    let clientDone = 0;
    let failed = 0;
    const started = performance.now();
    let bytesDone = 0;
    onProgress(0, total, serverTimings, "client", {
      downloadDone: total,
      downloadTotal: total,
      clientDone: 0,
      clientTotal: total,
      clientBps: 0,
      failed: 0,
    });

    let cursor = 0;
    const workers = Array.from({ length: Math.min(PRELOAD_CONCURRENCY, total) }, async () => {
      while (true) {
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        const i = cursor++;
        if (i >= total) return;
        const page = pages[i];
        try {
          await downloadPageToCache(gallery.gid, gallery.token, page, signal);
          const blob = getReaderCache(gallery.gid, gallery.token)?.images.get(page.index);
          if (blob) bytesDone += blob.size;
        } catch (err) {
          if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) throw err;
          failed += 1;
        }
        clientDone += 1;
        const elapsed = Math.max(0.05, (performance.now() - started) / 1000);
        onProgress(clientDone, total, serverTimings, "client", {
          downloadDone: total,
          downloadTotal: total,
          clientDone,
          clientTotal: total,
          clientBps: bytesDone > 0 ? Math.round(bytesDone / elapsed) : 0,
          failed,
        });
      }
    });
    await Promise.all(workers);

    if (signal.aborted) {
      fireCancel();
      throw new DOMException("Aborted", "AbortError");
    }

    const cached = getReaderCache(gallery.gid, gallery.token);
    const okCount = cached?.images.size ?? 0;
    if (okCount < total) {
      const miss = total - okCount;
      throw new Error(`缓存未完成：已缓存 ${okCount}/${total} 页，失败 ${miss} 页`);
    }

    onProgress(total, total, serverTimings, "ready", {
      downloadDone: total,
      downloadTotal: total,
      clientDone: total,
      clientTotal: total,
      failed: 0,
    });
    return metaBox.current;
  } finally {
    if (signal.aborted) fireCancel();
    if (readerCacheProtectedKey === protectKey) readerCacheProtectedKey = null;
  }
}


type DockJob = {
  id: string;
  gallery: EhGallery;
  done: number;
  total: number;
  error: string;
  timings?: PrefetchTimings | null;
  stage?: "server" | "strip" | "client" | "ready";
  /** strip stitch path vs online cache-then-open vs zip archive */
  variant?: "strip" | "read" | "zip";
  clientDone?: number;
  clientTotal?: number;
  clientBps?: number;
  stripUrl?: string;
  viaTunnel?: boolean;
  stripBytes?: number;
  stripAttempt?: number;
  stripAttemptTotal?: number;
  stripPhase?: string;
  stripSkipped?: number;
  stripPartCount?: number;
  stripParts?: StripReadyInfo["stripParts"];
  stripCached?: boolean;
  alreadyDelivered?: boolean;
  downloadDone?: number;
  downloadTotal?: number;
  uploadDone?: number;
  uploadTotal?: number;
  popupBlocked?: boolean;
  /** object URL from on-disk File (FSA) when available — not the primary network blob path */
  stripReadUrl?: string;
  stripSaved?: boolean;
  needsLocalGesture?: boolean;
  stripExt?: string;
  stripFormat?: string;
  stripFilename?: string;
  readyAt?: number;
};

/** InfinityFree strip finished — kept as a 「完成」 row only if the auto-open popup was blocked. */
function isDockStripReady(job: DockJob): boolean {
  return (
    job.variant !== "read" &&
    job.variant !== "zip" &&
    job.stage === "ready" &&
    Boolean(job.stripUrl) &&
    !job.error
  );
}

function cancelServerPrefetch(g: { gid: number; token: string }): void {
  const cancelUrl = new URL(`${EH_PROXY_PREFIX}/api/gallery-prefetch`, window.location.origin);
  cancelUrl.searchParams.set("gid", String(g.gid));
  cancelUrl.searchParams.set("token", g.token);
  cancelUrl.searchParams.set("cancel", "1");
  void fetch(cancelUrl.toString(), { credentials: "omit", cache: "no-store" }).catch(() => {});
}

function emptyDockJob(g: EhGallery, variant: "strip" | "read" | "zip"): DockJob {
  return {
    id: galleryKey(g),
    gallery: g,
    done: 0,
    total: 0,
    error: "",
    timings: null,
    stage: "server",
    variant,
    clientDone: 0,
    clientTotal: 0,
    clientBps: 0,
    stripAttempt: 0,
    stripAttemptTotal: 0,
    stripPhase: undefined,
    stripSkipped: 0,
    downloadDone: 0,
    downloadTotal: 0,
    uploadDone: 0,
    uploadTotal: 0,
    popupBlocked: false,
    stripReadUrl: undefined,
    stripSaved: false,
    needsLocalGesture: false,
    stripExt: variant === "zip" ? "zip" : undefined,
    stripFormat: undefined,
    stripFilename: undefined,
    readyAt: undefined,
  };
}

function openHrefInNewTab(href: string): boolean {
  try {
    const w = window.open(href, "_blank");
    if (w) {
      try {
        w.opener = null;
      } catch {
        /* ignore */
      }
      return true;
    }
  } catch {
    /* popup blocked — fall through to anchor */
  }
  try {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

/** Open InfinityFree/site strip URL in a new tab. True only if window.open succeeded (not blocked). */
function tryOpenStripViewerTab(href: string): boolean {
  const url = absoluteStripUrl(href);
  if (!url) return false;
  try {
    const w = window.open(url, "_blank");
    if (w) {
      try {
        w.opener = null;
      } catch {
        /* ignore */
      }
      return true;
    }
  } catch {
    /* popup blocked */
  }
  return false;
}

function capReadyDockJobs(list: DockJob[], limit = 30): DockJob[] {
  const ready = list.filter(isDockStripReady).sort((a, b) => (b.readyAt || 0) - (a.readyAt || 0));
  if (ready.length <= limit) return list;
  const keep = new Set(ready.slice(0, limit).map((j) => j.id));
  return list.filter((j) => !isDockStripReady(j) || keep.has(j.id));
}

function EhPreloadOverlay({
  gallery,
  done,
  total,
  error,
  timings,
  stage = "server",
  variant = "strip",
  stripUrl,
  viaTunnel,
  stripBytes,
  stripAttempt = 0,
  stripAttemptTotal = 0,
  stripPhase,
  stripSkipped = 0,
  downloadDone: downloadDoneProp,
  downloadTotal: downloadTotalProp,
  uploadDone: uploadDoneProp,
  uploadTotal: uploadTotalProp,
  clientDone: clientDoneProp,
  clientTotal: clientTotalProp,
  clientBps = 0,
  popupBlocked = false,
  stripCached = false,
  alreadyDelivered = false,
  stripParts,
  stripReadUrl,
  stripSaved = false,
  needsLocalGesture = false,
  stripExt,
  stripFilename,
  compact = false,
  onCancel,
  onRetry,
  onPreview,
  onSaveOpenLocal,
  onOpenFromDownloads,
}: {
  gallery: EhGallery;
  done: number;
  total: number;
  error: string;
  timings?: PrefetchTimings | null;
  stage?: "server" | "strip" | "client" | "ready";
  /** strip = stitch+download; read = online cache-then-open; zip = page-numbered archive */
  variant?: "strip" | "read" | "zip";
  stripUrl?: string;
  viaTunnel?: boolean;
  stripBytes?: number;
  stripAttempt?: number;
  stripAttemptTotal?: number;
  stripPhase?: string;
  stripSkipped?: number;
  downloadDone?: number;
  downloadTotal?: number;
  uploadDone?: number;
  uploadTotal?: number;
  clientDone?: number;
  clientTotal?: number;
  clientBps?: number;
  popupBlocked?: boolean;
  stripCached?: boolean;
  alreadyDelivered?: boolean;
  stripParts?: StripReadyInfo["stripParts"];
  /** object URL from on-disk File when FSA succeeded */
  stripReadUrl?: string;
  stripSaved?: boolean;
  needsLocalGesture?: boolean;
  stripExt?: string;
  stripFilename?: string;
  /** Slim bottom-right dock row (no timings / long copy). */
  compact?: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onPreview?: () => void;
  onSaveOpenLocal?: () => void;
  onOpenFromDownloads?: () => void;
}) {
  const title = (gallery.title || "").trim() || `${gallery.gid}/${gallery.token}`;
  const listingMs = timings?.listingMs ?? 0;
  const downloadMs = timings?.downloadMs ?? 0;
  const totalMs = timings?.totalMs ?? 0;
  const fullimgOk = timings?.fullimgOk ?? 0;
  const imgFallback = timings?.imgFallback ?? 0;
  const cacheHits = timings?.cacheHits ?? 0;
  const avgPageMs = timings?.avgPageMs ?? 0;
  const maxPageMs = timings?.maxPageMs ?? 0;
  const bytesDone = timings?.bytesDone ?? 0;
  const downloadBps = timings?.downloadBps ?? 0;
  const slowest = timings?.slowest?.[0];
  const slowIdx = slowest?.index ?? timings?.lastPage?.index;
  const slowMs = slowest?.ms ?? maxPageMs;
  const showTimings = Boolean(timings) && !error;
  const isRead = variant === "read";
  const isZip = variant === "zip";
  const isStrip = stage === "strip";
  const isClient = stage === "client";
  const isReady = stage === "ready";
  const absUrl = stripUrl ? absoluteStripUrl(stripUrl) : "";
  const isSiteViewer = Boolean(absUrl && /ifree\.page|infinityfree/i.test(absUrl));
  const readHref = (stripReadUrl || absUrl || "").trim();
  const fileName = stripFilename || (isZip ? `${gallery.gid}-${gallery.token}.zip` : `${gallery.gid}-${gallery.token}.${stripExt || "jpg"}`);
  const retryLabel = isZip ? "重新下载 ZIP" : "重新下载长图";

  // Dual bars: download (top) + upload/client (bottom). Prefer dedicated fields; fall back to done/total.
  const dlDone = typeof downloadDoneProp === "number" ? downloadDoneProp : isStrip || isReady || isClient ? Math.max(done, total) : done;
  const dlTotal = typeof downloadTotalProp === "number" ? downloadTotalProp : total;
  const clientDone =
    typeof clientDoneProp === "number"
      ? clientDoneProp
      : isRead && (isClient || isReady)
        ? done
        : 0;
  const clientTotal =
    typeof clientTotalProp === "number"
      ? clientTotalProp
      : isRead && (isClient || isReady)
        ? total
        : 0;
  const upDone =
    typeof uploadDoneProp === "number"
      ? uploadDoneProp
      : isReady && !isRead
        ? Math.max(dlDone, dlTotal)
        : isStrip && (stripPhase === "uploading" || stripPhase === "building")
          ? done
          : 0;
  const upTotal =
    typeof uploadTotalProp === "number"
      ? uploadTotalProp
      : isReady && !isRead
        ? Math.max(dlDone, dlTotal)
        : isStrip && (stripPhase === "uploading" || stripPhase === "building")
          ? total
          : 0;
  const dlPct = dlTotal > 0 ? Math.min(100, Math.round((dlDone / dlTotal) * 100)) : 0;
  const upPct = upTotal > 0 ? Math.min(100, Math.round((upDone / upTotal) * 100)) : 0;
  const clientPct =
    clientTotal > 0 ? Math.min(100, Math.round((clientDone / clientTotal) * 100)) : 0;
  const stitching = !isRead && (stripPhase === "building" || (isStrip && stripPhase !== "uploading"));
  const dlSpeedHint =
    !isReady && !error && !isClient && downloadBps > 0
      ? ` · ${formatDownloadSpeed(downloadBps)}`
      : !isReady && !error && !isClient && bytesDone > 0
        ? ` · ${formatStripBytes(bytesDone)}`
        : "";
  const dlLabel = isRead
    ? dlTotal > 0
      ? `盒子缓存 ${dlDone} / ${dlTotal}${dlSpeedHint}`
      : `盒子缓存 …${dlSpeedHint}`
    : dlTotal > 0
      ? `本机下载 ${dlDone} / ${dlTotal}${dlSpeedHint}`
      : `本机下载 …${dlSpeedHint}`;
  const clientSpeedHint =
    !isReady && !error && clientBps > 0 ? ` · ${formatDownloadSpeed(clientBps)}` : "";
  const clientLabel =
    clientTotal > 0
      ? `已缓存 ${clientDone} / ${clientTotal} 页${clientSpeedHint}`
      : `已缓存 …${clientSpeedHint}`;
  const upLabel = (() => {
    if (isRead) return clientLabel;
    if (isZip) {
      const skip = stripSkipped > 0 ? `（跳过 ${stripSkipped}）` : "";
      if (isReady) {
        return upTotal > 0 ? `打包 ZIP ${upDone} / ${upTotal}${skip}` : `ZIP 已就绪${skip}`;
      }
      if (stripPhase === "building" || isStrip) {
        return upTotal > 0 ? `打包 ZIP ${upDone} / ${upTotal}${skip}` : `正在打包 ZIP…${skip}`;
      }
      return "等待打包 ZIP";
    }
    const skip = stripSkipped > 0 ? `（跳过 ${stripSkipped}）` : "";
    if (stripPhase === "uploading") {
      return upTotal > 0
        ? `上传到你的站点 ${upDone}/${upTotal}${skip}`
        : `上传到你的站点 …${skip}`;
    }
    const attemptHint =
      stripAttemptTotal > 1 && stripAttempt > 0
        ? ` · 尝试 ${stripAttempt}/${stripAttemptTotal}`
        : "";
    if (upTotal > 0) return `拼成长图 ${upDone} / ${upTotal}${skip}${attemptHint}`;
    if (stitching || isStrip || isReady) return `拼成长图 …${skip}${attemptHint}`;
    return "拼成长图 0 / ?";
  })();

  const statusText = error
    ? error
    : isRead
      ? isReady
        ? "缓存完成，正在打开阅读…"
        : isClient
          ? "正在把页图缓存到手机…完成后自动打开；可点「提前阅读」"
          : "正在下载页图到盒子…完成后会再缓存到手机"
      : isZip
      ? isReady
        ? alreadyDelivered
          ? "本会话已下载过这个 ZIP；可点下方重新下载"
          : needsLocalGesture
            ? "若未开始下载，请点下方「重新下载 ZIP」"
            : "ZIP 已开始下载（图片按页数命名）"
        : stitching
          ? "正在把页图打成 ZIP…"
          : "正在下载页图到盒子…完成后会打成 ZIP 并下载"
      : isReady
      ? alreadyDelivered
        ? "已缓存，本会话已下载过；可点下方重新下载"
        : stripCached
          ? needsLocalGesture
            ? "已缓存；若未开始下载，请点下方「重新下载长图」"
            : "已缓存，已自动下载到本机"
          : needsLocalGesture
            ? isSiteViewer
              ? "弹窗被拦截，请点下方链接打开长图"
              : "若未开始下载，请点下方「重新下载长图」"
            : isSiteViewer
              ? "弹窗被拦截，请点右下角「完成」打开"
              : "弹窗被拦截，请点右下角「完成」打开"
      : stitching
        ? "正在拼成长图…（可点「直接看」逐页阅读，不下载整张）"
        : "本机下载并上传到你的站点；完成后自动开新标签；弹窗被拦截则留「完成」可点；单页超时则跳过";

  return (
    <div
      className={`eh-preload${compact ? " is-compact" : ""}`}
      role="status"
      aria-live="polite"
      aria-label="下载进度"
    >
      <div className="eh-preload-card">
        <div className="eh-preload-head">
          <p className="eh-preload-title" title={title}>
            {title}
          </p>
          <button type="button" className="eh-preload-x" onClick={onCancel} title={isReady ? "关闭" : "取消"}>
            ×
          </button>
        </div>
        {!compact || error ? <p className="eh-preload-status">{statusText}</p> : null}
        {!error && !isReady ? (
          <div className="eh-preload-tracks">
            <div className="eh-preload-track">
              <p className="eh-preload-track-label">
                {dlLabel}
                {compact && dlTotal > 0 ? ` · ${dlPct}%` : ""}
              </p>
              <div
                className={`eh-preload-bar${dlTotal <= 0 ? " is-indeterminate" : ""}`}
                aria-hidden="true"
              >
                <div
                  className="eh-preload-bar-fill"
                  style={{ width: dlTotal > 0 ? `${dlPct}%` : "30%" }}
                />
              </div>
              {!compact ? (
                <p className="eh-muted eh-preload-pct">
                  {dlTotal > 0
                    ? `${dlPct}%${!isClient && downloadBps > 0 ? ` · ${formatDownloadSpeed(downloadBps)}` : !isClient && bytesDone > 0 ? ` · ${formatStripBytes(bytesDone)}` : ""}`
                    : "等待列表…"}
                </p>
              ) : null}
            </div>
            <div className="eh-preload-track">
              <p className="eh-preload-track-label">
                {upLabel}
                {compact
                  ? isRead
                    ? clientTotal > 0
                      ? ` · ${clientPct}%`
                      : ""
                    : upTotal > 0
                      ? ` · ${upPct}%`
                      : ""
                  : ""}
              </p>
              <div
                className={`eh-preload-bar eh-preload-bar--upload${
                  isRead
                    ? clientTotal <= 0
                      ? " is-indeterminate"
                      : ""
                    : upTotal <= 0
                      ? " is-indeterminate"
                      : ""
                }`}
                aria-hidden="true"
              >
                <div
                  className="eh-preload-bar-fill"
                  style={{
                    width: isRead
                      ? clientTotal > 0
                        ? `${clientPct}%`
                        : "30%"
                      : upTotal > 0
                        ? `${upPct}%`
                        : "30%",
                  }}
                />
              </div>
              {!compact ? (
                <p className="eh-muted eh-preload-pct">
                  {isRead
                    ? clientTotal > 0
                      ? `${clientPct}%${clientBps > 0 ? ` · ${formatDownloadSpeed(clientBps)}` : ""}`
                      : stage === "server"
                        ? "等待手机缓存…"
                        : "缓存中…"
                    : upTotal > 0
                      ? `${upPct}%`
                      : "等待上传…"}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
        {!compact && !isRead && isReady && !error ? (
          <p className="eh-muted eh-preload-pct" style={{ marginTop: 0, textAlign: "left" }}>
            {isZip
              ? `${formatStripBytes(stripBytes)} · ZIP，图片按页数命名（01、02…）`
              : viaTunnel
              ? stripCached
                ? `${formatStripBytes(stripBytes)} · 本地缓存命中，跳过下载/拼接`
                : `${formatStripBytes(stripBytes)} · 经当前隧道拼成单张长图（${(stripExt || "jpg").toUpperCase()}）`
              : isSiteViewer
                ? popupBlocked
                  ? "点链接打开后可关掉本窗口，列表位置不变"
                  : `${formatStripBytes(stripBytes)} · 直链`
                : `${formatStripBytes(stripBytes)} · 已自动下载到本机`}
          </p>
        ) : null}
        {showTimings && !compact && !isReady && !(isRead && isClient) ? (
          <div className="eh-preload-timings eh-muted" aria-live="polite">
            <div>
              列表 {formatPrefetchMs(listingMs)} · 下载 {formatPrefetchMs(downloadMs)}
              {downloadBps > 0 ? ` · ${formatDownloadSpeed(downloadBps)}` : ""}
              {bytesDone > 0 ? ` · ${formatStripBytes(bytesDone)}` : ""}
              {" "}· 合计 {formatPrefetchMs(totalMs)}
            </div>
            {!isStrip ? (
              <div>
                fullimg {fullimgOk} · 换节点 {imgFallback} · 缓存命中 {cacheHits} · 页均{" "}
                {formatPrefetchMs(avgPageMs)}
                {typeof slowIdx === "number" && slowMs > 0
                  ? ` · 最慢第${slowIdx}页 ${formatPrefetchMs(slowMs)}`
                  : ""}
              </div>
            ) : null}
          </div>
        ) : null}
        {!compact && !isRead && isReady && (readHref || absUrl || needsLocalGesture) && !error ? (
          <div className="eh-preload-strip-link">
            {isSiteViewer ? (
              <a href={absUrl} target="_blank" rel="noopener noreferrer">
                在新标签打开长图
              </a>
            ) : (
              <div>
                {onOpenFromDownloads ? (
                  <p style={{ margin: "0 0 8px" }}>
                    <button type="button" className="eh-preload-primary-link" onClick={onOpenFromDownloads}>
                      {retryLabel}
                    </button>
                  </p>
                ) : absUrl ? (
                  <p style={{ margin: "0 0 8px" }}>
                    <a className="eh-preload-primary-link" href={absUrl} download={fileName} rel="noopener noreferrer">
                      {retryLabel}（{fileName}）
                    </a>
                  </p>
                ) : null}
                {readHref ? (
                  <p style={{ margin: "0 0 6px" }}>
                    <a href={readHref} target="_blank" rel="noopener noreferrer">
                      可选：打开阅读页
                    </a>
                  </p>
                ) : onSaveOpenLocal ? (
                  <p style={{ margin: "0 0 6px" }}>
                    <button type="button" className="eh-preload-secondary" onClick={onSaveOpenLocal}>
                      可选：打开阅读页
                    </button>
                  </p>
                ) : null}
              </div>
            )}
            <p className="eh-muted" style={{ margin: "6px 0 0", fontSize: "0.75rem", wordBreak: "break-all" }}>
              {fileName}
              {absUrl ? ` · ${absUrl}` : ""}
            </p>
          </div>
        ) : null}
        {(!compact || error) ? (
        <div className="eh-preload-actions">
          {error ? (
            <button type="button" onClick={onRetry}>
              重试
            </button>
          ) : null}
          {!error && onPreview && !compact ? (
            <button type="button" className="eh-preload-secondary" onClick={onPreview}>
              {isRead
                ? isReady
                  ? "打开阅读"
                  : "提前阅读"
                : isReady
                  ? "在线阅读"
                  : "直接看（不拼长图）"}
            </button>
          ) : null}
          {!compact && !isRead && isReady && !error && isSiteViewer && absUrl ? (
            <a className="eh-preload-primary-link" href={absUrl} target="_blank" rel="noopener noreferrer">
              新标签打开
            </a>
          ) : null}
          {isReady && !error && !isSiteViewer && onOpenFromDownloads && (isZip || !compact) ? (
            <button type="button" className="eh-preload-primary-link" onClick={onOpenFromDownloads}>
              {retryLabel}
            </button>
          ) : null}
          {!compact ? (
            <button type="button" onClick={onCancel}>
              {isReady ? "关闭" : "取消"}
            </button>
          ) : (
            <button type="button" onClick={onCancel}>
              关闭
            </button>
          )}
        </div>
        ) : null}
      </div>
    </div>
  );
}

function EhReader({
  gallery,
  onClose,
  onSearchAuthor,
  onDownloadStrip,
  onDownloadZip,
}: {
  gallery: EhGallery;
  onClose: () => void;
  onSearchAuthor: (query: string) => void;
  /** Optional: stitch+download long strip (explicit; not auto on Tailscale direct). */
  onDownloadStrip?: () => void;
  /** Optional: download a ZIP of page-numbered originals. */
  onDownloadZip?: () => void;
}) {
  const cached = getReaderCache(gallery.gid, gallery.token);
  const meta = cached?.meta;
  const [title, setTitle] = useState(meta?.title || gallery.title);
  const [tags, setTags] = useState<string[]>(meta?.tags?.length ? meta.tags : gallery.tags || []);
  const [slots, setSlots] = useState<ReaderSlot[]>(() => {
    const pages = meta?.pages || [];
    return pages.map((pg) => {
      const blob = cached?.images.get(pg.index);
      return {
        ...pg,
        src: blob ? URL.createObjectURL(blob) : "",
        phase: blob ? ("done" as const) : ("idle" as const),
      };
    });
  });
  const [listError, setListError] = useState("");
  const [listLoading, setListLoading] = useState(!(meta && meta.pages.length));
  const [fileCount, setFileCount] = useState<number | null>(meta?.fileCount ?? gallery.pages);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const slotsRef = useRef<ReaderSlot[]>(slots);
  const queueRef = useRef<number[]>([]);
  const queuedRef = useRef<Set<number>>(new Set());
  const inflightRef = useRef(0);
  const triesRef = useRef<Map<number, number>>(new Map());
  const aliveRef = useRef(true);
  const pumpRef = useRef<() => void>(() => {});
  const blobUrlsRef = useRef<string[]>(slots.filter((x) => x.src.startsWith("blob:")).map((x) => x.src));

  slotsRef.current = slots;

  useEffect(() => {
    aliveRef.current = true;
    if (ehOpenTapAt > 0) {
      const ms = Math.round(performance.now() - ehOpenTapAt);
      console.info("[eh] open→reader visible", { ms, gid: gallery.gid, token: gallery.token });
      ehOpenTapAt = 0;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      aliveRef.current = false;
      window.removeEventListener("keydown", onKey);
      for (const u of blobUrlsRef.current) URL.revokeObjectURL(u);
      blobUrlsRef.current = [];
    };
  }, [onClose]);

  const applyBlobToSlot = useCallback((index: number, blob: Blob) => {
    const obj = URL.createObjectURL(blob);
    blobUrlsRef.current.push(obj);
    slotsRef.current = slotsRef.current.map((s) =>
      s.index === index ? { ...s, src: obj, phase: "done" } : s,
    );
    setSlots(slotsRef.current);
  }, []);

  const enqueue = useCallback((index: number) => {
    if (queuedRef.current.has(index)) return;
    const slot = slotsRef.current.find((s) => s.index === index);
    if (!slot || slot.src || slot.phase === "loading" || slot.phase === "error") return;
    queuedRef.current.add(index);
    queueRef.current.push(index);
    pumpRef.current();
  }, []);

  useEffect(() => {
    pumpRef.current = () => {
      while (inflightRef.current < READER_CONCURRENCY && queueRef.current.length) {
        const index = queueRef.current.shift();
        if (index == null) break;
        const slot = slotsRef.current.find((s) => s.index === index);
        if (!slot || slot.src || slot.phase === "loading" || slot.phase === "error") {
          queuedRef.current.delete(index);
          continue;
        }
        const hit = getReaderCache(gallery.gid, gallery.token)?.images.get(index);
        if (hit) {
          queuedRef.current.delete(index);
          applyBlobToSlot(index, hit);
          continue;
        }
        inflightRef.current += 1;
        slotsRef.current = slotsRef.current.map((s) => (s.index === index ? { ...s, phase: "loading" } : s));
        setSlots(slotsRef.current);
        void downloadPageToCache(gallery.gid, gallery.token, slot, new AbortController().signal)
          .then(() => {
            if (!aliveRef.current) return;
            const blob = getReaderCache(gallery.gid, gallery.token)?.images.get(index);
            if (!blob) throw new Error("cache miss after download");
            applyBlobToSlot(index, blob);
          })
          .catch(() => {
            if (!aliveRef.current) return;
            const n = (triesRef.current.get(index) || 0) + 1;
            triesRef.current.set(index, n);
            const phase = n < 2 ? "idle" : "error";
            slotsRef.current = slotsRef.current.map((s) =>
              s.index === index ? { ...s, src: "", phase } : s,
            );
            setSlots(slotsRef.current);
            if (n < 2) queueRef.current.push(index);
          })
          .finally(() => {
            inflightRef.current -= 1;
            queuedRef.current.delete(index);
            if (aliveRef.current) pumpRef.current();
          });
      }
    };
  }, [gallery.gid, gallery.token, applyBlobToSlot]);

  // Hydrate from cache on open; only fetch metadata if somehow missing.
  useEffect(() => {
    const ac = new AbortController();
    const mem = getReaderCache(gallery.gid, gallery.token);
    if (mem?.meta.pages.length) {
      const pages: ReaderSlot[] = mem.meta.pages.map((pg) => {
        const blob = mem.images.get(pg.index);
        if (blob) {
          const obj = URL.createObjectURL(blob);
          blobUrlsRef.current.push(obj);
          return { ...pg, src: obj, phase: "done" as const };
        }
        return { ...pg, src: "", phase: "idle" as const };
      });
      if (mem.meta.title) setTitle(mem.meta.title);
      if (mem.meta.tags.length) setTags(mem.meta.tags);
      if (mem.meta.fileCount != null) setFileCount(mem.meta.fileCount);
      slotsRef.current = pages;
      setSlots(pages);
      setListLoading(false);
      for (const pg of pages) if (!pg.src) enqueue(pg.index);
      return () => ac.abort();
    }

    setListLoading(true);
    const url = new URL(`${EH_PROXY_PREFIX}/api/gallery`, window.location.origin);
    url.searchParams.set("gid", String(gallery.gid));
    url.searchParams.set("token", gallery.token);
    void (async () => {
      try {
        const { status, ok, data } = await fetchEhJson<{
          ok?: boolean;
          error?: string;
          title?: string;
          fileCount?: number;
          tags?: string[];
          pages?: GalleryPageInfo[];
        }>(url.toString(), ac.signal);
        if (!ok || !data.ok) throw new Error(data.error || `HTTP ${status}`);
        const m: ReaderGalleryMeta = {
          title: data.title || gallery.title || "",
          tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : [],
          fileCount: typeof data.fileCount === "number" ? data.fileCount : null,
          pages: data.pages || [],
        };
        putReaderMeta(gallery.gid, gallery.token, m);
        if (ac.signal.aborted) return;
        if (m.title) setTitle(m.title);
        if (m.tags.length) setTags(m.tags);
        if (m.fileCount != null) setFileCount(m.fileCount);
        const pages: ReaderSlot[] = m.pages.map((pg) => ({ ...pg, src: "", phase: "idle" as const }));
        slotsRef.current = pages;
        setSlots(pages);
        for (const pg of pages) enqueue(pg.index);
      } catch (err) {
        if (ac.signal.aborted) return;
        setListError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!ac.signal.aborted) setListLoading(false);
      }
    })();
    return () => ac.abort();
  }, [gallery.gid, gallery.token, gallery.title, enqueue]);

  useEffect(() => {
    const root = scrollerRef.current;
    if (!root || slots.length === 0) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idx = Number((entry.target as HTMLElement).dataset.index);
          if (Number.isFinite(idx)) enqueue(idx);
        }
      },
      { root, rootMargin: "1400px 0px" },
    );
    root.querySelectorAll<HTMLElement>("[data-index]").forEach((node) => obs.observe(node));
    return () => obs.disconnect();
  }, [slots, enqueue]);

  const shown = slots.length || fileCount || 0;

  return (
    <div className="eh-reader" role="dialog" aria-modal="true" aria-label={title}>
      <header className="eh-reader-bar">
        <button type="button" onClick={onClose}>
          关闭
        </button>
        <div className="eh-reader-heading">
          <strong className="eh-reader-title">{title}</strong>
          <AuthorTagButtons tags={tags} onSearch={onSearchAuthor} />
        </div>
        <span className="eh-muted">
          {shown ? `${slots.length || shown} 页` : ""}
          {listLoading ? " · 读取全部页面…" : " · 向下滚动"}
        </span>
        {onDownloadStrip ? (
          <button type="button" className="eh-reader-strip-btn" onClick={onDownloadStrip} title="拼成长图并下载到本机">
            下载长图
          </button>
        ) : null}
        {onDownloadZip ? (
          <button type="button" className="eh-reader-zip-btn" onClick={onDownloadZip} title="打包 ZIP，图片按页数命名">
            下载 ZIP
          </button>
        ) : null}
      </header>
      <div className="eh-reader-fab" role="toolbar" aria-label="阅读操作">
        <button type="button" onClick={onClose}>
          关闭
        </button>
        {onDownloadStrip ? (
          <button type="button" className="eh-reader-strip-btn" onClick={onDownloadStrip} title="拼成长图并下载到本机">
            下载长图
          </button>
        ) : null}
        {onDownloadZip ? (
          <button type="button" className="eh-reader-zip-btn" onClick={onDownloadZip} title="打包 ZIP，图片按页数命名">
            下载 ZIP
          </button>
        ) : null}
      </div>
      <div className="eh-reader-scroll" ref={scrollerRef}>
        {listError ? <p className="eh-error">{listError}</p> : null}
        {slots.map((s) => (
          <figure key={s.index} className="eh-reader-page" data-index={s.index}>
            {s.src ? (
              <img
                src={s.src}
                alt={`第 ${s.index} 页`}
                onError={() => {
                  const n = triesRef.current.get(s.index) || 0;
                  triesRef.current.set(s.index, n + 1);
                  setSlots((prev) =>
                    prev.map((x) =>
                      x.index === s.index ? { ...x, src: "", phase: n + 1 >= 2 ? "error" : "idle" } : x,
                    ),
                  );
                  queuedRef.current.delete(s.index);
                  if (n + 1 < 2) enqueue(s.index);
                }}
              />
            ) : s.thumb && s.phase !== "error" ? (
              <RetryImg className="is-thumb" src={thumbSrc(s.thumb)} />
            ) : (
              <button
                type="button"
                className="eh-reader-ph"
                onClick={() => {
                  triesRef.current.set(s.index, 0);
                  setSlots((prev) => prev.map((x) => (x.index === s.index ? { ...x, src: "", phase: "idle" } : x)));
                  queuedRef.current.delete(s.index);
                  enqueue(s.index);
                }}
              >
                {s.phase === "error" ? `第 ${s.index} 页加载失败，点击重试` : `第 ${s.index} 页`}
              </button>
            )}
            <figcaption>
              第 {s.index} 页{s.phase === "loading" ? " · 加载中" : ""}
            </figcaption>
          </figure>
        ))}
        {listLoading && slots.length === 0 ? (
          <p className="eh-reader-wait">正在读取页列表…</p>
        ) : null}
      </div>
    </div>
  );
}


const FAVORITE_TAG_CONCURRENCY = 3;

/**
 * Dedicated favorites / history page: same card grid as the main list.
 * favorites: newest saved first; history: most recently opened first.
 */
function EhFavoritesPage({
  mode = "favorites",
  items,
  favorites,
  onOpen,
  onToggleFavorite,
  onSearchAuthor,
  onItemsChange,
}: {
  mode?: "favorites" | "history";
  items: EhSavedItem[];
  favorites: EhSavedItem[];
  onOpen: (item: EhSavedItem) => void;
  onToggleFavorite: (item: EhSavedItem) => void;
  onSearchAuthor: (query: string) => void;
  onItemsChange: (list: EhSavedItem[]) => void;
}) {
  const isHistory = mode === "history";
  const attemptedRef = useRef<Set<string>>(new Set());
  const inflightRef = useRef(0);
  const aliveRef = useRef(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Lazily fill artist/group tags for old favorites that never stored them.
  useEffect(() => {
    const pending = items.filter((f) => f.tags === undefined && !attemptedRef.current.has(`${f.gid}-${f.token}`));
    for (const item of pending) {
      if (inflightRef.current >= FAVORITE_TAG_CONCURRENCY) break;
      const key = `${item.gid}-${item.token}`;
      attemptedRef.current.add(key);
      inflightRef.current += 1;
      const url = new URL(`${EH_PROXY_PREFIX}/api/gallery`, window.location.origin);
      url.searchParams.set("gid", String(item.gid));
      url.searchParams.set("token", item.token);
      url.searchParams.set("meta", "1");
      void fetchEhJson<{ ok?: boolean; tags?: string[] }>(url.toString())
        .then(({ ok, data }) => {
          if (!ok || !data.ok || !Array.isArray(data.tags)) return;
          const tags = authorOnlyTags(data.tags);
          const list = isHistory ? patchHistoryTags(item.gid, item.token, tags) : patchFavoriteTags(item.gid, item.token, tags);
          if (aliveRef.current) onItemsChange(list);
        })
        .catch(() => {
          /* leave undefined; retried next time the page opens */
        })
        .finally(() => {
          inflightRef.current -= 1;
          if (aliveRef.current) setTick((n) => n + 1);
        });
    }
  }, [items, tick, onItemsChange, isHistory]);

  return (
    <section className="eh-favorites-page" aria-label={isHistory ? "历史" : "收藏"}>
      <div className="eh-favorites-head">
        <strong>{isHistory ? "历史" : "收藏"}</strong>
        <span className="eh-muted">
          {items.length} 条 · {isHistory ? "最近打开在前" : "最新收藏在前"}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="eh-empty">{isHistory ? "暂无历史" : "暂无收藏"}</p>
      ) : (
        <div className="eh-grid">
          {items.map((item) => {
            const fav = isFavorite(favorites, item);
            return (
            <div key={`${mode}-${item.gid}-${item.token}`} className="eh-card-wrap">
              <button type="button" className="eh-card" onClick={() => onOpen(item)} title={item.title}>
                <div className="eh-thumb-wrap">
                  {item.thumb ? (
                    <RetryImg className="eh-thumb" src={thumbSrc(item.thumb)} lazy />
                  ) : (
                    <div className="eh-thumb eh-thumb--empty">无预览</div>
                  )}
                </div>
              </button>
              <div className="eh-card-actions">
                <button
                  type="button"
                  className={`eh-fav-btn eh-fav-btn--card${fav ? " is-active" : ""}`}
                  aria-pressed={fav}
                  title={fav ? "取消收藏" : "加入收藏"}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite(item);
                  }}
                >
                  {fav ? "★" : "☆"}
                </button>
                <AuthorTagButtons tags={item.tags || []} onSearch={onSearchAuthor} />
              </div>
            </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function EhentaiPage() {
  const [minRating, setMinRating] = useState<number | null>(5);
  const contentFilters = DEFAULT_EH_CONTENT_FILTERS;
  const [search, setSearch] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [randomMode, setRandomMode] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [galleries, setGalleries] = useState<EhGallery[]>([]);
  const [upstream, setUpstream] = useState("");
  const [hasMore, setHasMore] = useState(true);
  const [randomSession, setRandomSession] = useState(0);
  const [usedPageCount, setUsedPageCount] = useState(0);
  const [lastDrawnPage, setLastDrawnPage] = useState<number | null>(null);
  const [catalogLastPage, setCatalogLastPage] = useState<number | null>(null);
  const [reader, setReader] = useState<EhGallery | null>(null);
  /** In-flight + ready dock rows; new jobs prepend (rendered bottom-up) and never replace others. Auto-opened rows drop; blocked ones stay until 完成. */
  const [dockJobs, setDockJobs] = useState<DockJob[]>([]);
  const dockJobsRef = useRef<DockJob[]>([]);
  dockJobsRef.current = dockJobs;
  const preloadAcMapRef = useRef<Map<string, AbortController>>(new Map());
  const stripAutoDlKeysRef = useRef<Set<string>>(new Set());
  /** Unused after open-only mode; kept null so dismiss/cancel cleanup stays simple. */
  const stripSaveHandleRef = useRef<FileSystemFileHandle | null>(null);
  /** Blob kept for overlay optional download fallback (rare multi-part). */
  const stripPendingBlobRef = useRef<Blob | null>(null);
  const preloadPushedRef = useRef(false);

  const patchDockJob = useCallback((id: string, updater: (prev: DockJob) => DockJob | null) => {
    setDockJobs((list) => {
      const idx = list.findIndex((j) => j.id === id);
      if (idx < 0) return list;
      const next = updater(list[idx]);
      if (next == null) return list.filter((j) => j.id !== id);
      if (next === list[idx]) return list;
      const copy = list.slice();
      copy[idx] = next;
      return copy;
    });
  }, []);

  const upsertDockJob = useCallback((job: DockJob) => {
    setDockJobs((list) => [job, ...list.filter((j) => j.id !== job.id)]);
  }, []);

  const removeDockJob = useCallback((id: string, opts?: { cancelServer?: boolean; abort?: boolean }) => {
    const cur = dockJobsRef.current.find((j) => j.id === id);
    if (opts?.abort !== false) {
      preloadAcMapRef.current.get(id)?.abort();
      preloadAcMapRef.current.delete(id);
    } else {
      preloadAcMapRef.current.delete(id);
    }
    if (opts?.cancelServer && cur) cancelServerPrefetch(cur.gallery);
    setDockJobs((list) => list.filter((j) => j.id !== id));
  }, []);

  const startJobAc = useCallback((id: string) => {
    preloadAcMapRef.current.get(id)?.abort();
    const ac = new AbortController();
    preloadAcMapRef.current.set(id, ac);
    return ac;
  }, []);


  // Only the full-page reader covers app chrome; progress dock must not.
  useEffect(() => {
    document.documentElement.classList.toggle("eh-reader-open", reader != null);
    return () => document.documentElement.classList.remove("eh-reader-open");
  }, [reader]);

  const [history, setHistory] = useState<EhSavedItem[]>(() => readHistory());
  const [favorites, setFavorites] = useState<EhSavedItem[]>(() => readFavorites());

  // Server store is the source of truth; localStorage is just the offline cache.
  useEffect(() => {
    storeListener = ({ favorites: f, history: h }) => {
      setFavorites(f);
      setHistory(h);
    };
    void initStoreSync();
    return () => {
      storeListener = null;
    };
  }, []);
  const [view, setView] = useState<"list" | "favorites" | "history">("list");
  /** Tailscale defaults to direct page viewing; strip stitch remains optional. */
  const [openMode, setOpenMode] = useState<EhOpenMode>(() => defaultOpenMode());
  const openModeRef = useRef(openMode);
  openModeRef.current = openMode;
  const viewRef = useRef(view);
  viewRef.current = view;
  const listScrollRef = useRef(0);
  const shellRef = useRef<HTMLDivElement | null>(null);
  /** Set when a popstate should land on the list instead of favorites (author search from reader). */
  const leaveFavoritesOnPopRef = useRef(false);

  /** True while the current reader owns a history entry (Safari Back closes it). */
  const readerPushedRef = useRef(false);
  const readerOpenRef = useRef(false);
  readerOpenRef.current = reader != null;

  const showReader = useCallback((g: EhGallery) => {
    // Gate: every page blob must be in the browser LRU before the reader opens.
    // Direct/Tailscale path uses openDirectReader instead (EhReader loads /api/gallery itself).
    if (!isGalleryReadyToOpen(g.gid, g.token)) {
      console.warn("[eh] showReader blocked: gallery not ready", galleryKey(g));
      return;
    }
    setReader(g);
    try {
      const base = window.history.state;
      const prev = base && typeof base === "object" ? (base as Record<string, unknown>) : {};
      const nextUrl = `${window.location.pathname}${window.location.search}#ehm-reader`;
      if (preloadPushedRef.current) {
        // Reuse the preload history entry so one Back closes the reader.
        window.history.replaceState({ ...prev, ehReader: galleryKey(g) }, "", nextUrl);
        preloadPushedRef.current = false;
        readerPushedRef.current = true;
      } else {
        window.history.pushState({ ...prev, ehReader: galleryKey(g) }, "", nextUrl);
        readerPushedRef.current = true;
      }
    } catch {
      readerPushedRef.current = false;
      preloadPushedRef.current = false;
    }
  }, []);

  /**
   * Mesh/direct online read: cache every page first (progress overlay), then open reader.
   * opts.earlySkipCache = open immediately with lazy loads (「提前阅读」 / strip overlay shortcut).
   */
  /**
   * Mesh/direct online read: cache every page first (progress overlay), then open reader.
   * opts.earlySkipCache = open immediately with lazy loads (「提前阅读」 / strip overlay shortcut).
   */
  const openDirectReader = useCallback(
    (g: EhGallery, opts?: { earlySkipCache?: boolean }) => {
      setHistory(pushHistory(g));
      ehOpenTapAt = performance.now();
      const id = galleryKey(g);

      const openNow = () => {
        const cur = dockJobsRef.current.find((j) => j.id === id);
        // Only drop a read-cache job; keep a strip/zip row for the same gallery.
        if (cur?.variant === "read") {
          preloadAcMapRef.current.get(id)?.abort();
          preloadAcMapRef.current.delete(id);
          setDockJobs((list) => list.filter((j) => j.id !== id));
        }
        setReader(g);
        try {
          const base = window.history.state;
          const prev = base && typeof base === "object" ? (base as Record<string, unknown>) : {};
          const nextUrl = `${window.location.pathname}${window.location.search}#ehm-reader`;
          if (preloadPushedRef.current) {
            window.history.replaceState({ ...prev, ehReader: galleryKey(g) }, "", nextUrl);
            preloadPushedRef.current = false;
            readerPushedRef.current = true;
          } else {
            window.history.pushState({ ...prev, ehReader: galleryKey(g) }, "", nextUrl);
            readerPushedRef.current = true;
          }
        } catch {
          readerPushedRef.current = false;
          preloadPushedRef.current = false;
        }
      };

      // Already fully cached this session — open immediately.
      if (opts?.earlySkipCache || isGalleryFullyCached(g.gid, g.token)) {
        openNow();
        return;
      }

      const existing = dockJobsRef.current.find((j) => j.id === id);
      if (existing && existing.variant === "read" && !existing.error && existing.stage !== "ready") {
        return;
      }

      const ac = startJobAc(id);
      upsertDockJob(emptyDockJob(g, "read"));
      preloadPushedRef.current = false;

      void preloadGalleryForRead(g, ac.signal, (done, total, timings, stage, meta) => {
        if (ac.signal.aborted) return;
        patchDockJob(id, (prev) => {
          if (prev.gallery.gid !== g.gid) return prev;
          if (prev.error === "已取消") return prev;
          const clientDone = typeof meta?.clientDone === "number" ? meta.clientDone : prev.clientDone ?? 0;
          const clientTotal =
            typeof meta?.clientTotal === "number" && meta.clientTotal > 0
              ? meta.clientTotal
              : prev.clientTotal ?? 0;
          const dlDone =
            typeof meta?.downloadDone === "number"
              ? Math.max(prev.downloadDone ?? 0, meta.downloadDone)
              : Math.max(prev.downloadDone ?? 0, done);
          const dlTotal =
            typeof meta?.downloadTotal === "number" && meta.downloadTotal > 0
              ? meta.downloadTotal
              : total > 0
                ? total
                : prev.downloadTotal ?? prev.total;
          return {
            ...prev,
            variant: "read",
            done: stage === "client" || stage === "ready" ? clientDone : dlDone,
            total: stage === "client" || stage === "ready" ? clientTotal || dlTotal : dlTotal,
            error: "",
            timings: timings ?? prev.timings ?? null,
            stage: stage ?? prev.stage ?? "server",
            downloadDone: dlDone,
            downloadTotal: dlTotal,
            clientDone,
            clientTotal,
            clientBps: typeof meta?.clientBps === "number" ? meta.clientBps : prev.clientBps ?? 0,
          };
        });
      })
        .then(() => {
          if (ac.signal.aborted) return;
          openNow();
        })
        .catch((err) => {
          if (ac.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
          patchDockJob(id, (prev) =>
            prev.gallery.gid === g.gid
              ? {
                  ...prev,
                  variant: "read",
                  error: err instanceof Error ? err.message : "缓存失败",
                }
              : prev,
          );
        });
    },
    [patchDockJob, startJobAc, upsertDockJob],
  );

  const chooseOpenMode = useCallback((mode: EhOpenMode) => {
    setOpenMode(mode);
    persistOpenMode(mode);
  }, []);

  const cancelDockJob = useCallback((id: string) => {
    const cur = dockJobsRef.current.find((j) => j.id === id);
    if (!cur) {
      removeDockJob(id, { cancelServer: false, abort: true });
      return;
    }
    if (cur.stage === "ready" || cur.error) {
      removeDockJob(id, { cancelServer: false, abort: false });
      return;
    }
    preloadAcMapRef.current.get(id)?.abort();
    preloadAcMapRef.current.delete(id);
    cancelServerPrefetch(cur.gallery);
    patchDockJob(id, (prev) => (prev.id === id ? { ...prev, error: "已取消" } : prev));
  }, [patchDockJob, removeDockJob]);

  /** Phase1 本机下载 → Phase2 上传站点 → 完成后 window.open 新标签；成功则移出列表，弹窗被拦截则留「完成」按钮。列表只叠加、不替换旧任务。 */
  const openReader = useCallback((g: EhGallery, opts?: { retryStrip?: boolean }) => {
    setHistory(pushHistory(g));
    ehOpenTapAt = performance.now();
    const id = galleryKey(g);
    // Already ready this session: open the existing strip URL, no re-download.
    if (!opts?.retryStrip) {
      const existing = dockJobsRef.current.find((x) => x.id === id);
      if (existing && isDockStripReady(existing)) {
        const href = absoluteStripUrl(existing.stripUrl || "");
        if (href && tryOpenStripViewerTab(href)) {
          setDockJobs((prev) => prev.filter((x) => x.id !== id));
          return;
        }
        setDockJobs((prev) => [
          { ...existing, gallery: g, readyAt: Date.now(), popupBlocked: true, needsLocalGesture: true },
          ...prev.filter((x) => x.id !== id),
        ]);
        return;
      }
      if (existing && !existing.error && existing.stage !== "ready") {
        // Already loading this gallery — keep it and every other row.
        return;
      }
    }
    stripPendingBlobRef.current = null;
    stripSaveHandleRef.current = null;
    const ac = startJobAc(id);
    upsertDockJob(emptyDockJob(g, "strip"));
    preloadPushedRef.current = false;

    const beginAfterGesture = async () => {
      if (ac.signal.aborted) return;
      void preloadGallery(
        g,
        ac.signal,
        (done, total, timings, stage, strip, stripMeta) => {
          if (ac.signal.aborted) return;
          patchDockJob(id, (prev) => {
            if (prev.gallery.gid !== g.gid) return prev;
            if (prev.error === "已取消") return prev;
            let nextStage = stage ?? prev.stage ?? "server";
            if (
              nextStage === "server" &&
              (prev.stage === "strip" || prev.stage === "ready" || prev.stripPhase === "uploading")
            ) {
              nextStage = prev.stage === "ready" ? "ready" : "strip";
            }
            const nextDlDone =
              typeof stripMeta?.downloadDone === "number"
                ? Math.max(prev.downloadDone ?? 0, stripMeta.downloadDone)
                : Math.max(prev.downloadDone ?? 0, done);
            const nextDlTotal =
              typeof stripMeta?.downloadTotal === "number" && stripMeta.downloadTotal > 0
                ? stripMeta.downloadTotal
                : total > 0
                  ? total
                  : prev.downloadTotal ?? prev.total;
            const nextUpDone =
              typeof stripMeta?.uploadDone === "number"
                ? Math.max(prev.uploadDone ?? 0, stripMeta.uploadDone)
                : prev.uploadDone ?? 0;
            const nextUpTotal =
              typeof stripMeta?.uploadTotal === "number" && stripMeta.uploadTotal > 0
                ? stripMeta.uploadTotal
                : prev.uploadTotal ?? 0;
            return {
              ...prev,
              done: nextDlDone,
              total: nextDlTotal,
              error: "",
              timings: timings ?? prev.timings ?? null,
              stage: nextStage,
              stripUrl: strip?.stripUrl ?? prev.stripUrl,
              viaTunnel: strip?.viaTunnel ?? prev.viaTunnel,
              stripBytes: strip?.stripBytes ?? prev.stripBytes,
              stripAttempt: stripMeta?.stripAttempt ?? prev.stripAttempt ?? 0,
              stripAttemptTotal: stripMeta?.stripAttemptTotal ?? prev.stripAttemptTotal ?? 0,
              stripPhase: stripMeta?.stripPhase ?? prev.stripPhase,
              stripSkipped: stripMeta?.stripSkipped ?? prev.stripSkipped ?? 0,
              stripCached: stripMeta?.stripCached ?? strip?.stripCached ?? prev.stripCached,
              stripExt: strip?.stripExt ?? prev.stripExt,
              stripFormat: strip?.stripFormat ?? prev.stripFormat,
              stripFilename:
                strip?.stripExt
                  ? `${g.gid}-${g.token}.${strip.stripExt}`
                  : prev.stripFilename,
              downloadDone: nextDlDone,
              downloadTotal: nextDlTotal,
              uploadDone: nextUpDone,
              uploadTotal: nextUpTotal,
            };
          });
        },
        { retryStrip: Boolean(opts?.retryStrip) },
      )
        .then(async ({ meta, strip }) => {
          if (ac.signal.aborted) return;
          if (!meta.pages.length) {
            patchDockJob(id, (prev) =>
              prev.gallery.gid === g.gid ? { ...prev, done: 0, total: 0, error: "未获取到页面列表" } : prev,
            );
            return;
          }
          if (!strip?.stripUrl) {
            patchDockJob(id, (prev) =>
              prev.gallery.gid === g.gid ? { ...prev, error: "上传完成但未拿到直链" } : prev,
            );
            return;
          }
          const abs = absoluteStripUrl(strip.stripUrl);
          if (!abs) {
            patchDockJob(id, (prev) =>
              prev.gallery.gid === g.gid ? { ...prev, error: "上传完成但未拿到直链" } : prev,
            );
            return;
          }
          stripAutoDlKeysRef.current.add(`${g.gid}/${g.token}:${strip.stripUrl}:${strip.stripPartCount || 1}`);
          preloadAcMapRef.current.delete(id);
          const opened = tryOpenStripViewerTab(abs);
          if (opened) {
            setDockJobs((prev) => prev.filter((j) => j.id !== id));
            return;
          }
          setDockJobs((prev) =>
            capReadyDockJobs(
              prev.map((j) =>
                j.id === id
                  ? {
                      ...j,
                      stage: "ready" as const,
                      stripUrl: abs,
                      stripBytes: strip.stripBytes,
                      stripCached: Boolean(strip.stripCached),
                      readyAt: Date.now(),
                      error: "",
                      popupBlocked: true,
                      needsLocalGesture: true,
                    }
                  : j,
              ),
            ),
          );
        })
        .catch((err) => {
          if (ac.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
          patchDockJob(id, (prev) =>
            prev.gallery.gid === g.gid
              ? {
                  ...prev,
                  error: localizeClientStripError(
                    err instanceof Error ? err.message : "下载失败",
                  ),
                }
              : prev,
          );
        });
    };
    void beginAfterGesture();
  }, [patchDockJob, startJobAc, upsertDockJob]);

  const openZipDownload = useCallback((g: EhGallery, opts?: { retryZip?: boolean }) => {
    setHistory(pushHistory(g));
    ehOpenTapAt = performance.now();
    const id = galleryKey(g);
    if (!opts?.retryZip) {
      const existing = dockJobsRef.current.find((x) => x.id === id);
      if (existing && existing.variant === "zip" && !existing.error && existing.stage !== "ready") {
        return;
      }
    }
    const ac = startJobAc(id);
    upsertDockJob(emptyDockJob(g, "zip"));
    preloadPushedRef.current = false;

    void preloadGalleryZip(
      g,
      ac.signal,
      (done, total, timings, stage, zip, meta) => {
        if (ac.signal.aborted) return;
        patchDockJob(id, (prev) => {
          if (prev.gallery.gid !== g.gid) return prev;
          if (prev.error === "已取消") return prev;
          const nextDlDone =
            typeof meta?.downloadDone === "number"
              ? Math.max(prev.downloadDone ?? 0, meta.downloadDone)
              : Math.max(prev.downloadDone ?? 0, done);
          const nextDlTotal =
            typeof meta?.downloadTotal === "number" && meta.downloadTotal > 0
              ? meta.downloadTotal
              : total > 0
                ? total
                : prev.downloadTotal ?? prev.total;
          const nextUpDone =
            typeof meta?.uploadDone === "number"
              ? Math.max(prev.uploadDone ?? 0, meta.uploadDone)
              : prev.uploadDone ?? 0;
          const nextUpTotal =
            typeof meta?.uploadTotal === "number" && meta.uploadTotal > 0
              ? meta.uploadTotal
              : prev.uploadTotal ?? 0;
          return {
            ...prev,
            variant: "zip",
            done: nextDlDone,
            total: nextDlTotal,
            error: "",
            timings: timings ?? prev.timings ?? null,
            stage: stage ?? prev.stage ?? "server",
            stripUrl: zip?.zipUrl ?? prev.stripUrl,
            viaTunnel: true,
            stripBytes: zip?.zipBytes ?? prev.stripBytes,
            stripPhase: meta?.zipPhase ?? prev.stripPhase,
            stripSkipped: typeof zip?.zipSkipped === "number" ? zip.zipSkipped : prev.stripSkipped ?? 0,
            stripCached: meta?.zipCached ?? zip?.zipCached ?? prev.stripCached,
            stripExt: "zip",
            stripFilename: zip?.zipName ?? prev.stripFilename,
            downloadDone: nextDlDone,
            downloadTotal: nextDlTotal,
            uploadDone: nextUpDone,
            uploadTotal: nextUpTotal,
          };
        });
      },
      { retryZip: Boolean(opts?.retryZip) },
    )
      .then(({ zip }) => {
        if (ac.signal.aborted) return;
        if (!zip?.zipUrl) {
          patchDockJob(id, (prev) =>
            prev.gallery.gid === g.gid ? { ...prev, error: "ZIP 已就绪但未拿到下载地址" } : prev,
          );
          return;
        }
        const fname = zip.zipName || `${g.gid}-${g.token}.zip`;
        const saved = triggerStripAutoDownload(zip.zipUrl, fname);
        patchDockJob(id, (prev) =>
          prev.gallery.gid === g.gid
            ? {
                ...prev,
                variant: "zip",
                stage: "ready",
                stripUrl: zip.zipUrl,
                stripBytes: zip.zipBytes,
                stripFilename: fname,
                stripExt: "zip",
                stripSaved: saved,
                needsLocalGesture: !saved,
                alreadyDelivered: false,
              }
            : prev,
        );
      })
      .catch((err) => {
        if (ac.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        patchDockJob(id, (prev) =>
          prev.gallery.gid === g.gid
            ? { ...prev, variant: "zip", error: err instanceof Error ? err.message : "ZIP 下载失败" }
            : prev,
        );
      });
  }, [patchDockJob, startJobAc, upsertDockJob]);

  const openGallery = useCallback(
    (g: EhGallery, opts?: { retryStrip?: boolean; retryZip?: boolean; forceMode?: EhOpenMode; earlySkipCache?: boolean }) => {
      const mode = opts?.forceMode || openModeRef.current;
      if (mode === "direct" && !opts?.retryStrip && !opts?.retryZip) {
        openDirectReader(g, { earlySkipCache: opts?.earlySkipCache });
        return;
      }
      if (mode === "zip") {
        openZipDownload(g, { retryZip: Boolean(opts?.retryZip || opts?.retryStrip) });
        return;
      }
      openReader(g, { retryStrip: opts?.retryStrip });
    },
    [openDirectReader, openReader, openZipDownload],
  );

  const closeReader = useCallback(() => {
    setReader(null);
    if (!readerPushedRef.current) return;
    readerPushedRef.current = false;
    window.history.back();
  }, []);

  /** Open the favorites or history page (pushes a history entry; Back returns to the previous list/page). */
  const openSavedPage = useCallback((target: "favorites" | "history") => {
    if (viewRef.current === target) return;
    if (viewRef.current === "list") listScrollRef.current = shellRef.current?.scrollTop ?? 0;
    if (target === "favorites") setFavorites(readFavorites());
    else setHistory(readHistory());
    setView(target);
    try {
      const base = window.history.state;
      const prev = base && typeof base === "object" ? (base as Record<string, unknown>) : {};
      window.history.pushState(
        { ...prev, ehView: target },
        "",
        `${window.location.pathname}${window.location.search}#ehm-${target}`,
      );
    } catch {
      /* ignore */
    }
  }, []);
  const openFavoritesPage = useCallback(() => openSavedPage("favorites"), [openSavedPage]);
  const openHistoryPage = useCallback(() => openSavedPage("history"), [openSavedPage]);

  /** Leave the favorites page without a history.back (首页 / author search). */
  const leaveFavoritesPage = useCallback(() => {
    if (viewRef.current === "list") return;
    if (readerOpenRef.current && readerPushedRef.current) {
      leaveFavoritesOnPopRef.current = true;
      return;
    }
    try {
      const base = window.history.state;
      const st = base && typeof base === "object" ? { ...(base as Record<string, unknown>) } : {};
      delete st.ehView;
      window.history.replaceState(st, "", `${window.location.pathname}${window.location.search}`);
    } catch {
      /* ignore */
    }
    setView("list");
  }, []);

  // Restore the list scroll position when coming back from favorites.
  useEffect(() => {
    if (view !== "list") return;
    const el = shellRef.current;
    if (el) el.scrollTop = listScrollRef.current;
  }, [view]);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      readerPushedRef.current = false;
      if (readerOpenRef.current) setReader(null);
      // Dock jobs are not history-bound; Back must not abort or drop stacked rows.
      if (preloadPushedRef.current) preloadPushedRef.current = false;
      const st = e.state && typeof e.state === "object" ? (e.state as Record<string, unknown>) : {};
      if (leaveFavoritesOnPopRef.current) {
        leaveFavoritesOnPopRef.current = false;
        if (st.ehView === "favorites" || st.ehView === "history") {
          const { ehView: _drop, ...rest } = st;
          void _drop;
          window.history.replaceState(rest, "", `${window.location.pathname}${window.location.search}`);
        }
        setView("list");
        return;
      }
      setView(st.ehView === "favorites" || st.ehView === "history" ? st.ehView : "list");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openSaved = useCallback(
    (item: EhSavedItem) => {
      openGallery(savedToGallery(item));
    },
    [openGallery],
  );

  const handleToggleFavorite = useCallback((g: SavableGallery) => {
    setFavorites(toggleFavorite(g));
  }, []);

  /** Clear an author/keyword search and return to a fresh random home (always reshuffle). */
  const clearSearchToRandom = useCallback(() => {
    leaveFavoritesPage();
    const wasRandom = randomModeRef.current;
    setSearch("");
    setSearchDraft("");
    sequentialPageRef.current = 0;
    setError("");
    setBlocked(false);
    lockRef.current = false;
    setHasMore(true);
    setGalleries([]);
    // Always bump session so 首页 does not keep the previous first page.
    if (wasRandom) setRandomSession((n) => n + 1);
    else setRandomMode(true);
  }, [leaveFavoritesPage]);

  /** Close the reader (history.back if it owns an entry) and list this author/group tag. */
  const searchByAuthor = useCallback((query: string) => {
    const q = query.trim();
    if (!q) return;
    setRandomMode(false);
    setSearchDraft(q);
    setSearch(q);
    sequentialPageRef.current = 0;
    lockRef.current = false;
    setHasMore(true);
    setError("");
    setBlocked(false);
    setGalleries([]);
    leaveFavoritesPage();
    if (readerOpenRef.current) closeReader();
  }, [closeReader, leaveFavoritesPage]);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);
  const hasMoreRef = useRef(true);
  const lockRef = useRef(false);
  const reqIdRef = useRef(0);
  const randomGenRef = useRef(0);
  const sequentialPageRef = useRef(0);
  /** In-flight guard: only one infinite-scroll append request at a time. */
  const appendInflightRef = useRef(false);
  const [appendFailed, setAppendFailed] = useState(false);
  const usedPagesRef = useRef<Set<number>>(new Set());
  const galleriesRef = useRef<EhGallery[]>([]);
  const filtersRef = useRef({ minRating, search, contentFilters });
  const randomModeRef = useRef(randomMode);
  const catalogLastPageRef = useRef<number | null>(null);

  loadingRef.current = loading;
  hasMoreRef.current = hasMore;
  galleriesRef.current = galleries;
  filtersRef.current = { minRating, search, contentFilters };
  randomModeRef.current = randomMode;

  // Leaving the list pauses random/sequential fetches; bump gens so late responses cannot setGalleries.
  // Do not clear galleries or bump randomSession — returning to list resumes without a fresh shuffle.
  useEffect(() => {
    if (view === "list") return;
    randomGenRef.current += 1;
    reqIdRef.current += 1;
    appendInflightRef.current = false;
    lockRef.current = false;
    setLoading(false);
  }, [view]);

  const resetPaging = useCallback(() => {
    lockRef.current = false;
    reqIdRef.current += 1;
    setHasMore(true);
    setError("");
    setGalleries([]);
    sequentialPageRef.current = 0;
    if (randomMode) setRandomSession((s) => s + 1);
  }, [randomMode]);

  const loadSequential = useCallback(async (append: boolean) => {
    if (viewRef.current !== "list") return;
    if (append && appendInflightRef.current) return;
    if (append) appendInflightRef.current = true;
    const pageNum = sequentialPageRef.current;
    const id = ++reqIdRef.current;
    setLoading(true);
    setAppendFailed(false);
    if (!append) {
      setError("");
      setBlocked(false);
      setGalleries([]);
      galleriesRef.current = [];
    }
    const { minRating: mr, search: q, contentFilters: cf } = filtersRef.current;
    const url = buildGalleryUrl(pageNum, mr, q, cf);
    try {
      const { status, ok, data } = await fetchEhJson<ListResponse>(url.toString());
      if (id !== reqIdRef.current || randomModeRef.current || viewRef.current !== "list") return;
      if (!ok || !data.ok) {
        if (append && !data.blocked) {
          setAppendFailed(true);
          return;
        }
        if (!append) setGalleries([]);
        setBlocked(Boolean(data.blocked));
        setError(data.error || `加载失败 HTTP ${status}`);
        setUpstream(data.upstream || "");
        setHasMore(false);
        return;
      }
      const filtered = (data.galleries || []).filter((g) => galleryPassesContentFilter(g, cf));
      const seen = new Set((append ? galleriesRef.current : []).map(galleryKey));
      const fresh = filtered.filter((g) => !seen.has(galleryKey(g)));
      const combined = append ? [...galleriesRef.current, ...fresh] : fresh;
      galleriesRef.current = combined;
      setUpstream(data.upstream || "");
      setGalleries(combined);
      sequentialPageRef.current = pageNum + 1;
      const lastPage = catalogLastFrom(data);
      setHasMore(lastPage == null ? filtered.length > 0 : pageNum < lastPage);
      if (!combined.length) setError(contentFilterEmptyHint(cf, CONTENT_FILTER_KIND));
      else setError("");
    } catch (err) {
      if (id !== reqIdRef.current || randomModeRef.current || viewRef.current !== "list") return;
      if (append) {
        // Keep loaded cards; show the small retry line instead of a raw error.
        setAppendFailed(true);
        return;
      }
      setGalleries([]);
      setError(err instanceof EhApiError ? "加载失败，请点刷新重试" : err instanceof Error ? err.message : String(err));
      setHasMore(false);
    } finally {
      if (append) {
        appendInflightRef.current = false;
        lockRef.current = false;
      }
      if (id === reqIdRef.current && !randomModeRef.current) {
        lockRef.current = false;
        setLoading(false);
      }
    }
  }, []);

  const refreshSequential = useCallback(() => {
    if (loadingRef.current) return;
    reqIdRef.current += 1;
    sequentialPageRef.current = 0;
    galleriesRef.current = [];
    lockRef.current = false;
    setGalleries([]);
    setHasMore(true);
    setError("");
    setBlocked(false);
    void loadSequential(false);
  }, [loadSequential]);

  /** Leave random and show the time-ordered list (page 0, 1, 2… via infinite scroll). */
  const enterTimeOrder = useCallback(() => {
    setGalleries([]);
    setError("");
    setBlocked(false);
    lockRef.current = false;
    setHasMore(true);
    const wasRandom = randomModeRef.current;
    sequentialPageRef.current = 0;
    if (wasRandom) {
      setRandomMode(false);
      return;
    }
    void loadSequential(false);
  }, [loadSequential]);

  useEffect(() => {
    if (randomMode) return;
    if (viewRef.current !== "list") return;
    void loadSequential(false);
  }, [loadSequential, randomMode, minRating, search, contentFilters]);

  const loadRandom = useCallback(async (append: boolean, gen: number) => {
    if (viewRef.current !== "list") {
      lockRef.current = false;
      return;
    }
    if (gen !== randomGenRef.current) {
      lockRef.current = false;
      return;
    }
    if (append && appendInflightRef.current) return;
    if (append) appendInflightRef.current = true;
    setLoading(true);
    setAppendFailed(false);
    if (!append) {
      setError("");
      setBlocked(false);
      setGalleries([]);
    }

    const { minRating: mr, search: q, contentFilters: cf } = filtersRef.current;
    let accumulated = append ? galleriesRef.current.slice() : [];
    let addedAny = false;
    let upstreamUrl = "";
    /** Page reserved for the in-flight attempt; released on gen/view abort or transport fail. */
    let attemptPage: number | null = null;
    const releaseAttemptPage = () => {
      if (attemptPage == null) return;
      usedPagesRef.current.delete(attemptPage);
      setUsedPageCount(usedPagesRef.current.size);
      attemptPage = null;
    };
    const isAborted = () => gen !== randomGenRef.current || viewRef.current !== "list";

    try {
      // Warm real lastPage before the first random draw. Sampling 0..FALLBACK_MAX
      // while unknown makes the proxy clamp over-range requests onto one fixed page
      // (usually the oldest / "first screen" always looks the same on cold start).
      if (catalogLastPageRef.current == null) {
        const warmUrl = buildGalleryUrl(0, mr, q, cf);
        try {
          const warmResp = await fetchEhJson<ListResponse>(warmUrl.toString());
          if (isAborted()) return;
          const learnedWarm = catalogLastFrom(warmResp.data);
          if (learnedWarm != null) {
            catalogLastPageRef.current = learnedWarm;
            setCatalogLastPage(learnedWarm);
          }
          if (warmResp.data?.upstream) upstreamUrl = warmResp.data.upstream;
        } catch {
          if (isAborted()) return;
          // Fall through with FALLBACK_MAX if warm fails.
        }
      }

      for (let attempt = 0; attempt < RANDOM_EMPTY_RETRIES; attempt++) {
        if (isAborted()) {
          releaseAttemptPage();
          return;
        }
        const lastKnown = catalogLastPageRef.current ?? RANDOM_PAGE_FALLBACK_MAX;
        const pageNum = pickUnusedPage(usedPagesRef.current, lastKnown);
        if (pageNum == null) {
          setHasMore(false);
          break;
        }
        usedPagesRef.current.add(pageNum);
        attemptPage = pageNum;
        setUsedPageCount(usedPagesRef.current.size);

        const url = buildGalleryUrl(pageNum, mr, q, cf);
        let resp: { status: number; ok: boolean; data: ListResponse };
        try {
          resp = await fetchEhJson<ListResponse>(url.toString());
        } catch (err) {
          // Transport failure: this page was never seen, allow it to be drawn again.
          releaseAttemptPage();
          throw err;
        }
        const { status, ok, data } = resp;
        if (isAborted()) {
          releaseAttemptPage();
          return;
        }

        const learned = catalogLastFrom(data);
        if (learned != null) {
          catalogLastPageRef.current = learned;
          setCatalogLastPage(learned);
        }
        upstreamUrl = data.upstream || upstreamUrl;
        if (!ok || !data.ok) {
          setUpstream(upstreamUrl);
          if (append && !data.blocked) {
            releaseAttemptPage();
            setAppendFailed(true);
            return;
          }
          // Hard failure: keep page marked used (upstream answered).
          attemptPage = null;
          setBlocked(Boolean(data.blocked));
          setError(data.error || `加载失败 HTTP ${status}`);
          if (!append && !addedAny) setGalleries([]);
          setHasMore(false);
          return;
        }

        // Successful JSON: keep page in usedPages even if empty / all-dupe (seen).
        attemptPage = null;

        // Shuffle this page only so we don't present it grouped by rating.
        // Already-shown cards stay put; new pages are appended, not re-sorted.
        const list = fisherYates((data.galleries || []).filter((g) => galleryPassesContentFilter(g, cf)));
        if (!list.length) continue;

        const seen = new Set(accumulated.map(galleryKey));
        const fresh = list.filter((g) => !seen.has(galleryKey(g)));
        if (!fresh.length) continue;

        accumulated = [...accumulated, ...fresh];
        setGalleries(accumulated);
        setLastDrawnPage(pageNum);
        setError("");
        addedAny = true;
        const poolLast = catalogLastPageRef.current ?? RANDOM_PAGE_FALLBACK_MAX;
        setHasMore(usedPagesRef.current.size < poolLast + 1);
        break;
      }

      if (isAborted()) {
        releaseAttemptPage();
        return;
      }
      setUpstream(upstreamUrl);
      if (!addedAny) {
        setHasMore(false);
        if (!append) {
          setGalleries([]);
          setError((prev) => prev || contentFilterEmptyHint(cf, CONTENT_FILTER_KIND));
        }
      }
    } catch (err) {
      if (isAborted()) {
        releaseAttemptPage();
        return;
      }
      if (append) {
        setAppendFailed(true);
        return;
      }
      setGalleries([]);
      setError(err instanceof EhApiError ? "加载失败，请点刷新重试" : err instanceof Error ? err.message : String(err));
      setHasMore(false);
    } finally {
      if (isAborted()) releaseAttemptPage();
      if (append) {
        appendInflightRef.current = false;
        lockRef.current = false;
      }
      if (gen === randomGenRef.current) {
        lockRef.current = false;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!randomMode) return;
    // Favorites/history: pause random; do not put `view` in deps (would restart a fresh session on return).
    if (viewRef.current !== "list") return;
    const gen = ++randomGenRef.current;
    reqIdRef.current += 1;
    usedPagesRef.current = new Set();
    catalogLastPageRef.current = null;
    setCatalogLastPage(null);
    setUsedPageCount(0);
    setLastDrawnPage(null);
    setHasMore(true);
    setError("");
    setBlocked(false);
    lockRef.current = false;
    void loadRandom(false, gen);
    return () => {
      randomGenRef.current += 1;
    };
  }, [randomMode, minRating, search, contentFilters, randomSession, loadRandom]);

  // Return to list after favorites/history aborted a random fetch: if nothing loaded, reset used pages and reload.
  // Do not reshuffle when galleries already has items.
  const prevListViewRef = useRef(view);
  useEffect(() => {
    const prev = prevListViewRef.current;
    prevListViewRef.current = view;
    if (view !== "list" || prev === "list") return;
    if (!randomModeRef.current || galleriesRef.current.length > 0) return;
    const gen = ++randomGenRef.current;
    reqIdRef.current += 1;
    usedPagesRef.current = new Set();
    catalogLastPageRef.current = null;
    setCatalogLastPage(null);
    setUsedPageCount(0);
    setLastDrawnPage(null);
    setHasMore(true);
    setError("");
    setBlocked(false);
    lockRef.current = false;
    void loadRandom(false, gen);
  }, [view, loadRandom]);

  useEffect(() => {
    if (!hasMore || galleries.length === 0 || reader || appendFailed || view !== "list") return;
    const node = sentinelRef.current;
    if (!node) return;
    const shell = node.closest(".eh-shell");
    // Use the shell only if it is the real scroller; otherwise (e.g. Safari page scroll) use the viewport.
    const root = shell instanceof HTMLElement && shell.scrollHeight > shell.clientHeight + 1 ? shell : null;
    const tryLoad = () => {
      if (viewRef.current !== "list") return;
      if (loadingRef.current || appendInflightRef.current || !hasMoreRef.current || lockRef.current) return;
      lockRef.current = true;
      if (randomModeRef.current) void loadRandom(true, randomGenRef.current);
      else void loadSequential(true);
    };
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) tryLoad();
      },
      { root, rootMargin: "480px 0px" },
    );
    obs.observe(node);
    // Explicit re-check after every load settles: if the sentinel is still near the
    // visible area (short page, or user parked at the bottom), load again.
    const recheck = window.setTimeout(() => {
      const r = node.getBoundingClientRect();
      const bottom = root ? root.getBoundingClientRect().bottom : window.innerHeight;
      if (r.top <= bottom + 480) tryLoad();
    }, 120);
    return () => {
      window.clearTimeout(recheck);
      obs.disconnect();
    };
  }, [randomMode, hasMore, galleries.length, loading, loadRandom, loadSequential, reader, appendFailed, view]);

  const retryAppend = useCallback(() => {
    if (viewRef.current !== "list") return;
    if (appendInflightRef.current || loadingRef.current) return;
    setAppendFailed(false);
    lockRef.current = true;
    if (randomModeRef.current) void loadRandom(true, randomGenRef.current);
    else void loadSequential(true);
  }, [loadRandom, loadSequential]);

  // After a failed append: auto re-arm a few times with backoff, and also on any
  // scroll / wheel / touch gesture. wheel/touch matter because at the very bottom
  // of the page further swipes produce no "scroll" event.
  const appendFailStreakRef = useRef(0);
  useEffect(() => {
    if (!appendFailed) {
      return;
    }
    appendFailStreakRef.current += 1;
    const el = shellRef.current;
    let armed = false;
    const armT = window.setTimeout(() => {
      armed = true;
    }, 600);
    const streak = appendFailStreakRef.current;
    const autoT =
      streak <= 3 ? window.setTimeout(() => setAppendFailed(false), Math.min(3000, 1000 * streak)) : null;
    const onGesture = () => {
      if (armed) setAppendFailed(false);
    };
    const targets: (HTMLElement | Window)[] = el ? [el, window] : [window];
    for (const t of targets) {
      t.addEventListener("scroll", onGesture, { passive: true });
      t.addEventListener("wheel", onGesture, { passive: true });
      t.addEventListener("touchmove", onGesture, { passive: true });
    }
    return () => {
      window.clearTimeout(armT);
      if (autoT != null) window.clearTimeout(autoT);
      for (const t of targets) {
        t.removeEventListener("scroll", onGesture);
        t.removeEventListener("wheel", onGesture);
        t.removeEventListener("touchmove", onGesture);
      }
    };
  }, [appendFailed]);
  // A successful append resets the auto-retry streak.
  useEffect(() => {
    appendFailStreakRef.current = 0;
  }, [galleries.length]);

  const blockUi = loading && (!randomMode || galleries.length === 0);
  const poolLast = catalogLastPage ?? RANDOM_PAGE_FALLBACK_MAX;
  const poolSize = poolLast + 1;
  const randomPoolDone = !hasMore && catalogLastPage != null && usedPageCount >= poolSize;
  const catalogPagesLabel = catalogLastPage == null ? "页数读取中" : `全库 ${catalogLastPage + 1} 页`;

  return (
    <div className="eh-shell" ref={shellRef}>
      <header className="eh-toolbar">
        <div className="eh-toolbar-row">
          <h2 className="eh-title">E-Hentai · 中文漫画</h2>
          <span className="eh-muted">{contentFilterSummary(contentFilters, CONTENT_FILTER_KIND)}</span>
        </div>
        <div className="eh-toolbar-row eh-open-mode" role="group" aria-label="打开方式">
          <button
            type="button"
            className={openMode === "direct" ? "is-active" : ""}
            title="组网/代理逐页阅读，不拼长图"
            onClick={() => chooseOpenMode("direct")}
          >
            在线阅读
          </button>
          <button
            type="button"
            className={openMode === "strip" ? "is-active" : ""}
            title="本机拼成长图并静默下载"
            onClick={() => chooseOpenMode("strip")}
          >
            下载长图
          </button>
          <button
            type="button"
            className={openMode === "zip" ? "is-active" : ""}
            title="下载 ZIP，图片按页数顺序命名"
            onClick={() => chooseOpenMode("zip")}
          >
            下载 ZIP
          </button>
          <span className="eh-muted">
            {openMode === "direct"
              ? isTailscaleAccess()
                ? "组网直连 · 点封面直接看，不自动合并"
                : "点封面逐页阅读，不自动合并"
              : openMode === "zip"
                ? "点封面下载 ZIP（图片按页数命名，如 01.jpg）"
                : "点封面拼长图并下载（可随时改回在线阅读）"}
          </span>
        </div>
        <form
          className="eh-toolbar-row eh-search"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(searchDraft.trim());
            resetPaging();
          }}
        >
          <input
            type="search"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="搜索关键词（可选）"
            aria-label="搜索"
          />
          <button type="submit" disabled={blockUi}>
            搜索
          </button>
          <button
            type="button"
            disabled={blockUi}
            title="回到默认随机列表"
            onClick={clearSearchToRandom}
          >
            首页
          </button>
          <button
            type="button"
            className={randomMode ? "is-active" : ""}
            aria-pressed={randomMode}
            title="回到随机无限滚动"
            onClick={() => {
              setGalleries([]);
              setError("");
              lockRef.current = false;
              setHasMore(true);
              if (randomMode) {
                setRandomSession((n) => n + 1);
                return;
              }
              setRandomMode(true);
            }}
          >
            随机显示
          </button>
          <button
            type="button"
            className={!randomMode ? "is-active" : ""}
            aria-pressed={!randomMode}
            title="退出随机，按时间顺序无限滚动"
            onClick={enterTimeOrder}
          >
            按时间
          </button>
          <button
            type="button"
            disabled={loading && !randomMode}
            onClick={() => {
              if (randomMode) {
                setGalleries([]);
                setRandomSession((s) => s + 1);
                return;
              }
              refreshSequential();
            }}
          >
            {loading ? "加载中…" : "刷新"}
          </button>
          <button
            type="button"
            className={view === "history" ? "is-active" : ""}
            aria-pressed={view === "history"}
            onClick={openHistoryPage}
          >
            历史{history.length ? ` (${history.length})` : ""}
          </button>
          <button
            type="button"
            className={view === "favorites" ? "is-active" : ""}
            aria-pressed={view === "favorites"}
            onClick={openFavoritesPage}
          >
            收藏{favorites.length ? ` (${favorites.length})` : ""}
          </button>
        </form>
        <div className="eh-toolbar-row eh-stars" role="group" aria-label="星级筛选">
          <span className="eh-label">星级筛选</span>
          {STAR_OPTIONS.map((opt) => (
            <button
              key={String(opt.value)}
              type="button"
              className={minRating === opt.value ? "is-active" : ""}
              disabled={blockUi}
              onClick={() => {
                setMinRating(opt.value);
                resetPaging();
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="eh-toolbar-row eh-pager">
          <span className="eh-muted">
            {randomMode
              ? `随机显示 · ${catalogPagesLabel} · 最近第 ${lastDrawnPage == null ? "—" : lastDrawnPage + 1} 页 · 已抽 ${usedPageCount} 个不同页 · 已加载 ${galleries.length} 条${
                  hasMore ? "" : randomPoolDone ? " · 页已抽完" : " · 暂无更多，可刷新再抽"
                }`
              : `按时间 · 已加载 ${galleries.length} 条${search.trim() ? ` · 搜索「${search.trim()}」` : ""}`}
          </span>
          {upstream ? (
            <a className="eh-muted eh-upstream" href={galleryHref("/")} target="_blank" rel="noreferrer">
              打开代理站点
            </a>
          ) : null}
        </div>
        {error ? (
          <p className={`eh-error${blocked ? " is-blocked" : ""}`}>
            {blocked ? "⚠ 上游可能拦截机房 IP：" : ""}
            {error}
          </p>
        ) : null}
      </header>

      {view === "favorites" ? (
        <EhFavoritesPage
          key="favorites"
          mode="favorites"
          items={favorites}
          favorites={favorites}
          onOpen={openSaved}
          onToggleFavorite={handleToggleFavorite}
          onSearchAuthor={searchByAuthor}
          onItemsChange={setFavorites}
        />
      ) : null}
      {view === "history" ? (
        <EhFavoritesPage
          key="history"
          mode="history"
          items={history}
          favorites={favorites}
          onOpen={openSaved}
          onToggleFavorite={handleToggleFavorite}
          onSearchAuthor={searchByAuthor}
          onItemsChange={setHistory}
        />
      ) : null}
      <div className="eh-list-view" hidden={view !== "list"}>
      <div className="eh-grid" aria-busy={loading}>
        {galleries.map((g) => {
          const fav = isFavorite(favorites, g);
          return (
            <div key={galleryKey(g)} className="eh-card-wrap">
              <button
                type="button"
                className="eh-card"
                onClick={() => openGallery(g)}
              >
                <div className="eh-thumb-wrap">
                  {g.thumb ? (
                    <RetryImg className="eh-thumb" src={thumbSrc(g.thumb)} lazy />
                  ) : (
                    <div className="eh-thumb eh-thumb--empty">无预览</div>
                  )}
                </div>
              </button>
              <div className="eh-card-actions">
                <button
                  type="button"
                  className={`eh-fav-btn eh-fav-btn--card${fav ? " is-active" : ""}`}
                  aria-pressed={fav}
                  title={fav ? "取消收藏" : "加入收藏"}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleFavorite(g);
                  }}
                >
                  {fav ? "★" : "☆"}
                </button>
                <AuthorTagButtons tags={g.tags} onSearch={searchByAuthor} />
              </div>
            </div>
          );
        })}
      </div>
      {galleries.length > 0 && hasMore ? (
        <div ref={sentinelRef} className="eh-sentinel" aria-hidden="true" />
      ) : null}
      {galleries.length > 0 ? (
        appendFailed && !loading ? (
          <button type="button" className="eh-more eh-more-retry" onClick={retryAppend}>
            {LOAD_FAIL_TEXT}
          </button>
        ) : (
          <p className="eh-more">{loading ? "加载更多…" : hasMore ? "" : randomMode && randomPoolDone ? "页已抽完" : "暂无更多"}</p>
        )
      ) : null}
      {!loading && !galleries.length && !error ? (
        <p className="eh-empty">暂无画廊</p>
      ) : null}
      </div>
      {dockJobs.length ? (
        <div className="eh-dl-dock" aria-label="下载与已加载">
          <div className="eh-dock-stack">
            {dockJobs.slice().reverse().map((job) => {
              if (isDockStripReady(job)) {
                const title = (job.gallery.title || "").trim() || job.id;
                const tip = job.stripCached
                  ? `缓存已完成 · ${title}`
                  : `已完成 · ${title}`;
                return (
                  <div key={job.id} className="eh-ready-item" aria-label="已加载完成">
                    <button
                      type="button"
                      className="eh-ready-open"
                      title={tip}
                      onClick={() => {
                        const href = absoluteStripUrl(job.stripUrl || "");
                        if (!href) return;
                        const opened = tryOpenStripViewerTab(href);
                        if (opened) {
                          setDockJobs((prev) => prev.filter((x) => x.id !== job.id));
                        }
                      }}
                    >
                      <span className="eh-ready-title">{title}</span>
                      <span className="eh-ready-done">
                        {job.stripCached ? "缓存完成" : "完成"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="eh-ready-x"
                      title="移除"
                      onClick={() => removeDockJob(job.id, { cancelServer: false, abort: false })}
                    >
                      ×
                    </button>
                  </div>
                );
              }
              return (
                <EhPreloadOverlay
                  key={job.id}
                  compact
                  gallery={job.gallery}
                  done={job.done}
                  total={job.total}
                  timings={job.timings}
                  stage={job.stage || "server"}
                  variant={job.variant || "strip"}
                  stripUrl={job.stripUrl}
                  viaTunnel={job.viaTunnel}
                  stripBytes={job.stripBytes}
                  stripAttempt={job.stripAttempt || 0}
                  stripAttemptTotal={job.stripAttemptTotal || 0}
                  stripPhase={job.stripPhase}
                  stripSkipped={job.stripSkipped || 0}
                  downloadDone={job.downloadDone}
                  downloadTotal={job.downloadTotal}
                  uploadDone={job.uploadDone}
                  uploadTotal={job.uploadTotal}
                  clientDone={job.clientDone}
                  clientTotal={job.clientTotal}
                  clientBps={job.clientBps || 0}
                  popupBlocked={Boolean(job.popupBlocked)}
                  stripCached={Boolean(job.stripCached)}
                  alreadyDelivered={Boolean(job.alreadyDelivered)}
                  stripParts={job.stripParts}
                  stripReadUrl={job.stripReadUrl}
                  stripSaved={Boolean(job.stripSaved)}
                  needsLocalGesture={Boolean(job.needsLocalGesture)}
                  stripExt={job.stripExt}
                  stripFilename={job.stripFilename}
                  error={job.error}
                  onCancel={() => cancelDockJob(job.id)}
                  onRetry={() =>
                    openGallery(job.gallery, {
                      retryStrip: job.variant === "strip",
                      retryZip: job.variant === "zip",
                      forceMode:
                        job.variant === "read"
                          ? "direct"
                          : job.variant === "zip"
                            ? "zip"
                            : "strip",
                    })
                  }
                  onSaveOpenLocal={
                    job.stage === "ready" && job.variant !== "zip"
                      ? () => {
                          const blob = stripPendingBlobRef.current;
                          const fname =
                            job.stripFilename ||
                            `${job.gallery.gid}-${job.gallery.token}.${job.stripExt || "jpg"}`;
                          const viewRel =
                            job.stripReadUrl ||
                            (job.stripUrl ? stripViewUrlFromDownload(job.stripUrl) : "");
                          let deliver: StripDeliverResult;
                          if (blob) {
                            deliver = reopenStripBlobInTab(blob, fname);
                          } else if (viewRel) {
                            const viewAbs = absoluteStripUrl(viewRel);
                            const opened = openHrefInNewTab(viewAbs);
                            deliver = {
                              opened,
                              saved: false,
                              objectUrl: viewAbs,
                              mode: "viewer",
                              needsLocalGesture: !opened,
                              filename: fname,
                            };
                          } else {
                            return;
                          }
                          if (deliver.blob) stripPendingBlobRef.current = deliver.blob;
                          patchDockJob(job.id, (prev) => ({
                            ...prev,
                            popupBlocked: !deliver.opened,
                            stripReadUrl: deliver.objectUrl || prev.stripReadUrl,
                            needsLocalGesture: Boolean(deliver.needsLocalGesture) && !deliver.opened,
                          }));
                        }
                      : undefined
                  }
                  onOpenFromDownloads={
                    job.stage === "ready"
                      ? () => {
                          const fname =
                            job.stripFilename ||
                            `${job.gallery.gid}-${job.gallery.token}.${job.stripExt || "jpg"}`;
                          if (job.stripUrl) {
                            const saved = triggerStripAutoDownload(job.stripUrl, fname);
                            patchDockJob(job.id, (prev) => ({
                              ...prev,
                              stripSaved: prev.stripSaved || saved,
                            }));
                            return;
                          }
                          const blob = stripPendingBlobRef.current;
                          if (!blob) return;
                          void downloadStripBlobOptional(blob, fname).then((deliver) => {
                            patchDockJob(job.id, (prev) => ({
                              ...prev,
                              stripSaved: prev.stripSaved || deliver.saved,
                            }));
                          });
                        }
                      : undefined
                  }
                  onPreview={() => {
                    const g = job.gallery;
                    if (job.variant === "read") {
                      openDirectReader(g, { earlySkipCache: true });
                      return;
                    }
                    if (job.stage === "ready" && isGalleryReadyToOpen(g.gid, g.token)) {
                      if (job.variant === "zip") {
                        /* keep zip row */
                      } else if (!isDockStripReady(job)) {
                        removeDockJob(job.id, { cancelServer: false, abort: false });
                      }
                      showReader(g);
                      return;
                    }
                    openDirectReader(g, { earlySkipCache: true });
                  }}
                />
              );
            })}
          </div>
        </div>
      ) : null}
      {reader ? (
        <EhReader
          key={galleryKey(reader)}
          gallery={reader}
          onClose={closeReader}
          onSearchAuthor={searchByAuthor}
          onDownloadStrip={() => {
            const g = reader;
            setReader(null);
            openGallery(g, { forceMode: "strip" });
          }}
          onDownloadZip={() => {
            const g = reader;
            setReader(null);
            openGallery(g, { forceMode: "zip" });
          }}
        />
      ) : null}
    </div>
  );
}
