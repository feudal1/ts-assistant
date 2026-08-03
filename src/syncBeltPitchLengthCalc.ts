/** 同步带节线长 / 齿数计算（与 Excel「同步带节线长计算」表一致） */

export const SYNC_BELT_PITCH_MM: Record<string, number> = {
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

/** 与 Excel 公式一致 */
const PI = 3.1415;
const ARC_FACTOR = 1.57;

export type SyncBeltPitchLengthInput = {
  /** 节距 P (mm)；与 specification 二选一，优先本字段 */
  pitchMm?: number;
  /** 规格，如 5M、MXL；未给 pitchMm 时用规格查表，默认 5M */
  specification?: string;
  /** 设计中心距 C (mm) */
  centerDistanceMm: number;
  /** 主动轮齿数 Z1；默认 20 */
  drivingTeeth?: number;
  /** 从动轮齿数 Z2；默认 20 */
  drivenTeeth?: number;
};

export type SyncBeltPitchLengthResult = {
  ok: true;
  specification: string;
  pitchMm: number;
  centerDistanceMm: number;
  drivingTeeth: number;
  drivenTeeth: number;
  pitchDiameter1Mm: number;
  pitchDiameter2Mm: number;
  /** 节线长 L = 2C + 1.57(d1+d2) + (d1-d2)²/(4C) */
  pitchLineLengthMm: number;
  calculatedTeeth: number;
  actualTeeth: number;
};

export function normalizeSyncBeltSpecification(raw: string | undefined): string | null {
  const t = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  if (!t) return "5M";
  if (Object.prototype.hasOwnProperty.call(SYNC_BELT_PITCH_MM, t)) return t;
  return null;
}

/**
 * 同步带节线长与齿数。
 * Excel：L = 2*C + 1.57*((Z1*P)/π + (Z2*P)/π) + ((Z1*P)/π - (Z2*P)/π)² / (4*C)
 * 计算齿数 = L / P；实际齿数 = round(计算齿数)
 */
export function calcSyncBeltPitchLength(
  input: SyncBeltPitchLengthInput,
):
  | SyncBeltPitchLengthResult
  | { ok: false; error: string; supportedSpecifications: string[] } {
  const centerDistanceMm = Number(input.centerDistanceMm);
  if (!Number.isFinite(centerDistanceMm) || centerDistanceMm <= 0) {
    return {
      ok: false,
      error: "centerDistanceMm 须为大于 0 的数字（同步带中心距，单位 mm）",
      supportedSpecifications: Object.keys(SYNC_BELT_PITCH_MM),
    };
  }

  const drivingTeeth = Math.floor(Number(input.drivingTeeth ?? 20));
  const drivenTeeth = Math.floor(Number(input.drivenTeeth ?? 20));
  if (drivingTeeth < 1 || drivenTeeth < 1) {
    return {
      ok: false,
      error: "drivingTeeth / drivenTeeth 须为至少 1 的整数（主动轮/从动轮齿数）",
      supportedSpecifications: Object.keys(SYNC_BELT_PITCH_MM),
    };
  }

  let pitchMm: number;
  let specification: string;

  const rawPitch = input.pitchMm != null ? Number(input.pitchMm) : NaN;
  if (Number.isFinite(rawPitch) && rawPitch > 0) {
    pitchMm = rawPitch;
    const matched = Object.entries(SYNC_BELT_PITCH_MM).find(
      ([, p]) => Math.abs(p - pitchMm) < 1e-9,
    );
    specification = matched?.[0] ?? `P=${pitchMm}`;
  } else {
    const spec = normalizeSyncBeltSpecification(input.specification);
    if (!spec) {
      return {
        ok: false,
        error: `未知同步带规格：${String(input.specification ?? "").trim() || "（空）"}；也可直接传 pitchMm（节距）`,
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

/** chat-proxy ReAct 工具 schema */
export const SYNC_BELT_PITCH_LENGTH_CHAT_TOOL = {
  type: "function" as const,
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

export function executeSyncBeltPitchLengthTool(args: Record<string, unknown>): string {
  const result = calcSyncBeltPitchLength({
    pitchMm: args.pitchMm != null ? Number(args.pitchMm) : undefined,
    specification:
      typeof args.specification === "string" ? args.specification : undefined,
    centerDistanceMm: Number(args.centerDistanceMm),
    drivingTeeth:
      args.drivingTeeth != null ? Number(args.drivingTeeth) : undefined,
    drivenTeeth: args.drivenTeeth != null ? Number(args.drivenTeeth) : undefined,
  });
  return JSON.stringify(result);
}
