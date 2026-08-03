/**
 * 与 src/syncBeltPitchLengthCalc.ts 保持同步，供 chat-proxy（Node ESM）调用。
 */

export const SYNC_BELT_PITCH_MM = {
  MXL: 2.032,
  XL: 5.08,
  L: 9.525,
  H: 12.7,
  XH: 22.225,
  XXH: 31.75,
  "3M": 3,
  "5M": 5,
  "8M": 8,
};

const PI = 3.1415;
const ARC_FACTOR = 1.57;

export function normalizeSyncBeltSpecification(raw) {
  const t = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  if (!t) return "5M";
  if (Object.prototype.hasOwnProperty.call(SYNC_BELT_PITCH_MM, t)) return t;
  return null;
}

/**
 * Excel：L = 2*C + 1.57*((Z1*P)/π + (Z2*P)/π) + ((Z1*P)/π - (Z2*P)/π)² / (4*C)
 * 计算齿数 = L / P；实际齿数 = round(计算齿数)
 */
export function calcSyncBeltPitchLength(input) {
  const centerDistanceMm = Number(input?.centerDistanceMm);
  if (!Number.isFinite(centerDistanceMm) || centerDistanceMm <= 0) {
    return {
      ok: false,
      error: "centerDistanceMm 须为大于 0 的数字（同步带中心距，单位 mm）",
      supportedSpecifications: Object.keys(SYNC_BELT_PITCH_MM),
    };
  }

  const drivingTeeth = Math.floor(Number(input?.drivingTeeth ?? 20));
  const drivenTeeth = Math.floor(Number(input?.drivenTeeth ?? 20));
  if (drivingTeeth < 1 || drivenTeeth < 1) {
    return {
      ok: false,
      error: "drivingTeeth / drivenTeeth 须为至少 1 的整数（主动轮/从动轮齿数）",
      supportedSpecifications: Object.keys(SYNC_BELT_PITCH_MM),
    };
  }

  let pitchMm;
  let specification;

  const rawPitch = input?.pitchMm != null ? Number(input.pitchMm) : NaN;
  if (Number.isFinite(rawPitch) && rawPitch > 0) {
    pitchMm = rawPitch;
    const matched = Object.entries(SYNC_BELT_PITCH_MM).find(
      ([, p]) => Math.abs(p - pitchMm) < 1e-9,
    );
    specification = matched?.[0] ?? `P=${pitchMm}`;
  } else {
    const spec = normalizeSyncBeltSpecification(input?.specification);
    if (!spec) {
      return {
        ok: false,
        error: `未知同步带规格：${String(input?.specification ?? "").trim() || "（空）"}；也可直接传 pitchMm（节距）`,
        supportedSpecifications: Object.keys(SYNC_BELT_PITCH_MM),
      };
    }
    specification = spec;
    pitchMm = SYNC_BELT_PITCH_MM[specification];
  }

  const pitchDiameter1Mm = (drivingTeeth * pitchMm) / PI;
  const pitchDiameter2Mm = (drivenTeeth * pitchMm) / PI;
  const dDiff = pitchDiameter1Mm - pitchDiameter2Mm;
  const pitchLineLengthMm =
    2 * centerDistanceMm +
    ARC_FACTOR * (pitchDiameter1Mm + pitchDiameter2Mm) +
    (dDiff * dDiff) / (4 * centerDistanceMm);
  const calculatedTeeth = pitchLineLengthMm / pitchMm;
  const actualTeeth = Math.round(calculatedTeeth);

  return {
    ok: true,
    specification,
    pitchMm,
    centerDistanceMm,
    drivingTeeth,
    drivenTeeth,
    pitchDiameter1Mm,
    pitchDiameter2Mm,
    pitchLineLengthMm,
    calculatedTeeth,
    actualTeeth,
  };
}

export const SYNC_BELT_PITCH_LENGTH_CHAT_TOOL = {
  type: "function",
  function: {
    name: "calc_sync_belt_teeth",
    description:
      "计算同步带节线长与实际齿数。四参数：pitchMm（节距）、drivingTeeth（主动轮齿数）、drivenTeeth（从动轮齿数）、centerDistanceMm（中心距）；也可传 specification（如 5M）代替 pitchMm。默认规格 5M、主从动轮各 20 齿。",
    parameters: {
      type: "object",
      properties: {
        pitchMm: {
          type: "number",
          description: "节距 P，单位 mm；与 specification 二选一，优先本字段",
        },
        specification: {
          type: "string",
          description: "同步带规格：MXL/XL/L/H/XH/XXH/3M/5M/8M，默认 5M（未给 pitchMm 时）",
        },
        centerDistanceMm: {
          type: "number",
          description: "同步带中心距 C，单位 mm（必填）",
        },
        drivingTeeth: {
          type: "integer",
          description: "主动轮齿数 Z1，默认 20",
        },
        drivenTeeth: {
          type: "integer",
          description: "从动轮齿数 Z2，默认 20",
        },
      },
      required: ["centerDistanceMm"],
    },
  },
};

export function executeSyncBeltPitchLengthTool(args) {
  return JSON.stringify(
    calcSyncBeltPitchLength({
      pitchMm: args?.pitchMm != null ? Number(args.pitchMm) : undefined,
      specification:
        typeof args?.specification === "string" ? args.specification : undefined,
      centerDistanceMm: Number(args?.centerDistanceMm),
      drivingTeeth:
        args?.drivingTeeth != null ? Number(args.drivingTeeth) : undefined,
      drivenTeeth: args?.drivenTeeth != null ? Number(args.drivenTeeth) : undefined,
    }),
  );
}

const SYNC_BELT_SPEC_RE = /\b(MXL|XL|L|H|XH|XXH|3M|5M|8M)\b/i;
const SYNC_BELT_INTENT_RE = /同步带|节线长|节线|带齿|多少齿|齿数/i;

/** 用户是否在问同步带节线长 / 齿数（含口语「5m640」） */
export function userMessageWantsSyncBeltCalc(text) {
  const body = String(text ?? "").trim();
  if (!body) return false;
  if (/\b\d+M\d+/i.test(body)) return true;
  return SYNC_BELT_INTENT_RE.test(body) && SYNC_BELT_SPEC_RE.test(body);
}

/**
 * 从用户句解析 calc_sync_belt_teeth 参数；解析失败返回 null。
 * 支持：5m640间距同步带多少齿、5M 中心距 640 多少齿 等。
 */
export function parseUserSyncBeltCalcIntent(text) {
  const body = String(text ?? "").trim();
  if (!userMessageWantsSyncBeltCalc(body)) return null;

  let specification;
  let centerDistanceMm;
  let drivingTeeth;
  let drivenTeeth;

  const compact = body.match(/\b(\d+)M(\d+(?:\.\d+)?)\b/i);
  if (compact) {
    specification = `${compact[1]}M`;
    centerDistanceMm = Number(compact[2]);
  }

  const specMatch = body.match(SYNC_BELT_SPEC_RE);
  if (specMatch) {
    specification = specMatch[1].toUpperCase();
  }

  if (!Number.isFinite(centerDistanceMm) || centerDistanceMm <= 0) {
    const centerPatterns = [
      /(?:中心距|间距|距)\s*[：:=]?\s*(\d+(?:\.\d+)?)/i,
      /(\d+(?:\.\d+)?)\s*(?:mm\s*)?(?:的?\s*)?(?:中心距|间距)/i,
    ];
    for (const re of centerPatterns) {
      const m = body.match(re);
      if (m) {
        centerDistanceMm = Number(m[1]);
        break;
      }
    }
  }

  if (!Number.isFinite(centerDistanceMm) || centerDistanceMm <= 0) {
    const nums = [...body.matchAll(/\d+(?:\.\d+)?/g)]
      .map((m) => Number(m[0]))
      .filter((n) => n >= 50 && n <= 20_000);
    if (nums.length) {
      centerDistanceMm = nums[nums.length - 1];
    }
  }

  const z1 = body.match(/(?:主动|小轮|驱动).*?(\d+)\s*齿/i);
  const z2 = body.match(/(?:从动|大轮).*?(\d+)\s*齿/i);
  if (z1) drivingTeeth = Number(z1[1]);
  if (z2) drivenTeeth = Number(z2[1]);

  if (!Number.isFinite(centerDistanceMm) || centerDistanceMm <= 0) {
    return null;
  }

  const out = { centerDistanceMm };
  if (specification) out.specification = specification;
  if (drivingTeeth != null) out.drivingTeeth = drivingTeeth;
  if (drivenTeeth != null) out.drivenTeeth = drivenTeeth;
  return out;
}

export function formatSyncBeltCalcReply(result) {
  if (!result?.ok) {
    return `同步带计算失败：${result?.error ?? "未知错误"}`;
  }
  const lines = [
    `**${result.specification} 同步带**（中心距 ${result.centerDistanceMm} mm，主动轮 ${result.drivingTeeth} 齿，从动轮 ${result.drivenTeeth} 齿）：`,
    `- 节距：${result.pitchMm} mm`,
    `- 节线长：约 ${result.pitchLineLengthMm.toFixed(2)} mm`,
    `- 计算齿数：${result.calculatedTeeth.toFixed(2)}`,
    `- 实际齿数（取整）：**${result.actualTeeth}** 齿`,
  ];
  if (result.drivingTeeth === 20 && result.drivenTeeth === 20) {
    lines.push(
      "- 说明：按默认主从动轮各 20 齿计算；若需指定齿数请说明 Z1/Z2。",
    );
  }
  return lines.join("\n");
}
