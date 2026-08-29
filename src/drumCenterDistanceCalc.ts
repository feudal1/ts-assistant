export type DrumCenterDistanceRow = {
  teeth: 11 | 14;
  links: number;
  centerDistanceParameterMm: number;
};

const DRUM_CENTER_DISTANCE_ROWS: DrumCenterDistanceRow[] = [
  { teeth: 11, links: 21, centerDistanceParameterMm: 63.5 },
  { teeth: 11, links: 22, centerDistanceParameterMm: 69.85 },
  { teeth: 11, links: 23, centerDistanceParameterMm: 76.2 },
  { teeth: 11, links: 24, centerDistanceParameterMm: 82.55 },
  { teeth: 11, links: 25, centerDistanceParameterMm: 88.9 },
  { teeth: 11, links: 26, centerDistanceParameterMm: 95.25 },
  { teeth: 11, links: 27, centerDistanceParameterMm: 101.6 },
  { teeth: 11, links: 28, centerDistanceParameterMm: 107.95 },
  { teeth: 11, links: 29, centerDistanceParameterMm: 114.3 },
  { teeth: 11, links: 30, centerDistanceParameterMm: 120.65 },
  { teeth: 11, links: 31, centerDistanceParameterMm: 127 },
  { teeth: 11, links: 32, centerDistanceParameterMm: 133.35 },
  { teeth: 11, links: 33, centerDistanceParameterMm: 139.7 },
  { teeth: 11, links: 34, centerDistanceParameterMm: 146.05 },
  { teeth: 11, links: 35, centerDistanceParameterMm: 152.4 },
  { teeth: 11, links: 36, centerDistanceParameterMm: 158.75 },
  { teeth: 11, links: 37, centerDistanceParameterMm: 165.1 },
  { teeth: 11, links: 38, centerDistanceParameterMm: 171.45 },
  { teeth: 11, links: 39, centerDistanceParameterMm: 177.8 },
  { teeth: 11, links: 40, centerDistanceParameterMm: 184.15 },
  { teeth: 11, links: 41, centerDistanceParameterMm: 190.5 },
  { teeth: 11, links: 42, centerDistanceParameterMm: 196.85 },
  { teeth: 14, links: 24, centerDistanceParameterMm: 63.5 },
  { teeth: 14, links: 25, centerDistanceParameterMm: 69.85 },
  { teeth: 14, links: 26, centerDistanceParameterMm: 76.2 },
  { teeth: 14, links: 27, centerDistanceParameterMm: 82.55 },
  { teeth: 14, links: 28, centerDistanceParameterMm: 88.9 },
  { teeth: 14, links: 29, centerDistanceParameterMm: 95.25 },
  { teeth: 14, links: 30, centerDistanceParameterMm: 101.6 },
  { teeth: 14, links: 31, centerDistanceParameterMm: 107.95 },
  { teeth: 14, links: 32, centerDistanceParameterMm: 114.3 },
  { teeth: 14, links: 33, centerDistanceParameterMm: 120.65 },
  { teeth: 14, links: 34, centerDistanceParameterMm: 127 },
  { teeth: 14, links: 35, centerDistanceParameterMm: 133.35 },
  { teeth: 14, links: 36, centerDistanceParameterMm: 139.7 },
  { teeth: 14, links: 37, centerDistanceParameterMm: 146.05 },
  { teeth: 14, links: 38, centerDistanceParameterMm: 152.4 },
  { teeth: 14, links: 39, centerDistanceParameterMm: 158.75 },
  { teeth: 14, links: 40, centerDistanceParameterMm: 165.1 },
  { teeth: 14, links: 41, centerDistanceParameterMm: 171.45 },
  { teeth: 14, links: 42, centerDistanceParameterMm: 177.8 },
  { teeth: 14, links: 43, centerDistanceParameterMm: 184.15 },
  { teeth: 14, links: 44, centerDistanceParameterMm: 190.5 },
  { teeth: 14, links: 45, centerDistanceParameterMm: 196.85 },
];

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
  const row = DRUM_CENTER_DISTANCE_ROWS.find((item) => item.teeth === teeth && item.links === links);
  if (!row) {
    const available = DRUM_CENTER_DISTANCE_ROWS.filter((item) => item.teeth === teeth);
    return {
      ok: false,
      error: `${teeth} teeth supports ${available[0].links}-${available[available.length - 1].links} links`,
    };
  }
  return { ok: true, row };
}
