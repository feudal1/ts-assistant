(() => {
  const HISTORY_KEY = "eh-manga.history.v1";
  const FAVORITES_KEY = "eh-manga.favorites.v1";
  const MIN_RATING_KEY = "eh-manga.minRating.v1";
  const HISTORY_CAP = 100;
  const CONTENT_KIND = "manga";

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
      excludeAi: src.excludeAi !== false,
      excludeGay: src.excludeGay !== false,
      custom: sanitizeCustomTerms(src.custom),
    };
  }
  function readContentFilters() {
    try {
      const raw = localStorage.getItem(FILTERS_KEY);
      if (!raw) return { excludeAi: true, excludeGay: true, custom: [] };
      return normalizeContentFilters(JSON.parse(raw));
    } catch {
      return { excludeAi: true, excludeGay: true, custom: [] };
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
    parts.push(CONTENT_KIND === "manga" ? "仅中文 Manga" : "仅 Doujinshi");
    if (filters.excludeAi && filters.excludeGay) parts.push("已排除 AI Generated / Gay（yaoi）");
    else if (filters.excludeAi) parts.push("已排除 AI Generated");
    else if (filters.excludeGay) parts.push("已排除 Gay（yaoi）");
    if (filters.custom.length) parts.push(`已排除 ${filters.custom.length} 项自定义`);
    parts.push("已过滤疑似未成年标签");
    return `用本地网络打开，不经过组网。${parts.join(" · ")}。图片来自原站。`;
  }
  function emptyHint(filters) {
    const head = CONTENT_KIND === "manga" ? "仅中文 Manga" : "仅 Doujinshi";
    const excl = [];
    if (filters.excludeAi) excl.push("AI");
    if (filters.excludeGay) excl.push("Gay");
    if (filters.custom.length) excl.push(`${filters.custom.length} 项自定义`);
    if (CONTENT_KIND === "manga") excl.push("疑似未成年标签");
    if (!excl.length) return `没有匹配的画廊（${head}）`;
    return `没有匹配的画廊（${head}，已排除 ${excl.join(" / ")}）`;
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
    contentFilters: { excludeAi: true, excludeGay: true, custom: [] },
    next: "",
    loading: false,
    hasMore: true,
    failUntil: 0,
    items: [],
    view: "list",
    readerPushed: false,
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
  const favBtn = $("favBtn");
  const readerEl = $("reader");
  const readerTitle = $("readerTitle");
  const readerPages = $("readerPages");
  const readerOrigin = $("readerOrigin");
  const readerMeta = $("readerMeta");
  const readerAuthors = $("readerAuthors");
  const sentinel = $("sentinel");
  const starsEl = $("stars");


  function authorOnlyTags(tags) {
    return (Array.isArray(tags) ? tags : []).map((t) => String(t)).filter((t) => /^(artist|group)\s*:/i.test(t.trim()));
  }
  function authorTagsFrom(tags) {
    const out = [];
    const seen = new Set();
    const list = Array.isArray(tags) ? tags : [];
    const ordered = [
      ...list.filter((t) => /^artist\s*:/i.test(String(t || ""))),
      ...list.filter((t) => /^group\s*:/i.test(String(t || ""))),
    ];
    for (const raw of ordered) {
      const m = /^(artist|group)\s*:\s*(.+)$/i.exec(String(raw || "").trim());
      if (!m) continue;
      const namespace = m[1].toLowerCase();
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
  function searchByAuthor(query) {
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
      url: g.url || (g.gid || g.id ? `https://e-hentai.org/g/${g.gid || g.id}/${g.token}/` : ""),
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

  function updateSavedButtons() {
    const h = readHistory().length;
    const f = readFavorites().length;
    historyBtn.textContent = h ? `历史 (${h})` : "历史";
    favBtn.textContent = f ? `收藏 (${f})` : "收藏";
    historyBtn.classList.toggle("is-active", state.view === "history");
    favBtn.classList.toggle("is-active", state.view === "favorites");
  }

  function refreshStars() {
    document.querySelectorAll(".fav-btn").forEach((btn) => {
      const k = btn.getAttribute("data-key");
      const [gid, token] = (k || "").split(":");
      const on = isFavorite({ gid, token });
      btn.textContent = on ? "★" : "☆";
      btn.classList.toggle("is-active", on);
      btn.title = on ? "取消收藏" : "加入收藏";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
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

  function apiUrl(params) {
    const u = new URL("api.php", window.location.href);
    Object.entries(params).forEach(([k, v]) => {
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
    if (/^https?:\/\/ehgt\.org\//i.test(url) || /^https?:\/\/s\.exhentai\.org\//i.test(url)) {
      return url;
    }
    return url;
  }
  function thumbFallback(url) {
    if (!url) return "";
    return apiUrl({ action: "img", u: url });
  }

  function statusText() {
    const q = state.search ? ` · 搜索「${state.search}」` : "";
    const star = state.minRating != null ? ` · ≥ ${state.minRating}★` : " · 不限星级";
    const tail = state.loading ? " · 加载中…" : state.hasMore ? "" : " · 已全部加载";
    return `按时间 · 已加载 ${state.items.length} 条${star}${q}${tail}`;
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

  async function loadList({ append = false } = {}) {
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
      gridEl.innerHTML = "";
      moreEl.textContent = "加载中…";
      window.scrollTo({ top: 0, behavior: "auto" });
    } else {
      moreEl.textContent = "加载更多…";
    }
    markStars();
    try {
      const filters = state.contentFilters;
      const params = {
        action: "list",
        search: state.search,
        excludeAi: filters.excludeAi ? "1" : "0",
        excludeGay: filters.excludeGay ? "1" : "0",
        exclude: filters.custom,
      };
      if (state.minRating != null) params.minRating = state.minRating;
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

  async function openGallery(g) {
    pushHistory(g);
    readerEl.hidden = false;
    readerTitle.textContent = g.title || "";
    readerOrigin.href = g.url || `https://e-hentai.org/g/${g.gid || g.id}/${g.token}/`;
    readerOrigin.style.display = "";
    readerPages.innerHTML = '<p class="empty">读取页列表…</p>';
    readerMeta.textContent = "";
    renderReaderAuthors(g.tags);
    document.documentElement.style.overflow = "hidden";
    try {
      const base = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...base, ehReader: itemKey(g) }, "", `${location.pathname}${location.search}#eh-reader`);
      state.readerPushed = true;
    } catch {
      state.readerPushed = false;
    }
    try {
      const data = await (await fetch(apiUrl({
        action: "detail",
        gid: g.gid || g.id,
        token: g.token,
      }))).json();
      if (!data.ok) throw new Error(data.error || "打开失败");
      const images = data.images || [];
      const extra = data.truncated ? "（部分页因超时未全部列出）" : "";
      readerMeta.textContent = images.length ? `${images.length} 页${extra}` : "";
      if (data.title) readerTitle.textContent = data.title;
      if (data.url) readerOrigin.href = data.url;
      if (Array.isArray(data.tags) && data.tags.length) {
        g.tags = data.tags;
        renderReaderAuthors(data.tags);
        patchStoredTags(g.gid || g.id, g.token, authorOnlyTags(data.tags));
      }
      if (!images.length) {
        readerPages.innerHTML = '<p class="empty">没有可显示的图片。可用右上角打开原站。</p>';
        return;
      }
      const frag = document.createDocumentFragment();
      images.forEach((im) => {
        const fig = document.createElement("figure");
        fig.className = "reader-page";
        const img = document.createElement("img");
        img.alt = `第 ${im.index} 页`;
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.src = apiUrl({ action: "imgfile", view: im.viewPath });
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
    readerAuthors.innerHTML = "";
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
        fetch(apiUrl({ action: "meta", gid: item.gid || item.id, token: item.token }))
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
  favBtn.addEventListener("click", () => openSaved("favorites"));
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
  updateSavedButtons();
  loadList({ append: false });
})();
