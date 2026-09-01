import {
  BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST,
  resolveBomExportHistoryLatestJsonPath,
} from "./bomExportHistoryPaths";
import {
  dedupeBomExportHistoryEntries,
  normalizeBomExportHistoryEntry,
  parseBomExportHistoryFileJson,
  type BomExportHistoryEntry,
  type BomExportHistorySnapshot,
} from "./bomExportHistoryTypes";
import { BOM_WORKFLOW_DEFAULT_DB } from "./bomWorkflowTypes";
import type { BomWorkflowExport, BomWorkflowItem, BomWorkflowQueryResult } from "./bomWorkflowTypes";
import { getChatProxyOrigin, getChatArtifactDownloadUrl } from "./chatProxyUrl";
import { getElectronApi, isElectron } from "./electronApi";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { queryAssemblyRefreshRecords } from "./assemblyRefreshRecordApi";
import type { AssemblyRefreshRecordRow } from "./assemblyRefreshRecordTypes";
import type { AssemblyPartFileRow } from "./partDrawingStatusTypes";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import {
  ASSEMBLY_BOM_DETAIL_API_PATH,
  ASSEMBLY_BOM_LIST_API_PATH,
  ASSEMBLY_BOM_SYNC_API_PATH,
  ASSEMBLY_BOM_COMPUTE_PAINT_BOM_API_PATH,
  ASSEMBLY_BOM_THUMBNAIL_API_PATH,
  ASSEMBLY_BOM_ITEM_THUMBNAIL_API_PATH,
} from "./assemblyBomPaths";

/** 装配体 BOM 页关心的导出类型（与插件写入 bom_workflow.db 的类型对齐） */
export const PAINT_BOM_EXPORT_TYPES = ["喷漆单位零件BOM", "喷漆", "装配体层级表"] as const;

export type PaintBomExportType = (typeof PAINT_BOM_EXPORT_TYPES)[number];

export type AssemblyBomListBomTypeFilter = "all" | "part" | "paint";

export type AssemblyBomListRow = AssemblyRefreshRecordRow & {
  /** 装配体刷新记录主键（仅在通过 chat-proxy / 部分场景下填充；用于浏览器模式请求缩略图 URL） */
  refreshRecordId?: number;
  paintExcelPath?: string;
  paintExportedAt?: number;
  paintExportType?: string;
  /** 零件 BOM（喷漆单位零件BOM）导出 id，与流程大厅完成勾选共用 */
  partExportId?: number;
  partExcelPath?: string;
  partExportedAt?: number;
  paintBomExcelPath?: string;
  paintBomExportedAt?: number;
  paintBomExportType?: string;
  hasPartBom?: boolean;
  hasPaintBom?: boolean;
  /** 与流程大厅零件 BOM 订单完成状态同步（bom_exports.workflow_complete） */
  workflowComplete?: boolean;
};

export type AssemblyBomDetailSource = "workflow_db" | "excel_sync" | "assembly_parts";

export type AssemblyBomDetail = {
  source: AssemblyBomDetailSource;
  assemblyPath: string;
  assemblyName: string;
  excelPath: string;
  export: BomWorkflowExport | null;
  items: BomWorkflowItem[];
  /** 与零件 BOM Excel 一致的分页（目录 + 各整机） */
  pages?: Array<{ name: string; items: BomWorkflowItem[] }>;
  partFileRows: AssemblyPartFileRow[];
  message: string;
};

function assemblyBaseName(assemblyPath: string): string {
  const p = assemblyPath.trim().replace(/[/\\]+$/, "");
  const parts = p.split(/[/\\]/);
  const file = parts[parts.length - 1] ?? "";
  return file.replace(/\.sldasm$/i, "") || file || "assembly";
}

function paintBomDir(assemblyPath: string): { dir: string; sep: string; baseName: string } {
  const trimmed = assemblyPath.trim().replace(/[/\\]+$/, "");
  const sep = trimmed.includes("\\") ? "\\" : "/";
  const lastSep = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  const dir = lastSep >= 0 ? trimmed.slice(0, lastSep) : trimmed;
  return { dir, sep, baseName: assemblyBaseName(trimmed) };
}

/** 与插件 1045 输出路径一致：装配体目录下「钣金\装配体名_喷漆.xlsx」 */
export function predictPaintBomExcelPath(assemblyPath: string): string {
  const { dir, sep, baseName } = paintBomDir(assemblyPath);
  return `${dir}${sep}钣金${sep}${baseName}_喷漆.xlsx`;
}

/** 与插件 1063 输出路径一致：装配体目录下「钣金\装配体名_零件BOM.xlsx」 */
export function predictPaintUnitBomExcelPath(assemblyPath: string): string {
  const { dir, sep, baseName } = paintBomDir(assemblyPath);
  return `${dir}${sep}钣金${sep}${baseName}_零件BOM.xlsx`;
}

export function isPaintBomExportType(exportType: string): boolean {
  return (PAINT_BOM_EXPORT_TYPES as readonly string[]).includes(exportType.trim());
}

export function isPartBomExportType(exportType: string): boolean {
  return String(exportType ?? "").trim() === "喷漆单位零件BOM";
}

/** 列表/详情展示用：喷漆单位零件BOM → 零件 BOM */
export function formatAssemblyBomExportTypeLabel(exportType: string): string {
  const t = String(exportType ?? "").trim();
  if (t === "喷漆单位零件BOM") return "零件 BOM";
  if (t === "喷漆" || t === "装配体层级表") return "喷漆 BOM";
  return t || "BOM";
}

export function inferExportTypeFromExcelPath(excelPath: string): PaintBomExportType {
  const name = excelPath.trim().toLowerCase();
  if (name.includes("_零件bom.xlsx") || name.includes("_零件bom.xls")) {
    return "喷漆单位零件BOM";
  }
  return "喷漆";
}

function predictExcelPathForExportType(assemblyPath: string, exportType?: string): string {
  return isPartBomExportType(exportType ?? "")
    ? predictPaintUnitBomExcelPath(assemblyPath)
    : predictPaintBomExcelPath(assemblyPath);
}

function pathsEqual(a: string, b: string): boolean {
  return a.trim().replace(/[/\\]+$/, "").toLowerCase() === b.trim().replace(/[/\\]+$/, "").toLowerCase();
}

function dedupePaths(paths: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of paths) {
    const trimmed = p.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function collectPaintBomExcelPathCandidates(
  assemblyPath: string,
  preferred?: string,
): string[] {
  return dedupePaths([
    preferred ?? "",
    predictPaintUnitBomExcelPath(assemblyPath),
    predictPaintBomExcelPath(assemblyPath),
  ]);
}

/* ===================== 浏览器模式：经 chat-proxy 读 / 写 bom_workflow.db ===================== */

type AssemblyBomListProxyResult = {
  rows: AssemblyBomListRow[];
  message: string;
};

function assemblyBomThumbnailApiBase(): string {
  return `${getChatProxyOrigin()}${ASSEMBLY_BOM_THUMBNAIL_API_PATH}`;
}

/** 浏览器访问装配体刷新记录的缩略图（PNG） */
export function getAssemblyBomThumbnailUrl(
  recordId: number,
  options?: { assemblyPath?: string; download?: boolean },
): string {
  const id = Math.floor(Number(recordId) || 0);
  if (id <= 0) return "";
  const u = new URL(assemblyBomThumbnailApiBase());
  u.searchParams.set("id", String(id));
  if (options?.assemblyPath) u.searchParams.set("assemblyPath", options.assemblyPath);
  if (options?.download) u.searchParams.set("download", "1");
  return u.toString();
}

/** 浏览器按 partName 拉取 BOM 明细行的零件缩略图（PNG，无 recordId 时的回退路径） */
export function getAssemblyBomItemThumbnailUrl(
  partName: string,
  options?: { partPath?: string; download?: boolean },
): string {
  const name = String(partName ?? "").trim();
  if (!name && !options?.partPath) return "";
  const u = new URL(`${getChatProxyOrigin()}${ASSEMBLY_BOM_ITEM_THUMBNAIL_API_PATH}`);
  if (name) u.searchParams.set("partName", name);
  if (options?.partPath) u.searchParams.set("partPath", options.partPath);
  if (options?.download) u.searchParams.set("download", "1");
  return u.toString();
}

async function queryAssemblyBomListViaChatProxy(options?: {
  search?: string;
  bomType?: AssemblyBomListBomTypeFilter;
  includeCompleted?: boolean;
}): Promise<AssemblyBomListProxyResult | null> {
  if (typeof window === "undefined") return null;
  try {
    const u = new URL(`${getChatProxyOrigin()}${ASSEMBLY_BOM_LIST_API_PATH}`);
    const q = (options?.search ?? "").trim();
    if (q) u.searchParams.set("search", q);
    u.searchParams.set("limit", "500");
    const bomType = options?.bomType ?? "all";
    if (bomType === "part" || bomType === "paint") u.searchParams.set("bomType", bomType);
    if (options?.includeCompleted === false) u.searchParams.set("includeCompleted", "0");
    const res = await fetch(u.toString());
    if (!res.ok) return null;
    const data = (await res.json()) as {
      success?: boolean;
      message?: string;
      rows?: Array<{
        id?: number;
        assemblyName?: string;
        assemblyPath?: string;
        firstRefreshedAt?: string;
        lastRefreshedAt?: string;
        hasThumbnail?: boolean;
        paintExcelPath?: string;
        paintExportedAt?: number;
        paintExportType?: string;
        partExportId?: number;
        partExcelPath?: string;
        partExportedAt?: number;
        paintBomExcelPath?: string;
        paintBomExportedAt?: number;
        paintBomExportType?: string;
        hasPartBom?: boolean;
        hasPaintBom?: boolean;
        workflowComplete?: boolean;
      }>;
    };
    const rawRows = Array.isArray(data.rows) ? data.rows : [];
    const rows: AssemblyBomListRow[] = [];
    for (const row of rawRows) {
      const assemblyPath = String(row.assemblyPath ?? "").trim();
      if (!assemblyPath) continue;
      // 浏览器模式不嵌入缩略图 base64（避免列表一次拉满 N 张大图），
      // 由 AssemblyBomPage 在 `refreshRecordId > 0` 时单独请求 getAssemblyBomThumbnailUrl。
      rows.push({
        assemblyName: String(row.assemblyName ?? "").trim() || assemblyBaseName(assemblyPath),
        assemblyPath,
        firstRefreshedAt: String(row.firstRefreshedAt ?? ""),
        lastRefreshedAt: String(row.lastRefreshedAt ?? row.firstRefreshedAt ?? ""),
        refreshRecordId: typeof row.id === "number" ? row.id : undefined,
        paintExcelPath: String(row.paintExcelPath ?? predictPaintUnitBomExcelPath(assemblyPath)),
        paintExportedAt: typeof row.paintExportedAt === "number" ? row.paintExportedAt : undefined,
        paintExportType: String(row.paintExportType ?? "") || undefined,
        partExportId: typeof row.partExportId === "number" && row.partExportId > 0 ? row.partExportId : undefined,
        partExcelPath: String(row.partExcelPath ?? "").trim() || undefined,
        partExportedAt: typeof row.partExportedAt === "number" ? row.partExportedAt : undefined,
        paintBomExcelPath: String(row.paintBomExcelPath ?? "").trim() || undefined,
        paintBomExportedAt: typeof row.paintBomExportedAt === "number" ? row.paintBomExportedAt : undefined,
        paintBomExportType: String(row.paintBomExportType ?? "").trim() || undefined,
        hasPartBom: Boolean(row.hasPartBom),
        hasPaintBom: Boolean(row.hasPaintBom),
        workflowComplete: Boolean(row.workflowComplete),
      });
    }
    return {
      rows,
      message: data.message || (rows.length > 0 ? `共 ${rows.length} 个装配体` : "尚无装配体记录"),
    };
  } catch {
    return null;
  }
}

async function queryAssemblyBomDetailViaChatProxy(
  assemblyPath: string,
  preferredExcelPath?: string,
  preferredExportType?: string,
  options?: { skipAutoExcelRefresh?: boolean },
): Promise<BomWorkflowQueryResult | null> {
  if (typeof window === "undefined") return null;
  try {
    const u = new URL(`${getChatProxyOrigin()}${ASSEMBLY_BOM_DETAIL_API_PATH}`);
    u.searchParams.set("assemblyPath", assemblyPath);
    if (preferredExcelPath) u.searchParams.set("paintExcelPath", preferredExcelPath);
    if (preferredExportType) u.searchParams.set("paintExportType", preferredExportType);
    if (options?.skipAutoExcelRefresh) u.searchParams.set("skipAutoExcelRefresh", "1");
    const res = await fetch(u.toString());
    if (!res.ok) return null;
    const data = (await res.json()) as {
      success?: boolean;
      message?: string;
      source?: string;
      assemblyPath?: string;
      assemblyName?: string;
      excelPath?: string;
      export?: BomWorkflowExport | null;
      items?: BomWorkflowItem[];
      pages?: Array<{ name: string; items: BomWorkflowItem[] }>;
      partFileRows?: AssemblyPartFileRow[];
      dbPath?: string;
    };
    if (!data.items) {
      return { success: data.success !== false, message: data.message || "" };
    }
    return {
      success: data.success !== false,
      message: data.message || `共 ${data.items.length} 条 BOM 明细`,
      export: data.export ?? null,
      items: data.items,
      pages: data.pages,
    };
  } catch {
    return null;
  }
}

/**
 * 只读 bom_workflow.db 中的零件 BOM 明细（不自动从 Excel 导入）。
 * Electron 优先按 excelPath；否则走 chat-proxy /api/assembly-bom-detail。
 */
export async function loadPartBomOrderFromDb(options: {
  excelPath: string;
  assemblyPath?: string;
  exportType?: string;
}): Promise<BomWorkflowQueryResult> {
  const excelPath = String(options.excelPath ?? "").trim();
  const assemblyPath = String(options.assemblyPath ?? "").trim();
  const exportType =
    String(options.exportType ?? "").trim() || "喷漆单位零件BOM";
  const matchesRequestedExport = (result: BomWorkflowQueryResult): boolean =>
    String(result.export?.exportType ?? "").trim() === exportType;

  const api = getElectronApi();
  if (api?.queryBomWorkflowByExcel && excelPath) {
    try {
      const byExcel = await api.queryBomWorkflowByExcel({ excelPath });
      if (
        byExcel.success !== false
        && (byExcel.items?.length ?? 0) > 0
        && matchesRequestedExport(byExcel)
      ) {
        return byExcel;
      }
      // 库中无该 Excel 记录时，再按装配体查（仍不读 Excel）
      if (assemblyPath && api.queryBomWorkflowByAssembly) {
        const byAsm = await api.queryBomWorkflowByAssembly({
          assemblyPath,
          exportType,
        });
        if (
          byAsm.success !== false
          && (byAsm.items?.length ?? 0) > 0
          && matchesRequestedExport(byAsm)
        ) {
          return byAsm;
        }
      }
      return {
        success: true,
        message: "数据库中尚无该订单零件 BOM 明细（不会改用喷漆 BOM）",
        export: null,
        items: [],
      };
    } catch {
      // 回退 chat-proxy
    }
  }

  if (assemblyPath) {
    const fromProxy = await queryAssemblyBomDetailViaChatProxy(
      assemblyPath,
      excelPath || undefined,
      exportType,
      { skipAutoExcelRefresh: true },
    );
    if (fromProxy && matchesRequestedExport(fromProxy)) {
      return {
        ...fromProxy,
        message:
          fromProxy.message ||
          ((fromProxy.items?.length ?? 0) > 0
            ? `共 ${fromProxy.items!.length} 条零件`
            : "数据库中尚无该订单零件 BOM 明细"),
      };
    }
    if (fromProxy) {
      return {
        success: true,
        message: "当前装配体尚未生成零件 BOM，请先导出零件 BOM",
        export: null,
        items: [],
      };
    }
  }

  return {
    success: false,
    message: assemblyPath
      ? "无法读取 BOM 数据库（chat-proxy / Electron 均不可用）"
      : "缺少装配体路径，无法查询 BOM 数据库",
    export: null,
    items: [],
  };
}

async function syncAssemblyBomFromExcelViaChatProxy(options: {
  assemblyPath: string;
  excelPath: string;
  exportType: string;
  assemblyDisplayName: string;
}): Promise<BomWorkflowQueryResult | null> {
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch(`${getChatProxyOrigin()}${ASSEMBLY_BOM_SYNC_API_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(options),
    });
    if (!res.ok) {
      let message = `同步失败 HTTP ${res.status}`;
      try {
        const data = (await res.json()) as { message?: string };
        if (data.message) message = data.message;
      } catch {
        // ignore
      }
      return { success: false, message };
    }
    const data = (await res.json()) as {
      success?: boolean;
      message?: string;
      export?: BomWorkflowExport | null;
      items?: BomWorkflowItem[];
      pages?: Array<{ name: string; items: BomWorkflowItem[] }>;
    };
    if (!data.items) {
      return { success: data.success !== false, message: data.message || "" };
    }
    return {
      success: data.success !== false,
      message: data.message || (data.items.length > 0 ? `已从 Excel 导入 ${data.items.length} 条` : "Excel 同步未得到明细"),
      export: data.export ?? null,
      items: data.items,
      pages: data.pages,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

/* ===================== 历史 / 列表助手（Electron 分支） ===================== */

export async function readBomExportHistorySnapshot(): Promise<BomExportHistorySnapshot | null> {
  const api = getElectronApi();
  if (api?.readTextFile != null && api.getPath != null) {
    try {
      const jsonPath = await resolveBomExportHistoryLatestJsonPath((name) => api.getPath(name));
      if (jsonPath) {
        const text = await api.readTextFile(jsonPath);
        return parseBomExportHistoryFileJson(text);
      }
    } catch {
      // fallback bridge
    }
  }
  if (!isSwBridgeAvailable()) return null;
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST },
      {},
    );
    if (!res.success) return null;
    const rawEntries = Array.isArray(res.bomExportHistoryEntries) ? res.bomExportHistoryEntries : [];
    const entries = dedupeBomExportHistoryEntries(
      rawEntries
        .map((e) => normalizeBomExportHistoryEntry(e))
        .filter((e): e is BomExportHistoryEntry => e != null),
    );
    return {
      updatedAt: typeof res.bomExportHistoryUpdatedAt === "number" ? res.bomExportHistoryUpdatedAt : 0,
      entries,
    };
  } catch {
    return null;
  }
}

/** 取该装配体最近一次喷漆相关 BOM 导出记录（含 1045 喷漆 / 1063 喷漆单位零件BOM） */
export function findBestPaintBomHistoryEntry(
  history: BomExportHistoryEntry[] | null | undefined,
  assemblyPath: string,
): BomExportHistoryEntry | null {
  if (!history?.length) return null;
  let best: BomExportHistoryEntry | null = null;
  for (const entry of history) {
    if (!pathsEqual(entry.assemblyPath, assemblyPath)) continue;
    if (!isPaintBomExportType(entry.exportType)) continue;
    if (!best || entry.exportedAt >= best.exportedAt) {
      best = entry;
    }
  }
  return best;
}

/** @deprecated 使用 findBestPaintBomHistoryEntry */
export function findPaintBomHistoryEntry(
  history: BomExportHistoryEntry[] | null | undefined,
  assemblyPath: string,
): BomExportHistoryEntry | null {
  return findBestPaintBomHistoryEntry(history, assemblyPath);
}

export async function loadAssemblyBomListRows(options?: {
  search?: string;
  bomType?: AssemblyBomListBomTypeFilter;
  includeCompleted?: boolean;
}): Promise<{
  rows: AssemblyBomListRow[];
  message: string;
}> {
  const search = options?.search;
  const bomType = options?.bomType ?? "all";
  const includeCompleted = options?.includeCompleted !== false;

  // 优先 chat-proxy：含零件/喷漆拆分、workflowComplete，与流程大厅同源
  const fromProxy = await queryAssemblyBomListViaChatProxy({
    search,
    bomType,
    includeCompleted,
  });
  if (fromProxy) {
    return {
      rows: fromProxy.rows,
      message: fromProxy.message,
    };
  }

  if (!isElectron()) {
    return { rows: [], message: "无法连接 chat-proxy 读取装配体 BOM 列表" };
  }

  const history = await readBomExportHistorySnapshot();
  const historyByAsm = new Map<
    string,
    { part?: BomExportHistoryEntry; paint?: BomExportHistoryEntry }
  >();
  for (const entry of history?.entries ?? []) {
    if (!isPaintBomExportType(entry.exportType)) continue;
    const key = entry.assemblyPath.trim().toLowerCase();
    if (!key) continue;
    let slot = historyByAsm.get(key);
    if (!slot) {
      slot = {};
      historyByAsm.set(key, slot);
    }
    if (isPartBomExportType(entry.exportType)) {
      if (!slot.part || entry.exportedAt >= slot.part.exportedAt) slot.part = entry;
    } else if (!slot.paint || entry.exportedAt >= slot.paint.exportedAt) {
      slot.paint = entry;
    }
  }

  const query = await queryAssemblyRefreshRecords({ search, limit: 500 });
  const baseRows = query.rows ?? [];
  const mapRow = (row: {
    assemblyName: string;
    assemblyPath: string;
    firstRefreshedAt: string;
    lastRefreshedAt?: string;
  }): AssemblyBomListRow => {
    const slot = historyByAsm.get(row.assemblyPath.trim().toLowerCase());
    const prefer = slot?.part || slot?.paint;
    return {
      ...row,
      paintExcelPath: prefer?.excelPath ?? predictPaintUnitBomExcelPath(row.assemblyPath),
      paintExportedAt: prefer?.exportedAt,
      paintExportType: prefer?.exportType,
      partExcelPath: slot?.part?.excelPath,
      partExportedAt: slot?.part?.exportedAt,
      paintBomExcelPath: slot?.paint?.excelPath,
      paintBomExportedAt: slot?.paint?.exportedAt,
      paintBomExportType: slot?.paint?.exportType,
      hasPartBom: Boolean(slot?.part),
      hasPaintBom: Boolean(slot?.paint),
      workflowComplete: false,
    };
  };

  let rows: AssemblyBomListRow[] =
    baseRows.length > 0
      ? baseRows.map((row) => mapRow(row))
      : (() => {
          const fromHistory: AssemblyBomListRow[] = [];
          const seen = new Set<string>();
          for (const entry of history?.entries ?? []) {
            if (!isPaintBomExportType(entry.exportType)) continue;
            const key = entry.assemblyPath.trim().toLowerCase();
            if (!key || seen.has(key)) continue;
            if (search) {
              const q = search.toLowerCase();
              const name = assemblyBaseName(entry.assemblyPath).toLowerCase();
              if (!name.includes(q) && !key.includes(q)) continue;
            }
            seen.add(key);
            fromHistory.push(
              mapRow({
                assemblyName: assemblyBaseName(entry.assemblyPath),
                assemblyPath: entry.assemblyPath,
                firstRefreshedAt: "",
                lastRefreshedAt: "",
              }),
            );
          }
          return fromHistory;
        })();

  rows = rows.filter((row) => {
    if (bomType === "part" && !row.hasPartBom) return false;
    if (bomType === "paint" && !row.hasPaintBom) return false;
    if (!includeCompleted && row.hasPartBom && row.workflowComplete) return false;
    return true;
  });
  rows.sort((a, b) => {
    const ac = Boolean(a.hasPartBom && a.workflowComplete);
    const bc = Boolean(b.hasPartBom && b.workflowComplete);
    if (ac !== bc) return ac ? 1 : -1;
    return String(b.lastRefreshedAt || "").localeCompare(String(a.lastRefreshedAt || ""));
  });

  if (rows.length > 0) {
    return {
      rows,
      message:
        baseRows.length > 0
          ? query.message || `共 ${rows.length} 个装配体`
          : "来自 BOM 导出历史（尚无「刷新模型」记录时可显示此项；完成状态需 chat-proxy）",
    };
  }
  return {
    rows: [],
    message: query.message || "尚无装配体记录，请先在 SolidWorks 中对装配体执行「刷新模型」",
  };
}

/** 与流程大厅共用：勾选零件 BOM 表完成状态 */
export async function setAssemblyBomWorkflowComplete(options: {
  exportId?: number;
  excelPath?: string;
  assemblyPath?: string;
  exportType?: string;
  assemblyDisplayName?: string;
  workflowComplete: boolean;
}): Promise<{ success: boolean; message: string; exportId?: number }> {
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/part-bom-set-complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        ...options,
        exportType: options.exportType || "喷漆单位零件BOM",
      }),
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
    // fall through
  }
  const api = getElectronApi();
  if (api?.setBomExportWorkflowComplete) {
    try {
      const res = await api.setBomExportWorkflowComplete({
        ...options,
        exportType: options.exportType || "喷漆单位零件BOM",
      });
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

async function queryWorkflowDetail(
  assemblyPath: string,
  excelPaths: string[],
  exportTypes: readonly string[] = PAINT_BOM_EXPORT_TYPES,
  preferredExportType?: string,
): Promise<BomWorkflowQueryResult> {
  if (!isElectron()) {
    const fromProxy = await queryAssemblyBomDetailViaChatProxy(
      assemblyPath,
      excelPaths[0],
      preferredExportType || "喷漆单位零件BOM",
    );
    if (fromProxy) {
      return fromProxy;
    }
  }

  const api = getElectronApi();
  if (api?.queryBomWorkflowDetail) {
    // 零件 BOM 优先：把 preferred 提到 exportTypes 最前
    const orderedTypes = preferredExportType
      ? [preferredExportType, ...exportTypes.filter((t) => t !== preferredExportType)]
      : ["喷漆单位零件BOM", ...exportTypes.filter((t) => t !== "喷漆单位零件BOM")];
    return api.queryBomWorkflowDetail({
      assemblyPath,
      excelPaths,
      exportTypes: orderedTypes,
      dbPath: BOM_WORKFLOW_DEFAULT_DB,
    });
  }

  for (const exportType of exportTypes) {
    if (!api?.queryBomWorkflowByAssembly) break;
    const byAsm = await api.queryBomWorkflowByAssembly({
      assemblyPath,
      exportType,
      dbPath: BOM_WORKFLOW_DEFAULT_DB,
    });
    if (byAsm.items && byAsm.items.length > 0) {
      return byAsm;
    }
  }

  if (!api?.queryBomWorkflowByExcel) {
    return { success: false, message: "需要 Electron 桌面版读取 BOM 明细" };
  }
  for (const excelPath of excelPaths) {
    const byExcel = await api.queryBomWorkflowByExcel({
      excelPath,
      dbPath: BOM_WORKFLOW_DEFAULT_DB,
    });
    if (byExcel.items && byExcel.items.length > 0) {
      return byExcel;
    }
  }
  return {
    success: true,
    message: "数据库中尚无该装配体的 BOM 明细",
    export: null,
    items: [],
  };
}

async function syncWorkflowFromExcel(
  excelPath: string,
  assemblyPath: string,
  assemblyDisplayName: string,
  exportType: string,
): Promise<BomWorkflowQueryResult> {
  if (!isElectron()) {
    const fromProxy = await syncAssemblyBomFromExcelViaChatProxy({
      assemblyPath,
      excelPath,
      exportType,
      assemblyDisplayName,
    });
    if (fromProxy) {
      return fromProxy;
    }
    return { success: false, message: "需要 chat-proxy 同步：未连接或同步失败" };
  }

  const api = getElectronApi();
  if (api?.syncBomWorkflowFromExcel) {
    return api.syncBomWorkflowFromExcel({
      excelPath,
      assemblyPath,
      exportType,
      assemblyDisplayName,
      dbPath: BOM_WORKFLOW_DEFAULT_DB,
    });
  }
  return { success: false, message: "需要 Electron 桌面版导入 Excel" };
}

function normalizeAssemblyPartFileRows(raw: unknown): AssemblyPartFileRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: AssemblyPartFileRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const partName = String(o.partName ?? o.PartName ?? "").trim();
    if (!partName) continue;
    rows.push({
      partName,
      partType: String(o.partType ?? o.PartType ?? ""),
      quantity: String(o.quantity ?? o.Quantity ?? ""),
      partPath: String(o.partPath ?? o.PartPath ?? ""),
      drawingPath: String(o.drawingPath ?? o.DrawingPath ?? ""),
      hasDrawing: Boolean(o.hasDrawing ?? o.HasDrawing),
    });
  }
  return rows;
}

export async function listAssemblyPartFilePaths(assemblyPath: string): Promise<AssemblyPartFileRow[]> {
  if (!isSwBridgeAvailable()) return [];
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: "list_assembly_part_file_paths", assemblyPath },
      {},
    );
    if (!res.success) return [];
    return normalizeAssemblyPartFileRows(res.assemblyPartFileRows);
  } catch {
    return [];
  }
}

/** 读装配体 BOM 明细（零件 BOM 或喷漆 BOM）；库空时 chat-proxy 会尝试从对应 Excel 同步 */
export async function loadAssemblyBomDetail(
  row: AssemblyBomListRow,
  preferredExportType: PaintBomExportType = "喷漆单位零件BOM",
): Promise<AssemblyBomDetail> {
  const assemblyPath = row.assemblyPath.trim();
  const assemblyName = row.assemblyName.trim() || assemblyBaseName(assemblyPath);
  const excelPaths = collectPaintBomExcelPathCandidates(assemblyPath, row.paintExcelPath);
  const preferPart = preferredExportType === "喷漆单位零件BOM";
  excelPaths.sort((a, b) => {
    const score = (p: string) => {
      if (/_零件bom\.xlsx?$/i.test(p)) return preferPart ? 0 : 2;
      if (/_喷漆\.xlsx?$/i.test(p)) return preferPart ? 2 : 0;
      return 1;
    };
    return score(a) - score(b);
  });

  const result = await queryWorkflowDetail(
    assemblyPath,
    excelPaths,
    PAINT_BOM_EXPORT_TYPES,
    preferredExportType,
  );
  const typeLabel = preferredExportType === "喷漆" ? "喷漆 BOM" : "零件 BOM";
  if (result.items && result.items.length > 0) {
    const pages =
      result.pages && result.pages.length > 0
        ? result.pages
        : (() => {
            const bySection = new Map<string, BomWorkflowItem[]>();
            for (const it of result.items!) {
              const sec = String(it.sectionName ?? "").trim() || "全部";
              if (!bySection.has(sec)) bySection.set(sec, []);
              bySection.get(sec)!.push(it);
            }
            const out: Array<{ name: string; items: BomWorkflowItem[] }> = [];
            if (bySection.has("目录")) {
              out.push({ name: "目录", items: bySection.get("目录")! });
              bySection.delete("目录");
            }
            for (const [name, list] of bySection) out.push({ name, items: list });
            return out.length ? out : [{ name: "全部", items: result.items! }];
          })();
    return {
      source: "workflow_db",
      assemblyPath,
      assemblyName,
      excelPath: result.export?.excelPath ?? excelPaths[0] ?? "",
      export: result.export ?? null,
      items: result.items,
      pages,
      partFileRows: [],
      message: result.message || `共 ${result.items.length} 条${typeLabel}明细`,
    };
  }

  return {
    source: "workflow_db",
    assemblyPath,
    assemblyName,
    excelPath: excelPaths[0] ?? "",
    export: null,
    items: [],
    partFileRows: [],
    message:
      result.message ||
      `尚无${typeLabel}明细；可点「从 Excel 同步」从磁盘 Excel 导入`,
  };
}

/** 从磁盘 Excel 导入/刷新到 bom_workflow.db（较慢，需用户主动触发） */
export async function syncAssemblyBomDetailFromExcel(
  row: AssemblyBomListRow,
  preferredExportType?: PaintBomExportType,
): Promise<AssemblyBomDetail> {
  const assemblyPath = row.assemblyPath.trim();
  const assemblyName = row.assemblyName.trim() || assemblyBaseName(assemblyPath);
  const excelPaths = collectPaintBomExcelPathCandidates(assemblyPath, row.paintExcelPath);
  const exportTypeHint =
    preferredExportType
    || (row.paintExportType?.trim() as PaintBomExportType | undefined)
    || "喷漆单位零件BOM";
  const preferPart = exportTypeHint === "喷漆单位零件BOM";
  excelPaths.sort((a, b) => {
    const score = (p: string) => {
      if (/_零件bom\.xlsx?$/i.test(p)) return preferPart ? 0 : 2;
      if (/_喷漆\.xlsx?$/i.test(p)) return preferPart ? 2 : 0;
      return 1;
    };
    return score(a) - score(b);
  });

  for (const excelPath of excelPaths) {
    const inferred = inferExportTypeFromExcelPath(excelPath);
    // 只同步与当前查看类型匹配的 Excel，避免把喷漆文件写进零件 BOM
    if (preferPart && inferred !== "喷漆单位零件BOM") continue;
    if (!preferPart && inferred === "喷漆单位零件BOM") continue;
    const exportType = exportTypeHint || inferred;
    const synced = await syncWorkflowFromExcel(excelPath, assemblyPath, assemblyName, exportType);
    if (synced.items && synced.items.length > 0) {
      return {
        source: "excel_sync",
        assemblyPath,
        assemblyName,
        excelPath: synced.export?.excelPath ?? excelPath,
        export: synced.export ?? null,
        items: synced.items,
        pages: synced.pages,
        partFileRows: [],
        message: synced.message || `已从 Excel 导入 ${synced.items.length} 条 BOM 明细`,
      };
    }
  }

  return {
    source: "workflow_db",
    assemblyPath,
    assemblyName,
    excelPath: excelPaths[0] ?? "",
    export: null,
    items: [],
    partFileRows: [],
    message: `未能从 Excel 解析${preferPart ? "零件" : "喷漆"} BOM；请确认钣金目录下已有对应 xlsx`,
  };
}

/** 通过 SolidWorks 桥遍历装配体（最慢，需用户主动触发） */
export async function loadAssemblyBomPartListFromSolidWorks(
  row: AssemblyBomListRow,
): Promise<AssemblyBomDetail> {
  const assemblyPath = row.assemblyPath.trim();
  const assemblyName = row.assemblyName.trim() || assemblyBaseName(assemblyPath);
  const excelPaths = collectPaintBomExcelPathCandidates(assemblyPath, row.paintExcelPath);
  const partFileRows = await listAssemblyPartFilePaths(assemblyPath);

  return {
    source: "assembly_parts",
    assemblyPath,
    assemblyName,
    excelPath: excelPaths[0] ?? "",
    export: null,
    items: [],
    partFileRows,
    message: partFileRows.length > 0
      ? `已从装配体列出 ${partFileRows.length} 个零件/子装配体（尚无 BOM 表缓存）`
      : "无法从 SolidWorks 列出零件；请确认桥接可用且装配体已打开",
  };
}

export async function openAssemblyInSolidWorks(assemblyPath: string): Promise<SwCommandBridgeResult> {
  return swBridgeRequest(
    { action: "open_document", documentPath: assemblyPath },
    { userInitiated: true },
  );
}

export async function exportPaintBomForAssembly(assemblyPath: string): Promise<SwCommandBridgeResult> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 桥：请启动 SolidWorks 并加载插件" };
  }
  const open = await openAssemblyInSolidWorks(assemblyPath);
  if (!open.success) {
    return open;
  }
  return executeSolidWorksRegisteredCommand("export_bom_assembly_hierarchical", {
    userInitiated: true,
  });
}

/** 在 SolidWorks 中打开装配体并执行「导出零件BOM」（1063） */
export async function exportPartBomForAssembly(assemblyPath: string): Promise<SwCommandBridgeResult> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 桥：请启动 SolidWorks 并加载插件" };
  }
  const open = await openAssemblyInSolidWorks(assemblyPath);
  if (!open.success) {
    return open;
  }
  return executeSolidWorksRegisteredCommand("export_bom_paint_unit_parts", {
    userInitiated: true,
  });
}

export type ComputePaintBomResult = {
  success: boolean;
  message: string;
  assemblyPath?: string;
  assemblyName?: string;
  excelPath?: string;
  itemCount?: number;
  dbItemCount?: number;
  cachedItemCount?: number;
  items?: Array<{
    partName: string;
    partPath?: string;
    color?: string;
    quantity?: number;
    categoryGroup?: string;
    source?: string;
  }>;
};

/**
 * 直接从零件主库（part_assembly_membership + part_drawing_dimensions + painted_parts_vector）计算喷漆件，
 * 写 4 列 _喷漆.xlsx，不依赖 SolidWorks 插件 1045。
 * 对于 bom_workflow.db 里有之前 SW cached 的子装配体本身，自动合并补充。
 */
export async function computePaintBomForAssembly(
  assemblyPath: string,
  options: { preferredExcelPath?: string; assemblyDisplayName?: string } = {},
): Promise<ComputePaintBomResult> {
  const trimmed = String(assemblyPath ?? "").trim();
  if (!trimmed) {
    return { success: false, message: "缺少 assemblyPath" };
  }
  const origin = getChatProxyOrigin();
  if (!origin) {
    return { success: false, message: "未配置 chat-proxy 地址，无法调用喷漆 BOM 数据库直算" };
  }
  let res: Response;
  try {
    res = await fetch(`${origin}${ASSEMBLY_BOM_COMPUTE_PAINT_BOM_API_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assemblyPath: trimmed,
        preferredExcelPath: options.preferredExcelPath,
        assemblyDisplayName: options.assemblyDisplayName,
      }),
    });
  } catch (err) {
    return {
      success: false,
      message: `请求 chat-proxy 失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return { success: false, message: `chat-proxy 异常 HTTP ${res.status}${text ? "：" + text : ""}` };
  }
  let data: ComputePaintBomResult;
  try {
    data = (await res.json()) as ComputePaintBomResult;
  } catch (err) {
    return { success: false, message: `chat-proxy 返回非 JSON：${err instanceof Error ? err.message : String(err)}` };
  }
  return data;
}

export async function downloadPaintBomExcel(
  assemblyPath: string,
  preferredExcelPath?: string,
  exportTypeHint?: string,
): Promise<{ success: boolean; message: string; destPath?: string }> {
  const history = await readBomExportHistorySnapshot();
  const histEntry = findBestPaintBomHistoryEntry(history?.entries, assemblyPath);
  const exportType =
    String(exportTypeHint ?? "").trim()
    || histEntry?.exportType
    || inferExportTypeFromExcelPath(preferredExcelPath ?? histEntry?.excelPath ?? "");
  const preferPart = isPartBomExportType(exportType);
  const candidates = preferPart
    ? dedupePaths([
        preferredExcelPath ?? "",
        histEntry?.excelPath ?? "",
        predictPaintUnitBomExcelPath(assemblyPath),
        predictPaintBomExcelPath(assemblyPath),
      ])
    : collectPaintBomExcelPathCandidates(
        assemblyPath,
        preferredExcelPath ?? histEntry?.excelPath,
      );
  const defaultName = preferPart
    ? `${assemblyBaseName(assemblyPath)}_零件BOM.xlsx`
    : `${assemblyBaseName(assemblyPath)}_喷漆.xlsx`;
  const label = formatAssemblyBomExportTypeLabel(exportType);

  const api = getElectronApi();
  if (!api?.saveFile || !api.copyFile) {
    return downloadPaintBomExcelInBrowser({
      assemblyPath,
      candidates,
      defaultName,
      exportType,
    });
  }

  const destPath = await api.saveFile({
    title: `保存${label}`,
    defaultFilename: defaultName,
    filters: [{ name: "Excel", extensions: ["xlsx"] }],
  });
  if (!destPath) {
    return { success: false, message: "已取消保存" };
  }

  let copied = { success: false, message: "" };
  for (const candidate of candidates) {
    copied = await api.copyFile({ sourcePath: candidate, destPath });
    if (copied.success) {
      return { success: true, message: `已保存${label}`, destPath };
    }
  }

  if (!isSwBridgeAvailable()) {
    return {
      success: false,
      message:
        copied.message
        || `未找到${label}文件，且未连接 SolidWorks 桥，无法自动导出。请先在 SolidWorks 中导出。`,
      destPath,
    };
  }

  const exported = preferPart
    ? await exportPartBomForAssembly(assemblyPath)
    : await exportPaintBomForAssembly(assemblyPath);
  if (!exported.success) {
    return { success: false, message: exported.message || "导出失败，无法下载", destPath };
  }

  const refreshed = await readBomExportHistorySnapshot();
  const latest = findBestPaintBomHistoryEntry(refreshed?.entries, assemblyPath);
  const sourcePath =
    latest?.excelPath ?? predictExcelPathForExportType(assemblyPath, preferPart ? "喷漆单位零件BOM" : "喷漆");
  copied = await api.copyFile({ sourcePath, destPath });
  if (copied.success) {
    return { success: true, message: `已导出并保存${label}`, destPath };
  }
  return {
    success: false,
    message: copied.message || "导出完成但复制失败",
    destPath,
  };
}

/**
 * 浏览器模式:经 chat-proxy 探测/下载喷漆 BOM。
 * - 任一 candidate 文件存在：直接通过隐藏的 <a download> 触发浏览器下载，不弹原生保存框
 * - 都找不到：返回明确错误提示（不静默失败）
 */
async function downloadPaintBomExcelInBrowser(options: {
  assemblyPath: string;
  candidates: string[];
  defaultName: string;
  exportType?: string;
}): Promise<{ success: boolean; message: string }> {
  const candidates = options.candidates.filter((p) => p && p.trim());
  if (!candidates.length) {
    return { success: false, message: "未找到候选 Excel 路径" };
  }

  for (const candidate of candidates) {
    const probe = await probeChatArtifact(candidate);
    if (probe.ok) {
      const url = getChatArtifactDownloadUrl(candidate);
      triggerBrowserFileDownload(url, options.defaultName);
      return { success: true, message: `已下载 ${options.defaultName}` };
    }
  }

  const label = formatAssemblyBomExportTypeLabel(options.exportType ?? "");
  const cmdHint = isPartBomExportType(options.exportType ?? "")
    ? "「导出零件BOM」（1063）"
    : "「导出喷漆 BOM」（1045）";
  return {
    success: false,
    message: `本地尚未生成${label} Excel。请先在 SolidWorks 中打开装配体并执行${cmdHint}，再回来下载。`,
  };
}

async function probeChatArtifact(filePath: string): Promise<{ ok: boolean; message: string }> {
  try {
    const u = `${getChatProxyOrigin()}/api/chat-artifact?probe=1&path=${encodeURIComponent(filePath)}`;
    const res = await fetch(u, { method: "GET" });
    if (res.ok) {
      return { ok: true, message: "ok" };
    }
    let detail = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) detail = data.error;
    } catch {
      // ignore
    }
    return { ok: false, message: detail };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

function triggerBrowserFileDownload(url: string, fileName: string): void {
  if (typeof document === "undefined") {
    window.open(url, "_blank");
    return;
  }
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
