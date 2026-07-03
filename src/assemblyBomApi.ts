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
import { getElectronApi } from "./electronApi";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { queryAssemblyRefreshRecords } from "./assemblyRefreshRecordApi";
import type { AssemblyRefreshRecordRow } from "./assemblyRefreshRecordTypes";
import type { AssemblyPartFileRow } from "./partDrawingStatusTypes";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

/** 装配体 BOM 页关心的导出类型（与插件写入 bom_workflow.db 的类型对齐） */
export const PAINT_BOM_EXPORT_TYPES = ["喷漆单位零件BOM", "喷漆", "装配体层级表"] as const;

export type PaintBomExportType = (typeof PAINT_BOM_EXPORT_TYPES)[number];

export type AssemblyBomListRow = AssemblyRefreshRecordRow & {
  paintExcelPath?: string;
  paintExportedAt?: number;
  paintExportType?: string;
};

export type AssemblyBomDetailSource = "workflow_db" | "excel_sync" | "assembly_parts";

export type AssemblyBomDetail = {
  source: AssemblyBomDetailSource;
  assemblyPath: string;
  assemblyName: string;
  excelPath: string;
  export: BomWorkflowExport | null;
  items: BomWorkflowItem[];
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

export function inferExportTypeFromExcelPath(excelPath: string): PaintBomExportType {
  const name = excelPath.trim().toLowerCase();
  if (name.includes("_零件bom.xlsx") || name.includes("_零件bom.xls")) {
    return "喷漆单位零件BOM";
  }
  return "喷漆";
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

export async function loadAssemblyBomListRows(search?: string): Promise<{
  rows: AssemblyBomListRow[];
  message: string;
}> {
  const history = await readBomExportHistorySnapshot();
  const historyByAsm = new Map<string, BomExportHistoryEntry>();
  for (const entry of history?.entries ?? []) {
    if (!isPaintBomExportType(entry.exportType)) continue;
    const key = entry.assemblyPath.trim().toLowerCase();
    if (!key) continue;
    const existing = historyByAsm.get(key);
    if (!existing || entry.exportedAt >= existing.exportedAt) {
      historyByAsm.set(key, entry);
    }
  }

  const query = await queryAssemblyRefreshRecords({ search, limit: 500 });
  const baseRows = query.rows ?? [];
  if (baseRows.length > 0) {
    const rows: AssemblyBomListRow[] = baseRows.map((row) => {
      const hist = historyByAsm.get(row.assemblyPath.trim().toLowerCase());
      return {
        ...row,
        paintExcelPath: hist?.excelPath ?? predictPaintUnitBomExcelPath(row.assemblyPath),
        paintExportedAt: hist?.exportedAt,
        paintExportType: hist?.exportType,
      };
    });
    return { rows, message: query.message || `共 ${rows.length} 个装配体` };
  }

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
    fromHistory.push({
      assemblyName: assemblyBaseName(entry.assemblyPath),
      assemblyPath: entry.assemblyPath,
      firstRefreshedAt: "",
      paintExcelPath: entry.excelPath,
      paintExportedAt: entry.exportedAt,
      paintExportType: entry.exportType,
    });
  }
  if (fromHistory.length > 0) {
    return {
      rows: fromHistory,
      message: "来自 BOM 导出历史（尚无「刷新模型」记录时可显示此项）",
    };
  }
  return {
    rows: [],
    message: query.message || "尚无装配体记录，请先在 SolidWorks 中对装配体执行「刷新模型」",
  };
}

async function queryWorkflowDetail(
  assemblyPath: string,
  excelPaths: string[],
  exportTypes: readonly string[] = PAINT_BOM_EXPORT_TYPES,
): Promise<BomWorkflowQueryResult> {
  const api = getElectronApi();
  if (api?.queryBomWorkflowDetail) {
    return api.queryBomWorkflowDetail({
      assemblyPath,
      excelPaths,
      exportTypes: [...exportTypes],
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

/** 只读 bom_workflow.db，不解析 Excel、不访问 SolidWorks */
export async function loadAssemblyBomDetail(row: AssemblyBomListRow): Promise<AssemblyBomDetail> {
  const assemblyPath = row.assemblyPath.trim();
  const assemblyName = row.assemblyName.trim() || assemblyBaseName(assemblyPath);
  const excelPaths = collectPaintBomExcelPathCandidates(assemblyPath, row.paintExcelPath);

  const result = await queryWorkflowDetail(assemblyPath, excelPaths);
  if (result.items && result.items.length > 0) {
    return {
      source: "workflow_db",
      assemblyPath,
      assemblyName,
      excelPath: result.export?.excelPath ?? excelPaths[0] ?? "",
      export: result.export ?? null,
      items: result.items,
      partFileRows: [],
      message: result.message || `共 ${result.items.length} 条 BOM 明细`,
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
    message: "数据库中尚无 BOM 明细；可点「从 Excel 同步」导入，或「从 SW 列出零件」",
  };
}

/** 从磁盘 Excel 导入/刷新到 bom_workflow.db（较慢，需用户主动触发） */
export async function syncAssemblyBomDetailFromExcel(
  row: AssemblyBomListRow,
): Promise<AssemblyBomDetail> {
  const assemblyPath = row.assemblyPath.trim();
  const assemblyName = row.assemblyName.trim() || assemblyBaseName(assemblyPath);
  const excelPaths = collectPaintBomExcelPathCandidates(assemblyPath, row.paintExcelPath);
  const exportTypeHint = row.paintExportType?.trim();

  for (const excelPath of excelPaths) {
    const exportType = exportTypeHint || inferExportTypeFromExcelPath(excelPath);
    const synced = await syncWorkflowFromExcel(excelPath, assemblyPath, assemblyName, exportType);
    if (synced.items && synced.items.length > 0) {
      return {
        source: "excel_sync",
        assemblyPath,
        assemblyName,
        excelPath: synced.export?.excelPath ?? excelPath,
        export: synced.export ?? null,
        items: synced.items,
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
    message: "未能从 Excel 解析 BOM；请确认已导出喷漆 BOM 或零件 BOM",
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

export async function downloadPaintBomExcel(
  assemblyPath: string,
  preferredExcelPath?: string,
): Promise<{ success: boolean; message: string; destPath?: string }> {
  const api = getElectronApi();
  if (!api?.saveFile || !api.copyFile) {
    return { success: false, message: "下载需要 Electron 桌面版" };
  }

  const history = await readBomExportHistorySnapshot();
  const histEntry = findBestPaintBomHistoryEntry(history?.entries, assemblyPath);
  const candidates = collectPaintBomExcelPathCandidates(assemblyPath, preferredExcelPath ?? histEntry?.excelPath);
  let sourcePath = candidates[0] ?? predictPaintBomExcelPath(assemblyPath);
  const defaultName = `${assemblyBaseName(assemblyPath)}_喷漆.xlsx`;

  const destPath = await api.saveFile({
    title: "保存喷漆 BOM",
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
      return { success: true, message: "已保存喷漆 BOM", destPath };
    }
  }

  if (!isSwBridgeAvailable()) {
    return copied;
  }

  const exported = await exportPaintBomForAssembly(assemblyPath);
  if (!exported.success) {
    return { success: false, message: exported.message || "导出失败，无法下载" };
  }

  const refreshed = await readBomExportHistorySnapshot();
  const latest = findBestPaintBomHistoryEntry(refreshed?.entries, assemblyPath);
  sourcePath = latest?.excelPath ?? predictPaintBomExcelPath(assemblyPath);
  copied = await api.copyFile({ sourcePath, destPath });
  return copied.success
    ? { success: true, message: "已导出并保存喷漆 BOM", destPath }
    : { success: false, message: copied.message || "导出完成但复制失败" };
}
