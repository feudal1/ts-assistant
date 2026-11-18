(() => {
  const SOURCES = [
    { id: "nekocosplay", label: "NekoCosplay" },
    { id: "cosplaytele", label: "CosplayTele" },
    { id: "hentaicosplay", label: "Hentai Cosplay XXX" },
    { id: "nicegirl4u", label: "NiceGirl4u" },
    { id: "nudebird", label: "NudeBird" },
  ];
  const HISTORY_KEY = "cosplay.history.v1";
  const FAVORITES_KEY = "cosplay.favorites.v1";
  const HISTORY_CAP = 100;
  const KOREAN_ONLY_KEY = "cosplay.koreanOnly.v1";
  const HANGUL_RE = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7A3]/;
  const KOREAN_FETCH_TARGET = 16;
  const KOREAN_FETCH_MAX_PAGES = 12;

  function hasHangulText(title) {
    return HANGUL_RE.test(title || "");
  }
  function readKoreanOnly() {
    try { return localStorage.getItem(KOREAN_ONLY_KEY) === "1"; } catch { return false; }
  }
  function persistKoreanOnly(on) {
    try { localStorage.setItem(KOREAN_ONLY_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  }

  const state = {
    source: "nekocosplay",
    search: "",
    page: -1,
    lastPage: null,
    loading: false,
    hasMore: true,
    failUntil: 0,
    items: [],
    view: "list",
    readerPushed: false,
    koreanOnly: readKoreanOnly(),
  };
  const seen = new Set();

  const $ = (id) => document.getElementById(id);
  const sourcesEl = $("sources");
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
  const favBtn = $("favBtn");
  const koreanBtn = $("koreanBtn");
  const readerEl = $("reader");
  const readerTitle = $("readerTitle");
  const readerPages = $("readerPages");
  const readerOrigin = $("readerOrigin");
  const readerMeta = $("readerMeta");
  const sentinel = $("sentinel");

  function itemKey(g) {
    return `${g.source || state.source}:${g.id}`;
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
    try {
      localStorage.setItem(key, JSON.stringify(items));
    } catch {
      /* ignore */
    }
  }
  function isSaved(x) {
    return x && x.source && x.id;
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
      source: g.source || state.source,
      id: g.id,
      title: g.title || "",
      thumb: g.thumb || "",
      url: g.url || "",
      pages: g.pages ?? null,
    };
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

  function updateSavedButtons() {
    const h = readHistory().length;
    const f = readFavorites().length;
    historyBtn.textContent = h ? `历史 (${h})` : "历史";
    favBtn.textContent = f ? `收藏 (${f})` : "收藏";
    historyBtn.classList.toggle("is-active", state.view === "history");
    favBtn.classList.toggle("is-active", state.view === "favorites");
    if (koreanBtn) {
      koreanBtn.classList.toggle("is-active", state.koreanOnly);
      koreanBtn.setAttribute("aria-pressed", state.koreanOnly ? "true" : "false");
    }
  }

  function refreshStars() {
    document.querySelectorAll(".fav-btn").forEach((btn) => {
      const k = btn.getAttribute("data-key");
      const [source, ...rest] = (k || "").split(":");
      const id = rest.join(":");
      const on = isFavorite({ source, id });
      btn.textContent = on ? "★" : "☆";
      btn.classList.toggle("is-active", on);
      btn.title = on ? "取消收藏" : "加入收藏";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  SOURCES.forEach((s) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = s.label;
    b.dataset.source = s.id;
    b.addEventListener("click", () => {
      leaveSaved();
      state.source = s.id;
      state.search = qEl.value.trim();
      markSource();
      resetAndLoad();
    });
    sourcesEl.appendChild(b);
  });

  function markSource() {
    [...sourcesEl.querySelectorAll("button")].forEach((b) => {
      b.classList.toggle("is-active", b.dataset.source === state.source);
    });
  }

  function apiUrl(params) {
    const u = new URL("api.php", window.location.href);
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== "") u.searchParams.set(k, String(v));
    });
    return u.toString();
  }

  function statusText() {
    const label = SOURCES.find((s) => s.id === state.source)?.label || "";
    const pages = state.lastPage != null ? ` · 约 ${state.lastPage + 1} 页` : "";
    const q = state.search ? ` · 搜索「${state.search}」` : "";
    const tail = state.loading ? " · 加载中…" : state.hasMore ? "" : " · 已全部加载";
    const kr = state.koreanOnly ? "只要韩文 · " : "";
    return `${label} · ${kr}已加载 ${state.items.length} 条${pages}${q}${tail}`;
  }

  function cardEl(g, { inSaved } = {}) {
    const wrap = document.createElement("div");
    wrap.className = "card-wrap";
    wrap.dataset.key = itemKey(g);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "card";
    btn.title = g.title || "";
    btn.innerHTML = `<div class="thumb-wrap">${g.thumb ? `<img src="${escapeAttr(g.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="thumb-empty">无预览</div>'}</div>`;
    btn.addEventListener("click", () => openGallery(g));
    const actions = document.createElement("div");
    actions.className = "card-actions";
    const star = document.createElement("button");
    star.type = "button";
    star.className = "fav-btn";
    star.setAttribute("data-key", itemKey(g));
    const on = isFavorite(g);
    star.textContent = on ? "★" : "☆";
    star.classList.toggle("is-active", on);
    star.title = on ? "取消收藏" : "加入收藏";
    star.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFavorite(g);
    });
    actions.appendChild(star);
    const meta = document.createElement("div");
    meta.className = "meta";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = g.title || "";
    const muted = document.createElement("div");
    muted.className = "muted";
    const bits = [];
    if (inSaved) bits.push(SOURCES.find((s) => s.id === g.source)?.label || g.source || "");
    if (g.pages) bits.push(`${g.pages}P`);
    muted.textContent = bits.join(" · ");
    meta.appendChild(title);
    meta.appendChild(muted);
    wrap.appendChild(btn);
    wrap.appendChild(actions);
    wrap.appendChild(meta);
    return wrap;
  }

  async function loadList({ append = false } = {}) {
    if (state.loading) return;
    if (append && !state.hasMore) return;
    if (append && Date.now() < state.failUntil) return;
    state.loading = true;
    errorEl.textContent = "";
    if (!append) {
      state.page = -1;
      state.items = [];
      seen.clear();
      state.hasMore = true;
      state.lastPage = null;
      gridEl.innerHTML = "";
      moreEl.textContent = "加载中…";
      window.scrollTo({ top: 0, behavior: "auto" });
    } else {
      moreEl.textContent = "加载更多…";
    }
    markSource();
    const korean = state.koreanOnly;
    const maxPages = korean ? KOREAN_FETCH_MAX_PAGES : 1;
    const startPage = state.page + 1;
    try {
      const fresh = [];
      let lastRawCount = 0;
      let lastPageFetched = startPage;
      for (let step = 0; step < maxPages; step += 1) {
        const page = startPage + step;
        const data = await (await fetch(apiUrl({
          action: "list",
          source: state.source,
          page,
          search: state.search,
        }))).json();
        if (!data.ok) throw new Error(data.error || "加载失败");
        let list = data.galleries || [];
        lastRawCount = list.length;
        if (typeof data.lastPage === "number") state.lastPage = data.lastPage;
        else if (typeof data.pageCount === "number") state.lastPage = Math.max(0, data.pageCount - 1);
        if (korean) list = list.filter((g) => hasHangulText(g && g.title));
        list.forEach((g) => {
          if (!g || !g.id) return;
          g.source = g.source || state.source;
          const k = itemKey(g);
          if (seen.has(k)) return;
          seen.add(k);
          fresh.push(g);
        });
        lastPageFetched = page;
        const exhausted = lastRawCount === 0 || (state.lastPage != null && page >= state.lastPage);
        if (exhausted) break;
        if (korean && fresh.length >= KOREAN_FETCH_TARGET) break;
      }
      state.page = lastPageFetched;
      state.items.push(...fresh);
      if (!append) {
        gridEl.innerHTML = "";
      } else {
        const empty = gridEl.querySelector(".empty");
        if (empty) empty.remove();
      }
      if (fresh.length) {
        const frag = document.createDocumentFragment();
        fresh.forEach((g) => frag.appendChild(cardEl(g)));
        gridEl.appendChild(frag);
      }
      const noMore = lastRawCount === 0 || (state.lastPage != null && lastPageFetched >= state.lastPage);
      state.hasMore = !noMore;
      if (!state.items.length) {
        gridEl.innerHTML = `<p class="empty">${korean ? "没有标题带韩文的条目" : "没有匹配的画廊"}</p>`;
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
      statusEl.textContent = statusText();
    }
  }

  function resetAndLoad() {
    return loadList({ append: false });
  }

  async function openGallery(g) {
    pushHistory(g);
    readerEl.hidden = false;
    readerTitle.textContent = g.title || "";
    readerOrigin.href = g.url || "#";
    readerOrigin.style.display = g.url ? "" : "none";
    readerPages.innerHTML = '<p class="empty">读取页列表…</p>';
    readerMeta.textContent = "";
    document.documentElement.style.overflow = "hidden";
    try {
      const base = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...base, cpReader: itemKey(g) }, "", `${location.pathname}${location.search}#cp-reader`);
      state.readerPushed = true;
    } catch {
      state.readerPushed = false;
    }
    try {
      const data = await (await fetch(apiUrl({
        action: "detail",
        source: g.source || state.source,
        id: g.id,
      }))).json();
      if (!data.ok) throw new Error(data.error || "打开失败");
      const images = data.images || [];
      readerMeta.textContent = images.length ? `${images.length} 页` : "";
      if (data.title) readerTitle.textContent = data.title;
      if (data.url) {
        readerOrigin.href = data.url;
        readerOrigin.style.display = "";
      }
      if (!images.length) {
        readerPages.innerHTML = '<p class="empty">没有可显示的图片（可能只有外链下载）。可用右上角打开原站。</p>';
        return;
      }
      const frag = document.createDocumentFragment();
      images.forEach((im) => {
        const fig = document.createElement("figure");
        fig.className = "reader-page";
        const img = document.createElement("img");
        img.src = im.src;
        img.alt = `第 ${im.index} 页`;
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        const cap = document.createElement("figcaption");
        cap.textContent = String(im.index);
        fig.appendChild(img);
        fig.appendChild(cap);
        frag.appendChild(fig);
      });
      readerPages.innerHTML = "";
      readerPages.appendChild(frag);
    } catch (err) {
      readerPages.innerHTML = `<p class="error">${escapeHtml(err && err.message ? err.message : String(err))}</p>`;
    }
  }

  function hideReader() {
    readerEl.hidden = true;
    readerPages.innerHTML = "";
    document.documentElement.style.overflow = "";
  }

  function closeReader() {
    hideReader();
    if (!state.readerPushed) return;
    state.readerPushed = false;
    try {
      history.back();
    } catch {
      /* ignore */
    }
  }

  function renderSaved(mode) {
    const isHistory = mode === "history";
    let items = isHistory ? readHistory() : readFavorites();
    if (state.koreanOnly) items = items.filter((g) => hasHangulText(g.title));
    savedTitle.textContent = isHistory ? "历史" : "收藏";
    const krHint = state.koreanOnly ? " · 只要韩文" : "";
    savedMeta.textContent = `${items.length} 条${krHint} · ${isHistory ? "最近打开在前" : "最新收藏在前"}`;
    savedGrid.innerHTML = "";
    if (!items.length) {
      const empty = state.koreanOnly
        ? (isHistory ? "没有标题带韩文的历史" : "没有标题带韩文的收藏")
        : (isHistory ? "暂无历史" : "暂无收藏");
      savedGrid.innerHTML = `<p class="empty">${empty}</p>`;
    } else {
      const frag = document.createDocumentFragment();
      items.forEach((g) => frag.appendChild(cardEl(g, { inSaved: true })));
      savedGrid.appendChild(frag);
    }
  }

  function openSaved(mode) {
    if (state.view === mode) return;
    if (state.view === "list") {
      /* keep list in DOM, just hide */
    }
    state.view = mode;
    listView.hidden = true;
    savedView.hidden = false;
    renderSaved(mode);
    updateSavedButtons();
    try {
      const base = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...base, cpView: mode }, "", `${location.pathname}${location.search}#cp-${mode}`);
    } catch {
      /* ignore */
    }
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
      delete base.cpView;
      window.history.replaceState(base, "", `${location.pathname}${location.search}`);
    } catch {
      /* ignore */
    }
    showList();
  }

  function escapeAttr(s) {
    return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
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
  favBtn.addEventListener("click", () => openSaved("favorites"));
  koreanBtn.addEventListener("click", () => {
    state.koreanOnly = !state.koreanOnly;
    persistKoreanOnly(state.koreanOnly);
    updateSavedButtons();
    if (state.view === "favorites" || state.view === "history") renderSaved(state.view);
    else resetAndLoad();
  });
  $("backListBtn").addEventListener("click", leaveSaved);
  $("closeReader").addEventListener("click", closeReader);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !readerEl.hidden) closeReader();
  });
  window.addEventListener("popstate", (e) => {
    state.readerPushed = false;
    if (!readerEl.hidden) hideReader();
    const st = e.state && typeof e.state === "object" ? e.state : {};
    if (st.cpView === "favorites" || st.cpView === "history") {
      state.view = st.cpView;
      listView.hidden = true;
      savedView.hidden = false;
      renderSaved(st.cpView);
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

  markSource();
  updateSavedButtons();
  loadList({ append: false });
})();
