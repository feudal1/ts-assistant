import * as THREE from "three";
import { normalizeBoneKey } from "./modelLoader";

type AimRig = {
  rightArm: THREE.Object3D | null;
  rightForearm: THREE.Object3D | null;
  rightHand: THREE.Object3D | null;
  skeletal: boolean;
  restQuats: Map<THREE.Object3D, THREE.Quaternion>;
};

const rigCache = new WeakMap<THREE.Object3D, AimRig>();
const targetEuler = new THREE.Euler();
const targetQuat = new THREE.Quaternion();

function collectAimRig(object: THREE.Object3D): AimRig {
  const cached = rigCache.get(object);
  if (cached) return cached;
  const nodes: THREE.Object3D[] = [];
  const seen = new Set<THREE.Object3D>();
  const push = (node: THREE.Object3D) => {
    if (seen.has(node)) return;
    seen.add(node);
    nodes.push(node);
  };
  object.traverse((child) => {
    const skinned = child as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh && skinned.skeleton) skinned.skeleton.bones.forEach(push);
    if (child.userData.limb) push(child);
  });
  const direct = object as THREE.SkinnedMesh;
  if (direct.isSkinnedMesh && direct.skeleton) direct.skeleton.bones.forEach(push);
  const byKey = new Map<string, THREE.Object3D>();
  for (const node of nodes) {
    const key = normalizeBoneKey(node.name);
    if (!byKey.has(key)) byKey.set(key, node);
  }
  const rig: AimRig = {
    rightArm: byKey.get("upperarmR") ?? null,
    rightForearm: byKey.get("forearmR") ?? null,
    rightHand: byKey.get("handR") ?? null,
    skeletal: nodes.some((node) => (node as THREE.Bone).isBone),
    restQuats: new Map(),
  };
  for (const node of [rig.rightArm, rig.rightForearm, rig.rightHand]) {
    if (node) rig.restQuats.set(node, node.quaternion.clone());
  }
  rigCache.set(object, rig);
  return rig;
}

function slerpNode(node: THREE.Object3D | null, x: number, y: number, z: number, blend: number) {
  if (!node) return;
  targetEuler.set(x, y, z);
  targetQuat.setFromEuler(targetEuler);
  node.quaternion.slerp(targetQuat, blend);
}

/** 在动画/IK 更新后叠瞄准姿势：右臂抬平指向准星，训练手枪先按单手射击处理。 */
export function applyAimPose(object: THREE.Object3D, blend: number) {
  const rig = collectAimRig(object);
  if (!rig.skeletal) {
    // 方块小人的普通 Group 不会被动画系统每帧重写；必须从缓存的垂手姿势插值，
    // 否则松开 LT 后手臂会永远停在最后写入的瞄准角。
    const node = rig.rightArm;
    if (!node) return;
    const rest = rig.restQuats.get(node);
    if (!rest) return;
    if (blend <= 0.001) {
      node.quaternion.copy(rest);
      return;
    }
    targetEuler.set(-1.38, 0, 0);
    targetQuat.setFromEuler(targetEuler);
    node.quaternion.copy(rest).slerp(targetQuat, blend);
    return;
  }
  if (blend <= 0.001) return;
  // MMD 骨骼里 +Z 是垂手纠正、-X 把手臂往前抬（与内置 locomotion 同一套方向约定）。
  slerpNode(rig.rightArm, -1.34, 0.04, 1.16, blend);
  slerpNode(rig.rightForearm, -0.24, 0, 0, blend);
}

/** 右手/枪握把的世界位置。方块小人没有手腕骨，就取上臂组末端的小手方块。 */
export function aimHandWorldPosition(object: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 | null {
  const rig = collectAimRig(object);
  if (rig.rightHand) return rig.rightHand.getWorldPosition(out);
  if (!rig.skeletal && rig.rightArm) return rig.rightArm.localToWorld(out.set(0, -0.5, 0.03));
  if (rig.rightForearm) return rig.rightForearm.getWorldPosition(out);
  if (rig.rightArm) return rig.rightArm.getWorldPosition(out);
  return null;
}
