/** 内六角圆柱头螺钉头部大小（头部直径 dk）标准数值表
 *  dkMaxMm / h13 上偏差出自 GB/T 70.1（ISO 4762）：头部直径公差按 h13，
 *  3–6 档 +0.18、6–10 档 +0.22、10–18 档 +0.27；headSizeMm = dk 最大值 + h13 上偏差。
 */

export type SocketHeadScrewSizeEntry = {
  /** 头部直径 dk 理论最大值 (mm，GB/T 70.1 / ISO 4762) */
  dkMaxMm: number;
  /** 头部直径公差 h13 上偏差 (mm) */
  h13UpperToleranceMm: number;
};

export const SOCKET_HEAD_SCREW_SIZES: Record<string, SocketHeadScrewSizeEntry> = {
  M3: { dkMaxMm: 5.5, h13UpperToleranceMm: 0.18 },
  M4: { dkMaxMm: 7, h13UpperToleranceMm: 0.22 },
  M5: { dkMaxMm: 8.5, h13UpperToleranceMm: 0.22 },
  M6: { dkMaxMm: 10, h13UpperToleranceMm: 0.22 },
  M8: { dkMaxMm: 13, h13UpperToleranceMm: 0.27 },
  M10: { dkMaxMm: 16, h13UpperToleranceMm: 0.27 },
  M12: { dkMaxMm: 18, h13UpperToleranceMm: 0.27 },
};

/** 头部绝对最大直径（dk 理论最大 + h13 上偏差），用于过孔/沉孔设计 */
export function socketHeadScrewHeadMaxMm(entry: SocketHeadScrewSizeEntry): number {
  return Math.round((entry.dkMaxMm + entry.h13UpperToleranceMm) * 100) / 100;
}

export type SocketHeadScrewSizeRow = {
  /** 规格，如 "M5" */
  specification: string;
  /** 螺纹公称直径 (mm) */
  threadNominalDiameterMm: number;
  /** 头部直径 dk 理论最大值 (mm) */
  dkMaxMm: number;
  /** 头部直径公差 h13 上偏差 (mm) */
  h13UpperToleranceMm: number;
  /** 头部最大直径 = dk 最大值 + h13 上偏差 (mm) */
  headSizeMm: number;
};

/** 规格归一化：接受 "M5"、"m5"、"5" 等；无法识别返回 null */
export function normalizeSocketHeadScrewSpecification(
  raw: string | number | undefined | null,
): string | null {
  const t = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  if (!t) return null;
  const withM = t.startsWith("M") ? t : `M${t}`;
  if (Object.prototype.hasOwnProperty.call(SOCKET_HEAD_SCREW_SIZES, withM)) {
    return withM;
  }
  return null;
}

function allSizeRows(): SocketHeadScrewSizeRow[] {
  return Object.entries(SOCKET_HEAD_SCREW_SIZES).map(([specification, entry]) => ({
    specification,
    threadNominalDiameterMm: Number(specification.slice(1)),
    dkMaxMm: entry.dkMaxMm,
    h13UpperToleranceMm: entry.h13UpperToleranceMm,
    headSizeMm: socketHeadScrewHeadMaxMm(entry),
  }));
}

/**
 * 查表得到内六角圆柱头螺钉头部大小。
 * specification 可省略：省略时返回全部规格数值表。
 */
export function calcSocketHeadScrewSize(input: {
  specification?: string | number;
}):
  | {
      ok: true;
      /** 指定的规格；null = 未指定（返回全表） */
      specification: string | null;
      /** 头部直径 dk 理论最大值 (mm)；未指定规格时为 null */
      dkMaxMm: number | null;
      /** 头部直径公差 h13 上偏差 (mm)；未指定规格时为 null */
      h13UpperToleranceMm: number | null;
      /** 头部最大直径 = dk 最大值 + h13 上偏差 (mm)；未指定规格时为 null */
      headSizeMm: number | null;
      threadNominalDiameterMm: number | null;
      sizes: SocketHeadScrewSizeRow[];
    }
  | { ok: false; error: string; supportedSpecifications: string[] } {
  const rawSpec = input.specification;
  if (rawSpec == null || String(rawSpec).trim() === "") {
    return {
      ok: true,
      specification: null,
      dkMaxMm: null,
      h13UpperToleranceMm: null,
      headSizeMm: null,
      threadNominalDiameterMm: null,
      sizes: allSizeRows(),
    };
  }

  const specification = normalizeSocketHeadScrewSpecification(rawSpec);
  if (!specification) {
    return {
      ok: false,
      error: `未知内六角圆柱头螺钉规格：${String(rawSpec).trim() || "（空）"}；支持 ${Object.keys(SOCKET_HEAD_SCREW_SIZES).join(" / ")}`,
      supportedSpecifications: Object.keys(SOCKET_HEAD_SCREW_SIZES),
    };
  }

  const entry = SOCKET_HEAD_SCREW_SIZES[specification];
  return {
    ok: true,
    specification,
    dkMaxMm: entry.dkMaxMm,
    h13UpperToleranceMm: entry.h13UpperToleranceMm,
    headSizeMm: socketHeadScrewHeadMaxMm(entry),
    threadNominalDiameterMm: Number(specification.slice(1)),
    sizes: allSizeRows(),
  };
}

/** chat-proxy ReAct 工具 schema（与 server/socketHeadScrewCalc.mjs 保持同步） */
export const SOCKET_HEAD_SCREW_CHAT_TOOL = {
  type: "function" as const,
  function: {
    name: "calc_socket_head_screw_size",
    description:
      "查表得到内六角圆柱头螺钉头部大小（GB/T 70.1 / ISO 4762）：返回头部直径 dk 理论最大值、h13 上偏差及头部最大直径（dk+h13，单位 mm）。参数 specification（如 M5、m6、8）；省略时返回 M3–M12 全部规格数值表。",
    parameters: {
      type: "object",
      properties: {
        specification: {
          type: "string",
          description:
            "螺纹规格，如 M5 / m6 / 8（省略 M 前缀也行）；省略本字段时返回全部规格（M3–M12）",
        },
      },
    },
  },
};

export function executeSocketHeadScrewTool(args: Record<string, unknown>): string {
  const result = calcSocketHeadScrewSize({
    specification:
      typeof args.specification === "string" || typeof args.specification === "number"
        ? args.specification
        : undefined,
  });
  return JSON.stringify(result);
}
