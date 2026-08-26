import { getElectronApi } from "./electronApi";
import { writeAppCache, readAppCache } from "./appLocalCache";
import {
  ensureModelingWorkflowPathsLoaded,
  getModelingWorkflowStatePath,
} from "./modelingWorkflowConfig";
import { MODELING_WORKFLOW_APP_CACHE_KEY } from "./modelingWorkflowPaths";
import type {
  ModelingStepRuntime,
  ModelingWorkflowInputs,
} from "./modelingWorkflowTypes";

export type ModelingWorkflowLogEntry = {
  at: string;
  level: "info" | "warn" | "error";
  message: string;
};

export type ModelingWorkflowPersistedState = {
  updatedAt: string;
  started: boolean;
  inputs: ModelingWorkflowInputs;
  assemblyPath: string;
  steps: ModelingStepRuntime[];
  hint: string;
  /** 前后支撑解析 / 插入详情 */
  support?: {
    componentPath?: string;
    sourcePath?: string;
    exactMatch?: boolean;
    copied?: boolean;
    needsDimensionAdjust?: boolean;
    insertedNames?: string[];
  };
  /** 装配中间杆解析 / 插入详情 */
  middleRod?: {
    componentPath?: string;
    sourcePath?: string;
    exactMatch?: boolean;
    packed?: boolean;
    targetLengthMm?: number;
    insertedNames?: string[];
  };
  /** 配合模板（采集/重建） */
  mates?: {
    templateId?: string;
    templateName?: string;
    mateCount?: number;
    mateNames?: string[];
  };
  /** 固定梁：复制到试做目录后再 apply / 插入 */
  fixedBeam?: {
    componentPath?: string;
    sourcePath?: string;
    copied?: boolean;
    applied?: boolean;
    designLengthMm?: number;
    actualLengthMm?: number;
    toothKey?: string;
    insertedNames?: string[];
  };
  logs: ModelingWorkflowLogEntry[];
};

const MAX_LOGS = 80;

export function createEmptyPersistedState(
  inputs?: ModelingWorkflowInputs,
): ModelingWorkflowPersistedState {
  return {
    updatedAt: new Date().toISOString(),
    started: false,
    inputs: inputs ?? {
      widthMm: "",
      totalLengthMm: "",
      centerDistanceMm: "",
      kind: "unpowered",
    },
    assemblyPath: "",
    steps: [],
    hint: "填写参数后开始工作流",
    logs: [],
  };
}

/** 兼容旧 state：曾把宽度误存在 centerDistanceMm */
function normalizeLoadedInputs(raw: Partial<ModelingWorkflowInputs>): ModelingWorkflowInputs {
  const legacy = raw as Record<string, unknown>;
  const hasWidthField = Object.prototype.hasOwnProperty.call(legacy, "widthMm");
  if (hasWidthField) {
    return {
      widthMm: String(legacy.widthMm ?? "").trim(),
      totalLengthMm: String(legacy.totalLengthMm ?? "").trim(),
      centerDistanceMm: String(legacy.centerDistanceMm ?? "").trim(),
      kind: (legacy.kind as ModelingWorkflowInputs["kind"]) || "unpowered",
    };
  }
  // 旧版：centerDistanceMm 实际是宽度，中心距未知
  return {
    widthMm: String(legacy.centerDistanceMm ?? "").trim(),
    totalLengthMm: String(legacy.totalLengthMm ?? "").trim(),
    centerDistanceMm: "",
    kind: (legacy.kind as ModelingWorkflowInputs["kind"]) || "unpowered",
  };
}

export async function loadModelingWorkflowState(): Promise<ModelingWorkflowPersistedState | null> {
  await ensureModelingWorkflowPathsLoaded();
  const api = getElectronApi();
  let parsed: ModelingWorkflowPersistedState | null = null;
  if (api?.readTextFile) {
    try {
      const raw = await api.readTextFile(getModelingWorkflowStatePath());
      if (raw?.trim()) {
        parsed = JSON.parse(raw) as ModelingWorkflowPersistedState;
      }
    } catch {
      /* 文件不存在时走 cache */
    }
  }
  if (!parsed) {
    const cached = await readAppCache(MODELING_WORKFLOW_APP_CACHE_KEY);
    if (!cached?.trim()) return null;
    try {
      parsed = JSON.parse(cached) as ModelingWorkflowPersistedState;
    } catch {
      return null;
    }
  }
  if (!parsed) return null;
  return {
    ...parsed,
    inputs: normalizeLoadedInputs(parsed.inputs ?? {}),
  };
}

export async function saveModelingWorkflowState(
  state: ModelingWorkflowPersistedState,
): Promise<void> {
  await ensureModelingWorkflowPathsLoaded();
  const payload: ModelingWorkflowPersistedState = {
    ...state,
    updatedAt: new Date().toISOString(),
    logs: (state.logs ?? []).slice(-MAX_LOGS),
  };
  const text = JSON.stringify(payload, null, 2);
  await writeAppCache(MODELING_WORKFLOW_APP_CACHE_KEY, text);

  const api = getElectronApi();
  if (api?.writeTextFile) {
    try {
      await api.writeTextFile(getModelingWorkflowStatePath(), text);
    } catch {
      /* 至少 cache 已写；writeTextFile 内部会 ensureParentDir */
    }
  }
}

export function appendWorkflowLog(
  state: ModelingWorkflowPersistedState,
  level: ModelingWorkflowLogEntry["level"],
  message: string,
): ModelingWorkflowPersistedState {
  return {
    ...state,
    logs: [
      ...(state.logs ?? []),
      { at: new Date().toISOString(), level, message },
    ].slice(-MAX_LOGS),
  };
}
