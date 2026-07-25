import { useCallback, useEffect, useMemo, useState } from "react";
import {
  downloadPaintBomExcel,
  exportPaintBomForAssembly,
  getAssemblyBomItemThumbnailUrl,
  getAssemblyBomThumbnailUrl,
  loadAssemblyBomDetail,
  loadAssemblyBomListRows,
  loadAssemblyBomPartListFromSolidWorks,
  syncAssemblyBomDetailFromExcel,
  type AssemblyBomDetail,
  type AssemblyBomListRow,
} from "./assemblyBomApi";
import { ASSEMBLY_REFRESH_RECORD_DB_PATH } from "./assemblyRefreshRecordPaths";
import type { BomWorkflowItem, BomWorkflowItemChild } from "./bomWorkflowTypes";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi } from "./electronApi";
import { isSwBridgeAvailable } from "./swMcpClient";

function AssemblyBomThumbnail({ row }: { row: AssemblyBomListRow }) {
  const [src, setSrc] = useState<string>("");
  useEffect(() => {
    if (row.thumbnailBase64) {
      setSrc(`data:image/png;base64,${row.thumbnailBase64}`);
      return;
    }
    if (typeof row.refreshRecordId === "number" && row.refreshRecordId > 0) {
      setSrc(getAssemblyBomThumbnailUrl(row.refreshRecordId, { assemblyPath: row.assemblyPath }));
      return;
    }
    setSrc("");
  }, [row.thumbnailBase64, row.refreshRecordId, row.assemblyPath]);
  if (!src) return <span aria-hidden>—</span>;
  return (
    <img
      src={src}
      alt={`${row.assemblyName || "装配体"} 缩略图`}
      onError={() => setSrc("")}
      style={{ width: 44, height: 44, objectFit: "contain", background: "#f4f4f4" }}
    />
  );
}

const ITEM_THUMB_SIZE = 44;
const ITEM_THUMB_PLACEHOLDER = "—";

/** 根据 item 是否有缩略图记录选择最合适的 URL；无图返回空串，UI 走占位符。 */
function resolveBomItemThumbnailSrc(
  partName: string,
  options: { hasThumbnail?: boolean; thumbnailRecordId?: number | null },
): string {
  const name = String(partName ?? "").trim();
  if (!name) return "";
  if (options.hasThumbnail) {
    if (typeof options.thumbnailRecordId === "number" && options.thumbnailRecordId > 0) {
      // 优先走已知 recordId（速度更快、不依赖名字匹配）
      return `${getChatProxyOrigin()}/api/part-drawing-dimension-thumbnail?id=${options.thumbnailRecordId}`;
    }
    return getAssemblyBomItemThumbnailUrl(name);
  }
  return "";
}

function BomItemThumbnail({
  partName,
  hasThumbnail,
  thumbnailRecordId,
}: {
  partName: string;
  hasThumbnail?: boolean;
  thumbnailRecordId?: number | null;
}) {
  const [src, setSrc] = useState<string>("");
  useEffect(() => {
    setSrc(resolveBomItemThumbnailSrc(partName, { hasThumbnail, thumbnailRecordId }));
  }, [partName, hasThumbnail, thumbnailRecordId]);
  if (!src) return <span aria-hidden style={{ color: "#bbb" }}>{ITEM_THUMB_PLACEHOLDER}</span>;
  return (
    <img
      src={src}
      alt={`${partName} 缩略图`}
      loading="lazy"
      onError={() => setSrc("")}
      style={{
        width: ITEM_THUMB_SIZE,
        height: ITEM_THUMB_SIZE,
        objectFit: "contain",
        background: "#f4f4f4",
        border: "1px solid #e0e0e0",
        borderRadius: 3,
      }}
    />
  );
}

function bomItemRowKey(item: Pick<BomWorkflowItem, "categoryGroup" | "partName">): string {
  return `${item.categoryGroup}::${item.partName}`;
}

function formatTimeText(raw: string | number | undefined): string {
  if (raw == null || raw === "") return "—";
  if (typeof raw === "number" && raw > 0) {
    return new Date(raw).toLocaleString("zh-CN", { hour12: false });
  }
  const text = String(raw).trim();
  if (!text) return "—";
  const parsed = Date.parse(text.replace(" ", "T"));
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toLocaleString("zh-CN", { hour12: false });
  }
  return text;
}

type DetailState = {
  row: AssemblyBomListRow;
  loading: boolean;
  error: string | null;
  detail: AssemblyBomDetail | null;
};

type ChildTableView = {
  parentName: string;
  children: BomWorkflowItemChild[];
};

export default function AssemblyBomPage({ standalone = false }: { standalone?: boolean }) {
  const [rows, setRows] = useState<AssemblyBomListRow[]>([]);
  const [hint, setHint] = useState("加载中…");
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [busyAssemblyPath, setBusyAssemblyPath] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<DetailState | null>(null);
  const [expandedBomKeys, setExpandedBomKeys] = useState<Set<string>>(() => new Set());
  const [childTableView, setChildTableView] = useState<ChildTableView | null>(null);

  const toggleBomRowExpanded = useCallback((key: string) => {
    setExpandedBomKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await loadAssemblyBomListRows(search.trim() || undefined);
      setRows(res.rows);
      setHint(res.message);
    } catch (e) {
      setHint(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openDetail = useCallback(async (row: AssemblyBomListRow) => {
    setExpandedBomKeys(new Set());
    setChildTableView(null);
    setDetailState({ row, loading: true, error: null, detail: null });
    try {
      const detail = await loadAssemblyBomDetail(row);
      setDetailState({ row, loading: false, error: null, detail });
    } catch (e) {
      setDetailState({
        row,
        loading: false,
        error: e instanceof Error ? e.message : String(e),
        detail: null,
      });
    }
  }, []);

  const runSyncFromExcel = useCallback(
    async (row: AssemblyBomListRow) => {
      setBusyAssemblyPath(row.assemblyPath);
      setDetailState((prev) =>
        prev && prev.row.assemblyPath === row.assemblyPath
          ? { ...prev, loading: true, error: null }
          : prev,
      );
      try {
        const detail = await syncAssemblyBomDetailFromExcel(row);
        setDetailState({ row, loading: false, error: null, detail });
        if (detail.items.length > 0) {
          showToast(detail.message);
        } else {
          showToast(detail.message || "Excel 同步未得到明细");
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setDetailState((prev) =>
          prev && prev.row.assemblyPath === row.assemblyPath
            ? { ...prev, loading: false, error: message }
            : prev,
        );
        showToast(message);
      } finally {
        setBusyAssemblyPath(null);
      }
    },
    [showToast],
  );

  const runLoadFromSolidWorks = useCallback(
    async (row: AssemblyBomListRow) => {
      if (!isSwBridgeAvailable()) {
        showToast("无 SolidWorks 桥：请启动 SolidWorks 并加载插件");
        return;
      }
      setBusyAssemblyPath(row.assemblyPath);
      setDetailState((prev) =>
        prev && prev.row.assemblyPath === row.assemblyPath
          ? { ...prev, loading: true, error: null }
          : prev,
      );
      try {
        const detail = await loadAssemblyBomPartListFromSolidWorks(row);
        setDetailState({ row, loading: false, error: null, detail });
        showToast(detail.message);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setDetailState((prev) =>
          prev && prev.row.assemblyPath === row.assemblyPath
            ? { ...prev, loading: false, error: message }
            : prev,
        );
        showToast(message);
      } finally {
        setBusyAssemblyPath(null);
      }
    },
    [showToast],
  );

  const closeDetail = useCallback(() => {
    setDetailState(null);
    setChildTableView(null);
  }, []);

  const runExport = useCallback(
    async (row: AssemblyBomListRow) => {
      setBusyAssemblyPath(row.assemblyPath);
      try {
        const res = await computePaintBomForAssembly(row.assemblyPath, {
          preferredExcelPath: row.paintExcelPath,
          assemblyDisplayName: row.assemblyName,
        });
        if (!res.success) {
          showToast(res.message || "数据库直算失败");
          return;
        }
        showToast(res.message || "喷漆 BOM 已从数据库生成");
        await refresh();
        if (detailState?.row.assemblyPath === row.assemblyPath) {
          await openDetail(row);
        }
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setBusyAssemblyPath(null);
      }
    },
    [detailState?.row.assemblyPath, openDetail, refresh, showToast],
  );

  const runDownload = useCallback(
    async (row: AssemblyBomListRow) => {
      setBusyAssemblyPath(row.assemblyPath);
      try {
        const res = await downloadPaintBomExcel(row.assemblyPath, row.paintExcelPath);
        if (!res.success) {
          showToast(res.message);
          return;
        }
        showToast(res.message || "已保存");
        await refresh();
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setBusyAssemblyPath(null);
      }
    },
    [refresh, showToast],
  );

  const revealExcel = useCallback(async (excelPath: string) => {
    const api = getElectronApi();
    if (!api?.showItemInFolder || !excelPath.trim()) {
      showToast("无法定位文件");
      return;
    }
    await api.showItemInFolder(excelPath.trim());
  }, [showToast]);

  const countLabel = useMemo(() => `${rows.length} 个装配体`, [rows.length]);

  const renderBomChildRow = (child: BomWorkflowItemChild, parentKey: string, index: number) => (
    <tr key={`${parentKey}-child-${index}-${child.partName}`} className="workflow-bom-child-row">
      <td><BomItemThumbnail partName={child.partName} /></td>
      <td style={{ paddingLeft: 28, color: "#666" }}>{child.categoryGroup || "—"}</td>
      <td style={{ paddingLeft: 28 }}>{child.partName}</td>
      <td>{child.quantity}</td>
      <td>{child.dimension || "—"}</td>
      <td>{child.paintStatus || "—"}</td>
      <td>{child.paintColor || "—"}</td>
    </tr>
  );

  const renderBomItemRows = (items: BomWorkflowItem[]) =>
    items.flatMap((item) => {
      const rowKey = bomItemRowKey(item);
      const childList = item.children ?? [];
      const canExpand = childList.length > 0;
      const expanded = canExpand && expandedBomKeys.has(rowKey);
      const mainRow = (
        <tr key={item.id || `${item.rowIndex}-${item.partName}`}>
          <td><BomItemThumbnail partName={item.partName} hasThumbnail={item.hasThumbnail} thumbnailRecordId={item.thumbnailRecordId} /></td>
          <td>{item.categoryGroup || "—"}</td>
          <td>
            {canExpand ? (
              <>
                <button
                  type="button"
                  className="btn-link workflow-bom-expand-btn"
                  title={`展开 ${childList.length} 个子件`}
                  onClick={() => toggleBomRowExpanded(rowKey)}
                >
                  {expanded ? "▾" : "▸"}
                </button>
                {" "}
                <button
                  type="button"
                  className="btn-link workflow-bom-child-table-link"
                  title={`查看 ${childList.length} 个子件明细`}
                  onClick={() => setChildTableView({ parentName: item.partName, children: childList })}
                >
                  {item.partName}
                </button>
                <span className="toolbar-muted" style={{ marginLeft: 6, fontSize: 12 }}>
                  ({childList.length})
                </span>
              </>
            ) : (
              item.partName
            )}
          </td>
          <td>{item.quantity}</td>
          <td>{item.dimension || "—"}</td>
          <td>{item.paintStatus || "—"}</td>
          <td>{item.paintColor || "—"}</td>
        </tr>
      );
      if (!expanded) {
        return [mainRow];
      }
      return [mainRow, ...childList.map((child, index) => renderBomChildRow(child, rowKey, index))];
    });

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>装配体 BOM</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            列表来自「刷新模型」写入的 <code>{ASSEMBLY_REFRESH_RECORD_DB_PATH}</code>；
            查看明细优先读 <code>E:\my_data\bom_workflow.db</code> 中的喷漆 BOM，无缓存时列出装配体零件路径。
            「导出喷漆 BOM」需 SolidWorks 插件桥在线（命令 1045）
            {standalone ? "。当前为独立入口，列表 / 明细 / 同步 Excel 均经 chat-proxy 读取本机数据库。" : ""}
          </div>
        </div>
        <div className="workflow-toolbar-actions">
          <input
            type="search"
            className="workflow-search-input"
            placeholder="搜索装配体名称或路径"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void refresh();
            }}
            style={{ minWidth: 200, padding: "4px 8px", fontSize: 13 }}
          />
          <span className="toolbar-muted">{countLabel}</span>
          <button type="button" className="btn-secondary" disabled={loading} onClick={() => void refresh()}>
            {loading ? "刷新中…" : "刷新"}
          </button>
        </div>
      </header>

      <div className="toolbar-muted" style={{ padding: "0 12px 8px", fontSize: 13 }}>
        {hint}
        {!isSwBridgeAvailable() ? " · SolidWorks 桥未连接，导出/零件列表不可用" : ""}
      </div>

      {rows.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          暂无装配体。在 SolidWorks 中打开装配体并执行「刷新模型」后，将出现在此列表。
        </div>
      ) : (
        <div className="workflow-table-wrap" style={{ padding: "0 12px 16px" }}>
          <table className="workflow-table" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th style={{ width: 56 }}>缩略图</th>
                <th>装配体名称</th>
                <th>首次刷新</th>
                <th>喷漆 BOM</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const busy = busyAssemblyPath === row.assemblyPath;
                return (
                  <tr key={row.assemblyPath}>
                    <td>
                      <AssemblyBomThumbnail row={row} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-link workflow-bom-child-table-link"
                        style={{ fontWeight: 600 }}
                        title="查看 BOM 明细"
                        onClick={() => void openDetail(row)}
                      >
                        {row.assemblyName || "—"}
                      </button>
                      <code style={{ fontSize: 11, wordBreak: "break-all", color: "#666", display: "block" }}>
                        {row.assemblyPath}
                      </code>
                    </td>
                    <td>{formatTimeText(row.firstRefreshedAt)}</td>
                    <td>
                      {row.paintExportedAt ? (
                        <span title={row.paintExcelPath}>
                          已导出 · {formatTimeText(row.paintExportedAt)}
                        </span>
                      ) : (
                        <span className="toolbar-muted">未导出</span>
                      )}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ marginRight: 6 }}
                        disabled={busy}
                        onClick={() => void openDetail(row)}
                      >
                        查看 BOM
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ marginRight: 6 }}
                        disabled={busy || !isSwBridgeAvailable()}
                        title="在 SolidWorks 中打开并导出喷漆 BOM（1045）"
                        onClick={() => void runExport(row)}
                      >
                        {busy ? "处理中…" : "导出喷漆 BOM"}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        title="另存为本地 xlsx（无文件时会先导出）"
                        onClick={() => void runDownload(row)}
                      >
                        下载
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="toast-banner">{toast}</div> : null}

      {detailState ? (
        <div
          className="graph-image-modal workflow-excel-preview-modal"
          onClick={closeDetail}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="workflow-excel-preview-panel workflow-bom-preview-panel"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="workflow-excel-preview-header">
              <div>
                <div style={{ fontWeight: 700 }}>{detailState.row.assemblyName}</div>
                <code className="workflow-excel-preview-path">{detailState.row.assemblyPath}</code>
                {detailState.detail ? (
                  <div className="toolbar-muted" style={{ fontSize: 13, marginTop: 4 }}>
                    {detailState.detail.message}
                    {detailState.detail.excelPath ? (
                      <>
                        {" · "}
                        <code style={{ fontSize: 12 }}>{detailState.detail.excelPath}</code>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="workflow-toolbar-actions">
                {detailState.detail?.excelPath ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void revealExcel(detailState.detail!.excelPath)}
                  >
                    定位 Excel
                  </button>
                ) : null}
                {detailState.detail && detailState.detail.items.length === 0 ? (
                  <>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busyAssemblyPath === detailState.row.assemblyPath}
                      title="从磁盘 Excel 解析并写入 bom_workflow.db（较慢）"
                      onClick={() => void runSyncFromExcel(detailState.row)}
                    >
                      从 Excel 同步
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={
                        busyAssemblyPath === detailState.row.assemblyPath || !isSwBridgeAvailable()
                      }
                      title="遍历 SolidWorks 装配体列出零件路径（最慢）"
                      onClick={() => void runLoadFromSolidWorks(detailState.row)}
                    >
                      从 SW 列出零件
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busyAssemblyPath === detailState.row.assemblyPath || !isSwBridgeAvailable()}
                  onClick={() => void runExport(detailState.row)}
                >
                  导出喷漆 BOM
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busyAssemblyPath === detailState.row.assemblyPath}
                  onClick={() => void runDownload(detailState.row)}
                >
                  下载
                </button>
                <button type="button" className="btn-secondary" onClick={closeDetail}>
                  关闭
                </button>
              </div>
            </div>

            {detailState.loading ? (
              <div className="empty-hint" style={{ padding: 24 }}>
                正在加载 BOM 明细…
              </div>
            ) : detailState.error ? (
              <div className="empty-hint" style={{ padding: 24 }}>
                {detailState.error}
              </div>
            ) : childTableView ? (
              <div className="workflow-excel-preview-table-wrap">
                <div style={{ padding: "8px 12px 0", display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setChildTableView(null)}
                  >
                    ← 返回主表
                  </button>
                  <span style={{ fontWeight: 600 }}>
                    {childTableView.parentName}
                  </span>
                  <span className="toolbar-muted" style={{ fontSize: 13 }}>
                    共 {childTableView.children.length} 个子件
                  </span>
                </div>
                <table className="workflow-table workflow-excel-preview-table workflow-bom-preview-table">
                  <thead>
                    <tr>
                      <th style={{ width: 60 }}>缩略图</th>
                      <th>生产类型</th>
                      <th>零件号</th>
                      <th>数量</th>
                      <th>尺寸</th>
                      <th>喷漆</th>
                      <th>颜色</th>
                    </tr>
                  </thead>
                  <tbody>
                    {childTableView.children.map((child, index) => (
                      <tr key={`child-${index}-${child.partName}`}>
                        <td><BomItemThumbnail partName={child.partName} /></td>
                        <td>{child.categoryGroup || "—"}</td>
                        <td>{child.partName}</td>
                        <td>{child.quantity}</td>
                        <td>{child.dimension || "—"}</td>
                        <td>{child.paintStatus || "—"}</td>
                        <td>{child.paintColor || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : detailState.detail && detailState.detail.items.length > 0 ? (
              <div className="workflow-excel-preview-table-wrap">
                <table className="workflow-table workflow-excel-preview-table workflow-bom-preview-table">
                  <thead>
                    <tr>
                      <th style={{ width: 60 }}>缩略图</th>
                      <th>生产类型</th>
                      <th>零件号</th>
                      <th>数量</th>
                      <th>尺寸</th>
                      <th>喷漆</th>
                      <th>颜色</th>
                    </tr>
                  </thead>
                  <tbody>
                    {renderBomItemRows(detailState.detail.items)}
                  </tbody>
                </table>
              </div>
            ) : detailState.detail && detailState.detail.partFileRows.length > 0 ? (
              <div className="workflow-excel-preview-table-wrap">
                <table className="workflow-table workflow-excel-preview-table workflow-bom-preview-table">
                  <thead>
                    <tr>
                      <th>零件号</th>
                      <th>类型</th>
                      <th>数量</th>
                      <th>零件路径</th>
                      <th>工程图</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailState.detail.partFileRows.map((part) => (
                      <tr key={`${part.partName}-${part.partPath}`}>
                        <td>{part.partName}</td>
                        <td>{part.partType || "—"}</td>
                        <td>{part.quantity || "—"}</td>
                        <td>
                          <code style={{ fontSize: 11, wordBreak: "break-all" }}>{part.partPath || "—"}</code>
                        </td>
                        <td>{part.hasDrawing ? "有" : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-hint" style={{ padding: 24 }}>
                {detailState.detail?.message
                  || "无 BOM 明细。可点「从 Excel 同步」，或「从 SW 列出零件」，或「导出喷漆 BOM」"}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
