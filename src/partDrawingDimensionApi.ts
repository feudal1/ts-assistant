import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi, isElectron } from "./electronApi";
import {
  BRIDGE_ACTION_READ_PART_DRAWING_DIMENSIONS,
  PART_DRAWING_DIMENSION_DB_PATH,
} from "./partDrawingDimensionPaths";
import type {
  PartDrawingDimensionQueryResult,
  PartDrawingDimensionRow,
} from "./partDrawingDimensionTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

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
  return {
    id,
    partName: typeof o.partName === "string" ? o.partName : "",
    filePath: typeof o.filePath === "string" ? o.filePath : "",
    drwPath: typeof o.drwPath === "string" ? o.drwPath : "",
    category: typeof o.category === "string" ? o.category : "",
    specDimension: typeof o.specDimension === "string" ? o.specDimension : "",
    unfoldedDimension:
      typeof o.unfoldedDimension === "string" ? o.unfoldedDimension : "",
    surfaceArea,
    source: typeof o.source === "string" ? o.source : "",
    createdAt: typeof o.createdAt === "string" ? o.createdAt : "",
  };
}

async function queryViaElectron(
  search: string,
  limit: number,
): Promise<PartDrawingDimensionQueryResult | null> {
  if (!isElectron()) return null;
  const api = getElectronApi();
  if (!api?.queryPartDrawingDimensions) return null;
  try {
    return await api.queryPartDrawingDimensions({
      dbPath: PART_DRAWING_DIMENSION_DB_PATH,
      search,
      limit,
    });
  } catch {
    return null;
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
  } catch {
    return null;
  }
}

export async function queryPartDrawingDimensions(options?: {
  search?: string;
  limit?: number;
}): Promise<PartDrawingDimensionQueryResult> {
  const search = (options?.search ?? "").trim();
  const limit = Math.min(Math.max(options?.limit ?? 500, 1), 5000);

  const electronResult = await queryViaElectron(search, limit);
  if (electronResult) {
    return electronResult;
  }

  const bridgeResult = await queryViaBridge(search, limit);
  if (bridgeResult) {
    return bridgeResult;
  }

  return {
    success: false,
    message: isElectron()
      ? "无法读取出图尺寸库（Electron IPC 与 SolidWorks 桥均不可用）"
      : "无法读取出图尺寸库：请使用 Electron 桌面版，或启动 SolidWorks 插件命令桥",
    dbPath: PART_DRAWING_DIMENSION_DB_PATH,
    rows: [],
  };
}
