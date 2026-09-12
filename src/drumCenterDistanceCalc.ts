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

/** 模型装配中心距默认留隙（mm）：只防装配拉死，不补偿链条磨损伸长。 */
export const DEFAULT_MODEL_CLEARANCE_MM = 0.2;

/**
 * 用于模型的中心距：设计参考值去掉第二位小数（截尾去尾数）后再减留隙（默认 0.2）。
 * 结果恒为 1 位小数，且比设计参考值小 0.2~0.25mm。
 */
export function getDrumModelCenterDistanceMm(
  centerDistanceParameterMm: number,
  clearanceMm: number = DEFAULT_MODEL_CLEARANCE_MM,
): number {
  // +1e-9 消 495.3 这类二进制存储略小于十进制值导致的截尾偏差
  const truncatedMm = Math.floor(centerDistanceParameterMm * 10 + 1e-9) / 10;
  return Math.round((truncatedMm - clearanceMm) * 10) / 10;
}

export type DrumCenterDistanceAdvisory = {
  level: "warn" | "info";
  message: string;
};

/**
 * 正规链传动设计校核提示（ISO 10823 / 机械设计手册惯例）。
 * 同齿数布局小轮包角恒为 180°，天然满足 ≥120°，无需校核提示。
 */
export function getDrumCenterDistanceAdvisories(
  teeth: number,
  links: number,
): DrumCenterDistanceAdvisory[] {
  const advisories: DrumCenterDistanceAdvisory[] = [];
  if (links % 2 === 1) {
    advisories.push({
      level: "warn",
      message: "奇数节需要过渡链节（弯板链节），承载能力约降低 20%，优先选用偶数节",
    });
  }
  if ((links - teeth) % 2 !== 0) {
    advisories.push({
      level: "info",
      message: "节数与齿数奇偶不同，上下直线段相差半节、包角略偏 180°，由装配间隙与垂度吸收",
    });
  }
  const centerDistanceMm = (CHAIN_PITCH_MM * (links - teeth)) / 2;
  if (centerDistanceMm < 30 * CHAIN_PITCH_MM) {
    advisories.push({
      level: "info",
      message: "中心距低于通用推荐范围 (30~50)p（381~635mm）：紧凑布局可用，注意链节屈曲频繁与磨损维护",
    });
  } else if (centerDistanceMm > 50 * CHAIN_PITCH_MM) {
    advisories.push({
      level: "info",
      message: "中心距高于通用推荐范围 (30~50)p（381~635mm）：建议加张紧轮或托板控制链条垂度",
    });
  }
  return advisories;
}
