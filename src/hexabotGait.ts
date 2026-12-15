/**
 * 四足「慢速爬行」步态（实机用）。
 *
 * 运动学常数和爬行步态取自 quadruped-stairs 的 robot-quad.json + quad_direct.py（18/12 DOF 同一套
 * CAD 定义）；这里只做平地慢爬——每次只抬一条腿、其余三条支撑，步幅小、周期长。
 * 坐标：CAD X 右 / Y 后 / Z 上，单位米、弧度；前进 = -Y。
 */

type Vec3 = [number, number, number];
type JointTriple = [number, number, number];

const LINKS = {
  coxaM: 0.06,
  hipZ: 0,
  upperM: 0.11,
  upperPitchRad: 0.3,
  lowerM: 0.22,
  lowerPitchRad: -1.1994,
};

const LEGS: { id: string; anchorM: Vec3; yawRad: number }[] = [
  { id: "LF", anchorM: [-0.09, -0.087, 0], yawRad: -2.356194490192345 },
  { id: "RF", anchorM: [0.09, -0.087, 0], yawRad: -0.7853981633974483 },
  { id: "LR", anchorM: [-0.09, 0.087, 0], yawRad: 2.356194490192345 },
  { id: "RR", anchorM: [0.09, 0.087, 0], yawRad: 0.7853981633974483 },
];

const JOINT_LIMITS: [number, number][] = [
  [-0.7854, 0.7854],
  [-1.4, 1.4],
  [-1.4, 1.4],
];

export type CrawlGaitParams = {
  /** 一个完整周期（四条腿各摆一次）的秒数 */
  periodS: number;
  /** 支撑相占比；0.75 = 同一时刻只有一条腿在摆动 */
  duty: number;
  /** 前进速度（米/秒），由它换算步幅 */
  speedMps: number;
  /** 摆动腿抬高（米） */
  liftM: number;
  /** 起步时从当前姿势平滑过渡到步态的秒数 */
  rampS: number;
  /** 摆腿顺序（腿下标：0 左前 / 1 右前 / 2 左后 / 3 右后） */
  order: number[];
};

/** 足够慢的平地爬行：约 1.5 cm/s，一个周期 3.6 秒，只抬 18mm。 */
export const CRAWL_GAIT: CrawlGaitParams = {
  periodS: 3.6,
  duty: 0.75,
  speedMps: 0.015,
  liftM: 0.018,
  rampS: 1.5,
  order: [2, 0, 3, 1],
};

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function smoothstep(value: number): number {
  const x = clamp(value, 0, 1);
  return x * x * (3 - 2 * x);
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function rz(yaw: number, v: Vec3): Vec3 {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
}

function ry(pitch: number, v: Vec3): Vec3 {
  const c = Math.cos(pitch), s = Math.sin(pitch);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
}

const COXA: Vec3 = [LINKS.coxaM, 0, LINKS.hipZ];
const UPPER: Vec3 = [
  LINKS.upperM * Math.cos(LINKS.upperPitchRad),
  0,
  LINKS.upperM * Math.sin(LINKS.upperPitchRad),
];
const LOWER: Vec3 = [
  LINKS.lowerM * Math.cos(LINKS.lowerPitchRad),
  0,
  LINKS.lowerM * Math.sin(LINKS.lowerPitchRad),
];

/** 正运动学：腿部关节角（相对 CAD 零位）→ 足端在躯干坐标系里的位置。 */
export function footPosition(legIndex: number, q: JointTriple): Vec3 {
  const leg = LEGS[legIndex];
  const local = add(COXA, ry(q[1], add(UPPER, ry(q[2], LOWER))));
  return add(leg.anchorM, rz(leg.yawRad + q[0], local));
}

/** 逆运动学：躯干坐标系里的足端目标 → 三个关节角（与仿真 ik() 同一分支）。 */
export function inverseLeg(legIndex: number, target: Vec3): JointTriple {
  const leg = LEGS[legIndex];
  const p = sub(target, leg.anchorM);
  const yaw = mod(Math.atan2(p[1], p[0]) - leg.yawRad + Math.PI, Math.PI * 2) - Math.PI;
  const r = Math.hypot(p[0], p[1]) - LINKS.coxaM;
  const z = p[2] - LINKS.hipZ;
  const a = LINKS.upperM;
  const b = LINKS.lowerM;
  const cosine = (r * r + z * z - a * a - b * b) / (2 * a * b);
  const elbow = -Math.acos(clamp(cosine, -1, 1));
  const alpha = Math.atan2(z, r) - Math.atan2(b * Math.sin(elbow), a + b * Math.cos(elbow));
  return [
    yaw,
    LINKS.upperPitchRad - alpha,
    LINKS.lowerPitchRad - LINKS.upperPitchRad - elbow,
  ];
}

/**
 * 生成某一时刻 12 路关节目标角（弧度，按通道顺序：四腿 × [偏航, 髋, 膝]）。
 * baseQ 是「0 位」捕获的关节角（页面 profile 的 zeroPoses.quad）；home 足位由它在运动学上算出。
 * startQ 可选：起步时从它平滑过渡，避免第一帧瞬跳。
 */
export function buildCrawlTargets(
  baseQ: number[],
  tSec: number,
  startQ?: number[],
  params: CrawlGaitParams = CRAWL_GAIT,
): number[] {
  if (baseQ.length !== 12) throw new Error(`四足爬行需要 12 个基准关节角，实际 ${baseQ.length}`);
  const amp = (params.speedMps * params.periodS * params.duty) / 2;
  const gaitRamp = smoothstep(tSec / Math.max(0.001, params.rampS));
  const blend = startQ && startQ.length === 12 ? smoothstep(tSec / Math.max(0.001, params.rampS)) : 1;
  const target: number[] = new Array(12).fill(0);
  for (let leg = 0; leg < 4; leg += 1) {
    const base: JointTriple = [baseQ[leg * 3], baseQ[leg * 3 + 1], baseQ[leg * 3 + 2]];
    const home = footPosition(leg, base);
    const slot = Math.max(0, params.order.indexOf(leg));
    const phase = mod(tSec / params.periodS - slot / 4, 1);
    let forward = 0;
    let lift = 0;
    if (phase < params.duty) {
      forward = amp - (2 * amp * phase) / params.duty;
    } else {
      const u = (phase - params.duty) / (1 - params.duty);
      const w = smoothstep(u);
      forward = -amp + 2 * amp * w;
      lift = params.liftM * Math.sin(Math.PI * u);
    }
    // 前进 = -Y；支撑相足端在躯干系里向后漂，摆动相抬腿再前送。
    const foot: Vec3 = [
      home[0],
      home[1] - forward * gaitRamp,
      home[2] + lift * gaitRamp,
    ];
    const q = inverseLeg(leg, foot);
    for (let joint = 0; joint < 3; joint += 1) {
      const [low, high] = JOINT_LIMITS[joint];
      const clamped = clamp(q[joint], low, high);
      const index = leg * 3 + joint;
      target[index] = startQ && startQ.length === 12
        ? startQ[index] + (clamped - startQ[index]) * blend
        : clamped;
    }
  }
  return target;
}

/**
 * 关节角 → 舵机界面角度（0..240）。
 * 页面里 关节角 = 0 位基准 + (界面角度 - 中位) × 方向；反解即可。
 */
export function servoAnglesFromJoints(
  channels: { center: number; dir: 1 | -1; minAngle: number; maxAngle: number }[],
  baseQ: number[],
  targetQ: number[],
): number[] {
  return channels.map((channel, index) => {
    const base = baseQ[index] ?? 0;
    const q = targetQ[index] ?? base;
    const angle = channel.center + ((q - base) * channel.dir * 180) / Math.PI;
    return clamp(angle, channel.minAngle, channel.maxAngle);
  });
}
