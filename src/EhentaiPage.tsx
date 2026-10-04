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

function starsLabel(rating: number): string {
  if (!rating) return "—";
  const full = Math.floor(rating);
  const half = rating - full >= 0.5;
  return `${"★".repeat(full)}${half ? "½" : ""} (${rating.toFixed(1)})`;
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
};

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

function toSavedItem(g: Pick<EhGallery, "gid" | "token" | "title" | "thumb" | "rating" | "path">): EhSavedItem {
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
    tags: [],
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

function toggleFavorite(g: Pick<EhGallery, "gid" | "token" | "title" | "thumb" | "rating" | "path">): EhSavedItem[] {
  const prev = readFavorites();
  const exists = prev.some((x) => x.gid === g.gid && x.token === g.token);
  let list: EhSavedItem[];
  if (exists) {
    list = prev.filter((x) => !(x.gid === g.gid && x.token === g.token));
  } else {
    const item = toSavedItem(g);
    item.savedAt = Date.now();
    list = [item, ...prev];
  }
  saveJsonList(FAVORITES_KEY, list);
  return list;
}

function formatOpenedAt(ts?: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return "";
  }
}


function buildGalleryUrl(pageNum: number, minRating: number | null, search: string): URL {
  const url = new URL(`${EH_PROXY_PREFIX}/api/galleries`, window.location.origin);
  url.searchParams.set("page", String(pageNum));
  if (minRating != null) url.searchParams.set("minRating", String(minRating));
  if (search.trim()) url.searchParams.set("search", search.trim());
  return url;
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
  const [title, setTitle] = useState(gallery.title);
  const [tags, setTags] = useState<string[]>(gallery.tags || []);
  const [slots, setSlots] = useState<ReaderSlot[]>([]);
  const [listError, setListError] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [fileCount, setFileCount] = useState<number | null>(gallery.pages);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const slotsRef = useRef<ReaderSlot[]>([]);
  const queueRef = useRef<number[]>([]);
  const queuedRef = useRef<Set<number>>(new Set());
  const inflightRef = useRef(0);
  const triesRef = useRef<Map<number, number>>(new Map());
  const aliveRef = useRef(true);
  const pumpRef = useRef<() => void>(() => {});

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
    };
  }, [onClose]);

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
        inflightRef.current += 1;
        const viewPath = slot.viewPath;
        slotsRef.current = slotsRef.current.map((s) => (s.index === index ? { ...s, phase: "loading" } : s));
        setSlots(slotsRef.current);
        const url = new URL(`${EH_PROXY_PREFIX}/api/gallery-image`, window.location.origin);
        url.searchParams.set("view", viewPath);
        void fetch(url.toString(), { credentials: "omit" })
          .then(async (res) => {
            const data = (await res.json()) as { ok?: boolean; src?: string; error?: string };
            if (!aliveRef.current) return;
            if (!res.ok || !data.ok || !data.src) throw new Error(data.error || `HTTP ${res.status}`);
            slotsRef.current = slotsRef.current.map((s) =>
              s.index === index ? { ...s, src: data.src || "", phase: "done" } : s,
            );
            setSlots(slotsRef.current);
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
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    setListLoading(true);
    setListError("");
    setTags(gallery.tags || []);
    setSlots([]);
    slotsRef.current = [];
    queueRef.current = [];
    queuedRef.current = new Set();
    triesRef.current = new Map();
    const url = new URL(`${EH_PROXY_PREFIX}/api/gallery`, window.location.origin);
    url.searchParams.set("gid", String(gallery.gid));
    url.searchParams.set("token", gallery.token);
    void (async () => {
      try {
        const res = await fetch(url.toString(), { credentials: "omit", signal: ac.signal });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          title?: string;
          fileCount?: number;
          tags?: string[];
          pages?: GalleryPageInfo[];
        };
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.title) setTitle(data.title);
        if (Array.isArray(data.tags) && data.tags.length) setTags(data.tags.map((t) => String(t)));
        if (typeof data.fileCount === "number") setFileCount(data.fileCount);
        const pages: ReaderSlot[] = (data.pages || []).map((pg) => ({
          ...pg,
          src: "",
          phase: "idle",
        }));
        slotsRef.current = pages;
        setSlots(pages);
        for (const pg of pages.slice(0, 2)) enqueue(pg.index);
      } catch (err) {
        if (ac.signal.aborted) return;
        setListError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!ac.signal.aborted) setListLoading(false);
      }
    })();
    return () => ac.abort();
  }, [gallery.gid, gallery.token, enqueue]);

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
          {listLoading ? " · 读取全部页面…" : " · 向下滚动加载"}
        </span>
      </header>
      <div className="eh-reader-scroll" ref={scrollerRef}>
        {listError ? <p className="eh-error">{listError}</p> : null}
        {slots.map((s) => (
          <figure key={s.index} className="eh-reader-page" data-index={s.index}>
            {s.src ? (
              <img
                src={thumbSrc(s.src)}
                alt={`第 ${s.index} 页`}
                onError={() => {
                  const n = triesRef.current.get(s.index) || 0;
                  if (n >= 2) {
                    setSlots((prev) => prev.map((x) => (x.index === s.index ? { ...x, phase: "error", src: "" } : x)));
                    return;
                  }
                  triesRef.current.set(s.index, n + 1);
                  setSlots((prev) => prev.map((x) => (x.index === s.index ? { ...x, src: "", phase: "idle" } : x)));
                  queuedRef.current.delete(s.index);
                  enqueue(s.index);
                }}
              />
            ) : s.thumb && s.phase !== "error" ? (
              <img className="is-thumb" src={thumbSrc(s.thumb)} alt="" />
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
        {listLoading && slots.length === 0 ? <p className="eh-reader-wait">正在读取画廊全部页…</p> : null}
      </div>
    </div>
  );
}

export default function EhentaiPage() {
  const [minRating, setMinRating] = useState<number | null>(4);
  const [search, setSearch] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [page, setPage] = useState(0);
  const [randomMode, setRandomMode] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [galleries, setGalleries] = useState<EhGallery[]>([]);
  const [upstream, setUpstream] = useState("");
  const [hasMore, setHasMore] = useState(true);
  const [randomSession, setRandomSession] = useState(0);
  const pageRef = useRef(0);
  const [usedPageCount, setUsedPageCount] = useState(0);
  const [lastDrawnPage, setLastDrawnPage] = useState<number | null>(null);
  const [catalogLastPage, setCatalogLastPage] = useState<number | null>(null);
  const [reader, setReader] = useState<EhGallery | null>(null);

  // Let the reader cover the app shell chrome while it is open.
  useEffect(() => {
    document.documentElement.classList.toggle("eh-reader-open", reader != null);
    return () => document.documentElement.classList.remove("eh-reader-open");
  }, [reader]);

  const [history, setHistory] = useState<EhSavedItem[]>(() => readHistory());
  const [favorites, setFavorites] = useState<EhSavedItem[]>(() => readFavorites());
  const [panel, setPanel] = useState<null | "history" | "favorites">(null);

  /** True while the current reader owns a history entry (Safari Back closes it). */
  const readerPushedRef = useRef(false);
  const readerOpenRef = useRef(false);
  readerOpenRef.current = reader != null;

  const openReader = useCallback((g: EhGallery) => {
    setHistory(pushHistory(g));
    setReader(g);
    setPanel(null);
    try {
      const base = window.history.state;
      const prev = base && typeof base === "object" ? (base as Record<string, unknown>) : {};
      // Distinct URL so Safari's back button treats this as a real entry.
      // List state stays in memory; popstate only closes the overlay.
      const nextUrl = `${window.location.pathname}${window.location.search}#eh-reader`;
      window.history.pushState({ ...prev, ehReader: galleryKey(g) }, "", nextUrl);
      readerPushedRef.current = true;
    } catch {
      readerPushedRef.current = false;
    }
  }, []);

  const closeReader = useCallback(() => {
    setReader(null);
    if (!readerPushedRef.current) return;
    readerPushedRef.current = false;
    window.history.back();
  }, []);

  useEffect(() => {
    const onPop = () => {
      readerPushedRef.current = false;
      if (readerOpenRef.current) setReader(null);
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

  const handleToggleFavorite = useCallback((g: Pick<EhGallery, "gid" | "token" | "title" | "thumb" | "rating" | "path">) => {
    setFavorites(toggleFavorite(g));
  }, []);

  /** Clear an author/keyword search and return to the default random list. */
  const clearSearchToRandom = useCallback(() => {
    const applied = filtersRef.current.search.trim();
    const wasRandom = randomModeRef.current;
    setSearch("");
    setSearchDraft("");
    setPage(0);
    setError("");
    setBlocked(false);
    lockRef.current = false;
    setHasMore(true);
    if (!applied && wasRandom) return;
    setGalleries([]);
    if (wasRandom) setRandomSession((n) => n + 1);
    else setRandomMode(true);
  }, []);

  /** Close the reader (history.back if it owns an entry) and list this author/group tag. */
  const searchByAuthor = useCallback((query: string) => {
    const q = query.trim();
    if (!q) return;
    setRandomMode(false);
    setSearchDraft(q);
    setSearch(q);
    setPage(0);
    lockRef.current = false;
    setHasMore(true);
    setError("");
    setBlocked(false);
    setGalleries([]);
    setPanel(null);
    if (readerOpenRef.current) closeReader();
  }, [closeReader]);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);
  const hasMoreRef = useRef(true);
  const lockRef = useRef(false);
  const reqIdRef = useRef(0);
  const randomGenRef = useRef(0);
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
  pageRef.current = page;

  const resetPaging = useCallback(() => {
    lockRef.current = false;
    setHasMore(true);
    setError("");
    setPage(0);
    if (randomMode) setRandomSession((s) => s + 1);
  }, [randomMode]);

  const loadSequential = useCallback(async () => {
    const id = ++reqIdRef.current;
    setLoading(true);
    setError("");
    setBlocked(false);
    const { minRating: mr, search: q } = filtersRef.current;
    const url = buildGalleryUrl(page, mr, q);
    try {
      const res = await fetch(url.toString(), { credentials: "omit" });
      const data = (await res.json()) as ListResponse;
      if (id !== reqIdRef.current || randomModeRef.current) return;
      if (!res.ok || !data.ok) {
        setGalleries([]);
        setBlocked(Boolean(data.blocked));
        setError(data.error || `加载失败 HTTP ${res.status}`);
        setUpstream(data.upstream || "");
        return;
      }
      const filtered = (data.galleries || []).filter(galleryPassesContentFilter);
      setUpstream(data.upstream || "");
      setGalleries(filtered);
      if (!filtered.length) setError(EMPTY_HINT);
    } catch (err) {
      if (id !== reqIdRef.current || randomModeRef.current) return;
      setGalleries([]);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (id === reqIdRef.current && !randomModeRef.current) setLoading(false);
    }
  }, [page]);

  /** Leave random and show the normal time-ordered pager (page 0, 1, 2…). */
  const enterTimeOrder = useCallback(() => {
    setGalleries([]);
    setError("");
    setBlocked(false);
    lockRef.current = false;
    setHasMore(true);
    const wasRandom = randomModeRef.current;
    const samePage = pageRef.current === 0;
    setPage(0);
    if (wasRandom) {
      setRandomMode(false);
      return;
    }
    if (samePage) void loadSequential();
  }, [loadSequential]);

  useEffect(() => {
    if (randomMode) return;
    void loadSequential();
  }, [loadSequential, randomMode, minRating, search]);

  const loadRandom = useCallback(async (append: boolean, gen: number) => {
    if (gen !== randomGenRef.current) {
      lockRef.current = false;
      return;
    }
    setLoading(true);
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
        const res = await fetch(url.toString(), { credentials: "omit" });
        const data = (await res.json()) as ListResponse;
        if (gen !== randomGenRef.current) return;

        const learned = catalogLastFrom(data);
        if (learned != null) {
          catalogLastPageRef.current = learned;
          setCatalogLastPage(learned);
        }
        upstreamUrl = data.upstream || upstreamUrl;
        if (!res.ok || !data.ok) {
          setUpstream(upstreamUrl);
          setBlocked(Boolean(data.blocked));
          setError(data.error || `加载失败 HTTP ${res.status}`);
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
      if (!append) setGalleries([]);
      setError(err instanceof Error ? err.message : String(err));
      setHasMore(false);
    } finally {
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
    if (!randomMode || !hasMore || galleries.length === 0 || reader) return;
    const node = sentinelRef.current;
    if (!node) return;
    const root = node.closest(".eh-shell");
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        if (loadingRef.current || !hasMoreRef.current || lockRef.current) return;
        lockRef.current = true;
        void loadRandom(true, randomGenRef.current);
      },
      { root: root instanceof HTMLElement ? root : null, rootMargin: "480px 0px" },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [randomMode, hasMore, galleries.length, loading, loadRandom, reader]);

  const blockUi = loading && (!randomMode || galleries.length === 0);
  const poolLast = catalogLastPage ?? RANDOM_PAGE_FALLBACK_MAX;
  const poolSize = poolLast + 1;
  const randomPoolDone = !hasMore && catalogLastPage != null && usedPageCount >= poolSize;
  const catalogPagesLabel = catalogLastPage == null ? "页数读取中" : `全库 ${catalogLastPage + 1} 页`;

  return (
    <div className="eh-shell">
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
              setPage(0);
              setRandomMode(true);
            }}
          >
            随机显示
          </button>
          <button
            type="button"
            className={!randomMode ? "is-active" : ""}
            aria-pressed={!randomMode}
            title="退出随机，按时间顺序翻页"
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
              void loadSequential();
            }}
          >
            {loading ? "加载中…" : "刷新"}
          </button>
          <button
            type="button"
            className={panel === "history" ? "is-active" : ""}
            aria-pressed={panel === "history"}
            onClick={() => setPanel((p) => (p === "history" ? null : "history"))}
          >
            历史{history.length ? ` (${history.length})` : ""}
          </button>
          <button
            type="button"
            className={panel === "favorites" ? "is-active" : ""}
            aria-pressed={panel === "favorites"}
            onClick={() => setPanel((p) => (p === "favorites" ? null : "favorites"))}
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
          {randomMode ? null : (
            <button type="button" disabled={loading || page <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
              上一页
            </button>
          )}
          <span className="eh-muted">
            {randomMode
              ? `随机显示 · ${catalogPagesLabel} · 最近第 ${lastDrawnPage == null ? "—" : lastDrawnPage + 1} 页 · 已抽 ${usedPageCount} 个不同页 · 已加载 ${galleries.length} 条${
                  hasMore ? "" : randomPoolDone ? " · 页已抽完" : " · 暂无更多，可刷新再抽"
                }`
              : `按时间 · 第 ${page + 1} 页 · ${galleries.length} 条${search.trim() ? ` · 搜索「${search.trim()}」` : ""}`}
          </span>
          {randomMode ? null : (
            <button type="button" disabled={loading || galleries.length === 0} onClick={() => setPage((p) => p + 1)}>
              下一页
            </button>
          )}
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

      {panel ? (
        <section className="eh-panel" aria-label={panel === "history" ? "历史记录" : "收藏列表"}>
          <div className="eh-panel-head">
            <strong>{panel === "history" ? "历史记录" : "收藏"}</strong>
            <span className="eh-muted">
              {panel === "history"
                ? `最近 ${history.length} 条（最多 ${HISTORY_CAP}）`
                : `${favorites.length} 条`}
            </span>
            <button type="button" className="eh-panel-close" onClick={() => setPanel(null)}>
              关闭
            </button>
          </div>
          {(panel === "history" ? history : favorites).length === 0 ? (
            <p className="eh-empty">{panel === "history" ? "暂无历史" : "暂无收藏"}</p>
          ) : (
            <div className="eh-panel-list">
              {(panel === "history" ? history : favorites).map((item) => {
                const fav = isFavorite(favorites, item);
                return (
                  <div key={`${panel}-${item.gid}-${item.token}`} className="eh-panel-row">
                    <button
                      type="button"
                      className="eh-panel-item"
                      onClick={() => openSaved(item)}
                      title={item.title}
                    >
                      <div className="eh-panel-thumb">
                        {item.thumb ? (
                          <img src={thumbSrc(item.thumb)} alt="" loading="lazy" referrerPolicy="no-referrer" />
                        ) : (
                          <span>无图</span>
                        )}
                      </div>
                      <div className="eh-panel-body">
                        <strong className="eh-panel-title">{item.title || `${item.gid}/${item.token}`}</strong>
                        <div className="eh-panel-meta">
                          <span className="eh-rating">{starsLabel(item.rating)}</span>
                          {panel === "history" && item.openedAt ? (
                            <span className="eh-muted">{formatOpenedAt(item.openedAt)}</span>
                          ) : null}
                          {panel === "favorites" && item.savedAt ? (
                            <span className="eh-muted">{formatOpenedAt(item.savedAt)}</span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      className={`eh-fav-btn${fav ? " is-active" : ""}`}
                      aria-pressed={fav}
                      title={fav ? "取消收藏" : "加入收藏"}
                      onClick={() => handleToggleFavorite(item)}
                    >
                      {fav ? "★" : "☆"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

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
                    <img className="eh-thumb" src={thumbSrc(g.thumb)} alt="" loading="lazy" referrerPolicy="no-referrer" />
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
      {randomMode && galleries.length > 0 ? (
        <div ref={sentinelRef} className="eh-sentinel" aria-hidden="true" />
      ) : null}
      {randomMode && galleries.length > 0 ? (
        <p className="eh-more">{loading ? "加载更多…" : hasMore ? "" : randomPoolDone ? "页已抽完" : "暂无更多"}</p>
      ) : null}
      {!loading && !galleries.length && !error ? (
        <p className="eh-empty">暂无画廊</p>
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
