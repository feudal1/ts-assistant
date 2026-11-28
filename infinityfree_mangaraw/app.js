(() => {
  const HISTORY_KEY = "mangaraw.direct.history.v1";
  const FAVORITES_KEY = "mangaraw.direct.favorites.v1";
  const HISTORY_CAP = 100;
  const STATUS_LABEL = { ongoing: "连载", completed: "完结", cancelled: "已停更" };

  const state = {
    mode: "updated",
    search: "",
    genre: "",
    page: 0,
    loading: false,
    hasMore: true,
    failUntil: 0,
    items: [],
    view: "list",
    readerPushed: false,
    chapterOrder: "desc",
    detail: null,
    chapter: null,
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
  const detailView = $("detailView");
  const readerEl = $("reader");
  const readerTitle = $("readerTitle");
  const readerPages = $("readerPages");
  const readerOrigin = $("readerOrigin");
  const readerMeta = $("readerMeta");
  const sentinel = $("sentinel");
  const randomBtn = $("randomBtn");
  const genreSel = $("genreSel");

  function apiUrl(params) {
    const u = new URL("api.php", window.location.href);
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== "") u.searchParams.set(k, String(v));
    });
    return u.toString();
  }
  function thumbSrc(g) {
    const path = g && (g.thumbPath || "");
    const host = g && (g.thumbHost || "");
    const url = g && (g.image || g.thumb || "");
    if (path && host) return apiUrl({ action: "thumb", path, host });
    if (url) return apiUrl({ action: "thumb", u: url });
    return "";
  }
  function pageSrc(im) {
    if (im && im.path && im.host) return apiUrl({ action: "img", path: im.path, host: im.host });
    if (im && im.url) return apiUrl({ action: "img", u: im.url });
    return "";
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }
  function itemKey(g) {
    return String(g && (g.id || g.mangaId) || "");
  }
  function displayTitle(g) {
    return (g && (g.title || g.mangaTitle)) || "";
  }
  function statusLabel(s) {
    return STATUS_LABEL[s] || s || "";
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
    return x && (x.id || x.mangaId);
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
      id: g.id || g.mangaId,
      title: displayTitle(g),
      image: g.image || g.thumb || g.mangaImage || "",
      thumbPath: g.thumbPath || "",
      thumbHost: g.thumbHost || "",
      status: g.status || "",
      url: g.url || g.mangaUrl || (g.id ? `https://mangaraw.co.uk/manga/${g.id}` : ""),
      latestChapter: g.latestChapter || null,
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

  function statusText() {
    if (state.view !== "list") return "";
    const bits = [];
    if (state.search) bits.push("搜索中");
    else if (state.mode === "random") bits.push("随机");
    else if (state.mode === "top") bits.push("热门");
    else if (state.mode === "new") bits.push("新作");
    else if (state.mode === "completed") bits.push("完结");
    else bits.push("最新更新");
    if (state.page) bits.push(`第 ${state.page} 页`);
    bits.push(`${state.items.length} 部`);
    return bits.join(" · ");
  }
  function emptyHint() {
    return "没有符合筛选的作品。已过滤疑似未成年标签。可以试试换个关键词或分类。";
  }
  function markModeButtons() {
    document.querySelectorAll("#modeRow [data-mode]").forEach((btn) => {
      const on = !state.search && btn.getAttribute("data-mode") === state.mode;
      btn.classList.toggle("is-active", on);
    });
  }
  function setFilterDisabled(on) {
    [randomBtn, $("homeBtn"), $("reloadBtn"), $("historyBtn"), genreSel].forEach((el) => {
      if (el) el.disabled = on;
    });
    document.querySelectorAll("#modeRow [data-mode]").forEach((el) => { el.disabled = on; });
  }

  function markPageTabs(which) {
    const homeTab = $("homeTab");
    const favTab = $("favTab");
    const onHome = which === "home" || which === "list" || which === "detail";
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
    detailView.hidden = true;
    listView.hidden = false;
    markPageTabs("home");
    updateFavTabCount();
  }
  function showSaved(kind) {
    hideReader();
    state.view = "saved";
    listView.hidden = true;
    detailView.hidden = true;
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
    paintFavoriteButtons();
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
    const meta = document.createElement("div");
    meta.className = "meta";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = displayTitle(g) || "未命名";
    const sub = document.createElement("div");
    sub.className = "sub";
    const bits = [];
    if (g.status) bits.push(statusLabel(g.status));
    if (g.latestChapter && g.latestChapter.title) bits.push(g.latestChapter.title);
    else if (g.chapterCount) bits.push(`${g.chapterCount} 话`);
    sub.textContent = bits.join(" · ");
    meta.appendChild(title);
    if (sub.textContent) meta.appendChild(sub);
    btn.appendChild(tw);
    btn.appendChild(meta);
    btn.addEventListener("click", () => openManga(g));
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
    fav.className = "fav-btn";
    fav.setAttribute("data-key", itemKey(g));
    fav.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFavorite(g);
    });
    actions.appendChild(fav);
    wrap.appendChild(actions);
    return wrap;
  }

  function renderList(items, append) {
    if (!append) {
      gridEl.innerHTML = "";
      seen.clear();
    }
    const frag = document.createDocumentFragment();
    items.forEach((g) => {
      const k = itemKey(g);
      if (!k || seen.has(k)) return;
      seen.add(k);
      frag.appendChild(cardWrap(g));
    });
    gridEl.appendChild(frag);
    if (!gridEl.childElementCount) {
      gridEl.innerHTML = `<p class="empty">${emptyHint()}</p>`;
    }
    paintFavoriteButtons();
  }

  async function loadList({ append = false, random = false } = {}) {
    if (state.loading) return;
    if (append && !state.hasMore) return;
    if (Date.now() < state.failUntil) return;
    const page = append ? state.page + 1 : 1;
    const mode = random ? "random" : (state.search ? "search" : state.mode);
    if (mode === "search" && state.search.trim().length < 2) {
      errorEl.textContent = "请输入至少两个字搜索";
      return;
    }
    state.loading = true;
    if (!append) {
      moreEl.textContent = "加载中…";
      errorEl.textContent = "";
    } else {
      moreEl.textContent = "加载更多…";
    }
    try {
      const data = await (await fetch(apiUrl({
        action: "list",
        mode,
        q: state.search,
        genre: state.genre,
        page,
        random: random ? "1" : "",
      }), { credentials: "same-origin" })).json();
      if (!data.ok) throw new Error(data.error || "加载失败");
      const items = data.items || data.galleries || [];
      if (append) state.items = state.items.concat(items);
      else state.items = items;
      state.page = data.page || page;
      state.hasMore = !!data.hasMore;
      if (random) {
        state.mode = "random";
        state.search = "";
        qEl.value = "";
        state.hasMore = false;
      }
      renderList(items, append);
      markModeButtons();
      statusEl.textContent = statusText();
      moreEl.textContent = state.hasMore ? "" : (state.items.length ? "没有更多了" : "");
    } catch (err) {
      state.failUntil = Date.now() + 4000;
      errorEl.textContent = err && err.message ? err.message : String(err);
      moreEl.textContent = "加载失败，稍后重试";
      if (!append) {
        gridEl.innerHTML = `<p class="empty">${escapeHtml(errorEl.textContent)}</p>`;
        state.items = [];
        state.hasMore = false;
      }
    } finally {
      state.loading = false;
    }
  }
  function resetAndLoad() {
    state.page = 0;
    state.hasMore = true;
    state.failUntil = 0;
    state.items = [];
    seen.clear();
    gridEl.innerHTML = "";
    loadList({ append: false });
  }

  function bindFavButton(btn, getter) {
    if (!btn) return;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      const g = getter();
      if (!g || !itemKey(g)) return;
      toggleFavorite(g);
    });
  }

  function currentMangaForFav() {
    if (state.detail) return state.detail;
    if (state.chapter) {
      return {
        id: state.chapter.mangaId,
        title: state.chapter.mangaTitle,
        image: state.chapter.mangaImage,
        url: state.chapter.mangaUrl,
      };
    }
    return null;
  }

  function renderDetail(d) {
    state.detail = d;
    $("detailTitle").textContent = d.title || "";
    $("detailMeta").textContent = [statusLabel(d.status), d.chapterCount ? `${d.chapterCount} 话` : ""].filter(Boolean).join(" · ");
    $("detailOrigin").href = d.url || "#";
    const cover = $("detailCover");
    cover.innerHTML = "";
    const src = thumbSrc(d);
    if (src) {
      const img = document.createElement("img");
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.src = src;
      cover.appendChild(img);
    }
    const tagsEl = $("detailTags");
    tagsEl.innerHTML = "";
    (d.tags || []).forEach((t) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tag-chip";
      b.textContent = t.name || "";
      b.addEventListener("click", () => {
        closeDetail();
        showList();
        qEl.value = t.name || "";
        state.search = (t.name || "").trim();
        resetAndLoad();
      });
      tagsEl.appendChild(b);
    });
    $("detailDesc").textContent = d.description || "";
    const favBtn = $("detailFavBtn");
    favBtn.setAttribute("data-key", itemKey(d));
    paintFavoriteButtons();
    renderChapters(d);
  }

  function sortedChapters(d) {
    const list = Array.isArray(d.chapters) ? d.chapters.slice() : [];
    const desc = state.chapterOrder !== "asc";
    list.sort((a, b) => {
      const ai = a.index != null ? Number(a.index) : 0;
      const bi = b.index != null ? Number(b.index) : 0;
      return desc ? bi - ai : ai - bi;
    });
    return list;
  }
  function renderChapters(d) {
    const list = sortedChapters(d);
    $("chapterMeta").textContent = `${list.length} 话`;
    const btn = $("chapterOrderBtn");
    const desc = state.chapterOrder !== "asc";
    btn.textContent = desc ? "最新在上" : "最早在上";
    btn.setAttribute("aria-pressed", desc ? "true" : "false");
    const box = $("chapterList");
    box.innerHTML = "";
    if (!list.length) {
      box.innerHTML = `<p class="empty">${d.chapterError ? escapeHtml(d.chapterError) : "还没有章节"}</p>`;
      return;
    }
    const frag = document.createDocumentFragment();
    list.forEach((ch) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chapter-item";
      const t = document.createElement("span");
      t.className = "ch-title";
      t.textContent = ch.title || (ch.index != null ? `第 ${ch.index} 话` : "章节");
      b.appendChild(t);
      b.addEventListener("click", () => openChapter(ch.id, d));
      frag.appendChild(b);
    });
    box.appendChild(frag);
  }

  function showDetail() {
    state.view = "detail";
    savedView.hidden = true;
    listView.hidden = true;
    detailView.hidden = false;
    markPageTabs("home");
    window.scrollTo(0, 0);
  }
  function closeDetail() {
    detailView.hidden = true;
    state.detail = null;
  }

  async function openManga(g) {
    hideReader();
    const id = g.id || g.mangaId;
    if (!id) return;
    pushHistory(g);
    showDetail();
    $("detailTitle").textContent = displayTitle(g) || "读取中…";
    $("detailMeta").textContent = "";
    $("chapterList").innerHTML = '<p class="empty">读取章节…</p>';
    $("detailDesc").textContent = "";
    $("detailTags").innerHTML = "";
    $("detailFavBtn").setAttribute("data-key", String(id));
    paintFavoriteButtons();
    try {
      const data = await (await fetch(apiUrl({ action: "detail", id, order: state.chapterOrder }), { credentials: "same-origin" })).json();
      if (!data.ok) throw new Error(data.error || "打开失败");
      renderDetail(data);
      pushHistory(data);
    } catch (err) {
      $("chapterList").innerHTML = `<p class="error">${escapeHtml(err && err.message ? err.message : String(err))}</p>`;
    }
  }

  function chapterNav(manga, chapterId) {
    const list = manga && Array.isArray(manga.chapters) ? sortedChapters(manga).slice().sort((a, b) => {
      const ai = a.index != null ? Number(a.index) : 0;
      const bi = b.index != null ? Number(b.index) : 0;
      return ai - bi;
    }) : [];
    const idx = list.findIndex((c) => String(c.id) === String(chapterId));
    if (idx < 0) return { prev: null, next: null };
    return { prev: list[idx - 1] || null, next: list[idx + 1] || null };
  }

  function updateChapterNav(chapterId) {
    const nav = chapterNav(state.detail, chapterId);
    const prevBtn = $("prevChapter");
    const nextBtn = $("nextChapter");
    prevBtn.hidden = !nav.prev;
    nextBtn.hidden = !nav.next;
    prevBtn.onclick = nav.prev ? () => openChapter(nav.prev.id, state.detail, { replace: true }) : null;
    nextBtn.onclick = nav.next ? () => openChapter(nav.next.id, state.detail, { replace: true }) : null;
  }

  function showReaderShell() {
    readerEl.hidden = false;
    document.documentElement.style.overflow = "hidden";
    try {
      const base = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...base, mrReader: true }, "", `${location.pathname}${location.search}#mr-reader`);
      state.readerPushed = true;
    } catch {
      state.readerPushed = false;
    }
  }
  function hideReader() {
    readerEl.hidden = true;
    readerPages.innerHTML = "";
    state.chapter = null;
    document.documentElement.style.overflow = "";
  }
  function closeReader() {
    hideReader();
    if (state.detail) showDetail();
    if (!state.readerPushed) return;
    state.readerPushed = false;
    try { history.back(); } catch { /* ignore */ }
  }

  async function openChapter(chapterId, manga, opts = {}) {
    if (!chapterId) return;
    if (manga) state.detail = manga;
    if (!opts.replace) showReaderShell();
    else readerEl.hidden = false;
    readerTitle.textContent = (manga && manga.title) || "读取中…";
    readerMeta.textContent = "";
    readerPages.innerHTML = '<p class="empty">读取页面…</p>';
    readerOrigin.href = "#";
    const favBtn = $("readerFavBtn");
    if (manga) favBtn.setAttribute("data-key", itemKey(manga));
    paintFavoriteButtons();
    try {
      const data = await (await fetch(apiUrl({ action: "chapter", id: chapterId }), { credentials: "same-origin" })).json();
      if (!data.ok) throw new Error(data.error || "打开失败");
      state.chapter = data;
      if (data.mangaId && manga && !manga.id) manga.id = data.mangaId;
      readerTitle.textContent = [data.mangaTitle, data.title].filter(Boolean).join(" · ") || data.title || "";
      readerMeta.textContent = data.pageCount ? `${data.pageCount} 页` : "";
      readerOrigin.href = data.url || "#";
      favBtn.setAttribute("data-key", String(data.mangaId || itemKey(manga) || ""));
      paintFavoriteButtons();
      updateChapterNav(data.id);
      const pages = data.pages || [];
      if (!pages.length) {
        readerPages.innerHTML = '<p class="empty">没有可显示的图片。可用右上角打开原站。</p>';
        return;
      }
      const frag = document.createDocumentFragment();
      pages.forEach((im) => {
        const fig = document.createElement("figure");
        fig.className = "reader-page";
        const img = document.createElement("img");
        img.alt = `第 ${im.index} 页`;
        img.loading = "lazy";
        img.decoding = "async";
        img.referrerPolicy = "no-referrer";
        img.src = pageSrc(im);
        const cap = document.createElement("figcaption");
        cap.textContent = String(im.index);
        fig.appendChild(img);
        fig.appendChild(cap);
        frag.appendChild(fig);
      });
      readerPages.innerHTML = "";
      readerPages.appendChild(frag);
      $("readerScroll").scrollTop = 0;
    } catch (err) {
      readerPages.innerHTML = `<p class="error">${escapeHtml(err && err.message ? err.message : String(err))}</p>`;
    }
  }

  async function loadGenres() {
    try {
      const data = await (await fetch(apiUrl({ action: "genres" }), { credentials: "same-origin" })).json();
      if (!data.ok) return;
      const cur = genreSel.value;
      genreSel.innerHTML = '<option value="">全部分类</option>';
      (data.genres || []).forEach((g) => {
        const opt = document.createElement("option");
        opt.value = String(g.id);
        opt.textContent = g.name || String(g.id);
        genreSel.appendChild(opt);
      });
      if (cur) genreSel.value = cur;
    } catch {
      /* keep default */
    }
  }

  bindFavButton($("detailFavBtn"), currentMangaForFav);
  bindFavButton($("readerFavBtn"), currentMangaForFav);

  $("searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    hideReader();
    closeDetail();
    showList();
    state.search = qEl.value.trim();
    resetAndLoad();
  });
  $("homeBtn").addEventListener("click", () => {
    hideReader();
    closeDetail();
    showList();
    qEl.value = "";
    state.search = "";
    state.mode = "updated";
    state.genre = "";
    if (genreSel) genreSel.value = "";
    markModeButtons();
    resetAndLoad();
  });
  $("reloadBtn").addEventListener("click", () => {
    hideReader();
    closeDetail();
    if (state.view !== "list") showList();
    resetAndLoad();
  });
  randomBtn.addEventListener("click", () => {
    hideReader();
    closeDetail();
    showList();
    state.search = "";
    qEl.value = "";
    loadList({ append: false, random: true });
    markModeButtons();
  });
  historyBtn.addEventListener("click", () => showSaved("history"));

  document.querySelectorAll("#modeRow [data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      hideReader();
      closeDetail();
      showList();
      state.search = "";
      qEl.value = "";
      state.mode = btn.getAttribute("data-mode") || "updated";
      markModeButtons();
      resetAndLoad();
    });
  });
  genreSel.addEventListener("change", () => {
    hideReader();
    closeDetail();
    showList();
    state.genre = genreSel.value || "";
    resetAndLoad();
  });
  $("chapterOrderBtn").addEventListener("click", () => {
    state.chapterOrder = state.chapterOrder === "asc" ? "desc" : "asc";
    if (state.detail) renderChapters(state.detail);
  });
  $("backFromDetail").addEventListener("click", () => {
    hideReader();
    closeDetail();
    showList();
    statusEl.textContent = statusText();
  });

  const homeTab = $("homeTab");
  const favTab = $("favTab");
  if (homeTab) {
    homeTab.addEventListener("click", () => {
      if (readerEl && !readerEl.hidden) hideReader();
      closeDetail();
      if (state.view !== "list") {
        showList();
        if (statusEl) statusEl.textContent = statusText();
      } else {
        showList();
      }
    });
  }
  if (favTab) favTab.addEventListener("click", () => showSaved("fav"));
  $("backListBtn").addEventListener("click", () => {
    hideReader();
    closeDetail();
    showList();
    statusEl.textContent = statusText();
  });
  $("closeReader").addEventListener("click", () => closeReader());
  window.addEventListener("popstate", () => {
    if (!readerEl.hidden) {
      state.readerPushed = false;
      hideReader();
      if (state.detail) showDetail();
    }
  });

  const io = new IntersectionObserver((entries) => {
    if (state.view !== "list") return;
    if (!entries.some((e) => e.isIntersecting)) return;
    if (state.hasMore && !state.loading) loadList({ append: true });
  }, { rootMargin: "800px 0px" });
  io.observe(sentinel);

  updateFavTabCount();
  markModeButtons();
  loadGenres();
  resetAndLoad();
})();
