import { createElement, useEffect, useState } from "react";
import type { CSSProperties } from "react";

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
};

const DEAD = 0.16;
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

  const lt = pad.buttons[6]?.value ?? (pressed(6) ? 1 : 0);
  const rt = pad.buttons[7]?.value ?? (pressed(7) ? 1 : 0);
  let zoom = shapeStick(rt, 0.08) - shapeStick(lt, 0.08);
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
  "手柄：左摇杆旋转，右摇杆平移，扳机缩放，A 选中心，B 退出移动，Y 投影，Start 适应窗口，菜单键打开工具栏";

export type Feudal3dGamepadMenuAction = {
  id: string;
  label: string;
  disabled?: boolean;
  run: () => void;
};

type MenuSnap = { open: boolean; index: number; actions: Feudal3dGamepadMenuAction[] };

let menuOwner: string | null = null;
let menuActions: Feudal3dGamepadMenuAction[] = [];
let menuOpen = false;
let menuIndex = 0;
const menuListeners = new Set<() => void>();

function emitMenu() {
  for (const listener of menuListeners) listener();
}

function menuSnap(): MenuSnap {
  return { open: menuOpen, index: menuIndex, actions: menuActions };
}

/** 当前页面登记工具栏操作。依赖变化时会重新登记，不会把已打开的菜单关掉。 */
export function registerFeudal3dGamepadMenu(owner: string, next: Feudal3dGamepadMenuAction[]): () => void {
  menuOwner = owner;
  menuActions = next;
  if (menuIndex >= menuActions.length) menuIndex = 0;
  emitMenu();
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
        emitMenu();
      }
    });
  };
}

export function closeFeudal3dGamepadMenu() {
  if (!menuOpen) return;
  menuOpen = false;
  emitMenu();
}

function stepMenu(dir: 1 | -1) {
  if (!menuActions.length) return;
  for (let n = 0; n < menuActions.length; n++) {
    menuIndex = (menuIndex + dir + menuActions.length) % menuActions.length;
    if (!menuActions[menuIndex]?.disabled) return;
  }
}

/** 菜单打开时吃掉这一帧，避免十字键和平移、A 键和点选叠在一起。返回 true 表示调用方应跳过视角操作。 */
export function handleFeudal3dGamepadMenu(pad: Feudal3dGamepadSample): boolean {
  if (!pad.connected) {
    closeFeudal3dGamepadMenu();
    return false;
  }
  if (pad.menu) {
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
