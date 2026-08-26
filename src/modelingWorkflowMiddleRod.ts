import { getMiddleRodLibDir } from "./modelingWorkflowConfig";

export type MiddleRodEntry = {
  fileName: string;
  fullPath: string;
  lengthMm: number;
};

export type ResolveMiddleRodResult = {
  ok: boolean;
  message: string;
  componentPath: string;
  sourcePath: string;
  exactMatch: boolean;
  packed: boolean;
  needsDimensionAdjust: boolean;
  targetLengthMm: number;
  sourceLengthMm: number;
};

const NAME_RE = /^装配中间杆(\d+(?:\.\d+)?)$/i;

/** 现网动力线对齐表（宽x全长 → 中间杆长） */
const MIDDLE_ROD_LENGTH_TABLE: Record<string, number> = {
  "600x800": 597.5,
  "600x1000": 593.5,
  "600x1200": 597.5,
  "600x1500": 1076.5,
  "600x1710": 1262,
  "600x2000": 1441.5,
  "800x1000": 597.5,
  "800x1200": 597.5,
  "800x1500": 1076.5,
  "800x1700": 1260.5,
  "1000x1000": 597.5,
  "1000x1500": 1070.5,
};

/**
 * 计算目标中间杆长度。
 * 优先查表；否则短机（全长≤1200）近似按宽度侧，长机按 600x1500 扣减推算。
 */
export function computeMiddleRodLengthMm(
  widthMm: number,
  totalLengthMm: number,
): number {
  const key = `${widthMm}x${totalLengthMm}`;
  if (MIDDLE_ROD_LENGTH_TABLE[key] != null) {
    return MIDDLE_ROD_LENGTH_TABLE[key];
  }
  if (totalLengthMm <= 1200) {
    return Math.round((widthMm - 2.5) * 10) / 10;
  }
  return Math.round((totalLengthMm - 423.5) * 10) / 10;
}

/**
 * 现网滚筒输送参考件（库内无精确长度时优先复用，避免改坏模型库源文件）。
 * 键：宽x全长
 */
export const MIDDLE_ROD_REFERENCE_ASM: Record<string, string> = {
  "600x1500":
    "E:\\cqh-图纸\\流水线-汇总\\滚筒输送\\动力600x1500\\动力600x1500x750\\装配中间杆1076.5.SLDASM",
  "600x1000":
    "E:\\cqh-图纸\\流水线-汇总\\滚筒输送\\动力600x1000\\动力600x1000x750\\592装配中间杆\\593.5装配中间杆.SLDASM",
  "800x1500":
    "E:\\cqh-图纸\\流水线-汇总\\滚筒输送\\动力800x1500\\动力800x1500\\装配中间杆\\装配中间杆1076.5.SLDASM",
  "800x1700":
    "E:\\cqh-图纸\\流水线-汇总\\滚筒输送\\动力800x1700\\动力800x1700x750\\装配中间杆\\装配中间杆1260.5.SLDASM",
};

export function buildMiddleRodFileName(lengthMm: number): string {
  const n = Number.isInteger(lengthMm) ? String(lengthMm) : String(lengthMm);
  return `装配中间杆${n}.SLDASM`;
}

export function parseMiddleRodFileName(
  fileName: string,
): Omit<MiddleRodEntry, "fullPath"> | null {
  const base = fileName.replace(/\.sldasm$/i, "");
  const m = NAME_RE.exec(base);
  if (!m) return null;
  return { fileName, lengthMm: Number(m[1]) };
}

export function parseMiddleRodEntries(
  fileNames: string[],
  libDir: string = getMiddleRodLibDir(),
): MiddleRodEntry[] {
  const entries: MiddleRodEntry[] = [];
  for (const fileName of fileNames) {
    if (!/\.sldasm$/i.test(fileName)) continue;
    const parsed = parseMiddleRodFileName(fileName);
    if (!parsed) continue;
    entries.push({
      ...parsed,
      fullPath: `${libDir.replace(/[/\\]+$/, "")}\\${fileName}`,
    });
  }
  return entries;
}

export function resolveMiddleRodSource(options: {
  targetLengthMm: number;
  entries: MiddleRodEntry[];
}): {
  source: MiddleRodEntry | null;
  exactMatch: boolean;
  message: string;
} {
  if (options.entries.length === 0) {
    return { source: null, exactMatch: false, message: "中间杆库为空" };
  }
  const exact = options.entries.find(
    (e) => Math.abs(e.lengthMm - options.targetLengthMm) < 0.05,
  );
  if (exact) {
    return {
      source: exact,
      exactMatch: true,
      message: `精确匹配：${exact.fileName}`,
    };
  }
  const nearest = [...options.entries].sort(
    (a, b) =>
      Math.abs(a.lengthMm - options.targetLengthMm) -
        Math.abs(b.lengthMm - options.targetLengthMm) ||
      a.lengthMm - b.lengthMm,
  )[0];
  return {
    source: nearest,
    exactMatch: false,
    message: `无 ${options.targetLengthMm}，将从相邻 ${nearest.lengthMm} 打包并改「装配管长」`,
  };
}
