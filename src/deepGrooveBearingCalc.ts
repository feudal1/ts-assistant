/** 深沟球轴承选型参数表：60000-Z 型（一面带防尘盖），数据源：怡合达 F01F5 选型表（www.yhdfa.com/products/F01F5_25） */

export type DeepGrooveBearingRow = {
  /** 轴承型号，如 "6205Z" */
  model: string;
  /** 内径 d (mm)，配合轴径 */
  boreDiameterMm: number;
  /** 外径 D (mm) */
  outerDiameterMm: number;
  /** 宽度 B (mm) */
  widthMm: number;
  /** 倒角尺寸 r1 最小值 (mm) */
  r1MinMm: number;
  /** 基本额定动载荷 Cr (kN) */
  dynamicLoadRatingKn: number;
  /** 基本额定静载荷 C0 (kN) */
  staticLoadRatingKn: number;
  /** 极限转速（参考）(rpm) */
  limitSpeedRpm: number;
  /** 安装尺寸 db 最小值 (mm) */
  dbMinMm: number;
  /** 安装尺寸 db 最大值 (mm) */
  dbMaxMm: number;
  /** 安装尺寸 da 最大值 (mm) */
  daMaxMm: number;
  /** 轴/孔圆角 r 最大值 (mm) */
  filletRMaxMm: number;
};

/** 全量选型表：来源怡合达 F01F5（深沟球轴承 一面带防尘盖）选型表，
 *  6000Z–6024Z 共 50 型，内径 d = 10–120 mm；按内径 d 分组，组内 60 / 62 / 63 系列由窄到宽。 */
export const DEEP_GROOVE_BEARING_TABLE: DeepGrooveBearingRow[] = [
  { model: "6000Z", boreDiameterMm: 10, outerDiameterMm: 26, widthMm: 8, r1MinMm: 0.3, dynamicLoadRatingKn: 4.55, staticLoadRatingKn: 1.97, limitSpeedRpm: 21000, dbMinMm: 12, dbMaxMm: 13, daMaxMm: 24, filletRMaxMm: 0.3 },
  { model: "6200Z", boreDiameterMm: 10, outerDiameterMm: 30, widthMm: 9, r1MinMm: 0.6, dynamicLoadRatingKn: 5.1, staticLoadRatingKn: 2.39, limitSpeedRpm: 18000, dbMinMm: 14, dbMaxMm: 16, daMaxMm: 26, filletRMaxMm: 0.6 },
  { model: "6300Z", boreDiameterMm: 10, outerDiameterMm: 35, widthMm: 11, r1MinMm: 0.6, dynamicLoadRatingKn: 8.1, staticLoadRatingKn: 3.45, limitSpeedRpm: 16000, dbMinMm: 14, dbMaxMm: 17, daMaxMm: 31, filletRMaxMm: 0.6 },
  { model: "6001Z", boreDiameterMm: 12, outerDiameterMm: 28, widthMm: 8, r1MinMm: 0.3, dynamicLoadRatingKn: 5.1, staticLoadRatingKn: 2.37, limitSpeedRpm: 18000, dbMinMm: 14, dbMaxMm: 15.5, daMaxMm: 26, filletRMaxMm: 0.3 },
  { model: "6201Z", boreDiameterMm: 12, outerDiameterMm: 32, widthMm: 10, r1MinMm: 0.6, dynamicLoadRatingKn: 6.82, staticLoadRatingKn: 3.08, limitSpeedRpm: 16000, dbMinMm: 16, dbMaxMm: 17, daMaxMm: 28, filletRMaxMm: 0.6 },
  { model: "6301Z", boreDiameterMm: 12, outerDiameterMm: 37, widthMm: 12, r1MinMm: 1, dynamicLoadRatingKn: 9.7, staticLoadRatingKn: 4.2, limitSpeedRpm: 15000, dbMinMm: 17, dbMaxMm: 18.5, daMaxMm: 32, filletRMaxMm: 1 },
  { model: "6002Z", boreDiameterMm: 15, outerDiameterMm: 32, widthMm: 9, r1MinMm: 0.3, dynamicLoadRatingKn: 5.6, staticLoadRatingKn: 2.84, limitSpeedRpm: 15000, dbMinMm: 17, dbMaxMm: 19, daMaxMm: 30, filletRMaxMm: 0.3 },
  { model: "6202Z", boreDiameterMm: 15, outerDiameterMm: 35, widthMm: 11, r1MinMm: 0.6, dynamicLoadRatingKn: 7.6, staticLoadRatingKn: 3.7, limitSpeedRpm: 15000, dbMinMm: 19, dbMaxMm: 20.5, daMaxMm: 31, filletRMaxMm: 0.6 },
  { model: "6302Z", boreDiameterMm: 15, outerDiameterMm: 42, widthMm: 13, r1MinMm: 1, dynamicLoadRatingKn: 11.4, staticLoadRatingKn: 5.45, limitSpeedRpm: 12000, dbMinMm: 20, dbMaxMm: 23, daMaxMm: 37, filletRMaxMm: 1 },
  { model: "6003Z", boreDiameterMm: 17, outerDiameterMm: 35, widthMm: 10, r1MinMm: 0.3, dynamicLoadRatingKn: 6, staticLoadRatingKn: 3.25, limitSpeedRpm: 14000, dbMinMm: 19, dbMaxMm: 21.5, daMaxMm: 33, filletRMaxMm: 0.3 },
  { model: "6203Z", boreDiameterMm: 17, outerDiameterMm: 40, widthMm: 12, r1MinMm: 0.6, dynamicLoadRatingKn: 9.57, staticLoadRatingKn: 4.8, limitSpeedRpm: 12000, dbMinMm: 21, dbMaxMm: 23.5, daMaxMm: 36, filletRMaxMm: 0.6 },
  { model: "6303Z", boreDiameterMm: 17, outerDiameterMm: 47, widthMm: 14, r1MinMm: 1, dynamicLoadRatingKn: 13.6, staticLoadRatingKn: 6.6, limitSpeedRpm: 11000, dbMinMm: 22, dbMaxMm: 25, daMaxMm: 42, filletRMaxMm: 1 },
  { model: "6004Z", boreDiameterMm: 20, outerDiameterMm: 42, widthMm: 12, r1MinMm: 0.6, dynamicLoadRatingKn: 9.38, staticLoadRatingKn: 5.03, limitSpeedRpm: 11000, dbMinMm: 24, dbMaxMm: 25.5, daMaxMm: 38, filletRMaxMm: 0.6 },
  { model: "6204Z", boreDiameterMm: 20, outerDiameterMm: 47, widthMm: 14, r1MinMm: 1, dynamicLoadRatingKn: 12.8, staticLoadRatingKn: 6.6, limitSpeedRpm: 10000, dbMinMm: 25, dbMaxMm: 26, daMaxMm: 42, filletRMaxMm: 1 },
  { model: "6304Z", boreDiameterMm: 20, outerDiameterMm: 52, widthMm: 15, r1MinMm: 1.1, dynamicLoadRatingKn: 15.9, staticLoadRatingKn: 7.8, limitSpeedRpm: 10000, dbMinMm: 26.5, dbMaxMm: 28.5, daMaxMm: 45.5, filletRMaxMm: 1 },
  { model: "6005Z", boreDiameterMm: 25, outerDiameterMm: 47, widthMm: 12, r1MinMm: 0.6, dynamicLoadRatingKn: 10.07, staticLoadRatingKn: 5.82, limitSpeedRpm: 9400, dbMinMm: 29, dbMaxMm: 30, daMaxMm: 43, filletRMaxMm: 0.6 },
  { model: "6205Z", boreDiameterMm: 25, outerDiameterMm: 52, widthMm: 15, r1MinMm: 1, dynamicLoadRatingKn: 14, staticLoadRatingKn: 7.88, limitSpeedRpm: 8900, dbMinMm: 30, dbMaxMm: 32, daMaxMm: 47, filletRMaxMm: 1 },
  { model: "6305Z", boreDiameterMm: 25, outerDiameterMm: 62, widthMm: 17, r1MinMm: 1.1, dynamicLoadRatingKn: 20.6, staticLoadRatingKn: 11.2, limitSpeedRpm: 8100, dbMinMm: 31.5, dbMaxMm: 35, daMaxMm: 55.5, filletRMaxMm: 1 },
  { model: "6006Z", boreDiameterMm: 30, outerDiameterMm: 55, widthMm: 13, r1MinMm: 1, dynamicLoadRatingKn: 13.2, staticLoadRatingKn: 8.27, limitSpeedRpm: 7700, dbMinMm: 35, dbMaxMm: 36.5, daMaxMm: 50, filletRMaxMm: 1 },
  { model: "6206Z", boreDiameterMm: 30, outerDiameterMm: 62, widthMm: 16, r1MinMm: 1, dynamicLoadRatingKn: 19.5, staticLoadRatingKn: 11.3, limitSpeedRpm: 7300, dbMinMm: 35, dbMaxMm: 38.5, daMaxMm: 57, filletRMaxMm: 1 },
  { model: "6306Z", boreDiameterMm: 30, outerDiameterMm: 72, widthMm: 19, r1MinMm: 1.1, dynamicLoadRatingKn: 26.7, staticLoadRatingKn: 15, limitSpeedRpm: 6600, dbMinMm: 36.5, dbMaxMm: 43, daMaxMm: 65.5, filletRMaxMm: 1 },
  { model: "6007Z", boreDiameterMm: 35, outerDiameterMm: 62, widthMm: 14, r1MinMm: 1, dynamicLoadRatingKn: 15.9, staticLoadRatingKn: 10.3, limitSpeedRpm: 6800, dbMinMm: 40, dbMaxMm: 41.5, daMaxMm: 57, filletRMaxMm: 1 },
  { model: "6207Z", boreDiameterMm: 35, outerDiameterMm: 72, widthMm: 17, r1MinMm: 1.1, dynamicLoadRatingKn: 25.7, staticLoadRatingKn: 15.3, limitSpeedRpm: 6300, dbMinMm: 41.5, dbMaxMm: 44.5, daMaxMm: 65.5, filletRMaxMm: 1 },
  { model: "6307Z", boreDiameterMm: 35, outerDiameterMm: 80, widthMm: 21, r1MinMm: 1.5, dynamicLoadRatingKn: 33.5, staticLoadRatingKn: 19.2, limitSpeedRpm: 6000, dbMinMm: 43, dbMaxMm: 47, daMaxMm: 72, filletRMaxMm: 1.5 },
  { model: "6008Z", boreDiameterMm: 40, outerDiameterMm: 68, widthMm: 15, r1MinMm: 1, dynamicLoadRatingKn: 16.8, staticLoadRatingKn: 11.5, limitSpeedRpm: 6100, dbMinMm: 45, dbMaxMm: 47.5, daMaxMm: 63, filletRMaxMm: 1 },
  { model: "6208Z", boreDiameterMm: 40, outerDiameterMm: 80, widthMm: 18, r1MinMm: 1.1, dynamicLoadRatingKn: 30.8, staticLoadRatingKn: 19.8, limitSpeedRpm: 5800, dbMinMm: 46.5, dbMaxMm: 50.5, daMaxMm: 73.5, filletRMaxMm: 1 },
  { model: "6308Z", boreDiameterMm: 40, outerDiameterMm: 90, widthMm: 23, r1MinMm: 1.5, dynamicLoadRatingKn: 40.7, staticLoadRatingKn: 24, limitSpeedRpm: 5300, dbMinMm: 48, dbMaxMm: 54, daMaxMm: 82, filletRMaxMm: 1.5 },
  { model: "6009Z", boreDiameterMm: 45, outerDiameterMm: 75, widthMm: 16, r1MinMm: 1, dynamicLoadRatingKn: 19.9, staticLoadRatingKn: 14, limitSpeedRpm: 5400, dbMinMm: 50, dbMaxMm: 52.5, daMaxMm: 70, filletRMaxMm: 1 },
  { model: "6209Z", boreDiameterMm: 45, outerDiameterMm: 85, widthMm: 19, r1MinMm: 1.1, dynamicLoadRatingKn: 31.2, staticLoadRatingKn: 20.3, limitSpeedRpm: 5200, dbMinMm: 51.5, dbMaxMm: 55.5, daMaxMm: 78.5, filletRMaxMm: 1 },
  { model: "6309Z", boreDiameterMm: 45, outerDiameterMm: 100, widthMm: 25, r1MinMm: 1.5, dynamicLoadRatingKn: 52.6, staticLoadRatingKn: 31.8, limitSpeedRpm: 4700, dbMinMm: 53, dbMaxMm: 61.5, daMaxMm: 92, filletRMaxMm: 1.5 },
  { model: "6010Z", boreDiameterMm: 50, outerDiameterMm: 80, widthMm: 16, r1MinMm: 1, dynamicLoadRatingKn: 21.8, staticLoadRatingKn: 16.6, limitSpeedRpm: 4600, dbMinMm: 55, dbMaxMm: 58.5, daMaxMm: 75, filletRMaxMm: 1 },
  { model: "6210Z", boreDiameterMm: 50, outerDiameterMm: 90, widthMm: 20, r1MinMm: 1.1, dynamicLoadRatingKn: 35, staticLoadRatingKn: 23.2, limitSpeedRpm: 4700, dbMinMm: 56.5, dbMaxMm: 60, daMaxMm: 83.5, filletRMaxMm: 1 },
  { model: "6310Z", boreDiameterMm: 50, outerDiameterMm: 110, widthMm: 27, r1MinMm: 2, dynamicLoadRatingKn: 62, staticLoadRatingKn: 38.5, limitSpeedRpm: 4200, dbMinMm: 59, dbMaxMm: 68.5, daMaxMm: 101, filletRMaxMm: 2 },
  { model: "6011Z", boreDiameterMm: 55, outerDiameterMm: 90, widthMm: 18, r1MinMm: 1.1, dynamicLoadRatingKn: 30.9, staticLoadRatingKn: 22.4, limitSpeedRpm: 4500, dbMinMm: 61.5, dbMaxMm: 64, daMaxMm: 83.5, filletRMaxMm: 1 },
  { model: "6211Z", boreDiameterMm: 55, outerDiameterMm: 100, widthMm: 21, r1MinMm: 1.5, dynamicLoadRatingKn: 43.4, staticLoadRatingKn: 29.2, limitSpeedRpm: 4300, dbMinMm: 63, dbMaxMm: 67, daMaxMm: 92, filletRMaxMm: 1.5 },
  { model: "6311Z", boreDiameterMm: 55, outerDiameterMm: 120, widthMm: 29, r1MinMm: 2, dynamicLoadRatingKn: 71.5, staticLoadRatingKn: 44.6, limitSpeedRpm: 3900, dbMinMm: 64, dbMaxMm: 74, daMaxMm: 111, filletRMaxMm: 1.5 },
  { model: "6312Z", boreDiameterMm: 60, outerDiameterMm: 130, widthMm: 31, r1MinMm: 2.1, dynamicLoadRatingKn: 81.8, staticLoadRatingKn: 51.8, limitSpeedRpm: 3600, dbMinMm: 71, dbMaxMm: 80.5, daMaxMm: 119, filletRMaxMm: 1.5 },
  { model: "6213Z", boreDiameterMm: 65, outerDiameterMm: 120, widthMm: 23, r1MinMm: 1.5, dynamicLoadRatingKn: 57.2, staticLoadRatingKn: 40, limitSpeedRpm: 3600, dbMinMm: 73, dbMaxMm: 80.5, daMaxMm: 112, filletRMaxMm: 1.5 },
  { model: "6014Z", boreDiameterMm: 70, outerDiameterMm: 110, widthMm: 20, r1MinMm: 1.1, dynamicLoadRatingKn: 38.6, staticLoadRatingKn: 30.4, limitSpeedRpm: 3600, dbMinMm: 76.5, dbMaxMm: 80.5, daMaxMm: 103.5, filletRMaxMm: 1 },
  { model: "6214Z", boreDiameterMm: 70, outerDiameterMm: 125, widthMm: 24, r1MinMm: 1.5, dynamicLoadRatingKn: 62.2, staticLoadRatingKn: 44, limitSpeedRpm: 3400, dbMinMm: 78, dbMaxMm: 85, daMaxMm: 117, filletRMaxMm: 1.5 },
  { model: "6314Z", boreDiameterMm: 70, outerDiameterMm: 150, widthMm: 35, r1MinMm: 2.1, dynamicLoadRatingKn: 104.1, staticLoadRatingKn: 68, limitSpeedRpm: 3100, dbMinMm: 81, dbMaxMm: 92.5, daMaxMm: 139, filletRMaxMm: 1.5 },
  { model: "6015Z", boreDiameterMm: 75, outerDiameterMm: 115, widthMm: 20, r1MinMm: 1.1, dynamicLoadRatingKn: 40.1, staticLoadRatingKn: 33.1, limitSpeedRpm: 3300, dbMinMm: 81.5, dbMaxMm: 85.5, daMaxMm: 108.5, filletRMaxMm: 1 },
  { model: "6215Z", boreDiameterMm: 75, outerDiameterMm: 130, widthMm: 25, r1MinMm: 1.5, dynamicLoadRatingKn: 66.2, staticLoadRatingKn: 49.3, limitSpeedRpm: 3200, dbMinMm: 83, dbMaxMm: 90.5, daMaxMm: 122, filletRMaxMm: 1.5 },
  { model: "6216Z", boreDiameterMm: 80, outerDiameterMm: 140, widthMm: 26, r1MinMm: 2, dynamicLoadRatingKn: 72.7, staticLoadRatingKn: 53, limitSpeedRpm: 3000, dbMinMm: 89, dbMaxMm: 95.5, daMaxMm: 131, filletRMaxMm: 1.5 },
  { model: "6316Z", boreDiameterMm: 80, outerDiameterMm: 170, widthMm: 39, r1MinMm: 2.1, dynamicLoadRatingKn: 90.4, staticLoadRatingKn: 69.6, limitSpeedRpm: 2700, dbMinMm: 91, dbMaxMm: 105, daMaxMm: 159, filletRMaxMm: 1.5 },
  { model: "6017Z", boreDiameterMm: 85, outerDiameterMm: 130, widthMm: 22, r1MinMm: 1.1, dynamicLoadRatingKn: 52.8, staticLoadRatingKn: 44.5, limitSpeedRpm: 2900, dbMinMm: 91.5, dbMaxMm: 97, daMaxMm: 123.5, filletRMaxMm: 1 },
  { model: "6218Z", boreDiameterMm: 90, outerDiameterMm: 160, widthMm: 30, r1MinMm: 2, dynamicLoadRatingKn: 96, staticLoadRatingKn: 71.5, limitSpeedRpm: 2600, dbMinMm: 99, dbMaxMm: 109, daMaxMm: 151, filletRMaxMm: 2 },
  { model: "6019Z", boreDiameterMm: 95, outerDiameterMm: 145, widthMm: 24, r1MinMm: 1.5, dynamicLoadRatingKn: 60.8, staticLoadRatingKn: 51, limitSpeedRpm: 2600, dbMinMm: 103, dbMaxMm: 109, daMaxMm: 137, filletRMaxMm: 2 },
  { model: "6020Z", boreDiameterMm: 100, outerDiameterMm: 150, widthMm: 24, r1MinMm: 1.5, dynamicLoadRatingKn: 60.2, staticLoadRatingKn: 54.2, limitSpeedRpm: 2600, dbMinMm: 108, dbMaxMm: 110, daMaxMm: 142, filletRMaxMm: 2 },
  { model: "6024Z", boreDiameterMm: 120, outerDiameterMm: 180, widthMm: 28, r1MinMm: 2, dynamicLoadRatingKn: 88.1, staticLoadRatingKn: 79.7, limitSpeedRpm: 2100, dbMinMm: 129, dbMaxMm: 136, daMaxMm: 171, filletRMaxMm: 2 },
];

/** 表内全部可选内径（轴径），升序 */
export function getDeepGrooveBearingBoreDiametersMm(): number[] {
  return [...new Set(DEEP_GROOVE_BEARING_TABLE.map((r) => r.boreDiameterMm))].sort((a, b) => a - b);
}

/**
 * 深沟球轴承选型：按轴径 d 查表，可叠加额定动载荷 / 极限转速约束。
 * - boreDiameterMm 必填，须为表内轴径（10–120 mm，见表内 d 列）。
 * - requiredDynamicLoadKn：所需基本额定动载荷下限 (kN)，只保留 Cr ≥ 该值的型号。
 * - requiredSpeedRpm：工作转速 (rpm)，只保留极限转速 ≥ 该值的型号。
 */
export function selectDeepGrooveBearings(input: {
  boreDiameterMm: number;
  requiredDynamicLoadKn?: number;
  requiredSpeedRpm?: number;
}):
  | { ok: true; rows: DeepGrooveBearingRow[] }
  | { ok: false; error: string; supportedBoreDiametersMm: number[] } {
  const { boreDiameterMm, requiredDynamicLoadKn, requiredSpeedRpm } = input;
  const supportedBoreDiametersMm = getDeepGrooveBearingBoreDiametersMm();

  if (!Number.isFinite(boreDiameterMm) || boreDiameterMm <= 0) {
    return { ok: false, error: "请输入有效的轴径 d（正数）", supportedBoreDiametersMm };
  }
  if (requiredDynamicLoadKn != null && (!Number.isFinite(requiredDynamicLoadKn) || requiredDynamicLoadKn <= 0)) {
    return { ok: false, error: "所需 Cr 须为正数（kN），不需要约束请留空", supportedBoreDiametersMm };
  }
  if (requiredSpeedRpm != null && (!Number.isFinite(requiredSpeedRpm) || requiredSpeedRpm <= 0)) {
    return { ok: false, error: "工作转速须为正数（rpm），不需要约束请留空", supportedBoreDiametersMm };
  }

  const byBore = DEEP_GROOVE_BEARING_TABLE.filter(
    (r) => r.boreDiameterMm === boreDiameterMm,
  );
  if (byBore.length === 0) {
    return {
      ok: false,
      error: `表内没有轴径 d=${boreDiameterMm} mm 的型号；可选轴径：${supportedBoreDiametersMm.join(" / ")} mm`,
      supportedBoreDiametersMm,
    };
  }

  let rows = byBore;
  if (requiredDynamicLoadKn != null) {
    const beforeCrFilter = rows;
    rows = rows.filter((r) => r.dynamicLoadRatingKn >= requiredDynamicLoadKn);
    if (rows.length === 0) {
      const maxCr = Math.max(...beforeCrFilter.map((r) => r.dynamicLoadRatingKn));
      return {
        ok: false,
        error: `d=${boreDiameterMm} mm 各系列最大 Cr 仅 ${maxCr} kN，不满足所需 ${requiredDynamicLoadKn} kN；请换更大轴径或轴承类型`,
        supportedBoreDiametersMm,
      };
    }
  }
  if (requiredSpeedRpm != null) {
    const beforeSpeedFilter = rows;
    rows = rows.filter((r) => r.limitSpeedRpm >= requiredSpeedRpm);
    if (rows.length === 0) {
      const maxRpm = Math.max(...beforeSpeedFilter.map((r) => r.limitSpeedRpm));
      return {
        ok: false,
        error: `d=${boreDiameterMm} mm 满足 Cr 约束的型号最高极限转速仅 ${maxRpm} rpm，不满足工作转速 ${requiredSpeedRpm} rpm`,
        supportedBoreDiametersMm,
      };
    }
  }

  return { ok: true, rows };
}
