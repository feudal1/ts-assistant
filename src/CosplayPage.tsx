import { useCallback, useEffect, useRef, useState } from "react";
import "./ehentai.css";
import "./cosplay.css";

const EH_PREFIX = "/eh-proxy";
const CP_PREFIX = "/cosplay-proxy";
const F_CATS_COSPLAY = "959";

export type CosplaySourceId =
  | "eh"
  | "nekocosplay"
  | "cosplaytele"
  | "hentaicosplay"
  | "nicegirl4u"
  | "nudebird";

type Gallery = {
  id: string;
  source: CosplaySourceId;
  title: string;
  thumb: string;
  pages: number | null;
  posted?: string;
  url?: string;
  category?: string;
  tags?: string[];
  rating?: number | null;
  gid?: number;
  token?: string;
  path?: string;
};

type SavedItem = {
  source: CosplaySourceId;
  id: string;
  title: string;
  thumb: string;
  url?: string;
  pages?: number | null;
  gid?: number;
  token?: string;
  path?: string;
  rating?: number | null;
  openedAt?: number;
  savedAt?: number;
};

type ListResponse = {
  ok: boolean;
  error?: string;
  blocked?: boolean;
  page?: number;
  count?: number;
  galleries?: Gallery[];
  pageCount?: number | null;
  lastPage?: number | null;
};

type ReaderImage = { index: number; src: string; thumb?: string };
type ViewMode = "list" | "favorites" | "history";

const SOURCES: { id: CosplaySourceId; label: string; hint: string }[] = [
  { id: "eh", label: "E-Hentai Cosplay", hint: "经组网代理 · 仅 Cosplay 板块" },
  { id: "nekocosplay", label: "NekoCosplay", hint: "nekocosplay.net" },
  { id: "cosplaytele", label: "CosplayTele", hint: "cosplaytele.com" },
  { id: "hentaicosplay", label: "Hentai Cosplay XXX", hint: "hentai-cosplay-xxx.com" },
  { id: "nicegirl4u", label: "NiceGirl4u", hint: "nicegirl4u.cyou" },
  { id: "nudebird", label: "NudeBird", hint: "nudebird.biz" },
];

const MINOR_CONTENT_RE = [
  /\bloli(?:ta|con|cons)?\b/i,
  /\bshota(?:con|cons)?\b/i,
  /\bunder[\s-]?age\b/i,
  /\bpre[-\s]?teens?\b/i,
  /\b(?:child|children)\b/i,
  /\bkids?\b/i,
  /\boppai[\s-]?loli\b/i,
  /\blittle[\s-]+(?:girl|boy|child|children)\b/i,
  /幼女|幼男|萝莉|蘿莉|罗莉|羅莉|正太/,
  /ロリ(?:コン)?|ショタ(?:コン)?/,
];

const HISTORY_KEY = "cosplay.history.v1";
const FAVORITES_KEY = "cosplay.favorites.v1";
const STORE_QUEUE_KEY = "cosplay.storeQueue.v1";
const STORE_MIGRATED_KEY = "cosplay.storeMigrated.v1";
const HISTORY_CAP = 100;
const KOREAN_ONLY_KEY = "cosplay.koreanOnly.v1";
/** Hangul jamo / syllables — a title with even a few Korean letters matches. */
const HANGUL_RE = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7A3]/;
const KOREAN_FETCH_TARGET = 16;
const KOREAN_FETCH_MAX_PAGES = 12;

function hasHangulText(...parts: Array<string | string[] | undefined | null>): boolean {
  const text = parts.map((part) => (Array.isArray(part) ? part.join(" ") : part || "")).join(" ");
  return HANGUL_RE.test(text);
}

function readKoreanOnly(): boolean {
  try {
    return localStorage.getItem(KOREAN_ONLY_KEY) === "1";
  } catch {
    return false;
  }
}

function persistKoreanOnly(on: boolean): void {
  try {
    localStorage.setItem(KOREAN_ONLY_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}


function looksLikeMinorContent(title: string, tags?: string[]): boolean {
  const text = `${title || ""} ${(tags || []).join(" ")}`;
  return MINOR_CONTENT_RE.some((re) => re.test(text));
}

function galleryPassesClientFilter(g: Gallery): boolean {
  if (looksLikeMinorContent(g.title, g.tags)) return false;
  if (/ai[\s_-]*generated/i.test(g.title || "")) return false;
  return true;
}

function thumbSrc(thumb: string): string {
  if (!thumb) return "";
  if (thumb.startsWith("http") || thumb.startsWith("data:")) return thumb;
  if (thumb.startsWith("/eh-proxy") || thumb.startsWith("/cosplay-proxy")) return thumb;
  if (thumb.startsWith("/__eh")) return `${EH_PREFIX}${thumb}`;
  if (thumb.startsWith("/")) return thumb;
  return thumb;
}

function ehBuildListUrl(pageNum: number, search: string, minRating: number | null): URL {
  const url = new URL(`${EH_PREFIX}/api/galleries`, window.location.origin);
  url.searchParams.set("page", String(pageNum));
  url.searchParams.set("f_cats", F_CATS_COSPLAY);
  url.searchParams.set("category", "cosplay");
  if (minRating != null) url.searchParams.set("minRating", String(minRating));
  if (search.trim()) url.searchParams.set("search", search.trim());
  return url;
}

function cpBuildListUrl(source: CosplaySourceId, pageNum: number, search: string): URL {
  const url = new URL(`${CP_PREFIX}/api/galleries`, window.location.origin);
  url.searchParams.set("source", source);
  url.searchParams.set("page", String(pageNum));
  if (search.trim()) url.searchParams.set("search", search.trim());
  return url;
}

function normalizeEhGallery(raw: Record<string, unknown>): Gallery | null {
  const gid = Number(raw.gid);
  const token = String(raw.token || "");
  if (!Number.isFinite(gid) || !token) return null;
  const title = String(raw.title || "");
  const tags = Array.isArray(raw.tags) ? raw.tags.map((t) => String(t)) : [];
  const g: Gallery = {
    id: `eh:${gid}:${token}`,
    source: "eh",
    title,
    thumb: String(raw.thumb || ""),
    pages: typeof raw.pages === "number" ? raw.pages : null,
    posted: String(raw.posted || ""),
    url: String(raw.url || ""),
    category: String(raw.category || "Cosplay"),
    tags,
    rating: typeof raw.rating === "number" ? raw.rating : null,
    gid,
    token,
    path: String(raw.path || ""),
  };
  return galleryPassesClientFilter(g) ? g : null;
}

async function fetchJson<T>(url: string, signal?: AbortSignal, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal });
  const data = (await res.json()) as T & { error?: string; ok?: boolean };
  if (!res.ok || (data && data.ok === false)) {
    throw new Error((data && data.error) || `HTTP ${res.status}`);
  }
  return data;
}

function sourceLabel(id: string): string {
  return SOURCES.find((s) => s.id === id)?.label || id;
}

function itemKey(g: { source: string; id: string }): string {
  return `${g.source}:${g.id}`;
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

function isSavedItem(x: unknown): x is SavedItem {
  if (!x || typeof x !== "object") return false;
  const o = x as SavedItem;
  return Boolean(o.source && o.id);
}

function toSavedItem(g: Gallery): SavedItem {
  return {
    source: g.source,
    id: g.id,
    title: g.title || "",
    thumb: g.thumb || "",
    url: g.url || "",
    pages: g.pages ?? null,
    gid: g.gid,
    token: g.token,
    path: g.path,
    rating: g.rating ?? null,
  };
}

function savedToGallery(item: SavedItem): Gallery {
  return {
    source: item.source,
    id: item.id,
    title: item.title,
    thumb: item.thumb,
    url: item.url || "",
    pages: item.pages ?? null,
    gid: item.gid,
    token: item.token,
    path: item.path,
    rating: item.rating ?? null,
  };
}

function readHistory(): SavedItem[] {
  return loadJsonList<SavedItem>(HISTORY_KEY)
    .filter(isSavedItem)
    .sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0))
    .slice(0, HISTORY_CAP);
}

function readFavorites(): SavedItem[] {
  return loadJsonList<SavedItem>(FAVORITES_KEY)
    .filter(isSavedItem)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

function isFavorite(list: SavedItem[], g: { source: string; id: string }): boolean {
  return list.some((x) => itemKey(x) === itemKey(g));
}

type StoreOp =
  | { kind: "favorite"; item: SavedItem; on: boolean }
  | { kind: "history"; item: SavedItem }
  | { kind: "merge"; favorites: SavedItem[]; history: SavedItem[] };

type StoreSnapshot = { ok?: boolean; error?: string; favorites?: SavedItem[]; history?: SavedItem[]; updatedAt?: number };

let storeListener: ((s: { favorites: SavedItem[]; history: SavedItem[] }) => void) | null = null;
let storeFlushing = false;

function storeApiUrl(sub = ""): string {
  return new URL(`${CP_PREFIX}/api/store${sub}`, window.location.origin).toString();
}

function applyServerStore(snap: StoreSnapshot): void {
  const fav = (snap.favorites || []).filter(isSavedItem).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  const hist = (snap.history || [])
    .filter(isSavedItem)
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
      try {
        const res = await fetch(storeApiUrl(sub), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = (await res.json()) as StoreSnapshot;
        if (!res.ok || !data.ok) {
          if (!res.ok && res.status >= 400 && res.status < 500) {
            saveJsonList(STORE_QUEUE_KEY, loadJsonList<StoreOp>(STORE_QUEUE_KEY).slice(1));
            continue;
          }
          return;
        }
        const rest = loadJsonList<StoreOp>(STORE_QUEUE_KEY).slice(1);
        saveJsonList(STORE_QUEUE_KEY, rest);
        if (!rest.length) applyServerStore(data);
      } catch {
        return;
      }
    }
  } finally {
    storeFlushing = false;
  }
}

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
    return;
  }
  try {
    const data = await fetchJson<StoreSnapshot>(storeApiUrl());
    if (data.ok && !loadJsonList<StoreOp>(STORE_QUEUE_KEY).length) applyServerStore(data);
  } catch {
    /* offline: keep local cache */
  }
}

function pushHistory(g: Gallery): SavedItem[] {
  const next = toSavedItem(g);
  next.openedAt = Date.now();
  const prev = readHistory().filter((x) => itemKey(x) !== itemKey(next));
  const list = [next, ...prev].slice(0, HISTORY_CAP);
  saveJsonList(HISTORY_KEY, list);
  enqueueStoreOp({ kind: "history", item: next });
  return list;
}

function toggleFavorite(g: Gallery | SavedItem): SavedItem[] {
  const prev = readFavorites();
  const exists = prev.some((x) => itemKey(x) === itemKey(g));
  let list: SavedItem[];
  if (exists) {
    list = prev.filter((x) => itemKey(x) !== itemKey(g));
  } else {
    const item = toSavedItem(g as Gallery);
    item.savedAt = Date.now();
    list = [item, ...prev];
  }
  saveJsonList(FAVORITES_KEY, list);
  enqueueStoreOp({ kind: "favorite", item: exists ? toSavedItem(g as Gallery) : list[0], on: !exists });
  return list;
}

function SavedGrid({
  mode,
  items,
  favorites,
  onOpen,
  onToggleFavorite,
  onBack,
}: {
  mode: "favorites" | "history";
  items: SavedItem[];
  favorites: SavedItem[];
  onOpen: (item: SavedItem) => void;
  onToggleFavorite: (item: SavedItem) => void;
  onBack: () => void;
}) {
  const isHistory = mode === "history";
  return (
    <section className="eh-favorites-page" aria-label={isHistory ? "历史" : "收藏"}>
      <div className="eh-favorites-head">
        <button type="button" onClick={onBack}>
          返回列表
        </button>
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
              <div key={`${mode}-${itemKey(item)}`} className="eh-card-wrap">
                <button type="button" className="eh-card" onClick={() => onOpen(item)} title={item.title}>
                  <div className="eh-thumb-wrap">
                    {item.thumb ? (
                      <img className="eh-thumb" src={thumbSrc(item.thumb)} alt="" loading="lazy" decoding="async" />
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
                </div>
                <div className="cp-card-meta">
                  <div className="cp-card-title" title={item.title}>
                    {item.title}
                  </div>
                  <span className="eh-muted cp-source-tag">
                    {sourceLabel(item.source)}
                    {item.pages ? ` · ${item.pages}P` : ""}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function CosplayPage() {
  const [source, setSource] = useState<CosplaySourceId>("eh");
  const [search, setSearch] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [minRating, setMinRating] = useState<number | null>(null);
  const [koreanOnly, setKoreanOnly] = useState(() => readKoreanOnly());
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [galleries, setGalleries] = useState<Gallery[]>([]);
  const [lastPage, setLastPage] = useState<number | null>(null);
  const [reader, setReader] = useState<Gallery | null>(null);
  const [readerImages, setReaderImages] = useState<ReaderImage[]>([]);
  const [readerError, setReaderError] = useState("");
  const [readerLoading, setReaderLoading] = useState(false);
  const [ehResolving, setEhResolving] = useState(0);
  const [view, setView] = useState<ViewMode>("list");
  const [history, setHistory] = useState<SavedItem[]>(() => readHistory());
  const [favorites, setFavorites] = useState<SavedItem[]>(() => readFavorites());

  const abortRef = useRef<AbortController | null>(null);
  const readerAbortRef = useRef<AbortController | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);
  const hasMoreRef = useRef(true);
  const pageRef = useRef(0);
  const galleriesRef = useRef<Gallery[]>([]);
  const viewRef = useRef<ViewMode>("list");
  const readerPushedRef = useRef(false);
  const readerOpenRef = useRef(false);
  const listScrollRef = useRef(0);
  const sourceRef = useRef(source);
  const searchRef = useRef(search);
  const minRatingRef = useRef(minRating);
  const koreanOnlyRef = useRef(koreanOnly);
  const lastPageRef = useRef<number | null>(null);
  const appendFailUntilRef = useRef(0);

  galleriesRef.current = galleries;
  viewRef.current = view;
  readerOpenRef.current = reader != null;
  sourceRef.current = source;
  searchRef.current = search;
  minRatingRef.current = minRating;
  koreanOnlyRef.current = koreanOnly;
  hasMoreRef.current = hasMore;
  pageRef.current = page;
  lastPageRef.current = lastPage;

  useEffect(() => {
    document.documentElement.classList.toggle("eh-reader-open", reader != null);
    return () => document.documentElement.classList.remove("eh-reader-open");
  }, [reader]);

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

  const loadList = useCallback(
    async (opts?: { source?: CosplaySourceId; page?: number; search?: string; minRating?: number | null; append?: boolean }) => {
      const src = opts?.source ?? sourceRef.current;
      const q = opts?.search ?? searchRef.current;
      const rating = opts?.minRating === undefined ? minRatingRef.current : opts.minRating;
      const append = Boolean(opts?.append);
      const pageNum = opts?.page ?? (append ? pageRef.current + 1 : 0);

      if (append) {
        if (loadingRef.current || !hasMoreRef.current) return;
        if (Date.now() < appendFailUntilRef.current) return;
      } else {
        abortRef.current?.abort();
      }
      if (loadingRef.current && append) return;

      const ac = new AbortController();
      abortRef.current = ac;
      loadingRef.current = true;
      setLoading(true);
      if (!append) {
        setError("");
        setBlocked(false);
        setGalleries([]);
        setHasMore(true);
        hasMoreRef.current = true;
        setPage(0);
        pageRef.current = 0;
      }
      try {
        const korean = koreanOnlyRef.current;
        const maxPages = korean ? KOREAN_FETCH_MAX_PAGES : 1;
        let catalogLast: number | null = lastPageRef.current;
        const collected: Gallery[] = [];
        let lastRawCount = 0;
        let blockedFromUpstream = false;
        let blockedError = "";
        let lastPageFetched = pageNum;

        for (let step = 0; step < maxPages; step += 1) {
          const thisPage = pageNum + step;
          let data: ListResponse;
          if (src === "eh") {
            data = await fetchJson<ListResponse>(ehBuildListUrl(thisPage, q, rating).toString(), ac.signal);
            const list = (data.galleries || [])
              .map((g) => normalizeEhGallery(g as unknown as Record<string, unknown>))
              .filter((g): g is Gallery => g != null);
            data = { ...data, galleries: list };
          } else {
            data = await fetchJson<ListResponse>(cpBuildListUrl(src, thisPage, q).toString(), ac.signal);
            data = {
              ...data,
              galleries: (data.galleries || []).filter(galleryPassesClientFilter),
            };
          }
          if (ac.signal.aborted) return;
          if (typeof data.lastPage === "number") catalogLast = data.lastPage;
          else if (typeof data.pageCount === "number" && data.pageCount >= 1) catalogLast = data.pageCount - 1;
          let incoming = data.galleries || [];
          lastRawCount = incoming.length;
          if (korean) incoming = incoming.filter((g) => hasHangulText(g.title));
          const seen = new Set([
            ...(append ? galleriesRef.current : []).map((g) => itemKey(g)),
            ...collected.map((g) => itemKey(g)),
          ]);
          for (const g of incoming) {
            const key = itemKey(g);
            if (seen.has(key)) continue;
            seen.add(key);
            collected.push(g);
          }
          lastPageFetched = thisPage;
          if (data.blocked && !collected.length) {
            blockedFromUpstream = true;
            blockedError = data.error || "上游可能拦截机房 IP";
          }
          const exhausted = lastRawCount === 0 || (catalogLast != null && thisPage >= catalogLast);
          if (exhausted) break;
          if (korean && collected.length >= KOREAN_FETCH_TARGET) break;
        }

        setLastPage(catalogLast);
        setPage(lastPageFetched);
        pageRef.current = lastPageFetched;

        setGalleries((prev) => {
          if (!append) return collected;
          const seen = new Set(prev.map((g) => itemKey(g)));
          return [...prev, ...collected.filter((g) => !seen.has(itemKey(g)))];
        });

        const noMore =
          lastRawCount === 0 || (catalogLast != null && lastPageFetched >= catalogLast);
        setHasMore(!noMore);
        hasMoreRef.current = !noMore;
        if (!collected.length && blockedFromUpstream) {
          setBlocked(true);
          setError(blockedError);
        }
      } catch (err) {
        if (ac.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(err instanceof Error ? err.message : String(err));
        if (!append) {
          setGalleries([]);
          setHasMore(false);
          hasMoreRef.current = false;
        } else {
          appendFailUntilRef.current = Date.now() + 2000;
        }
      } finally {
        if (!ac.signal.aborted) {
          loadingRef.current = false;
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    try {
      shellRef.current?.scrollTo?.({ top: 0 });
    } catch {
      /* ignore */
    }
    void loadList({ source, page: 0, search, minRating, append: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, search, minRating, koreanOnly]);

  useEffect(() => {
    if (view !== "list") return;
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadList({ append: true });
        }
      },
      { root: shellRef.current, rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [view, loadList, hasMore, galleries.length]);

  const clearReader = useCallback(() => {
    readerAbortRef.current?.abort();
    setReader(null);
    setReaderImages([]);
    setReaderError("");
    setReaderLoading(false);
    setEhResolving(0);
  }, []);

  const closeReader = useCallback(() => {
    clearReader();
    if (!readerPushedRef.current) return;
    readerPushedRef.current = false;
    try {
      window.history.back();
    } catch {
      /* ignore */
    }
  }, [clearReader]);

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
        { ...prev, cpView: target },
        "",
        `${window.location.pathname}${window.location.search}#cp-${target}`,
      );
    } catch {
      /* ignore */
    }
  }, []);

  const leaveSavedPage = useCallback(() => {
    if (viewRef.current === "list") return;
    try {
      const base = window.history.state;
      const st = base && typeof base === "object" ? { ...(base as Record<string, unknown>) } : {};
      delete st.cpView;
      window.history.replaceState(st, "", `${window.location.pathname}${window.location.search}`);
    } catch {
      /* ignore */
    }
    setView("list");
  }, []);

  useEffect(() => {
    if (view !== "list") return;
    const el = shellRef.current;
    if (el) el.scrollTop = listScrollRef.current;
  }, [view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && readerOpenRef.current) closeReader();
    };
    const onPop = (e: PopStateEvent) => {
      readerPushedRef.current = false;
      if (readerOpenRef.current) clearReader();
      const st = e.state && typeof e.state === "object" ? (e.state as Record<string, unknown>) : {};
      setView(st.cpView === "favorites" || st.cpView === "history" ? st.cpView : "list");
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
    };
  }, [closeReader, clearReader]);

  const resolveEhPages = useCallback(async (g: Gallery, pages: { index: number; viewPath: string; thumb?: string }[], signal: AbortSignal) => {
    const out: ReaderImage[] = pages.map((p) => ({
      index: p.index,
      src: "",
      thumb: p.thumb ? thumbSrc(p.thumb) : "",
    }));
    setReaderImages(out.slice());
    let cursor = 0;
    const workers = 3;
    const work = async () => {
      while (cursor < pages.length) {
        if (signal.aborted) return;
        const i = cursor++;
        const p = pages[i];
        try {
          const url = new URL(`${EH_PREFIX}/api/gallery-image`, window.location.origin);
          url.searchParams.set("view", p.viewPath);
          const data = await fetchJson<{ ok?: boolean; src?: string; xferSrc?: string }>(url.toString(), signal);
          const srcPath = data.xferSrc || data.src || "";
          out[i] = {
            index: p.index,
            src: srcPath ? thumbSrc(srcPath) : out[i].thumb || "",
            thumb: out[i].thumb,
          };
        } catch {
          out[i] = { ...out[i], src: out[i].thumb || "" };
        }
        if (!signal.aborted) {
          setEhResolving(out.filter((x) => x.src).length);
          setReaderImages(out.slice());
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(workers, pages.length) }, () => work()));
  }, []);

  const openGallery = useCallback(
    async (g: Gallery) => {
      setHistory(pushHistory(g));
      readerAbortRef.current?.abort();
      const ac = new AbortController();
      readerAbortRef.current = ac;
      setReader(g);
      setReaderImages([]);
      setReaderError("");
      setReaderLoading(true);
      setEhResolving(0);
      try {
        const base = window.history.state;
        const prev = base && typeof base === "object" ? (base as Record<string, unknown>) : {};
        window.history.pushState({ ...prev, cpReader: g.id }, "", `${window.location.pathname}${window.location.search}#cp-reader`);
        readerPushedRef.current = true;
      } catch {
        readerPushedRef.current = false;
      }
      try {
        if (g.source === "eh" && g.gid && g.token) {
          const url = new URL(`${EH_PREFIX}/api/gallery`, window.location.origin);
          url.searchParams.set("gid", String(g.gid));
          url.searchParams.set("token", g.token);
          const data = await fetchJson<{
            ok?: boolean;
            title?: string;
            pages?: { index: number; viewPath: string; thumb?: string }[];
          }>(url.toString(), ac.signal);
          if (ac.signal.aborted) return;
          const pages = data.pages || [];
          if (!pages.length) throw new Error("画廊没有页");
          await resolveEhPages(g, pages, ac.signal);
        } else {
          const url = new URL(`${CP_PREFIX}/api/gallery`, window.location.origin);
          url.searchParams.set("source", g.source);
          url.searchParams.set("id", g.id);
          const data = await fetchJson<{
            ok?: boolean;
            title?: string;
            images?: ReaderImage[];
          }>(url.toString(), ac.signal);
          if (ac.signal.aborted) return;
          const images = (data.images || []).map((im) => ({
            index: im.index,
            src: thumbSrc(im.src),
            thumb: im.thumb ? thumbSrc(im.thumb) : "",
          }));
          if (!images.length) throw new Error("没有可显示的图片（可能只有外链下载）");
          setReaderImages(images);
        }
      } catch (err) {
        if (ac.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        setReaderError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!ac.signal.aborted) setReaderLoading(false);
      }
    },
    [resolveEhPages],
  );

  const handleToggleFavorite = useCallback((g: Gallery | SavedItem) => {
    setFavorites(toggleFavorite(g));
  }, []);

  const changeSource = (id: CosplaySourceId) => {
    if (readerOpenRef.current) closeReader();
    if (viewRef.current !== "list") leaveSavedPage();
    setSource(id);
  };

  const goHome = () => {
    if (readerOpenRef.current) closeReader();
    if (viewRef.current !== "list") leaveSavedPage();
    setSearchDraft("");
    if (search === "") {
      try {
        shellRef.current?.scrollTo?.({ top: 0 });
      } catch {
        /* ignore */
      }
      void loadList({ page: 0, append: false });
      return;
    }
    setSearch("");
  };

  const srcMeta = SOURCES.find((s) => s.id === source);
  const catalogHint =
    lastPage != null ? ` · 约 ${lastPage + 1} 页` : "";

  return (
    <div className="eh-shell" ref={shellRef}>
      <header className="eh-toolbar">
        <div className="eh-toolbar-row">
          <h2 className="eh-title">Cosplay</h2>
          <span className="eh-muted">
            {srcMeta?.hint || ""} · 已过滤疑似未成年标签 · 组网页经本机代理 · 流水加载
          </span>
        </div>
        <div className="eh-toolbar-row cp-sources" role="tablist" aria-label="来源">
          {SOURCES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={source === s.id}
              className={source === s.id ? "is-active" : ""}
              onClick={() => changeSource(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <form
          className="eh-toolbar-row eh-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (viewRef.current !== "list") leaveSavedPage();
            setSearch(searchDraft.trim());
          }}
        >
          <input
            type="search"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="搜索关键词（可选）"
            aria-label="搜索"
          />
          <button type="submit" disabled={loading && view === "list"}>
            搜索
          </button>
          <button type="button" disabled={loading && view === "list"} onClick={goHome}>
            首页
          </button>
          <button
            type="button"
            disabled={loading && view === "list"}
            onClick={() => {
              if (viewRef.current !== "list") leaveSavedPage();
              try {
                shellRef.current?.scrollTo?.({ top: 0 });
              } catch {
                /* ignore */
              }
              void loadList({ page: 0, append: false });
            }}
          >
            {loading && view === "list" && !galleries.length ? "加载中…" : "刷新"}
          </button>
          <button
            type="button"
            className={view === "history" ? "is-active" : ""}
            aria-pressed={view === "history"}
            onClick={() => openSavedPage("history")}
          >
            历史{history.length ? ` (${history.length})` : ""}
          </button>
          <button
            type="button"
            className={view === "favorites" ? "is-active" : ""}
            aria-pressed={view === "favorites"}
            onClick={() => openSavedPage("favorites")}
          >
            收藏{favorites.length ? ` (${favorites.length})` : ""}
          </button>
          <button
            type="button"
            className={koreanOnly ? "is-active" : ""}
            aria-pressed={koreanOnly}
            title="只显示标题里带韩文的条目，哪怕只有几个字"
            onClick={() => {
              const next = !koreanOnly;
              persistKoreanOnly(next);
              setKoreanOnly(next);
            }}
          >
            只要韩文
          </button>
        </form>
        {source === "eh" && view === "list" ? (
          <div className="eh-toolbar-row eh-stars" role="group" aria-label="星级筛选">
            <span className="eh-label">星级筛选</span>
            {[
              { label: "不限星级", value: null as number | null },
              { label: "≥ 2★", value: 2 },
              { label: "≥ 3★", value: 3 },
              { label: "≥ 4★", value: 4 },
              { label: "≥ 5★", value: 5 },
            ].map((opt) => (
              <button
                key={String(opt.value)}
                type="button"
                className={minRating === opt.value ? "is-active" : ""}
                disabled={loading && !galleries.length}
                onClick={() => setMinRating(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        ) : null}
        {view === "list" ? (
          <div className="eh-toolbar-row eh-pager">
            <span className="eh-muted">
              {sourceLabel(source)} · {koreanOnly ? "只要韩文 · " : ""}已加载 {galleries.length} 条{catalogHint}
              {search.trim() ? ` · 搜索「${search.trim()}」` : ""}
              {loading ? " · 加载中…" : hasMore ? "" : " · 已全部加载"}
            </span>
          </div>
        ) : null}
        {error && view === "list" ? (
          <p className={`eh-error${blocked ? " is-blocked" : ""}`}>
            {blocked ? "⚠ 上游可能拦截机房 IP：" : ""}
            {error}
          </p>
        ) : null}
      </header>

      {view === "favorites" ? (
        <SavedGrid
          mode="favorites"
          items={koreanOnly ? favorites.filter((x) => hasHangulText(x.title)) : favorites}
          favorites={favorites}
          onOpen={(item) => void openGallery(savedToGallery(item))}
          onToggleFavorite={handleToggleFavorite}
          onBack={leaveSavedPage}
        />
      ) : null}
      {view === "history" ? (
        <SavedGrid
          mode="history"
          items={koreanOnly ? history.filter((x) => hasHangulText(x.title)) : history}
          favorites={favorites}
          onOpen={(item) => void openGallery(savedToGallery(item))}
          onToggleFavorite={handleToggleFavorite}
          onBack={leaveSavedPage}
        />
      ) : null}

      <div className="eh-list-view" hidden={view !== "list"}>
        <div className="eh-grid" aria-busy={loading}>
          {!loading && galleries.length === 0 ? (
            <p className="eh-empty">{koreanOnly ? "没有标题带韩文的条目" : "没有匹配的画廊"}</p>
          ) : null}
          {galleries.map((g) => {
            const fav = isFavorite(favorites, g);
            return (
              <div key={itemKey(g)} className="eh-card-wrap">
                <button type="button" className="eh-card" onClick={() => void openGallery(g)} title={g.title}>
                  <div className="eh-thumb-wrap">
                    {g.thumb ? (
                      <img className="eh-thumb" src={thumbSrc(g.thumb)} alt="" loading="lazy" decoding="async" />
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
                </div>
                <div className="cp-card-meta">
                  <div className="cp-card-title" title={g.title}>
                    {g.title}
                  </div>
                  <span className="eh-muted cp-source-tag">
                    {sourceLabel(g.source)}
                    {g.pages ? ` · ${g.pages}P` : ""}
                    {typeof g.rating === "number" ? ` · ${g.rating.toFixed(1)}★` : ""}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        {galleries.length > 0 && hasMore ? <div ref={sentinelRef} className="eh-sentinel" aria-hidden="true" /> : null}
        {galleries.length > 0 ? (
          <p className="eh-more">{loading ? "加载更多…" : hasMore ? "" : "已全部加载"}</p>
        ) : null}
        {!loading && !galleries.length && !error ? <p className="eh-empty">没有匹配的画廊</p> : null}
        {loading && !galleries.length ? <p className="eh-more">加载中…</p> : null}
      </div>

      {reader ? (
        <div className="eh-reader" role="dialog" aria-modal="true" aria-label={reader.title}>
          <header className="eh-reader-bar">
            <button type="button" onClick={closeReader}>
              关闭
            </button>
            <div className="eh-reader-heading">
              <strong className="eh-reader-title">{reader.title}</strong>
            </div>
            <span className="eh-muted">
              {readerLoading
                ? reader.source === "eh" && ehResolving
                  ? `解析图片 ${ehResolving}…`
                  : "读取页列表…"
                : `${readerImages.length} 页`}
            </span>
            {reader.url ? (
              <a href={reader.url} target="_blank" rel="noreferrer">
                原站
              </a>
            ) : null}
          </header>
          <div className="eh-reader-scroll">
            {readerError ? <p className="eh-error">{readerError}</p> : null}
            {readerImages.map((im) => (
              <figure key={im.index} className="eh-reader-page" data-index={im.index}>
                {im.src ? (
                  <img className="cp-reader-img" src={im.src} alt={`第 ${im.index} 页`} loading="lazy" decoding="async" />
                ) : im.thumb ? (
                  <img className="cp-reader-img is-thumb" src={im.thumb} alt="" />
                ) : (
                  <div className="eh-reader-ph">加载中…</div>
                )}
                <figcaption>{im.index}</figcaption>
              </figure>
            ))}
            {readerLoading && !readerImages.length ? <p className="eh-reader-wait">正在读取页列表…</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
