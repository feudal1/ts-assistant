(() => {
  const HISTORY_KEY = "ehentai.history.v1";
  const FAVORITES_KEY = "ehentai.favorites.v1";
  const MIN_RATING_KEY = "ehentai.minRating.v1";
  const HISTORY_CAP = 100;
  const CONTENT_KIND = "doujinshi";

  function readMinRating() {
    try {
      const raw = localStorage.getItem(MIN_RATING_KEY);
      if (raw === null) return 5;
      if (raw === "" || raw === "null") return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : 5;
    } catch {
      return 5;
    }
  }
  function persistMinRating(v) {
    try {
      localStorage.setItem(MIN_RATING_KEY, v == null ? "null" : String(v));
    } catch { /* ignore */ }
  }

  const CHINESE_KEY = "ehentai.direct.chinese.v1";
  function readChineseOnly() {
    try {
      const raw = localStorage.getItem(CHINESE_KEY);
      return raw === "1" || raw === "true";
    } catch {
      return false;
    }
  }
  function persistChineseOnly(v) {
    try {
      localStorage.setItem(CHINESE_KEY, v ? "1" : "0");
    } catch { /* ignore */ }
  }

  const SOURCE_KEY = "ehentai.direct.source.v1";
  function normalizeSource(v) {
    const s = String(v || "").toLowerCase();
    return s === "ex" || s === "exhentai" ? "ex" : "eh";
  }
  function readSource() {
    try {
      return normalizeSource(localStorage.getItem(SOURCE_KEY));
    } catch {
      return "eh";
    }
  }
  function persistSource(v) {
    try {
      localStorage.setItem(SOURCE_KEY, normalizeSource(v));
    } catch { /* ignore */ }
  }
  function gallerySource(g) {
    if (g && g.source) return normalizeSource(g.source);
    const url = g && g.url ? String(g.url) : "";
    if (/exhentai\.org/i.test(url)) return "ex";
    if (/e-hentai\.org/i.test(url)) return "eh";
    return state && state.source ? normalizeSource(state.source) : "eh";
  }
  function galleryHost(source) {
    return normalizeSource(source) === "ex" ? "https://exhentai.org" : "https://e-hentai.org";
  }
  function galleryOriginUrl(g) {
    const url = g && g.url ? String(g.url) : "";
    if (/^https?:\/\/(?:www\.)?(?:exhentai|e-hentai)\.org\/g\//i.test(url)) return url;
    const gid = g && (g.gid || g.id);
    const token = g && g.token;
    if (!gid || !token) return "";
    return `${galleryHost(gallerySource(g))}/g/${gid}/${token}/`;
  }

  const CATEGORY_KEY = "ehentai.direct.category.v1";
  const CATEGORIES = [
    { id: "doujinshi", label: "同人", official: "Doujinshi" },
    { id: "manga", label: "漫画", official: "Manga" },
    { id: "artistcg", label: "画师CG", official: "Artist CG" },
    { id: "gamecg", label: "游戏CG", official: "Game CG" },
    { id: "western", label: "西方", official: "Western" },
    { id: "non-h", label: "非H", official: "Non-H" },
    { id: "imageset", label: "图集", official: "Image Set" },
    { id: "cosplay", label: "Cosplay", official: "Cosplay" },
    { id: "asianporn", label: "亚洲", official: "Asian Porn" },
    { id: "misc", label: "Misc", official: "Misc" },
  ];
  const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));
  function normalizeCategory(v) {
    let s = String(v || "").toLowerCase().trim();
    s = s.replace(/[\s_]+/g, "-");
    const aliases = {
      "artist-cg": "artistcg",
      "game-cg": "gamecg",
      "image-set": "imageset",
      asian: "asianporn",
      "asian-porn": "asianporn",
      nonh: "non-h",
      "non_h": "non-h",
    };
    if (aliases[s]) s = aliases[s];
    return CATEGORY_IDS.has(s) ? s : "doujinshi";
  }
  function readCategory() {
    try { return normalizeCategory(localStorage.getItem(CATEGORY_KEY)); }
    catch { return "doujinshi"; }
  }
  function persistCategory(v) {
    try { localStorage.setItem(CATEGORY_KEY, normalizeCategory(v)); } catch { /* ignore */ }
  }
  function categoryInfo(id) {
    const want = normalizeCategory(id);
    return CATEGORIES.find((c) => c.id === want) || CATEGORIES[0];
  }
  function categoryLabel(id) {
    const c = categoryInfo(id == null ? (state && state.category) : id);
    return c.official;
  }

  const FILTERS_KEY = "eh.contentFilters.v1";
  const MAX_CUSTOM_TERM_LEN = 80;
  const MAX_CUSTOM_TERMS = 30;

  function sanitizeCustomTerm(raw) {
    let s = String(raw || "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
    s = s.replace(/\s+/g, " ");
    if (!s) return null;
    if (s.length > MAX_CUSTOM_TERM_LEN) s = s.slice(0, MAX_CUSTOM_TERM_LEN).trim();
    if (!s) return null;
    if (/^[-:."']+$/.test(s)) return null;
    return s;
  }
  function sanitizeCustomTerms(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const item of list) {
      if (out.length >= MAX_CUSTOM_TERMS) break;
      const term = sanitizeCustomTerm(typeof item === "string" ? item : String(item ?? ""));
      if (!term) continue;
      const key = term.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(term);
    }
    return out;
  }
  function normalizeContentFilters(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    return {
      excludeAi: src.excludeAi === true,
      excludeGay: src.excludeGay !== false,
      custom: sanitizeCustomTerms(src.custom),
    };
  }
  function readContentFilters() {
    try {
      const raw = localStorage.getItem(FILTERS_KEY);
      if (!raw) return { excludeAi: false, excludeGay: true, custom: [] };
      return normalizeContentFilters(JSON.parse(raw));
    } catch {
      return { excludeAi: false, excludeGay: true, custom: [] };
    }
  }
  function persistContentFilters(filters) {
    const next = normalizeContentFilters(filters);
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify(next));
    } catch { /* ignore quota / private mode */ }
    return next;
  }
  function addCustomExclude(filters, raw) {
    const term = sanitizeCustomTerm(raw);
    if (!term) return null;
    if (filters.custom.some((t) => t.toLowerCase() === term.toLowerCase())) return null;
    if (filters.custom.length >= MAX_CUSTOM_TERMS) return null;
    return normalizeContentFilters({ ...filters, custom: [...filters.custom, term] });
  }
  function removeCustomExclude(filters, term) {
    const key = String(term || "").toLowerCase();
    return normalizeContentFilters({
      ...filters,
      custom: filters.custom.filter((t) => t.toLowerCase() !== key),
    });
  }
  function contentFilterSummary(filters) {
    const parts = [];
    parts.push("仅 " + categoryLabel());
    if (filters.excludeAi && filters.excludeGay) parts.push("已排除 AI Generated / Gay（yaoi）");
    else if (filters.excludeAi) parts.push("已排除 AI Generated");
    else if (filters.excludeGay) parts.push("已排除 Gay（yaoi）");
    if (filters.custom.length) parts.push(`已排除 ${filters.custom.length} 项自定义`);
    if (state.chineseOnly) parts.push("仅中文翻译");
    parts.push(state.source === "ex" ? "图源 ExHentai" : "图源 E-Hentai");
    parts.push("已过滤疑似未成年标签");
    return `用本地网络打开，不经过组网。${parts.join(" · ")}。图片来自原站。`;
  }
  function emptyHint(filters) {
    const head = "仅 " + categoryLabel();
    const excl = [];
    if (filters.excludeAi) excl.push("AI");
    if (filters.excludeGay) excl.push("Gay");
    if (filters.custom.length) excl.push(`${filters.custom.length} 项自定义`);
    if (CONTENT_KIND === "manga") excl.push("疑似未成年标签");
    const zh = state.chineseOnly ? "，仅中文翻译" : "";
    const src = state.source === "ex" ? "，ExHentai" : "";
    if (!excl.length) return `没有匹配的画廊（${head}${zh}${src}）`;
    return `没有匹配的画廊（${head}，已排除 ${excl.join(" / ")}${zh}${src}）`;
  }
  function compactFilterSummary(filters) {
    if (filters.excludeAi || filters.excludeGay || filters.custom.length) {
      return [
        filters.excludeAi ? "AI" : null,
        filters.excludeGay ? "Gay / yaoi / bara" : null,
        filters.custom.length ? `${filters.custom.length} 项自定义` : null,
      ].filter(Boolean).join(" · ");
    }
    return "未额外排除内容";
  }

  const state = {
    search: "",
    minRating: readMinRating(),
    chineseOnly: readChineseOnly(),
    source: readSource(),
    category: readCategory(),
    contentFilters: { excludeAi: false, excludeGay: true, custom: [] },
    next: "",
    loading: false,
    hasMore: true,
    failUntil: 0,
    items: [],
    view: "list",
    readerPushed: false,
    randomJump: false,
  };
  const seen = new Set();

  const $ = (id) => document.getElementById(id);
  const gridEl = $("grid");
  const statusEl = $("status");
  const errorEl = $("error");
  const qEl = $("q");
  const moreEl = $("more");
  const listView = $("listView");
  const savedView = $("savedView");
  const savedGrid = $("savedGrid");
  const savedTitle = $("savedTitle");
  const savedMeta = $("savedMeta");
  const historyBtn = $("historyBtn");
  const readerEl = $("reader");
  const readerTitle = $("readerTitle");
  const readerPages = $("readerPages");
  const readerTags = $("readerTags");
  const readerOrigin = $("readerOrigin");
  const readerMeta = $("readerMeta");
  const readerAuthors = $("readerAuthors");
  const sentinel = $("sentinel");
  const starsEl = $("stars");
  const catsEl = $("cats");
  const chineseBtn = $("chineseBtn");
  const exSourceBtn = $("exSourceBtn");
  const randomBtn = $("randomBtn");


  function authorOnlyTags(tags) {
    return (Array.isArray(tags) ? tags : []).map((t) => String(t)).filter((t) => /^(artist|group)\s*:/i.test(t.trim()));
  }
  function parseEhTag(raw) {
    const m = /^([a-z0-9][a-z0-9_]*)\s*:\s*(.+)$/i.exec(String(raw || "").trim());
    if (!m) return null;
    const namespace = m[1].toLowerCase();
    const name = m[2].trim().replace(/^["']+|["']+$/g, "");
    if (!name) return null;
    const query = `${namespace}:"${name.replace(/"/g, "")}"$`;
    return { namespace, name, query };
  }
  const TAG_NS_ORDER = ["reclass", "language", "parody", "character", "group", "artist", "cosplayer", "male", "female", "mixed", "other"];
  function authorTagsFrom(tags) {
    const out = [];
    const seen = new Set();
    const list = Array.isArray(tags) ? tags : [];
    const ordered = [
      ...list.filter((t) => /^artist\s*:/i.test(String(t || ""))),
      ...list.filter((t) => /^group\s*:/i.test(String(t || ""))),
    ];
    for (const raw of ordered) {
      const parsed = parseEhTag(raw);
      if (!parsed || (parsed.namespace !== "artist" && parsed.namespace !== "group")) continue;
      const key = parsed.query.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(parsed);
    }
    return out.slice(0, 4);
  }
  function groupedGalleryTags(tags) {
    const groups = new Map();
    const seen = new Set();
    for (const raw of Array.isArray(tags) ? tags : []) {
      const parsed = parseEhTag(raw);
      if (!parsed) continue;
      const key = parsed.query.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (!groups.has(parsed.namespace)) groups.set(parsed.namespace, []);
      groups.get(parsed.namespace).push(parsed);
    }
    const order = [...TAG_NS_ORDER, ...[...groups.keys()].filter((ns) => !TAG_NS_ORDER.includes(ns)).sort()];
    return order.filter((ns) => groups.has(ns)).map((ns) => ({ namespace: ns, tags: groups.get(ns) }));
  }
  function authorButtonsEl(tags) {
    const authors = authorTagsFrom(tags);
    if (!authors.length) return null;
    const row = document.createElement("div");
    row.className = "eh-author-row";
    authors.forEach((a) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "eh-author-tag";
      b.title = `按标签搜索 ${a.query}`;
      b.setAttribute("aria-label", `按标签搜索 ${a.namespace === "group" ? "社团" : "作者"} ${a.name}`);
      b.textContent = a.namespace === "group" ? "♣" : "✎";
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        searchByAuthor(a.query);
      });
      row.appendChild(b);
    });
    return row;
  }
  function renderReaderAuthors(tags) {
    readerAuthors.innerHTML = "";
    const row = authorButtonsEl(tags);
    if (!row) return;
    [...row.children].forEach((child) => readerAuthors.appendChild(child));
  }
  function renderReaderTags(tags, g) {
    if (!readerTags) return;
    readerTags.innerHTML = "";
    const gallery = g || readerGallery;
    const groups = groupedGalleryTags(tags);
    const head = document.createElement("div");
    head.className = "reader-tags-head";
    const heading = document.createElement("div");
    heading.className = "reader-tags-heading";
    heading.textContent = "标签";
    head.appendChild(heading);
    if (gallery && (gallery.id || gallery.gid) && gallery.token) {
      const fav = document.createElement("button");
      fav.type = "button";
      fav.className = "fav-btn reader-fav-btn";
      fav.setAttribute("data-key", itemKey(gallery));
      fav.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleFavorite(gallery);
      });
      head.appendChild(fav);
    }
    readerTags.appendChild(head);
    if (!groups.length) {
      readerTags.hidden = false;
      refreshStars();
      return;
    }
    groups.forEach((group) => {
      const row = document.createElement("div");
      row.className = "reader-tag-ns";
      const label = document.createElement("div");
      label.className = "reader-tag-ns-label";
      label.textContent = group.namespace;
      row.appendChild(label);
      const chips = document.createElement("div");
      chips.className = "reader-tag-ns-tags";
      group.tags.forEach((tag) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "reader-tag-chip";
        b.textContent = tag.name;
        b.title = `搜索 ${tag.query}`;
        b.setAttribute("aria-label", `搜索标签 ${tag.namespace}:${tag.name}`);
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          searchByTag(tag.query);
        });
        chips.appendChild(b);
      });
      row.appendChild(chips);
      readerTags.appendChild(row);
    });
    readerTags.hidden = false;
    refreshStars();
  }
  function searchByTag(query) {
    const q = String(query || "").trim();
    if (!q) return;
    if (!readerEl.hidden) hideReader();
    state.readerPushed = false;
    try {
      const base = window.history.state && typeof window.history.state === "object" ? { ...window.history.state } : {};
      delete base.ehReader;
      delete base.ehView;
      window.history.replaceState(base, "", `${location.pathname}${location.search}`);
    } catch { /* ignore */ }
    showList();
    qEl.value = q;
    state.search = q;
    resetAndLoad();
  }
  function searchByAuthor(query) {
    searchByTag(query);
  }

  function itemKey(g) {
    return `${g.gid || g.id}:${g.token}`;
  }

  function loadJson(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  function saveJson(key, items) {
    try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* ignore */ }
  }
  function isSaved(x) {
    return x && (x.gid || x.id) && x.token;
  }
  function readHistory() {
    return loadJson(HISTORY_KEY).filter(isSaved).sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0)).slice(0, HISTORY_CAP);
  }
  function readFavorites() {
    return loadJson(FAVORITES_KEY).filter(isSaved).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  }
  function isFavorite(g) {
    const k = itemKey(g);
    return readFavorites().some((x) => itemKey(x) === k);
  }
  function toSaved(g) {
    const item = {
      gid: g.gid || g.id,
      id: g.gid || g.id,
      token: g.token,
      title: g.title || "",
      thumb: g.thumb || "",
      source: gallerySource(g),
      url: galleryOriginUrl(g),
      pages: g.pages ?? g.fileCount ?? null,
      posted: g.posted || "",
    };
    const known = authorOnlyTags(g.tags);
    if (g.tags && g.tags.length) item.tags = known;
    return item;
  }
  function pushHistory(g) {
    const next = toSaved(g);
    next.openedAt = Date.now();
    const list = [next, ...readHistory().filter((x) => itemKey(x) !== itemKey(next))].slice(0, HISTORY_CAP);
    saveJson(HISTORY_KEY, list);
    updateSavedButtons();
    return list;
  }
  function toggleFavorite(g) {
    const prev = readFavorites();
    const k = itemKey(g);
    const exists = prev.some((x) => itemKey(x) === k);
    const list = exists
      ? prev.filter((x) => itemKey(x) !== k)
      : [{ ...toSaved(g), savedAt: Date.now() }, ...prev];
    saveJson(FAVORITES_KEY, list);
    updateSavedButtons();
    if (state.view === "favorites" || state.view === "history") renderSaved(state.view);
    refreshStars();
    return list;
  }


  function markPageTabs(which) {
    const homeTab = $("homeTab");
    const favTab = $("favTab");
    const onHome = which === "home" || which === "list";
    const onFav = which === "fav" || which === "favorites";
    if (homeTab) {
      homeTab.classList.toggle("is-active", onHome);
      homeTab.setAttribute("aria-selected", onHome ? "true" : "false");
    }
    if (favTab) {
      favTab.classList.toggle("is-active", onFav);
      favTab.setAttribute("aria-selected", onFav ? "true" : "false");
    }
    const back = $("backListBtn");
    if (back) back.hidden = onFav;
  }
  function updateFavTabCount() {
    const favTab = $("favTab");
    if (!favTab) return;
    let n = 0;
    try { n = readFavorites().length; } catch { n = 0; }
    favTab.textContent = n ? `收藏 (${n})` : "收藏";
  }
  function updateSavedButtons() {
    const h = readHistory().length;
    const f = readFavorites().length;
    historyBtn.textContent = h ? `历史 (${h})` : "历史";
    historyBtn.classList.toggle("is-active", state.view === "history");
    updateFavTabCount();
    if (state.view === "favorites") markPageTabs("fav");
    else if (state.view === "history") markPageTabs("history");
    else markPageTabs("home");
  }

  function refreshStars() {
    document.querySelectorAll(".fav-btn").forEach((btn) => {
      const k = btn.getAttribute("data-key");
      const [gid, token] = (k || "").split(":");
      const on = isFavorite({ gid, token });
      const reader = btn.classList.contains("reader-fav-btn");
      btn.textContent = reader ? (on ? "★ 已收藏" : "☆ 收藏") : (on ? "★" : "☆");
      btn.classList.toggle("is-active", on);
      btn.title = on ? "取消收藏" : "加入收藏";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.setAttribute("aria-label", on ? "取消收藏" : "加入收藏");
    });
  }

  function markStars() {
    [...starsEl.querySelectorAll("button")].forEach((b) => {
      const raw = b.getAttribute("data-rating");
      const val = raw === "" || raw == null ? null : Number(raw);
      const cur = state.minRating;
      b.classList.toggle("is-active", val === cur || (val == null && cur == null));
    });
  }

  function markCategory() {
    if (!catsEl) return;
    const cur = normalizeCategory(state.category);
    [...catsEl.querySelectorAll("button[data-cat]")].forEach((b) => {
      const on = normalizeCategory(b.getAttribute("data-cat")) === cur;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function markChinese() {
    if (!chineseBtn) return;
    chineseBtn.classList.toggle("is-active", state.chineseOnly);
    chineseBtn.setAttribute("aria-pressed", state.chineseOnly ? "true" : "false");
    chineseBtn.title = state.chineseOnly ? "关闭中文筛选（显示全部语言）" : "只显示中文翻译";
  }

  function markSource() {
    if (!exSourceBtn) return;
    const on = state.source === "ex";
    exSourceBtn.classList.toggle("is-active", on);
    exSourceBtn.setAttribute("aria-pressed", on ? "true" : "false");
    exSourceBtn.title = on ? "切回 E-Hentai 图源" : "切换到 ExHentai 图源";
  }

  function apiUrl(params) {
    const u = new URL("api.php", window.location.href);
    const merged = { source: state.source || "eh", ...(params || {}) };
    Object.entries(merged).forEach(([k, v]) => {
      if (k === "exclude" && Array.isArray(v)) {
        v.forEach((term) => {
          if (term) u.searchParams.append("exclude", String(term));
        });
        return;
      }
      if (v !== undefined && v !== null && String(v) !== "") u.searchParams.set(k, String(v));
    });
    return u.toString();
  }

  function thumbSrc(url) {
    if (!url) return "";
    // Always same-origin proxy. s.exhentai.org 403s without an EH/EX Referer,
    // and a page Referer from this site is also rejected.
    return apiUrl({ action: "thumb", u: url });
  }
  function thumbFallback(url) {
    if (!url) return "";
    return apiUrl({ action: "img", u: url });
  }

  function statusText() {
    const q = state.search ? ` · 搜索「${state.search}」` : "";
    const star = state.minRating != null ? ` · ≥ ${state.minRating}★` : " · 不限星级";
    const zh = state.chineseOnly ? " · 仅中文" : "";
    const src = state.source === "ex" ? " · ExHentai" : " · E-Hentai";
    const rnd = state.randomJump ? " · 随机位置" : " · 按时间";
    const cat = " · " + categoryLabel();
    const tail = state.loading ? " · 加载中…" : state.hasMore ? "" : " · 已全部加载";
    return `${rnd} · 已加载 ${state.items.length} 条${cat}${star}${zh}${src}${q}${tail}`;
  }


  function updateIntro() {
    const el = $("intro");
    if (el) el.textContent = contentFilterSummary(state.contentFilters);
  }

  function renderFilterChips() {
    const chips = $("filterChips");
    const empty = $("filterEmpty");
    if (!chips || !empty) return;
    chips.innerHTML = "";
    const list = state.contentFilters.custom;
    if (!list.length) {
      chips.hidden = true;
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    chips.hidden = false;
    list.forEach((term) => {
      const li = document.createElement("li");
      li.className = "eh-filter-chip";
      const span = document.createElement("span");
      span.textContent = term;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", `移除 ${term}`);
      btn.textContent = "×";
      btn.disabled = state.loading;
      btn.addEventListener("click", () => {
        applyContentFilters(removeCustomExclude(state.contentFilters, term));
      });
      li.appendChild(span);
      li.appendChild(btn);
      chips.appendChild(li);
    });
  }

  function renderFilterPanel() {
    const f = state.contentFilters;
    const ai = $("filterAi");
    const gay = $("filterGay");
    if (ai) ai.checked = f.excludeAi;
    if (gay) gay.checked = f.excludeGay;
    const summary = $("filterSummary");
    const panel = $("eh-filter-panel");
    const open = panel && !panel.hidden;
    if (summary) {
      summary.hidden = Boolean(open);
      if (!open) summary.textContent = compactFilterSummary(f);
    }
    renderFilterChips();
  }

  function setFilterDisabled(disabled) {
    ["filterAi", "filterGay", "filterAddInput", "filterAddBtn"].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = disabled;
    });
    document.querySelectorAll("#filterChips button").forEach((b) => { b.disabled = disabled; });
  }

  function applyContentFilters(next) {
    state.contentFilters = persistContentFilters(next);
    renderFilterPanel();
    updateIntro();
    leaveSaved();
    resetAndLoad();
  }

  function bindFilterPanel() {
    const btn = $("filterBtn");
    const panel = $("eh-filter-panel");
    if (btn && panel) {
      btn.addEventListener("click", () => {
        const open = panel.hidden;
        panel.hidden = !open;
        btn.classList.toggle("is-active", open);
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        renderFilterPanel();
      });
    }
    const ai = $("filterAi");
    const gay = $("filterGay");
    if (ai) {
      ai.addEventListener("change", () => {
        applyContentFilters(normalizeContentFilters({ ...state.contentFilters, excludeAi: ai.checked }));
      });
    }
    if (gay) {
      gay.addEventListener("change", () => {
        applyContentFilters(normalizeContentFilters({ ...state.contentFilters, excludeGay: gay.checked }));
      });
    }
    const form = $("filterAddForm");
    const input = $("filterAddInput");
    const hint = $("filterHint");
    if (form && input) {
      input.addEventListener("input", () => {
        if (hint && !hint.hidden) {
          hint.hidden = true;
          hint.textContent = "";
        }
      });
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const next = addCustomExclude(state.contentFilters, input.value);
        if (!next) {
          const term = sanitizeCustomTerm(input.value);
          let msg = "请输入标签或关键词";
          if (term && state.contentFilters.custom.some((t) => t.toLowerCase() === term.toLowerCase())) msg = "已在排除列表中";
          else if (term && state.contentFilters.custom.length >= MAX_CUSTOM_TERMS) msg = `最多 ${MAX_CUSTOM_TERMS} 项`;
          if (hint) {
            hint.textContent = msg;
            hint.hidden = false;
          }
          return;
        }
        input.value = "";
        if (hint) {
          hint.textContent = "";
          hint.hidden = true;
        }
        applyContentFilters(next);
      });
    }
    renderFilterPanel();
    updateIntro();
  }

  function cardEl(g, { inSaved } = {}) {
    const wrap = document.createElement("div");
    wrap.className = "card-wrap";
    wrap.dataset.key = itemKey(g);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "card";
    btn.title = g.title || "";
    const tw = document.createElement("div");
    tw.className = "thumb-wrap";
    if (g.thumb) {
      const img = document.createElement("img");
      img.className = "thumb";
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      img.src = thumbSrc(g.thumb);
      img.addEventListener("error", () => {
        const fb = thumbFallback(g.thumb);
        if (fb && img.src !== fb && !img.dataset.fb) {
          img.dataset.fb = "1";
          img.src = fb;
        }
      }, { once: true });
      tw.appendChild(img);
    } else {
      const empty = document.createElement("div");
      empty.className = "thumb-empty";
      empty.textContent = "无封面";
      tw.appendChild(empty);
    }
    const meta = document.createElement("div");
    meta.className = "meta";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = g.title || "";
    meta.appendChild(title);
    const sub = document.createElement("div");
    sub.className = "sub";
    const bits = [];
    if (g.pages) bits.push(`${g.pages} 页`);
    if (g.rating) bits.push(`${g.rating}★`);
    if (g.posted) bits.push(g.posted);
    sub.textContent = bits.join(" · ");
    if (bits.length) meta.appendChild(sub);
    btn.appendChild(tw);
    btn.appendChild(meta);
    btn.addEventListener("click", () => openGallery(g));
    const actions = document.createElement("div");
    actions.className = "card-actions";
    const fav = document.createElement("button");
    fav.type = "button";
    fav.className = "fav-btn";
    fav.dataset.key = itemKey(g);
    fav.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFavorite(g);
    });
    actions.appendChild(fav);
    const authors = authorButtonsEl(g.tags);
    if (authors) actions.appendChild(authors);
    wrap.appendChild(btn);
    wrap.appendChild(actions);
    return wrap;
  }

  async function loadList({ append = false, random = false } = {}) {
    if (state.loading) return;
    if (append && !state.hasMore) return;
    if (append && Date.now() < state.failUntil) return;
    state.loading = true;
    setFilterDisabled(true);
    errorEl.textContent = "";
    if (!append) {
      state.next = "";
      state.items = [];
      seen.clear();
      state.hasMore = true;
      state.randomJump = false;
      gridEl.innerHTML = "";
      moreEl.textContent = "加载中…";
      window.scrollTo({ top: 0, behavior: "auto" });
    } else {
      moreEl.textContent = "加载更多…";
    }
    markStars();
    markChinese();
    markSource();
    markCategory();
    try {
      const filters = state.contentFilters;
      const params = {
        action: "list",
        search: state.search,
        excludeAi: filters.excludeAi ? "1" : "0",
        excludeGay: filters.excludeGay ? "1" : "0",
        chinese: state.chineseOnly ? "1" : "0",
        source: state.source || "eh",
        category: state.category || "doujinshi",
        exclude: filters.custom,
      };
      if (state.minRating != null) params.minRating = state.minRating;
      if (random && !append) params.random = "1";
      if (append && state.next) params.next = state.next;
      const data = await (await fetch(apiUrl(params))).json();
      if (!data.ok) throw new Error(data.error || "加载失败");
      const list = data.galleries || [];
      const fresh = [];
      list.forEach((g) => {
        if (!g || !(g.gid || g.id) || !g.token) return;
        const k = itemKey(g);
        if (seen.has(k)) return;
        seen.add(k);
        fresh.push(g);
      });
      state.items.push(...fresh);
      if (!append) gridEl.innerHTML = "";
      else {
        const empty = gridEl.querySelector(".empty");
        if (empty) empty.remove();
      }
      if (fresh.length) {
        const frag = document.createDocumentFragment();
        fresh.forEach((g) => frag.appendChild(cardEl(g)));
        gridEl.appendChild(frag);
        refreshStars();
      }
      state.next = data.next || "";
      state.hasMore = Boolean(data.hasMore && state.next);
      if (!append) state.randomJump = Boolean(random && data.jump);
      if (!state.items.length) {
        gridEl.innerHTML = `<p class="empty">${emptyHint(state.contentFilters)}</p>`;
      }
      statusEl.textContent = statusText();
      moreEl.textContent = state.hasMore ? "" : (state.items.length ? "已全部加载" : "");
    } catch (err) {
      errorEl.textContent = err && err.message ? err.message : String(err);
      statusEl.textContent = "加载失败";
      moreEl.textContent = append ? "加载失败，稍后再滑可重试" : "";
      if (!append) state.hasMore = false;
      else state.failUntil = Date.now() + 2000;
    } finally {
      state.loading = false;
      setFilterDisabled(false);
      statusEl.textContent = statusText();
    }
  }

  function resetAndLoad() {
    return loadList({ append: false });
  }

  const READER_CACHE_MAX_GALLERIES = 6;
  const READER_CACHE_MAX_BYTES = 200 * 1024 * 1024;
  const READER_META_SS_KEY = "ehentai.direct.readerMeta.v1";
  const IMAGE_FETCH_CONCURRENCY = 4;
  const readerCache = new Map();
  let readerCacheBytes = 0;
  let readerCacheProtectedKey = null;
  let readerObjectUrls = [];
  let readerOpenKey = null;
  let readerGallery = null;
  let readerEpoch = 0;
  const readerFillInflight = new Map();

  function readerCacheKey(gid, token, source) {
    return `${normalizeSource(source)}-${gid}-${token}`;
  }

  function revokeReaderObjectUrls() {
    for (const u of readerObjectUrls) {
      try { URL.revokeObjectURL(u); } catch { /* ignore */ }
    }
    readerObjectUrls = [];
  }

  function touchReaderCache(entry) {
    entry.lastAccess = Date.now();
    readerCache.delete(entry.key);
    readerCache.set(entry.key, entry);
  }

  function evictReaderCache() {
    while (readerCache.size > READER_CACHE_MAX_GALLERIES || readerCacheBytes > READER_CACHE_MAX_BYTES) {
      let oldest = null;
      for (const e of readerCache.values()) {
        if (e.key === readerCacheProtectedKey) continue;
        if (!oldest || e.lastAccess < oldest.lastAccess) oldest = e;
      }
      if (!oldest) break;
      readerCacheBytes -= oldest.bytes;
      readerCache.delete(oldest.key);
    }
  }

  function getReaderCache(gid, token, source) {
    const e = readerCache.get(readerCacheKey(gid, token, source));
    if (!e) return null;
    touchReaderCache(e);
    return e;
  }

  function isGalleryFullyCached(gid, token, source) {
    const e = getReaderCache(gid, token, source);
    return Boolean(e && e.meta.pages.length > 0 && e.images.size >= e.meta.pages.length);
  }

  function persistReaderMeta(key, meta) {
    try {
      const raw = sessionStorage.getItem(READER_META_SS_KEY);
      const all = raw ? JSON.parse(raw) : {};
      all[key] = meta;
      const keys = Object.keys(all);
      if (keys.length > 40) {
        for (const k of keys.slice(0, keys.length - 40)) delete all[k];
      }
      sessionStorage.setItem(READER_META_SS_KEY, JSON.stringify(all));
    } catch { /* quota */ }
  }

  function compactReaderMeta(meta) {
    return {
      title: meta.title || "",
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      fileCount: meta.fileCount ?? null,
      url: meta.url || "",
      truncated: Boolean(meta.truncated),
      pages: (meta.pages || []).map((im) => ({
        index: im.index,
        viewPath: im.viewPath,
      })),
    };
  }

  function putReaderMeta(gid, token, meta, source) {
    const key = readerCacheKey(gid, token, source);
    const stored = compactReaderMeta(meta);
    let e = readerCache.get(key);
    if (!e) {
      e = { key, meta: stored, images: new Map(), bytes: 0, lastAccess: Date.now() };
      readerCache.set(key, e);
    } else {
      e.meta = stored;
      touchReaderCache(e);
    }
    persistReaderMeta(key, stored);
    evictReaderCache();
    return e;
  }

  function getReaderMetaFromSession(gid, token, source) {
    try {
      const raw = sessionStorage.getItem(READER_META_SS_KEY);
      if (!raw) return null;
      const all = JSON.parse(raw);
      const meta = all[readerCacheKey(gid, token, source)];
      if (!meta || !Array.isArray(meta.pages) || !meta.pages.length) return null;
      return compactReaderMeta(meta);
    } catch {
      return null;
    }
  }

  function putReaderImage(gid, token, index, blob, source) {
    const key = readerCacheKey(gid, token, source);
    let e = readerCache.get(key);
    if (!e) {
      e = {
        key,
        meta: { title: "", tags: [], fileCount: null, url: "", truncated: false, pages: [] },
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

  async function fetchReaderImageBlob(src) {
    // Same-origin is required: InfinityFree's __test cookie must be sent.
    // credentials: "omit" gets the JS challenge HTML instead of the image.
    const res = await fetch(src, { credentials: "same-origin" });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || ct.includes("application/json") || ct.includes("text/html")) {
      throw new Error(`bad image ${res.status}`);
    }
    const blob = await res.blob();
    if (!blob.size) throw new Error("empty image");
    return blob;
  }

  function applyBlobToOpenReader(key, index, blob) {
    if (readerOpenKey !== key || readerEl.hidden) return;
    const img = readerPages.querySelector(`img[data-page="${index}"]`);
    if (!img) return;
    if (img.src && img.src.startsWith("blob:")) {
      try { URL.revokeObjectURL(img.src); } catch { /* ignore */ }
      readerObjectUrls = readerObjectUrls.filter((u) => u !== img.src);
    }
    const url = URL.createObjectURL(blob);
    readerObjectUrls.push(url);
    img.src = url;
  }

  function renderReaderPages(pages, imagesMap, key) {
    revokeReaderObjectUrls();
    const frag = document.createDocumentFragment();
    pages.forEach((im) => {
      const fig = document.createElement("figure");
      fig.className = "reader-page";
      const img = document.createElement("img");
      img.alt = `第 ${im.index} 页`;
      img.dataset.page = String(im.index);
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      const blob = imagesMap && imagesMap.get(im.index);
      if (blob) {
        const url = URL.createObjectURL(blob);
        readerObjectUrls.push(url);
        img.src = url;
      }
      const cap = document.createElement("figcaption");
      cap.textContent = String(im.index);
      fig.appendChild(img);
      fig.appendChild(cap);
      frag.appendChild(fig);
    });
    readerPages.innerHTML = "";
    readerPages.appendChild(frag);
    readerOpenKey = key;
  }

  async function fillImagesIntoCache(gid, token, pages, source) {
    const key = readerCacheKey(gid, token, source);
    const prevProtect = readerCacheProtectedKey;
    readerCacheProtectedKey = key;
    try {
      const pending = pages.filter((im) => {
        const e = readerCache.get(key);
        return !e || !e.images.has(im.index);
      });
      let cursor = 0;
      const n = Math.min(IMAGE_FETCH_CONCURRENCY, Math.max(pending.length, 0));
      const workers = Array.from({ length: n }, async () => {
        while (cursor < pending.length) {
          const im = pending[cursor++];
          if (!im) return;
          const existing = readerCache.get(key);
          if (existing && existing.images.has(im.index)) {
            applyBlobToOpenReader(key, im.index, existing.images.get(im.index));
            continue;
          }
          try {
            const blob = await fetchReaderImageBlob(apiUrl({ action: "imgfile", view: im.viewPath, source }));
            putReaderImage(gid, token, im.index, blob, source);
            applyBlobToOpenReader(key, im.index, blob);
          } catch {
            /* leave placeholder; reopen can retry */
          }
        }
      });
      await Promise.all(workers);
    } finally {
      if (readerCacheProtectedKey === key) readerCacheProtectedKey = prevProtect;
    }
  }

  function ensureImagesCached(gid, token, pages, source) {
    const key = readerCacheKey(gid, token, source);
    if (readerFillInflight.has(key)) return readerFillInflight.get(key);
    const p = fillImagesIntoCache(gid, token, pages, source).finally(() => {
      if (readerFillInflight.get(key) === p) readerFillInflight.delete(key);
    });
    readerFillInflight.set(key, p);
    return p;
  }

  function applyGalleryChrome(g, meta) {
    if (meta && meta.title) readerTitle.textContent = meta.title;
    else readerTitle.textContent = g.title || "";
    const url = (meta && meta.url) || galleryOriginUrl(g);
    readerOrigin.href = url;
    const pages = (meta && meta.pages) || [];
    const extra = meta && meta.truncated ? "（部分页因超时未全部列出）" : "";
    readerMeta.textContent = pages.length ? `${pages.length} 页${extra}` : "";
    const tags = (meta && Array.isArray(meta.tags) && meta.tags.length) ? meta.tags : g.tags;
    if (meta && Array.isArray(meta.tags) && meta.tags.length) {
      g.tags = meta.tags;
      patchStoredTags(g.gid || g.id, g.token, authorOnlyTags(meta.tags));
    }
    readerGallery = g;
    renderReaderAuthors(tags);
    renderReaderTags(tags, g);
  }

  function showReaderShell(g) {
    readerEl.hidden = false;
    applyGalleryChrome(g, null);
    document.documentElement.style.overflow = "hidden";
    try {
      const base = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...base, ehReader: itemKey(g) }, "", `${location.pathname}${location.search}#eh-reader`);
      state.readerPushed = true;
    } catch {
      state.readerPushed = false;
    }
  }

  async function openGallery(g) {
    pushHistory(g);
    const gid = g.gid || g.id;
    const token = g.token;
    const source = gallerySource(g);
    const key = readerCacheKey(gid, token, source);
    const epoch = ++readerEpoch;
    readerOpenKey = key;
    showReaderShell(g);

    if (isGalleryFullyCached(gid, token, source)) {
      const e = getReaderCache(gid, token, source);
      applyGalleryChrome(g, e.meta);
      renderReaderPages(e.meta.pages, e.images, key);
      return;
    }

    let meta = null;
    const mem = readerCache.get(key);
    if (mem && mem.meta && mem.meta.pages && mem.meta.pages.length) meta = mem.meta;
    if (!meta) meta = getReaderMetaFromSession(gid, token, source);
    if (meta && meta.pages && meta.pages.length) {
      const e = putReaderMeta(gid, token, meta, source);
      applyGalleryChrome(g, e.meta);
      renderReaderPages(e.meta.pages, e.images, key);
      ensureImagesCached(gid, token, e.meta.pages, source);
      return;
    }

    readerPages.innerHTML = '<p class="empty">读取页列表…</p>';
    readerMeta.textContent = "";
    try {
      const data = await (await fetch(apiUrl({
        action: "detail",
        gid,
        token,
        source,
      }))).json();
      if (epoch !== readerEpoch) return;
      if (!data.ok) throw new Error(data.error || "打开失败");
      const images = data.images || [];
      const detailMeta = {
        title: data.title || g.title || "",
        tags: Array.isArray(data.tags) ? data.tags : [],
        fileCount: data.fileCount ?? images.length,
        url: data.url || "",
        truncated: Boolean(data.truncated),
        pages: images,
      };
      if (!images.length) {
        applyGalleryChrome(g, detailMeta);
        readerPages.innerHTML = '<p class="empty">没有可显示的图片。可用右上角打开原站。</p>';
        return;
      }
      const e = putReaderMeta(gid, token, detailMeta, source);
      applyGalleryChrome(g, e.meta);
      renderReaderPages(e.meta.pages, e.images, key);
      ensureImagesCached(gid, token, e.meta.pages, source);
    } catch (err) {
      if (epoch !== readerEpoch) return;
      readerPages.innerHTML = `<p class="error">${escapeHtml(err && err.message ? err.message : String(err))}</p>`;
    }
  }

  function hideReader() {
    readerEl.hidden = true;
    revokeReaderObjectUrls();
    readerPages.innerHTML = "";
    readerAuthors.innerHTML = "";
    readerGallery = null;
    if (readerTags) {
      readerTags.innerHTML = "";
      readerTags.hidden = true;
    }
    readerOpenKey = null;
    document.documentElement.style.overflow = "";
  }

  function closeReader() {
    hideReader();
    if (!state.readerPushed) return;
    state.readerPushed = false;
    try { history.back(); } catch { /* ignore */ }
  }


  function patchStoredTags(gid, token, tags) {
    const keyOf = (x) => `${x.gid || x.id}:${x.token}`;
    const want = `${gid}:${token}`;
    let changed = false;
    const apply = (storageKey) => {
      const list = loadJson(storageKey);
      let hit = false;
      const next = list.map((x) => {
        if (keyOf(x) !== want) return x;
        hit = true;
        return { ...x, tags };
      });
      if (hit) {
        saveJson(storageKey, next);
        changed = true;
      }
      return next;
    };
    apply(FAVORITES_KEY);
    apply(HISTORY_KEY);
    return changed;
  }

  const tagAttempted = new Set();
  let tagInflight = 0;
  const TAG_CONCURRENCY = 3;

  function attachAuthorButtons(g) {
    const key = itemKey(g);
    const wrap = [...document.querySelectorAll(".card-wrap")].find((el) => el.dataset.key === key);
    if (!wrap) return;
    const actions = wrap.querySelector(".card-actions");
    if (!actions || actions.querySelector(".eh-author-row")) return;
    const row = authorButtonsEl(g.tags);
    if (row) actions.appendChild(row);
  }

  function fillSavedTags(items) {
    const pending = (items || []).filter((g) => g.tags === undefined && !tagAttempted.has(itemKey(g)));
    const startNext = () => {
      while (tagInflight < TAG_CONCURRENCY) {
        const item = pending.find((g) => !tagAttempted.has(itemKey(g)));
        if (!item) return;
        const key = itemKey(item);
        tagAttempted.add(key);
        tagInflight += 1;
        fetch(apiUrl({ action: "meta", gid: item.gid || item.id, token: item.token, source: gallerySource(item) }))
          .then((r) => r.json())
          .then((data) => {
            if (!data || !data.ok || !Array.isArray(data.tags)) return;
            const tags = authorOnlyTags(data.tags);
            item.tags = tags;
            patchStoredTags(item.gid || item.id, item.token, tags);
            attachAuthorButtons(item);
          })
          .catch(() => {
            tagAttempted.delete(key);
          })
          .finally(() => {
            tagInflight -= 1;
            startNext();
          });
      }
    };
    startNext();
  }

  function renderSaved(mode) {
    const isHistory = mode === "history";
    const items = isHistory ? readHistory() : readFavorites();
    savedTitle.textContent = isHistory ? "历史" : "收藏";
    savedMeta.textContent = `${items.length} 条 · ${isHistory ? "最近打开在前" : "最新收藏在前"}`;
    savedGrid.innerHTML = "";
    if (!items.length) {
      savedGrid.innerHTML = `<p class="empty">${isHistory ? "暂无历史" : "暂无收藏"}</p>`;
    } else {
      const frag = document.createDocumentFragment();
      items.forEach((g) => frag.appendChild(cardEl(g, { inSaved: true })));
      savedGrid.appendChild(frag);
      refreshStars();
      fillSavedTags(items);
    }
  }

  function openSaved(mode) {
    if (state.view === mode) return;
    state.view = mode;
    listView.hidden = true;
    savedView.hidden = false;
    renderSaved(mode);
    updateSavedButtons();
    try {
      const base = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...base, ehView: mode }, "", `${location.pathname}${location.search}#eh-${mode}`);
    } catch { /* ignore */ }
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function showList() {
    state.view = "list";
    savedView.hidden = true;
    listView.hidden = false;
    updateSavedButtons();
    statusEl.textContent = statusText();
  }

  function leaveSaved() {
    if (state.view === "list") return;
    try {
      const base = window.history.state && typeof window.history.state === "object" ? { ...window.history.state } : {};
      delete base.ehView;
      window.history.replaceState(base, "", `${location.pathname}${location.search}`);
    } catch { /* ignore */ }
    showList();
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  $("searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    leaveSaved();
    state.search = qEl.value.trim();
    resetAndLoad();
  });
  $("homeBtn").addEventListener("click", () => {
    leaveSaved();
    qEl.value = "";
    state.search = "";
    resetAndLoad();
  });
  $("reloadBtn").addEventListener("click", () => {
    leaveSaved();
    resetAndLoad();
  });
  historyBtn.addEventListener("click", () => openSaved("history"));

  const homeTab = $("homeTab");
  const favTab = $("favTab");
  if (homeTab) {
    homeTab.addEventListener("click", () => {
      if (state.view === "list") return;
      leaveSaved();
    });
  }
  if (favTab) favTab.addEventListener("click", () => openSaved("favorites"));
  $("backListBtn").addEventListener("click", leaveSaved);
  $("closeReader").addEventListener("click", closeReader);
  starsEl.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-rating]");
    if (!b) return;
    const raw = b.getAttribute("data-rating");
    const next = raw === "" || raw == null ? null : Number(raw);
    state.minRating = Number.isFinite(next) ? next : null;
    persistMinRating(state.minRating);
    markStars();
    leaveSaved();
    resetAndLoad();
  });
  if (catsEl) {
    catsEl.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-cat]");
      if (!b) return;
      const next = normalizeCategory(b.getAttribute("data-cat"));
      if (next === state.category) return;
      state.category = next;
      persistCategory(state.category);
      markCategory();
      updateIntro();
      leaveSaved();
      resetAndLoad();
    });
  }
  if (chineseBtn) {
    chineseBtn.addEventListener("click", () => {
      state.chineseOnly = !state.chineseOnly;
      persistChineseOnly(state.chineseOnly);
      markChinese();
      updateIntro();
      leaveSaved();
      resetAndLoad();
    });
  }
  if (exSourceBtn) {
    exSourceBtn.addEventListener("click", () => {
      state.source = state.source === "ex" ? "eh" : "ex";
      persistSource(state.source);
      markSource();
      updateIntro();
      leaveSaved();
      resetAndLoad();
    });
  }
  if (randomBtn) {
    randomBtn.addEventListener("click", () => {
      leaveSaved();
      loadList({ append: false, random: true });
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !readerEl.hidden) closeReader();
  });
  window.addEventListener("popstate", (e) => {
    state.readerPushed = false;
    if (!readerEl.hidden) hideReader();
    const st = e.state && typeof e.state === "object" ? e.state : {};
    if (st.ehView === "favorites" || st.ehView === "history") {
      state.view = st.ehView;
      listView.hidden = true;
      savedView.hidden = false;
      renderSaved(st.ehView);
      updateSavedButtons();
    } else {
      showList();
    }
  });

  const io = new IntersectionObserver(
    (entries) => {
      if (state.view !== "list") return;
      if (entries.some((en) => en.isIntersecting)) loadList({ append: true });
    },
    { rootMargin: "800px 0px" },
  );
  io.observe(sentinel);

  updateIntro();
  markStars();
  markChinese();
  markSource();
  markCategory();
  updateSavedButtons();
  loadList({ append: false });
})();
