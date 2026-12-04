import { useEffect, useMemo, useState, type CSSProperties } from "react";
import MathText from "./MathText";
import { MATH_FORMULA_SECTIONS } from "./kaoyanFormulaMath";
import { MECHANICAL_FORMULA_SECTIONS } from "./kaoyanFormulaMechanical";
import {
  countFormulaItems,
  formulaSearchText,
  type KaoyanFormulaBook,
  type KaoyanFormulaItem,
  type KaoyanFormulaSection,
} from "./kaoyanFormulaData";
import {
  KAOYAN_FORMULA_OPEN_EVENT,
  readKaoyanFormulaBook,
  rememberKaoyanFormulaBook,
} from "./kaoyanFormulaNav";

const ACCENT: Record<KaoyanFormulaBook, string> = {
  math: "#7c3aed",
  mechanical: "#0f766e",
};

const BOOK_LABEL: Record<KaoyanFormulaBook, string> = {
  math: "考研数学一",
  mechanical: "考研机械设计基础",
};

function itemPlainText(item: KaoyanFormulaItem): string {
  const note = item.note ? `\n  提示：${item.note.replace(/\$|\\\[|\\\]|\\\(|\\\)/g, "")}` : "";
  return `- **${item.title}**\n\n  $$\n  ${item.formula}\n  $$\n${note}`;
}

function exportMarkdown(book: KaoyanFormulaBook, sections: readonly KaoyanFormulaSection[]): void {
  const lines = [
    `# ${BOOK_LABEL[book]}公式大全`,
    "",
    `本地整理版，共 ${countFormulaItems(sections)} 条。由工作助手「考研公式大全」页面导出。`,
    "",
  ];
  for (const sec of sections) {
    lines.push(`## ${sec.title}`, "");
    for (const it of sec.items) lines.push(itemPlainText(it), "");
  }
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${book === "math" ? "考研数学一" : "考研机械设计基础"}公式大全.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

function tokensOf(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function filterSections(sections: readonly KaoyanFormulaSection[], query: string): KaoyanFormulaSection[] {
  const tokens = tokensOf(query);
  if (!tokens.length) return [...sections];
  return sections
    .map((sec) => ({
      ...sec,
      items: sec.items.filter((it) => {
        const hay = formulaSearchText(it);
        return tokens.every((t) => hay.includes(t));
      }),
    }))
    .filter((sec) => sec.items.length > 0);
}

const smallButton = (accent: string, active = false): CSSProperties => ({
  font: "inherit",
  fontSize: "0.82rem",
  padding: "7px 12px",
  borderRadius: 999,
  border: `1px solid ${accent}`,
  background: active ? accent : "#fff",
  color: active ? "#fff" : accent,
  cursor: "pointer",
  whiteSpace: "nowrap",
});

export default function KaoyanFormulaPage() {
  const [book, setBookState] = useState<KaoyanFormulaBook>(() => readKaoyanFormulaBook());
  const [query, setQuery] = useState("");
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState("");

  const setBook = (next: KaoyanFormulaBook) => {
    setBookState(next);
    rememberKaoyanFormulaBook(next);
    setOpenSections({});
  };

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<KaoyanFormulaBook>).detail;
      if (detail === "math" || detail === "mechanical") setBook(detail);
    };
    window.addEventListener(KAOYAN_FORMULA_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(KAOYAN_FORMULA_OPEN_EVENT, onOpen);
  }, []);

  const sourceSections = book === "math" ? MATH_FORMULA_SECTIONS : MECHANICAL_FORMULA_SECTIONS;
  const visibleSections = useMemo(() => filterSections(sourceSections, query), [sourceSections, query]);
  const total = countFormulaItems(sourceSections);
  const visibleCount = countFormulaItems(visibleSections);
  const accent = ACCENT[book];
  const searching = tokensOf(query).length > 0;

  const isOpen = (sec: KaoyanFormulaSection, index: number) => {
    if (searching) return true;
    return openSections[sec.id] ?? index < 2;
  };

  const toggleAll = (open: boolean) => {
    const next: Record<string, boolean> = {};
    for (const sec of sourceSections) next[sec.id] = open;
    setOpenSections(next);
  };

  const copyItem = async (secId: string, idx: number, it: KaoyanFormulaItem) => {
    const id = `${secId}:${idx}`;
    if (await copyText(`${it.title}\n$${it.formula}$`)) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((v) => (v === id ? "" : v)), 1200);
    }
  };

  return (
    <div style={{ maxWidth: 1060, margin: "0 auto", padding: "18px 16px 52px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <h1 style={{ margin: 0, fontSize: "1.45rem", color: accent }}>考研公式大全</h1>
        <span style={{ color: "#68758a", fontSize: "0.86rem" }}>本地内置 · 离线可用 · 可搜索/复制/导出</span>
        <div style={{ flex: 1 }} />
        <button type="button" onClick={() => exportMarkdown(book, sourceSections)} style={smallButton(accent)}>
          导出 Markdown
        </button>
        <button
          type="button"
          onClick={() => {
            toggleAll(true);
            window.setTimeout(() => window.print(), 80);
          }}
          style={smallButton(accent)}
        >
          打印
        </button>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        {(Object.keys(BOOK_LABEL) as KaoyanFormulaBook[]).map((b) => (
          <button key={b} type="button" onClick={() => setBook(b)} style={smallButton(ACCENT[b], b === book)}>
            {BOOK_LABEL[b]} · {countFormulaItems(b === "math" ? MATH_FORMULA_SECTIONS : MECHANICAL_FORMULA_SECTIONS)}
          </button>
        ))}
        <button type="button" onClick={() => toggleAll(true)} style={smallButton(accent)}>
          全部展开
        </button>
        <button type="button" onClick={() => toggleAll(false)} style={smallButton(accent)}>
          全部收起
        </button>
      </div>

      <div style={{ position: "sticky", top: 0, zIndex: 2, background: "rgba(246,248,250,0.96)", padding: "8px 0 10px", backdropFilter: "blur(4px)" }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索公式/知识点：泰勒、格林、齿轮、轴承、疲劳……多个词空格分隔"
          style={{
            width: "100%",
            boxSizing: "border-box",
            font: "inherit",
            fontSize: "0.95rem",
            padding: "11px 14px",
            borderRadius: 12,
            border: `1px solid ${accent}55`,
            color: "#2d3748",
            boxShadow: "0 1px 3px rgba(30,40,60,0.06)",
          }}
        />
        <div style={{ marginTop: 6, fontSize: "0.8rem", color: "#68758a" }}>
          {BOOK_LABEL[book]}：{searching ? `搜索命中 ${visibleCount} / ${total} 条` : `共 ${total} 条，点击章节可折叠`}
        </div>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "4px 0 14px" }}>
        {visibleSections.map((sec) => (
          <a
            key={sec.id}
            href={`#${sec.id}`}
            style={{
              color: accent,
              textDecoration: "none",
              fontSize: "0.78rem",
              border: `1px solid ${accent}35`,
              background: "#fff",
              borderRadius: 999,
              padding: "4px 9px",
            }}
          >
            {sec.title.replace(/^.*? · /, "")} {sec.items.length}
          </a>
        ))}
      </div>

      {visibleSections.length === 0 ? (
        <div style={{ padding: "34px 18px", textAlign: "center", color: "#7b8798", background: "#fff", borderRadius: 12 }}>
          没搜到。试试更短的词，比如“极限”“齿轮”“轴承”。
        </div>
      ) : null}

      {visibleSections.map((sec, secIndex) => {
        const open = isOpen(sec, secIndex);
        return (
          <section
            key={sec.id}
            id={sec.id}
            style={{
              marginBottom: 14,
              background: "#fff",
              border: "1px solid #e0e6ed",
              borderRadius: 14,
              overflow: "hidden",
              boxShadow: "0 1px 4px rgba(35,45,65,0.04)",
            }}
          >
            <button
              type="button"
              onClick={() => setOpenSections((v) => ({ ...v, [sec.id]: !open }))}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "12px 14px",
                border: "none",
                background: open ? `${accent}0d` : "#fff",
                color: "#273244",
                font: "inherit",
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <span style={{ color: accent, fontWeight: 700 }}>{open ? "▾" : "▸"}</span>
              <span style={{ fontWeight: 700 }}>{sec.title}</span>
              <span style={{ fontSize: "0.78rem", color: "#78859a" }}>{sec.items.length} 条</span>
            </button>
            {open ? (
              <div style={{ padding: "2px 14px 12px" }}>
                {sec.items.map((it, idx) => {
                  const id = `${sec.id}:${idx}`;
                  return (
                    <article key={`${it.title}-${idx}`} style={{ borderTop: "1px solid #edf0f4", padding: "11px 0" }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <strong style={{ color: "#293548", fontSize: "0.94rem" }}>{it.title}</strong>
                        <div style={{ flex: 1 }} />
                        <button
                          type="button"
                          onClick={() => void copyItem(sec.id, idx, it)}
                          style={{ ...smallButton(accent), padding: "4px 9px", fontSize: "0.75rem" }}
                          title="复制标题和 LaTeX 公式"
                        >
                          {copiedId === id ? "已复制" : "复制"}
                        </button>
                      </div>
                      <div style={{ overflowX: "auto", padding: "2px 0", color: "#202938", fontSize: "0.98rem" }}>
                        <MathText text={`\\[${it.formula}\\]`} />
                      </div>
                      {it.note ? (
                        <div style={{ color: "#66748a", fontSize: "0.82rem", lineHeight: 1.55 }}>
                          <MathText text={it.note} />
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            ) : null}
          </section>
        );
      })}

      <footer style={{ marginTop: 20, color: "#7c8797", fontSize: "0.78rem", lineHeight: 1.6 }}>
        内容为考研常用公式本地整理版，随应用打包进 APK；不同教材符号/系数可能略有差异，答题以报考院校指定教材为准。
      </footer>
    </div>
  );
}
