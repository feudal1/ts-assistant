import type { SwCommandBridgeResult } from "./electronApiTypes";
import {
  BRIDGE_ACTION_CREATE_MATE_ANNOTATION_TEMPLATE,
  BRIDGE_ACTION_DELETE_MATE_ANNOTATIONS,
  BRIDGE_ACTION_DELETE_MATE_ANNOTATION_TEMPLATE,
  BRIDGE_ACTION_LIST_MATE_ANNOTATION_TEMPLATES,
  BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
  BRIDGE_ACTION_RENAME_MATE_ANNOTATION_TEMPLATE,
  BRIDGE_ACTION_SELECT_MATE_ANNOTATION_TEMPLATE,
  resolveMateAnnotationLatestJsonPath,
} from "./mateAnnotationPaths";
import type {
  MateAnnotationSnapshot,
  MateTemplateRow,
  RegisteredMateRow,
} from "./mateAnnotationTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

export type DiskApi = {
  readTextFile: (path: string) => Promise<string>;
  writeTextFile: (path: string, content: string) => Promise<void>;
  getPath: (name: "appData") => Promise<string>;
};

export type MateAnnotationLibrary = {
  updatedAt: number;
  selectedTemplateId: string;
  templates: MateTemplateRow[];
};

export type DeleteMateAnnotationsResult = {
  success: boolean;
  message: string;
  removedCount: number;
};

export type MateTemplateMutationResult = {
  success: boolean;
  message: string;
  library?: MateAnnotationLibrary;
  snapshot?: MateAnnotationSnapshot | null;
};

type MateAnnotationFileRoot = {
  updatedAt?: number;
  selectedTemplateId?: string;
  templates?: Array<Record<string, unknown>>;
  assemblies?: Array<Record<string, unknown>>;
};

function normalizeMateRow(raw: unknown): RegisteredMateRow {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawEntities = Array.isArray(o.entities) ? o.entities : [];
  return {
    mateName: typeof o.mateName === "string" ? o.mateName : "",
    mateType: typeof o.mateType === "string" ? o.mateType : "",
    alignment: typeof o.alignment === "string" ? o.alignment : "",
    mateValue: typeof o.mateValue === "number" ? o.mateValue : undefined,
    mateValueUnit: typeof o.mateValueUnit === "string" ? o.mateValueUnit : "",
    registeredAt: typeof o.registeredAt === "string" ? o.registeredAt : "",
    entities: rawEntities.map((e) => normalizeEntity(e)),
  };
}

function parseEntityPoints(raw: unknown): number[][] {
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

function normalizeEntity(raw: unknown): RegisteredMateRow["entities"][number] {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const points = parseEntityPoints(o.points);
  const pointCount =
    typeof o.pointCount === "number" && o.pointCount > 0 ? o.pointCount : points.length;
  return {
    componentName: typeof o.componentName === "string" ? o.componentName : "",
    componentPath: typeof o.componentPath === "string" ? o.componentPath : "",
    entityType: typeof o.entityType === "string" ? o.entityType : "",
    recordMode: typeof o.recordMode === "string" ? o.recordMode : "",
    bodyName: typeof o.bodyName === "string" ? o.bodyName : "",
    faceIndex: typeof o.faceIndex === "number" ? o.faceIndex : 0,
    faceType: typeof o.faceType === "string" ? o.faceType : "",
    wlLabel: typeof o.wlLabel === "string" ? o.wlLabel : "",
    area: typeof o.area === "number" ? o.area : 0,
    pointCount,
    points: points.length > 0 ? points : undefined,
    partCategoryType: typeof o.partCategoryType === "string" ? o.partCategoryType : "",
    topologyRegistered: o.topologyRegistered === true,
    bboxLengthMm: typeof o.bboxLengthMm === "number" ? o.bboxLengthMm : 0,
    bboxWidthMm: typeof o.bboxWidthMm === "number" ? o.bboxWidthMm : 0,
    bboxHeightMm: typeof o.bboxHeightMm === "number" ? o.bboxHeightMm : 0,
  };
}

function normalizeTemplateRow(raw: Record<string, unknown>): MateTemplateRow {
  const mates = Array.isArray(raw.mates) ? raw.mates : [];
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    templateName: typeof raw.templateName === "string" ? raw.templateName : "",
    assemblyPath: typeof raw.assemblyPath === "string" ? raw.assemblyPath : "",
    assemblyName: typeof raw.assemblyName === "string" ? raw.assemblyName : "",
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
    mateCount:
      typeof raw.mateCount === "number"
        ? raw.mateCount
        : mates.length,
  };
}

function migrateLegacyAssemblies(root: MateAnnotationFileRoot): MateAnnotationFileRoot {
  const templates = Array.isArray(root.templates) ? [...root.templates] : [];
  const assemblies = Array.isArray(root.assemblies) ? root.assemblies : [];
  for (const legacy of assemblies) {
    const mates = Array.isArray(legacy.mates) ? legacy.mates : [];
    if (mates.length === 0) continue;
    templates.push({
      id: crypto.randomUUID().replace(/-/g, ""),
      templateName:
        (typeof legacy.assemblyName === "string" && legacy.assemblyName.trim()) ||
        "配合模板",
      assemblyPath: typeof legacy.assemblyPath === "string" ? legacy.assemblyPath : "",
      assemblyName: typeof legacy.assemblyName === "string" ? legacy.assemblyName : "",
      updatedAt: typeof legacy.updatedAt === "number" ? legacy.updatedAt : Date.now(),
      mates,
    });
  }
  const sorted = templates
    .slice()
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  const fallbackSelected =
    typeof sorted[0]?.id === "string" ? sorted[0].id : "";
  return {
    ...root,
    templates,
    assemblies: [],
    selectedTemplateId:
      (typeof root.selectedTemplateId === "string" && root.selectedTemplateId) ||
      fallbackSelected,
  };
}

function parseFileRoot(text: string): MateAnnotationFileRoot {
  const parsed = JSON.parse(text) as MateAnnotationFileRoot;
  return migrateLegacyAssemblies(parsed ?? {});
}

function buildLibrary(root: MateAnnotationFileRoot): MateAnnotationLibrary {
  const templates = (Array.isArray(root.templates) ? root.templates : [])
    .map((t) => normalizeTemplateRow(t))
    .filter((t) => t.id)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const selectedTemplateId =
    typeof root.selectedTemplateId === "string" ? root.selectedTemplateId : "";
  const selected =
    templates.find((t) => t.id === selectedTemplateId) ??
    templates[0] ??
    null;
  return {
    updatedAt: typeof root.updatedAt === "number" ? root.updatedAt : Date.now(),
    selectedTemplateId: selected?.id ?? "",
    templates,
  };
}

function snapshotFromTemplateRaw(raw: Record<string, unknown>): MateAnnotationSnapshot {
  const mates = (Array.isArray(raw.mates) ? raw.mates : []).map((m) => normalizeMateRow(m));
  return {
    templateId: typeof raw.id === "string" ? raw.id : "",
    templateName: typeof raw.templateName === "string" ? raw.templateName : "",
    assemblyPath: typeof raw.assemblyPath === "string" ? raw.assemblyPath : "",
    assemblyName: typeof raw.assemblyName === "string" ? raw.assemblyName : "",
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
    mates,
  };
}

function snapshotFromBridge(res: SwCommandBridgeResult): MateAnnotationSnapshot | null {
  if (!Array.isArray(res.registeredMateRows)) return null;
  return {
    templateId: res.templateId ?? "",
    templateName: res.templateName ?? "",
    assemblyPath: res.assemblyPath ?? "",
    assemblyName: "",
    updatedAt:
      typeof res.mateAnnotationSnapshotUpdatedAt === "number"
        ? res.mateAnnotationSnapshotUpdatedAt
        : Date.now(),
    mates: res.registeredMateRows.map((m) => normalizeMateRow(m)),
  };
}

function libraryFromBridge(res: SwCommandBridgeResult): MateAnnotationLibrary {
  const templates = (res.mateTemplateRows ?? []).map((t) => ({
    id: t.id ?? "",
    templateName: t.templateName ?? "",
    assemblyPath: t.assemblyPath ?? "",
    assemblyName: t.assemblyName ?? "",
    updatedAt: typeof t.updatedAt === "number" ? t.updatedAt : 0,
    mateCount: typeof t.mateCount === "number" ? t.mateCount : 0,
  }));
  return {
    updatedAt: Date.now(),
    selectedTemplateId: res.selectedTemplateId ?? templates[0]?.id ?? "",
    templates,
  };
}

async function readFileRootFromDisk(api: DiskApi): Promise<MateAnnotationFileRoot | null> {
  const jsonPath = await resolveMateAnnotationLatestJsonPath(api);
  if (!jsonPath) return null;
  try {
    const text = await api.readTextFile(jsonPath);
    return parseFileRoot(text);
  } catch {
    return null;
  }
}

async function writeFileRootToDisk(api: DiskApi, root: MateAnnotationFileRoot): Promise<boolean> {
  const jsonPath = await resolveMateAnnotationLatestJsonPath(api);
  if (!jsonPath) return false;
  try {
    await api.writeTextFile(jsonPath, `${JSON.stringify(root, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

function findTemplateRaw(root: MateAnnotationFileRoot, templateId: string) {
  const templates = Array.isArray(root.templates) ? root.templates : [];
  return templates.find(
    (t) => (typeof t.id === "string" ? t.id : "").toLowerCase() === templateId.trim().toLowerCase(),
  ) as Record<string, unknown> | undefined;
}

function normalizeMateNameSet(mateNames: string[]): Set<string> {
  const set = new Set<string>();
  for (const name of mateNames) {
    const trimmed = name.trim();
    if (trimmed) set.add(trimmed.toLowerCase());
  }
  return set;
}

export async function loadMateAnnotationLibrary(
  api?: DiskApi | null,
): Promise<MateAnnotationLibrary> {
  if (api?.readTextFile != null && api.getPath != null) {
    const root = await readFileRootFromDisk(api);
    if (root) return buildLibrary(root);
  }

  if (isSwBridgeAvailable()) {
    try {
      const res = await swBridgeRequest({ action: BRIDGE_ACTION_LIST_MATE_ANNOTATION_TEMPLATES }, {});
      if (res.success) return libraryFromBridge(res);
    } catch {
      // fall through
    }
  }

  return { updatedAt: 0, selectedTemplateId: "", templates: [] };
}

export async function loadMateAnnotationSnapshot(
  templateId: string,
  api?: DiskApi | null,
): Promise<MateAnnotationSnapshot | null> {
  const trimmedId = templateId.trim();
  if (api?.readTextFile != null && api.getPath != null) {
    const root = await readFileRootFromDisk(api);
    if (root) {
      const library = buildLibrary(root);
      const id = trimmedId || library.selectedTemplateId;
      const raw = id ? findTemplateRaw(root, id) : undefined;
      if (raw) return snapshotFromTemplateRaw(raw);
    }
  }

  if (isSwBridgeAvailable()) {
    try {
      const res = await swBridgeRequest(
        {
          action: BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
          ...(trimmedId ? { templateId: trimmedId } : {}),
        },
        {},
      );
      if (res.success) return snapshotFromBridge(res);
    } catch {
      return null;
    }
  }

  return null;
}

export async function selectMateAnnotationTemplate(
  templateId: string,
  api?: DiskApi | null,
): Promise<MateTemplateMutationResult> {
  const trimmedId = templateId.trim();
  if (!trimmedId) {
    return { success: false, message: "未指定模板" };
  }

  if (api?.readTextFile != null && api.writeTextFile != null && api.getPath != null) {
    const root = await readFileRootFromDisk(api);
    if (root) {
      if (!findTemplateRaw(root, trimmedId)) {
        return { success: false, message: "未找到配合模板" };
      }
      root.selectedTemplateId = trimmedId;
      root.updatedAt = Date.now();
      const ok = await writeFileRootToDisk(api, root);
      if (!ok) return { success: false, message: "写入配合模板 JSON 失败" };
      const library = buildLibrary(root);
      const snapshot = await loadMateAnnotationSnapshot(trimmedId, api);
      return { success: true, message: "已选择模板", library, snapshot };
    }
  }

  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }

  try {
    const res = await swBridgeRequest(
      { action: BRIDGE_ACTION_SELECT_MATE_ANNOTATION_TEMPLATE, templateId: trimmedId },
      {},
    );
    if (!res.success) return { success: false, message: res.message || "选择模板失败" };
    return {
      success: true,
      message: res.message || "已选择模板",
      library: libraryFromBridge(res),
      snapshot: snapshotFromBridge(res),
    };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function renameMateAnnotationTemplate(
  templateId: string,
  templateName: string,
  api?: DiskApi | null,
): Promise<MateTemplateMutationResult> {
  const trimmedId = templateId.trim();
  const trimmedName = templateName.trim();
  if (!trimmedId || !trimmedName) {
    return { success: false, message: "模板 id 或名称不能为空" };
  }

  if (api?.readTextFile != null && api.writeTextFile != null && api.getPath != null) {
    const root = await readFileRootFromDisk(api);
    if (root) {
      const target = findTemplateRaw(root, trimmedId);
      if (!target) return { success: false, message: "未找到配合模板" };
      const dup = (root.templates ?? []).some(
        (t) =>
          t !== target &&
          typeof t.templateName === "string" &&
          t.templateName.trim().toLowerCase() === trimmedName.toLowerCase(),
      );
      if (dup) return { success: false, message: "已存在同名模板" };
      target.templateName = trimmedName;
      target.updatedAt = Date.now();
      root.updatedAt = Date.now();
      const ok = await writeFileRootToDisk(api, root);
      if (!ok) return { success: false, message: "写入配合模板 JSON 失败" };
      return {
        success: true,
        message: "已重命名模板",
        library: buildLibrary(root),
        snapshot: snapshotFromTemplateRaw(target),
      };
    }
  }

  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }

  try {
    const res = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_RENAME_MATE_ANNOTATION_TEMPLATE,
        templateId: trimmedId,
        templateName: trimmedName,
      },
      {},
    );
    if (!res.success) return { success: false, message: res.message || "重命名失败" };
    return {
      success: true,
      message: res.message || "已重命名模板",
      library: libraryFromBridge(res),
      snapshot: snapshotFromBridge(res),
    };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function createMateAnnotationTemplate(
  templateName: string,
  api?: DiskApi | null,
): Promise<MateTemplateMutationResult> {
  const trimmedName = templateName.trim();
  if (!trimmedName) {
    return { success: false, message: "模板名称不能为空" };
  }

  if (api?.readTextFile != null && api.writeTextFile != null && api.getPath != null) {
    const root = (await readFileRootFromDisk(api)) ?? {
      updatedAt: Date.now(),
      selectedTemplateId: "",
      templates: [],
    };
    const dup = (root.templates ?? []).some(
      (t) =>
        typeof t.templateName === "string" &&
        t.templateName.trim().toLowerCase() === trimmedName.toLowerCase(),
    );
    if (dup) return { success: false, message: "已存在同名模板" };
    const now = Date.now();
    const id = crypto.randomUUID().replace(/-/g, "");
    root.templates = Array.isArray(root.templates) ? root.templates : [];
    root.templates.push({
      id,
      templateName: trimmedName,
      assemblyPath: "",
      assemblyName: "",
      updatedAt: now,
      mates: [],
    });
    root.selectedTemplateId = id;
    root.updatedAt = now;
    const ok = await writeFileRootToDisk(api, root);
    if (!ok) return { success: false, message: "写入配合模板 JSON 失败" };
    const library = buildLibrary(root);
    return {
      success: true,
      message: "已新建模板",
      library,
      snapshot: {
        templateId: id,
        templateName: trimmedName,
        assemblyPath: "",
        assemblyName: "",
        updatedAt: now,
        mates: [],
      },
    };
  }

  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }

  try {
    const res = await swBridgeRequest(
      { action: BRIDGE_ACTION_CREATE_MATE_ANNOTATION_TEMPLATE, templateName: trimmedName },
      {},
    );
    if (!res.success) return { success: false, message: res.message || "新建模板失败" };
    return {
      success: true,
      message: res.message || "已新建模板",
      library: libraryFromBridge(res),
      snapshot: {
        templateId: res.templateId ?? "",
        templateName: res.templateName ?? trimmedName,
        assemblyPath: "",
        assemblyName: "",
        updatedAt: Date.now(),
        mates: [],
      },
    };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteMateAnnotationTemplate(
  templateId: string,
  api?: DiskApi | null,
): Promise<MateTemplateMutationResult> {
  const trimmedId = templateId.trim();
  if (!trimmedId) {
    return { success: false, message: "未指定模板" };
  }

  if (api?.readTextFile != null && api.writeTextFile != null && api.getPath != null) {
    const root = await readFileRootFromDisk(api);
    if (!root) return { success: false, message: "读取配合模板 JSON 失败" };
    const templates = Array.isArray(root.templates) ? root.templates : [];
    const nextTemplates = templates.filter(
      (t) => (typeof t.id === "string" ? t.id : "").toLowerCase() !== trimmedId.toLowerCase(),
    );
    if (nextTemplates.length === templates.length) {
      return { success: false, message: "未找到配合模板" };
    }
    root.templates = nextTemplates;
    if ((root.selectedTemplateId ?? "").toLowerCase() === trimmedId.toLowerCase()) {
      const nextSelected = nextTemplates
        .slice()
        .sort(
          (a, b) =>
            (typeof b.updatedAt === "number" ? b.updatedAt : 0) -
            (typeof a.updatedAt === "number" ? a.updatedAt : 0),
        )[0];
      root.selectedTemplateId =
        typeof nextSelected?.id === "string" ? nextSelected.id : "";
    }
    root.updatedAt = Date.now();
    const ok = await writeFileRootToDisk(api, root);
    if (!ok) return { success: false, message: "写入配合模板 JSON 失败" };
    const library = buildLibrary(root);
    const snapshot = library.selectedTemplateId
      ? await loadMateAnnotationSnapshot(library.selectedTemplateId, api)
      : null;
    return { success: true, message: "已删除模板", library, snapshot };
  }

  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥" };
  }

  try {
    const res = await swBridgeRequest(
      { action: BRIDGE_ACTION_DELETE_MATE_ANNOTATION_TEMPLATE, templateId: trimmedId },
      {},
    );
    if (!res.success) return { success: false, message: res.message || "删除模板失败" };
    return {
      success: true,
      message: res.message || "已删除模板",
      library: libraryFromBridge(res),
      snapshot: snapshotFromBridge(res),
    };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteMateAnnotations(
  templateId: string,
  mateNames: string[],
  api?: DiskApi | null,
): Promise<DeleteMateAnnotationsResult> {
  const nameSet = normalizeMateNameSet(mateNames);
  if (nameSet.size === 0) {
    return { success: false, message: "未指定要删除的配合名称", removedCount: 0 };
  }

  if (api?.readTextFile != null && api.writeTextFile != null && api.getPath != null) {
    const root = await readFileRootFromDisk(api);
    if (root) {
      const id = templateId.trim() || buildLibrary(root).selectedTemplateId;
      const target = id ? findTemplateRaw(root, id) : undefined;
      if (!target?.mates || !Array.isArray(target.mates)) {
        return { success: false, message: "未找到配合模板", removedCount: 0 };
      }
      const mates = Array.isArray(target.mates) ? [...target.mates] : [];
      const before = mates.length;
      const nextMates = mates.filter(
        (m) => !nameSet.has((typeof m.mateName === "string" ? m.mateName : "").trim().toLowerCase()),
      );
      target.mates = nextMates;
      const removedCount = before - nextMates.length;
      if (removedCount === 0) {
        return { success: false, message: "未匹配到要删除的配合", removedCount: 0 };
      }
      const now = Date.now();
      target.updatedAt = now;
      root.updatedAt = now;
      if (nextMates.length === 0 && typeof target.id === "string") {
        const removedId = target.id;
        root.templates = (root.templates ?? []).filter((t) => t !== target);
        if ((root.selectedTemplateId ?? "").toLowerCase() === removedId.toLowerCase()) {
          const nextSelected = (root.templates ?? [])
            .slice()
            .sort(
              (a, b) =>
                (typeof b.updatedAt === "number" ? b.updatedAt : 0) -
                (typeof a.updatedAt === "number" ? a.updatedAt : 0),
            )[0];
          root.selectedTemplateId =
            typeof nextSelected?.id === "string" ? nextSelected.id : "";
        }
      }
      const ok = await writeFileRootToDisk(api, root);
      if (!ok) return { success: false, message: "写入配合模板 JSON 失败", removedCount: 0 };
      return {
        success: true,
        message: `已从模板库删除 ${removedCount} 个配合`,
        removedCount,
      };
    }
  }

  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥，无法删除", removedCount: 0 };
  }

  try {
    const res = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_DELETE_MATE_ANNOTATIONS,
        templateId: templateId.trim() || undefined,
        mateNames,
      },
      {},
    );
    if (!res.success) {
      return { success: false, message: res.message || "删除配合失败", removedCount: 0 };
    }
    const match = /已删除\s+(\d+)\s+个/.exec(res.message ?? "");
    const removedCount = match ? Number(match[1]) : mateNames.length;
    return {
      success: true,
      message: res.message || "已删除配合",
      removedCount: Number.isFinite(removedCount) ? removedCount : mateNames.length,
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      removedCount: 0,
    };
  }
}

export function removeMatesFromSnapshot(
  snapshot: MateAnnotationSnapshot,
  mateNames: string[],
): MateAnnotationSnapshot {
  const nameSet = normalizeMateNameSet(mateNames);
  return {
    ...snapshot,
    updatedAt: Date.now(),
    mates: snapshot.mates.filter((m) => !nameSet.has((m.mateName ?? "").trim().toLowerCase())),
  };
}
