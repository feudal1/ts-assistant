import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi } from "./electronApi";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { downloadChatArtifactFile } from "./aiChatShared";
import { isPartBomExportType } from "./assemblyBomApi";
import {
  BOM_WORKFLOW_DEFAULT_DB,
  finalProductionStatus,
  formatStatusHistoryLabel,
  isProductionComplete,
  productionStatusOptions,
  statusHistoryTooltip,
  type BomWorkflowExport,
  type BomWorkflowItem,
  type BomWorkflowQueryResult,
  type BomWorkflowUpdateResult,
  type PartBomExportListRow,
} from "./bomWorkflowTypes";
import {
  pathLeafName,
  resolveOrderFolderFromAbsolutePath,
} from "./orderFolderUtils";
import MaterialPrepPage from "./MaterialPrepPage";
import MachineCatalogPage from "./MachineCatalogPage";
import PartBomOrderPage, {
  PartBomItemThumbnail,
  readPartBomOrderParamsFromUrl,
} from "./PartBomOrderPage";

type HallTab = "tables" | "material" | "catalog";

function parseHallTabFromUrl(): HallTab {
  try {
    const raw = new URLSearchParams(window.location.search).get("hallTab");
    if (raw === "material" || raw === "tables" || raw === "catalog") return raw;
  } catch {
    // ignore
  }
  return "tables";
}

/** 独立弹窗/标签：只显示备料汇总，不整页复制流程大厅 */
function isMaterialOnlyDetached(): boolean {
  try {
    const p = new URLSearchParams(window.location.search);
    return p.get("detached") === "1" && p.get("hallTab") === "material";
  } catch {
    return false;
  }
}

/** 独立弹窗/标签：只显示整机目录 BOM */
function isCatalogOnlyDetached(): boolean {
  try {
    const p = new URLSearchParams(window.location.search);
    return p.get("detached") === "1" && p.get("hallTab") === "catalog";
  } catch {
    return false;
  }
}

/** 独立弹窗/标签：只显示某一订单的零件 BOM */
function isPartBomOrderOnlyDetached(): boolean {
  try {
    const p = new URLSearchParams(window.location.search);
    return p.get("detached") === "1" && p.get("hallTab") === "partBom";
  } catch {
    return false;
  }
}

function MaterialPrepDetachedPage() {
  return (
    <div className="workflow-shell material-prep-detached-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>备料汇总</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            未完成零件 BOM 的需求汇总；可与主窗口流程大厅对照查看。
          </div>
        </div>
      </header>
      <MaterialPrepPage />
    </div>
  );
}

function MachineCatalogDetachedPage() {
  return (
    <div className="workflow-shell material-prep-detached-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>整机目录BOM</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            未完成零件 BOM 目录页整机汇总；可与主窗口流程大厅对照查看。
          </div>
        </div>
      </header>
      <MachineCatalogPage />
    </div>
  );
}

function PartBomOrderDetachedPage() {
  const params = readPartBomOrderParamsFromUrl();
  if (!params?.excelPath) {
    return (
      <div className="workflow-shell material-prep-detached-shell">
        <header className="header-panel workflow-toolbar">
          <div>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>零件 BOM</div>
            <div className="toolbar-muted">缺少 excelPath，无法打开订单零件 BOM。</div>
          </div>
        </header>
      </div>
    );
  }
  const titleName =
    params.orderFolderName?.trim() ||
    pathLeafName(params.assemblyPath ?? "") ||
    "订单";
  return (
    <div className="workflow-shell material-prep-detached-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            零件 BOM · {titleName}
          </div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            该订单的零件 BOM 明细；可与备料汇总对照查看。
          </div>
        </div>
      </header>
      <PartBomOrderPage
        excelPath={params.excelPath}
        assemblyPath={params.assemblyPath}
        orderFolderName={params.orderFolderName}
        exportType={params.exportType}
      />
    </div>
  );
}

type BomPreviewState = {
  title: string;
  row: PartBomExportListRow;
  loading: boolean;
  error: string | null;
  exportInfo: BomWorkflowExport | null;
  items: BomWorkflowItem[];
};

function formatTime(msOrText: number | string): string {
  if (typeof msOrText === "number") {
    if (!msOrText) return "—";
    return new Date(msOrText).toLocaleString("zh-CN", { hour12: false });
  }
  const text = String(msOrText ?? "").trim();
  if (!text) return "—";
  const asNum = Number(text);
  if (Number.isFinite(asNum) && asNum > 1e11) {
    return new Date(asNum).toLocaleString("zh-CN", { hour12: false });
  }
  return text;
}

function assemblyFileName(path: string): string {
  return pathLeafName(path) || "—";
}

/** 列表行稳定键：勿单独用 exportId（历史幽灵行多为 0，会撞键导致勾选乱跳） */
function partBomRowKey(row: Pick<PartBomExportListRow, "exportId" | "excelPath" | "assemblyPath">): string {
  const excel = String(row.excelPath ?? "").trim().toLowerCase();
  if (excel) return `excel:${excel}`;
  const asm = String(row.assemblyPath ?? "").trim().toLowerCase();
  if (asm) return `asm:${asm}`;
  const id = Math.floor(Number(row.exportId) || 0);
  return id > 0 ? `id:${id}` : `row:${excel}|${asm}`;
}

/** 只更新被点的那一行；优先 Excel 路径，避免历史重复 exportId 误伤其它订单 */
function isSamePartBomRow(
  a: Pick<PartBomExportListRow, "exportId" | "excelPath" | "assemblyPath">,
  b: Pick<PartBomExportListRow, "exportId" | "excelPath" | "assemblyPath">,
): boolean {
  const aExcel = String(a.excelPath ?? "").trim().toLowerCase();
  const bExcel = String(b.excelPath ?? "").trim().toLowerCase();
  if (aExcel && bExcel) return aExcel === bExcel;
  const aAsm = String(a.assemblyPath ?? "").trim().toLowerCase();
  const bAsm = String(b.assemblyPath ?? "").trim().toLowerCase();
  if (aAsm && bAsm && aAsm === bAsm) return true;
  const aId = Math.floor(Number(a.exportId) || 0);
  const bId = Math.floor(Number(b.exportId) || 0);
  // 仅当双方都没有 Excel 路径时才用 id（避免重复 id 串改）
  return Boolean(aId > 0 && bId > 0 && aId === bId && !aExcel && !bExcel);
}

function countCompleted(items: BomWorkflowItem[]): { done: number; total: number } {
  const visible = items.filter((x) => String(x.sectionName ?? "").trim() !== "目录");
  const total = visible.length;
  const done = visible.filter((x) =>
    isProductionComplete(x.categoryGroup, x.productionStatus),
  ).length;
  return { done, total };
}

/** 整机名归一化键：目录行 partName 与明细行 sectionName 大小写可能不一致 */
function machineKey(name: string): string {
  return String(name ?? "").trim().toLocaleLowerCase();
}

async function listPartBomExportsApi(includeCompleted: boolean): Promise<{
  success: boolean;
  message: string;
  rows: PartBomExportListRow[];
}> {
  // 优先 chat-proxy：会把「导出历史有、库漏写」的 Excel 自动补入库
  try {
    const u = new URL(`${getChatProxyOrigin()}/api/part-bom-exports`);
    if (!includeCompleted) u.searchParams.set("includeCompleted", "0");
    const res = await fetch(u.toString());
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    // Vite 未代理时会把 SPA HTML 以 200 返回，不能当 JSON 成功
    if (res.ok && ct.includes("application/json")) {
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        rows?: PartBomExportListRow[];
      };
      if (data.success !== false) {
        return {
          success: true,
          message: data.message || "",
          rows: data.rows ?? [],
        };
      }
    }
  } catch {
    // fall through to Electron
  }

  const api = getElectronApi();
  if (api?.listPartBomExports) {
    const res = await api.listPartBomExports({ includeCompleted });
    return {
      success: res.success !== false,
      message: res.message || "",
      rows: res.rows ?? [],
    };
  }
  return {
    success: false,
    message: "无法读取零件 BOM 列表（需要 chat-proxy 或 Electron）",
    rows: [],
  };
}

async function setExportCompleteApi(options: {
  exportId?: number;
  excelPath?: string;
  assemblyPath?: string;
  exportType?: string;
  assemblyDisplayName?: string;
  workflowComplete: boolean;
}): Promise<{ success: boolean; message: string; exportId?: number }> {
  // 与列表一致：优先 chat-proxy（会补入库 / 历史空文件写 stub）
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/part-bom-set-complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(options),
    });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("application/json")) {
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        exportId?: number;
      };
      if (data.success !== false) {
        return {
          success: true,
          message: data.message || "",
          exportId: Number(data.exportId) || undefined,
        };
      }
      return { success: false, message: data.message || "更新失败" };
    }
  } catch {
    // fall through to Electron
  }

  const api = getElectronApi();
  if (api?.setBomExportWorkflowComplete) {
    try {
      const res = await api.setBomExportWorkflowComplete(options);
      return {
        success: res.success !== false,
        message: res.message || "",
        exportId: Number((res as { exportId?: number }).exportId) || undefined,
      };
    } catch (e) {
      return { success: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
  return { success: false, message: "无法更新完成状态（需要 chat-proxy 或 Electron）" };
}

/** 网页端「查明细」：按 Excel 路径查 BOM 明细，优先 chat-proxy，失败回退 Electron */
async function queryBomWorkflowByExcelApi(options: {
  excelPath: string;
}): Promise<BomWorkflowQueryResult> {
  try {
    const u = new URL(`${getChatProxyOrigin()}/api/part-bom-query-by-excel`);
    u.searchParams.set("excelPath", options.excelPath);
    const res = await fetch(u.toString());
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    // Vite 未代理时会把 SPA HTML 以 200 返回，不能当 JSON 成功
    if (res.ok && ct.includes("application/json")) {
      const data = (await res.json()) as BomWorkflowQueryResult;
      if (data.success !== false) {
        return {
          success: true,
          message: data.message || "",
          export: data.export ?? null,
          items: data.items ?? [],
        };
      }
    }
  } catch {
    // fall through to Electron
  }
  const api = getElectronApi();
  if (api?.queryBomWorkflowByExcel) {
    const res = await api.queryBomWorkflowByExcel({ excelPath: options.excelPath });
    return {
      success: res.success !== false,
      message: res.message || "",
      export: res.export ?? null,
      items: res.items ?? [],
    };
  }
  return {
    success: false,
    message: "无法读取 BOM 明细（需要 chat-proxy 或 Electron）",
    export: null,
    items: [],
  };
}

/** 网页端「从 Excel 刷新/导入」：优先 chat-proxy，失败回退 Electron */
async function syncBomWorkflowFromExcelApi(options: {
  excelPath: string;
  assemblyPath: string;
  exportType: string;
  assemblyDisplayName?: string;
}): Promise<BomWorkflowQueryResult> {
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/part-bom-sync-from-excel`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(options),
    });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && ct.includes("application/json")) {
      const data = (await res.json()) as BomWorkflowQueryResult;
      if (data.success !== false) {
        return {
          success: true,
          message: data.message || "",
          export: data.export ?? null,
          items: data.items ?? [],
        };
      }
    }
  } catch {
    // fall through to Electron
  }
  const api = getElectronApi();
  if (api?.syncBomWorkflowFromExcel) {
    const res = await api.syncBomWorkflowFromExcel(options);
    return {
      success: res.success !== false,
      message: res.message || "",
      export: res.export ?? null,
      items: res.items ?? [],
    };
  }
  return {
    success: false,
    message: "无法从 Excel 导入（需要 chat-proxy 或 Electron）",
    export: null,
    items: [],
  };
}

/** 网页端：更新单条生产状态，优先 chat-proxy，失败回退 Electron */
async function updateBomWorkflowProductionStatusApi(options: {
  itemId: number;
  categoryGroup: string;
  productionStatus: string;
}): Promise<BomWorkflowUpdateResult> {
  try {
    const res = await fetch(
      `${getChatProxyOrigin()}/api/part-bom-update-production-status`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(options),
      },
    );
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && ct.includes("application/json")) {
      const data = (await res.json()) as BomWorkflowUpdateResult;
      if (data.success !== false) {
        return {
          success: true,
          message: data.message || "",
          changed: Number(data.changed) || 0,
          logEntry: data.logEntry ?? null,
        };
      }
      return { success: false, message: data.message || "更新失败" };
    }
  } catch {
    // fall through to Electron
  }
  const api = getElectronApi();
  if (api?.updateBomWorkflowProductionStatus) {
    const res = await api.updateBomWorkflowProductionStatus(options);
    return {
      success: res.success !== false,
      message: res.message || "",
      changed: Number(res.changed) || 0,
      logEntry: res.logEntry ?? null,
    };
  }
  return { success: false, message: "无法更新生产状态（需要 chat-proxy 或 Electron）" };
}

/** 网页端：整类批量更新生产状态，优先 chat-proxy，失败回退 Electron */
async function markBomWorkflowCategoryStatusApi(options: {
  exportId: number;
  categoryGroup: string;
  productionStatus?: string;
}): Promise<BomWorkflowUpdateResult> {
  try {
    const res = await fetch(
      `${getChatProxyOrigin()}/api/part-bom-mark-category-status`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(options),
      },
    );
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && ct.includes("application/json")) {
      const data = (await res.json()) as BomWorkflowUpdateResult;
      if (data.success !== false) {
        return {
          success: true,
          message: data.message || "",
          changed: Number(data.changed) || 0,
          logEntry: data.logEntry ?? null,
        };
      }
      return { success: false, message: data.message || "批量更新失败" };
    }
  } catch {
    // fall through to Electron
  }
  const api = getElectronApi();
  if (api?.markBomWorkflowCategoryStatus) {
    const res = await api.markBomWorkflowCategoryStatus(options);
    return {
      success: res.success !== false,
      message: res.message || "",
      changed: Number(res.changed) || 0,
      logEntry: res.logEntry ?? null,
    };
  }
  return { success: false, message: "无法批量更新（需要 chat-proxy 或 Electron）" };
}

export default function WorkflowHallPage() {
  if (isMaterialOnlyDetached()) {
    return <MaterialPrepDetachedPage />;
  }
  if (isCatalogOnlyDetached()) {
    return <MachineCatalogDetachedPage />;
  }
  if (isPartBomOrderOnlyDetached()) {
    return <PartBomOrderDetachedPage />;
  }
  return <WorkflowHallMain />;
}

function WorkflowHallMain() {
  const [tab, setTab] = useState<HallTab>(() => parseHallTabFromUrl());
  const [rows, setRows] = useState<PartBomExportListRow[]>([]);
  const [showCompleted, setShowCompleted] = useState(true);
  const [bridgeHint, setBridgeHint] = useState("尚未加载零件 BOM");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [bomPreview, setBomPreview] = useState<BomPreviewState | null>(null);
  /** 明细弹窗视图：先展示整机目录，再按整机下钻或切到全部明细 */
  const [previewView, setPreviewView] = useState<"catalog" | "parts">("catalog");
  const [previewMachine, setPreviewMachine] = useState<string | null>(null);
  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(null);
  const [completingKey, setCompletingKey] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const hydrateTables = useCallback(async () => {
    const res = await listPartBomExportsApi(showCompleted);
    const filtered = (res.rows ?? []).filter((r) => isPartBomExportType(r.exportType));
    setRows(filtered);
    setBridgeHint(
      res.success
        ? res.message ||
            `共 ${filtered.length} 张服务器零件 BOM（${BOM_WORKFLOW_DEFAULT_DB}）`
        : res.message || "加载失败",
    );
  }, [showCompleted]);

  useEffect(() => {
    void hydrateTables();
  }, [hydrateTables]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await hydrateTables();
    } finally {
      setLoading(false);
    }
  }, [hydrateTables]);

  const toggleComplete = useCallback(
    async (row: PartBomExportListRow, next: boolean) => {
      const rowKey = partBomRowKey(row);
      setCompletingKey(rowKey);
      // 先本地更新，避免等待接口时看起来像「没反应」
      setRows((prev) =>
        prev
          .map((x) =>
            isSamePartBomRow(x, row) ? { ...x, workflowComplete: next } : x,
          )
          .filter((x) => showCompleted || !x.workflowComplete),
      );
      try {
        const res = await setExportCompleteApi({
          exportId: row.exportId,
          excelPath: row.excelPath,
          assemblyPath: row.assemblyPath,
          exportType: row.exportType || "喷漆单位零件BOM",
          assemblyDisplayName: row.assemblyDisplayName,
          workflowComplete: next,
        });
        if (!res.success) {
          // 回滚
          setRows((prev) =>
            prev
              .map((x) =>
                isSamePartBomRow(x, row) ? { ...x, workflowComplete: !next } : x,
              )
              .filter((x) => showCompleted || !x.workflowComplete),
          );
          showToast(res.message || "更新失败");
          return;
        }
        setRows((prev) =>
          prev.map((x) =>
            isSamePartBomRow(x, row)
              ? {
                  ...x,
                  exportId: res.exportId && res.exportId > 0 ? res.exportId : x.exportId,
                  workflowComplete: next,
                }
              : x,
          ),
        );
        showToast(next ? "已勾选完成" : "已取消完成");
      } finally {
        setCompletingKey(null);
      }
    },
    [showCompleted, showToast],
  );

  const openExcel = useCallback(
    async (excelPath: string) => {
      const api = getElectronApi();
      if (api?.openPath) {
        const err = await api.openPath(excelPath);
        if (err) showToast(`打开失败：${err}`);
        return;
      }
      // 网页端：经 chat-proxy 读盘下载 Excel
      const u = new URL(`${getChatProxyOrigin()}/api/chat-artifact`);
      u.searchParams.set("path", excelPath);
      window.open(u.toString(), "_blank");
    },
    [showToast],
  );

  const downloadExcel = useCallback(
    async (excelPath: string) => {
      const result = await downloadChatArtifactFile(excelPath);
      if (!result.ok) {
        showToast(`下载失败：${result.message || "无法读取 Excel"}`);
        return;
      }
      showToast("Excel 已开始下载");
    },
    [showToast],
  );

  const revealInFolder = useCallback(
    async (excelPath: string) => {
      const api = getElectronApi();
      if (!api?.showItemInFolder) {
        showToast("网页端不支持定位到文件夹，可点「打开」下载 Excel");
        return;
      }
      await api.showItemInFolder(excelPath);
    },
    [showToast],
  );

  const loadBomPreview = useCallback(
    async (row: PartBomExportListRow) => {
      const title = `零件 BOM · ${row.orderFolderName || assemblyFileName(row.assemblyPath)}`;
      setBomPreview({
        title,
        row,
        loading: true,
        error: null,
        exportInfo: null,
        items: [],
      });
      // 每次打开明细都回到首屏：整机目录
      setPreviewView("catalog");
      setPreviewMachine(null);

      try {
        let result = await queryBomWorkflowByExcelApi({ excelPath: row.excelPath });
        if (!result.items?.length) {
          result = await syncBomWorkflowFromExcelApi({
            excelPath: row.excelPath,
            assemblyPath: row.assemblyPath,
            exportType: row.exportType || "喷漆单位零件BOM",
            assemblyDisplayName: row.assemblyDisplayName,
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
      const res = await updateBomWorkflowProductionStatusApi({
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
    if (!bomPreview?.exportInfo?.id) {
      showToast("无法批量更新：缺少导出记录");
      return;
    }
    const nextStatus = finalProductionStatus("钣金");
    const res = await markBomWorkflowCategoryStatusApi({
      exportId: bomPreview.exportInfo.id,
      categoryGroup: "钣金",
      productionStatus: nextStatus,
    });
    if (!res.success) {
      showToast(res.message || "批量更新失败");
      return;
    }
    const refreshed = await queryBomWorkflowByExcelApi({
      excelPath: bomPreview.row.excelPath,
    });
    setBomPreview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items:
          refreshed.items ??
          prev.items.map((x) =>
            x.categoryGroup === "钣金" ? { ...x, productionStatus: nextStatus } : x,
          ),
      };
    });
    showToast(res.message || `已将钣金件更新为「${nextStatus}」`);
  }, [bomPreview, showToast]);

  const resyncFromExcel = useCallback(async () => {
    if (!bomPreview) return;
    setBomPreview((prev) => (prev ? { ...prev, loading: true } : prev));
    const result = await syncBomWorkflowFromExcelApi({
      excelPath: bomPreview.row.excelPath,
      assemblyPath: bomPreview.row.assemblyPath,
      exportType: bomPreview.row.exportType || "喷漆单位零件BOM",
      assemblyDisplayName: bomPreview.row.assemblyDisplayName,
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
    void hydrateTables();
  }, [bomPreview, showToast, hydrateTables]);

  const incompleteCount = useMemo(
    () => rows.filter((r) => !r.workflowComplete).length,
    [rows],
  );

  const previewProgress = useMemo(() => {
    if (!bomPreview?.items.length) return null;
    return countCompleted(bomPreview.items);
  }, [bomPreview?.items]);

  const previewCatalogItems = useMemo(() => {
    if (!bomPreview) return [];
    const catalogRows = bomPreview.items.filter(
      (item) => String(item.sectionName ?? "").trim() === "目录",
    );
    if (catalogRows.length > 0) return catalogRows;

    const byMachine = new Map<string, BomWorkflowItem>();
    for (const item of bomPreview.items) {
      const section = String(item.sectionName ?? "").trim();
      if (!section || section === "零件BOM" || section === "全部" || section.startsWith("子机_")) {
        continue;
      }
      const key = machineKey(section);
      if (!byMachine.has(key)) {
        byMachine.set(key, {
          ...item,
          id: 0,
          partName: section,
          quantity: 1,
          dimension: "",
          categoryGroup: "目录",
          paintStatus: "",
          paintColor: "",
          sectionName: "目录",
          statusHistory: [],
        });
      }
    }
    return [...byMachine.values()].sort((a, b) => a.partName.localeCompare(b.partName, "zh-CN"));
  }, [bomPreview]);

  /** 各整机明细的完工进度（目录行不计入），键与 previewCatalogItems 对齐 */
  const previewMachineProgress = useMemo(() => {
    const map = new Map<string, { done: number; total: number }>();
    if (!bomPreview) return map;
    for (const item of bomPreview.items) {
      const key = machineKey(item.sectionName ?? "");
      if (!key || key === machineKey("目录")) continue;
      const agg = map.get(key) ?? { done: 0, total: 0 };
      agg.total += 1;
      if (isProductionComplete(item.categoryGroup, item.productionStatus)) agg.done += 1;
      map.set(key, agg);
    }
    return map;
  }, [bomPreview]);

  /** 明细表数据：选中整机时只看该整机的零件，未选中时看全部 */
  const previewMachineItems = useMemo(() => {
    if (!bomPreview) return [];
    if (!previewMachine) return bomPreview.items;
    const key = machineKey(previewMachine);
    return bomPreview.items.filter((item) => machineKey(item.sectionName ?? "") === key);
  }, [bomPreview, previewMachine]);

  const activeMachineProgress = previewMachine
    ? previewMachineProgress.get(machineKey(previewMachine))
    : undefined;

  const incompleteOrdersLabel = useMemo(() => {
    const names = new Set<string>();
    for (const r of rows) {
      if (r.workflowComplete) continue;
      const name =
        r.orderFolderName ||
        pathLeafName(resolveOrderFolderFromAbsolutePath(r.assemblyPath) ?? "") ||
        assemblyFileName(r.assemblyPath);
      if (name) names.add(name);
    }
    return names.size;
  }, [rows]);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>流程大厅 · 零件 BOM</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            只显示零件 BOM；勾选表完成状态。备料时汇总未完成表的零件需求，点零件可反查来自哪些整机及数量。
          </div>
        </div>
        <div className="workflow-toolbar-actions">
          <span className="toolbar-muted">
            未完成 {incompleteCount} 张 · 涉及约 {incompleteOrdersLabel} 个订单/项目
          </span>
          <button type="button" className="btn-secondary" disabled={loading} onClick={() => void refresh()}>
            {loading ? "刷新中…" : "刷新"}
          </button>
        </div>
      </header>

      <div className="workflow-editor-tabs" style={{ padding: "0 12px 8px" }}>
        <button
          type="button"
          className={`workflow-editor-tab${tab === "tables" ? " workflow-editor-tab--active" : ""}`}
          onClick={() => setTab("tables")}
        >
          零件 BOM 表
        </button>
        <button
          type="button"
          className={`workflow-editor-tab${tab === "material" ? " workflow-editor-tab--active" : ""}`}
          onClick={() => setTab("material")}
        >
          备料汇总
        </button>
        <button
          type="button"
          className={`workflow-editor-tab${tab === "catalog" ? " workflow-editor-tab--active" : ""}`}
          onClick={() => setTab("catalog")}
        >
          整机目录BOM
        </button>
      </div>

      {tab === "tables" ? (
        <>
          <div className="toolbar-muted" style={{ padding: "0 12px 8px", fontSize: 13 }}>
            {bridgeHint}
          </div>

          <div style={{ padding: "0 12px 8px", display: "flex", gap: 12, alignItems: "center" }}>
            <label className="workflow-bom-produced-toggle">
              <input
                type="checkbox"
                checked={showCompleted}
                onChange={(e) => setShowCompleted(e.target.checked)}
              />
              显示已完成表
            </label>
          </div>

          {rows.length === 0 ? (
            <div className="empty-hint" style={{ padding: 24 }}>
              服务器暂无零件 BOM。请在 SolidWorks 中导出零件 BOM，记录会写入服务器的
              <code>{BOM_WORKFLOW_DEFAULT_DB}</code>。
            </div>
          ) : (
            <div className="workflow-table-wrap" style={{ padding: "0 12px 16px" }}>
              <table className="workflow-table" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th style={{ width: 72 }}>完成</th>
                    <th>导出时间</th>
                    <th>订单/项目</th>
                    <th>装配体</th>
                    <th>进度</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={partBomRowKey(row)}
                      className={row.workflowComplete ? "workflow-bom-row--produced" : undefined}
                    >
                      <td>
                        <label className="workflow-bom-produced-toggle">
                          <input
                            type="checkbox"
                            checked={row.workflowComplete}
                            disabled={completingKey === partBomRowKey(row)}
                            onChange={(e) => void toggleComplete(row, e.target.checked)}
                          />
                          {completingKey === partBomRowKey(row)
                            ? "保存中…"
                            : row.workflowComplete
                              ? "已完成"
                              : "未完成"}
                        </label>
                      </td>
                      <td>{formatTime(row.exportedAt)}</td>
                      <td title={row.orderFolder ?? undefined}>
                        {row.orderFolderName || "—"}
                      </td>
                      <td title={row.assemblyPath}>
                        {row.assemblyDisplayName || assemblyFileName(row.assemblyPath)}
                      </td>
                      <td>
                        {row.completedItemCount}/{row.itemCount}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ marginRight: 6 }}
                          onClick={() => void loadBomPreview(row)}
                        >
                          查明细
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
                          style={{ marginRight: 6 }}
                          onClick={() => void downloadExcel(row.excelPath)}
                        >
                          下载 Excel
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
        </>
      ) : tab === "material" ? (
        <MaterialPrepPage />
      ) : (
        <MachineCatalogPage />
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
                <div
                  className="workflow-editor-tabs"
                  style={{ padding: 0, borderBottom: "none", marginBottom: 0 }}
                >
                  <button
                    type="button"
                    className={`workflow-editor-tab${previewView === "catalog" ? " workflow-editor-tab--active" : ""}`}
                    disabled={bomPreview.loading}
                    title="查看当前订单下的全部整机目录"
                    onClick={() => {
                      setPreviewView("catalog");
                      setPreviewMachine(null);
                    }}
                  >
                    整机目录
                  </button>
                  <button
                    type="button"
                    className={`workflow-editor-tab${previewView === "parts" ? " workflow-editor-tab--active" : ""}`}
                    disabled={bomPreview.loading}
                    onClick={() => setPreviewView("parts")}
                  >
                    全部明细
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={
                    bomPreview.loading ||
                    !bomPreview.items.some((x) => x.categoryGroup === "钣金")
                  }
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
            ) : previewView === "catalog" ? (
              <div className="workflow-excel-preview-table-wrap">
                {previewCatalogItems.length === 0 ? (
                  <div className="empty-hint" style={{ padding: 24 }}>
                    当前订单没有可识别的整机目录。
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ marginLeft: 8 }}
                      onClick={() => setPreviewView("parts")}
                    >
                      查看全部明细
                    </button>
                  </div>
                ) : (
                  <table className="workflow-table workflow-excel-preview-table">
                    <thead>
                      <tr>
                        <th style={{ width: 64 }}>缩略图</th>
                        <th>整机名称</th>
                        <th style={{ width: 72 }}>套数</th>
                        <th style={{ width: 96 }}>完工进度</th>
                        <th style={{ width: 90 }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewCatalogItems.map((item) => {
                        const progress = previewMachineProgress.get(
                          machineKey(item.partName),
                        );
                        return (
                          <tr key={item.id || `${item.rowIndex}-${item.partName}`}>
                            <td>
                              <PartBomItemThumbnail
                                partName={item.partName}
                                hasThumbnail={item.hasThumbnail}
                                thumbnailRecordId={item.thumbnailRecordId}
                                onPreview={(url, title) => setThumbPreview({ url, title })}
                              />
                            </td>
                            <td>{item.partName}</td>
                            <td>{item.quantity}</td>
                            <td className="toolbar-muted">
                              {progress ? `${progress.done} / ${progress.total}` : "—"}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => {
                                  setPreviewMachine(item.partName);
                                  setPreviewView("parts");
                                }}
                              >
                                查明细
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            ) : (
              <>
                {previewMachine ? (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "0 16px 10px",
                    }}
                  >
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setPreviewMachine(null)}
                    >
                      ← 返回整机目录
                    </button>
                    <span style={{ fontWeight: 600 }}>{previewMachine}</span>
                    {activeMachineProgress ? (
                      <span className="toolbar-muted" style={{ fontSize: 13 }}>
                        完工进度：{activeMachineProgress.done} / {activeMachineProgress.total}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              <div className="workflow-excel-preview-table-wrap">
                <table className="workflow-table workflow-excel-preview-table workflow-bom-preview-table">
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
                    {previewMachineItems
                      .filter((item) => String(item.sectionName ?? "").trim() !== "目录")
                      .map((item) => {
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
              </>
            )}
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
          style={{ zIndex: 1400 }}
        >
          <div
            className="graph-image-modal-inner"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="graph-image-close"
              onClick={() => setThumbPreview(null)}
              aria-label="关闭缩略图"
            >
              ×
            </button>
            <img src={thumbPreview.url} alt={`${thumbPreview.title} 大图`} />
            <div className="toolbar-muted" style={{ marginTop: 8, textAlign: "center" }}>
              {thumbPreview.title}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
