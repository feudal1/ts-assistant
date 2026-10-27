import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getElectronApi } from "./electronApi";

/**
 * AI 记忆库 = <my_data>/ai_memory/memories.jsonl，一行一条 JSON：{id, ts, source, title, content, tags}。
 * AI（ZCode 会话）用 my_typescript/scripts/ai-memory.ts 加/查/删记忆；页面负责查看、搜索、
 * 手动增删改，定时重读文件，AI 新加的记忆会自动出现。本机 my_data 在 C 盘，另一台电脑在 E 盘。
 */

const MEMORY_FILE_CANDIDATES = [
  "C:/my_data/ai_memory/memories.jsonl",
  "E:/my_data/ai_memory/memories.jsonl",
];

type MemoryEntry = {
  id: string;
  ts: number;
  source: "ai" | "user";
  title: string;
  content: string;
  tags: string[];
};

function parseMemoryLines(text: string): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const raw = JSON.parse(t) as Partial<MemoryEntry>;
      if (typeof raw.content === "string" && raw.content.trim()) {
        entries.push({
          id: typeof raw.id === "string" && raw.id ? raw.id : String(raw.ts ?? 0),
          ts: typeof raw.ts === "number" ? raw.ts : 0,
          source: raw.source === "user" ? "user" : "ai",
          title: typeof raw.title === "string" ? raw.title : "",
          content: raw.content,
          tags: Array.isArray(raw.tags) ? raw.tags.filter((x): x is string => typeof x === "string") : [],
        });
      }
    } catch {
      // 坏行跳过
    }
  }
  return entries;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function parseTags(raw: string): string[] {
  return raw.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}

export default function AiMemoryPage() {
  const [file, setFile] = useState("");
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [addTitle, setAddTitle] = useState("");
  const [addContent, setAddContent] = useState("");
  const [addTags, setAddTags] = useState("");
  const [addSource, setAddSource] = useState<"user" | "ai">("user");
  const [editingId, setEditingId] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editTags, setEditTags] = useState("");
  /** 没有 Electron 文件 API（Web 模式）时提示，页面其余功能用不了 */
  const [noFileApi, setNoFileApi] = useState(false);
  const fileRef = useRef("");

  const flash = useCallback((ok: boolean, text: string) => {
    setStatus({ ok, text });
    window.setTimeout(() => setStatus(null), 6000);
  }, []);

  const load = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.readTextFile || !api.pathExists || !api.writeTextFile) {
      setNoFileApi(true);
      return;
    }
    setNoFileApi(false);
    try {
      let target = fileRef.current;
      if (!target) {
        for (const candidate of MEMORY_FILE_CANDIDATES) {
          if (await api.pathExists(candidate)) {
            target = candidate;
            break;
          }
        }
        if (!target) target = MEMORY_FILE_CANDIDATES[0];
        fileRef.current = target;
        setFile(target);
      }
      if (!(await api.pathExists(target))) {
        setMemories([]);
        return;
      }
      const text = await api.readTextFile(target);
      const entries = parseMemoryLines(text);
      entries.sort((a, b) => b.ts - a.ts);
      setMemories(entries);
    } catch {
      setMemories([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      if (!editingId) void load();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, editingId, load]);

  const addMemory = useCallback(async () => {
    const content = addContent.trim();
    if (!content) {
      flash(false, "内容不能为空");
      return;
    }
    const entry: MemoryEntry = {
      id: newId(),
      ts: Date.now(),
      source: addSource,
      title: addTitle.trim(),
      content,
      tags: parseTags(addTags),
    };
    const api = getElectronApi();
    if (!api?.readTextFile || !api.writeTextFile || !api.pathExists) {
      flash(false, "需要在 Electron 桌面端使用");
      return;
    }
    try {
      const target = fileRef.current || MEMORY_FILE_CANDIDATES[0];
      const old = (await api.pathExists(target)) ? await api.readTextFile(target) : "";
      const text = old && !old.endsWith("\n") ? `${old}\n${JSON.stringify(entry)}\n` : `${old}${JSON.stringify(entry)}\n`;
      await api.writeTextFile(target, text);
      setAddTitle("");
      setAddContent("");
      setAddTags("");
      await load();
      flash(true, "已记下");
    } catch (err) {
      flash(false, err instanceof Error ? err.message : String(err));
    }
  }, [addContent, addSource, addTags, addTitle, flash, load]);

  const startEdit = useCallback((entry: MemoryEntry) => {
    setEditingId(entry.id);
    setEditTitle(entry.title);
    setEditContent(entry.content);
    setEditTags(entry.tags.join(","));
  }, []);

  const cancelEdit = useCallback(() => {
    setEditingId("");
  }, []);

  /** 编辑/删除前先重读磁盘，避免覆盖 AI 刚追加的记忆 */
  const readFresh = useCallback(async (): Promise<MemoryEntry[] | null> => {
    const api = getElectronApi();
    if (!api?.readTextFile || !api.pathExists || !api.writeTextFile) return null;
    try {
      const target = fileRef.current || MEMORY_FILE_CANDIDATES[0];
      if (!(await api.pathExists(target))) return [];
      return parseMemoryLines(await api.readTextFile(target));
    } catch {
      return null;
    }
  }, []);

  const saveEdit = useCallback(async () => {
    const fresh = await readFresh();
    if (!fresh) {
      flash(false, "需要在 Electron 桌面端使用");
      return;
    }
    const next = fresh.map((entry) =>
      entry.id === editingId
        ? { ...entry, title: editTitle.trim(), content: editContent.trim(), tags: parseTags(editTags) }
        : entry,
    );
    try {
      const api = getElectronApi();
      const sorted = [...next].sort((a, b) => a.ts - b.ts);
      await api!.writeTextFile(fileRef.current || MEMORY_FILE_CANDIDATES[0], sorted.map((e) => JSON.stringify(e)).join("\n") + (sorted.length ? "\n" : ""));
      setEditingId("");
      await load();
      flash(true, "已保存");
    } catch (err) {
      flash(false, err instanceof Error ? err.message : String(err));
    }
  }, [editContent, editTags, editTitle, editingId, flash, load, readFresh]);

  const removeMemory = useCallback(
    async (id: string) => {
      const fresh = await readFresh();
      if (!fresh) {
        flash(false, "需要在 Electron 桌面端使用");
        return;
      }
      try {
        const api = getElectronApi();
        const sorted = fresh.filter((entry) => entry.id !== id).sort((a, b) => a.ts - b.ts);
        await api!.writeTextFile(fileRef.current || MEMORY_FILE_CANDIDATES[0], sorted.map((e) => JSON.stringify(e)).join("\n") + (sorted.length ? "\n" : ""));
        if (editingId === id) setEditingId("");
        await load();
        flash(true, "已删除");
      } catch (err) {
        flash(false, err instanceof Error ? err.message : String(err));
      }
    },
    [editingId, flash, load, readFresh],
  );

  const visible = useMemo(() => {
    const kw = filter.trim().toLowerCase();
    if (!kw) return memories;
    return memories.filter((m) => `${m.title} ${m.content} ${m.tags.join(" ")}`.toLowerCase().includes(kw));
  }, [memories, filter]);

  /** 高频标签条：点一下按该标签筛选 */
  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of memories) {
      for (const tag of entry.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16);
  }, [memories]);

  if (noFileApi) {
    return (
      <div className="part-drawing-page mate-annotation-page">
        <header className="part-drawing-header">
          <div>
            <h1 className="part-drawing-title">AI 记忆库</h1>
            <p className="part-drawing-subtitle">Web 模式读不了本地记忆文件，请在 Electron 桌面端打开本页。</p>
          </div>
        </header>
      </div>
    );
  }

  return (
    <div className="part-drawing-page mate-annotation-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">AI 记忆库</h1>
          <p className="part-drawing-subtitle">
            AI（ZCode 会话）把值得跨会话记住的事实写进记忆文件，页面查看、搜索、手动增删改，AI 新加的会自动出现。
            <span style={{ fontFamily: "monospace", color: "#64748b" }}>{file || "…"}</span>
          </p>
        </div>
        <div className="part-drawing-actions" style={{ alignItems: "center" }}>
          {status ? (
            <span style={{ fontSize: 12, color: status.ok ? "#166534" : "#b91c1c" }}>{status.text}</span>
          ) : null}
          <label style={{ fontSize: 12, color: "#334155" }}>
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> 自动刷新
          </label>
          <button type="button" className="part-drawing-btn" onClick={() => void load()}>
            刷新
          </button>
        </div>
      </header>

      <div style={{ maxWidth: 980, margin: "0 auto", width: "100%", padding: "0 12px 16px", display: "grid", gap: 12, overflowY: "auto" }}>
        <details className="mate-annotation-preview" open={memories.length === 0}>
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>让 AI 记住一件事（ZCode 会话里执行）</summary>
          <pre
            style={{
              background: "#0f172a",
              color: "#e2e8f0",
              borderRadius: 8,
              padding: "10px 12px",
              fontSize: 12,
              overflowX: "auto",
              margin: "8px 0 4px",
            }}
          >{`cd my_typescript && npx tsx scripts/ai-memory.ts add "一句话标题" "详细内容" --tags 关键词1,关键词2`}</pre>
          <div style={{ fontSize: 12, color: "#475569" }}>
            检索：<code>npx tsx scripts/ai-memory.ts find 关键词</code>（list 全量 / delete &lt;id&gt; 删除）；
            也可以直接读写 <code>memories.jsonl</code>，保持一行一条 JSON 即可。AI 写入后本页会自动刷出来。
            应用内「AI 聊天」也已接入本库：聊天时自动参考相关记忆，直接在聊天里说「记住…」也能记。
          </div>
        </details>

        <section className="mate-annotation-preview">
          <h2 className="mate-annotation-preview-title">手动添加记忆</h2>
          <div style={{ display: "grid", gap: 6 }}>
            <input
              className="part-drawing-search"
              style={{ width: "100%" }}
              value={addTitle}
              onChange={(e) => setAddTitle(e.target.value)}
              placeholder="标题（可选，一句话概括）"
            />
            <textarea
              className="part-drawing-search"
              style={{ width: "100%", minHeight: 64 }}
              value={addContent}
              onChange={(e) => setAddContent(e.target.value)}
              placeholder="内容：值得长期记住的事实、偏好、结论…"
            />
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input
                className="part-drawing-search"
                style={{ flex: 1, minWidth: 200 }}
                value={addTags}
                onChange={(e) => setAddTags(e.target.value)}
                placeholder="标签，逗号分隔，如：feudal3d,配合"
              />
              <select
                className="part-drawing-search"
                value={addSource}
                onChange={(e) => setAddSource(e.target.value === "ai" ? "ai" : "user")}
              >
                <option value="user">手动</option>
                <option value="ai">AI 代记</option>
              </select>
              <button type="button" className="part-drawing-btn" onClick={() => void addMemory()}>
                添加记忆
              </button>
            </div>
          </div>
        </section>

        <section className="mate-annotation-preview">
          <h2 className="mate-annotation-preview-title">
            记忆列表
            <span className="mate-annotation-preview-meta">{memories.length} 条</span>
            {filter.trim() ? <span className="mate-annotation-preview-meta">筛选出 {visible.length} 条</span> : null}
          </h2>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
            <input
              className="part-drawing-search"
              style={{ flex: 1, minWidth: 220 }}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="搜索标题 / 内容 / 标签…"
            />
            {topTags.map(([tag, count]) => (
              <button
                key={tag}
                type="button"
                className="part-drawing-btn"
                style={{ fontSize: 12, opacity: filter === tag ? 1 : 0.75 }}
                onClick={() => setFilter(filter === tag ? "" : tag)}
                title={`${count} 条`}
              >
                {tag} ·{count}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="mate-annotation-preview-empty">
              {memories.length === 0
                ? "记忆库还是空的。让 AI 记一件事（见上方命令），或在上面手动添加。"
                : "没有匹配的记忆，换个关键词试试。"}
            </p>
          ) : (
            <ul className="mate-face-legend" style={{ maxHeight: "56vh", overflow: "auto" }}>
              {visible.map((entry) =>
                editingId === entry.id ? (
                  <li key={entry.id} style={{ alignItems: "stretch", flexDirection: "column", gap: 6 }}>
                    <input
                      className="part-drawing-search"
                      style={{ width: "100%" }}
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="标题"
                    />
                    <textarea
                      className="part-drawing-search"
                      style={{ width: "100%", minHeight: 64 }}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                    />
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <input
                        className="part-drawing-search"
                        style={{ flex: 1 }}
                        value={editTags}
                        onChange={(e) => setEditTags(e.target.value)}
                        placeholder="标签，逗号分隔"
                      />
                      <button type="button" className="part-drawing-btn" onClick={() => void saveEdit()}>
                        保存
                      </button>
                      <button type="button" className="part-drawing-btn" onClick={cancelEdit}>
                        取消
                      </button>
                    </div>
                  </li>
                ) : (
                  <li key={entry.id} style={{ alignItems: "flex-start" }}>
                    <span style={{ fontFamily: "monospace", fontSize: 11, color: "#64748b", flexShrink: 0 }}>
                      {fmtTime(entry.ts)}
                    </span>
                    <span style={{ flex: 1, fontSize: 12 }}>
                      <span
                        style={{
                          background: entry.source === "ai" ? "#7c3aed" : "#3b82f6",
                          color: "#fff",
                          borderRadius: 6,
                          padding: "1px 6px",
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        {entry.source === "ai" ? "AI" : "手动"}
                      </span>
                      {entry.title ? <strong style={{ marginLeft: 6 }}>{entry.title}</strong> : null}
                      {entry.tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setFilter(tag)}
                          style={{
                            border: "1px solid #cbd5e1",
                            background: "#fff",
                            borderRadius: 999,
                            padding: "0 8px",
                            fontSize: 11,
                            color: "#334155",
                            marginLeft: 6,
                            cursor: "pointer",
                          }}
                        >
                          #{tag}
                        </button>
                      ))}
                      <div style={{ color: "#334155", whiteSpace: "pre-wrap", marginTop: 2 }}>{entry.content}</div>
                    </span>
                    <span style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="part-drawing-btn"
                        style={{ fontSize: 12 }}
                        onClick={() => startEdit(entry)}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        className="part-drawing-btn"
                        style={{ fontSize: 12 }}
                        onClick={() => void removeMemory(entry.id)}
                      >
                        删除
                      </button>
                    </span>
                  </li>
                ),
              )}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
