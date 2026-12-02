/** Shared store between the in-canvas QuadRobot and the DOM QuadPanel.
 * targets[] are per-joint radian goals in robot-quad.json legs x jointOrder order. */
import * as THREE from "three";

type Listener = () => void;
const listeners = new Set<Listener>();

export const JOINT_LABELS = ["偏航", "髋", "膝"] as const;
export const JOINT_COUNT = 12;

/** 驾驶台吸附在四足上的局部安装位（外层四足根节点坐标，单位=游戏世界单位）。 */
export type QuadMount = {
  localPosition: [number, number, number];
  localRotY: number;
};

/** 驾驶台坐人时，角色脚底原点在椅子局部系里的位置。 */
export const QUAD_SEAT_RIDER_OFFSET = new THREE.Vector3(0, -3.35, 0.35);

export const quadControl = {
  targets: new Array<number>(JOINT_COUNT).fill(0),
  /** rad limits per joint slot within a leg: [yaw, hip, knee] */
  limits: [[-0.7854, 0.7854], [-1.4, 1.4], [-1.4, 1.4]] as [number, number][],
  legNames: [] as string[],
  status: "四足仿真未启动",
  fallen: false,
  ready: false,
  /** Wired by QuadRobot: re-reset the physics session at spawn. */
  requestReset: () => {},
  /** Wired by QuadRobot: move the player next to the robot. */
  teleport: () => {},
  /** 自机模式：相机跟四足、手柄整包归舵机直控，人物与页面手柄输入静默 */
  selfMode: false,
  /** 相机跟随目标（四足根节点，QuadRobot 挂载时写入） */
  selfRoot: null as THREE.Object3D | null,
  /** 驾驶台模式：角色坐在椅子上 visibly 跟随四足，而不是进入隐藏人物的实验自机 */
  seatMode: false,
  seatObject: null as THREE.Object3D | null,
  seatItemId: null as string | null,
  /** 四足实体编辑态：active=正常仿真，carried=被玩家拿起挪位，removed=本场景内删除隐藏 */
  entityMode: "active" as "active" | "carried" | "removed",
  /** Wired by QuadRobot：对象菜单里的拿起/放下/取消/删除四足。 */
  pickupEntity: () => false as boolean,
  placeCarriedEntity: () => false as boolean,
  cancelCarriedEntity: () => false as boolean,
  removeEntity: () => false as boolean,
  /** 体型倍数：试验场=1，村庄等普通场景放大到可骑乘级别。安装位高度/吸附半径随它缩放。 */
  bodyScale: 1,
  /** Wired by QuadRobot：在指定地面位置唤醒/重置活四足（静态摆件变活、存档恢复用）。 */
  spawnEntityAt: (_x: number, _z: number) => false as boolean,
  /** 手柄当前驱动的腿：-1=全腿，0..3 = legs 顺序 */
  selLeg: -1,
  /** 手柄当前驱动的关节：-1=全关节（摇杆三轴分管偏航/髋/膝），0..2=单关节（只左摇杆Y驱动那一路电机） */
  selJoint: -1,
  /** 步行模式（selLeg<0 && selJoint<0）：体坐标速度指令 [前进m/s, 侧移m/s, 转rad/s]，仿真端跑爬行步态 */
  walk: [0, 0, 0] as number[],
  /** quadPad 每帧维护：true=全腿全关节=步行模式 */
  walking: false,
  /** 步行模式使用的仿真步态：crawl=quadruped-stairs 平地冠军爬行，baseline=默认爬行 */
  gait: "crawl" as "crawl" | "baseline",
};

export function setQuadEntityMode(mode: "active" | "carried" | "removed") {
  if (quadControl.entityMode === mode) return;
  quadControl.entityMode = mode;
  quadNotify();
}

export function setQuadGait(gait: "crawl" | "baseline") {
  if (quadControl.gait === gait) return;
  quadControl.gait = gait;
  quadNotify();
}

export function setQuadSelfMode(on: boolean) {
  if (quadControl.selfMode === on && (on || !quadControl.seatMode)) return;
  quadControl.selfMode = on;
  if (on) { quadControl.selLeg = -1; quadControl.selJoint = -1; }
  if (!on) {
    quadControl.seatMode = false;
    quadControl.seatObject = null;
    quadControl.seatItemId = null;
  }
  quadNotify();
}

/** 坐上/离开驾驶台。坐上时仍复用四足自机的输入与相机链路，但角色保持可见并摆坐姿。 */
export function setQuadSeatMode(on: boolean, object?: THREE.Object3D | null, itemId?: string | null) {
  if (on) {
    if (!quadControl.selfRoot || !object) return false;
    quadControl.seatMode = true;
    quadControl.seatObject = object;
    quadControl.seatItemId = itemId ?? null;
    quadControl.selfMode = true;
    quadControl.selLeg = -1;
    quadControl.selJoint = -1;
    quadNotify();
    return true;
  }
  if (!quadControl.seatMode && !quadControl.seatObject) return true;
  quadControl.seatMode = false;
  quadControl.seatObject = null;
  quadControl.seatItemId = null;
  quadControl.selfMode = false;
  quadNotify();
  return true;
}

/** 放下驾驶台时尝试吸附：落点水平接近四足躯干就固定到背架标准位。 */
export function quadMountForDrop(x: number, y: number, z: number): QuadMount | null {
  const root = quadControl.selfRoot;
  if (!root || quadControl.entityMode === "removed" || !root.visible) return null;
  root.updateWorldMatrix(true, false);
  const local = root.worldToLocal(new THREE.Vector3(x, y, z));
  // 驾驶台比 0.2m 级机体宽，判定放宽到椅子边沿；真正安装位始终收在躯干中心。
  if (Math.hypot(local.x, local.z) > 8 * quadControl.bodyScale) return null;
  return { localPosition: [0, 0.45 * quadControl.bodyScale, 0], localRotY: 0 };
}

const mountWorld = new THREE.Vector3();
const mountQuat = new THREE.Quaternion();
const mountYaw = new THREE.Quaternion();
const mountUp = new THREE.Vector3(0, 1, 0);
const mountLocal = new THREE.Vector3();

function quadMountLocal(mount: QuadMount): THREE.Vector3 {
  mountLocal.fromArray(mount.localPosition);
  if (Math.abs(mountLocal.x) < 1e-6 && Math.abs(mountLocal.z) < 1e-6) mountLocal.y = 0.45 * quadControl.bodyScale;
  return mountLocal;
}

/** 把一个场景物体按 QuadMount 贴到当前四足根节点上；返回 false=四足尚未挂载。 */
export function applyQuadMount(mount: QuadMount, target: THREE.Object3D): boolean {
  const root = quadControl.selfRoot;
  if (!root || quadControl.entityMode === "removed" || !root.visible) return false;
  root.updateWorldMatrix(true, false);
  mountWorld.copy(quadMountLocal(mount)).applyMatrix4(root.matrixWorld);
  target.position.copy(mountWorld);
  root.getWorldQuaternion(mountQuat);
  mountYaw.setFromAxisAngle(mountUp, mount.localRotY);
  target.quaternion.copy(mountQuat).multiply(mountYaw);
  return true;
}

/** 安装位当前的世界坐标（只用于存档/就近判定，不改物体）。 */
export function quadMountWorldPosition(mount: QuadMount): [number, number, number] | null {
  const root = quadControl.selfRoot;
  if (!root) return null;
  root.updateWorldMatrix(true, false);
  mountWorld.copy(quadMountLocal(mount)).applyMatrix4(root.matrixWorld);
  return [mountWorld.x, mountWorld.y, mountWorld.z];
}
export function setQuadSelLeg(leg: number) {
  if (quadControl.selLeg === leg) return;
  quadControl.selLeg = leg;
  quadNotify();
}
export function setQuadSelJoint(joint: number) {
  if (quadControl.selJoint === joint) return;
  quadControl.selJoint = joint;
  quadNotify();
}

export function quadNotify() {
  for (const l of listeners) l();
}
export function onQuadChange(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function setQuadTargets(targets: number[]) {
  quadControl.targets = targets.slice(0, JOINT_COUNT);
  quadNotify();
}
export function setQuadStatus(status: string) {
  if (quadControl.status === status) return;
  quadControl.status = status;
  quadNotify();
}
