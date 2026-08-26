import type { SwCommandBridgeResult } from "./electronApiTypes";
import type { PartFaceCategoryRow, PartFaceCloudRow, PartFaceLabeledPartRow, PartFaceLoopRow } from "./partFaceAnnotationTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

export const BRIDGE_ACTION_SAMPLE_PART_FACE_POINT_CLOUD =
  "sample_part_face_point_cloud" as const;
export const BRIDGE_ACTION_LABEL_PART_FACE = "label_part_face" as const;
export const BRIDGE_ACTION_CLEAR_PART_FACE_LABEL = "clear_part_face_label" as const;
export const BRIDGE_ACTION_LIST_PART_FACE_LABEL_CATALOG = "list_part_face_label_catalog" as const;
export const BRIDGE_ACTION_ADD_PART_FACE_LABEL_CATEGORY = "add_part_face_label_category" as const;
export const BRIDGE_ACTION_DELETE_PART_FACE_LABEL_CATEGORY = "delete_part_face_label_category" as const;
export const BRIDGE_ACTION_SET_PART_FACE_CATEGORY_TOLERANCE = "set_part_face_category_tolerance" as const;

function parsePoints(raw: unknown): number[][] {
  if (!Array.isArray(raw)) return [];
  const out: number[][] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 3) continue;
    const x = Number(item[0]);
    const y = Number(item[1]);
    const z = Number(item[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    out.push([x, y, z]);
  }
  return out;
}

function getField(o: Record<string, unknown>, name: string): unknown {
  if (name in o) return o[name];
  const key = Object.keys(o).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? o[key] : undefined;
}

export function normalizePartFaceCloudRow(raw: unknown): PartFaceCloudRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const faceIndexRaw = getField(o, "faceIndex");
  const faceIndex = typeof faceIndexRaw === "number" ? faceIndexRaw : Number(faceIndexRaw);
  if (!Number.isFinite(faceIndex)) return null;
  const points = parsePoints(getField(o, "points"));
  const meshVertices = parsePoints(getField(o, "meshVertices"));
  const meshIndicesRaw = getField(o, "meshIndices");
  const meshIndices: number[] = [];
  if (Array.isArray(meshIndicesRaw)) {
    for (const n of meshIndicesRaw) {
      const i = typeof n === "number" ? n : Number(n);
      if (Number.isFinite(i)) meshIndices.push(i);
    }
  }
  const loops: PartFaceLoopRow[] = [];
  const loopsRaw = getField(o, "loops");
  if (Array.isArray(loopsRaw)) {
    for (const item of loopsRaw) {
      if (!item || typeof item !== "object") continue;
      const lo = item as Record<string, unknown>;
      const lp = parsePoints(getField(lo, "points"));
      if (lp.length < 2) continue;
      loops.push({
        isOuter: getField(lo, "isOuter") !== false,
        points: lp,
      });
    }
  }
  const faceLabel =
    typeof getField(o, "faceLabel") === "string" ? (getField(o, "faceLabel") as string).trim() : "";
  const predicted =
    typeof getField(o, "predictedFaceLabel") === "string"
      ? (getField(o, "predictedFaceLabel") as string).trim()
      : "";
  const simRaw = getField(o, "predictedSimilarity");
  const similarity = typeof simRaw === "number" ? simRaw : Number(simRaw);
  return {
    partName: typeof getField(o, "partName") === "string" ? (getField(o, "partName") as string) : "",
    partPath: typeof getField(o, "partPath") === "string" ? (getField(o, "partPath") as string) : "",
    bodyName: typeof getField(o, "bodyName") === "string" ? (getField(o, "bodyName") as string) : "",
    bodyFullName:
      typeof getField(o, "bodyFullName") === "string"
        ? (getField(o, "bodyFullName") as string)
        : "",
    faceIndex,
    faceType: typeof getField(o, "faceType") === "string" ? (getField(o, "faceType") as string) : "",
    areaMm2:
      typeof getField(o, "areaMm2") === "number"
        ? (getField(o, "areaMm2") as number)
        : Number(getField(o, "areaMm2")) || 0,
    points: points.length > 0 ? points : undefined,
    pointCount:
      typeof getField(o, "pointCount") === "number" ? (getField(o, "pointCount") as number) : points.length,
    loops: loops.length > 0 ? loops : undefined,
    meshVertices: meshVertices.length > 0 ? meshVertices : undefined,
    meshIndices: meshIndices.length >= 3 ? meshIndices : undefined,
    faceLabel,
    predictedFaceLabel: predicted || undefined,
    predictedSimilarity: Number.isFinite(similarity) && similarity > 0 ? similarity : undefined,
    predictedFromPartName:
      typeof getField(o, "predictedFromPartName") === "string"
        ? (getField(o, "predictedFromPartName") as string)
        : undefined,
  };
}

function parseVocabulary(res: SwCommandBridgeResult): string[] {
  return Array.isArray(res.partFaceLabelVocabulary)
    ? res.partFaceLabelVocabulary.filter((v): v is string => typeof v === "string" && v.trim() !== "")
    : [];
}

function parseOptionalNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function emptyCategoryRow(name: string): PartFaceCategoryRow {
  return { name, toleranceUpper: null, toleranceLower: null, toleranceText: "" };
}

function parseCategoryRows(res: SwCommandBridgeResult, vocabulary: string[]): PartFaceCategoryRow[] {
  const raw = res.partFaceCategoryRows;
  if (Array.isArray(raw) && raw.length > 0) {
    const out: PartFaceCategoryRow[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const name = typeof o.name === "string" ? o.name.trim() : "";
      if (!name) continue;
      const toleranceUpper = parseOptionalNumber(o.toleranceUpper) ?? parseOptionalNumber(o.upperDev);
      const toleranceLower = parseOptionalNumber(o.toleranceLower) ?? parseOptionalNumber(o.lowerDev);
      out.push({
        name,
        toleranceUpper,
        toleranceLower,
        toleranceText: typeof o.toleranceText === "string" ? o.toleranceText.trim() : "",
      });
    }
    if (out.length > 0) return out;
  }
  return vocabulary.map(emptyCategoryRow);
}

function parseLabeledParts(res: SwCommandBridgeResult): PartFaceLabeledPartRow[] {
  const raw = res.partFaceLabeledParts;
  if (!Array.isArray(raw)) return [];
  const out: PartFaceLabeledPartRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const partName = typeof o.partName === "string" ? o.partName.trim() : "";
    const filePath = typeof o.filePath === "string" ? o.filePath.trim() : "";
    const labeledCount = typeof o.labeledCount === "number" ? o.labeledCount : Number(o.labeledCount) || 0;
    if (!partName && !filePath) continue;
    out.push({ partName, filePath, labeledCount });
  }
  return out;
}

export type PartFaceCatalogResult = {
  success: boolean;
  message: string;
  vocabulary: string[];
  categoryRows: PartFaceCategoryRow[];
  labeledParts: PartFaceLabeledPartRow[];
};

function emptyCatalog(message: string, success = false): PartFaceCatalogResult {
  return { success, message, vocabulary: [], categoryRows: [], labeledParts: [] };
}

function catalogFromResult(res: SwCommandBridgeResult, fallback: string): PartFaceCatalogResult {
  const vocabulary = parseVocabulary(res);
  return {
    success: !!res.success,
    message: res.message || (res.success ? "ok" : fallback),
    vocabulary,
    categoryRows: parseCategoryRows(res, vocabulary),
    labeledParts: parseLabeledParts(res),
  };
}
export async function samplePartFacePointCloud(documentPath = ""): Promise<{
  success: boolean;
  message: string;
  partName: string;
  partPath: string;
  faces: PartFaceCloudRow[];
  vocabulary: string[];
  categoryRows: PartFaceCategoryRow[];
  labeledParts: PartFaceLabeledPartRow[];
}> {
  const empty = {
    success: false,
    message: "无 SolidWorks 命令桥",
    partName: "",
    partPath: "",
    faces: [] as PartFaceCloudRow[],
    vocabulary: [] as string[],
    categoryRows: [] as PartFaceCategoryRow[],
    labeledParts: [] as PartFaceLabeledPartRow[],
  };
  if (!isSwBridgeAvailable()) {
    return empty;
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_SAMPLE_PART_FACE_POINT_CLOUD,
        ...(documentPath.trim() ? { documentPath: documentPath.trim() } : {}),
      },
      { userInitiated: true },
    );
    const faces = (res.partFaceCloudRows ?? [])
      .map((row) => normalizePartFaceCloudRow(row))
      .filter((row): row is PartFaceCloudRow => row != null);
    const vocabulary = parseVocabulary(res);
    return {
      success: !!res.success,
      message: res.message || (res.success ? "ok" : "采样失败"),
      partName: typeof res.resolvedPartName === "string" ? res.resolvedPartName : faces[0]?.partName ?? "",
      partPath: typeof res.resolvedPartPath === "string" ? res.resolvedPartPath : faces[0]?.partPath ?? "",
      faces,
      vocabulary,
      categoryRows: parseCategoryRows(res, vocabulary),
      labeledParts: parseLabeledParts(res),
    };
  } catch (e) {
    return { ...empty, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function labelPartFace(args: {
  faceIndex: number;
  faceLabel: string;
  bodyName?: string;
  documentPath?: string;
}): Promise<{
  success: boolean;
  message: string;
  face: PartFaceCloudRow | null;
  vocabulary: string[];
  categoryRows: PartFaceCategoryRow[];
  labeledParts: PartFaceLabeledPartRow[];
}> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥", face: null, vocabulary: [], categoryRows: [], labeledParts: [] };
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_LABEL_PART_FACE,
        faceIndex: args.faceIndex,
        faceLabel: args.faceLabel,
        ...(args.bodyName?.trim() ? { bodyName: args.bodyName.trim() } : {}),
        ...(args.documentPath?.trim() ? { documentPath: args.documentPath.trim() } : {}),
      },
      { userInitiated: true },
    );
    const face = (res.partFaceCloudRows ?? [])
      .map((row) => normalizePartFaceCloudRow(row))
      .find((row): row is PartFaceCloudRow => row != null);
    const vocabulary = parseVocabulary(res);
    return {
      success: !!res.success,
      message: res.message || (res.success ? "已保存" : "标注失败"),
      face: face ?? null,
      vocabulary,
      categoryRows: parseCategoryRows(res, vocabulary),
      labeledParts: parseLabeledParts(res),
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      face: null,
      vocabulary: [],
      categoryRows: [],
      labeledParts: [],
    };
  }
}

export async function clearPartFaceLabel(args: {
  faceIndex: number;
  bodyName?: string;
  documentPath?: string;
}): Promise<PartFaceCatalogResult> {
  if (!isSwBridgeAvailable()) {
    return emptyCatalog("无 SolidWorks 命令桥");
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_CLEAR_PART_FACE_LABEL,
        faceIndex: args.faceIndex,
        ...(args.bodyName?.trim() ? { bodyName: args.bodyName.trim() } : {}),
        ...(args.documentPath?.trim() ? { documentPath: args.documentPath.trim() } : {}),
      },
      { userInitiated: true },
    );
    return catalogFromResult(res, "清除失败");
  } catch (e) {
    return emptyCatalog(e instanceof Error ? e.message : String(e));
  }
}

export async function listPartFaceLabelCatalog(): Promise<PartFaceCatalogResult> {
  if (!isSwBridgeAvailable()) {
    return emptyCatalog("无 SolidWorks 命令桥");
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_LIST_PART_FACE_LABEL_CATALOG },
      {},
    );
    return catalogFromResult(res, "读取失败");
  } catch (e) {
    return emptyCatalog(e instanceof Error ? e.message : String(e));
  }
}

export async function addPartFaceLabelCategory(faceLabel: string): Promise<PartFaceCatalogResult> {
  if (!isSwBridgeAvailable()) {
    return emptyCatalog("无 SolidWorks 命令桥");
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_ADD_PART_FACE_LABEL_CATEGORY, faceLabel },
      { userInitiated: true },
    );
    return catalogFromResult(res, "增加类别失败");
  } catch (e) {
    return emptyCatalog(e instanceof Error ? e.message : String(e));
  }
}

export async function deletePartFaceLabelCategory(faceLabel: string): Promise<PartFaceCatalogResult> {
  if (!isSwBridgeAvailable()) {
    return emptyCatalog("无 SolidWorks 命令桥");
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_DELETE_PART_FACE_LABEL_CATEGORY, faceLabel },
      { userInitiated: true },
    );
    return catalogFromResult(res, "删除类别失败");
  } catch (e) {
    return emptyCatalog(e instanceof Error ? e.message : String(e));
  }
}

export async function setPartFaceCategoryTolerance(
  faceLabel: string,
  upperDev: number | null,
  lowerDev: number | null,
): Promise<PartFaceCatalogResult> {
  if (!isSwBridgeAvailable()) {
    return emptyCatalog("无 SolidWorks 命令桥");
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_SET_PART_FACE_CATEGORY_TOLERANCE,
        faceLabel,
        upperDev,
        lowerDev,
      },
      { userInitiated: true },
    );
    return catalogFromResult(res, "设置类别公差失败");
  } catch (e) {
    return emptyCatalog(e instanceof Error ? e.message : String(e));
  }
}
