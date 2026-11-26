/** 四足自机的手柄驱动：比率控制——摇杆推多少，目标角按速率走多少。
 * LB/RB 循环选腿（全腿→左前→右前→左后→右后），左摇杆=偏航+髋、右摇杆=膝，
 * LT 按住微调（35% 速率）；A 站姿 / X 伏低 / Y 高抬腿 / B 退出自机。
 * 只在 quadControl.selfMode 时生效，页面层手柄输入同时被静默（EndfieldPage）。
 */
import { JOINT_COUNT, quadControl, quadNotify, setQuadSelLeg, setQuadSelfMode, setQuadTargets } from "./quadControl";

const DEAD = 0.18;
const TRIGGER = 0.55;
/** 满杆目标角速率 rad/s：偏航 / 髋 / 膝 */
const RATE = [0.9, 1.6, 1.6];
const FINE = 0.35;

function shape(v: number): number {
  const abs = Math.abs(v);
  if (abs <= DEAD) return 0;
  return Math.sign(v) * ((abs - DEAD) / (1 - DEAD));
}

function connectedPad(): Gamepad | null {
  for (const item of navigator.getGamepads?.() ?? []) {
    if (item && item.connected) return item;
  }
  return null;
}

const prev: boolean[] = [];

function pose(hip: number, knee: number) {
  const next = new Array<number>(JOINT_COUNT).fill(0);
  for (let leg = 0; leg < 4; leg++) { next[leg * 3 + 1] = hip; next[leg * 3 + 2] = knee; }
  setQuadTargets(next);
}

function cycleLeg(dir: 1 | -1) {
  // selLeg: -1..3，前移/后移一格
  let idx = quadControl.selLeg + dir;
  if (idx > 3) idx = -1;
  if (idx < -1) idx = 3;
  setQuadSelLeg(idx);
}

/** QuadRobot 每帧调用；非自机模式时只清边沿记录直接返回。 */
export function stepQuadPad(dt: number) {
  if (!quadControl.selfMode) { prev.length = 0; return; }
  const pad = connectedPad();
  if (!pad) { prev.length = 0; return; }
  const edge = (i: number) => {
    const v = (pad.buttons[i]?.pressed ?? false) || (pad.buttons[i]?.value ?? 0) > TRIGGER;
    const e = v && !prev[i];
    prev[i] = v;
    return e;
  };
  // 按钮边沿
  if (edge(4)) cycleLeg(-1);                                   // LB 上一条腿
  if (edge(5)) cycleLeg(1);                                    // RB 下一条腿
  if (edge(12)) setQuadSelLeg(-1);                             // 十字上 = 全腿
  if (edge(0)) pose(0, 0);                                     // A 站姿
  if (edge(2)) pose(-0.5, 0.65);                               // X 伏低
  if (edge(3)) pose(0.35, -0.45);                              // Y 高抬腿
  if (edge(1)) { setQuadSelfMode(false); return; }             // B 退出自机
  // 摇杆 → 目标角比率控制
  const ax = shape(pad.axes[0] ?? 0);
  const ay = shape(pad.axes[1] ?? 0);
  const rx = shape(pad.axes[2] ?? 0);
  const ry = shape(pad.axes[3] ?? 0);
  const yawIn = Math.max(-1, Math.min(1, ax + rx));
  if (Math.abs(yawIn) < 1e-3 && Math.abs(ay) < 1e-3 && Math.abs(ry) < 1e-3) return;
  const fine = ((pad.buttons[6]?.pressed ?? false) || (pad.buttons[6]?.value ?? 0) > TRIGGER) ? FINE : 1;
  const legs = quadControl.selLeg < 0 ? [0, 1, 2, 3] : [quadControl.selLeg];
  const t = quadControl.targets;
  const lim = quadControl.limits;
  let dirty = false;
  for (const leg of legs) {
    const n0 = Math.min(lim[0][1], Math.max(lim[0][0], t[leg * 3] + yawIn * RATE[0] * fine * dt));
    const n1 = Math.min(lim[1][1], Math.max(lim[1][0], t[leg * 3 + 1] - ay * RATE[1] * fine * dt));
    const n2 = Math.min(lim[2][1], Math.max(lim[2][0], t[leg * 3 + 2] + ry * RATE[2] * fine * dt));
    if (n0 !== t[leg * 3]) { t[leg * 3] = n0; dirty = true; }
    if (n1 !== t[leg * 3 + 1]) { t[leg * 3 + 1] = n1; dirty = true; }
    if (n2 !== t[leg * 3 + 2]) { t[leg * 3 + 2] = n2; dirty = true; }
  }
  // 目标原地改动物理层下个 tick 就吃；节流 4Hz 通知面板刷新读数
  if (dirty) {
    const now = performance.now();
    if (now - lastNotify > 250) { lastNotify = now; quadNotify(); }
  }
}
let lastNotify = 0;
