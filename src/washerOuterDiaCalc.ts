/** 垫片（平垫圈）外径标准数值表：按 GB/T 97.1（ISO 7089）平垫圈 d2 外径 */

export const WASHER_OUTER_DIAMETER_MM: Record<string, number> = {
  M4: 9,
  M5: 10,
  M6: 12,
  M8: 16,
  M10: 20,
  M12: 24,
};

export type WasherOuterDiameterRow = {
  /** 规格，如 "M5" */
  specification: string;
  /** 螺纹公称直径 (mm) */
  threadNominalDiameterMm: number;
  /** 垫片外径 (mm) */
  outerDiameterMm: number;
};

/** 规格归一化：接受 "M5"、"m5"、"5" 等；无法识别返回 null */
export function normalizeWasherSpecification(
  raw: string | number | undefined | null,
): string | null {
  const t = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  if (!t) return null;
  const withM = t.startsWith("M") ? t : `M${t}`;
  if (Object.prototype.hasOwnProperty.call(WASHER_OUTER_DIAMETER_MM, withM)) {
    return withM;
  }
  return null;
}

function allSizeRows(): WasherOuterDiameterRow[] {
  return Object.entries(WASHER_OUTER_DIAMETER_MM).map(([specification, outerDiameterMm]) => ({
    specification,
    threadNominalDiameterMm: Number(specification.slice(1)),
    outerDiameterMm,
  }));
}

/**
 * 查表得到垫片外径。
 * specification 可省略：省略时返回全部规格数值表。
 */
export function calcWasherOuterDiameter(input: {
  specification?: string | number;
}):
  | {
      ok: true;
      /** 指定的规格；null = 未指定（返回全表） */
      specification: string | null;
      outerDiameterMm: number | null;
      threadNominalDiameterMm: number | null;
      sizes: WasherOuterDiameterRow[];
    }
  | { ok: false; error: string; supportedSpecifications: string[] } {
  const rawSpec = input.specification;
  if (rawSpec == null || String(rawSpec).trim() === "") {
    return {
      ok: true,
      specification: null,
      outerDiameterMm: null,
      threadNominalDiameterMm: null,
      sizes: allSizeRows(),
    };
  }

  const specification = normalizeWasherSpecification(rawSpec);
  if (!specification) {
    return {
      ok: false,
      error: `未知垫片规格：${String(rawSpec).trim() || "（空）"}；支持 ${Object.keys(WASHER_OUTER_DIAMETER_MM).join(" / ")}`,
      supportedSpecifications: Object.keys(WASHER_OUTER_DIAMETER_MM),
    };
  }

  return {
    ok: true,
    specification,
    outerDiameterMm: WASHER_OUTER_DIAMETER_MM[specification],
    threadNominalDiameterMm: Number(specification.slice(1)),
    sizes: allSizeRows(),
  };
}

/** chat-proxy ReAct 工具 schema（与 server/washerOuterDiaCalc.mjs 保持同步） */
export const WASHER_OUTER_DIAMETER_CHAT_TOOL = {
  type: "function" as const,
  function: {
    name: "calc_washer_outer_diameter",
    description:
      "查表得到垫片（平垫圈）外径 d2，按 GB/T 97.1（ISO 7089），单位 mm。参数 specification（如 M5、m6、4）；省略时返回 M4–M12 全部规格数值表。",
    parameters: {
      type: "object",
      properties: {
        specification: {
          type: "string",
          description:
            "螺纹规格，如 M5 / m6 / 4（省略 M 前缀也行）；省略本字段时返回全部规格（M4–M12）",
        },
      },
    },
  },
};

export function executeWasherOuterDiameterTool(args: Record<string, unknown>): string {
  const result = calcWasherOuterDiameter({
    specification:
      typeof args.specification === "string" || typeof args.specification === "number"
        ? args.specification
        : undefined,
  });
  return JSON.stringify(result);
}
