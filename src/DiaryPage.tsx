import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MarkdownContent from "./MarkdownContent";
import {
  createEmptyDiary,
  inferDiaryTitle,
  loadDiaryState,
  persistDiaryLabel,
  saveDiaryState,
  sortDiaryEntries,
  type DiaryEntry,
  DIARY_STORAGE_KEY,
} from "./diaryStorage";
import { onDocChanged } from "./docBus";

type DiaryViewMode = "preview" | "source" | "split";

function previewSnippet(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`|[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
}

export default function DiaryPage() {
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [viewMode, setViewMode] = useState<DiaryViewMode>("preview");
  const [query, setQuery] = useState("");
  const [storageStatus, setStorageStatus] = useState(() => `加载中…（${persistDiaryLabel()}）`);
  const skipDiarySave = useRef(false);

  const selected = useMemo(
    () => entries.find((entry) => entry.id === selectedId) ?? null,
    [entries, selectedId],
  );

  const sorted = useMemo(() => sortDiaryEntries(entries), [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return sorted;
    }
    return sorted.filter((entry) => {
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.date.includes(q) ||
        entry.markdown.toLowerCase().includes(q)
      );
    });
  }, [query, sorted]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const state = await loadDiaryState();
        if (cancelled) {
          return;
        }
        setEntries(state.entries);
        setSelectedId(state.selectedId);
        setStorageStatus(`已保存到${persistDiaryLabel()}`);
      } catch (err) {
        if (!cancelled) {
          setStorageStatus(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setHydrated(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return onDocChanged((id) => {
      if (id !== DIARY_STORAGE_KEY) return;
      void loadDiaryState().then((state) => {
        skipDiarySave.current = true;
        setEntries(state.entries);
        setSelectedId(state.selectedId);
      });
    });
  }, []);

  useEffect(() => {
    if (!hydrated) {
      return;
    }
    if (skipDiarySave.current) {
      skipDiarySave.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void saveDiaryState(entries, selectedId)
        .then((merged) => {
          if (JSON.stringify(merged) !== JSON.stringify(entries)) {
            skipDiarySave.current = true;
            setEntries(merged);
          }
          setStorageStatus(`已保存到${persistDiaryLabel()}`);
        })
        .catch((err) =>
          setStorageStatus(err instanceof Error ? err.message : String(err)),
        );
    }, 400);
    return () => window.clearTimeout(timer);
  }, [entries, selectedId, hydrated]);

  const patchSelected = useCallback((patch: Partial<DiaryEntry>) => {
    setEntries((prev) =>
      prev.map((entry) => {
        if (entry.id !== selectedId) {
          return entry;
        }
        return { ...entry, ...patch, updatedAt: Date.now() };
      }),
    );
  }, [selectedId]);

  const handleCreate = useCallback(() => {
    const next = createEmptyDiary();
    setEntries((prev) => [next, ...prev]);
    setSelectedId(next.id);
    setViewMode("source");
  }, []);

  const handleDelete = useCallback(() => {
    if (!selected) {
      return;
    }
    if (!window.confirm(`删除日记「${selected.title}」？`)) {
      return;
    }
    setEntries((prev) => {
      const next = prev.filter((entry) => entry.id !== selected.id);
      const fallback = sortDiaryEntries(next)[0];
      setSelectedId(fallback?.id ?? null);
      return next;
    });
  }, [selected]);

  const handleMarkdownChange = useCallback(
    (markdown: string) => {
      if (!selected) {
        return;
      }
      const patch: Partial<DiaryEntry> = { markdown };
      if (!selected.title.trim() || selected.title === "新日记") {
        const inferred = inferDiaryTitle(markdown);
        if (inferred && inferred !== "无标题日记") {
          patch.title = inferred;
        }
      }
      patchSelected(patch);
    },
    [patchSelected, selected],
  );

  async function handlePasteFromClipboard() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setStorageStatus("剪贴板没有文本");
        return;
      }
      const now = Date.now();
      const next: DiaryEntry = {
        ...createEmptyDiary(now),
        title: inferDiaryTitle(text),
        markdown: text.endsWith("\n") ? text : `${text}\n`,
      };
      setEntries((prev) => [next, ...prev]);
      setSelectedId(next.id);
      setViewMode("preview");
    } catch (err) {
      setStorageStatus(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="diary-shell">
      <aside className="diary-list-panel">
        <div className="diary-list-head">
          <h2>日记</h2>
          <button type="button" className="primary" onClick={handleCreate}>
            新建
          </button>
        </div>
        <p className="toolbar-muted">{storageStatus}</p>
        <input
          className="diary-search"
          type="search"
          placeholder="搜索标题或正文"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="button" className="diary-paste-btn" onClick={() => void handlePasteFromClipboard()}>
          从剪贴板新建
        </button>
        <ul className="diary-list">
          {filtered.map((entry) => {
            const snippet = previewSnippet(entry.markdown);
            return (
              <li key={entry.id}>
                <button
                  type="button"
                  className={
                    entry.id === selectedId ? "diary-list-item diary-list-item--active" : "diary-list-item"
                  }
                  onClick={() => {
                    setSelectedId(entry.id);
                    setViewMode("preview");
                  }}
                >
                  <span className="diary-list-date">{entry.date}</span>
                  <span className="diary-list-title">{entry.title || "无标题日记"}</span>
                  {snippet ? <span className="diary-list-snippet">{snippet}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        {filtered.length === 0 ? <p className="toolbar-muted">没有匹配的日记</p> : null}
      </aside>

      <section className="diary-editor-panel">
        {selected ? (
          <>
            <div className="diary-editor-meta">
              <input
                className="diary-title-input"
                type="text"
                value={selected.title}
                onChange={(event) => patchSelected({ title: event.target.value })}
                placeholder="日记标题"
              />
              <input
                className="diary-date-input"
                type="date"
                value={selected.date}
                onChange={(event) => patchSelected({ date: event.target.value })}
              />
              <div className="workflow-editor-tabs diary-view-tabs">
                <button
                  type="button"
                  className={viewMode === "preview" ? "workflow-editor-tab workflow-editor-tab--active" : "workflow-editor-tab"}
                  onClick={() => setViewMode("preview")}
                >
                  预览
                </button>
                <button
                  type="button"
                  className={viewMode === "source" ? "workflow-editor-tab workflow-editor-tab--active" : "workflow-editor-tab"}
                  onClick={() => setViewMode("source")}
                >
                  源码
                </button>
                <button
                  type="button"
                  className={viewMode === "split" ? "workflow-editor-tab workflow-editor-tab--active" : "workflow-editor-tab"}
                  onClick={() => setViewMode("split")}
                >
                  分栏
                </button>
              </div>
              <button type="button" className="diary-delete-btn" onClick={handleDelete}>
                删除
              </button>
            </div>
            <p className="toolbar-muted">
              可直接粘贴 Markdown。源码里编辑，预览按 Markdown 渲染（表格、链接、Mermaid 流程图）。
            </p>
            <div
              className={
                viewMode === "split" ? "diary-editor-body diary-editor-body--split" : "diary-editor-body"
              }
            >
              {viewMode !== "preview" ? (
                <textarea
                  className="diary-source"
                  value={selected.markdown}
                  onChange={(event) => handleMarkdownChange(event.target.value)}
                  placeholder="在此粘贴或编写 Markdown…"
                  spellCheck={false}
                />
              ) : null}
              {viewMode !== "source" ? (
                <div className="diary-preview">
                  {selected.markdown.trim() ? (
                    <MarkdownContent markdown={selected.markdown} />
                  ) : (
                    <p className="toolbar-muted">还没有内容。切换到「源码」粘贴 Markdown，或点「从剪贴板新建」。</p>
                  )}
                </div>
              ) : null}
            </div>
          </>
        ) : (
          <div className="diary-empty">
            <p>还没有日记。</p>
            <button type="button" className="primary" onClick={handleCreate}>
              新建一篇
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
