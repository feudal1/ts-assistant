import { getFrontRearSupportLibDir } from "./modelingWorkflowConfig";
import { FRONT_REAR_SUPPORT_HEIGHT_MM } from "./modelingWorkflowPaths";
import {
  modelingConveyorKindLabel,
  type ModelingConveyorKind,
} from "./modelingWorkflowTypes";

export type FrontRearSupportEntry = {
  fileName: string;
  fullPath: string;
  /** 文件名首位数字：宽度 */
  widthMm: number;
  kind: ModelingConveyorKind;
  heightMm: number;
  /** 如 -斜滚筒、带洞 等后缀 */
  suffix: string;
};

export type ResolveFrontRearSupportResult = {
  ok: boolean;
  message: string;
  /** 最终用于插入的路径（可能是复制后的新文件） */
  componentPath: string;
  sourcePath: string;
  exactMatch: boolean;
  copied: boolean;
  /** 从相邻尺寸复制后，尺寸改写待后续指示 */
  needsDimensionAdjust: boolean;
  sourceWidthMm: number;
  targetWidthMm: number;
  kind: ModelingConveyorKind;
  entry?: FrontRearSupportEntry;
};

const KIND_BY_LABEL: Record<string, ModelingConveyorKind> = {
  无动力: "unpowered",
  动力: "powered",
  顶升: "lift",
};

const NAME_RE = /^(\d+)(无动力|动力|顶升)前后支撑h(\d+)(.*)$/i;

export function parseFrontRearSupportFileName(
  fileName: string,
): Omit<FrontRearSupportEntry, "fullPath"> | null {
  const base = fileName.replace(/\.sldasm$/i, "");
  const m = NAME_RE.exec(base);
  if (!m) return null;
  const kind = KIND_BY_LABEL[m[2]];
  if (!kind) return null;
  return {
    fileName,
    widthMm: Number(m[1]),
    kind,
    heightMm: Number(m[3]),
    suffix: (m[4] ?? "").trim(),
  };
}

export function buildFrontRearSupportFileName(
  widthMm: number,
  kind: ModelingConveyorKind,
  heightMm: number = FRONT_REAR_SUPPORT_HEIGHT_MM,
  suffix = "",
): string {
  return `${widthMm}${modelingConveyorKindLabel(kind)}前后支撑h${heightMm}${suffix}.SLDASM`;
}

export function parseFrontRearSupportEntries(
  fileNames: string[],
  libDir: string = getFrontRearSupportLibDir(),
): FrontRearSupportEntry[] {
  const entries: FrontRearSupportEntry[] = [];
  for (const fileName of fileNames) {
    if (!/\.sldasm$/i.test(fileName)) continue;
    const parsed = parseFrontRearSupportFileName(fileName);
    if (!parsed) continue;
    entries.push({
      ...parsed,
      fullPath: `${libDir.replace(/[/\\]+$/, "")}\\${fileName}`,
    });
  }
  return entries;
}

/** 优先无后缀；同宽度同种类取最短文件名 */
function pickPreferred(
  candidates: FrontRearSupportEntry[],
): FrontRearSupportEntry | null {
  if (candidates.length === 0) return null;
  const scored = [...candidates].sort((a, b) => {
    const as = a.suffix ? 1 : 0;
    const bs = b.suffix ? 1 : 0;
    if (as !== bs) return as - bs;
    return a.fileName.length - b.fileName.length;
  });
  return scored[0] ?? null;
}

/**
 * 按宽度 + 种类匹配库内装配体；无精确宽度则取同种类相邻宽度。
 * 不负责复制文件——由调用方根据 copied 目标路径执行复制。
 */
export function resolveFrontRearSupport(options: {
  widthMm: number;
  kind: ModelingConveyorKind;
  entries: FrontRearSupportEntry[];
  heightMm?: number;
  libDir?: string;
}): {
  source: FrontRearSupportEntry | null;
  exactMatch: boolean;
  targetFileName: string;
  targetPath: string;
  needsCopy: boolean;
  message: string;
} {
  const heightMm = options.heightMm ?? FRONT_REAR_SUPPORT_HEIGHT_MM;
  const libDir = (options.libDir ?? getFrontRearSupportLibDir()).replace(
    /[/\\]+$/,
    "",
  );
  const targetFileName = buildFrontRearSupportFileName(
    options.widthMm,
    options.kind,
    heightMm,
  );
  const targetPath = `${libDir}\\${targetFileName}`;

  const sameKind = options.entries.filter(
    (e) => e.kind === options.kind && e.heightMm === heightMm,
  );
  if (sameKind.length === 0) {
    return {
      source: null,
      exactMatch: false,
      targetFileName,
      targetPath,
      needsCopy: false,
      message: `库中没有种类「${modelingConveyorKindLabel(options.kind)}」h${heightMm} 的前后支撑`,
    };
  }

  const exact = pickPreferred(
    sameKind.filter((e) => e.widthMm === options.widthMm),
  );
  if (exact) {
    return {
      source: exact,
      exactMatch: true,
      targetFileName: exact.fileName,
      targetPath: exact.fullPath,
      needsCopy: false,
      message: `精确匹配：${exact.fileName}`,
    };
  }

  const nearest = [...sameKind].sort(
    (a, b) =>
      Math.abs(a.widthMm - options.widthMm) -
        Math.abs(b.widthMm - options.widthMm) ||
      a.widthMm - b.widthMm,
  )[0];
  const preferred = pickPreferred(
    sameKind.filter((e) => e.widthMm === nearest.widthMm),
  );
  if (!preferred) {
    return {
      source: null,
      exactMatch: false,
      targetFileName,
      targetPath,
      needsCopy: false,
      message: "未找到可用的相邻宽度源文件",
    };
  }

  return {
    source: preferred,
    exactMatch: false,
    targetFileName,
    targetPath,
    needsCopy: true,
    message: `无 ${options.widthMm} 宽度，将从相邻 ${preferred.widthMm} 复制为 ${targetFileName}（尺寸改写待指示）`,
  };
}
