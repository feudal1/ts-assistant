/** 终末地手柄采样：三杠键 圆形菜单 / 三杠键+RS 视角 / A 确认 / B 返回 / Y 拾取 / LT 命令栏 / LB·RB 旋转，左摇杆移动（标准映射） */

export type EndfieldPadSample = {
  ax: number;
  ay: number;
  menu: boolean;
  rs: boolean;
  a: boolean;
  b: boolean;
  y: boolean;
  /** 左扳机：命令栏（装备训练手枪时改为瞄准） */
  lt: boolean;
  /** 右扳机：装备训练手枪时射击 */
  rt: boolean;
  lb: boolean;
  rb: boolean;
  /** 十字键，标准映射 12–15 */
  du: boolean;
  dd: boolean;
  dl: boolean;
  dr: boolean;
  connected: boolean;
};

const DEAD = 0.18;
const TRIGGER = 0.55;

/** 「手柄被别处接管」（四足自机舵机直控）时喂给页面层的空采样，等于手柄没插 */
export const EMPTY_PAD: EndfieldPadSample = {
  ax: 0, ay: 0, menu: false, rs: false, a: false, b: false, y: false,
  lt: false, rt: false, lb: false, rb: false, du: false, dd: false, dl: false, dr: false,
  connected: false,
};

function shape(v: number): number {
  const abs = Math.abs(v);
  if (abs <= DEAD) return 0;
  return Math.sign(v) * ((abs - DEAD) / (1 - DEAD));
}

export function sampleEndfieldPad(): EndfieldPadSample {
  const pads = navigator.getGamepads?.() ?? [];
  let pad: Gamepad | null = null;
  for (const item of pads) {
    if (item && item.connected) {
      pad = item;
      break;
    }
  }
  if (!pad) {
    return { ax: 0, ay: 0, menu: false, rs: false, a: false, b: false, y: false, lt: false, rt: false, lb: false, rb: false, du: false, dd: false, dl: false, dr: false, connected: false };
  }
  const pressed = (i: number) => (pad.buttons[i]?.pressed ?? false) || (pad.buttons[i]?.value ?? 0) > TRIGGER;
  return {
    ax: shape(pad.axes[0] ?? 0),
    ay: shape(pad.axes[1] ?? 0),
    menu: pressed(9),
    rs: pressed(11),
    a: pressed(0),
    b: pressed(1),
    y: pressed(3),
    lt: pressed(6),
    rt: pressed(7),
    lb: pressed(4),
    rb: pressed(5),
    du: pressed(12),
    dd: pressed(13),
    dl: pressed(14),
    dr: pressed(15),
    connected: true,
  };
}

/** 摇杆向量 → 轮盘扇区序号（sectorCount 等分，上=0 顺时针）；幅度不足返回 -1 */
export function stickSector(ax: number, ay: number, sectorCount: number): number {
  if (Math.hypot(ax, ay) < 0.55) return -1;
  const ang = Math.atan2(ax, -ay); // 上=0，顺时针增
  const sector = Math.round((ang / (Math.PI * 2)) * sectorCount);
  return ((sector % sectorCount) + sectorCount) % sectorCount;
}
