/** 可行走斜面：物品局部一条，摆上地面后世界坐标一条。人物踩着坡面升高，高差超一步够不着就不抬脚。 */

/** 物品自带的斜面（物品局部坐标；yaw=0 表示沿物品 +z 方向升高）。 */
export type ItemRamp = {
  /** 坡顶朝向（相对物品朝向的偏转） */
  yaw: number;
  /** 沿坡半长（水平投影） */
  halfLen: number;
  /** 半宽 */
  halfWid: number;
  /** 底边高度 / 顶边高度（世界单位，物品落地 y=0 起算） */
  h0: number;
  h1: number;
};

/** 摆进场景的斜面：旋转后的坡向 + 落点中心 + 物品基准高度（悬空平台等 >0）。 */
export type WorldRamp = ItemRamp & { cx: number; cz: number; baseY: number };

/** 与 village 台阶同一档步高（0.24 × 12.5 ≈ 24cm）：高差再大就算跨不上。 */
const RAMP_STEP = 3;

/** 已放置物品的坡面在 (x,z) 的支撑高度；该点上方坡面比脚高一步以上时不生效（人从下面走过）。 */
export function itemRampHeight(x: number, z: number, footY: number, ramps: WorldRamp[]): number {
  let h = -Infinity;
  for (const r of ramps) {
    const dx = x - r.cx;
    const dz = z - r.cz;
    const s = Math.sin(r.yaw);
    const c = Math.cos(r.yaw);
    const u = dx * s + dz * c;
    const v = dx * c - dz * s;
    if (Math.abs(u) > r.halfLen || Math.abs(v) > r.halfWid) continue;
    const here = r.baseY + r.h0 + ((r.h1 - r.h0) * (u + r.halfLen)) / (2 * r.halfLen);
    if (here > footY + RAMP_STEP) continue;
    if (here > h) h = here;
  }
  return h === -Infinity ? 0 : h;
}
