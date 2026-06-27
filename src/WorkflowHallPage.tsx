import { useCallback, useEffect, useMemo, useState } from "react";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi } from "./electronApi";
import {
  BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA,
  BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST,
  resolveBomExportHistoryLatestJsonPath,
} from "./bomExportHistoryPaths";
import {
  bomExportTypeLabel,
  dedupeBomExportHistoryEntries,
  normalizeBomExportHistoryEntry,
  parseBomExportHistoryFileJson,
  type BomExportHistoryEntry,
  type BomExportHistorySnapshot,
} from "./bomExportHistoryTypes";
import {
  BOM_WORKFLOW_DEFAULT_DB,
  finalProductionStatus,
  formatStatusHistoryLabel,
  isProductionComplete,
  productionStatusOptions,
  statusHistoryTooltip,
  type BomWorkflowExport,
  type BomWorkflowItem,
} from "./bomWorkflowTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

type DiskReadApi = {
  readTextFile: (path: string) => Promise<string>;
  getPath: (name: "appData") => Promise<string>;
};

type BomPreviewState = {
  title: string;
  row: BomExportHistoryEntry;
  loading: boolean;
  error: string | null;
  exportInfo: BomWorkflowExport | null;
  items: BomWorkflowItem[];
};

async function readSnapshotFromAppDataDisk(
  api: DiskReadApi,
): Promise<BomExportHistorySnapshot | null> {
  try {
    const p = await resolveBomExportHistoryLatestJsonPath(api);
    if (!p) return null;
    const text = await api.readTextFile(p);
    return parseBomExportHistoryFileJson(text);
  } catch {
    return null;
  }
}

async function readSnapshotFromBridge(): Promise<BomExportHistorySnapshot | null> {
  if (!isSwBridgeAvailable()) return null;
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST },
      {},
    );
    if (!res.success) return null;
    const rawEntries = Array.isArray(res.bomExportHistoryEntries)
      ? res.bomExportHistoryEntries
      : [];
    const entries = dedupeBomExportHistoryEntries(
      rawEntries
        .map((e) => normalizeBomExportHistoryEntry(e))
        .filter((e): e is BomExportHistoryEntry => e != null),
    );
    return {
      updatedAt:
        typeof res.bomExportHistoryUpdatedAt === "number"
          ? res.bomExportHistoryUpdatedAt
          : 0,
      entries,
    };
  } catch {
    return null;
  }
}

function formatTime(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("zh-CN", { hour12: false });
}

function assemblyFileName(path: string): string {
  const p = (path ?? "").trim().replace(/[/\\]+$/, "");
  if (!p) return "—";
  const parts = p.split(/[/\\]/);
  return parts[parts.length - 1] || p;
}

function countCompleted(items: BomWorkflowItem[]): { done: number; total: number } {
  const total = items.length;
  const done = items.filter((x) => isProductionComplete(x.categoryGroup, x.productionStatus)).length;
  return { done, total };
}

export default function WorkflowHallPage() {
  const [entries, setEntries] = useState<BomExportHistoryEntry[]>([]);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [bridgeHint, setBridgeHint] = useState("尚未加载 BOM 导出历史");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [bomPreview, setBomPreview] = useState<BomPreviewState | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const hydrate = useCallback(async () => {
    const api = getElectronApi();
    if (api?.readTextFile != null && api.getPath != null) {
      const fromDisk = await readSnapshotFromAppDataDisk(api as DiskReadApi);
      if (fromDisk) {
        setEntries(fromDisk.entries);
        setUpdatedAt(fromDisk.updatedAt || null);
        setBridgeHint(
          fromDisk.entries.length > 0
            ? `已从 AppData\\${BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA} 加载`
            : `AppData 中尚无记录（${BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA}）`,
        );
        return;
      }
    }

    const fromBridge = await readSnapshotFromBridge();
    if (fromBridge) {
      setEntries(fromBridge.entries);
      setUpdatedAt(fromBridge.updatedAt || null);
      setBridgeHint(
        fromBridge.entries.length > 0
          ? `已通过命令桥 ${BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST} 加载`
          : "插件 AppData 中尚无 BOM 导出记录",
      );
      return;
    }

    setEntries([]);
    setUpdatedAt(null);
    setBridgeHint(
      "无法读取 BOM 导出历史：请在 SolidWorks 中执行导出 BOM，数据将写入 AppData\\SolidWorksAddinStudy\\bom_export_history_latest.json",
    );
  }, []);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await hydrate();
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  const openExcel = useCallback(
    async (excelPath: string) => {
      const api = getElectronApi();
      if (!api?.openPath) {
        showToast("当前环境无法打开文件，请手动在资源管理器中打开");
        return;
      }
      const err = await api.openPath(excelPath);
      if (err) {
        showToast(`打开失败：${err}`);
      }
    },
    [showToast],
  );

  const revealInFolder = useCallback(
    async (excelPath: string) => {
      const api = getElectronApi();
      if (!api?.showItemInFolder) {
        showToast("当前环境无法在文件夹中显示");
        return;
      }
      await api.showItemInFolder(excelPath);
    },
    [showToast],
  );

  const loadBomPreview = useCallback(
    async (row: BomExportHistoryEntry) => {
      const api = getElectronApi();
      if (!api?.queryBomWorkflowByExcel || !api.syncBomWorkflowFromExcel) {
        showToast("当前环境无法读取 BOM 数据库，请使用 Electron 桌面窗口");
        return;
      }

      const title = `${bomExportTypeLabel(row.exportType)} · ${assemblyFileName(row.assemblyPath)}`;
      setBomPreview({
        title,
        row,
        loading: true,
        error: null,
        exportInfo: null,
        items: [],
      });

      try {
        let result = await api.queryBomWorkflowByExcel({ excelPath: row.excelPath });
        if (!result.items?.length) {
          result = await api.syncBomWorkflowFromExcel({
            excelPath: row.excelPath,
            assemblyPath: row.assemblyPath,
            exportType: row.exportType,
          });
        }
        if (!result.success) {
          setBomPreview((prev) =>
            prev && prev.row.excelPath === row.excelPath
              ? { ...prev, loading: false, error: result.message || "加载失败" }
              : prev,
          );
          showToast(result.message || "加载 BOM 失败");
          return;
        }
        setBomPreview((prev) =>
          prev && prev.row.excelPath === row.excelPath
            ? {
                ...prev,
                loading: false,
                error: null,
                exportInfo: result.export ?? null,
                items: result.items ?? [],
              }
            : prev,
        );
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setBomPreview((prev) =>
          prev && prev.row.excelPath === row.excelPath
            ? { ...prev, loading: false, error: message }
            : prev,
        );
        showToast(`加载 BOM 失败：${message}`);
      }
    },
    [showToast],
  );

  const closeBomPreview = useCallback(() => {
    setBomPreview(null);
  }, []);

  const updateItemProductionStatus = useCallback(
    async (item: BomWorkflowItem, nextStatus: string) => {
      const api = getElectronApi();
      if (!api?.updateBomWorkflowProductionStatus) {
        showToast("当前环境无法更新生产状态");
        return;
      }
      const res = await api.updateBomWorkflowProductionStatus({
        itemId: item.id,
        categoryGroup: item.categoryGroup,
        productionStatus: nextStatus,
      });
      if (!res.success) {
        showToast(res.message || "更新失败");
        return;
      }
      setBomPreview((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  productionStatus: nextStatus,
                  statusHistory: res.logEntry
                    ? [res.logEntry, ...x.statusHistory]
                    : x.statusHistory,
                }
              : x,
          ),
        };
      });
    },
    [showToast],
  );

  const markAllSheetMetalPainted = useCallback(async () => {
    const api = getElectronApi();
    if (!bomPreview?.exportInfo?.id || !api?.markBomWorkflowCategoryStatus) {
      showToast("无法批量更新：缺少导出记录");
      return;
    }
    const nextStatus = finalProductionStatus("钣金");
    const res = await api.markBomWorkflowCategoryStatus({
      exportId: bomPreview.exportInfo.id,
      categoryGroup: "钣金",
      productionStatus: nextStatus,
    });
    if (!res.success) {
      showToast(res.message || "批量更新失败");
      return;
    }
    const refreshed = await api.queryBomWorkflowByExcel({
      excelPath: bomPreview.row.excelPath,
    });
    setBomPreview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: refreshed.items ?? prev.items.map((x) =>
          x.categoryGroup === "钣金" ? { ...x, productionStatus: nextStatus } : x,
        ),
      };
    });
    showToast(res.message || `已将钣金件更新为「${nextStatus}」`);
  }, [bomPreview, showToast]);

  const resyncFromExcel = useCallback(async () => {
    if (!bomPreview) return;
    const api = getElectronApi();
    if (!api?.syncBomWorkflowFromExcel) return;
    setBomPreview((prev) => (prev ? { ...prev, loading: true } : prev));
    const result = await api.syncBomWorkflowFromExcel({
      excelPath: bomPreview.row.excelPath,
      assemblyPath: bomPreview.row.assemblyPath,
      exportType: bomPreview.row.exportType,
    });
    setBomPreview((prev) =>
      prev
        ? {
            ...prev,
            loading: false,
            error: result.success ? null : result.message,
            exportInfo: result.export ?? prev.exportInfo,
            items: result.items ?? prev.items,
          }
        : prev,
    );
    showToast(result.message || (result.success ? "已刷新" : "刷新失败"));
  }, [bomPreview, showToast]);

  const updatedLabel = useMemo(
    () => (updatedAt != null ? formatTime(updatedAt) : "—"),
    [updatedAt],
  );

  const countLabel = useMemo(() => `${entries.length} 条记录`, [entries.length]);

  const previewProgress = useMemo(() => {
    if (!bomPreview?.items.length) return null;
    return countCompleted(bomPreview.items);
  }, [bomPreview?.items]);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>流程大厅</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            记录 SolidWorks 插件导出 BOM 的时间与 Excel 路径；导出时零件明细写入{" "}
            <code>{BOM_WORKFLOW_DEFAULT_DB}</code>，可按生产类型排序并维护各零件生产状态。
            历史索引仍由插件写入 <code>{BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA}</code>。
          </div>
        </div>
        <div className="workflow-toolbar-actions">
          <span className="toolbar-muted">{countLabel}</span>
          <span className="toolbar-muted">最近更新：{updatedLabel}</span>
          <button type="button" className="btn-secondary" disabled={loading} onClick={() => void refresh()}>
            {loading ? "刷新中…" : "刷新"}
          </button>
        </div>
      </header>

      <div className="toolbar-muted" style={{ padding: "0 12px 8px", fontSize: 13 }}>
        {bridgeHint}
      </div>

      {entries.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          暂无 BOM 导出记录。在 SolidWorks 中执行「导出BOM（方管/机加/钣金工程图/钣金下料/喷漆）」等命令后，将自动写入 AppData。
        </div>
      ) : (
        <div className="workflow-table-wrap" style={{ padding: "0 12px 16px" }}>
          <table className="workflow-table" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th>导出时间</th>
                <th>BOM 类型</th>
                <th>装配体</th>
                <th>保存路径</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((row) => (
                <tr key={row.id || `${row.exportedAt}-${row.excelPath}`}>
                  <td>{formatTime(row.exportedAt)}</td>
                  <td>{bomExportTypeLabel(row.exportType)}</td>
                  <td title={row.assemblyPath}>{assemblyFileName(row.assemblyPath)}</td>
                  <td>
                    <code style={{ fontSize: 12, wordBreak: "break-all" }}>{row.excelPath}</code>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ marginRight: 6 }}
                      onClick={() => void loadBomPreview(row)}
                    >
                      预览
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ marginRight: 6 }}
                      onClick={() => void openExcel(row.excelPath)}
                    >
                      打开
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void revealInFolder(row.excelPath)}
                    >
                      定位
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="toast-banner">{toast}</div> : null}

      {bomPreview ? (
        <div
          className="graph-image-modal workflow-excel-preview-modal"
          onClick={closeBomPreview}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="workflow-excel-preview-panel workflow-bom-preview-panel"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="workflow-excel-preview-header">
              <div>
                <div style={{ fontWeight: 700 }}>{bomPreview.title}</div>
                <code className="workflow-excel-preview-path">{bomPreview.row.excelPath}</code>
                {previewProgress ? (
                  <div className="toolbar-muted" style={{ fontSize: 13, marginTop: 4 }}>
                    完工进度：{previewProgress.done} / {previewProgress.total}
                    {bomPreview.exportInfo?.exportedAt
                      ? ` · 数据库更新：${bomPreview.exportInfo.exportedAt}`
                      : ""}
                  </div>
                ) : null}
              </div>
              <div className="workflow-toolbar-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={bomPreview.loading}
                  onClick={() => void resyncFromExcel()}
                >
                  从 Excel 刷新
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={bomPreview.loading || !bomPreview.items.some((x) => x.categoryGroup === "钣金")}
                  onClick={() => void markAllSheetMetalPainted()}
                >
                  钣金全部已喷漆入库
                </button>
                <button type="button" className="btn-secondary" onClick={closeBomPreview}>
                  关闭
                </button>
              </div>
            </div>

            {bomPreview.loading ? (
              <div className="empty-hint" style={{ padding: 24 }}>
                正在加载 BOM 明细…
              </div>
            ) : bomPreview.error ? (
              <div className="empty-hint" style={{ padding: 24 }}>
                {bomPreview.error}
              </div>
            ) : bomPreview.items.length === 0 ? (
              <div className="empty-hint" style={{ padding: 24 }}>
                无零件明细。可点击「从 Excel 刷新」尝试导入。
              </div>
            ) : (
              <div className="workflow-excel-preview-table-wrap">
                <table className="workflow-table workflow-excel-preview-table workflow-bom-preview-table">
                  <thead>
                    <tr>
                      <th>生产类型</th>
                      <th>零件号</th>
                      <th>数量</th>
                      <th>尺寸</th>
                      <th>喷漆</th>
                      <th>颜色</th>
                      <th>生产状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bomPreview.items.map((item) => (
                      <tr
                        key={item.id || `${item.rowIndex}-${item.partName}`}
                        className={
                          isProductionComplete(item.categoryGroup, item.productionStatus)
                            ? "workflow-bom-row--produced"
                            : undefined
                        }
                      >
                        <td>{item.categoryGroup || "—"}</td>
                        <td>{item.partName}</td>
                        <td>{item.quantity}</td>
                        <td>{item.dimension || "—"}</td>
                        <td>{item.paintStatus || "—"}</td>
                        <td>{item.paintColor || "—"}</td>
                        <td className="workflow-bom-status-cell">
                          <select
                            className="workflow-bom-status-select"
                            value={item.productionStatus}
                            title={statusHistoryTooltip(item.statusHistory)}
                            onChange={(e) =>
                              void updateItemProductionStatus(item, e.target.value)
                            }
                          >
                            {productionStatusOptions(item.categoryGroup).map((status) => (
                              <option key={status} value={status}>
                                {status}
                              </option>
                            ))}
                          </select>
                          {item.statusHistory.length > 0 ? (
                            <ul className="workflow-bom-status-history" aria-label="状态变更记录">
                              {item.statusHistory.map((entry) => (
                                <li key={entry.id}>{formatStatusHistoryLabel(entry)}</li>
                              ))}
                            </ul>
                          ) : (
                            <div className="workflow-bom-status-history-empty">暂无变更记录</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
