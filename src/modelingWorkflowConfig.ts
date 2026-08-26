import { getElectronFsApi } from "./modelingWorkflowElectronFs";
import { readAppCache, writeAppCache } from "./appLocalCache";
import {
  FIXED_BEAM_LIB_DIR,
  FRONT_REAR_SUPPORT_LIB_DIR,
  MIDDLE_ROD_LIB_DIR,
  MODELING_WORKFLOW_STATE_PATH,
  MODELING_WORKFLOW_TRIALS_DIR,
} from "./modelingWorkflowPaths";

export const MODELING_WORKFLOW_PATHS_CACHE_KEY = "modeling-workflow-paths-v1";

export const MODELING_WORKFLOW_SOURCE_MANIFEST_NAME =
  "modeling-workflow-source.json";

/** 打包后的扁平目录名（拷到另一台电脑后只需设置这一层为原模型地址） */
export const PACKED_SOURCE_SUBDIRS = {
  frontRearSupport: "前后支撑",
  middleRod: "装配中间杆",
  fixedBeam: "固定梁",
} as const;

const DEFAULT_SOURCE_ROOT = "E:\\cqh-图纸\\设计模型库";
const DEFAULT_WORKSPACE_DIR = "E:\\my_data\\modeling_workflow";

const DESIGN_LIB_REL = {
  frontRearSupport: "底座\\800前后支撑\\800前后支撑x750",
  middleRod: "底座\\装配中间杆",
  fixedBeam: "固定梁",
} as const;

export function joinWinPath(...parts: string[]): string {
  return parts
    .map((p) => String(p ?? "").replace(/[/\\]+$/, "").trim())
    .filter(Boolean)
    .join("\\");
}

export type ModelingWorkflowSourceLayout = "packed" | "designLib";

export type ModelingWorkflowPathSettings = {
  /** 原模型根：打包目录，或本机「设计模型库」 */
  sourceRoot: string;
  layout: ModelingWorkflowSourceLayout;
  /** 试做装配体 + state.json 所在目录 */
  workspaceDir: string;
};

export type ModelingWorkflowResolvedPaths = {
  sourceRoot: string;
  layout: ModelingWorkflowSourceLayout;
  workspaceDir: string;
  frontRearSupportLibDir: string;
  middleRodLibDir: string;
  fixedBeamLibDir: string;
  trialsDir: string;
  statePath: string;
  usingDefaults: boolean;
};

export type ModelingWorkflowSourceManifest = {
  kind: "modeling-workflow-source";
  version: 1;
  packedAt: string;
  dirs: {
    frontRearSupport: string;
    middleRod: string;
    fixedBeam: string;
  };
};

const EMPTY_SETTINGS: ModelingWorkflowPathSettings = {
  sourceRoot: "",
  layout: "designLib",
  workspaceDir: "",
};

let loaded = false;
let settings: ModelingWorkflowPathSettings = { ...EMPTY_SETTINGS };

function trimDir(p: string): string {
  return String(p ?? "").replace(/[/\\]+$/, "").trim();
}

export function getDefaultModelingWorkflowPathSettings(): ModelingWorkflowPathSettings {
  return {
    sourceRoot: DEFAULT_SOURCE_ROOT,
    layout: "designLib",
    workspaceDir: DEFAULT_WORKSPACE_DIR,
  };
}

export function resolveModelingWorkflowPaths(
  raw: Partial<ModelingWorkflowPathSettings> = settings,
): ModelingWorkflowResolvedPaths {
  const defaults = getDefaultModelingWorkflowPathSettings();
  const sourceRoot = trimDir(raw.sourceRoot || "") || defaults.sourceRoot;
  const workspaceDir =
    trimDir(raw.workspaceDir || "") || defaults.workspaceDir;
  const layout: ModelingWorkflowSourceLayout =
    raw.layout === "packed" ? "packed" : "designLib";
  const usingDefaults =
    sourceRoot.toLowerCase() === defaults.sourceRoot.toLowerCase() &&
    workspaceDir.toLowerCase() === defaults.workspaceDir.toLowerCase() &&
    layout === "designLib";

  if (usingDefaults) {
    return {
      sourceRoot: DEFAULT_SOURCE_ROOT,
      layout: "designLib",
      workspaceDir: DEFAULT_WORKSPACE_DIR,
      frontRearSupportLibDir: FRONT_REAR_SUPPORT_LIB_DIR,
      middleRodLibDir: MIDDLE_ROD_LIB_DIR,
      fixedBeamLibDir: FIXED_BEAM_LIB_DIR,
      trialsDir: MODELING_WORKFLOW_TRIALS_DIR,
      statePath: MODELING_WORKFLOW_STATE_PATH,
      usingDefaults: true,
    };
  }

  const frontRearSupportLibDir =
    layout === "packed"
      ? joinWinPath(sourceRoot, PACKED_SOURCE_SUBDIRS.frontRearSupport)
      : joinWinPath(sourceRoot, DESIGN_LIB_REL.frontRearSupport);
  const middleRodLibDir =
    layout === "packed"
      ? joinWinPath(sourceRoot, PACKED_SOURCE_SUBDIRS.middleRod)
      : joinWinPath(sourceRoot, DESIGN_LIB_REL.middleRod);
  const fixedBeamLibDir =
    layout === "packed"
      ? joinWinPath(sourceRoot, PACKED_SOURCE_SUBDIRS.fixedBeam)
      : joinWinPath(sourceRoot, DESIGN_LIB_REL.fixedBeam);

  return {
    sourceRoot,
    layout,
    workspaceDir,
    frontRearSupportLibDir,
    middleRodLibDir,
    fixedBeamLibDir,
    trialsDir: joinWinPath(workspaceDir, "trials"),
    statePath: joinWinPath(workspaceDir, "state.json"),
    usingDefaults: false,
  };
}

export function getModelingWorkflowPathSettings(): ModelingWorkflowPathSettings {
  return { ...settings };
}

export function getResolvedModelingWorkflowPaths(): ModelingWorkflowResolvedPaths {
  return resolveModelingWorkflowPaths(settings);
}

export function getFrontRearSupportLibDir(): string {
  return getResolvedModelingWorkflowPaths().frontRearSupportLibDir;
}

export function getMiddleRodLibDir(): string {
  return getResolvedModelingWorkflowPaths().middleRodLibDir;
}

export function getFixedBeamLibDir(): string {
  return getResolvedModelingWorkflowPaths().fixedBeamLibDir;
}

export function getModelingWorkflowTrialsDir(): string {
  return getResolvedModelingWorkflowPaths().trialsDir;
}

export function getModelingWorkflowStatePath(): string {
  return getResolvedModelingWorkflowPaths().statePath;
}

export function getModelingWorkflowWorkspaceDir(): string {
  return getResolvedModelingWorkflowPaths().workspaceDir;
}

export function getModelingWorkflowSourceRoot(): string {
  return getResolvedModelingWorkflowPaths().sourceRoot;
}

function normalizeLoadedSettings(
  raw: Partial<ModelingWorkflowPathSettings> | null,
): ModelingWorkflowPathSettings {
  if (!raw) return { ...EMPTY_SETTINGS };
  return {
    sourceRoot: trimDir(String(raw.sourceRoot ?? "")),
    layout: raw.layout === "packed" ? "packed" : "designLib",
    workspaceDir: trimDir(String(raw.workspaceDir ?? "")),
  };
}

export async function loadModelingWorkflowPathSettings(): Promise<ModelingWorkflowResolvedPaths> {
  const cached = await readAppCache(MODELING_WORKFLOW_PATHS_CACHE_KEY);
  if (cached?.trim()) {
    try {
      settings = normalizeLoadedSettings(
        JSON.parse(cached) as Partial<ModelingWorkflowPathSettings>,
      );
    } catch {
      settings = { ...EMPTY_SETTINGS };
    }
  } else {
    settings = { ...EMPTY_SETTINGS };
  }
  loaded = true;
  return getResolvedModelingWorkflowPaths();
}

export async function saveModelingWorkflowPathSettings(
  next: Partial<ModelingWorkflowPathSettings>,
): Promise<ModelingWorkflowResolvedPaths> {
  settings = {
    ...settings,
    ...next,
    sourceRoot:
      next.sourceRoot != null ? trimDir(next.sourceRoot) : settings.sourceRoot,
    workspaceDir:
      next.workspaceDir != null
        ? trimDir(next.workspaceDir)
        : settings.workspaceDir,
    layout: next.layout ?? settings.layout,
  };
  loaded = true;
  await writeAppCache(
    MODELING_WORKFLOW_PATHS_CACHE_KEY,
    JSON.stringify(settings, null, 2),
  );
  const api = getElectronFsApi();
  const resolved = getResolvedModelingWorkflowPaths();
  if (api?.ensureDir) {
    try {
      await api.ensureDir(resolved.workspaceDir);
      await api.ensureDir(resolved.trialsDir);
    } catch {
      /* 选目录后尽量建好工作区；失败不阻断保存 */
    }
  }
  return resolved;
}

export async function resetModelingWorkflowPathSettings(): Promise<ModelingWorkflowResolvedPaths> {
  return saveModelingWorkflowPathSettings({
    ...EMPTY_SETTINGS,
    layout: "designLib",
  });
}

export async function ensureModelingWorkflowPathsLoaded(): Promise<ModelingWorkflowResolvedPaths> {
  if (loaded) return getResolvedModelingWorkflowPaths();
  return loadModelingWorkflowPathSettings();
}

export async function inferSourceLayout(
  sourceRoot: string,
): Promise<ModelingWorkflowSourceLayout> {
  const root = trimDir(sourceRoot);
  if (!root) return "designLib";
  const api = getElectronFsApi();
  if (!api?.pathExists) return "designLib";
  const marker = joinWinPath(root, MODELING_WORKFLOW_SOURCE_MANIFEST_NAME);
  const packedSupport = joinWinPath(
    root,
    PACKED_SOURCE_SUBDIRS.frontRearSupport,
  );
  if ((await api.pathExists(marker)) || (await api.pathExists(packedSupport))) {
    return "packed";
  }
  return "designLib";
}

export async function probeSourceLibDirs(
  resolved: ModelingWorkflowResolvedPaths = getResolvedModelingWorkflowPaths(),
): Promise<{
  frontRearSupport: boolean;
  middleRod: boolean;
  fixedBeam: boolean;
} | null> {
  const api = getElectronFsApi();
  if (!api?.pathExists) {
    return null;
  }
  const [frontRearSupport, middleRod, fixedBeam] = await Promise.all([
    api.pathExists(resolved.frontRearSupportLibDir),
    api.pathExists(resolved.middleRodLibDir),
    api.pathExists(resolved.fixedBeamLibDir),
  ]);
  return { frontRearSupport, middleRod, fixedBeam };
}
