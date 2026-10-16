/** 终末地手柄采样：RT 物品栏 / RT+RS 第一人称 / A 放下 / B 取消 / Y 拾取，左摇杆移动（标准映射） */

export type EndfieldPadSample = {
  ax: number;
  ay: number;
  rt: boolean;
  rs: boolean;
  a: boolean;
  b: boolean;
  y: boolean;
  lb: boolean;
  rb: boolean;
  connected: boolean;
};

const DEAD = 0.18;
const TRIGGER = 0.55;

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
    return { ax: 0, ay: 0, rt: false, rs: false, a: false, b: false, y: false, lb: false, rb: false, connected: false };
  }
  const pressed = (i: number) => (pad.buttons[i]?.pressed ?? false) || (pad.buttons[i]?.value ?? 0) > TRIGGER;
  return {
    ax: shape(pad.axes[0] ?? 0),
    ay: shape(pad.axes[1] ?? 0),
    rt: pressed(7),
    rs: pressed(11),
    a: pressed(0),
    b: pressed(1),
    y: pressed(3),
    lb: pressed(4),
    rb: pressed(5),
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
