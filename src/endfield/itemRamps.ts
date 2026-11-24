import * as THREE from "three";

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

/** 已放置物品的坡面对 (x,z) 的支撑高度；该点上方坡面比脚高一步以上时不生效（人从下面走过）。 */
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

/** 摆放网格的真实表面支撑（f3d 零件/装配、武器道具等）：从脚上方一步高度向下打射线，
 * 命中的最高表面算地面。与坡面同一规则——高过脚一步的面被射线起点挡在下面，人从底下走过不受影响。
 * XZ 先用包围盒粗筛，通常每帧只对 0-2 件物品真正打射线。蒙皮模型跳过（射线不走蒙皮姿态）。 */
const _groundRay = new THREE.Raycaster();
_groundRay.ray.direction.set(0, -1, 0);
const _groundBox = new THREE.Box3();

export function itemMeshHeight(x: number, z: number, footY: number, meshes: Iterable<THREE.Object3D>): number {
  let h = -Infinity;
  const top = footY + RAMP_STEP;
  for (const m of meshes) {
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) continue;
    _groundBox.setFromObject(m);
    if (x < _groundBox.min.x - 0.5 || x > _groundBox.max.x + 0.5 || z < _groundBox.min.z - 0.5 || z > _groundBox.max.z + 0.5) continue;
    if (_groundBox.min.y > top) continue;
    _groundRay.ray.origin.set(x, top, z);
    _groundRay.far = top - _groundBox.min.y + 1;
    const hits = _groundRay.intersectObject(m, true);
    for (const hit of hits) {
      // 隐藏子件不支撑站立：命中点沿父链有 invisible 就跳过
      let o: THREE.Object3D | null = hit.object;
      let visible = true;
      while (o) {
        if (!o.visible) { visible = false; break; }
        o = o.parent;
      }
      if (!visible) continue;
      if (hit.point.y > h) h = hit.point.y;
      break;
    }
  }
  return h === -Infinity ? 0 : h;
}
