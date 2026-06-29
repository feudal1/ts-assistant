import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi, isElectron } from "./electronApi";
import {
  BRIDGE_ACTION_EXPORT_PART_DRAWING_DIMENSIONS_BOM_EXCEL,
  BRIDGE_ACTION_READ_PART_DRAWING_DIMENSIONS,
  BRIDGE_ACTION_UPDATE_PART_DRAWING_DIMENSION_IS_CUT,
  BRIDGE_ACTION_UPDATE_PART_DRAWING_DIMENSION_QUANTITY,
  PART_DRAWING_DIMENSION_DB_PATH,
  PART_DRAWING_DIMENSIONS_API_PATH,
  PART_DRAWING_DIMENSIONS_UPDATE_IS_CUT_API_PATH,
} from "./partDrawingDimensionPaths";
import type {
  PartDrawingDimensionExportResult,
  PartDrawingDimensionQueryResult,
  PartDrawingDimensionRow,
  PartDrawingDimensionUpdateIsCutResult,
  PartDrawingDimensionUpdateQuantityResult,
} from "./partDrawingDimensionTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

/** 与 asm2bom 一致：铁 7.85 g/cm³，不锈钢 7.93 g/cm³ */
const SHEET_METAL_CARBON_DENSITY_KG_PER_MM3 = 7.85 / 1_000_000;
const SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3 = 7.93 / 1_000_000;

/** 总质量（kg）= 数量 × 板厚 × 表面积 × 密度（与 asm2bom BOM「总重量」同源） */
export function formatPartDrawingMassKg(row: {
  quantity: number;
  thicknessMm: number | null;
  surfaceArea: number | null;
  isStainless: boolean;
}): string {
  return formatSheetMetalMassKgDisplay(row);
}

function formatSheetMetalMassKgDisplay(options: {
  quantity: number;
  thicknessMm: number | null;
  surfaceArea: number | null;
  isStainless: boolean;
}): string {
  const quantity = Math.max(1, Math.floor(options.quantity || 1));
  const thicknessMm = options.thicknessMm ?? 0;
  const surfaceArea = options.surfaceArea ?? 0;
  if (quantity <= 0 || thicknessMm <= 0 || surfaceArea <= 0) {
    return "";
  }
  const density = options.isStainless
    ? SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3
    : SHEET_METAL_CARBON_DENSITY_KG_PER_MM3;
  const totalKg = quantity * thicknessMm * surfaceArea * density;
  return totalKg > 0 ? totalKg.toFixed(2) : "";
}

/** 页面/导出展示：有颜色显示颜色，否则标注喷漆件显示「喷漆」 */
export function formatPartDrawingPaintDisplay(row: {
  paintColor?: string;
  isPainted?: boolean;
}): string {
  const color = (row.paintColor ?? "").trim();
  if (color) {
    return color;
  }
  return row.isPainted ? "喷漆" : "";
}

function normalizeRow(raw: unknown): PartDrawingDimensionRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const id = typeof o.id === "number" ? o.id : Number(o.id);
  if (!Number.isFinite(id)) return null;
  const surfaceAreaRaw = o.surfaceArea;
  let surfaceArea: number | null = null;
  if (typeof surfaceAreaRaw === "number" && Number.isFinite(surfaceAreaRaw)) {
    surfaceArea = surfaceAreaRaw;
  } else if (surfaceAreaRaw != null && surfaceAreaRaw !== "") {
    const n = Number(surfaceAreaRaw);
    if (Number.isFinite(n)) surfaceArea = n;
  }
  const quantityRaw = o.quantity;
  let quantity = 1;
  if (typeof quantityRaw === "number" && Number.isFinite(quantityRaw)) {
    quantity = Math.max(1, Math.floor(quantityRaw));
  } else if (quantityRaw != null && quantityRaw !== "") {
    const n = Number(quantityRaw);
    if (Number.isFinite(n)) quantity = Math.max(1, Math.floor(n));
  }
  const thicknessRaw = o.thicknessMm;
  let thicknessMm: number | null = null;
  if (typeof thicknessRaw === "number" && Number.isFinite(thicknessRaw) && thicknessRaw > 0) {
    thicknessMm = thicknessRaw;
  } else if (thicknessRaw != null && thicknessRaw !== "") {
    const n = Number(thicknessRaw);
    if (Number.isFinite(n) && n > 0) thicknessMm = n;
  }
  const isStainless = o.isStainless === true || Number(o.isStainless) === 1;
  const isCut = o.isCut === true || Number(o.isCut) === 1;
  const hasThumbnail = o.hasThumbnail === true || Number(o.hasThumbnail) === 1;
  const isPainted = o.isPainted === true || Number(o.isPainted) === 1;
  const paintColor = typeof o.paintColor === "string" ? o.paintColor : "";
  const materialDisplay =
    typeof o.materialDisplay === "string" ? o.materialDisplay : "";
  const massKgFromApi = typeof o.massKg === "string" ? o.massKg : "";
  const massKg =
    massKgFromApi ||
    formatSheetMetalMassKgDisplay({ quantity, thicknessMm, surfaceArea, isStainless });
  return {
    id,
    partName: typeof o.partName === "string" ? o.partName : "",
    filePath: typeof o.filePath === "string" ? o.filePath : "",
    partPath: typeof o.partPath === "string" ? o.partPath : "",
    drwPath: typeof o.drwPath === "string" ? o.drwPath : "",
    category: typeof o.category === "string" ? o.category : "",
    specDimension: typeof o.specDimension === "string" ? o.specDimension : "",
    unfoldedDimension:
      typeof o.unfoldedDimension === "string" ? o.unfoldedDimension : "",
    surfaceArea,
    thicknessMm,
    isStainless,
    materialDisplay,
    massKg,
    quantity,
    isCut,
    hasThumbnail,
    isPainted,
    paintColor,
    assemblyPath: typeof o.assemblyPath === "string" ? o.assemblyPath : "",
    source: typeof o.source === "string" ? o.source : "",
    createdAt: typeof o.createdAt === "string" ? o.createdAt : "",
  };
}

async function queryViaChatProxy(
  search: string,
  limit: number,
): Promise<PartDrawingDimensionQueryResult | null> {
  if (isElectron() || typeof window === "undefined") {
    return null;
  }
  try {
    const u = new URL(`${getChatProxyOrigin()}${PART_DRAWING_DIMENSIONS_API_PATH}`);
    if (search) {
      u.searchParams.set("search", search);
    }
    u.searchParams.set("limit", String(limit));
    const res = await fetch(u.toString());
    if (!res.ok) {
      let message = `读库失败 HTTP ${res.status}`;
      try {
        const data = (await res.json()) as { message?: string; error?: string };
        if (data.message) {
          message = data.message;
        } else if (data.error) {
          message = data.error;
        }
      } catch {
        // 非 JSON 响应
      }
      return {
        success: false,
        message,
        dbPath: PART_DRAWING_DIMENSION_DB_PATH,
        rows: [],
      };
    }
    const data = (await res.json()) as {
      success?: boolean;
      message?: string;
      dbPath?: string;
      rows?: unknown[];
    };
    const rows = (data.rows ?? [])
      .map((row) => normalizeRow(row))
      .filter((row): row is PartDrawingDimensionRow => row != null);
    return {
      success: data.success === true,
      message: data.message || (rows.length > 0 ? `共 ${rows.length} 条` : "尚无记录"),
      dbPath: data.dbPath ?? PART_DRAWING_DIMENSION_DB_PATH,
      rows,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath: PART_DRAWING_DIMENSION_DB_PATH,
      rows: [],
    };
  }
}

async function updateIsCutViaChatProxy(
  id: number,
  isCut: boolean,
): Promise<PartDrawingDimensionUpdateIsCutResult | null> {
  if (isElectron() || typeof window === "undefined") {
    return null;
  }
  try {
    const res = await fetch(`${getChatProxyOrigin()}${PART_DRAWING_DIMENSIONS_UPDATE_IS_CUT_API_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ id, isCut }),
    });
    const data = (await res.json()) as { success?: boolean; message?: string };
    return {
      success: data.success === true,
      message: data.message || (data.success ? "已保存" : "保存失败"),
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

async function queryViaElectron(
  search: string,
  limit: number,
): Promise<PartDrawingDimensionQueryResult | null> {
  if (!isElectron()) return null;
  const api = getElectronApi();
  if (!api?.queryPartDrawingDimensions) {
    return {
      success: false,
      message: "Electron 预加载未暴露 queryPartDrawingDimensions，请重启桌面应用",
      dbPath: PART_DRAWING_DIMENSION_DB_PATH,
      rows: [],
    };
  }
  try {
    return await api.queryPartDrawingDimensions({
      dbPath: PART_DRAWING_DIMENSION_DB_PATH,
      search,
      limit,
    });
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath: PART_DRAWING_DIMENSION_DB_PATH,
      rows: [],
    };
  }
}

async function queryViaBridge(
  search: string,
  limit: number,
): Promise<PartDrawingDimensionQueryResult | null> {
  if (!isSwBridgeAvailable()) return null;
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_READ_PART_DRAWING_DIMENSIONS,
        search,
        limit,
      },
      {},
    );
    const rows = (res.partDrawingDimensionRows ?? [])
      .map((row) => normalizeRow(row))
      .filter((row): row is PartDrawingDimensionRow => row != null);
    return {
      success: res.success,
      message: res.message || (rows.length > 0 ? `共 ${rows.length} 条` : "尚无记录"),
      dbPath: res.partDrawingDimensionDbPath ?? PART_DRAWING_DIMENSION_DB_PATH,
      rows,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath: PART_DRAWING_DIMENSION_DB_PATH,
      rows: [],
    };
  }
}

function pickBestResult(
  ...candidates: Array<PartDrawingDimensionQueryResult | null>
): PartDrawingDimensionQueryResult {
  const available = candidates.filter(
    (c): c is PartDrawingDimensionQueryResult => c != null,
  );
  const bridge = available[0];
  const electron = available[1];

  const successful = available.filter((c) => c.success);
  if (successful.length > 0) {
    const ranked = [...successful].sort((a, b) => b.rows.length - a.rows.length);
    if (bridge?.success && electron?.success) {
      return bridge.rows.length >= electron.rows.length ? bridge : electron;
    }
    if (bridge?.success) {
      return bridge;
    }
    return ranked[0];
  }

  const withRows = available.find((c) => c.rows.length > 0);
  if (withRows) {
    return withRows;
  }

  if (available.length > 0) {
    return available[0];
  }

  return {
    success: false,
    message: isElectron()
      ? "无法读取出图尺寸库（Electron IPC 与 SolidWorks 桥均不可用）"
      : "无法读取出图尺寸库：请启动 chat-proxy（npm run dev:api）或 SolidWorks 插件命令桥",
    dbPath: PART_DRAWING_DIMENSION_DB_PATH,
    rows: [],
  };
}

export async function queryPartDrawingDimensions(options?: {
  search?: string;
  limit?: number;
}): Promise<PartDrawingDimensionQueryResult> {
  const search = (options?.search ?? "").trim();
  const limit = Math.min(Math.max(options?.limit ?? 500, 1), 5000);

  const [bridgeResult, electronResult, chatProxyResult] = await Promise.all([
    queryViaBridge(search, limit),
    queryViaElectron(search, limit),
    queryViaChatProxy(search, limit),
  ]);

  return pickBestResult(bridgeResult, electronResult, chatProxyResult);
}

export async function exportPartDrawingDimensionsBomExcel(options: {
  excelPath: string;
  search?: string;
  limit?: number;
}): Promise<PartDrawingDimensionExportResult> {
  const excelPath = options.excelPath.trim();
  if (!excelPath) {
    return { success: false, message: "未选择保存路径" };
  }

  const search = (options.search ?? "").trim();
  const limit = Math.min(Math.max(options.limit ?? 5000, 1), 5000);

  if (isElectron()) {
    const api = getElectronApi();
    if (api?.exportPartDrawingDimensionsBomExcel) {
      try {
        const res = await api.exportPartDrawingDimensionsBomExcel({
          excelPath,
          dbPath: PART_DRAWING_DIMENSION_DB_PATH,
          search,
          limit,
        });
        if (res.success) {
          return res;
        }
      } catch {
        // 回退 SW 桥
      }
    }
  }

  if (isSwBridgeAvailable()) {
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        {
          action: BRIDGE_ACTION_EXPORT_PART_DRAWING_DIMENSIONS_BOM_EXCEL,
          excelPath,
          search,
          limit,
        },
        { userInitiated: true },
      );
      return {
        success: res.success,
        message: res.message || (res.success ? "已导出" : "导出失败"),
        excelPath: res.partDrawingDimensionExportPath ?? excelPath,
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
      };
    }
  }

  return {
    success: false,
    message: "无法导出：请使用 Electron 桌面版或启动 SolidWorks 插件命令桥",
  };
}

export async function updatePartDrawingDimensionQuantity(options: {
  id: number;
  quantity: number;
}): Promise<PartDrawingDimensionUpdateQuantityResult> {
  const id = Number(options.id);
  const quantity = Math.max(1, Math.floor(Number(options.quantity) || 1));
  if (!Number.isFinite(id) || id <= 0) {
    return { success: false, message: "记录 id 无效" };
  }

  if (isElectron()) {
    const api = getElectronApi();
    if (api?.updatePartDrawingDimensionQuantity) {
      try {
        const res = await api.updatePartDrawingDimensionQuantity({
          id,
          quantity,
          dbPath: PART_DRAWING_DIMENSION_DB_PATH,
        });
        if (res.success) {
          return res;
        }
      } catch {
        // 回退 SW 桥
      }
    }
  }

  if (isSwBridgeAvailable()) {
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        {
          action: BRIDGE_ACTION_UPDATE_PART_DRAWING_DIMENSION_QUANTITY,
          recordId: id,
          quantity,
        },
        { userInitiated: true },
      );
      return {
        success: res.success,
        message: res.message || (res.success ? "已保存数量" : "保存失败"),
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
      };
    }
  }

  return {
    success: false,
    message: "无法保存：请使用 Electron 桌面版或启动 SolidWorks 插件命令桥",
  };
}

export async function updatePartDrawingDimensionIsCut(options: {
  id: number;
  isCut: boolean;
}): Promise<PartDrawingDimensionUpdateIsCutResult> {
  const id = Number(options.id);
  const isCut = options.isCut === true;
  if (!Number.isFinite(id) || id <= 0) {
    return { success: false, message: "记录 id 无效" };
  }

  if (isElectron()) {
    const api = getElectronApi();
    if (api?.updatePartDrawingDimensionIsCut) {
      try {
        const res = await api.updatePartDrawingDimensionIsCut({
          id,
          isCut,
          dbPath: PART_DRAWING_DIMENSION_DB_PATH,
        });
        if (res.success) {
          return res;
        }
      } catch {
        // 回退 SW 桥
      }
    }
  }

  if (isSwBridgeAvailable()) {
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        {
          action: BRIDGE_ACTION_UPDATE_PART_DRAWING_DIMENSION_IS_CUT,
          recordId: id,
          isCut,
        },
        { userInitiated: true },
      );
      return {
        success: res.success,
        message: res.message || (res.success ? "已保存" : "保存失败"),
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
      };
    }
  }

  const chatProxyResult = await updateIsCutViaChatProxy(id, isCut);
  if (chatProxyResult) {
    return chatProxyResult;
  }

  return {
    success: false,
    message: "无法保存：请使用 Electron 桌面版或启动 SolidWorks 插件命令桥",
  };
}
