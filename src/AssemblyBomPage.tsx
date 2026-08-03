import { useCallback, useEffect, useMemo, useState } from "react";
import {
  downloadPaintBomExcel,
  formatAssemblyBomExportTypeLabel,
  getAssemblyBomItemThumbnailUrl,
  getAssemblyBomThumbnailUrl,
  loadAssemblyBomDetail,
  loadAssemblyBomListRows,
  loadAssemblyBomPartListFromSolidWorks,
  setAssemblyBomWorkflowComplete,
  syncAssemblyBomDetailFromExcel,
  type AssemblyBomDetail,
  type AssemblyBomListBomTypeFilter,
  type AssemblyBomListRow,
  type PaintBomExportType,
} from "./assemblyBomApi";
import { ASSEMBLY_REFRESH_RECORD_DB_PATH } from "./assemblyRefreshRecordPaths";
import type { BomWorkflowItem, BomWorkflowItemChild } from "./bomWorkflowTypes";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi } from "./electronApi";
import { isSwBridgeAvailable } from "./swMcpClient";

function AssemblyBomThumbnail({
  row,
  onPreview,
}: {
  row: AssemblyBomListRow;
  onPreview?: (url: string, title: string) => void;
}) {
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
  const title = row.assemblyName || "装配体";
  return (
    <button
      type="button"
      className="btn-link"
      title="点击查看大图"
      onClick={(e) => {
        e.stopPropagation();
        onPreview?.(src, title);
      }}
      style={{ padding: 0, border: "none", background: "transparent", cursor: "zoom-in", lineHeight: 0 }}
    >
      <img
        src={src}
        alt={`${title} 缩略图`}
        onError={() => setSrc("")}
        style={{ width: 44, height: 44, objectFit: "contain", background: "#f4f4f4" }}
      />
    </button>
  );
}

const ITEM_THUMB_SIZE = 44;
const ITEM_THUMB_PLACEHOLDER = "—";

/** 根据 item 是否有缩略图记录选择最合适的 URL；始终尝试按零件名拉取。 */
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

function BomItemThumbnail({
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
  const [src, setSrc] = useState<string>("");
  useEffect(() => {
    setSrc(resolveBomItemThumbnailSrc(partName, { hasThumbnail, thumbnailRecordId }));
  }, [partName, hasThumbnail, thumbnailRecordId]);
  if (!src) return <span aria-hidden style={{ color: "#bbb" }}>{ITEM_THUMB_PLACEHOLDER}</span>;
  return (
    <button
      type="button"
      className="btn-link"
      title="点击查看大图"
      onClick={(e) => {
        e.stopPropagation();
        onPreview?.(src, partName);
      }}
      style={{ padding: 0, border: "none", background: "transparent", cursor: "zoom-in", lineHeight: 0 }}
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

function bomItemRowKey(item: Pick<BomWorkflowItem, "categoryGroup" | "partName">): string {
  return `${item.categoryGroup}::${item.partName}`;
}

/** 从明细 sectionName 组装分页（后端未回传 pages 时前端兜底） */
function buildBomPagesFromItems(
  items: BomWorkflowItem[],
  pagesFromApi?: Array<{ name: string; items: BomWorkflowItem[] }>,
): Array<{ name: string; items: BomWorkflowItem[] }> {
  if (pagesFromApi && pagesFromApi.length > 1) return pagesFromApi;
  if (pagesFromApi && pagesFromApi.length === 1 && pagesFromApi[0]!.name !== "全部") {
    return pagesFromApi;
  }
  const bySection = new Map<string, BomWorkflowItem[]>();
  for (const it of items) {
    const sec = String(it.sectionName ?? "").trim() || "全部";
    if (!bySection.has(sec)) bySection.set(sec, []);
    bySection.get(sec)!.push(it);
  }
  if (bySection.size <= 1) {
    const only = bySection.values().next().value as BomWorkflowItem[] | undefined;
    return [{ name: bySection.keys().next().value as string || "全部", items: only ?? items }];
  }
  const pages: Array<{ name: string; items: BomWorkflowItem[] }> = [];
  if (bySection.has("目录")) {
    pages.push({ name: "目录", items: bySection.get("目录")! });
    bySection.delete("目录");
  }
  for (const [name, list] of bySection) {
    pages.push({ name, items: list });
  }
  return pages;
}

/** 目录整机名 → 对应 sheet 分页名（Excel sheet 名常被截断到 31 字符；优先用目录行序） */
function findBomPageNameForMachine(
  machineName: string,
  pages: Array<{ name: string; items: BomWorkflowItem[] }>,
  directoryRowIndex?: number,
): string | null {
  const sheetPages = pages.filter((p) => p.name !== "目录");
  // 目录行顺序通常与 sheet 顺序一致（比截断名匹配更准，尤其「…_2」镜像页）
  if (
    typeof directoryRowIndex === "number"
    && directoryRowIndex >= 0
    && directoryRowIndex < sheetPages.length
  ) {
    return sheetPages[directoryRowIndex]!.name;
  }
  const name = String(machineName ?? "").trim();
  if (!name || !sheetPages.length) return null;
  const exact = sheetPages.find((p) => p.name === name);
  if (exact) return exact.name;
  // 最长前缀：sheet 名是整机名截断
  let best: string | null = null;
  let bestLen = 0;
  for (const p of sheetPages) {
    if (name.startsWith(p.name) && p.name.length > bestLen) {
      best = p.name;
      bestLen = p.name.length;
    }
  }
  if (best) return best;
  const loose = sheetPages.find(
    (p) => name.includes(p.name) || p.name.includes(name.slice(0, 12)),
  );
  return loose?.name ?? null;
}

function BomSheetTabs({
  pages,
  activeName,
  onSelect,
}: {
  pages: Array<{ name: string; items: BomWorkflowItem[] }>;
  activeName: string;
  onSelect: (name: string) => void;
}) {
  if (pages.length <= 1) return null;
  return (
    <div className="bom-sheet-tabs" role="tablist" aria-label="BOM 工作表分页">
      {pages.map((page) => {
        const active = activeName === page.name;
        const label = page.name.length > 22 ? `${page.name.slice(0, 20)}…` : page.name;
        return (
          <button
            key={page.name}
            type="button"
            role="tab"
            aria-selected={active}
            className={active ? "bom-sheet-tab bom-sheet-tab-active" : "bom-sheet-tab"}
            title={`${page.name}（${page.items.length} 行）`}
            onClick={() => onSelect(page.name)}
          >
            <span className="bom-sheet-tab-name">{label}</span>
            <span className="bom-sheet-tab-count">{page.items.length}</span>
          </button>
        );
      })}
    </div>
  );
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
  /** 当前查看的 BOM 类型：零件 / 喷漆 */
  bomViewType: PaintBomExportType;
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
  /** 列表 BOM 类型筛选：全部 / 零件 BOM / 喷漆 BOM */
  const [bomTypeFilter, setBomTypeFilter] = useState<AssemblyBomListBomTypeFilter>("all");
  /** 与流程大厅一致：是否显示已勾选完成的零件 BOM 订单 */
  const [showCompleted, setShowCompleted] = useState(true);
  const [busyAssemblyPath, setBusyAssemblyPath] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<DetailState | null>(null);
  const [expandedBomKeys, setExpandedBomKeys] = useState<Set<string>>(() => new Set());
  const [childTableView, setChildTableView] = useState<ChildTableView | null>(null);
  const [activeBomPage, setActiveBomPage] = useState<string>("");
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  const openThumbPreview = useCallback((url: string, title: string) => {
    if (!url) return;
    setPreviewImage({ url, title });
  }, []);

  const detailPages = useMemo(() => {
    if (!detailState?.detail?.items?.length) return [];
    return buildBomPagesFromItems(detailState.detail.items, detailState.detail.pages);
  }, [detailState?.detail?.items, detailState?.detail?.pages]);

  const currentPageName = activeBomPage || detailPages[0]?.name || "";
  const currentPageItems = useMemo(() => {
    if (!detailPages.length) return detailState?.detail?.items ?? [];
    return detailPages.find((p) => p.name === currentPageName)?.items ?? detailPages[0]!.items;
  }, [detailPages, currentPageName, detailState?.detail?.items]);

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
      const res = await loadAssemblyBomListRows({
        search: search.trim() || undefined,
        bomType: bomTypeFilter,
        includeCompleted: showCompleted,
      });
      setRows(res.rows);
      setHint(res.message);
    } catch (e) {
      setHint(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [search, bomTypeFilter, showCompleted]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggleComplete = useCallback(
    async (row: AssemblyBomListRow, next: boolean) => {
      if (!row.hasPartBom && !row.partExportId && !row.partExcelPath) {
        showToast("该装配体尚无零件 BOM，无法同步流程大厅完成状态");
        return;
      }
      const res = await setAssemblyBomWorkflowComplete({
        exportId: row.partExportId,
        excelPath: row.partExcelPath || row.paintExcelPath,
        assemblyPath: row.assemblyPath,
        exportType: "喷漆单位零件BOM",
        assemblyDisplayName: row.assemblyName,
        workflowComplete: next,
      });
      if (!res.success) {
        showToast(res.message || "更新失败");
        return;
      }
      setRows((prev) =>
        prev
          .map((x) =>
            x.assemblyPath === row.assemblyPath
              ? {
                  ...x,
                  partExportId:
                    res.exportId && res.exportId > 0 ? res.exportId : x.partExportId,
                  workflowComplete: next,
                  hasPartBom: true,
                }
              : x,
          )
          .filter((x) => showCompleted || !x.workflowComplete)
          .sort((a, b) => {
            const ac = Boolean(a.hasPartBom && a.workflowComplete);
            const bc = Boolean(b.hasPartBom && b.workflowComplete);
            if (ac !== bc) return ac ? 1 : -1;
            return String(b.lastRefreshedAt || "").localeCompare(String(a.lastRefreshedAt || ""));
          }),
      );
      showToast(next ? "已勾选完成（与流程大厅同步）" : "已取消完成（与流程大厅同步）");
    },
    [showCompleted, showToast],
  );

  const openDetail = useCallback(async (
    row: AssemblyBomListRow,
    bomViewType: PaintBomExportType = "喷漆单位零件BOM",
  ) => {
    setExpandedBomKeys(new Set());
    setChildTableView(null);
    setActiveBomPage("");
    setDetailState({ row, loading: true, error: null, detail: null, bomViewType });
    try {
      const detail = await loadAssemblyBomDetail(row, bomViewType);
      const pages = buildBomPagesFromItems(detail.items, detail.pages);
      setActiveBomPage(pages.find((p) => p.name === "目录")?.name ?? pages[0]?.name ?? "");
      setDetailState({ row, loading: false, error: null, detail: { ...detail, pages }, bomViewType });
    } catch (e) {
      setDetailState({
        row,
        loading: false,
        error: e instanceof Error ? e.message : String(e),
        detail: null,
        bomViewType,
      });
    }
  }, []);

  const switchBomView = useCallback(
    async (bomViewType: PaintBomExportType) => {
      if (!detailState) return;
      const row = detailState.row;
      setExpandedBomKeys(new Set());
      setChildTableView(null);
      setActiveBomPage("");
      setDetailState({ row, loading: true, error: null, detail: null, bomViewType });
      try {
        const detail = await loadAssemblyBomDetail(row, bomViewType);
        const pages = buildBomPagesFromItems(detail.items, detail.pages);
        setActiveBomPage(pages.find((p) => p.name === "目录")?.name ?? pages[0]?.name ?? "");
        setDetailState({ row, loading: false, error: null, detail: { ...detail, pages }, bomViewType });
      } catch (e) {
        setDetailState({
          row,
          loading: false,
          error: e instanceof Error ? e.message : String(e),
          detail: null,
          bomViewType,
        });
      }
    },
    [detailState],
  );

  const runSyncFromExcel = useCallback(
    async (row: AssemblyBomListRow) => {
      const bomViewType = detailState?.bomViewType ?? "喷漆单位零件BOM";
      setBusyAssemblyPath(row.assemblyPath);
      setDetailState((prev) =>
        prev && prev.row.assemblyPath === row.assemblyPath
          ? { ...prev, loading: true, error: null }
          : prev,
      );
      try {
        const detail = await syncAssemblyBomDetailFromExcel(row, bomViewType);
        const pages = buildBomPagesFromItems(detail.items, detail.pages);
        setActiveBomPage(pages.find((p) => p.name === "目录")?.name ?? pages[0]?.name ?? "");
        setDetailState({ row, loading: false, error: null, detail: { ...detail, pages }, bomViewType });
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
    [detailState?.bomViewType, showToast],
  );

  const runLoadFromSolidWorks = useCallback(
    async (row: AssemblyBomListRow) => {
      if (!isSwBridgeAvailable()) {
        showToast("无 SolidWorks 桥：请启动 SolidWorks 并加载插件");
        return;
      }
      const bomViewType = detailState?.bomViewType ?? "喷漆单位零件BOM";
      setBusyAssemblyPath(row.assemblyPath);
      setDetailState((prev) =>
        prev && prev.row.assemblyPath === row.assemblyPath
          ? { ...prev, loading: true, error: null }
          : prev,
      );
      try {
        const detail = await loadAssemblyBomPartListFromSolidWorks(row);
        setDetailState({ row, loading: false, error: null, detail, bomViewType });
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
    [detailState?.bomViewType, showToast],
  );

  const closeDetail = useCallback(() => {
    setDetailState(null);
    setChildTableView(null);
  }, []);

  const runDownload = useCallback(
    async (row: AssemblyBomListRow) => {
      setBusyAssemblyPath(row.assemblyPath);
      try {
        const viewType =
          detailState?.row.assemblyPath === row.assemblyPath
            ? detailState.bomViewType
            : row.paintExportType;
        const res = await downloadPaintBomExcel(
          row.assemblyPath,
          row.paintExcelPath,
          viewType,
        );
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
    [detailState, refresh, showToast],
  );

  const revealExcel = useCallback(async (excelPath: string) => {
    const api = getElectronApi();
    if (!api?.showItemInFolder || !excelPath.trim()) {
      showToast("无法定位文件");
      return;
    }
    await api.showItemInFolder(excelPath.trim());
  }, [showToast]);

  const countLabel = useMemo(() => {
    const incomplete = rows.filter((r) => r.hasPartBom && !r.workflowComplete).length;
    return `${rows.length} 个装配体 · 未完成 ${incomplete}`;
  }, [rows]);

  const bomTypeTabClass = (value: AssemblyBomListBomTypeFilter) =>
    `workflow-editor-tab${bomTypeFilter === value ? " workflow-editor-tab--active" : ""}`;

  const formatBomExportCell = (row: AssemblyBomListRow): string => {
    const parts: string[] = [];
    if (row.hasPartBom) {
      parts.push(`零件 BOM${row.partExportedAt ? ` · ${formatTimeText(row.partExportedAt)}` : ""}`);
    }
    if (row.hasPaintBom) {
      parts.push(
        `喷漆 BOM${row.paintBomExportedAt ? ` · ${formatTimeText(row.paintBomExportedAt)}` : ""}`,
      );
    }
    if (parts.length) return parts.join("；");
    if (row.paintExportedAt) {
      return `${formatAssemblyBomExportTypeLabel(row.paintExportType ?? "")} · ${formatTimeText(row.paintExportedAt)}`;
    }
    return "";
  };

  const renderBomChildRow = (child: BomWorkflowItemChild, parentKey: string, index: number) => (
    <tr key={`${parentKey}-child-${index}-${child.partName}`} className="workflow-bom-child-row">
      <td><BomItemThumbnail partName={child.partName} onPreview={openThumbPreview} /></td>
      <td style={{ paddingLeft: 28, color: "#666" }}>{child.categoryGroup || "—"}</td>
      <td style={{ paddingLeft: 28 }}>{child.partName}</td>
      <td>{child.quantity}</td>
      <td>{child.dimension || "—"}</td>
      <td>{child.paintStatus || "—"}</td>
      <td>{child.paintColor || "—"}</td>
    </tr>
  );

  const renderBomItemRows = (items: BomWorkflowItem[]) =>
    items.flatMap((item, itemIndex) => {
      const rowKey = bomItemRowKey(item);
      const childList = item.children ?? [];
      const canExpand = childList.length > 0;
      const expanded = canExpand && expandedBomKeys.has(rowKey);
      const mainRow = (
        <tr key={item.id || `${item.rowIndex}-${item.partName}`}>
          <td><BomItemThumbnail partName={item.partName} hasThumbnail={item.hasThumbnail} thumbnailRecordId={item.thumbnailRecordId} onPreview={openThumbPreview} /></td>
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
            ) : item.categoryGroup === "目录" ? (
              <button
                type="button"
                className="btn-link workflow-bom-child-table-link"
                title={`打开「${item.partName}」工作表`}
                onClick={() => {
                  const hit = findBomPageNameForMachine(item.partName, detailPages, itemIndex);
                  if (hit) {
                    setActiveBomPage(hit);
                    setChildTableView(null);
                    setExpandedBomKeys(new Set());
                  }
                }}
              >
                {item.partName}
              </button>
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
            列表来自「刷新模型」/已有零件·喷漆 BOM 写入的 <code>{ASSEMBLY_REFRESH_RECORD_DB_PATH}</code>
            （并合并 <code>bom_workflow.db</code>）；可按零件/喷漆 BOM 筛选，完成状态与流程大厅同源，未完成排上。
            点「查看零件BOM」或「查看喷漆BOM」直接读库/Excel。明细为空或 Excel 已更新时，可在详情里「从 Excel 同步」。
            {standalone ? " 当前为独立入口，列表 / 明细 / 同步 Excel 均经 chat-proxy 读取本机数据库。" : ""}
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

      <div className="workflow-editor-tabs" style={{ padding: "0 12px 8px" }}>
        <button
          type="button"
          className={bomTypeTabClass("all")}
          onClick={() => setBomTypeFilter("all")}
        >
          全部
        </button>
        <button
          type="button"
          className={bomTypeTabClass("part")}
          onClick={() => setBomTypeFilter("part")}
        >
          零件 BOM
        </button>
        <button
          type="button"
          className={bomTypeTabClass("paint")}
          onClick={() => setBomTypeFilter("paint")}
        >
          喷漆 BOM
        </button>
      </div>

      <div style={{ padding: "0 12px 8px", display: "flex", gap: 12, alignItems: "center" }}>
        <label className="workflow-bom-produced-toggle">
          <input
            type="checkbox"
            checked={showCompleted}
            onChange={(e) => setShowCompleted(e.target.checked)}
          />
          显示已完成（与流程大厅同步）
        </label>
      </div>

      <div className="toolbar-muted" style={{ padding: "0 12px 8px", fontSize: 13 }}>
        {hint}
        {!isSwBridgeAvailable() ? " · SolidWorks 桥未连接，导出/零件列表不可用" : ""}
      </div>

      {rows.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          {bomTypeFilter === "part"
            ? "暂无零件 BOM。在 SolidWorks 中导出零件 BOM 后会出现在此列表。"
            : bomTypeFilter === "paint"
              ? "暂无喷漆 BOM。在 SolidWorks 中导出喷漆 BOM 后会出现在此列表。"
              : "暂无装配体。在 SolidWorks 中打开装配体并执行「刷新模型」后，将出现在此列表。"}
        </div>
      ) : (
        <div className="workflow-table-wrap" style={{ padding: "0 12px 16px" }}>
          <table className="workflow-table" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th style={{ width: 72 }}>完成</th>
                <th style={{ width: 56 }}>缩略图</th>
                <th>装配体名称</th>
                <th>最近更新</th>
                <th>首次刷新</th>
                <th>BOM 导出</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const busy = busyAssemblyPath === row.assemblyPath;
                const exportCell = formatBomExportCell(row);
                const canToggleComplete = Boolean(
                  row.hasPartBom || row.partExportId || row.partExcelPath,
                );
                return (
                  <tr
                    key={row.assemblyPath}
                    className={row.workflowComplete ? "workflow-bom-row--produced" : undefined}
                  >
                    <td>
                      {canToggleComplete ? (
                        <label className="workflow-bom-produced-toggle">
                          <input
                            type="checkbox"
                            checked={Boolean(row.workflowComplete)}
                            onChange={(e) => void toggleComplete(row, e.target.checked)}
                          />
                          {row.workflowComplete ? "已完成" : "未完成"}
                        </label>
                      ) : (
                        <span className="toolbar-muted" title="需有零件 BOM 才能与流程大厅同步完成状态">
                          —
                        </span>
                      )}
                    </td>
                    <td>
                      <AssemblyBomThumbnail row={row} onPreview={openThumbPreview} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-link workflow-bom-child-table-link"
                        style={{ fontWeight: 600 }}
                        title="查看 BOM 明细"
                        onClick={() => void openDetail(row, "喷漆单位零件BOM")}
                      >
                        {row.assemblyName || "—"}
                      </button>
                      <code style={{ fontSize: 11, wordBreak: "break-all", color: "#666", display: "block" }}>
                        {row.assemblyPath}
                      </code>
                    </td>
                    <td>{formatTimeText(row.lastRefreshedAt || row.firstRefreshedAt)}</td>
                    <td className="toolbar-muted">{formatTimeText(row.firstRefreshedAt)}</td>
                    <td>
                      {exportCell ? (
                        <span title={row.paintExcelPath}>{exportCell}</span>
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
                        title="查看零件 BOM 明细（读库 / Excel）"
                        onClick={() => void openDetail(row, "喷漆单位零件BOM")}
                      >
                        查看零件BOM
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ marginRight: 6 }}
                        disabled={busy}
                        title="查看喷漆 BOM 明细（读库 / Excel）"
                        onClick={() => void openDetail(row, "喷漆")}
                      >
                        查看喷漆BOM
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        title="另存为本地 xlsx（优先最近一次零件/喷漆 BOM）"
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
                <button
                  type="button"
                  className="btn-secondary"
                  style={
                    detailState.bomViewType === "喷漆单位零件BOM"
                      ? { fontWeight: 700, borderColor: "#333", background: "#eef3ff" }
                      : undefined
                  }
                  disabled={detailState.loading || busyAssemblyPath === detailState.row.assemblyPath}
                  title="查看零件 BOM"
                  onClick={() => void switchBomView("喷漆单位零件BOM")}
                >
                  零件BOM
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  style={
                    detailState.bomViewType === "喷漆"
                      ? { fontWeight: 700, borderColor: "#333", background: "#eef3ff" }
                      : undefined
                  }
                  disabled={detailState.loading || busyAssemblyPath === detailState.row.assemblyPath}
                  title="查看喷漆 BOM"
                  onClick={() => void switchBomView("喷漆")}
                >
                  喷漆BOM
                </button>
                {detailState.detail?.excelPath ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void revealExcel(detailState.detail!.excelPath)}
                  >
                    定位 Excel
                  </button>
                ) : null}
                {detailState.detail ? (
                  <>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busyAssemblyPath === detailState.row.assemblyPath}
                      title="从磁盘 Excel 重新解析并覆盖写入 bom_workflow.db（Excel 更新后点此刷新）"
                      onClick={() => void runSyncFromExcel(detailState.row)}
                    >
                      从 Excel 同步
                    </button>
                    {detailState.detail.items.length === 0 ? (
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
                    ) : null}
                  </>
                ) : null}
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
                        <td><BomItemThumbnail partName={child.partName} onPreview={openThumbPreview} /></td>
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
              <div className="bom-detail-body">
                {detailPages.length > 1 ? (
                  <div className="bom-current-sheet-bar">
                    <span className="bom-current-sheet-label">当前工作表</span>
                    <strong>{currentPageName || "—"}</strong>
                    <span className="toolbar-muted">
                      本页 {currentPageItems.length} 行
                      {" · "}
                      共 {detailPages.length} 个工作表 / {detailState.detail.items.length} 行
                      （点底部标签或目录整机名切换，与 Excel sheet 对应）
                    </span>
                  </div>
                ) : null}
                <div className="workflow-excel-preview-table-wrap bom-detail-table-wrap">
                  <table className="workflow-table workflow-excel-preview-table workflow-bom-preview-table">
                    <thead>
                      <tr>
                        <th style={{ width: 60 }}>缩略图</th>
                        <th>{currentPageName === "目录" ? "类型" : "生产类型"}</th>
                        <th>{currentPageName === "目录" ? "整机名称" : "零件号"}</th>
                        <th>{currentPageName === "目录" ? "套数" : "数量"}</th>
                        <th>尺寸</th>
                        <th>喷漆</th>
                        <th>颜色</th>
                      </tr>
                    </thead>
                    <tbody>
                      {renderBomItemRows(currentPageItems)}
                    </tbody>
                  </table>
                </div>
                <BomSheetTabs
                  pages={detailPages}
                  activeName={currentPageName}
                  onSelect={(name) => {
                    setActiveBomPage(name);
                    setChildTableView(null);
                    setExpandedBomKeys(new Set());
                  }}
                />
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
                      <th title="零件同目录是否有同名 .slddrw">SLDDRW</th>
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
                  || "无 BOM 明细。可点「从 Excel 同步」，或切换「零件BOM / 喷漆BOM」查看"}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {previewImage ? (
        <div
          className="graph-image-modal"
          onClick={() => setPreviewImage(null)}
          role="dialog"
          aria-modal="true"
          aria-label="缩略图大图"
        >
          <div className="graph-image-modal-inner" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="graph-image-close" onClick={() => setPreviewImage(null)}>
              关闭
            </button>
            <img src={previewImage.url} alt={previewImage.title} />
            <div className="toolbar-muted">{previewImage.title}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
