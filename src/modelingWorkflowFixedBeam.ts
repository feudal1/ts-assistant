import { getFixedBeamLibDir } from "./modelingWorkflowConfig";

export type FixedBeamEntry = {
  fileName: string;
  fullPath: string;
  /** 文件名中的长度标记，如 滚筒固定梁1995 → 1995 */
  lengthMm: number;
};

export type ResolveFixedBeamPreparePlan = {
  ok: boolean;
  message: string;
  /** 库中选作模板的源路径（只读，禁止直接改） */
  sourcePath: string;
  sourceLengthMm: number;
  /** 试做目录目标路径（唯一允许 apply 的路径） */
  trialPath: string;
  targetLengthMm: number;
  exactMatchInLib: boolean;
  /** trial 已存在则不必再复制 */
  trialAlreadyExists: boolean;
};

/** 滚筒固定梁1995.SLDPRT / 固定梁1500.SLDPRT */
const NAME_RE = /^(?:滚筒)?固定梁(\d+(?:\.\d+)?)$/i;

export function buildFixedBeamFileName(lengthMm: number): string {
  const n = Number.isInteger(lengthMm) ? String(lengthMm) : String(lengthMm);
  return `滚筒固定梁${n}.SLDPRT`;
}

export function parseFixedBeamFileName(
  fileName: string,
): Omit<FixedBeamEntry, "fullPath"> | null {
  const base = fileName.replace(/\.sldprt$/i, "");
  const m = NAME_RE.exec(base);
  if (!m) return null;
  return { fileName, lengthMm: Number(m[1]) };
}

export function parseFixedBeamEntries(
  fileNames: string[],
  libDir: string = getFixedBeamLibDir(),
): FixedBeamEntry[] {
  const entries: FixedBeamEntry[] = [];
  const root = libDir.replace(/[/\\]+$/, "");
  for (const fileName of fileNames) {
    if (!/\.sldprt$/i.test(fileName)) continue;
    const parsed = parseFixedBeamFileName(fileName);
    if (!parsed) continue;
    entries.push({
      ...parsed,
      fullPath: `${root}\\${fileName}`,
    });
  }
  return entries;
}

/**
 * 解析库模板 + 试做目标路径。
 * 不负责复制/改尺寸；调用方必须：trial 不存在时先 copy，再对 trialPath apply。
 */
export function planFixedBeamTrialCopy(options: {
  targetLengthMm: number;
  entries: FixedBeamEntry[];
  trialsDir: string;
  trialExists: boolean;
}): ResolveFixedBeamPreparePlan {
  if (options.entries.length === 0) {
    return {
      ok: false,
      message: "固定梁库为空（无 .SLDPRT）",
      sourcePath: "",
      sourceLengthMm: 0,
      trialPath: "",
      targetLengthMm: options.targetLengthMm,
      exactMatchInLib: false,
      trialAlreadyExists: false,
    };
  }

  const exact = options.entries.find(
    (e) => Math.abs(e.lengthMm - options.targetLengthMm) < 0.05,
  );
  const nearest = [...options.entries].sort(
    (a, b) =>
      Math.abs(a.lengthMm - options.targetLengthMm) -
        Math.abs(b.lengthMm - options.targetLengthMm) ||
      a.lengthMm - b.lengthMm,
  )[0];
  const source = exact ?? nearest;
  const trialsRoot = options.trialsDir.replace(/[/\\]+$/, "");
  const trialPath = `${trialsRoot}\\${buildFixedBeamFileName(options.targetLengthMm)}`;

  if (options.trialExists) {
    return {
      ok: true,
      message: `试做目录已有 ${buildFixedBeamFileName(options.targetLengthMm)}，将直接改副本尺寸（不改模型库）`,
      sourcePath: source.fullPath,
      sourceLengthMm: source.lengthMm,
      trialPath,
      targetLengthMm: options.targetLengthMm,
      exactMatchInLib: Boolean(exact),
      trialAlreadyExists: true,
    };
  }

  return {
    ok: true,
    message: exact
      ? `库有精确 ${exact.fileName}，先复制到试做目录再改尺寸`
      : `库无 ${options.targetLengthMm}，从相邻 ${source.fileName} 复制到试做目录再改尺寸`,
    sourcePath: source.fullPath,
    sourceLengthMm: source.lengthMm,
    trialPath,
    targetLengthMm: options.targetLengthMm,
    exactMatchInLib: Boolean(exact),
    trialAlreadyExists: false,
  };
}
