import { useCallback, useEffect, useState } from "react";
import { getChatProxyOrigin } from "./chatProxyUrl";

/**
 * 代码对话记忆：列出 AI 对话用 § 写成的 TypeScript 文档。
 * 写入发生在「AI 对话」里（符号 § → code_chat_memory_write），本页只查看。
 */

type MemoryDoc = {
  fileName: string;
  title: string;
  createdAt: string;
  tags: string[];
  summary: string;
  bytes: number;
  mtimeMs: number;
};

function apiUrl(name = ""): string {
  const base = `${getChatProxyOrigin()}/api/code-chat-memory`;
  return name ? `${base}?name=${encodeURIComponent(name)}` : base;
}

function fmtTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function CodeChatMemoryPage() {
  const [dir, setDir] = useState("");
  const [items, setItems] = useState<MemoryDoc[]>([]);
  const [selected, setSelected] = useState("");
  const [source, setSource] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);

  const loadList = useCallback(async () => {
    const res = await fetch(apiUrl());
    const data = (await res.json()) as { success?: boolean; dir?: string; items?: MemoryDoc[]; message?: string };
    if (!res.ok || !data.success) {
      throw new Error(data.message || `列表请求失败（${res.status}）`);
    }
    setDir(typeof data.dir === "string" ? data.dir : "");
    setItems(Array.isArray(data.items) ? data.items : []);
    return Array.isArray(data.items) ? data.items : [];
  }, []);

  const openDoc = useCallback(async (fileName: string) => {
    setSelected(fileName);
    setSource("");
    const res = await fetch(apiUrl(fileName));
    const data = (await res.json()) as { success?: boolean; source?: string; message?: string };
    if (!res.ok || !data.success || typeof data.source !== "string") {
      throw new Error(data.message || "打不开这份文档");
    }
    setSource(data.source);
  }, []);

  const refreshList = useCallback(async () => {
    try {
      const next = await loadList();
      setStatus("");
      setSelected((current) => (current && !next.some((item) => item.fileName === current) ? "" : current));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [loadList]);

  useEffect(() => {
    void refreshList();
    const timer = window.setInterval(() => {
      void refreshList();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [refreshList]);

  useEffect(() => {
    if (!selected) setSource("");
  }, [selected]);

  const onDelete = async () => {
    if (!selected) return;
    if (!window.confirm(`删除 ${selected}？`)) return;
    try {
      const res = await fetch(apiUrl(selected), { method: "DELETE" });
      const data = (await res.json()) as { success?: boolean; message?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.message || "删除失败");
      }
      setSelected("");
      setSource("");
      setStatus("已删除");
      await refreshList();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="part-drawing-page code-memory-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">代码对话记忆</h1>
          <p className="part-drawing-subtitle">
            在「AI 对话」里输入 <code>§</code>，助手会把这段对话写成 TypeScript 文档。
            例如：<code>§ 记住行星轮相位按齿数对齐</code>。本页只查看这些文档。
            {dir ? ` 目录 ${dir}` : ""}
          </p>
        </div>
        <div className="part-drawing-actions">
          <button type="button" className="part-drawing-btn" onClick={() => void refreshList()}>
            刷新
          </button>
        </div>
      </header>
      {status ? <p className="part-drawing-subtitle">{status}</p> : null}
      <div className="code-memory-body">
        <div className="code-memory-list">
          {loading && !items.length ? <p className="code-memory-empty">正在读取…</p> : null}
          {!loading && !items.length ? (
            <p className="code-memory-empty">还没有代码记忆。到「AI 对话」发一条带 § 的消息就会出现在这里。</p>
          ) : null}
          {items.map((item) => (
            <button
              key={item.fileName}
              type="button"
              className={`code-memory-item${item.fileName === selected ? " is-active" : ""}`}
              onClick={() => {
                void openDoc(item.fileName).catch((err: unknown) => {
                  setStatus(err instanceof Error ? err.message : String(err));
                });
              }}
            >
              <span className="code-memory-item-title">{item.title}</span>
              <span className="code-memory-item-meta">
                {fmtTime(item.createdAt)}
                {item.tags.length ? ` · ${item.tags.join(" ")}` : ""}
              </span>
              {item.summary ? <span className="code-memory-item-summary">{item.summary}</span> : null}
              <span className="code-memory-item-meta">{item.fileName}</span>
            </button>
          ))}
        </div>
        <div className="code-memory-view">
          {selected ? (
            <>
              <div className="code-memory-view-bar">
                <strong>{selected}</strong>
                <button type="button" className="part-drawing-btn" onClick={() => void onDelete()}>
                  删除
                </button>
              </div>
              <pre className="code-memory-source">{source || "正在打开…"}</pre>
            </>
          ) : (
            <p className="code-memory-empty">点左边一份文档，这里显示 TypeScript 源码。</p>
          )}
        </div>
      </div>
    </div>
  );
}
