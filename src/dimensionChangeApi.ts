import type { SwCommandBridgeResult } from "./electronApiTypes";
import type {
  DimensionChangeHitRow,
  DimensionChangeMatchType,
  DimensionChangeRecordRow,
} from "./dimensionChangeTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

function normalizeRecordRow(raw: unknown): DimensionChangeRecordRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const id = typeof o.id === "number" ? o.id : Number(o.id);
  if (!Number.isFinite(id)) return null;
  const matchKey = typeof o.matchKey === "string" ? o.matchKey.trim() : "";
  if (!matchKey) return null;
  return {
    id,
    matchKey,
    matchType:
      typeof o.matchType === "string" && o.matchType.trim()
        ? o.matchType.trim()
        : "functional_component_contains",
    featureDescription:
      typeof o.featureDescription === "string" ? o.featureDescription.trim() : "",
    geometryType:
      typeof o.geometryType === "string" && o.geometryType.trim()
        ? o.geometryType.trim()
        : "circle_diameter",
    oldValueMm: typeof o.oldValueMm === "number" ? o.oldValueMm : Number(o.oldValueMm) || 0,
    newValueMm: typeof o.newValueMm === "number" ? o.newValueMm : Number(o.newValueMm) || 0,
    toleranceMm:
      typeof o.toleranceMm === "number" ? o.toleranceMm : Number(o.toleranceMm) || 0.05,
    note: typeof o.note === "string" ? o.note.trim() : "",
    enabled: o.enabled !== false && o.enabled !== 0,
    createdAt: typeof o.createdAt === "string" ? o.createdAt : undefined,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : undefined,
  };
}

function normalizeHitRow(raw: unknown): DimensionChangeHitRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const recordId = typeof o.recordId === "number" ? o.recordId : Number(o.recordId);
  if (!Number.isFinite(recordId)) return null;
  const foundDiametersMm = Array.isArray(o.foundDiametersMm)
    ? o.foundDiametersMm
        .map((v) => (typeof v === "number" ? v : Number(v)))
        .filter((v) => Number.isFinite(v))
    : [];
  return {
    recordId,
    matchKey: typeof o.matchKey === "string" ? o.matchKey.trim() : "",
    featureDescription:
      typeof o.featureDescription === "string" ? o.featureDescription.trim() : "",
    oldValueMm: typeof o.oldValueMm === "number" ? o.oldValueMm : Number(o.oldValueMm) || 0,
    newValueMm: typeof o.newValueMm === "number" ? o.newValueMm : Number(o.newValueMm) || 0,
    foundDiametersMm,
  };
}

export async function listDimensionChangeRecords(options?: {
  search?: string;
  limit?: number;
}): Promise<{
  success: boolean;
  message: string;
  records: DimensionChangeRecordRow[];
}> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥", records: [] };
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      {
        action: "list_dimension_change_records",
        search: options?.search?.trim() ?? "",
        limit: options?.limit ?? 500,
      },
      {},
    );
    if (!res.success) {
      return { success: false, message: res.message || "读取失败", records: [] };
    }
    const records = (res.dimensionChangeRecords ?? [])
      .map((row) => normalizeRecordRow(row))
      .filter((row): row is DimensionChangeRecordRow => row != null);
    return { success: true, message: res.message || "ok", records };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      records: [],
    };
  }
}

export async function addDimensionChangeRecord(input: {
  matchKey: string;
  featureDescription?: string;
  oldValueMm: number;
  newValueMm: number;
  matchType?: DimensionChangeMatchType;
  note?: string;
}): Promise<{ success: boolean; message: string }> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      {
        action: "add_dimension_change_record",
        keyword: input.matchKey.trim(),
        featureDescription: input.featureDescription?.trim() ?? "",
        oldValueMm: input.oldValueMm,
        newValueMm: input.newValueMm,
        matchType: input.matchType ?? "functional_component_contains",
        argument: input.note?.trim() ?? "",
      },
      { userInitiated: true },
    );
    return { success: res.success, message: res.message || (res.success ? "已写入" : "写入失败") };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function checkDimensionChangesInSw(): Promise<{
  success: boolean;
  message: string;
  hits: DimensionChangeHitRow[];
}> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥", hits: [] };
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: "check_dimension_changes" },
      { userInitiated: true },
    );
    const hits = (res.dimensionChangeHits ?? [])
      .map((row) => normalizeHitRow(row))
      .filter((row): row is DimensionChangeHitRow => row != null);
    return {
      success: res.success,
      message: res.message || (res.success ? "ok" : "检查失败"),
      hits,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      hits: [],
    };
  }
}
