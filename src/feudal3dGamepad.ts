import { createElement, useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

/** 标准手柄（Xbox / 多数蓝牙手柄）在一帧里的视角输入。摇杆已做死区，向上为正。 */
export type Feudal3dGamepadSample = {
  connected: boolean;
  lookX: number;
  lookY: number;
  panX: number;
  panY: number;
  /** 正值拉近，负值拉远 */
  zoom: number;
  confirm: boolean;
  cancel: boolean;
  fit: boolean;
  toggleProjection: boolean;
  /** 菜单键（标准映射 button 8，Select / View / Back）按下沿 */
  menu: boolean;
  /** 十字键上/下按下沿，菜单打开时用来移动选项 */
  up: boolean;
  down: boolean;
  /** LT 扳机行程 0–1（长按打开选择圈） */
  lt: number;
};

const EMPTY: Feudal3dGamepadSample = {
  connected: false,
  lookX: 0,
  lookY: 0,
  panX: 0,
  panY: 0,
  zoom: 0,
  confirm: false,
  cancel: false,
  fit: false,
  toggleProjection: false,
  menu: false,
  up: false,
  down: false,
  lt: 0,
};

const DEAD = 0.16;
/** LT 按住多久后弹出选择圈（毫秒） */
export const FEUDAL3D_LT_RADIAL_HOLD_MS = 280;
/** 摇杆超出该幅度才高亮扇区；松开时在死区内则取消 */
const RADIAL_STICK_DEAD = 0.38;
const LT_PRESS = 0.55;

const buttonWas = new Array<boolean>(16).fill(false);
let owner: string | null = null;

/** 平方曲线：死区内为 0，贴边才到满行程，轻推不会猛转。 */
export function shapeStick(v: number, dead = DEAD): number {
  const a = Math.min(1, Math.abs(v));
  if (a <= dead) return 0;
  const t = (a - dead) / (1 - dead);
  return Math.sign(v) * t * t;
}

export function sampleFeudal3dGamepad(
  pads: Array<Gamepad | null> | null,
  prev: boolean[] = buttonWas,
): Feudal3dGamepadSample {
  const list = pads ?? [];
  const pad = list.find((p) => p?.connected && p.mapping === "standard") ?? list.find((p) => p?.connected) ?? null;
  if (!pad) {
    prev.fill(false);
    return EMPTY;
  }
  const pressed = (i: number) => (pad.buttons[i]?.pressed ?? false) || (pad.buttons[i]?.value ?? 0) > 0.55;
  const edge = (i: number) => {
    const now = pressed(i);
    const was = prev[i] ?? false;
    prev[i] = now;
    return now && !was;
  };
  const confirm = edge(0);
  const cancel = edge(1);
  const toggleProjection = edge(3);
  const menu = edge(8);
  const fit = edge(9);
  const up = edge(12);
  const down = edge(13);
  for (const i of [2, 4, 5, 6, 7, 10, 11, 14, 15]) edge(i);

  const lt = Math.max(0, Math.min(1, pad.buttons[6]?.value ?? (pressed(6) ? 1 : 0)));
  const rt = pad.buttons[7]?.value ?? (pressed(7) ? 1 : 0);
  // LT 专用于选择圈；缩放过肩键 / RT（LB=拉远，RB/RT=拉近）
  let zoom = shapeStick(rt, 0.08);
  if (Math.abs(zoom) < 0.02) {
    if (pressed(5)) zoom = 0.85;
    else if (pressed(4)) zoom = -0.85;
  }
  const lookX = shapeStick(pad.axes[0] ?? 0);
  const lookY = -shapeStick(pad.axes[1] ?? 0);
  const stickPanX = shapeStick(pad.axes[2] ?? 0);
  const stickPanY = -shapeStick(pad.axes[3] ?? 0);
  const dpadX = (pressed(15) ? 1 : 0) - (pressed(14) ? 1 : 0);
  const dpadY = (pressed(12) ? 1 : 0) - (pressed(13) ? 1 : 0);
  return {
    connected: true,
    lookX,
    lookY,
    panX: stickPanX !== 0 ? stickPanX : dpadX * 0.55,
    panY: stickPanY !== 0 ? stickPanY : dpadY * 0.55,
    zoom,
    confirm,
    cancel,
    fit,
    toggleProjection,
    menu,
    up,
    down,
    lt,
  };
}

export function readFeudal3dGamepad(): Feudal3dGamepadSample {
  if (typeof navigator === "undefined" || !navigator.getGamepads) return EMPTY;
  try {
    return sampleFeudal3dGamepad(navigator.getGamepads());
  } catch {
    return EMPTY;
  }
}

export function feudal3dGamepadConnected(): boolean {
  if (typeof navigator === "undefined" || !navigator.getGamepads) return false;
  try {
    return [...(navigator.getGamepads() ?? [])].some((pad) => pad?.connected);
  } catch {
    return false;
  }
}

/** 装配页挂上时独占手柄，底下的零件引擎不再抢同一帧输入。 */
export function claimFeudal3dGamepad(id: string): () => void {
  owner = id;
  return () => {
    if (owner === id) owner = null;
  };
}

export function feudal3dGamepadAllows(id: string): boolean {
  return owner === null || owner === id;
}

export function feudal3dGamepadTyping(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

export const FEUDAL3D_GAMEPAD_HINT =
  "手柄：左摇杆旋转，右摇杆平移，RT/肩键缩放，长按 LT 选择圈，A 选中心，B 退出移动，Y 投影，Start 适应窗口，菜单键打开工具栏";

export type Feudal3dGamepadMenuAction = {
  id: string;
  label: string;
  disabled?: boolean;
  run: () => void;
};

type MenuSnap = { open: boolean; index: number; actions: Feudal3dGamepadMenuAction[] };
type RadialSnap = {
  open: boolean;
  /** -1 = 摇杆居中，松开将取消 */
  index: number;
  angle: number;
  magnitude: number;
  /** 长按进度 0–1（未打开时） */
  holdProgress: number;
  actions: Feudal3dGamepadMenuAction[];
};

let menuOwner: string | null = null;
let menuActions: Feudal3dGamepadMenuAction[] = [];
let menuOpen = false;
let menuIndex = 0;
const menuListeners = new Set<() => void>();

let radialOpen = false;
let radialIndex = -1;
let radialAngle = 0;
let radialMagnitude = 0;
let radialHoldProgress = 0;
let ltDownAt: number | null = null;
/** 本轮 LT 按住期间已用 B 取消，松开前不再确认 */
let radialCancelled = false;
/** A 确认或已处理后，松开 LT 前不再重新打开选择圈 */
let radialIgnoreUntilLtUp = false;
const radialListeners = new Set<() => void>();

function emitMenu() {
  for (const listener of menuListeners) listener();
}

function emitRadial() {
  for (const listener of radialListeners) listener();
}

function menuSnap(): MenuSnap {
  return { open: menuOpen, index: menuIndex, actions: menuActions };
}

function radialSnap(): RadialSnap {
  return {
    open: radialOpen,
    index: radialIndex,
    angle: radialAngle,
    magnitude: radialMagnitude,
    holdProgress: radialHoldProgress,
    actions: menuActions,
  };
}

function resetRadial(emit = true) {
  radialOpen = false;
  radialIndex = -1;
  radialAngle = 0;
  radialMagnitude = 0;
  radialHoldProgress = 0;
  ltDownAt = null;
  radialCancelled = false;
  if (emit) emitRadial();
}

/** 当前页面登记工具栏 / 选择圈操作。依赖变化时会重新登记，不会把已打开的菜单关掉。 */
export function registerFeudal3dGamepadMenu(owner: string, next: Feudal3dGamepadMenuAction[]): () => void {
  menuOwner = owner;
  menuActions = next;
  if (menuIndex >= menuActions.length) menuIndex = 0;
  if (radialIndex >= menuActions.length) radialIndex = menuActions.length ? 0 : -1;
  emitMenu();
  emitRadial();
  let alive = true;
  return () => {
    alive = false;
    const registered = next;
    queueMicrotask(() => {
      if (alive) return;
      if (menuOwner === owner && menuActions === registered) {
        menuOwner = null;
        menuActions = [];
        menuOpen = false;
        menuIndex = 0;
        resetRadial(false);
        emitMenu();
        emitRadial();
      }
    });
  };
}

export function closeFeudal3dGamepadMenu() {
  if (!menuOpen) return;
  menuOpen = false;
  emitMenu();
}

export function closeFeudal3dGamepadRadial() {
  if (!radialOpen && ltDownAt == null && radialHoldProgress === 0) return;
  resetRadial(true);
}

function stepMenu(dir: 1 | -1) {
  if (!menuActions.length) return;
  for (let n = 0; n < menuActions.length; n++) {
    menuIndex = (menuIndex + dir + menuActions.length) % menuActions.length;
    if (!menuActions[menuIndex]?.disabled) return;
  }
}

/** 左摇杆 → 扇区：0 为正上，顺时针递增。幅度不足时返回 -1。 */
export function feudal3dRadialSectorFromStick(lookX: number, lookY: number, count: number, dead = RADIAL_STICK_DEAD): {
  index: number;
  angle: number;
  magnitude: number;
} {
  const magnitude = Math.hypot(lookX, lookY);
  const angle = Math.atan2(lookX, lookY);
  if (count <= 0 || magnitude < dead) return { index: -1, angle, magnitude };
  const tau = Math.PI * 2;
  const u = ((angle % tau) + tau) % tau;
  const index = Math.floor((u / tau) * count + 1e-9) % count;
  return { index, angle, magnitude };
}

function updateRadialFromStick(pad: Feudal3dGamepadSample) {
  const { index, angle, magnitude } = feudal3dRadialSectorFromStick(pad.lookX, pad.lookY, menuActions.length);
  radialAngle = angle;
  radialMagnitude = magnitude;
  radialIndex = index;
}

function confirmRadialSelection() {
  const action = radialIndex >= 0 ? menuActions[radialIndex] : null;
  resetRadial(true);
  if (action && !action.disabled) action.run();
}

/**
 * 菜单键列表 + 长按 LT 选择圈。
 * 打开任一 UI 时吃掉这一帧，避免摇杆和视角叠在一起。返回 true 表示调用方应跳过视角操作。
 * @param nowMs 可注入时间戳，便于测试长按阈值
 */
export function handleFeudal3dGamepadMenu(pad: Feudal3dGamepadSample, nowMs = typeof performance !== "undefined" ? performance.now() : Date.now()): boolean {
  if (!pad.connected) {
    closeFeudal3dGamepadMenu();
    closeFeudal3dGamepadRadial();
    radialIgnoreUntilLtUp = false;
    return false;
  }

  const ltHeld = pad.lt >= LT_PRESS;

  // —— LT 选择圈 ——
  if (ltHeld) {
    if (radialIgnoreUntilLtUp) {
      return radialOpen || menuOpen;
    }
    if (ltDownAt == null) {
      ltDownAt = nowMs;
      radialCancelled = false;
      radialHoldProgress = 0;
      emitRadial();
    }
    const held = Math.max(0, nowMs - ltDownAt);
    radialHoldProgress = Math.min(1, held / FEUDAL3D_LT_RADIAL_HOLD_MS);

    if (!radialOpen && held >= FEUDAL3D_LT_RADIAL_HOLD_MS) {
      radialOpen = true;
      menuOpen = false;
      emitMenu();
      updateRadialFromStick(pad);
      emitRadial();
    }

    if (radialOpen) {
      if (!radialCancelled) updateRadialFromStick(pad);
      if (pad.cancel) {
        radialCancelled = true;
        radialIndex = -1;
      }
      // A：与松开 LT 一样确认当前扇区
      if (pad.confirm && !radialCancelled) {
        confirmRadialSelection();
        radialIgnoreUntilLtUp = true;
        return true;
      }
      emitRadial();
      return true;
    }

    // 蓄力阶段也吞掉本帧，避免 LT 半按住时视角跟着晃
    emitRadial();
    return true;
  } else if (ltDownAt != null || radialOpen || radialIgnoreUntilLtUp) {
    // 松开 LT
    if (radialOpen && !radialCancelled && !radialIgnoreUntilLtUp) {
      confirmRadialSelection();
    } else {
      resetRadial(true);
    }
    radialIgnoreUntilLtUp = false;
    return true;
  }

  // —— 菜单键列表 ——
  if (pad.menu) {
    if (radialOpen) {
      closeFeudal3dGamepadRadial();
      return true;
    }
    menuOpen = !menuOpen;
    if (menuOpen) {
      menuIndex = Math.max(0, menuActions.findIndex((action) => !action.disabled));
    }
    emitMenu();
    return true;
  }
  if (!menuOpen) return false;
  if (pad.up) stepMenu(-1);
  if (pad.down) stepMenu(1);
  if (pad.cancel) menuOpen = false;
  if (pad.confirm) {
    const action = menuActions[menuIndex];
    menuOpen = false;
    if (action && !action.disabled) action.run();
  }
  emitMenu();
  return true;
}

export function useFeudal3dGamepadMenu(): MenuSnap {
  const [snap, setSnap] = useState(menuSnap);
  useEffect(() => {
    const pull = () => setSnap(menuSnap());
    menuListeners.add(pull);
    pull();
    return () => {
      menuListeners.delete(pull);
    };
  }, []);
  return snap;
}

export function useFeudal3dGamepadRadial(): RadialSnap {
  const [snap, setSnap] = useState(radialSnap);
  useEffect(() => {
    const pull = () => setSnap(radialSnap());
    radialListeners.add(pull);
    pull();
    return () => {
      radialListeners.delete(pull);
    };
  }, []);
  return snap;
}

/** 测试用：清空菜单 / 选择圈模块状态 */
export function resetFeudal3dGamepadUiForTests() {
  menuOwner = null;
  menuActions = [];
  menuOpen = false;
  menuIndex = 0;
  radialIgnoreUntilLtUp = false;
  resetRadial(false);
  buttonWas.fill(false);
}

const menuPanelStyle: CSSProperties = {
  position: "absolute",
  left: "50%",
  bottom: 28,
  transform: "translateX(-50%)",
  zIndex: 40,
  minWidth: 220,
  padding: "10px 12px",
  borderRadius: 10,
  background: "#0f172ee6",
  color: "#f8fafc",
  boxShadow: "0 10px 28px #0f172a55",
  pointerEvents: "none",
};

/** 菜单键打开后的工具栏。十字键上下选择，A 执行，B 或再按菜单键关闭。 */
export function Feudal3dGamepadMenuOverlay() {
  const menu = useFeudal3dGamepadMenu();
  if (!menu.open) return null;
  return createElement(
    "div",
    { role: "menu", style: menuPanelStyle },
    createElement("div", { style: { fontSize: 12, color: "#93c5fd", marginBottom: 6 } }, "工具栏 · 十字键选择 · A 确认 · B 关闭"),
    menu.actions.length
      ? menu.actions.map((action, i) =>
          createElement(
            "div",
            {
              key: action.id,
              role: "menuitem",
              style: {
                padding: "6px 8px",
                borderRadius: 6,
                fontSize: 14,
                background: i === menu.index ? "#2563eb" : "transparent",
                opacity: action.disabled ? 0.4 : 1,
              },
            },
            action.label,
          ),
        )
      : createElement("div", { style: { fontSize: 13, opacity: 0.7 } }, "当前没有可执行的工具栏操作"),
  );
}

const radialWrapStyle: CSSProperties = {
  position: "absolute",
  left: "50%",
  top: "50%",
  transform: "translate(-50%, -50%)",
  zIndex: 41,
  width: 280,
  height: 280,
  pointerEvents: "none",
};

function polar(cx: number, cy: number, r: number, angle: number) {
  return { x: cx + Math.sin(angle) * r, y: cy - Math.cos(angle) * r };
}

function sectorPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const p0 = polar(cx, cy, r1, a0);
  const p1 = polar(cx, cy, r1, a1);
  const p2 = polar(cx, cy, r0, a1);
  const p3 = polar(cx, cy, r0, a0);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return [
    `M ${p0.x} ${p0.y}`,
    `A ${r1} ${r1} 0 ${large} 1 ${p1.x} ${p1.y}`,
    `L ${p2.x} ${p2.y}`,
    `A ${r0} ${r0} 0 ${large} 0 ${p3.x} ${p3.y}`,
    "Z",
  ].join(" ");
}

/** 长按 LT 后的游戏风选择圈：左摇杆选扇区，松开 LT（或 A）确认，B / 居中松开取消。 */
export function Feudal3dGamepadRadialOverlay() {
  const radial = useFeudal3dGamepadRadial();
  if (!radial.open && radial.holdProgress < 0.15) return null;

  const n = radial.actions.length;
  const size = 280;
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = 118;
  const rInner = 42;
  const children: ReactNode[] = [];

  if (!radial.open) {
    // 长按蓄力环
    const sweep = radial.holdProgress * Math.PI * 2;
    const start = -Math.PI / 2;
    const end = start + sweep;
    const p0 = { x: cx + Math.cos(start) * 28, y: cy + Math.sin(start) * 28 };
    const p1 = { x: cx + Math.cos(end) * 28, y: cy + Math.sin(end) * 28 };
    const large = sweep > Math.PI ? 1 : 0;
    children.push(
      createElement(
        "svg",
        { key: "hold", width: size, height: size, viewBox: `0 0 ${size} ${size}`, "aria-hidden": true },
        createElement("circle", { cx, cy, r: 28, fill: "none", stroke: "#0f172a88", strokeWidth: 6 }),
        radial.holdProgress > 0.02
          ? createElement("path", {
              d: `M ${p0.x} ${p0.y} A 28 28 0 ${large} 1 ${p1.x} ${p1.y}`,
              fill: "none",
              stroke: "#60a5fa",
              strokeWidth: 6,
              strokeLinecap: "round",
            })
          : null,
        createElement(
          "text",
          { x: cx, y: cy + 4, textAnchor: "middle", fill: "#e2e8f0", fontSize: 11, fontFamily: "sans-serif" },
          "LT",
        ),
      ),
    );
    return createElement("div", { role: "status", style: radialWrapStyle }, ...children);
  }

  const tau = Math.PI * 2;
  const sweep = n > 0 ? tau / n : tau;
  for (let i = 0; i < n; i++) {
    const action = radial.actions[i]!;
    const a0 = i * sweep - sweep / 2;
    const a1 = a0 + sweep;
    const selected = i === radial.index;
    children.push(
      createElement("path", {
        key: `seg-${action.id}`,
        d: sectorPath(cx, cy, rInner, rOuter, a0, a1),
        fill: selected ? (action.disabled ? "#334155cc" : "#2563ebcc") : "#0f172acc",
        stroke: selected ? "#93c5fd" : "#1e293b",
        strokeWidth: selected ? 2.5 : 1,
        opacity: action.disabled ? 0.45 : 1,
      }),
    );
    const mid = (a0 + a1) / 2;
    const labelR = (rInner + rOuter) / 2;
    const lp = polar(cx, cy, labelR, mid);
    const label = action.label.length > 6 ? `${action.label.slice(0, 5)}…` : action.label;
    children.push(
      createElement(
        "text",
        {
          key: `lab-${action.id}`,
          x: lp.x,
          y: lp.y + 4,
          textAnchor: "middle",
          fill: selected ? "#f8fafc" : "#cbd5e1",
          fontSize: 12,
          fontWeight: selected ? 700 : 500,
          fontFamily: "sans-serif",
        },
        label,
      ),
    );
  }

  // 中心提示
  children.push(createElement("circle", { key: "hub", cx, cy, r: rInner - 2, fill: "#020617ee", stroke: "#334155", strokeWidth: 1 }));
  const hubLine =
    radial.index < 0
      ? "松开取消"
      : radial.actions[radial.index]?.disabled
        ? "不可用"
        : "松开确认";
  children.push(
    createElement(
      "text",
      { key: "hub-t", x: cx, y: cy - 4, textAnchor: "middle", fill: "#93c5fd", fontSize: 11, fontFamily: "sans-serif" },
      "选择圈",
    ),
  );
  children.push(
    createElement(
      "text",
      { key: "hub-s", x: cx, y: cy + 12, textAnchor: "middle", fill: "#e2e8f0", fontSize: 12, fontFamily: "sans-serif", fontWeight: 600 },
      hubLine,
    ),
  );

  // 瞄准指示
  if (radial.magnitude >= RADIAL_STICK_DEAD) {
    const tip = polar(cx, cy, rOuter - 8, radial.angle);
    children.push(
      createElement("line", {
        key: "aim",
        x1: cx,
        y1: cy,
        x2: tip.x,
        y2: tip.y,
        stroke: "#fbbf24",
        strokeWidth: 2,
        strokeLinecap: "round",
        opacity: 0.85,
      }),
    );
  }

  return createElement(
    "div",
    { role: "menu", "aria-label": "手柄选择圈", style: radialWrapStyle },
    createElement("svg", { width: size, height: size, viewBox: `0 0 ${size} ${size}` }, ...children),
  );
}

const crosshairStyle: CSSProperties = {
  position: "absolute",
  left: "50%",
  top: "50%",
  width: 18,
  height: 18,
  marginLeft: -9,
  marginTop: -9,
  pointerEvents: "none",
  zIndex: 4,
};

/** 手柄连上后在画面中心画准星，A 键按这里拾取。 */
export function Feudal3dGamepadCrosshair() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const connected = feudal3dGamepadConnected();
      setOn((prev) => (prev === connected ? prev : connected));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  if (!on) return null;
  return createElement(
    "div",
    { "aria-hidden": true, style: crosshairStyle },
    createElement("div", {
      style: {
        position: "absolute",
        left: 8,
        top: 0,
        width: 2,
        height: 18,
        background: "#2563eb",
        opacity: 0.85,
      },
    }),
    createElement("div", {
      style: {
        position: "absolute",
        left: 0,
        top: 8,
        width: 18,
        height: 2,
        background: "#2563eb",
        opacity: 0.85,
      },
    }),
  );
}
