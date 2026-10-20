import { useCallback, useEffect, useRef, useState } from "react";
import "./ehentai.css";

/** Same-origin vite/chat path → local eh-proxy (8801). */
const EH_PROXY_PREFIX = "/eh-proxy";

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

const EMPTY_HINT = "没有匹配的画廊（仅 Doujinshi，已排除 AI / Gay）";

/**
 * Used only when the proxy did not return lastPage/pageCount.
 * Much wider than the old 0–80 window; the parsed catalog size is preferred.
 */
const RANDOM_PAGE_FALLBACK_MAX = 20000;
/** Empty / fully-duplicate draws before this scroll (or first load) gives up. */
const RANDOM_EMPTY_RETRIES = 12;
const READER_CONCURRENCY = 3;

/** Client reinforce: keep Doujinshi only; drop Gay / AI / yaoi-ish. */
function galleryPassesContentFilter(g: EhGallery): boolean {
  const cat = (g.category || "").trim();
  if (!/doujinshi/i.test(cat)) return false;
  if (/^gay$/i.test(cat)) return false;

  const title = g.title || "";
  if (/ai[\s_-]*generated/i.test(title)) return false;

  const tags = (g.tags || []).map((t) => t.toLowerCase());
  for (const t of tags) {
    if (t === "other:ai generated" || t.includes("ai generated")) return false;
    if (t === "male:yaoi" || t === "male:bara") return false;
    if (t.startsWith("male:") && (t.includes("yaoi") || t.includes("bara"))) return false;
    if (/(^|:)gay$/.test(t) || t.includes(":gay") || /\bgay\b/.test(t)) return false;
  }
  return true;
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
  const free: number[] = [];
  const last = Math.max(0, lastPage);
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


const HISTORY_KEY = "ehentai.history.v1";
const FAVORITES_KEY = "ehentai.favorites.v1";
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
  return {
    gid: g.gid,
    token: g.token,
    title: g.title || "",
    thumb: g.thumb || "",
    rating: typeof g.rating === "number" ? g.rating : 0,
    path: g.path || `/g/${g.gid}/${g.token}/`,
  };
}

function savedToGallery(item: EhSavedItem): EhGallery {
  return {
    gid: item.gid,
    token: item.token,
    title: item.title,
    category: "Doujinshi",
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
const STORE_QUEUE_KEY = "ehentai.storeQueue.v1";
const STORE_MIGRATED_KEY = "ehentai.storeMigrated.v1";

type StoreOp =
  | { kind: "favorite"; item: EhSavedItem; on: boolean }
  | { kind: "history"; item: EhSavedItem }
  | { kind: "merge"; favorites: EhSavedItem[]; history: EhSavedItem[] };

type StoreSnapshot = EhApiBase & { favorites?: EhSavedItem[]; history?: EhSavedItem[]; updatedAt?: number };

let storeListener: ((s: { favorites: EhSavedItem[]; history: EhSavedItem[] }) => void) | null = null;
let storeFlushing = false;

function storeApiUrl(sub = ""): string {
  return new URL(`${EH_PROXY_PREFIX}/api/store${sub}`, window.location.origin).toString();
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

function buildGalleryUrl(pageNum: number, minRating: number | null, search: string): URL {
  const url = new URL(`${EH_PROXY_PREFIX}/api/galleries`, window.location.origin);
  url.searchParams.set("page", String(pageNum));
  if (minRating != null) url.searchParams.set("minRating", String(minRating));
  if (search.trim()) url.searchParams.set("search", search.trim());
  return url;
}



// ---------- reader cache (in-memory LRU + sessionStorage for metadata) ----------
const READER_CACHE_MAX_GALLERIES = 6;
const READER_CACHE_MAX_BYTES = 200 * 1024 * 1024;
const READER_META_SS_KEY = "ehentai.readerMeta.v1";
const PRELOAD_CONCURRENCY = 4;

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

/** Download one page into the reader cache (gallery-image → image blob), with a few retries. */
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
      const url = new URL(`${EH_PROXY_PREFIX}/api/gallery-image`, window.location.origin);
      url.searchParams.set("view", page.viewPath);
      const { status, ok, data } = await fetchEhJson<{ ok?: boolean; src?: string; error?: string }>(
        url.toString(),
        signal,
      );
      if (!ok || !data.ok || !data.src) throw new Error(data.error || `HTTP ${status}`);
      const blob = await fetchReaderImageBlob(thumbSrc(data.src), signal);
      putReaderImage(gid, token, page.index, blob);
      return;
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) throw err;
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Fetch gallery metadata, then download every missing page into the LRU cache.
 * Calls onProgress(done, total) after each page. Throws AbortError if cancelled.
 */
async function preloadGallery(
  gallery: EhGallery,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<ReaderGalleryMeta> {
  // Keep the modal at “正在读取页列表…” until /api/gallery returns (setState from openReader).
  onProgress(0, 0);
  const protectKey = readerCacheKey(gallery.gid, gallery.token);
  readerCacheProtectedKey = protectKey;
  try {
  let meta: ReaderGalleryMeta | undefined;
  const cachedMeta = getReaderCache(gallery.gid, gallery.token)?.meta;
  const url = new URL(`${EH_PROXY_PREFIX}/api/gallery`, window.location.origin);
  url.searchParams.set("gid", String(gallery.gid));
  url.searchParams.set("token", gallery.token);
  try {
    const { status, ok, data } = await fetchEhJson<{
      ok?: boolean;
      error?: string;
      title?: string;
      fileCount?: number;
      tags?: string[];
      pages?: GalleryPageInfo[];
    }>(url.toString(), signal);
    if (!ok || !data.ok) throw new Error(data.error || `HTTP ${status}`);
    meta = {
      title: data.title || gallery.title || "",
      tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : [],
      fileCount: typeof data.fileCount === "number" ? data.fileCount : null,
      pages: data.pages || [],
    };
  } catch (err) {
    // Fall back to cached / session metadata if the network fails mid-list.
    meta = cachedMeta?.pages.length
      ? cachedMeta
      : getReaderMetaFromSession(gallery.gid, gallery.token) || undefined;
    if (!meta?.pages.length) throw err;
  }
  putReaderMeta(gallery.gid, gallery.token, meta);

  const pages = meta.pages;
  const total = pages.length || meta.fileCount || 0;
  const entry = getReaderCache(gallery.gid, gallery.token);
  let done = entry ? pages.filter((pg) => entry.images.has(pg.index)).length : 0;
  onProgress(done, total || pages.length);
  if (pages.length > 0 && done >= pages.length) return meta;
  if (!pages.length) throw new Error("未获取到页面列表");

  const pageTotal = pages.length;
  const missing = pages.filter((pg) => !getReaderCache(gallery.gid, gallery.token)?.images.has(pg.index));
  onProgress(done, pageTotal);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(PRELOAD_CONCURRENCY, Math.max(1, missing.length)) }, async () => {
    while (cursor < missing.length) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const i = cursor++;
      const page = missing[i];
      await downloadPageToCache(gallery.gid, gallery.token, page, signal);
      done += 1;
      onProgress(done, pageTotal);
    }
  });
  await Promise.all(workers);
  const final = getReaderCache(gallery.gid, gallery.token);
  const have = final ? pages.filter((pg) => final.images.has(pg.index)).length : 0;
  if (have < pages.length) {
    throw new Error(`缓存未完成（${have}/${pages.length}），请重试`);
  }
  onProgress(pages.length, pages.length);
  return meta;
  } finally {
    if (readerCacheProtectedKey === protectKey) readerCacheProtectedKey = null;
  }
}

function EhPreloadOverlay({
  gallery,
  done,
  total,
  error,
  onCancel,
  onRetry,
}: {
  gallery: EhGallery;
  done: number;
  total: number;
  error: string;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const title = (gallery.title || "").trim() || `${gallery.gid}/${gallery.token}`;
  return (
    <div className="eh-preload" role="dialog" aria-modal="true" aria-label="下载进度">
      <div className="eh-preload-card">
        <p className="eh-preload-title" title={title}>
          {title}
        </p>
        <p className="eh-preload-status">
          {error
            ? error
            : total > 0
              ? `已下载 ${done} / ${total}`
              : "正在读取页列表…"}
        </p>
        <div className={`eh-preload-bar${total <= 0 && !error ? " is-indeterminate" : ""}`} aria-hidden="true">
          <div className="eh-preload-bar-fill" style={{ width: total > 0 ? `${pct}%` : "30%" }} />
        </div>
        <p className="eh-muted eh-preload-pct">
          {error ? "" : total > 0 ? `${pct}%` : "已下载 0 / ?"}
        </p>
        <div className="eh-preload-actions">
          {error ? (
            <button type="button" onClick={onRetry}>
              重试
            </button>
          ) : null}
          <button type="button" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

function EhReader({
  gallery,
  onClose,
  onSearchAuthor,
}: {
  gallery: EhGallery;
  onClose: () => void;
  onSearchAuthor: (query: string) => void;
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
      </header>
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
  const [preload, setPreload] = useState<null | {
    gallery: EhGallery;
    done: number;
    total: number;
    error: string;
  }>(null);
  const preloadAcRef = useRef<AbortController | null>(null);
  const preloadPushedRef = useRef(false);


  // Let the reader cover the app shell chrome while it is open.
  useEffect(() => {
    document.documentElement.classList.toggle("eh-reader-open", reader != null || preload != null);
    return () => document.documentElement.classList.remove("eh-reader-open");
  }, [reader, preload]);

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
    // Hard gate: never mount the reader until every page Blob is in the LRU.
    if (!isGalleryFullyCached(g.gid, g.token)) {
      console.warn("[eh] showReader blocked: gallery not fully cached", galleryKey(g));
      return;
    }
    setReader(g);
    try {
      const base = window.history.state;
      const prev = base && typeof base === "object" ? (base as Record<string, unknown>) : {};
      const nextUrl = `${window.location.pathname}${window.location.search}#eh-reader`;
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

  const cancelPreload = useCallback(() => {
    preloadAcRef.current?.abort();
    preloadAcRef.current = null;
    readerCacheProtectedKey = null;
    setPreload(null);
    if (!preloadPushedRef.current) return;
    preloadPushedRef.current = false;
    window.history.back();
  }, []);

  /** Download every page into the LRU cache, then open the reader. Cancel returns to the list. */
  const openReader = useCallback((g: EhGallery) => {
    setHistory(pushHistory(g));
    // Show the progress modal on the same tap, before any await.
    setPreload({ gallery: g, done: 0, total: 0, error: "" });
    if (isGalleryFullyCached(g.gid, g.token)) {
      const n = getReaderCache(g.gid, g.token)?.meta.pages.length || 1;
      setPreload({ gallery: g, done: n, total: n, error: "" });
      window.setTimeout(() => {
        setPreload(null);
        showReader(g);
      }, 180);
      return;
    }
    preloadAcRef.current?.abort();
    const ac = new AbortController();
    preloadAcRef.current = ac;
    try {
      const base = window.history.state;
      const prev = base && typeof base === "object" ? (base as Record<string, unknown>) : {};
      window.history.pushState(
        { ...prev, ehDownloading: galleryKey(g) },
        "",
        `${window.location.pathname}${window.location.search}#eh-download`,
      );
      preloadPushedRef.current = true;
    } catch {
      preloadPushedRef.current = false;
    }
    // Defer the network work one frame so React can paint the modal first.
    const start = () => {
      void preloadGallery(g, ac.signal, (done, total) => {
        setPreload((prev) =>
          prev && prev.gallery.gid === g.gid ? { ...prev, done, total, error: "" } : prev,
        );
      })
      .then((meta) => {
        if (ac.signal.aborted) return;
        if (!meta.pages.length) {
          setPreload((prev) =>
            prev && prev.gallery.gid === g.gid
              ? { ...prev, done: 0, total: 0, error: "未获取到页面列表" }
              : prev,
          );
          return;
        }
        if (!isGalleryFullyCached(g.gid, g.token)) {
          const e = getReaderCache(g.gid, g.token);
          const have = e?.images.size ?? 0;
          const need = e?.meta.pages.length ?? meta.pages.length;
          setPreload((prev) =>
            prev && prev.gallery.gid === g.gid
              ? { ...prev, done: have, total: need, error: `缓存未完成（${have}/${need}），请重试` }
              : prev,
          );
          return;
        }
        setPreload(null);
        showReader(g);
      })
      .catch((err) => {
        if (ac.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        setPreload((prev) =>
          prev && prev.gallery.gid === g.gid
            ? { ...prev, error: err instanceof Error ? err.message : "下载失败" }
            : prev,
        );
      });
    };
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => window.setTimeout(start, 0));
    } else {
      window.setTimeout(start, 0);
    }
  }, [showReader]);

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
        `${window.location.pathname}${window.location.search}#eh-${target}`,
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
      if (preloadPushedRef.current || preloadAcRef.current) {
        preloadPushedRef.current = false;
        preloadAcRef.current?.abort();
        preloadAcRef.current = null;
        setPreload(null);
      }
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
      openReader(savedToGallery(item));
    },
    [openReader],
  );

  const handleToggleFavorite = useCallback((g: SavableGallery) => {
    setFavorites(toggleFavorite(g));
  }, []);

  /** Clear an author/keyword search and return to the default random list. */
  const clearSearchToRandom = useCallback(() => {
    leaveFavoritesPage();
    const applied = filtersRef.current.search.trim();
    const wasRandom = randomModeRef.current;
    setSearch("");
    setSearchDraft("");
    sequentialPageRef.current = 0;
    setError("");
    setBlocked(false);
    lockRef.current = false;
    setHasMore(true);
    if (!applied && wasRandom) return;
    setGalleries([]);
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
  const filtersRef = useRef({ minRating, search });
  const randomModeRef = useRef(randomMode);
  const catalogLastPageRef = useRef<number | null>(null);

  loadingRef.current = loading;
  hasMoreRef.current = hasMore;
  galleriesRef.current = galleries;
  filtersRef.current = { minRating, search };
  randomModeRef.current = randomMode;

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
    const { minRating: mr, search: q } = filtersRef.current;
    const url = buildGalleryUrl(pageNum, mr, q);
    try {
      const { status, ok, data } = await fetchEhJson<ListResponse>(url.toString());
      if (id !== reqIdRef.current || randomModeRef.current) return;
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
      const filtered = (data.galleries || []).filter(galleryPassesContentFilter);
      const seen = new Set((append ? galleriesRef.current : []).map(galleryKey));
      const fresh = filtered.filter((g) => !seen.has(galleryKey(g)));
      const combined = append ? [...galleriesRef.current, ...fresh] : fresh;
      galleriesRef.current = combined;
      setUpstream(data.upstream || "");
      setGalleries(combined);
      sequentialPageRef.current = pageNum + 1;
      const lastPage = catalogLastFrom(data);
      setHasMore(lastPage == null ? filtered.length > 0 : pageNum < lastPage);
      if (!combined.length) setError(EMPTY_HINT);
      else setError("");
    } catch (err) {
      if (id !== reqIdRef.current || randomModeRef.current) return;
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
    void loadSequential(false);
  }, [loadSequential, randomMode, minRating, search]);

  const loadRandom = useCallback(async (append: boolean, gen: number) => {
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

    const { minRating: mr, search: q } = filtersRef.current;
    let accumulated = append ? galleriesRef.current.slice() : [];
    let addedAny = false;
    let upstreamUrl = "";

    try {
      for (let attempt = 0; attempt < RANDOM_EMPTY_RETRIES; attempt++) {
        if (gen !== randomGenRef.current) return;
        const lastKnown = catalogLastPageRef.current ?? RANDOM_PAGE_FALLBACK_MAX;
        const pageNum = pickUnusedPage(usedPagesRef.current, lastKnown);
        if (pageNum == null) {
          setHasMore(false);
          break;
        }
        usedPagesRef.current.add(pageNum);
        setUsedPageCount(usedPagesRef.current.size);

        const url = buildGalleryUrl(pageNum, mr, q);
        let resp: { status: number; ok: boolean; data: ListResponse };
        try {
          resp = await fetchEhJson<ListResponse>(url.toString());
        } catch (err) {
          // Transport failure: this page was never seen, allow it to be drawn again.
          usedPagesRef.current.delete(pageNum);
          setUsedPageCount(usedPagesRef.current.size);
          throw err;
        }
        const { status, ok, data } = resp;
        if (gen !== randomGenRef.current) return;

        const learned = catalogLastFrom(data);
        if (learned != null) {
          catalogLastPageRef.current = learned;
          setCatalogLastPage(learned);
        }
        upstreamUrl = data.upstream || upstreamUrl;
        if (!ok || !data.ok) {
          setUpstream(upstreamUrl);
          if (append && !data.blocked) {
            usedPagesRef.current.delete(pageNum);
            setUsedPageCount(usedPagesRef.current.size);
            setAppendFailed(true);
            return;
          }
          setBlocked(Boolean(data.blocked));
          setError(data.error || `加载失败 HTTP ${status}`);
          if (!append && !addedAny) setGalleries([]);
          setHasMore(false);
          return;
        }

        // Shuffle this page only so we don't present it grouped by rating.
        // Already-shown cards stay put; new pages are appended, not re-sorted.
        const list = fisherYates((data.galleries || []).filter(galleryPassesContentFilter));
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

      if (gen !== randomGenRef.current) return;
      setUpstream(upstreamUrl);
      if (!addedAny) {
        setHasMore(false);
        if (!append) {
          setGalleries([]);
          setError((prev) => prev || EMPTY_HINT);
        }
      }
    } catch (err) {
      if (gen !== randomGenRef.current) return;
      if (append) {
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
      if (gen === randomGenRef.current) {
        lockRef.current = false;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!randomMode) return;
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
  }, [randomMode, minRating, search, randomSession, loadRandom]);

  useEffect(() => {
    if (!hasMore || galleries.length === 0 || reader || appendFailed) return;
    const node = sentinelRef.current;
    if (!node) return;
    const shell = node.closest(".eh-shell");
    // Use the shell only if it is the real scroller; otherwise (e.g. Safari page scroll) use the viewport.
    const root = shell instanceof HTMLElement && shell.scrollHeight > shell.clientHeight + 1 ? shell : null;
    const tryLoad = () => {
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
  }, [randomMode, hasMore, galleries.length, loading, loadRandom, loadSequential, reader, appendFailed]);

  const retryAppend = useCallback(() => {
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
          <h2 className="eh-title">E-Hentai · Doujinshi</h2>
          <span className="eh-muted">仅 Doujinshi · 已排除 AI Generated / Gay（yaoi）· 经本机代理</span>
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
                onClick={() => openReader(g)}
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
      {preload ? (
        <EhPreloadOverlay
          gallery={preload.gallery}
          done={preload.done}
          total={preload.total}
          error={preload.error}
          onCancel={cancelPreload}
          onRetry={() => openReader(preload.gallery)}
        />
      ) : null}
      {reader ? (
        <EhReader
          key={galleryKey(reader)}
          gallery={reader}
          onClose={closeReader}
          onSearchAuthor={searchByAuthor}
        />
      ) : null}
    </div>
  );
}
