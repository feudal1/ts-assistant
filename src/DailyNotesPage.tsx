import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onDocChanged } from "./docBus";
import {
  createEmptyDailyNote,
  DAILY_NOTES_STORAGE_KEY,
  inferDailyTitle,
  loadDailyNotesState,
  persistDailyNotesLabel,
  saveDailyNotesState,
  sortDailyNotes,
  type DailyNote,
} from "./dailyNotesStorage";

function snippet(body: string): string {
  return body.replace(/\s+/g, " ").trim().slice(0, 72);
}

export default function DailyNotesPage() {
  const [entries, setEntries] = useState<DailyNote[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [query, setQuery] = useState("");
  const [storageStatus, setStorageStatus] = useState(() => `加载中…（${persistDailyNotesLabel()}）`);
  const skipSave = useRef(false);

  const selected = useMemo(
    () => entries.find((entry) => entry.id === selectedId) ?? null,
    [entries, selectedId],
  );

  const sorted = useMemo(() => sortDailyNotes(entries), [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((entry) => {
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.body.toLowerCase().includes(q)
      );
    });
  }, [sorted, query]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const state = await loadDailyNotesState();
        if (cancelled) return;
        setEntries(state.entries);
        setSelectedId(state.selectedId);
        setStorageStatus(`已保存到${persistDailyNotesLabel()}`);
      } catch (err) {
        if (!cancelled) setStorageStatus(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return onDocChanged((id) => {
      if (id !== DAILY_NOTES_STORAGE_KEY) return;
      void loadDailyNotesState().then((state) => {
        skipSave.current = true;
        setEntries(state.entries);
        setSelectedId(state.selectedId);
      });
    });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void saveDailyNotesState(entries, selectedId)
        .then((merged) => {
          if (JSON.stringify(merged) !== JSON.stringify(entries)) {
            skipSave.current = true;
            setEntries(merged);
          }
          setStorageStatus(`已保存到${persistDailyNotesLabel()}`);
        })
        .catch((err) => setStorageStatus(err instanceof Error ? err.message : String(err)));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [entries, selectedId, hydrated]);

  const patchSelected = useCallback(
    (patch: Partial<DailyNote>) => {
      setEntries((prev) =>
        prev.map((entry) => {
          if (entry.id !== selectedId) return entry;
          return { ...entry, ...patch, updatedAt: Date.now() };
        }),
      );
    },
    [selectedId],
  );

  const handleCreate = useCallback(() => {
    const next = createEmptyDailyNote("一般");
    setEntries((prev) => [next, ...prev]);
    setSelectedId(next.id);
  }, []);

  const handleDelete = useCallback(() => {
    if (!selected) return;
    if (!window.confirm(`删除一般笔记「${selected.title}」？`)) return;
    setEntries((prev) => {
      const next = prev.filter((entry) => entry.id !== selected.id);
      const fallback = sortDailyNotes(next)[0];
      setSelectedId(fallback?.id ?? null);
      return next;
    });
  }, [selected]);

  return (
    <div className="daily-notes-shell">
      <aside className="daily-notes-list-panel">
        <div className="daily-notes-list-head">
          <h2>一般笔记</h2>
          <button type="button" className="primary" onClick={handleCreate}>
            新建
          </button>
        </div>
        <p className="toolbar-muted">{storageStatus}</p>
        <input
          className="daily-notes-search"
          type="search"
          placeholder="搜索标题或正文"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="daily-notes-list">
          {filtered.map((entry) => {
            const snip = snippet(entry.body);
            return (
              <li key={entry.id}>
                <button
                  type="button"
                  className={
                    entry.id === selectedId
                      ? "daily-notes-item daily-notes-item--active"
                      : "daily-notes-item"
                  }
                  onClick={() => setSelectedId(entry.id)}
                >
                  <span className="daily-notes-item-title">{entry.title || "无标题笔记"}</span>
                  {snip ? <span className="daily-notes-item-snippet">{snip}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        {filtered.length === 0 ? <p className="toolbar-muted">没有匹配的笔记</p> : null}
      </aside>

      <section className="daily-notes-editor-panel">
        {selected ? (
          <>
            <div className="daily-notes-editor-meta">
              <input
                className="daily-notes-title-input"
                type="text"
                value={selected.title}
                onChange={(event) => patchSelected({ title: event.target.value })}
                placeholder="标题"
              />
              <button type="button" className="daily-notes-delete-btn" onClick={handleDelete}>
                删除
              </button>
            </div>
            <textarea
              className="daily-notes-body"
              value={selected.body}
              onChange={(event) => {
                const body = event.target.value;
                const patch: Partial<DailyNote> = { body };
                if (!selected.title.trim() || selected.title === "新笔记") {
                  const inferred = inferDailyTitle(body);
                  if (inferred && inferred !== "无标题笔记") patch.title = inferred;
                }
                patchSelected(patch);
              }}
              placeholder="记一点…"
              spellCheck={false}
            />
          </>
        ) : (
          <div className="daily-notes-empty">
            <p>还没有一般笔记。</p>
            <button type="button" className="primary" onClick={handleCreate}>
              新建一条
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
