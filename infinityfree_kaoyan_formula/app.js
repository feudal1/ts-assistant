(() => {
  const VERSION = "20261207-formula1";
  const BOOK_KEY = "kaoyan-formula-book";
  const ACCENT = { math: "#7c3aed", mechanical: "#0f766e" };
  const BOOK_LABEL = { math: "考研数学一", mechanical: "考研机械设计基础" };

  const els = {
    toolbar: document.getElementById("toolbar"),
    search: document.getElementById("searchInput"),
    searchMeta: document.getElementById("searchMeta"),
    jump: document.getElementById("jumpNav"),
    sections: document.getElementById("sections"),
  };

  /** @type {{ math: any[], mechanical: any[] }} */
  let data = { math: [], mechanical: [] };
  let book = readBook();
  let openMap = {};

  function readBook() {
    try {
      const q = new URLSearchParams(window.location.search).get("book");
      if (q === "math" || q === "mechanical") return q;
      const saved = localStorage.getItem(BOOK_KEY);
      return saved === "mechanical" ? "mechanical" : "math";
    } catch {
      return "math";
    }
  }

  function saveBook(next) {
    book = next;
    try {
      localStorage.setItem(BOOK_KEY, next);
    } catch {
      /* ignore */
    }
  }

  function countItems(sections) {
    return sections.reduce((n, s) => n + (s.items?.length ?? 0), 0);
  }

  function searchText(item) {
    const kw = (item.keywords ?? []).join("\n");
    return `${item.title}\n${item.note ?? ""}\n${item.formula}\n${kw}`.toLowerCase();
  }

  function filterSections(sections, query) {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return sections;
    return sections
      .map((sec) => ({
        ...sec,
        items: (sec.items ?? []).filter((it) => tokens.every((t) => searchText(it).includes(t))),
      }))
      .filter((sec) => sec.items.length > 0);
  }

  function typeset(el) {
    if (!window.renderMathInElement) return;
    window.renderMathInElement(el, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "\\[", right: "\\]", display: true },
        { left: "\\(", right: "\\)", display: false },
      ],
      throwOnError: false,
    });
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fallback */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function exportMarkdown(sections) {
    const lines = [`# ${BOOK_LABEL[book]}公式大全`, "", `直连版 ${VERSION}，共 ${countItems(sections)} 条。`, ""];
    for (const sec of sections) {
      lines.push(`## ${sec.title}`, "");
      for (const it of sec.items ?? []) {
        lines.push(`- **${it.title}**`, "", `$$\n${it.formula}\n$$`, "");
        if (it.note) lines.push(it.note, "");
      }
    }
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${book === "math" ? "考研数学一" : "考研机械设计基础"}公式大全.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function renderToolbar(sourceSections) {
    const accent = ACCENT[book];
    els.toolbar.replaceChildren();
    for (const b of /** @type {const} */ (["math", "mechanical"])) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = b === book ? "book-active primary" : "";
      if (b === book) btn.style.backgroundColor = accent;
      btn.textContent = `${BOOK_LABEL[b]} · ${countItems(data[b])}`;
      btn.addEventListener("click", () => {
        saveBook(b);
        openMap = {};
        render();
      });
      els.toolbar.append(btn);
    }
    const exp = document.createElement("button");
    exp.type = "button";
    exp.textContent = "导出 Markdown";
    exp.addEventListener("click", () => exportMarkdown(sourceSections));
    els.toolbar.append(exp);
    const printBtn = document.createElement("button");
    printBtn.type = "button";
    printBtn.textContent = "打印";
    printBtn.addEventListener("click", () => {
      for (const sec of sourceSections) openMap[sec.id] = true;
      render();
      setTimeout(() => window.print(), 120);
    });
    els.toolbar.append(printBtn);
    const expand = document.createElement("button");
    expand.type = "button";
    expand.textContent = "全部展开";
    expand.addEventListener("click", () => {
      for (const sec of sourceSections) openMap[sec.id] = true;
      render();
    });
    els.toolbar.append(expand);
    const collapse = document.createElement("button");
    collapse.type = "button";
    collapse.textContent = "全部收起";
    collapse.addEventListener("click", () => {
      openMap = {};
      render();
    });
    els.toolbar.append(collapse);
  }

  function isOpen(sec, index, searching) {
    if (searching) return true;
    return openMap[sec.id] ?? index < 2;
  }

  function render() {
    const accent = ACCENT[book];
    const source = data[book] ?? [];
    const query = els.search.value;
    const searching = query.trim().length > 0;
    const visible = filterSections(source, query);
    const total = countItems(source);
    const visibleCount = countItems(visible);

    renderToolbar(source);

    els.searchMeta.textContent = searching
      ? `${BOOK_LABEL[book]}：搜索命中 ${visibleCount} / ${total} 条`
      : `${BOOK_LABEL[book]}：共 ${total} 条，点击章节可折叠`;

    els.jump.replaceChildren();
    for (const sec of visible) {
      const a = document.createElement("a");
      a.href = `#${sec.id}`;
      a.style.color = accent;
      a.style.borderColor = `${accent}35`;
      a.textContent = `${sec.title.replace(/^.*? · /, "")} ${sec.items.length}`;
      els.jump.append(a);
    }

    els.sections.replaceChildren();
    if (visible.length === 0) {
      const empty = document.createElement("div");
      empty.className = "formula-empty";
      empty.textContent = "没搜到。试试更短的词，比如「极限」「齿轮」「轴承」。";
      els.sections.append(empty);
      return;
    }

    visible.forEach((sec, secIndex) => {
      const open = isOpen(sec, secIndex, searching);
      const section = document.createElement("section");
      section.className = "formula-section";
      section.id = sec.id;

      const head = document.createElement("button");
      head.type = "button";
      head.className = "formula-section-head";
      head.style.background = open ? `${accent}0d` : "#fff";
      head.innerHTML = `<span style="color:${accent};font-weight:700">${open ? "▾" : "▸"}</span><strong>${sec.title}</strong><span class="muted">${sec.items.length} 条</span>`;
      head.addEventListener("click", () => {
        openMap[sec.id] = !open;
        render();
      });
      section.append(head);

      if (open) {
        const items = document.createElement("div");
        items.className = "formula-items";
        for (const it of sec.items) {
          const article = document.createElement("article");
          article.className = "formula-item";
          const row = document.createElement("div");
          row.className = "formula-item-head";
          const title = document.createElement("strong");
          title.textContent = it.title;
          const sp = document.createElement("span");
          sp.className = "sp";
          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.textContent = "复制";
          copyBtn.addEventListener("click", () => {
            void copyText(`${it.title}\n$${it.formula}$`).then((ok) => {
              copyBtn.textContent = ok ? "已复制" : "失败";
              setTimeout(() => {
                copyBtn.textContent = "复制";
              }, 1200);
            });
          });
          row.append(title, sp, copyBtn);
          article.append(row);

          const math = document.createElement("div");
          math.className = "formula-math";
          math.textContent = `\\[${it.formula}\\]`;
          article.append(math);

          if (it.note) {
            const note = document.createElement("div");
            note.className = "muted";
            note.textContent = it.note;
            article.append(note);
          }
          items.append(article);
        }
        section.append(items);
        typeset(items);
      }
      els.sections.append(section);
    });
  }

  els.search.addEventListener("input", () => render());

  fetch(`formulas.json?v=${encodeURIComponent(VERSION)}`)
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    })
    .then((json) => {
      data = json;
      render();
    })
    .catch(() => {
      els.sections.innerHTML =
        '<div class="formula-empty">加载 formulas.json 失败，请先运行 npx tsx scripts/export-ifree-static-data.mts</div>';
    });
})();