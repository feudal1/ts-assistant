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

export function calcSyncBeltPitchLength(input) {
  const specification = normalizeSyncBeltSpecification(input?.specification);
  if (!specification) {
    return {
      ok: false,
      error: `未知同步带规格：${String(input?.specification ?? "").trim() || "（空）"}`,
      supportedSpecifications: Object.keys(SYNC_BELT_PITCH_MM),
    };
  }

  const centerDistanceMm = Number(input?.centerDistanceMm);
  if (!Number.isFinite(centerDistanceMm) || centerDistanceMm <= 0) {
    return {
      ok: false,
      error: "centerDistanceMm 须为大于 0 的数字（设计中心距，单位 mm）",
      supportedSpecifications: Object.keys(SYNC_BELT_PITCH_MM),
    };
  }

  const drivingTeeth = Math.floor(Number(input?.drivingTeeth ?? 20));
  const drivenTeeth = Math.floor(Number(input?.drivenTeeth ?? 20));
  if (drivingTeeth < 1 || drivenTeeth < 1) {
    return {
      ok: false,
      error: "drivingTeeth / drivenTeeth 须为至少 1 的整数",
      supportedSpecifications: Object.keys(SYNC_BELT_PITCH_MM),
    };
  }

  const pitchMm = SYNC_BELT_PITCH_MM[specification];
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
      "计算同步带节线长与实际齿数（与 Excel「同步带节线长计算」一致）。用户问「5M 中心距 640 多少齿」等时使用；默认规格 5M、主从动轮各 20 齿。",
    parameters: {
      type: "object",
      properties: {
        specification: {
          type: "string",
          description: "同步带规格：MXL/XL/L/H/XH/XXH/3M/5M/8M，默认 5M",
        },
        centerDistanceMm: {
          type: "number",
          description: "设计中心距 C，单位 mm（必填）",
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
      specification:
        typeof args?.specification === "string" ? args.specification : undefined,
      centerDistanceMm: Number(args?.centerDistanceMm),
      drivingTeeth:
        args?.drivingTeeth != null ? Number(args.drivingTeeth) : undefined,
      drivenTeeth: args?.drivenTeeth != null ? Number(args.drivenTeeth) : undefined,
    }),
  );
}
