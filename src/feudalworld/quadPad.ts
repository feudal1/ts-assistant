/** 四足自机的手柄驱动：比率控制——摇杆推多少，目标角按速率走多少。
 * 12 电机分配 = 腿×关节两级选择：LB/RB 循环选腿（全腿→左前→右前→左后→右后），
 * 十字左/右循环选关节（全关节→偏航→髋→膝），RS按下回全腿+全关节。
 * 全关节时左摇杆X=偏航绝对位（左右直接映射 ±45°，松杆回中）、左摇杆Y=髋速率、
 * 十字上/下与 LT/RT=膝增减（LT下 RT上，模拟量按压力变速；右摇杆留给视角环绕）；
 * 选中单关节=锁单个电机：左摇杆Y 或 LT/RT 驱动「选中腿×选中关节」那一路
 * （全腿时按左前腿算，LB/RB 此时只在 4 条腿里循环）——摇一次只动一个电机。
 * Back/视图键=复位仿真；A 站姿 / X 伏低 / Y 高抬腿 / B 退出自机。
 * 只在 quadControl.selfMode 时生效，页面层手柄输入同时被静默（EndfieldPage）。
 */
import { JOINT_COUNT, quadControl, quadNotify, setQuadSelJoint, setQuadSelLeg, setQuadSelfMode, setQuadTargets } from "./quadControl";

const DEAD = 0.18;
const TRIGGER = 0.55;
const TRIG_DEAD = 0.12;
/** 满杆目标角速率 rad/s：偏航 / 髋 / 膝 */
const RATE = [0.9, 1.6, 1.6];
/** 偏航绝对位：左右满杆 = ±45°（真舵机行程） */
const YAW_ABS = Math.PI / 4;

function shape(v: number): number {
  const abs = Math.abs(v);
  if (abs <= DEAD) return 0;
  return Math.sign(v) * ((abs - DEAD) / (1 - DEAD));
}

function shapeWalkTurn(v: number): number {
  const shaped = shape(v);
  return shaped * shaped * shaped;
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
  // selLeg: -1..3；单关节模式下没有「全腿」，只在 0..3 里循环
  const lo = quadControl.selJoint >= 0 ? 0 : -1;
  let idx = quadControl.selLeg + dir;
  if (idx > 3) idx = lo;
  if (idx < lo) idx = 3;
  setQuadSelLeg(idx);
}

function cycleJoint(dir: 1 | -1) {
  // selJoint: -1..2 = 全关节/偏航/髋/膝
  let idx = quadControl.selJoint + dir;
  if (idx > 2) idx = -1;
  if (idx < -1) idx = 2;
  setQuadSelJoint(idx);
}

export type QuadKeyboardDrive = { x: number; y: number };

/** QuadRobot 每帧调用；非自机模式时只清边沿记录直接返回。keyboard 是 WASD/方向键的摇杆等效量，供驾驶台键盘驾驶。 */
export function stepQuadPad(dt: number, keyboard?: QuadKeyboardDrive) {
  if (!quadControl.selfMode) {
    // 非自机时也记录按键电平：用手柄 X 走近上车，下一帧不会因 prev 为空把同一个 X 当成“伏低”。
    const idlePad = connectedPad();
    if (idlePad) {
      idlePad.buttons.forEach((button, index) => {
        prev[index] = Boolean(button?.pressed) || (button?.value ?? 0) > TRIGGER;
      });
    } else prev.length = 0;
    quadControl.walking = false;
    quadControl.walk[0] = quadControl.walk[1] = quadControl.walk[2] = 0;
    return;
  }
  const pad = connectedPad();
  if (!pad) {
    prev.length = 0;
    const kx = Math.max(-1, Math.min(1, keyboard?.x ?? 0));
    const ky = Math.max(-1, Math.min(1, keyboard?.y ?? 0));
    // walking 表示当前处于「全腿全关节步行模式」，不是“正在输入”；
    // 松开键盘也要保持 true，让实际关节角回同步到舵机目标，停车不弹回旧姿势。
    quadControl.walking = quadControl.selLeg < 0 && quadControl.selJoint < 0;
    if (quadControl.walking) {
      quadControl.walk[0] = -ky * 0.12;
      quadControl.walk[1] = 0;
      quadControl.walk[2] = kx * 0.6;
    } else {
      quadControl.walk[0] = quadControl.walk[1] = quadControl.walk[2] = 0;
    }
    return;
  }
  const edge = (i: number) => {
    const v = (pad.buttons[i]?.pressed ?? false) || (pad.buttons[i]?.value ?? 0) > TRIGGER;
    const e = v && !prev[i];
    prev[i] = v;
    return e;
  };
  // 按钮边沿
  if (edge(4)) cycleLeg(-1);                                   // LB 上一条腿
  if (edge(5)) cycleLeg(1);                                    // RB 下一条腿
  if (edge(14)) cycleJoint(-1);                                // 十字左 上一个关节
  if (edge(15)) cycleJoint(1);                                 // 十字右 下一个关节
  if (edge(10)) { setQuadSelLeg(-1); setQuadSelJoint(-1); }    // RS按下 = 全腿+全关节
  if (edge(8)) quadControl.requestReset();                     // Back/视图键 = 复位仿真
  if (edge(0)) pose(0, 0);                                     // A 站姿
  if (edge(2)) pose(-0.5, 0.65);                               // X 伏低
  if (edge(3)) pose(0.35, -0.45);                              // Y 高抬腿
  if (edge(1)) { setQuadSelfMode(false); return; }             // B 退出自机
  // 摇杆 → 目标角比率控制（右摇杆留给相机环绕，归 CharacterController 管）
  const ax = shape(pad.axes[0] ?? 0);
  const ay = shape(pad.axes[1] ?? 0);
  // 全腿+全关节 = 步行模式：左摇杆变速度指令（Y前进/X转向），仿真端跑爬行步态；
  // 选中任何腿或关节就退回舵机直控
  quadControl.walking = quadControl.selLeg < 0 && quadControl.selJoint < 0;
  if (quadControl.walking) {
    // 键盘有输入时整组优先键盘；手柄摇杆漂移不应把 W/S 前进量抵消掉或夹进转向。
    const useKeyboard = Boolean(keyboard?.x || keyboard?.y);
    const kx = Math.max(-1, Math.min(1, useKeyboard ? keyboard?.x ?? 0 : shapeWalkTurn(pad.axes[0] ?? 0)));
    const ky = Math.max(-1, Math.min(1, useKeyboard ? keyboard?.y ?? 0 : ay));
    quadControl.walk[0] = -ky * 0.12;
    quadControl.walk[1] = 0;
    quadControl.walk[2] = kx * 0.6;
    return;
  }
  quadControl.walk[0] = quadControl.walk[1] = quadControl.walk[2] = 0;
  // LT/RT 模拟量上下：LT压=减 RT压=增，按压力变速
  const lt = pad.buttons[6]?.value ?? 0;
  const rt = pad.buttons[7]?.value ?? 0;
  const trigIn = (rt > TRIG_DEAD ? rt : 0) - (lt > TRIG_DEAD ? lt : 0);
  // 十字上/下按住 = 膝增减（与 LT/RT 叠加，右摇杆让位给视角后的新家）
  const kneeIn = (pad.buttons[12]?.pressed ? 1 : 0) - (pad.buttons[13]?.pressed ? 1 : 0)
    + trigIn;
  // 单关节模式 = 单个电机：有效腿取选中腿（全腿时按左前腿算），只驱动那一路
  const legs = quadControl.selJoint >= 0
    ? [Math.max(0, quadControl.selLeg)]
    : quadControl.selLeg < 0 ? [0, 1, 2, 3] : [quadControl.selLeg];
  const t = quadControl.targets;
  const lim = quadControl.limits;
  let dirty = false;
  const drive = (leg: number, joint: number, input: number, sign: 1 | -1) => {
    const cur = t[leg * 3 + joint];
    const next = Math.min(lim[joint][1], Math.max(lim[joint][0], cur + input * RATE[joint] * dt * sign));
    if (next !== cur) { t[leg * 3 + joint] = next; dirty = true; }
  };
  // 偏航绝对位：杆量直接映射 ±45°，目标角按 RATE 平滑逼近（松杆回中不弹跳）
  const driveYawAbs = (leg: number) => {
    const goal = Math.min(lim[0][1], Math.max(lim[0][0], -ax * YAW_ABS));
    const cur = t[leg * 3];
    const step = Math.min(RATE[0] * dt, Math.abs(goal - cur));
    const next = cur + step * Math.sign(goal - cur);
    if (next !== cur) { t[leg * 3] = next; dirty = true; }
  };
  const selJoint = quadControl.selJoint;
  if (selJoint >= 0) {
    // 单关节模式：左摇杆Y 或 LT/RT 驱动选中的那一路电机，一次只动一个（前推/RT=增大）
    const input = -ay + trigIn;
    if (Math.abs(input) < 1e-3 && kneeIn === 0) return;
    for (const leg of legs) { drive(leg, selJoint, input, 1); drive(leg, 2, kneeIn - trigIn, 1); }
  } else {
    // 全关节：一轴一电机——左X=偏航(±45°绝对位)、左Y=髋、十字上下/LT·RT=膝
    if (Math.abs(ax) < 1e-3 && Math.abs(ay) < 1e-3 && Math.abs(kneeIn) < 1e-3) return;
    for (const leg of legs) { driveYawAbs(leg); drive(leg, 1, ay, -1); drive(leg, 2, kneeIn, 1); }
  }
  // 目标原地改动物理层下个 tick 就吃；节流 4Hz 通知面板刷新读数
  if (dirty) {
    const now = performance.now();
    if (now - lastNotify > 250) { lastNotify = now; quadNotify(); }
  }
}
let lastNotify = 0;
