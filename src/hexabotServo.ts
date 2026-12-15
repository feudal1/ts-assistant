/** 12 路总线舵机控制台的数据模型（四足 4×3 / 六足 6×2 两种 12 舵机布局）。 */

export type HexabotLayoutId = "quad" | "hex";
export type ServoJointName = "yaw" | "hip" | "knee";

export type ServoChannel = {
  id: number;
  /** 界面上的舵机角度 0..240（也是下发给控制板的刻度换算来源） */
  angle: number;
  /** 虚拟模型方向：1 正常，-1 镜像安装 */
  dir: 1 | -1;
  /** 机械中位角（标准总线舵机 0..240° 取 120°） */
  center: number;
  minAngle: number;
  maxAngle: number;
  name: string;
  legName: string;
  joint: ServoJointName;
  legIndex: number;
  jointIndex: number;
};

export type ServoLayout = {
  id: HexabotLayoutId;
  name: string;
  detail: string;
  modelUrl: string;
  legs: string[];
  /** 每腿关节名（顺序与模型 definition.legs[]. joints 一致） */
  joints: ServoJointName[];
  /** 每腿各关节的弧度限位 */
  limitsRad: [number, number][];
  /** 模型里的关节总数（四足 12 / 六足 18，六足偏航固定在 0） */
  modelJoints: number;
  scale?: number;
};

export const HEXABOT_LAYOUTS: Record<HexabotLayoutId, ServoLayout> = {
  quad: {
    id: "quad",
    name: "四足 4×3 · 12 舵机",
    detail: "偏航 1-4 / 第二级髋 5,7,9,11 / 第三级膝 6,8,10,12（默认 ID，可在 ID/方向里改）",
    modelUrl: "/api/endfield/quad",
    legs: ["左前", "右前", "左后", "右后"],
    joints: ["yaw", "hip", "knee"],
    limitsRad: [
      [-0.7854, 0.7854],
      [-1.4, 1.4],
      [-1.4, 1.4],
    ],
    modelJoints: 12,
  },
  hex: {
    id: "hex",
    name: "六足 6×2 · 12 舵机",
    detail: "髋 / 膝两自由度；默认 1-6 髋、7-12 膝，可在 ID/方向里改",
    modelUrl: "/api/endfield/hexapod",
    legs: ["左前", "左中", "左后", "右前", "右中", "右后"],
    joints: ["hip", "knee"],
    limitsRad: [
      [-0.9, 0.9],
      [-0.8, 0.8],
    ],
    modelJoints: 18,
  },
};

export const JOINT_LABEL: Record<ServoJointName, string> = {
  yaw: "偏航",
  hip: "髋",
  knee: "膝",
};

export const DEFAULT_CENTER = 120;
export const ANGLE_MAX = 240;
export const TICKS_PER_DEG = 1000 / ANGLE_MAX;

/**
 * 四足默认站姿的 0 位角度（按通道顺序：左前/右前/左后/右后 × 偏航/髋/膝）。
 * 对应模型 CAD 零位：偏航打开（四足对角外展），髋/膝都是 0。
 * 由旧标定（中心 120°、零位偏航 ±45°、髋 0.3、膝 -0.1522 弧度）换算：
 * 新的 0 位 = 120 + (0 - 旧零位) × 180/π。
 */
export const DEFAULT_QUAD_CENTERS = [
  75, 102.81, 128.72,
  165, 102.81, 128.72,
  165, 102.81, 128.72,
  75, 102.81, 128.72,
];

export function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

export function angleRange(_layout: ServoLayout, _jointIndex: number, _center: number, _dir: 1 | -1): [number, number] {
  // 滑块代表总线舵机自己的 0..240° 行程；CAD 关节限位只在 jointAngles() 里约束虚拟模型。
  return [0, ANGLE_MAX];
}

export function makeChannels(layoutId: HexabotLayoutId, previous?: ServoChannel[]): ServoChannel[] {
  const layout = HEXABOT_LAYOUTS[layoutId];
  const channels: ServoChannel[] = [];
  layout.legs.forEach((legName, legIndex) => {
    layout.joints.forEach((joint, jointIndex) => {
      const index = legIndex * layout.joints.length + jointIndex;
      const old = previous?.[index];
      // 实机接线：1-4 偏航；5-6/7-8/9-10/11-12 是四条腿的「第二级髋 + 第三级膝」
      const id = layout.id === "quad"
        ? (jointIndex === 0 ? legIndex + 1 : 5 + legIndex * 2 + (jointIndex - 1))
        : legIndex * layout.joints.length + jointIndex + 1;
      const dir: 1 | -1 = old?.dir === -1 ? -1 : 1;
      const center = old?.center ?? (layout.id === "quad" ? DEFAULT_QUAD_CENTERS[index] : DEFAULT_CENTER);
      const [minAngle, maxAngle] = angleRange(layout, jointIndex, center, dir);
      channels.push({
        id,
        angle: old ? clamp(old.angle, minAngle, maxAngle) : center,
        dir,
        center,
        minAngle,
        maxAngle,
        name: `${legName}${JOINT_LABEL[joint]}`,
        legName,
        joint,
        legIndex,
        jointIndex,
      });
    });
  });
  return channels;
}

export function withChannel(layoutId: HexabotLayoutId, channel: ServoChannel, patch: Partial<ServoChannel>): ServoChannel {
  const layout = HEXABOT_LAYOUTS[layoutId];
  const next = { ...channel, ...patch };
  const [minAngle, maxAngle] = angleRange(layout, next.jointIndex, next.center, next.dir);
  next.minAngle = minAngle;
  next.maxAngle = maxAngle;
  next.angle = clamp(next.angle, minAngle, maxAngle);
  return next;
}

export function tickFromAngle(angle: number): number {
  return clamp(Math.round(angle * TICKS_PER_DEG), 0, 1000);
}

export function angleFromTick(tick: number): number {
  return clamp(tick / TICKS_PER_DEG, 0, ANGLE_MAX);
}

/** 通道角度 → 模型关节弧度（按模型腿/关节顺序展开；六足偏航补 0）。
 *  zeroPose 是 profile 里的基准关节角，滑块偏移都叠在它上面。 */
export function jointAngles(layoutId: HexabotLayoutId, channels: ServoChannel[], zeroPose?: number[]): number[] {
  const layout = HEXABOT_LAYOUTS[layoutId];
  const offsetOf = (channel: ServoChannel) =>
    ((channel.angle - channel.center) * channel.dir * Math.PI) / 180;
  const base = (index: number) => {
    const value = zeroPose?.[index];
    return Number.isFinite(value) ? Number(value) : 0;
  };
  if (layoutId === "quad") {
    return channels.map((channel, index) => clamp(
      base(index) + offsetOf(channel),
      layout.limitsRad[channel.jointIndex][0],
      layout.limitsRad[channel.jointIndex][1],
    ));
  }
  const values: number[] = new Array(layout.modelJoints).fill(0);
  for (const channel of channels) {
    const index = channel.legIndex * 3 + (channel.joint === "hip" ? 1 : 2);
    values[index] = clamp(
      base(index) + offsetOf(channel),
      layout.limitsRad[channel.jointIndex][0],
      layout.limitsRad[channel.jointIndex][1],
    );
  }
  return values;
}

/** 默认 0 位：四足是 CAD 零位——偏航打开（对角外展）、髋/膝 0；
 *  不再需要手动「当前姿态设为 0」，默认 profile 的零位就是它。 */
export const DEFAULT_ZERO_POSES: Partial<Record<HexabotLayoutId, number[]>> = {
  quad: theQuadZeroPose(),
};

function theQuadZeroPose(): number[] {
  return new Array(12).fill(0);
}

export type ServoPose = { name: string; hint: string; angles: (channel: ServoChannel) => number };

export const SERVO_POSES: ServoPose[] = [
  {
    name: "默认站姿",
    hint: "四足：一级偏航打开（四足对角外展）、二级髋/三级膝都是 0；12 路回到各自的 0 位",
    angles: (channel) => channel.center,
  },
  {
    name: "轻微低姿",
    hint: "髋 +8°、膝 +8°（小角度试探，先虚拟里看）",
    angles: (channel) => channel.center + (channel.joint === "yaw" ? 0 : 8),
  },
  {
    name: "轻微高姿",
    hint: "髋 -8°、膝 -8°（小角度试探）",
    angles: (channel) => channel.center - (channel.joint === "yaw" ? 0 : 8),
  },
];

export function poseAngles(pose: ServoPose, channels: ServoChannel[]): ServoChannel[] {
  return channels.map((channel) => {
    const angle = clamp(pose.angles(channel), channel.minAngle, channel.maxAngle);
    return { ...channel, angle };
  });
}

export type StoredServoState = {
  layoutId: HexabotLayoutId;
  mode: "virtual" | "real";
  host: string;
  port: number;
  center: number;
  channels: { id: number; angle: number; dir: 1 | -1; center: number; legIndex?: number }[];
  /** 每种布局的基准关节角（弧度，按模型关节顺序）；四足默认全为 0 = 打开站姿 */
  zeroPoses?: Partial<Record<HexabotLayoutId, number[]>>;
};

export function parseStoredState(raw: string | null): Partial<StoredServoState> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Partial<StoredServoState>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function restoreChannels(stored: Partial<StoredServoState>, layoutId: HexabotLayoutId): ServoChannel[] {
  const layout = HEXABOT_LAYOUTS[layoutId];
  const base = makeChannels(layoutId);
  if (!Array.isArray(stored.channels)) return base;
  const center = typeof stored.center === "number" ? clamp(stored.center, 0, ANGLE_MAX) : DEFAULT_CENTER;
  return base.map((channel, index) => {
    const old = stored.channels?.[index];
    if (!old) return layout.id === "quad" ? channel : { ...channel, center };
    const id = Number.isInteger(old.id) && old.id >= 1 && old.id <= 253 ? old.id : channel.id;
    const dir: 1 | -1 = old.dir === -1 ? -1 : 1;
    const fallbackCenter = layout.id === "quad" ? channel.center : center;
    const channelCenter = typeof old.center === "number" ? clamp(old.center, 0, ANGLE_MAX) : fallbackCenter;
    const [minAngle, maxAngle] = angleRange(layout, channel.jointIndex, channelCenter, dir);
    const storedLegIndex = typeof old.legIndex === "number" && Number.isInteger(old.legIndex) ? old.legIndex : undefined;
    const legIndex = storedLegIndex !== undefined && storedLegIndex >= 0 && storedLegIndex < layout.legs.length
      ? storedLegIndex
      : channel.legIndex;
    const legName = layout.legs[legIndex];
    return {
      ...channel,
      id,
      dir,
      center: channelCenter,
      minAngle,
      maxAngle,
      legIndex,
      legName,
      name: `${legName}${JOINT_LABEL[channel.joint]}`,
      angle: clamp(Number.isFinite(old.angle) ? old.angle : channelCenter, minAngle, maxAngle),
    };
  });
}
