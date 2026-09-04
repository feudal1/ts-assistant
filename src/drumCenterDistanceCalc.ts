export type DrumCenterDistanceRow = {
  teeth: 11 | 14;
  links: number;
  centerDistanceParameterMm: number;
};

/** 08B 链条节距（mm）。 */
const CHAIN_PITCH_MM = 12.7;

/** 目录允许的最小中心距（= 5 个节距），对应最少节数 = 齿数 + 10；节数不设上限。 */
const MIN_CENTER_DISTANCE_MM = 63.5;

/**
 * 两滚筒端链轮同齿数，中心距 a = p·(L − z) / 2。
 * 08B 目录表（11 齿 21–42 节 / 14 齿 24–45 节）正是该公式的取值段，更多节数同样成立。
 */
export function calculateDrumCenterDistance(
  teeth: number,
  links: number,
): { ok: true; row: DrumCenterDistanceRow } | { ok: false; error: string } {
  if (teeth !== 11 && teeth !== 14) {
    return { ok: false, error: "Gear type must be 11 or 14 teeth" };
  }
  if (!Number.isInteger(links)) {
    return { ok: false, error: "Links must be an integer" };
  }
  const minLinks = teeth + (2 * MIN_CENTER_DISTANCE_MM) / CHAIN_PITCH_MM;
  if (links < minLinks) {
    return { ok: false, error: `${teeth} teeth needs at least ${minLinks} links` };
  }
  return {
    ok: true,
    row: {
      teeth,
      links,
      centerDistanceParameterMm: (CHAIN_PITCH_MM * (links - teeth)) / 2,
    },
  };
}

/**
 * 用于模型的中心距 = 中心距参数弧长 − 0.2（留间隙防链条拉死）。
 * 结果与 0.5 或整数相差不超过 0.1 时取该 0.5/整数，但不往上取整到更大的整数：
 * 101.6 → 101.4 → 取 101.5（而不是 102）。
 */
export function getDrumModelCenterDistanceMm(centerDistanceParameterMm: number): number {
  const valueMm = Math.round(centerDistanceParameterMm * 10) / 10 - 0.2;
  const snappedMm = Math.round(valueMm * 2) / 2;
  return Math.abs(valueMm - snappedMm) <= 0.1 + 1e-9 ? snappedMm : valueMm;
}
