import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getAssemblyBomItemThumbnailUrl,
  loadPartBomOrderFromDb,
  syncAssemblyBomDetailFromExcel,
} from "./assemblyBomApi";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi } from "./electronApi";
import {
  finalProductionStatus,
  formatStatusHistoryLabel,
  isProductionComplete,
  productionStatusOptions,
  statusHistoryTooltip,
  type BomWorkflowExport,
  type BomWorkflowItem,
} from "./bomWorkflowTypes";
import { pathLeafName } from "./orderFolderUtils";

export type PartBomOrderLaunchParams = {
  excelPath: string;
  assemblyPath?: string;
  orderFolderName?: string;
  exportType?: string;
};

export function readPartBomOrderParamsFromUrl(): PartBomOrderLaunchParams | null {
  try {
    const p = new URLSearchParams(window.location.search);
    const excelPath = (p.get("excelPath") ?? "").trim();
    if (!excelPath) return null;
    return {
      excelPath,
      assemblyPath: (p.get("assemblyPath") ?? "").trim() || undefined,
      orderFolderName: (p.get("orderFolderName") ?? "").trim() || undefined,
      exportType: (p.get("exportType") ?? "").trim() || undefined,
    };
  } catch {
    return null;
  }
}

const ITEM_THUMB_SIZE = 52;

function resolveBomItemThumbnailSrc(
  partName: string,
  options: { hasThumbnail?: boolean; thumbnailRecordId?: number | null },
): string {
  const name = String(partName ?? "").trim();
  if (!name) return "";
  if (typeof options.thumbnailRecordId === "number" && options.thumbnailRecordId > 0) {
    return `${getChatProxyOrigin()}/api/part-drawing-dimension-thumbnail?id=${options.thumbnailRecordId}`;
  }
  return getAssemblyBomItemThumbnailUrl(name);
}

export function PartBomItemThumbnail({
  partName,
  hasThumbnail,
  thumbnailRecordId,
  onPreview,
}: {
  partName: string;
  hasThumbnail?: boolean;
  thumbnailRecordId?: number | null;
  onPreview?: (url: string, title: string) => void;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    setSrc(resolveBomItemThumbnailSrc(partName, { hasThumbnail, thumbnailRecordId }));
  }, [partName, hasThumbnail, thumbnailRecordId]);
  if (!src) {
    return <span aria-hidden style={{ color: "#bbb" }}>—</span>;
  }
  return (
    <button
      type="button"
      className="btn-link"
      title="点击查看大图"
      onClick={(e) => {
        e.stopPropagation();
        onPreview?.(src, partName);
      }}
      style={{
        padding: 0,
        border: "none",
        background: "transparent",
        cursor: "zoom-in",
        lineHeight: 0,
      }}
    >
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
    </button>
  );
}

function countCompleted(items: BomWorkflowItem[]): { done: number; total: number } {
  let done = 0;
  for (const item of items) {
    if (String(item.sectionName ?? "").trim() === "目录") continue;
    if (isProductionComplete(item.categoryGroup, item.productionStatus)) done += 1;
  }
  const total = items.filter((x) => String(x.sectionName ?? "").trim() !== "目录").length;
  return { done, total };
}

type Props = {
  excelPath: string;
  assemblyPath?: string;
  orderFolderName?: string;
  exportType?: string;
};

/** 单订单零件 BOM 明细（独立页 / 附属窗，布局对齐备料汇总） */
export default function PartBomOrderPage({
  excelPath,
  assemblyPath = "",
  orderFolderName = "",
  exportType = "喷漆单位零件BOM",
}: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportInfo, setExportInfo] = useState<BomWorkflowExport | null>(null);
  const [items, setItems] = useState<BomWorkflowItem[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(
    null,
  );
  /** 弹窗查看 Excel「目录」页（整机目录 BOM） */
  const [catalogOpen, setCatalogOpen] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const titleName =
    orderFolderName.trim() ||
    pathLeafName(assemblyPath) ||
    pathLeafName(excelPath) ||
    "零件 BOM";

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await loadPartBomOrderFromDb({
        excelPath,
        assemblyPath: assemblyPath || undefined,
        exportType: exportType || "喷漆单位零件BOM",
      });
      if (!result.success) {
        setError(result.message || "加载失败");
        setItems([]);
        setExportInfo(null);
        showToast(result.message || "加载 BOM 失败");
        return;
      }
      setExportInfo(result.export ?? null);
      setItems(result.items ?? []);
      if (!(result.items?.length ?? 0)) {
        setError(result.message || "数据库中尚无该订单零件 BOM 明细");
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      showToast(`加载 BOM 失败：${message}`);
    } finally {
      setLoading(false);
    }
  }, [excelPath, assemblyPath, exportType, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const progress = useMemo(() => {
    if (!items.length) return null;
    return countCompleted(items);
  }, [items]);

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
      setItems((prev) =>
        prev.map((x) =>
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
      );
    },
    [showToast],
  );

  const toggleItemComplete = useCallback(
    async (item: BomWorkflowItem, checked: boolean) => {
      const next = checked
        ? finalProductionStatus(item.categoryGroup)
        : "未提交";
      await updateItemProductionStatus(item, next);
    },
    [updateItemProductionStatus],
  );

  const markAllSheetMetalPainted = useCallback(async () => {
    const api = getElectronApi();
    if (!exportInfo?.id || !api?.markBomWorkflowCategoryStatus) {
      showToast("无法批量更新：缺少导出记录或 Electron");
      return;
    }
    const nextStatus = finalProductionStatus("钣金");
    const res = await api.markBomWorkflowCategoryStatus({
      exportId: exportInfo.id,
      categoryGroup: "钣金",
      productionStatus: nextStatus,
    });
    if (!res.success) {
      showToast(res.message || "批量更新失败");
      return;
    }
    await load();
    showToast(res.message || `已将钣金件更新为「${nextStatus}」`);
  }, [exportInfo, load, showToast]);

  const resyncFromExcel = useCallback(async () => {
    if (!assemblyPath || !excelPath) {
      showToast("缺少装配体或 Excel 路径，无法从 Excel 刷新");
      return;
    }
    const api = getElectronApi();
    setLoading(true);
    try {
      if (api?.syncBomWorkflowFromExcel) {
        const result = await api.syncBomWorkflowFromExcel({
          excelPath,
          assemblyPath,
          exportType: exportType || "喷漆单位零件BOM",
        });
        setError(result.success ? null : result.message);
        setExportInfo(result.export ?? exportInfo);
        setItems(result.items ?? items);
        showToast(result.message || (result.success ? "已刷新" : "刷新失败"));
        return;
      }
      const detail = await syncAssemblyBomDetailFromExcel(
        {
          assemblyPath,
          assemblyName: pathLeafName(assemblyPath),
          firstRefreshedAt: "",
          paintExcelPath: excelPath,
          paintExportType: exportType || "喷漆单位零件BOM",
          hasPartBom: true,
          hasPaintBom: false,
          workflowComplete: false,
        },
        "喷漆单位零件BOM",
      );
      setError(detail.items.length ? null : detail.message);
      setExportInfo(detail.export ?? exportInfo);
      setItems(detail.items ?? []);
      showToast(detail.message || (detail.items.length ? "已刷新" : "刷新失败"));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      showToast(`从 Excel 刷新失败：${message}`);
    } finally {
      setLoading(false);
    }
  }, [excelPath, assemblyPath, exportType, exportInfo, items, showToast]);

  const visibleItems = useMemo(
    () => items.filter((item) => String(item.sectionName ?? "").trim() !== "目录"),
    [items],
  );

  /**
   * 整机目录：优先库内 section=「目录」行；
   * 无目录行时从零件分段名推导（与流程大厅整机目录 BOM 一致）。
   */
  const catalogItems = useMemo(() => {
    const fromCatalog = items.filter(
      (item) => String(item.sectionName ?? "").trim() === "目录",
    );
    if (fromCatalog.length > 0) return fromCatalog;

    const byMachine = new Map<string, BomWorkflowItem>();
    for (const item of items) {
      const sec = String(item.sectionName ?? "").trim();
      if (
        !sec
        || sec === "目录"
        || sec === "零件BOM"
        || sec === "全部"
        || sec.startsWith("子机_")
      ) {
        continue;
      }
      const key = sec.toLowerCase();
      if (byMachine.has(key)) continue;
      byMachine.set(key, {
        ...item,
        id: 0,
        partName: sec,
        quantity: 1,
        dimension: "",
        categoryGroup: "目录",
        paintStatus: "",
        paintColor: "",
        sectionName: "目录",
        statusHistory: [],
      });
    }
    return [...byMachine.values()].sort((a, b) =>
      a.partName.localeCompare(b.partName, "zh-CN"),
    );
  }, [items]);

  const catalogFromSections = useMemo(
    () =>
      catalogItems.length > 0
      && !items.some((item) => String(item.sectionName ?? "").trim() === "目录"),
    [catalogItems.length, items],
  );

  const openCatalogModal = useCallback(() => {
    if (!catalogItems.length) {
      showToast("当前 BOM 无整机分段（零件行无整机名，且无目录页）");
      return;
    }
    setCatalogOpen(true);
  }, [catalogItems.length, showToast]);

  return (
    <div className="material-prep-embedded">
      <div className="toolbar-muted material-prep-hint" title={excelPath}>
        {excelPath}
        {progress
          ? ` · 完工 ${progress.done}/${progress.total}`
          : ""}
        {exportInfo?.exportedAt ? ` · 库更新 ${exportInfo.exportedAt}` : ""}
      </div>

      <div className="material-prep-toolbar">
        <span className="toolbar-muted" style={{ fontWeight: 600 }}>
          {titleName}
        </span>
        <button
          type="button"
          className="btn-secondary"
          disabled={loading}
          onClick={() => void load()}
        >
          {loading ? "加载中…" : "刷新"}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={loading || !assemblyPath}
          onClick={() => void resyncFromExcel()}
        >
          从 Excel 刷新
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={loading || catalogItems.length === 0}
          title={
            catalogItems.length
              ? catalogFromSections
                ? "由整机分段名推导（无独立目录页时）；从 Excel 刷新可写入套数"
                : "查看零件 BOM Excel 第一页「目录」（整机套数一览）"
              : "当前无整机分段数据"
          }
          onClick={openCatalogModal}
        >
          整机目录BOM
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={
            loading || !visibleItems.some((x) => x.categoryGroup === "钣金")
          }
          onClick={() => void markAllSheetMetalPainted()}
        >
          钣金全部已喷漆入库
        </button>
      </div>

      {loading ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          正在加载零件 BOM 明细…
        </div>
      ) : error ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          {error}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          无零件明细。可点击「从 Excel 刷新」尝试导入。
        </div>
      ) : (
        <div className="workflow-table-wrap material-prep-table-wrap">
          <table className="workflow-table material-prep-table">
            <thead>
              <tr>
                <th style={{ width: 64 }}>缩略图</th>
                <th style={{ width: 64 }}>完成</th>
                <th>生产类型</th>
                <th>零件号</th>
                <th>数量</th>
                <th>整机</th>
                <th>尺寸</th>
                <th>喷漆</th>
                <th>颜色</th>
                <th>生产状态</th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((item) => {
                const done = isProductionComplete(
                  item.categoryGroup,
                  item.productionStatus,
                );
                return (
                  <tr
                    key={item.id || `${item.rowIndex}-${item.partName}-${item.sectionName}`}
                    className={done ? "workflow-bom-row--produced" : undefined}
                  >
                    <td>
                      <PartBomItemThumbnail
                        partName={item.partName}
                        hasThumbnail={item.hasThumbnail}
                        thumbnailRecordId={item.thumbnailRecordId}
                        onPreview={(url, title) => setThumbPreview({ url, title })}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={done}
                        title={done ? "取消完成" : "标记完成"}
                        onChange={(e) =>
                          void toggleItemComplete(item, e.target.checked)
                        }
                      />
                    </td>
                    <td>{item.categoryGroup || "—"}</td>
                    <td>{item.partName}</td>
                    <td>{item.quantity}</td>
                    <td>{item.sectionName || "—"}</td>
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
                        <ul
                          className="workflow-bom-status-history"
                          aria-label="状态变更记录"
                        >
                          {item.statusHistory.map((entry) => (
                            <li key={entry.id}>{formatStatusHistoryLabel(entry)}</li>
                          ))}
                        </ul>
                      ) : (
                        <div className="workflow-bom-status-history-empty">
                          暂无变更记录
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="toast-banner">{toast}</div> : null}

      {catalogOpen ? (
        <div
          className="graph-image-modal"
          onClick={() => setCatalogOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="整机目录BOM"
        >
          <div
            className="workflow-excel-preview-panel"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="workflow-excel-preview-header">
              <div>
                <div style={{ fontWeight: 700 }}>整机目录 BOM</div>
                <div className="toolbar-muted" style={{ fontSize: 13, marginTop: 4 }}>
                  {catalogFromSections
                    ? `由整机分段名推导 · 共 ${catalogItems.length} 种（套数默认 1；从 Excel 刷新可写入目录套数）`
                    : `对应导出零件 BOM Excel 第一页「目录」· 共 ${catalogItems.length} 行`}
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setCatalogOpen(false)}
              >
                关闭
              </button>
            </div>
            <div className="workflow-excel-preview-table-wrap">
              <table className="workflow-table workflow-excel-preview-table workflow-bom-preview-table">
                <thead>
                  <tr>
                    <th style={{ width: 64 }}>缩略图</th>
                    <th>整机名称</th>
                    <th>套数</th>
                  </tr>
                </thead>
                <tbody>
                  {catalogItems.map((item) => (
                    <tr
                      key={
                        item.id || `${item.rowIndex}-${item.partName}-目录`
                      }
                    >
                      <td>
                        <PartBomItemThumbnail
                          partName={item.partName}
                          hasThumbnail={item.hasThumbnail}
                          thumbnailRecordId={item.thumbnailRecordId}
                          onPreview={(url, title) =>
                            setThumbPreview({ url, title })
                          }
                        />
                      </td>
                      <td>{item.partName}</td>
                      <td>{item.quantity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {thumbPreview ? (
        <div
          className="graph-image-modal"
          onClick={() => setThumbPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label="缩略图大图"
          style={catalogOpen ? { zIndex: 1400 } : undefined}
        >
          <div
            className="graph-image-modal-inner"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="graph-image-close"
              onClick={() => setThumbPreview(null)}
            >
              关闭
            </button>
            <img src={thumbPreview.url} alt={thumbPreview.title} />
            <div className="toolbar-muted">{thumbPreview.title}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
