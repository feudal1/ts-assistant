/** Shared store between the in-canvas QuadRobot and the DOM QuadPanel.
 * targets[] are per-joint radian goals in robot-quad.json legs x jointOrder order. */
import type * as THREE from "three";

type Listener = () => void;
const listeners = new Set<Listener>();

export const JOINT_LABELS = ["偏航", "髋", "膝"] as const;
export const JOINT_COUNT = 12;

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

export function setQuadGait(gait: "crawl" | "baseline") {
  if (quadControl.gait === gait) return;
  quadControl.gait = gait;
  quadNotify();
}

export function setQuadSelfMode(on: boolean) {
  if (quadControl.selfMode === on) return;
  quadControl.selfMode = on;
  if (on) { quadControl.selLeg = -1; quadControl.selJoint = -1; }
  quadNotify();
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
