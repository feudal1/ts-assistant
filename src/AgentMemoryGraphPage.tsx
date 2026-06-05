import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { persistMediumShortLabel } from "./appLocalCache";
import {
  AGENT_MEMORY_STORE_CHANGED_EVENT,
  type AgentMemoryEdge,
  type AgentMemoryNode,
  type AgentMemoryStoreV1,
  CARD_H,
  CARD_W,
  edgeKey,
  loadAgentMemoryStore,
  newMemoryNodeId,
  normalizeEdgeEnds,
  parseCommaSeparatedTags,
  saveAgentMemoryStore,
} from "./agentMemoryGraphStore";

const SAVE_DEBOUNCE_MS = 600;

export default function AgentMemoryGraphPage() {
  const [nodes, setNodes] = useState<AgentMemoryNode[]>([]);
  const [edges, setEdges] = useState<AgentMemoryEdge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [dragging, setDragging] = useState<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const [edgeTargetId, setEdgeTargetId] = useState<string>("");
  const boardRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const data = await loadAgentMemoryStore();
      if (cancelled) {
        return;
      }
      setNodes(data.nodes);
      setEdges(data.edges);
      setHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const persist = useCallback(async (payload: AgentMemoryStoreV1) => {
    await saveAgentMemoryStore(payload);
  }, []);

  useEffect(() => {
    if (!hydrated) {
      return;
    }
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      void persist({ version: 1, nodes, edges });
    }, SAVE_DEBOUNCE_MS);
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, [hydrated, nodes, edges, persist]);

  useEffect(() => {
    function onExternalRefresh() {
      void (async () => {
        const data = await loadAgentMemoryStore();
        setNodes(data.nodes);
        setEdges(data.edges);
      })();
    }
    window.addEventListener(AGENT_MEMORY_STORE_CHANGED_EVENT, onExternalRefresh);
    return () => {
      window.removeEventListener(AGENT_MEMORY_STORE_CHANGED_EVENT, onExternalRefresh);
    };
  }, []);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const filteredNodes = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) {
      return nodes;
    }
    return nodes.filter((n) => {
      const blob = `${n.title}\n${n.content}\n${n.tags.join(" ")}`.toLowerCase();
      return blob.includes(q);
    });
  }, [nodes, filter]);

  const selected = selectedId ? nodeMap.get(selectedId) : undefined;

  function addNode() {
    const title = window.prompt("记忆标题", "新记忆");
    if (title == null) {
      return;
    }
    const t = title.trim() || "未命名";
    const board = boardRef.current;
    const w = board?.clientWidth ?? 640;
    const h = board?.clientHeight ?? 400;
    const id = newMemoryNodeId();
    setNodes((prev) => [
      ...prev,
      {
        id,
        title: t,
        content: "",
        tags: [],
        x: Math.max(24, Math.min(w - CARD_W - 24, w / 2 - CARD_W / 2)),
        y: Math.max(24, Math.min(h - CARD_H - 24, h / 2 - CARD_H / 2)),
      },
    ]);
    setSelectedId(id);
  }

  function removeNode(id: string) {
    if (!window.confirm("删除该记忆节点？关联线也会一并移除。")) {
      return;
    }
    setNodes((prev) => prev.filter((n) => n.id !== id));
    setEdges((prev) => prev.filter((e) => e.source !== id && e.target !== id));
    setSelectedId((cur) => (cur === id ? null : cur));
  }

  function updateSelected(field: "title" | "content" | "tags", value: string) {
    if (!selectedId) {
      return;
    }
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== selectedId) {
          return n;
        }
        if (field === "tags") {
          return { ...n, tags: parseCommaSeparatedTags(value) };
        }
        return { ...n, [field]: value };
      }),
    );
  }

  function addEdge() {
    if (!selectedId || !edgeTargetId || selectedId === edgeTargetId) {
      window.alert("请先选中一个节点，并在「关联到」中选择另一个节点。");
      return;
    }
    const [lo, hi] = normalizeEdgeEnds(selectedId, edgeTargetId);
    const id = edgeKey(selectedId, edgeTargetId);
    if (edges.some((e) => e.id === id)) {
      window.alert("这两个节点之间已有连线。");
      return;
    }
    const labelRaw = window.prompt("关联说明（可选）", "");
    const label = labelRaw?.trim() || undefined;
    setEdges((prev) => [...prev, { id, source: lo, target: hi, label }]);
  }

  function removeEdge(id: string) {
    setEdges((prev) => prev.filter((e) => e.id !== id));
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify({ version: 1, nodes, edges }, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `agent-memory-graph-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function importJson() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result)) as AgentMemoryStoreV1;
          if (data.version !== 1 || !Array.isArray(data.nodes)) {
            throw new Error("格式不正确");
          }
          setNodes(data.nodes);
          setEdges(Array.isArray(data.edges) ? data.edges : []);
          setSelectedId(null);
        } catch (e) {
          window.alert(e instanceof Error ? e.message : "导入失败");
        }
      };
      reader.readAsText(file, "utf-8");
    };
    input.click();
  }

  function onCardPointerDown(nodeId: string, event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    const t = event.target as HTMLElement;
    if (t.closest(".graph-card-remove")) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    setDragging({
      id: nodeId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
    });
    setSelectedId(nodeId);
  }

  useEffect(() => {
    if (!dragging) {
      return;
    }
    const { id, offsetX, offsetY } = dragging;
    function onMove(event: PointerEvent) {
      const board = boardRef.current;
      if (!board) {
        return;
      }
      const r = board.getBoundingClientRect();
      const x = Math.max(8, Math.min(r.width - CARD_W - 8, event.clientX - r.left - offsetX));
      const y = Math.max(8, Math.min(r.height - CARD_H - 8, event.clientY - r.top - offsetY));
      setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, x, y } : n)));
    }
    function onUp() {
      setDragging(null);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging]);

  function anchor(n: AgentMemoryNode): { x: number; y: number } {
    return { x: n.x + CARD_W / 2, y: n.y + CARD_H / 2 };
  }

  const edgeOptions = useMemo(() => nodes.filter((n) => n.id !== selectedId), [nodes, selectedId]);

  return (
    <div className="graph-shell graph-shell--manual">
      <section className="graph-side-panel">
        <h3>Agent 记忆图谱</h3>
        <p className="toolbar-muted graph-note-fs-hint">
          本地管理 Agent 长期记忆节点与关联关系；数据保存在{persistMediumShortLabel()}。
          chat-proxy 上模型可用 memory_* 工具或 agent-memory 代码块更新图谱；同机代理会将快照写入「相关文档/设计笔记/agent-memory-cache.json」。
        </p>
        <div className="graph-board-toolbar" style={{ marginBottom: 8 }}>
          <input
            type="search"
            placeholder="筛选记忆…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="筛选记忆"
          />
        </div>
        <button type="button" className="workflow-primary-btn" onClick={addNode}>
          新建记忆
        </button>
        <ul className="graph-note-list" style={{ marginTop: 12 }}>
          {filteredNodes.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className={selectedId === n.id ? "active" : undefined}
                onClick={() => setSelectedId(n.id)}
                style={{
                  width: "100%",
                  textAlign: "left",
                  background: selectedId === n.id ? undefined : "transparent",
                  border: "none",
                  cursor: "pointer",
                  padding: "8px 10px",
                  borderRadius: 6,
                }}
              >
                <div className="graph-note-title">{n.title}</div>
                {n.tags.length ? (
                  <div className="graph-note-tags" style={{ marginTop: 4 }}>
                    {n.tags.map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </div>
                ) : null}
              </button>
            </li>
          ))}
        </ul>

        {selected ? (
          <div className="graph-note-inline-detail" style={{ marginTop: 16 }}>
            <h4>编辑选中</h4>
            <label className="toolbar-muted" style={{ display: "block", marginBottom: 4 }}>
              节点 ID（memory_get / memory_forget 的 nodeIds）
            </label>
            <input
              type="text"
              readOnly
              value={selected.id}
              onFocus={(e) => e.target.select()}
              title="复制后可交给 AI 精确删除该记忆"
              style={{
                width: "100%",
                marginBottom: 8,
                fontFamily: "ui-monospace, monospace",
                fontSize: 12,
              }}
            />
            <label className="toolbar-muted" style={{ display: "block", marginBottom: 4 }}>
              标题
            </label>
            <input
              type="text"
              value={selected.title}
              onChange={(e) => updateSelected("title", e.target.value)}
              style={{ width: "100%", marginBottom: 8 }}
            />
            <label className="toolbar-muted" style={{ display: "block", marginBottom: 4 }}>
              正文
            </label>
            <textarea
              value={selected.content}
              onChange={(e) => updateSelected("content", e.target.value)}
              rows={6}
              style={{ width: "100%", marginBottom: 8, resize: "vertical" }}
            />
            <label className="toolbar-muted" style={{ display: "block", marginBottom: 4 }}>
              标签（逗号分隔）
            </label>
            <input
              type="text"
              value={selected.tags.join(", ")}
              onChange={(e) => updateSelected("tags", e.target.value)}
              style={{ width: "100%", marginBottom: 8 }}
            />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span className="toolbar-muted">关联到</span>
              <select
                value={edgeTargetId}
                onChange={(e) => setEdgeTargetId(e.target.value)}
                aria-label="关联目标节点"
              >
                <option value="">选择节点…</option>
                {edgeOptions.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>
              <button type="button" onClick={addEdge}>
                添加连线
              </button>
            </div>
            <button type="button" style={{ marginTop: 12 }} onClick={() => removeNode(selected.id)}>
              删除此节点
            </button>
          </div>
        ) : null}

        {edges.length ? (
          <div className="graph-rel-panel" style={{ marginTop: 16 }}>
            <h3>关联列表</h3>
            <table className="graph-edge-table">
              <thead>
                <tr>
                  <th>从</th>
                  <th>到</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {edges.map((e) => {
                  const sa = nodeMap.get(e.source)?.title ?? e.source;
                  const sb = nodeMap.get(e.target)?.title ?? e.target;
                  return (
                    <tr key={e.id}>
                      <td>{sa}</td>
                      <td title={e.label}>{sb}</td>
                      <td>
                        <button type="button" className="graph-edge-remove" onClick={() => removeEdge(e.id)}>
                          移除
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="graph-canvas-panel">
        <div className="graph-panel-title">
          <span>画布</span>
          <span className="toolbar-muted">
            节点 {nodes.length} · 关联 {edges.length}
          </span>
        </div>
        <div className="graph-board-toolbar">
          <button type="button" onClick={exportJson}>
            导出 JSON
          </button>
          <button type="button" onClick={importJson}>
            导入 JSON
          </button>
        </div>
        <div className="graph-board" ref={boardRef} aria-label="Agent 记忆图谱画布">
          <svg className="graph-board-lines" style={{ overflow: "visible" }}>
            {edges.map((e) => {
              const a = nodeMap.get(e.source);
              const b = nodeMap.get(e.target);
              if (!a || !b) {
                return null;
              }
              const p1 = anchor(a);
              const p2 = anchor(b);
              const mx = (p1.x + p2.x) / 2;
              const my = (p1.y + p2.y) / 2;
              return (
                <g key={e.id}>
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    className="graph-line graph-line--board"
                  />
                  <circle cx={p2.x} cy={p2.y} r={3} className="graph-line-dot" />
                  <text x={mx} y={my - 6} className="graph-edge-label" textAnchor="middle" fontSize={10}>
                    {e.label ?? ""}
                  </text>
                </g>
              );
            })}
          </svg>
          {nodes.map((n) => (
            <div
              key={n.id}
              role="button"
              tabIndex={0}
              className={
                selectedId === n.id ? "graph-card graph-card--medium graph-card--active" : "graph-card graph-card--medium"
              }
              style={{ left: n.x, top: n.y, width: CARD_W, minHeight: CARD_H }}
              onPointerDown={(ev) => onCardPointerDown(n.id, ev)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  setSelectedId(n.id);
                }
              }}
            >
              <button
                type="button"
                className="graph-card-remove"
                aria-label="删除节点"
                onClick={(ev) => {
                  ev.stopPropagation();
                  removeNode(n.id);
                }}
              >
                ×
              </button>
              <span className="graph-card-kind">{n.tags[0] ?? "MEM"}</span>
              <span className="graph-card-title">{n.title}</span>
              {n.content.trim() ? (
                <span className="toolbar-muted" style={{ fontSize: 11, lineHeight: 1.35, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                  {n.content.trim()}
                </span>
              ) : null}
            </div>
          ))}
          {nodes.length === 0 ? (
            <div className="graph-board-empty">
              暂无记忆节点。点击左侧「新建记忆」添加；拖拽卡片排列，用「关联到」建立连线。
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
