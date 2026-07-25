import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  deleteVectorLabel,
  fetchVectorLabels,
  getVectorLabelsApiBase,
  isRemoteVectorLabelsServer,
  type VectorLabelItem,
  type VectorLabelKind,
  type VectorLabelsMeta,
} from "./vectorLabelsApi";

type TabKind = "all" | VectorLabelKind;

function matchesQuery(row: VectorLabelItem, q: string): boolean {
  if (!q) return true;
  const hay = [
    row.documentName,
    row.labelCategory,
    row.labelValue,
    row.paintColor,
    row.filePath,
    row.embedText,
    row.docType,
  ]
    .join("\n")
    .toLowerCase();
  return hay.includes(q);
}

export default function VectorLabelsPage() {
  const [tab, setTab] = useState<TabKind>("all");
  const [rows, setRows] = useState<VectorLabelItem[]>([]);
  const [loading, setLoading] = useState(false);
  /** 输入框草稿：打字不触发任何刷新 */
  const [draftQuery, setDraftQuery] = useState("");
  /** 点「筛选」后才生效 */
  const [appliedQuery, setAppliedQuery] = useState("");
  const [hint, setHint] = useState("尚未加载");
  const [meta, setMeta] = useState<VectorLabelsMeta | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const apiBase = getVectorLabelsApiBase();
  const remoteShared = isRemoteVectorLabelsServer(apiBase);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  const hydrate = useCallback(async () => {
    setLoading(true);
    try {
      // 始终拉全量，关键词只在本地筛，避免请求重绘抢走输入焦点
      const res = await fetchVectorLabels({
        kind: tab === "all" ? "all" : tab,
      });
      if (!res.success) {
        setRows([]);
        setMeta(res.meta ?? null);
        setHint(res.message || "加载失败");
        return;
      }
      setRows(res.items);
      setMeta(res.meta ?? null);
      const cat = res.items.filter((r) => r.kind === "category").length;
      const paint = res.items.filter((r) => r.kind === "paint").length;
      const where = remoteShared ? "共享服务器" : "本机服务";
      setHint(
        tab === "all"
          ? `${where}：类别 ${cat} 条 · 喷漆 ${paint} 条`
          : tab === "category"
            ? `${where} · 类别标注 ${cat} 条`
            : `${where} · 喷漆标注 ${paint} 条`,
      );
    } catch (e) {
      setRows([]);
      setMeta(null);
      setHint(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [tab, remoteShared]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const filteredRows = useMemo(() => {
    const q = appliedQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => matchesQuery(row, q));
  }, [rows, appliedQuery]);

  const stats = useMemo(() => {
    const category = filteredRows.filter((r) => r.kind === "category").length;
    const paint = filteredRows.filter((r) => r.kind === "paint").length;
    return { total: filteredRows.length, category, paint };
  }, [filteredRows]);

  const applyFilter = useCallback(() => {
    setAppliedQuery(draftQuery.trim());
    // 筛选后立刻把焦点还回输入框，方便继续改关键词
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [draftQuery]);

  const onDelete = useCallback(
    async (row: VectorLabelItem) => {
      const kindLabel = row.kind === "paint" ? "喷漆" : "类别";
      const ok = window.confirm(
        `确定删除${kindLabel}标注？\n\n${row.documentName}\n${row.labelCategory || ""} ${row.labelValue || ""} ${row.paintColor || ""}`.trim(),
      );
      if (!ok) return;
      const key = `${row.kind}:${row.documentName}`;
      setBusyKey(key);
      try {
        const res = await deleteVectorLabel(row.kind, row.documentName);
        showToast(res.message);
        if (res.success) {
          await hydrate();
        }
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setBusyKey(null);
      }
    },
    [hydrate, showToast],
  );

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">向量标注库</h1>
          <p className="part-drawing-subtitle">
            查看共享服务器上的类别向量库（外购件/方管等）与喷漆向量库，可按文档名删除。
            客户端经 <code>{apiBase}/api/vector-labels</code> 访问；库文件在服务器{" "}
            <code>{meta?.dataDir || "E:\\my_data"}</code>
            （topology_parts_vector.db / painted_parts_vector.db）。
            {remoteShared
              ? " SolidWorks 标注请设 SW_USE_REMOTE_VECTOR_DB=1（分发包已写入）。"
              : " 当前为直连本机 chat-proxy；分发给其他电脑时请指向隧道/服务器地址。"}
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading}
            onClick={() => void hydrate()}
          >
            {loading ? "刷新中…" : "刷新列表"}
          </button>
        </div>
      </header>

      <div className="topology-registry-stats" aria-label="标注统计">
        <span className="topology-registry-stat">
          <strong>{stats.total}</strong> 条显示
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.category}</strong> 类别
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.paint}</strong> 喷漆
        </span>
      </div>

      <div className="vector-labels-tabs" role="tablist" aria-label="标注类型">
        {(
          [
            ["all", "全部"],
            ["category", "类别标注"],
            ["paint", "喷漆标注"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={
              tab === id
                ? "part-drawing-btn part-drawing-btn--primary"
                : "part-drawing-btn"
            }
            disabled={loading}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="topology-registry-toolbar">
        <div className="topology-registry-search-wrap">
          <label className="topology-registry-search-label" htmlFor={inputId}>
            关键词
          </label>
          <input
            id={inputId}
            ref={inputRef}
            type="text"
            className="topology-registry-search"
            placeholder="文档名 / 标签 / 喷漆颜色 / 路径（点筛选后生效）"
            value={draftQuery}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setDraftQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyFilter();
              }
            }}
          />
        </div>
        <button
          type="button"
          className="part-drawing-btn part-drawing-btn--primary"
          onClick={applyFilter}
        >
          筛选
        </button>
        <span className="topology-registry-count">
          共 {filteredRows.length} / {rows.length} 条
          {appliedQuery ? ` · 已筛「${appliedQuery}」` : ""}
        </span>
      </div>

      <p className="part-drawing-bridge-hint">{hint}</p>

      {filteredRows.length === 0 && !loading ? (
        <div className="part-drawing-empty">
          <p>{rows.length === 0 ? "当前没有标注记录。" : "没有匹配当前关键词的记录。"}</p>
          <p>
            {rows.length === 0
              ? "在 SolidWorks 中标注零件类别或喷漆后，点「刷新列表」。"
              : "改关键词后再点「筛选」，或清空关键词后筛选查看全部。"}
          </p>
        </div>
      ) : (
        <div className="topology-registry-table-wrap">
          <table className="part-status-table topology-registry-table">
            <thead>
              <tr>
                <th>操作</th>
                <th>类型</th>
                <th>文档名</th>
                <th>标签</th>
                <th>喷漆颜色</th>
                <th>文档类型</th>
                <th>更新时间</th>
                <th>路径</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => {
                const key = `${row.kind}:${row.documentName}`;
                const busy = busyKey === key;
                return (
                  <tr key={key}>
                    <td>
                      <button
                        type="button"
                        className="part-drawing-btn vector-labels-delete-btn"
                        disabled={loading || busy}
                        onClick={() => void onDelete(row)}
                      >
                        {busy ? "删除中…" : "删除"}
                      </button>
                    </td>
                    <td>{row.kind === "paint" ? "喷漆" : "类别"}</td>
                    <td className="topology-registry-part-name">{row.documentName}</td>
                    <td>
                      {row.kind === "category" ? (
                        <>
                          {row.labelCategory || "—"}
                          {row.labelValue ? ` = ${row.labelValue}` : ""}
                        </>
                      ) : (
                        row.labelValue || "喷漆件"
                      )}
                    </td>
                    <td>{row.paintColor || <span className="topology-registry-empty-cell">—</span>}</td>
                    <td>{row.docType || "—"}</td>
                    <td>{row.updatedAt || "—"}</td>
                    <td className="part-drawing-meta-path" title={row.filePath}>
                      {row.filePath || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="part-drawing-toast">{toast}</div> : null}

      <p className="part-drawing-footnote">
        API <code>GET/DELETE {apiBase}/api/vector-labels</code>
        {meta?.source ? <> · 来源 <code>{meta.source}</code></> : null}
      </p>
    </div>
  );
}
