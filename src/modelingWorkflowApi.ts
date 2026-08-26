import { getElectronApi } from "./electronApi";
import {
  ensureModelingWorkflowPathsLoaded,
  getFixedBeamLibDir,
  getFrontRearSupportLibDir,
  getMiddleRodLibDir,
  getModelingWorkflowTrialsDir,
} from "./modelingWorkflowConfig";
import { getElectronFsApi } from "./modelingWorkflowElectronFs";
import { MODELING_WORKFLOW_MATE_TEMPLATE_NAME } from "./modelingWorkflowPaths";
import {
  buildFixedBeamFileName,
  parseFixedBeamEntries,
  planFixedBeamTrialCopy,
} from "./modelingWorkflowFixedBeam";
import {
  BRIDGE_ACTION_CREATE_MATE_ANNOTATION_TEMPLATE,
  BRIDGE_ACTION_LIST_MATE_ANNOTATION_TEMPLATES,
  BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
  BRIDGE_ACTION_RENAME_MATE_ANNOTATION_TEMPLATE,
  BRIDGE_ACTION_SELECT_MATE_ANNOTATION_TEMPLATE,
} from "./mateAnnotationPaths";
import {
  MIDDLE_ROD_REFERENCE_ASM,
  buildMiddleRodFileName,
  computeMiddleRodLengthMm,
  parseMiddleRodEntries,
  resolveMiddleRodSource,
  type ResolveMiddleRodResult,
} from "./modelingWorkflowMiddleRod";
import {
  parseFrontRearSupportEntries,
  resolveFrontRearSupport,
  type ResolveFrontRearSupportResult,
} from "./modelingWorkflowSupportLib";
import {
  modelingConveyorKindLabel,
  type ModelingConveyorKind,
} from "./modelingWorkflowTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

async function listLibSldasmFileNames(libDir: string): Promise<string[]> {
  const api = getElectronApi();
  if (!api?.readdir) {
    return [];
  }
  const res = await api.readdir(libDir, { extension: ".sldasm" });
  if (!res.success) return [];
  return (res.names ?? []).filter((s) => /\.sldasm$/i.test(s));
}

export async function getActiveAssemblyPath(): Promise<{
  ok: boolean;
  path: string;
  message: string;
}> {
  if (!isSwBridgeAvailable()) {
    return { ok: false, path: "", message: "无 SolidWorks 桥" };
  }
  const res = await swBridgeRequest(
    { action: "get_active_assembly_path" },
    { userInitiated: true },
  );
  const path = String(res.assemblyPath ?? res.boundAssemblyPath ?? "").trim();
  if (res.success && path) {
    return { ok: true, path, message: `当前装配体：${path}` };
  }
  return {
    ok: false,
    path: "",
    message: res.message?.trim() || "当前不是已保存的装配体",
  };
}

export async function createEmptyAssembly(documentPath: string): Promise<{
  ok: boolean;
  path: string;
  message: string;
}> {
  if (!isSwBridgeAvailable()) {
    return { ok: false, path: "", message: "无 SolidWorks 桥" };
  }
  const fsApi = getElectronFsApi();
  if (fsApi?.ensureDir) {
    const parent = documentPath.replace(/[/\\][^/\\]+$/, "");
    if (parent && parent !== documentPath) {
      await fsApi.ensureDir(parent);
    }
  }
  const res = await swBridgeRequest(
    { action: "create_empty_assembly", documentPath },
    { userInitiated: true },
  );
  const path = String(res.assemblyPath ?? res.activeDocumentPath ?? documentPath).trim();
  return {
    ok: Boolean(res.success && path),
    path: res.success ? path : "",
    message: res.message || (res.success ? `已创建：${path}` : "创建失败"),
  };
}

/** 命名：宽度x全长种类c中心距，如 600x1500无动力c82.SLDASM */
export function buildTrialAssemblyFileName(
  widthMm: number,
  totalLengthMm: number,
  kind: ModelingConveyorKind,
  centerDistanceMm: number | string,
): string {
  const kindLabel = modelingConveyorKindLabel(kind);
  const c = String(centerDistanceMm).trim();
  return `${widthMm}x${totalLengthMm}${kindLabel}c${c}.SLDASM`;
}

export function buildTrialAssemblyPath(
  widthMm: number,
  totalLengthMm: number,
  kind: ModelingConveyorKind,
  centerDistanceMm: number | string,
): string {
  return `${getModelingWorkflowTrialsDir()}\\${buildTrialAssemblyFileName(
    widthMm,
    totalLengthMm,
    kind,
    centerDistanceMm,
  )}`;
}

export async function resolveAndPrepareFrontRearSupport(options: {
  widthMm: number;
  kind: ModelingConveyorKind;
}): Promise<ResolveFrontRearSupportResult> {
  await ensureModelingWorkflowPathsLoaded();
  const libDir = getFrontRearSupportLibDir();
  const names = await listLibSldasmFileNames(libDir);
  if (names.length === 0) {
    const resolved = resolveFrontRearSupport({
      widthMm: options.widthMm,
      kind: options.kind,
      entries: [],
      libDir,
    });
    return {
      ok: false,
      message: "无法枚举前后支撑库目录（需 Electron 或手动扫库）",
      componentPath: resolved.targetPath,
      sourcePath: "",
      exactMatch: false,
      copied: false,
      needsDimensionAdjust: false,
      sourceWidthMm: 0,
      targetWidthMm: options.widthMm,
      kind: options.kind,
    };
  }

  const entries = parseFrontRearSupportEntries(names, libDir);
  const resolved = resolveFrontRearSupport({
    widthMm: options.widthMm,
    kind: options.kind,
    entries,
    libDir,
  });
  if (!resolved.source) {
    return {
      ok: false,
      message: resolved.message,
      componentPath: "",
      sourcePath: "",
      exactMatch: false,
      copied: false,
      needsDimensionAdjust: false,
      sourceWidthMm: 0,
      targetWidthMm: options.widthMm,
      kind: options.kind,
    };
  }

  let componentPath = resolved.source.fullPath;
  let copied = false;
  if (resolved.needsCopy) {
    const api = getElectronApi();
    if (!api?.copyFile) {
      return {
        ok: false,
        message: `${resolved.message}；但当前环境无法复制文件`,
        componentPath: "",
        sourcePath: resolved.source.fullPath,
        exactMatch: false,
        copied: false,
        needsDimensionAdjust: true,
        sourceWidthMm: resolved.source.widthMm,
        targetWidthMm: options.widthMm,
        kind: options.kind,
        entry: resolved.source,
      };
    }
    const copyRes = await api.copyFile({
      sourcePath: resolved.source.fullPath,
      destPath: resolved.targetPath,
    });
    if (!copyRes.success) {
      return {
        ok: false,
        message: `复制失败：${copyRes.message || "unknown"}`,
        componentPath: "",
        sourcePath: resolved.source.fullPath,
        exactMatch: false,
        copied: false,
        needsDimensionAdjust: true,
        sourceWidthMm: resolved.source.widthMm,
        targetWidthMm: options.widthMm,
        kind: options.kind,
        entry: resolved.source,
      };
    }
    componentPath = copyRes.destPath || resolved.targetPath;
    copied = true;
  }

  return {
    ok: true,
    message: resolved.message,
    componentPath,
    sourcePath: resolved.source.fullPath,
    exactMatch: resolved.exactMatch,
    copied,
    needsDimensionAdjust: copied || !resolved.exactMatch,
    sourceWidthMm: resolved.source.widthMm,
    targetWidthMm: options.widthMm,
    kind: options.kind,
    entry: resolved.source,
  };
}

/** 将前后支撑子装配体插入到目标装配体两次（前后各一） */
export async function insertFrontRearSupportsTwice(options: {
  assemblyPath: string;
  componentPath: string;
}): Promise<{
  ok: boolean;
  message: string;
  insertedNames: string[];
}> {
  if (!isSwBridgeAvailable()) {
    return { ok: false, message: "无 SolidWorks 桥", insertedNames: [] };
  }
  const insertedNames: string[] = [];
  for (let i = 0; i < 2; i++) {
    const res = await swBridgeRequest(
      {
        action: "insert_assembly_component",
        componentPath: options.componentPath,
        assemblyPath: options.assemblyPath,
      },
      { userInitiated: true },
    );
    if (!res.success) {
      return {
        ok: false,
        message: `第 ${i + 1} 次插入失败：${res.message || "unknown"}`,
        insertedNames,
      };
    }
    const name = String(res.insertedComponentName ?? "").trim();
    if (name) insertedNames.push(name);
  }
  return {
    ok: true,
    message: `已插入 2 次：${insertedNames.join("、") || options.componentPath}`,
    insertedNames,
  };
}

export async function runInsertFrontRearSupportsStep(options: {
  assemblyPath: string;
  widthMm: number;
  kind: ModelingConveyorKind;
}): Promise<{
  ok: boolean;
  message: string;
  support: ResolveFrontRearSupportResult & { insertedNames: string[] };
}> {
  const prepared = await resolveAndPrepareFrontRearSupport({
    widthMm: options.widthMm,
    kind: options.kind,
  });
  if (!prepared.ok) {
    return {
      ok: false,
      message: prepared.message,
      support: { ...prepared, insertedNames: [] },
    };
  }

  const insertRes = await insertFrontRearSupportsTwice({
    assemblyPath: options.assemblyPath,
    componentPath: prepared.componentPath,
  });

  const dimNote = prepared.needsDimensionAdjust
    ? "；已从相邻尺寸复制，改尺寸步骤待你指示后再做"
    : "";

  return {
    ok: insertRes.ok,
    message: insertRes.ok
      ? `${prepared.message}。${insertRes.message}${dimNote}`
      : insertRes.message,
    support: { ...prepared, insertedNames: insertRes.insertedNames },
  };
}

async function listLibSldasmInDir(libDir: string): Promise<string[]> {
  const api = getElectronApi();
  if (!api?.readdir) return [];
  const res = await api.readdir(libDir, { extension: ".sldasm" });
  if (!res.success) return [];
  return (res.names ?? []).filter((s) => /\.sldasm$/i.test(s));
}

/** 从模型库准备中间杆：库精确 → 现网参考件 → 相邻库件（待改尺寸，不直接改库文件） */
export async function resolveAndPrepareMiddleRod(options: {
  widthMm: number;
  totalLengthMm: number;
  hostAssemblyPath: string;
}): Promise<ResolveMiddleRodResult> {
  const targetLengthMm = computeMiddleRodLengthMm(
    options.widthMm,
    options.totalLengthMm,
  );
  const key = `${options.widthMm}x${options.totalLengthMm}`;
  await ensureModelingWorkflowPathsLoaded();
  const middleRodLibDir = getMiddleRodLibDir();
  const names = await listLibSldasmInDir(middleRodLibDir);
  const entries = parseMiddleRodEntries(names, middleRodLibDir);
  const resolved = resolveMiddleRodSource({ targetLengthMm, entries });

  if (resolved.exactMatch && resolved.source) {
    return {
      ok: true,
      message: resolved.message,
      componentPath: resolved.source.fullPath,
      sourcePath: resolved.source.fullPath,
      exactMatch: true,
      packed: false,
      needsDimensionAdjust: false,
      targetLengthMm,
      sourceLengthMm: resolved.source.lengthMm,
    };
  }

  // 库无精确尺寸时：优先用现网已验证的同规格中间杆（不改模型库）
  const refPath = MIDDLE_ROD_REFERENCE_ASM[key];
  const api = getElectronApi();
  if (refPath) {
    const exists = api?.pathExists ? await api.pathExists(refPath) : true;
    if (exists) {
      return {
        ok: true,
        message: `库无 ${buildMiddleRodFileName(targetLengthMm)}，使用现网参考：${refPath}`,
        componentPath: refPath,
        sourcePath: resolved.source?.fullPath ?? middleRodLibDir,
        exactMatch: false,
        packed: false,
        needsDimensionAdjust: false,
        targetLengthMm,
        sourceLengthMm: resolved.source?.lengthMm ?? 0,
      };
    }
  }

  if (!resolved.source) {
    return {
      ok: false,
      message: `${resolved.message}；且无现网参考 ${key}`,
      componentPath: "",
      sourcePath: "",
      exactMatch: false,
      packed: false,
      needsDimensionAdjust: false,
      targetLengthMm,
      sourceLengthMm: 0,
    };
  }

  return {
    ok: false,
    message: `${resolved.message}；暂不自动改模型库源文件。请补库「${buildMiddleRodFileName(targetLengthMm)}」或提供现网参考路径`,
    componentPath: "",
    sourcePath: resolved.source.fullPath,
    exactMatch: false,
    packed: false,
    needsDimensionAdjust: true,
    targetLengthMm,
    sourceLengthMm: resolved.source.lengthMm,
  };
}

export async function runInsertMiddleRodStep(options: {
  assemblyPath: string;
  widthMm: number;
  totalLengthMm: number;
}): Promise<{
  ok: boolean;
  message: string;
  middleRod: ResolveMiddleRodResult & { insertedNames: string[] };
}> {
  const prepared = await resolveAndPrepareMiddleRod({
    widthMm: options.widthMm,
    totalLengthMm: options.totalLengthMm,
    hostAssemblyPath: options.assemblyPath,
  });
  if (!prepared.ok) {
    return {
      ok: false,
      message: prepared.message,
      middleRod: { ...prepared, insertedNames: [] },
    };
  }

  // 插入前确保目标总装是活动上下文
  await swBridgeRequest(
    { action: "open_document", documentPath: options.assemblyPath },
    { userInitiated: true },
  );

  const insertRes = await insertFrontRearSupportsTwice({
    assemblyPath: options.assemblyPath,
    componentPath: prepared.componentPath,
  });

  return {
    ok: insertRes.ok,
    message: insertRes.ok
      ? `${prepared.message}。${insertRes.message}`
      : insertRes.message,
    middleRod: { ...prepared, insertedNames: insertRes.insertedNames },
  };
}

export type ResolveFixedBeamResult = {
  ok: boolean;
  message: string;
  componentPath: string;
  sourcePath: string;
  copied: boolean;
  applied: boolean;
  designLengthMm: number;
  actualLengthMm: number;
  centerDistanceMm: number;
  toothKey: string;
};

async function listLibSldprtInDir(libDir: string): Promise<string[]> {
  const api = getElectronApi();
  if (!api?.readdir) return [];
  const res = await api.readdir(libDir, { extension: ".sldprt" });
  if (!res.success) return [];
  return (res.names ?? []).filter((s) => /\.sldprt$/i.test(s));
}

/**
 * 固定梁：先 calc → 试做目录没有则从库复制 → 再对副本 apply（与计算命令同一桥接实现）。
 * 绝不对模型库源路径调用 apply。
 */
export async function resolveCopyAndApplyFixedBeam(options: {
  designLengthMm: number;
  centerDistanceMm: number;
  toothKey?: string;
}): Promise<ResolveFixedBeamResult> {
  const toothKey = (options.toothKey ?? "11").trim() || "11";
  const designLengthMm = options.designLengthMm;
  const centerDistanceMm = options.centerDistanceMm;

  if (!isSwBridgeAvailable()) {
    return {
      ok: false,
      message: "无 SolidWorks 桥",
      componentPath: "",
      sourcePath: "",
      copied: false,
      applied: false,
      designLengthMm,
      actualLengthMm: 0,
      centerDistanceMm,
      toothKey,
    };
  }

  const calcRes = await swBridgeRequest(
    {
      action: "calc_fixed_beam_mount_hole_length",
      designLengthMm,
      centerDistanceMm,
    },
    { userInitiated: true },
  );
  if (!calcRes.success) {
    return {
      ok: false,
      message: calcRes.message || "固定梁长度计算失败",
      componentPath: "",
      sourcePath: "",
      copied: false,
      applied: false,
      designLengthMm,
      actualLengthMm: 0,
      centerDistanceMm,
      toothKey,
    };
  }

  const rows =
    ((calcRes as { fixedBeamMountHoleRows?: Array<Record<string, unknown>> })
      .fixedBeamMountHoleRows ?? []);
  const selected =
    rows.find((r) => String(r.toothKey ?? "") === toothKey) ?? rows[0];
  const actualLengthMm = Number(selected?.actualLengthMm ?? 0);
  if (!(actualLengthMm > 0)) {
    return {
      ok: false,
      message: "计算结果无有效 actualLengthMm",
      componentPath: "",
      sourcePath: "",
      copied: false,
      applied: false,
      designLengthMm,
      actualLengthMm: 0,
      centerDistanceMm,
      toothKey,
    };
  }

  const api = getElectronApi();
  await ensureModelingWorkflowPathsLoaded();
  const fixedBeamLibDir = getFixedBeamLibDir();
  const trialsDir = getModelingWorkflowTrialsDir();
  const names = await listLibSldprtInDir(fixedBeamLibDir);
  const entries = parseFixedBeamEntries(names, fixedBeamLibDir);
  const trialCandidate = `${trialsDir.replace(
    /[/\\]+$/,
    "",
  )}\\${buildFixedBeamFileName(actualLengthMm)}`;
  const trialExists = api?.pathExists
    ? await api.pathExists(trialCandidate)
    : false;

  const plan = planFixedBeamTrialCopy({
    targetLengthMm: actualLengthMm,
    entries,
    trialsDir,
    trialExists,
  });
  if (!plan.ok) {
    return {
      ok: false,
      message: plan.message,
      componentPath: "",
      sourcePath: "",
      copied: false,
      applied: false,
      designLengthMm,
      actualLengthMm,
      centerDistanceMm,
      toothKey,
    };
  }

  let copied = false;
  if (!plan.trialAlreadyExists) {
    if (!api?.copyFile) {
      return {
        ok: false,
        message: `${plan.message}；但当前环境无法复制文件，拒绝直接改模型库`,
        componentPath: "",
        sourcePath: plan.sourcePath,
        copied: false,
        applied: false,
        designLengthMm,
        actualLengthMm,
        centerDistanceMm,
        toothKey,
      };
    }
    const copyRes = await api.copyFile({
      sourcePath: plan.sourcePath,
      destPath: plan.trialPath,
    });
    if (!copyRes.success) {
      return {
        ok: false,
        message: `复制失败（未改模型库）：${copyRes.message || "unknown"}`,
        componentPath: "",
        sourcePath: plan.sourcePath,
        copied: false,
        applied: false,
        designLengthMm,
        actualLengthMm,
        centerDistanceMm,
        toothKey,
      };
    }
    copied = true;
  }

  // 二次确认：只允许对试做路径 apply
  const applyPath = (plan.trialPath || "").trim();
  const libNorm = fixedBeamLibDir.replace(/[/\\]+$/, "").toLowerCase();
  if (
    !applyPath ||
    applyPath.toLowerCase().startsWith(libNorm + "\\") ||
    applyPath.toLowerCase().startsWith(libNorm + "/")
  ) {
    return {
      ok: false,
      message: "安全中止：拒绝直接修改模型库中的固定梁",
      componentPath: "",
      sourcePath: plan.sourcePath,
      copied,
      applied: false,
      designLengthMm,
      actualLengthMm,
      centerDistanceMm,
      toothKey,
    };
  }

  const applyRes = await swBridgeRequest(
    {
      action: "apply_fixed_beam_equations",
      documentPath: applyPath,
      designLengthMm,
      centerDistanceMm,
      toothKey,
    },
    { userInitiated: true },
  );
  if (!applyRes.success) {
    return {
      ok: false,
      message: `${plan.message}；已${copied ? "复制" : "定位副本"}但改尺寸失败：${
        applyRes.message || "unknown"
      }`,
      componentPath: applyPath,
      sourcePath: plan.sourcePath,
      copied,
      applied: false,
      designLengthMm,
      actualLengthMm,
      centerDistanceMm,
      toothKey,
    };
  }

  return {
    ok: true,
    message: `${plan.message}；apply_fixed_beam_equations 成功（实际长 ${actualLengthMm} mm，齿型 ${toothKey}）`,
    componentPath: applyPath,
    sourcePath: plan.sourcePath,
    copied,
    applied: true,
    designLengthMm,
    actualLengthMm,
    centerDistanceMm,
    toothKey,
  };
}

export async function runInsertFixedBeamStep(options: {
  assemblyPath: string;
  designLengthMm: number;
  centerDistanceMm: number;
  toothKey?: string;
}): Promise<{
  ok: boolean;
  message: string;
  fixedBeam: ResolveFixedBeamResult & { insertedNames: string[] };
}> {
  const prepared = await resolveCopyAndApplyFixedBeam({
    designLengthMm: options.designLengthMm,
    centerDistanceMm: options.centerDistanceMm,
    toothKey: options.toothKey,
  });
  if (!prepared.ok) {
    return {
      ok: false,
      message: prepared.message,
      fixedBeam: { ...prepared, insertedNames: [] },
    };
  }

  await swBridgeRequest(
    { action: "open_document", documentPath: options.assemblyPath },
    { userInitiated: true },
  );

  const insertRes = await insertFrontRearSupportsTwice({
    assemblyPath: options.assemblyPath,
    componentPath: prepared.componentPath,
  });

  return {
    ok: insertRes.ok,
    message: insertRes.ok
      ? `${prepared.message}。${insertRes.message}`
      : `${prepared.message}；插入失败：${insertRes.message}`,
    fixedBeam: { ...prepared, insertedNames: insertRes.insertedNames },
  };
}

/** 确保存在建模工作流配合模板并选中，返回 templateId */
export async function ensureModelingMateTemplate(): Promise<{
  ok: boolean;
  templateId: string;
  templateName: string;
  message: string;
}> {
  if (!isSwBridgeAvailable()) {
    return {
      ok: false,
      templateId: "",
      templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
      message: "无 SolidWorks 桥",
    };
  }

  const listRes = await swBridgeRequest(
    { action: BRIDGE_ACTION_LIST_MATE_ANNOTATION_TEMPLATES },
    { userInitiated: true },
  );
  const rows = listRes.mateTemplateRows ?? [];
  const exact = rows.find(
    (r) =>
      String(r.templateName ?? "").trim() === MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
  );
  if (exact?.id) {
    await swBridgeRequest(
      {
        action: BRIDGE_ACTION_SELECT_MATE_ANNOTATION_TEMPLATE,
        templateId: exact.id,
      },
      { userInitiated: true },
    );
    return {
      ok: true,
      templateId: exact.id,
      templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
      message: `已选中配合模板：${MODELING_WORKFLOW_MATE_TEMPLATE_NAME}`,
    };
  }

  // 兼容旧模板名「…前后支撑中间杆」→ 重命名并复用（已含固定梁配合）
  const legacy = rows.find(
    (r) =>
      String(r.templateName ?? "").trim() === "建模工作流-前后支撑中间杆",
  );
  if (legacy?.id) {
    const renameLegacy = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_RENAME_MATE_ANNOTATION_TEMPLATE,
        templateId: legacy.id,
        templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
      },
      { userInitiated: true },
    );
    await swBridgeRequest(
      {
        action: BRIDGE_ACTION_SELECT_MATE_ANNOTATION_TEMPLATE,
        templateId: legacy.id,
      },
      { userInitiated: true },
    );
    return {
      ok: true,
      templateId: legacy.id,
      templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
      message: renameLegacy.success
        ? `已将旧模板重命名为：${MODELING_WORKFLOW_MATE_TEMPLATE_NAME}`
        : `已选中旧模板（重命名失败仍可继续）：${legacy.id}`,
    };
  }

  // 若仅有一个空模板，重命名复用，避免堆积空壳
  const emptyOnly =
    rows.length === 1 && Number(rows[0]?.mateCount ?? 0) === 0 ? rows[0] : null;
  if (emptyOnly?.id) {
    const renameRes = await swBridgeRequest(
      {
        action: BRIDGE_ACTION_RENAME_MATE_ANNOTATION_TEMPLATE,
        templateId: emptyOnly.id,
        templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
      },
      { userInitiated: true },
    );
    if (renameRes.success) {
      await swBridgeRequest(
        {
          action: BRIDGE_ACTION_SELECT_MATE_ANNOTATION_TEMPLATE,
          templateId: emptyOnly.id,
        },
        { userInitiated: true },
      );
      return {
        ok: true,
        templateId: emptyOnly.id,
        templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
        message: `已将空模板重命名为：${MODELING_WORKFLOW_MATE_TEMPLATE_NAME}`,
      };
    }
  }

  const createRes = await swBridgeRequest(
    {
      action: BRIDGE_ACTION_CREATE_MATE_ANNOTATION_TEMPLATE,
      templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
    },
    { userInitiated: true },
  );
  const templateId = String(createRes.templateId ?? createRes.selectedTemplateId ?? "").trim();
  if (!createRes.success || !templateId) {
    return {
      ok: false,
      templateId: "",
      templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
      message: createRes.message || "创建配合模板失败",
    };
  }
  return {
    ok: true,
    templateId,
    templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
    message: `已创建配合模板：${MODELING_WORKFLOW_MATE_TEMPLATE_NAME}`,
  };
}

/** 无选中时采集活动装配体根级全部配合，写入建模工作流模板 */
export async function captureAllMatesForModelingWorkflow(options?: {
  assemblyPath?: string;
  templateId?: string;
}): Promise<{
  ok: boolean;
  templateId: string;
  mateCount: number;
  message: string;
  mateNames: string[];
}> {
  const ensured = options?.templateId
    ? {
        ok: true as const,
        templateId: options.templateId,
        templateName: MODELING_WORKFLOW_MATE_TEMPLATE_NAME,
        message: "",
      }
    : await ensureModelingMateTemplate();
  if (!ensured.ok || !ensured.templateId) {
    return {
      ok: false,
      templateId: "",
      mateCount: 0,
      message: ensured.message,
      mateNames: [],
    };
  }

  if (options?.assemblyPath) {
    await swBridgeRequest(
      { action: "open_document", documentPath: options.assemblyPath },
      { userInitiated: true },
    );
  }

  const regRes = await swBridgeRequest(
    {
      action: "register_mate_annotations",
      templateId: ensured.templateId,
      ...(options?.assemblyPath ? { assemblyPath: options.assemblyPath } : {}),
    },
    { userInitiated: true },
  );
  if (!regRes.success) {
    return {
      ok: false,
      templateId: ensured.templateId,
      mateCount: 0,
      message: regRes.message || "标注配合失败",
      mateNames: [],
    };
  }

  const readRes = await swBridgeRequest(
    {
      action: BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
      templateId: ensured.templateId,
    },
    { userInitiated: true },
  );
  const mates = readRes.registeredMateRows ?? [];
  const mateNames = mates
    .map((m) => String(m.mateName ?? "").trim())
    .filter(Boolean);

  return {
    ok: mates.length > 0,
    templateId: ensured.templateId,
    mateCount: mates.length,
    mateNames,
    message:
      mates.length > 0
        ? `已采集 ${mates.length} 个配合到「${MODELING_WORKFLOW_MATE_TEMPLATE_NAME}」`
        : readRes.message ||
          "采集后模板仍为空（装配体可能尚无配合，或要素几何采集失败）",
  };
}

/** 按建模工作流配合模板在当前装配体重建配合（面 WL / 边点点云） */
export async function runRestoreMatesStep(options: {
  assemblyPath: string;
  templateId?: string;
}): Promise<{
  ok: boolean;
  message: string;
  templateId: string;
  mateCount: number;
}> {
  if (!isSwBridgeAvailable()) {
    return { ok: false, message: "无 SolidWorks 桥", templateId: "", mateCount: 0 };
  }

  let templateId = (options.templateId ?? "").trim();
  if (!templateId) {
    const ensured = await ensureModelingMateTemplate();
    if (!ensured.ok) {
      return {
        ok: false,
        message: ensured.message,
        templateId: "",
        mateCount: 0,
      };
    }
    templateId = ensured.templateId;
  }

  const readRes = await swBridgeRequest(
    {
      action: BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST,
      templateId,
    },
    { userInitiated: true },
  );
  const mateCount = (readRes.registeredMateRows ?? []).length;
  if (mateCount === 0) {
    return {
      ok: false,
      templateId,
      mateCount: 0,
      message:
        readRes.message ||
        `配合模板「${MODELING_WORKFLOW_MATE_TEMPLATE_NAME}」为空，请先在源装配体执行标注配合`,
    };
  }

  await swBridgeRequest(
    { action: "open_document", documentPath: options.assemblyPath },
    { userInitiated: true },
  );

  const restoreRes = await swBridgeRequest(
    {
      action: "restore_mate_annotations",
      templateId,
      assemblyPath: options.assemblyPath,
    },
    { userInitiated: true },
  );

  return {
    ok: Boolean(restoreRes.success),
    templateId,
    mateCount,
    message: restoreRes.success
      ? `已按模板重建配合（模板内 ${mateCount} 条）`
      : restoreRes.message || "重建配合失败",
  };
}
