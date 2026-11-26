/** Shared store between the in-canvas QuadRobot and the DOM QuadPanel.
 * targets[] are per-joint radian goals in robot-quad.json legs x jointOrder order. */
type Listener = () => void;
const listeners = new Set<Listener>();

export const JOINT_LABELS = ["偏航", "髋", "膝"] as const;
export const JOINT_COUNT = 12;

export const quadControl = {
  targets: new Array<number>(JOINT_COUNT).fill(0),
  /** rad limits per joint slot within a leg: [yaw, hip, knee] */
  limits: [[-1, 1], [-1.4, 1.4], [-1.4, 1.4]] as [number, number][],
  legNames: [] as string[],
  status: "四足仿真未启动",
  fallen: false,
  ready: false,
  /** Wired by QuadRobot: re-reset the physics session at spawn. */
  requestReset: () => {},
  /** Wired by QuadRobot: move the player next to the robot. */
  teleport: () => {},
};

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
