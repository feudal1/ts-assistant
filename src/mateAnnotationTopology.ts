import type { SwCommandBridgeResult } from "./electronApiTypes";
import {
  BRIDGE_ACTION_BIND_PART_CATEGORY,
  BRIDGE_ACTION_EXPORT_TOPOLOGY_TRAINING_DATASET,
  BRIDGE_ACTION_LIST_MATE_TEMPLATE_PART_TOPOLOGY,
  BRIDGE_ACTION_LIST_TOPOLOGY_PART_CATEGORIES,
  BRIDGE_ACTION_REGISTER_MATE_TEMPLATE_PARTS_TO_TOPOLOGY,
  BRIDGE_ACTION_REGISTER_PART_TO_TOPOLOGY,
} from "./mateAnnotationPaths";
import type { MateTemplatePartTopologyRow, RegisteredMateRow, TopologyPartCategorySummary } from "./mateAnnotationTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

function normalizeTopologyPartRow(raw: unknown): MateTemplatePartTopologyRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  return {
    componentName: typeof o.componentName === "string" ? o.componentName : "",
    componentPath: typeof o.componentPath === "string" ? o.componentPath : "",
    partCategoryType: typeof o.partCategoryType === "string" ? o.partCategoryType : "",
    baseProfileType: typeof o.baseProfileType === "string" ? o.baseProfileType : "",
    topologyRegistered: o.topologyRegistered === true,
    topologyPartRegistered: o.topologyPartRegistered === true,
    bboxLengthMm: typeof o.bboxLengthMm === "number" ? o.bboxLengthMm : 0,
    bboxWidthMm: typeof o.bboxWidthMm === "number" ? o.bboxWidthMm : 0,
    bboxHeightMm: typeof o.bboxHeightMm === "number" ? o.bboxHeightMm : 0,
  };
}

function normalizeTopologyPartCategorySummary(raw: unknown): TopologyPartCategorySummary | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const categoryName = typeof o.categoryName === "string" ? o.categoryName.trim() : "";
  if (!categoryName) return null;
  return {
    categoryName,
    samplePartName: typeof o.samplePartName === "string" ? o.samplePartName : "",
    baseProfile: typeof o.baseProfile === "string" ? o.baseProfile : "",
    thumbnailBase64:
      typeof o.thumbnailBase64 === "string" && o.thumbnailBase64.trim()
        ? o.thumbnailBase64.trim()
        : undefined,
  };
}

export async function listTopologyPartCategorySummaries(): Promise<TopologyPartCategorySummary[]> {
  if (!isSwBridgeAvailable()) return [];
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_LIST_TOPOLOGY_PART_CATEGORIES },
      {},
    );
    if (!res.success) return [];
    if (Array.isArray(res.topologyPartCategorySummaries) && res.topologyPartCategorySummaries.length > 0) {
      return res.topologyPartCategorySummaries
        .map((row) => normalizeTopologyPartCategorySummary(row))
        .filter((row): row is TopologyPartCategorySummary => row != null);
    }
    if (!Array.isArray(res.topologyPartCategoryTypes)) return [];
    return res.topologyPartCategoryTypes
      .filter((v): v is string => typeof v === "string" && !!v.trim())
      .map((categoryName) => ({ categoryName, samplePartName: "" }));
  } catch {
    return [];
  }
}

export async function listTopologyPartCategories(): Promise<string[]> {
  const summaries = await listTopologyPartCategorySummaries();
  return summaries.map((s) => s.categoryName);
}

export async function listMateTemplatePartTopology(
  templateId: string,
): Promise<MateTemplatePartTopologyRow[]> {
  if (!isSwBridgeAvailable() || !templateId.trim()) return [];
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_LIST_MATE_TEMPLATE_PART_TOPOLOGY, templateId: templateId.trim() },
      {},
    );
    if (!res.success || !Array.isArray(res.topologyPartRows)) return [];
    return res.topologyPartRows
      .map((row) => normalizeTopologyPartRow(row))
      .filter((row): row is MateTemplatePartTopologyRow => row != null);
  } catch {
    return [];
  }
}

export async function registerPartToTopology(
  templateId: string,
  partPath: string,
): Promise<{ success: boolean; message: string }> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }
  try {
    const res = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_REGISTER_PART_TO_TOPOLOGY,
        templateId: templateId.trim() || undefined,
        partPath: partPath.trim(),
      },
      { userInitiated: true },
    );
    return { success: res.success, message: res.message || (res.success ? "已注册" : "注册失败") };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function bindPartCategory(
  templateId: string,
  partPath: string,
  partCategoryType: string,
  baseProfileType?: string,
): Promise<{ success: boolean; message: string }> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }
  try {
    const res = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_BIND_PART_CATEGORY,
        templateId: templateId.trim() || undefined,
        partPath: partPath.trim(),
        partCategoryType: partCategoryType.trim(),
        ...(baseProfileType?.trim() ? { baseProfileType: baseProfileType.trim() } : {}),
      },
      { userInitiated: true },
    );
    return { success: res.success, message: res.message || (res.success ? "已绑定" : "绑定失败") };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function registerAllMateTemplatePartsToTopology(
  templateId: string,
): Promise<{ success: boolean; message: string }> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }
  try {
    const res = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_REGISTER_MATE_TEMPLATE_PARTS_TO_TOPOLOGY,
        templateId: templateId.trim(),
      },
      { userInitiated: true },
    );
    return { success: res.success, message: res.message || (res.success ? "批量注册完成" : "批量注册失败") };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function exportTopologyTrainingDataset(): Promise<{
  success: boolean;
  message: string;
  exportPath?: string;
}> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }
  try {
    const res = await swBridgeRequest(
      { action: BRIDGE_ACTION_EXPORT_TOPOLOGY_TRAINING_DATASET },
      {},
    );
    return {
      success: res.success,
      message: res.message || (res.success ? "已导出" : "导出失败"),
      exportPath: res.topologyTrainingExportPath,
    };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export function collectPartTopologyRowsFromMates(
  mates: Array<{ entities: RegisteredMateRow["entities"] }>,
): MateTemplatePartTopologyRow[] {
  const map = new Map<string, MateTemplatePartTopologyRow>();
  for (const mate of mates) {
    for (const ent of mate.entities ?? []) {
      const path = ent.componentPath?.trim() ?? "";
      if (!path) continue;
      const existing = map.get(path.toLowerCase()) ?? {
        componentName: ent.componentName || path,
        componentPath: path,
        partCategoryType: ent.partCategoryType ?? "",
        topologyRegistered: ent.topologyRegistered === true,
        topologyPartRegistered: ent.topologyRegistered === true,
        bboxLengthMm: ent.bboxLengthMm ?? 0,
        bboxWidthMm: ent.bboxWidthMm ?? 0,
        bboxHeightMm: ent.bboxHeightMm ?? 0,
      };
      if (ent.partCategoryType) existing.partCategoryType = ent.partCategoryType;
      if (ent.topologyRegistered) {
        existing.topologyRegistered = true;
        existing.topologyPartRegistered = true;
      }
      if ((ent.bboxLengthMm ?? 0) > 0) {
        existing.bboxLengthMm = ent.bboxLengthMm ?? 0;
        existing.bboxWidthMm = ent.bboxWidthMm ?? 0;
        existing.bboxHeightMm = ent.bboxHeightMm ?? 0;
      }
      map.set(path.toLowerCase(), existing);
    }
  }
  return [...map.values()].sort((a, b) => a.componentName.localeCompare(b.componentName));
}
