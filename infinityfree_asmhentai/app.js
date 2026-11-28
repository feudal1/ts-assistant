(() => {
  const HISTORY_KEY = "asmhentai.direct.history.v1";
  const FAVORITES_KEY = "asmhentai.direct.favorites.v1";
  const CHINESE_KEY = "asmhentai.direct.chinese.v1";
  const HISTORY_CAP = 100;
  const TAG_NS_ORDER = ["language", "parody", "character", "group", "artist", "tag", "category", "other"];

  function readChineseOnly() {
    try {
      const raw = localStorage.getItem(CHINESE_KEY);
      return raw === "1" || raw === "true";
    } catch {
      return false;
    }
  }
  function persistChineseOnly(v) {
    try { localStorage.setItem(CHINESE_KEY, v ? "1" : "0"); } catch { /* ignore */ }
  }

  const state = {
    search: "",
    chineseOnly: readChineseOnly(),
    page: 0,
    numPages: 1,
    loading: false,
    hasMore: true,
    failUntil: 0,
    emptyStreak: 0,
    items: [],
    view: "list",
    readerPushed: false,
    randomJump: false,
    resume: "",
  };
  const seen = new Set();
  const cachedIds = new Set();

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
  const sentinel = $("sentinel");
  const chineseBtn = $("chineseBtn");
  const randomBtn = $("randomBtn");

  function apiUrl(params) {
    const u = new URL("api.php", window.location.href);
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== "") u.searchParams.set(k, String(v));
    });
    return u.toString();
  }
  function thumbSrc(g) {
    const path = g && (g.thumbPath || "");
    const url = g && (g.thumb || "");
    if (path) return apiUrl({ action: "thumb", path, kind: "thumb", media: g.mediaId || "" });
    if (url) return apiUrl({ action: "thumb", u: url, kind: "thumb" });
    return "";
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }
  function itemKey(g) {
    return String(g && (g.id || g.gid) || "");
  }
  function displayTitle(g) {
    return (g && (g.title || g.titleJa)) || "";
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
    return x && (x.id || x.gid);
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
    return {
      id: g.id || g.gid,
      mediaId: g.mediaId || "",
      title: displayTitle(g),
      titleJa: g.titleJa || "",
      thumb: g.thumb || "",
      thumbPath: g.thumbPath || "",
      pages: g.pages ?? g.fileCount ?? null,
      url: g.url || (g.id ? `https://asmhentai.com/g/${g.id}/` : ""),
    };
  }
  function pushHistory(g) {
    const next = toSaved(g);
    next.openedAt = Date.now();
    const rest = readHistory().filter((x) => itemKey(x) !== itemKey(next));
    saveJson(HISTORY_KEY, [next, ...rest].slice(0, HISTORY_CAP));
  }
  function paintFavoriteButtons() {
    document.querySelectorAll(".fav-btn[data-key]").forEach((btn) => {
      const k = btn.getAttribute("data-key") || "";
      const on = readFavorites().some((x) => itemKey(x) === k);
      const reader = btn.classList.contains("reader-fav-btn");
      btn.classList.toggle("is-active", on);
      btn.textContent = reader ? (on ? "★ 已收藏" : "☆ 收藏") : (on ? "★" : "☆");
      btn.title = on ? "取消收藏" : "加入收藏";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.setAttribute("aria-label", on ? "取消收藏" : "加入收藏");
    });
    updateFavTabCount();
  }
  function toggleFavorite(g) {
    const item = toSaved(g);
    const cur = readFavorites();
    const k = itemKey(item);
    const exists = cur.some((x) => itemKey(x) === k);
    const next = exists ? cur.filter((x) => itemKey(x) !== k) : [{ ...item, savedAt: Date.now() }, ...cur];
    saveJson(FAVORITES_KEY, next);
    paintFavoriteButtons();
    return !exists;
  }

  function markChinese() {
    chineseBtn.classList.toggle("is-active", state.chineseOnly);
    chineseBtn.setAttribute("aria-pressed", state.chineseOnly ? "true" : "false");
  }
  function statusText() {
    if (state.view === "saved") return "";
    const bits = [];
    if (state.search) bits.push("搜索中");
    else bits.push("最新上传");
    if (state.chineseOnly) bits.push("仅中文");
    if (state.randomJump && state.page) bits.push(`随机第 ${state.page} 页`);
    else if (state.page) bits.push(`第 ${state.page} 页`);
    if (state.numPages) bits.push(`/ ${state.numPages}`);
    bits.push(`${state.items.length} 部`);
    return bits.join(" · ");
  }
  function emptyHint() {
    return "没有符合筛选的作品。已过滤疑似未成年标签。可以试试换个关键词，或关掉「中文」。";
  }
  function setFilterDisabled(on) {
    [chineseBtn, randomBtn, $("homeBtn"), $("reloadBtn"), $("historyBtn")].forEach((el) => {
      if (el) el.disabled = on;
    });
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
  function showList() {
    state.view = "list";
    savedView.hidden = true;
    listView.hidden = false;
    markPageTabs("home");
    updateFavTabCount();
  }
  function showSaved(kind) {
    hideReader();
    state.view = "saved";
    listView.hidden = true;
    savedView.hidden = false;
    markPageTabs(kind === "history" ? "history" : "fav");
    updateFavTabCount();
    const items = kind === "history" ? readHistory() : readFavorites();
    savedTitle.textContent = kind === "history" ? "历史" : "收藏";
    savedMeta.textContent = `${items.length} 部`;
    savedGrid.innerHTML = "";
    if (!items.length) {
      savedGrid.innerHTML = `<p class="empty">${kind === "history" ? "还没有浏览记录" : "还没有收藏"}</p>`;
      return;
    }
    const frag = document.createDocumentFragment();
    items.forEach((g) => frag.appendChild(cardWrap(g)));
    savedGrid.appendChild(frag);
  }

  function cardEl(g) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "card";
    const tw = document.createElement("div");
    tw.className = "thumb-wrap";
    const src = thumbSrc(g);
    if (src) {
      const img = document.createElement("img");
      img.className = "thumb";
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      img.src = src;
      tw.appendChild(img);
    } else {
      const empty = document.createElement("div");
      empty.className = "thumb-empty";
      empty.textContent = "无封面";
      tw.appendChild(empty);
    }
    if (cachedIds.has(itemKey(g))) {
      const badge = document.createElement("span");
      badge.className = "cache-badge";
      badge.textContent = "已缓存";
      tw.appendChild(badge);
    }
    const meta = document.createElement("div");
    meta.className = "meta";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = displayTitle(g) || `#${g.id}`;
    meta.appendChild(title);
    const sub = document.createElement("div");
    sub.className = "sub";
    const bits = [];
    if (g.pages) bits.push(`${g.pages} 页`);
    if (g.id) bits.push(`#${g.id}`);
    sub.textContent = bits.join(" · ");
    if (bits.length) meta.appendChild(sub);
    btn.appendChild(tw);
    btn.appendChild(meta);
    btn.addEventListener("click", () => openGallery(g));
    return btn;
  }
  function cardWrap(g) {
    const wrap = document.createElement("div");
    wrap.className = "card-wrap";
    wrap.appendChild(cardEl(g));
    const actions = document.createElement("div");
    actions.className = "card-actions";
    const fav = document.createElement("button");
    fav.type = "button";
    fav.className = "fav-btn" + (isFavorite(g) ? " is-active" : "");
    fav.setAttribute("data-key", itemKey(g));
    fav.title = isFavorite(g) ? "取消收藏" : "加入收藏";
    fav.setAttribute("aria-label", isFavorite(g) ? "取消收藏" : "加入收藏");
    fav.setAttribute("aria-pressed", isFavorite(g) ? "true" : "false");
    fav.textContent = isFavorite(g) ? "★" : "☆";
    fav.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFavorite(g);
    });
    actions.appendChild(fav);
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
      state.page = 0;
      state.items = [];
      seen.clear();
      state.hasMore = true;
      state.randomJump = false;
      state.resume = "";
      state.emptyStreak = 0;
      gridEl.innerHTML = "";
      moreEl.textContent = "加载中…";
      window.scrollTo({ top: 0, behavior: "auto" });
    } else {
      moreEl.textContent = "加载更多…";
    }
    markChinese();
    try {
      const params = {
        action: "list",
        search: state.search,
        chinese: state.chineseOnly ? "1" : "0",
      };
      if (random && !append) params.random = "1";
      else if (append) {
        params.page = String(state.page + 1);
        if (state.resume) params.resume = state.resume;
      } else params.page = "1";
      const data = await (await fetch(apiUrl(params))).json();
      if (!data.ok) throw new Error(data.error || "加载失败");
      const list = data.galleries || [];
      const fresh = [];
      list.forEach((g) => {
        if (!g || !g.id) return;
        const k = itemKey(g);
        if (seen.has(k)) return;
        seen.add(k);
        fresh.push(g);
      });
      state.items.push(...fresh);
      state.page = Number(data.page) || (append ? state.page + 1 : 1);
      state.numPages = Number(data.numPages) || state.numPages;
      state.hasMore = Boolean(data.hasMore);
      if (!append) state.randomJump = Boolean(random && data.jump);
      state.resume = data.resume ? String(data.resume) : "";
      if (!append) gridEl.innerHTML = "";
      else {
        const empty = gridEl.querySelector(".empty");
        if (empty) empty.remove();
      }
      if (fresh.length) {
        const frag = document.createDocumentFragment();
        fresh.forEach((g) => frag.appendChild(cardWrap(g)));
        gridEl.appendChild(frag);
        state.emptyStreak = 0;
      } else if (append) {
        state.emptyStreak += 1;
      }
      if (!state.items.length) {
        gridEl.innerHTML = `<p class="empty">${emptyHint()}</p>`;
      }
      moreEl.textContent = state.hasMore ? "" : (state.items.length ? "已全部加载" : "");
      statusEl.textContent = statusText();
      if (append && fresh.length === 0 && state.hasMore && state.emptyStreak < 3) {
        state.loading = false;
        setFilterDisabled(false);
        return loadList({ append: true });
      }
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
      if (state.view === "list" && state.hasMore && sentinel) {
        const rect = sentinel.getBoundingClientRect();
        if (rect.top < window.innerHeight + 800) {
          queueMicrotask(() => {
            if (state.view === "list" && state.hasMore && !state.loading) {
              loadList({ append: true });
            }
          });
        }
      }
    }
  }
  function resetAndLoad() {
    return loadList({ append: false });
  }

  const READER_CACHE_MAX = 4;
  const readerCache = new Map();
  let readerObjectUrls = [];
  let readerOpenKey = null;
  let readerGallery = null;
  let readerEpoch = 0;

  function revokeReaderObjectUrls() {
    readerObjectUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch { /* ignore */ } });
    readerObjectUrls = [];
  }
  async function fetchReaderImageBlob(src) {
    const res = await fetch(src, { credentials: "same-origin" });
    if (!res.ok) throw new Error("图片加载失败");
    const ctype = res.headers.get("content-type") || "";
    if (ctype && !/^image\//i.test(ctype) && !/octet-stream/i.test(ctype)) throw new Error("图片加载失败");
    return res.blob();
  }
  function applyBlobToOpenReader(key, index, blob) {
    if (readerOpenKey !== key) return;
    const img = readerPages.querySelector(`img[data-page="${index}"]`);
    if (!img || !blob) return;
    const url = URL.createObjectURL(blob);
    readerObjectUrls.push(url);
    img.src = url;
  }
  function groupedTags(tags) {
    const groups = new Map();
    (Array.isArray(tags) ? tags : []).forEach((t) => {
      const type = String(t.type || "tag").toLowerCase();
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push(t);
    });
    const order = [...TAG_NS_ORDER, ...[...groups.keys()].filter((ns) => !TAG_NS_ORDER.includes(ns)).sort()];
    return order.filter((ns) => groups.has(ns)).map((ns) => ({ type: ns, tags: groups.get(ns) }));
  }
  function renderReaderTags(tags, g) {
    if (!readerTags) return;
    readerTags.innerHTML = "";
    const gallery = g || readerGallery;
    const groups = groupedTags(tags);
    const head = document.createElement("div");
    head.className = "reader-tags-head";
    const heading = document.createElement("div");
    heading.className = "reader-tags-heading";
    heading.textContent = "标签";
    head.appendChild(heading);
    if (gallery && (gallery.id || gallery.gid)) {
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
      paintFavoriteButtons();
      return;
    }
    groups.forEach((group) => {
      const row = document.createElement("div");
      row.className = "reader-tag-ns";
      const label = document.createElement("div");
      label.className = "reader-tag-ns-label";
      label.textContent = group.type;
      row.appendChild(label);
      const chips = document.createElement("div");
      chips.className = "reader-tag-ns-tags";
      group.tags.forEach((tag) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "reader-tag-chip";
        b.textContent = tag.name;
        const q = tag.query || `${tag.type}:${tag.slug || tag.name}`;
        b.title = `搜索 ${q}`;
        b.setAttribute("aria-label", `搜索标签 ${q}`);
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          searchByTag(q);
        });
        chips.appendChild(b);
      });
      row.appendChild(chips);
      readerTags.appendChild(row);
    });
    readerTags.hidden = false;
    paintFavoriteButtons();
  }
  function searchByTag(query) {
    const q = String(query || "").trim();
    if (!q) return;
    if (!readerEl.hidden) hideReader();
    state.readerPushed = false;
    try {
      const base = window.history.state && typeof window.history.state === "object" ? { ...window.history.state } : {};
      delete base.asmReader;
      window.history.replaceState(base, "", `${location.pathname}${location.search}`);
    } catch { /* ignore */ }
    showList();
    qEl.value = q;
    state.search = q;
    resetAndLoad();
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
  function applyGalleryChrome(g, meta) {
    readerTitle.textContent = (meta && meta.title) || displayTitle(g) || "";
    readerOrigin.href = (meta && meta.url) || g.url || (g.id ? `https://asmhentai.com/g/${g.id}/` : "#");
    const pages = (meta && (meta.images || meta.pages)) || [];
    const n = Array.isArray(pages) ? pages.length : (meta && meta.pages) || g.pages || "";
    readerMeta.textContent = n ? `${n} 页` : "";
    readerGallery = g;
    renderReaderTags((meta && meta.tags) || [], g);
  }
  function showReaderShell(g) {
    readerEl.hidden = false;
    applyGalleryChrome(g, null);
    document.documentElement.style.overflow = "hidden";
    try {
      const base = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...base, asmReader: itemKey(g) }, "", `${location.pathname}${location.search}#asm-reader`);
      state.readerPushed = true;
    } catch {
      state.readerPushed = false;
    }
  }
  function hideReader() {
    readerEl.hidden = true;
    revokeReaderObjectUrls();
    readerPages.innerHTML = "";
    if (readerTags) {
      readerTags.innerHTML = "";
      readerTags.hidden = true;
    }
    readerGallery = null;
    readerOpenKey = null;
    document.documentElement.style.overflow = "";
  }
  function closeReader() {
    hideReader();
    if (!state.readerPushed) return;
    state.readerPushed = false;
    try { history.back(); } catch { /* ignore */ }
  }

  async function openGallery(g) {
    pushHistory(g);
    const id = g.id || g.gid;
    const key = String(id);
    const epoch = ++readerEpoch;
    readerOpenKey = key;
    showReaderShell(g);
    const cached = readerCache.get(key);
    if (cached && cached.meta && cached.meta.images && cached.meta.images.length) {
      applyGalleryChrome(g, cached.meta);
      renderReaderPages(cached.meta.images, cached.images, key);
      ensureImagesCached(key, cached.meta.images, cached.meta.mediaId);
      return;
    }
    readerPages.innerHTML = '<p class="empty">读取页列表…</p>';
    try {
      const data = await (await fetch(apiUrl({ action: "detail", id }))).json();
      if (epoch !== readerEpoch) return;
      if (!data.ok) throw new Error(data.error || "打开失败");
      const images = data.images || [];
      const meta = {
        title: data.title || displayTitle(g),
        titleJa: data.titleJa || "",
        url: data.url || "",
        tags: Array.isArray(data.tags) ? data.tags : [],
        pages: data.pages || images.length,
        mediaId: data.mediaId || g.mediaId || "",
        images,
      };
      applyGalleryChrome(g, meta);
      if (!images.length) {
        readerPages.innerHTML = '<p class="empty">没有可显示的图片。可用右上角打开原站。</p>';
        return;
      }
      const entry = { meta, images: new Map() };
      readerCache.set(key, entry);
      cachedIds.add(key);
      while (readerCache.size > READER_CACHE_MAX) {
        const first = readerCache.keys().next().value;
        if (first === key) break;
        readerCache.delete(first);
      }
      renderReaderPages(images, entry.images, key);
      ensureImagesCached(key, images, meta.mediaId);
    } catch (err) {
      if (epoch !== readerEpoch) return;
      readerPages.innerHTML = `<p class="error">${escapeHtml(err && err.message ? err.message : String(err))}</p>`;
    }
  }

  const fillInflight = new Map();
  function ensureImagesCached(key, pages, mediaId) {
    if (fillInflight.has(key)) return fillInflight.get(key);
    const p = (async () => {
      const pending = pages.filter((im) => {
        const e = readerCache.get(key);
        return !e || !e.images.has(im.index);
      });
      let cursor = 0;
      const n = Math.min(4, Math.max(pending.length, 0));
      const workers = Array.from({ length: n }, async () => {
        while (cursor < pending.length) {
          const im = pending[cursor++];
          if (!im) return;
          try {
            const blob = await fetchReaderImageBlob(apiUrl({
              action: "imgfile",
              path: im.path,
              kind: "image",
              media: mediaId || "",
            }));
            const e = readerCache.get(key);
            if (e) e.images.set(im.index, blob);
            applyBlobToOpenReader(key, im.index, blob);
          } catch {
            /* leave placeholder */
          }
        }
      });
      await Promise.all(workers);
    })().finally(() => {
      if (fillInflight.get(key) === p) fillInflight.delete(key);
    });
    fillInflight.set(key, p);
    return p;
  }

  $("searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    showList();
    state.search = qEl.value.trim();
    resetAndLoad();
  });
  $("homeBtn").addEventListener("click", () => {
    showList();
    qEl.value = "";
    state.search = "";
    resetAndLoad();
  });
  $("reloadBtn").addEventListener("click", () => {
    if (state.view !== "list") showList();
    resetAndLoad();
  });
  randomBtn.addEventListener("click", () => {
    showList();
    loadList({ append: false, random: true });
  });
  chineseBtn.addEventListener("click", () => {
    state.chineseOnly = !state.chineseOnly;
    persistChineseOnly(state.chineseOnly);
    markChinese();
    if (state.view !== "list") showList();
    resetAndLoad();
  });
  historyBtn.addEventListener("click", () => showSaved("history"));

  const homeTab = $("homeTab");
  const favTab = $("favTab");
  if (homeTab) {
    homeTab.addEventListener("click", () => {
      if (readerEl && !readerEl.hidden && typeof hideReader === "function") hideReader();
      if (state.view !== "list") {
        showList();
        if (statusEl) statusEl.textContent = statusText();
      }
    });
  }
  if (favTab) favTab.addEventListener("click", () => showSaved("fav"));
  $("backListBtn").addEventListener("click", () => {
    showList();
    statusEl.textContent = statusText();
  });
  $("closeReader").addEventListener("click", () => closeReader());
  window.addEventListener("popstate", () => {
    if (!readerEl.hidden) {
      state.readerPushed = false;
      hideReader();
    }
  });

  const io = new IntersectionObserver((entries) => {
    if (state.view !== "list") return;
    if (!entries.some((e) => e.isIntersecting)) return;
    if (state.hasMore && !state.loading) loadList({ append: true });
  }, { rootMargin: "800px 0px" });
  io.observe(sentinel);

  markChinese();
  qEl.value = state.search;
  updateFavTabCount();
  resetAndLoad();
})();
