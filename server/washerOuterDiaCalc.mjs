/**
 * 与 src/washerOuterDiaCalc.ts 保持同步，供 chat-proxy（Node ESM）调用。
 * 垫片（平垫圈）外径标准数值表：按 GB/T 97.1（ISO 7089）平垫圈 d2 外径。
 */

export const WASHER_OUTER_DIAMETER_MM = {
  M4: 9,
  M5: 10,
  M6: 12,
  M8: 16,
  M10: 20,
  M12: 24,
};

/** 规格归一化：接受 "M5"、"m5"、"5" 等；无法识别返回 null */
export function normalizeWasherSpecification(raw) {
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

function allSizeRows() {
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
export function calcWasherOuterDiameter(input) {
  const rawSpec = input?.specification;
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

export const WASHER_OUTER_DIAMETER_CHAT_TOOL = {
  type: "function",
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

export function executeWasherOuterDiameterTool(args) {
  return JSON.stringify(
    calcWasherOuterDiameter({
      specification:
        typeof args?.specification === "string" || typeof args?.specification === "number"
          ? args.specification
          : undefined,
    }),
  );
}
