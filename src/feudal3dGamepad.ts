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
  /** 十字键 ←/→ 按下沿：草图里循环切换绘制工具（-1 上一个 / +1 下一个） */
  cycleTool: number;
  /** 左摇杆按键（button 10）按下沿：草图里切换 绘画/选中 模式 */
  pickToggle: boolean;
  /** LT 扳机行程 0–1（长按打开选择圈） */
  lt: number;
  /** X（button 2）按下沿：切换指针模式 */
  pointer: boolean;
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
  cycleTool: 0,
  pickToggle: false,
  lt: 0,
  pointer: false,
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
  const pointer = edge(2);
  const toggleProjection = edge(3);
  const menu = edge(8);
  const fit = edge(9);
  const up = edge(12);
  const down = edge(13);
  const dpadLeft = edge(14);
  const dpadRight = edge(15);
  const pickToggle = edge(10);
  for (const i of [4, 5, 6, 7, 11]) edge(i);

  const lt = Math.max(0, Math.min(1, pad.buttons[6]?.value ?? (pressed(6) ? 1 : 0)));
  // LT 只用于选择圈；RT 不用。缩放仅肩键：LB 拉远，RB 拉近。
  let zoom = 0;
  if (pressed(5)) zoom = 0.85;
  else if (pressed(4)) zoom = -0.85;
  const lookX = shapeStick(pad.axes[0] ?? 0);
  const lookY = -shapeStick(pad.axes[1] ?? 0);
  const stickPanX = shapeStick(pad.axes[2] ?? 0);
  const stickPanY = -shapeStick(pad.axes[3] ?? 0);
  const dpadY = (pressed(12) ? 1 : 0) - (pressed(13) ? 1 : 0);
  return {
    connected: true,
    lookX,
    lookY,
    panX: stickPanX,
    panY: stickPanY !== 0 ? stickPanY : dpadY * 0.55,
    zoom,
    confirm,
    cancel,
    fit,
    toggleProjection,
    menu,
    up,
    down,
    cycleTool: dpadRight ? 1 : dpadLeft ? -1 : 0,
    pickToggle,
    lt,
    pointer,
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
  "手柄：左摇杆旋转，右摇杆平移，X 指针模式（右摇杆移准星，A 选零件，再按 X 或 B 退出），LB/RB 缩放，LT 或屏幕「菜单」打开全部按钮，A 确认，B 关闭菜单/浮层/退出移动，Y 投影，三杠（Start）有参考时放大查看、否则适应窗口；参考模型打开后左摇杆转模型，菜单键打开简表";

/** 指针在画面上的位置。x/y 为 NDC：中心 0，右/上为正，范围约 ±1。未开指针模式时瞄准点仍是中心。 */
export type Feudal3dPointer = { on: boolean; x: number; y: number };

let pointerOn = false;
let pointerX = 0;
let pointerY = 0;
/** 草图绘制时锁住准星：右摇杆只移动笔尖，X/B 不退出指针。 */
let pointerLocked = false;

function clampPointer(v: number) {
  return Math.max(-0.94, Math.min(0.94, v));
}

export function feudal3dPointer(): Feudal3dPointer {
  return { on: pointerOn, x: pointerX, y: pointerY };
}

/** 当前瞄准点。指针模式用准星，否则用画面中心。 */
export function feudal3dAimNdc(): { x: number; y: number } {
  return pointerOn ? { x: pointerX, y: pointerY } : { x: 0, y: 0 };
}

export function feudal3dAimClient(rect: { left: number; top: number; width: number; height: number }) {
  const aim = feudal3dAimNdc();
  return {
    clientX: rect.left + (aim.x * 0.5 + 0.5) * rect.width,
    clientY: rect.top + (-aim.y * 0.5 + 0.5) * rect.height,
  };
}

/**
 * 推进指针。X 切换；打开后右摇杆移动准星，不再平移视角。
 * 返回 cancelConsumed=true 时，这一帧的 B 已用来退出指针，调用方不要再当取消。
 */
export function stepFeudal3dPointer(pad: Feudal3dGamepadSample, dt: number): { on: boolean; toggled: boolean; cancelConsumed: boolean } {
  if (!pad.connected) {
    pointerOn = false;
    pointerX = 0;
    pointerY = 0;
    return { on: false, toggled: false, cancelConsumed: false };
  }
  let toggled = false;
  let cancelConsumed = false;
  if (pad.pointer && !pointerLocked) {
    pointerOn = !pointerOn;
    if (pointerOn) {
      pointerX = 0;
      pointerY = 0;
    }
    toggled = true;
  }
  if (pointerOn && pad.cancel && !pointerLocked) {
    pointerOn = false;
    cancelConsumed = true;
  }
  if (pointerOn && dt > 0 && (pad.panX || pad.panY)) {
    const speed = 1.7;
    pointerX = clampPointer(pointerX + pad.panX * speed * dt);
    pointerY = clampPointer(pointerY + pad.panY * speed * dt);
  }
  return { on: pointerOn, toggled, cancelConsumed };
}

export function resetFeudal3dPointerForTests() {
  pointerOn = false;
  pointerX = 0;
  pointerY = 0;
  pointerLocked = false;
}

/** 草图笔：打开后右摇杆移动笔尖，直到解锁。 */
export function lockFeudal3dPointer(locked: boolean) {
  pointerLocked = locked;
  if (locked) pointerOn = true;
}

export function setFeudal3dPointer(on: boolean) {
  pointerOn = on;
  if (!on) {
    pointerX = 0;
    pointerY = 0;
  }
}

export type Feudal3dGamepadMenuAction = {
  id: string;
  label: string;
  /** 动作细分组；浮层会折叠到顶层：绘制 / 完成 / 编辑 / 变换 / 视图 */
  group?: string;
  disabled?: boolean;
  run: () => void;
};

type MenuSnap = { open: boolean; index: number; actions: Feudal3dGamepadMenuAction[] };
type LtFocus =
  | { kind: "category"; name: string }
  | { kind: "action"; index: number };
type RadialSnap = {
  open: boolean;
  /** 聚焦动作时的 menuActions 下标；聚焦分类时为 -1 */
  index: number;
  focusKind: "category" | "action";
  focusCategory: string | null;
  /** 当前展开的顶层分类（一次只开一组） */
  expandedCategory: string | null;
  angle: number;
  magnitude: number;
  holdProgress: number;
  actions: Feudal3dGamepadMenuAction[];
  /** 面板标题旁状态，如「轮廓顶点：3」 */
  status: string;
};

const LT_CATEGORY_ORDER = ["面板", "创建", "绘制", "完成", "编辑", "变换", "视图", "特征", "文件", "项目", "零件", "配合", "姿态", "电机", "菜单"];

/** 细分组 → 顶层手风琴分类（镜像/阵列收进「变换」，参数收进「绘制」） */
function ltCategoryOf(group?: string): string {
  switch (group) {
    case "绘制":
    case "参数":
      return "绘制";
    case "完成":
      return "完成";
    case "编辑":
      return "编辑";
    case "镜像":
    case "线性阵列":
    case "环形":
    case "环形阵列":
      return "变换";
    case "视图":
      return "视图";
    default:
      return group || "菜单";
  }
}

function listLtCategories(actions: Feudal3dGamepadMenuAction[] = menuActions): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const action of actions) {
    const name = ltCategoryOf(action.group);
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  names.sort((a, b) => {
    const ia = LT_CATEGORY_ORDER.indexOf(a);
    const ib = LT_CATEGORY_ORDER.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });
  return names;
}

function buildLtFocusables(): LtFocus[] {
  const out: LtFocus[] = [];
  for (const name of listLtCategories()) {
    out.push({ kind: "category", name });
    if (ltExpandedCategory === name) {
      menuActions.forEach((action, index) => {
        if (ltCategoryOf(action.group) === name) out.push({ kind: "action", index });
      });
    }
  }
  return out;
}

function sameLtFocus(a: LtFocus | null, b: LtFocus | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "category" && b.kind === "category") return a.name === b.name;
  if (a.kind === "action" && b.kind === "action") return a.index === b.index;
  return false;
}

function clampLtFocus() {
  const cats = listLtCategories();
  if (!cats.length) {
    ltFocus = null;
    ltExpandedCategory = null;
    return;
  }
  if (ltExpandedCategory && !cats.includes(ltExpandedCategory)) ltExpandedCategory = null;
  const focusables = buildLtFocusables();
  if (!focusables.length) {
    ltFocus = null;
    return;
  }
  if (ltFocus && focusables.some((f) => sameLtFocus(f, ltFocus))) return;
  // 优先停在已展开分类上，否则第一个顶层
  if (ltExpandedCategory) {
    ltFocus = { kind: "category", name: ltExpandedCategory };
    return;
  }
  ltFocus = focusables[0]!;
}

function focusActionIndex(): number {
  return ltFocus?.kind === "action" ? ltFocus.index : -1;
}

type MenuSlot = { owner: string; actions: Feudal3dGamepadMenuAction[] };

let baseSlot: MenuSlot | null = null;
let overlaySlots: MenuSlot[] = [];
let menuActions: Feudal3dGamepadMenuAction[] = [];
let menuStatus = "";
let menuOpen = false;
let menuIndex = 0;
const menuListeners = new Set<() => void>();

let radialOpen = false;
let radialAngle = 0;
let radialMagnitude = 0;
let radialHoldProgress = 0;
let ltDownAt: number | null = null;
/** A 确认或已处理后，松开 LT 前不再重新打开选择圈 */
let radialIgnoreUntilLtUp = false;
let stickNavWas = { up: false, down: false, left: false, right: false };
/** 手风琴：当前展开的顶层分类 */
let ltExpandedCategory: string | null = null;
/** 手风琴焦点：顶层分类或展开后的动作项 */
let ltFocus: LtFocus | null = null;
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
    index: focusActionIndex(),
    focusKind: ltFocus?.kind === "action" ? "action" : "category",
    focusCategory: ltFocus?.kind === "category" ? ltFocus.name : ltFocus?.kind === "action" ? ltCategoryOf(menuActions[ltFocus.index]?.group) : null,
    expandedCategory: ltExpandedCategory,
    angle: radialAngle,
    magnitude: radialMagnitude,
    holdProgress: radialHoldProgress,
    actions: menuActions,
    status: menuStatus,
  };
}

function resetRadial(emit = true) {
  radialOpen = false;
  radialAngle = 0;
  radialMagnitude = 0;
  radialHoldProgress = 0;
  ltDownAt = null;
  stickNavWas = { up: false, down: false, left: false, right: false };
  ltExpandedCategory = null;
  ltFocus = null;
  if (emit) emitRadial();
}

export function setFeudal3dGamepadMenuStatus(status: string) {
  if (menuStatus === status) return;
  menuStatus = status;
  emitRadial();
}

function publishMenuActions() {
  const overlayActions = overlaySlots.flatMap((slot) =>
    slot.actions.map((action) => ({ ...action, id: `${slot.owner}:${action.id}` })),
  );
  const baseActions = baseSlot
    ? baseSlot.actions.map((action) => ({ ...action, id: `${baseSlot!.owner}:${action.id}` }))
    : [];
  menuActions = [...overlayActions, ...baseActions];
  if (menuIndex >= menuActions.length) menuIndex = 0;
  clampLtFocus();
  emitMenu();
  emitRadial();
}

/**
 * 登记手柄菜单。默认登记会替换当前页面的底栏；
 * `overlay: true` 的浮层按钮排在前面，不把底栏清掉。
 * 依赖变化时重新登记，不会把已打开的菜单关掉。
 */
export function registerFeudal3dGamepadMenu(
  owner: string,
  next: Feudal3dGamepadMenuAction[],
  options?: { overlay?: boolean },
): () => void {
  const slot: MenuSlot = { owner, actions: next };
  if (options?.overlay) {
    overlaySlots = [...overlaySlots.filter((item) => item.owner !== owner), slot];
  } else {
    baseSlot = slot;
  }
  publishMenuActions();
  let alive = true;
  return () => {
    alive = false;
    queueMicrotask(() => {
      if (alive) return;
      if (options?.overlay) {
        if (!overlaySlots.includes(slot)) return;
        overlaySlots = overlaySlots.filter((item) => item !== slot);
      } else if (baseSlot === slot) {
        baseSlot = null;
        menuOpen = false;
        menuIndex = 0;
        resetRadial(false);
      } else {
        return;
      }
      publishMenuActions();
    });
  };
}

const gamepadBackStack: Array<() => boolean> = [];

/** B 在菜单未打开时从后往前询问。返回 true 表示这一帧的取消已被浮层吃掉。 */
export function registerFeudal3dGamepadBack(handler: () => boolean): () => void {
  gamepadBackStack.push(handler);
  return () => {
    const index = gamepadBackStack.lastIndexOf(handler);
    if (index >= 0) gamepadBackStack.splice(index, 1);
  };
}

let referenceToggle: (() => boolean) | null = null;
let referenceSession: ((pad: Feudal3dGamepadSample) => void) | null = null;

/** 有参考图或参考模型时，三杠（Start）交给这里。返回 true 表示这一帧已用来开关大图。 */
export function registerFeudal3dReferenceToggle(handler: () => boolean): () => void {
  referenceToggle = handler;
  return () => {
    if (referenceToggle === handler) referenceToggle = null;
  };
}

/** 参考查看打开时独占手柄：主模型不再跟着摇杆转。 */
export function registerFeudal3dReferenceSession(onFrame: (pad: Feudal3dGamepadSample) => void): () => void {
  referenceSession = onFrame;
  return () => {
    if (referenceSession === onFrame) referenceSession = null;
  };
}

function dispatchFeudal3dGamepadBack(): boolean {
  for (let i = gamepadBackStack.length - 1; i >= 0; i--) {
    if (gamepadBackStack[i]!()) return true;
  }
  return false;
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

function openLtMenuPanel() {
  radialOpen = true;
  menuOpen = false;
  radialHoldProgress = 1;
  ltExpandedCategory = null;
  const cats = listLtCategories();
  ltFocus = cats.length ? { kind: "category", name: cats[0]! } : null;
  emitMenu();
  emitRadial();
}

function toggleLtCategory(name: string) {
  if (ltExpandedCategory === name) {
    ltExpandedCategory = null;
    ltFocus = { kind: "category", name };
    return;
  }
  ltExpandedCategory = name;
  const first = menuActions.findIndex((a) => ltCategoryOf(a.group) === name && !a.disabled);
  ltFocus = first >= 0 ? { kind: "action", index: first } : { kind: "category", name };
}

/** 触摸/鼠标：打开与 LT 相同的草图菜单栏（不依赖手柄）。 */
export function openFeudal3dGamepadLtMenu() {
  openLtMenuPanel();
}

/** 触摸/鼠标或 LT：切换草图菜单栏。 */
export function toggleFeudal3dGamepadLtMenu() {
  if (radialOpen) {
    resetRadial(true);
    return false;
  }
  openLtMenuPanel();
  return true;
}

export function feudal3dGamepadLtMenuOpen(): boolean {
  return radialOpen;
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



function stepLtMenu(dir: 1 | -1) {
  const focusables = buildLtFocusables();
  if (!focusables.length) return;
  let i = focusables.findIndex((f) => sameLtFocus(f, ltFocus));
  if (i < 0) i = 0;
  for (let n = 0; n < focusables.length; n++) {
    i = (i + dir + focusables.length) % focusables.length;
    const next = focusables[i]!;
    if (next.kind === "action" && menuActions[next.index]?.disabled) continue;
    ltFocus = next;
    return;
  }
}

function actionLeavesLtOpen(action: Feudal3dGamepadMenuAction | null | undefined): boolean {
  if (!action) return false;
  return action.group === "绘制" || action.group === "参数" || action.id.startsWith("tool-") || action.id.includes(":tool-");
}

function runLtMenuSelection(closeAfter: boolean) {
  if (!ltFocus) return;
  if (ltFocus.kind === "category") {
    toggleLtCategory(ltFocus.name);
    emitRadial();
    return;
  }
  const action = menuActions[ltFocus.index];
  if (action && !action.disabled) action.run();
  if (closeAfter) resetRadial(true);
  else {
    // 工具切换后仍停在该项，保持绘制组展开
    if (action && ltCategoryOf(action.group) === "绘制") ltExpandedCategory = "绘制";
    emitRadial();
  }
}

/**
 * 菜单键简表 + LT 草图菜单栏。
 * 打开任一 UI 时吃掉这一帧。返回 true 表示调用方应跳过视角操作。
 * @param nowMs 可注入时间戳（兼容旧测试；LT 现为边沿切换，不再依赖长按）
 */
export function handleFeudal3dGamepadMenu(pad: Feudal3dGamepadSample, nowMs = typeof performance !== "undefined" ? performance.now() : Date.now()): boolean {
  void nowMs;
  if (!pad.connected) {
    closeFeudal3dGamepadMenu();
    closeFeudal3dGamepadRadial();
    radialIgnoreUntilLtUp = false;
    ltDownAt = null;
    return false;
  }

  const ltHeld = pad.lt >= LT_PRESS;
  const ltEdge = ltHeld && ltDownAt == null;

  // —— LT：切换草图菜单栏（与屏幕「菜单」按钮同一面板）——
  if (ltEdge) {
    ltDownAt = nowMs;
    if (radialIgnoreUntilLtUp) {
      return true;
    }
    toggleFeudal3dGamepadLtMenu();
    return true;
  }
  if (!ltHeld) {
    ltDownAt = null;
    radialIgnoreUntilLtUp = false;
  } else if (radialIgnoreUntilLtUp) {
    return radialOpen || menuOpen;
  }

  if (radialOpen) {
    if (pad.up) stepLtMenu(-1);
    if (pad.down) stepLtMenu(1);
    const su = pad.lookY > 0.55;
    const sd = pad.lookY < -0.55;
    const sr = pad.lookX > 0.55;
    const sl = pad.lookX < -0.55;
    if (su && !stickNavWas.up) stepLtMenu(-1);
    if (sd && !stickNavWas.down) stepLtMenu(1);
    if (sr && !stickNavWas.right) stepLtMenu(1);
    if (sl && !stickNavWas.left) stepLtMenu(-1);
    stickNavWas = { up: su, down: sd, left: sl, right: sr };
    if (pad.cancel) {
      resetRadial(true);
      radialIgnoreUntilLtUp = ltHeld;
      return true;
    }
    if (pad.confirm) {
      const isCat = ltFocus?.kind === "category";
      const action = ltFocus?.kind === "action" ? menuActions[ltFocus.index] : null;
      const leaveOpen = isCat || actionLeavesLtOpen(action);
      runLtMenuSelection(!leaveOpen);
      if (!leaveOpen && !isCat) radialIgnoreUntilLtUp = ltHeld;
      return true;
    }
    if (pad.menu) {
      resetRadial(true);
      return true;
    }
    emitRadial();
    return true;
  }

  // 参考查看打开时吃掉整帧。三杠开关，B 关闭，摇杆只转参考模型。
  if (!menuOpen && referenceSession) {
    if (pad.fit && referenceToggle?.()) return true;
    if (pad.cancel && dispatchFeudal3dGamepadBack()) return true;
    referenceSession(pad);
    return true;
  }

  // 三杠（Start）：有参考就放大/收起，没有则留给适应窗口。
  if (!menuOpen && pad.fit && referenceToggle?.()) return true;

  // —— 菜单键简表 ——
  if (pad.menu) {
    menuOpen = !menuOpen;
    if (menuOpen) {
      menuIndex = Math.max(0, menuActions.findIndex((action) => !action.disabled));
    }
    emitMenu();
    return true;
  }
  if (!menuOpen) {
    if (pad.cancel && dispatchFeudal3dGamepadBack()) return true;
    return false;
  }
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
  baseSlot = null;
  overlaySlots = [];
  menuActions = [];
  gamepadBackStack.length = 0;
  referenceToggle = null;
  referenceSession = null;
  menuOpen = false;
  menuIndex = 0;
  radialIgnoreUntilLtUp = false;
  ltExpandedCategory = null;
  ltFocus = null;
  resetRadial(false);
  buttonWas.fill(false);
  resetFeudal3dPointerForTests();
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
  background: "#ffffff",
  color: "#1d2129",
  border: "1px solid #e5e6eb",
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
    createElement("div", { style: { fontSize: 12, color: "#4e5969", marginBottom: 6 } }, "工具栏 · 十字键选择 · A 确认 · B 关闭"),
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
                color: i === menu.index ? "#fff" : "#1d2129",
                opacity: action.disabled ? 0.4 : 1,
              },
            },
            action.label,
          ),
        )
      : createElement("div", { style: { fontSize: 13, opacity: 0.7 } }, "当前没有可执行的工具栏操作"),
  );
}

const ltPanelStyle: CSSProperties = {
  position: "absolute",
  left: "50%",
  bottom: 14,
  transform: "translateX(-50%)",
  zIndex: 42,
  maxWidth: "min(96%, 920px)",
  width: "max-content",
  minWidth: 280,
  display: "flex",
  flexDirection: "column",
  alignItems: "stretch",
  gap: 8,
  background: "rgba(255,255,255,0.97)",
  border: "1px solid #d9dfe8",
  borderRadius: 12,
  padding: "10px 14px",
  boxShadow: "0 8px 28px rgba(31,41,55,0.18)",
  color: "#303133",
  pointerEvents: "auto",
};

const ltRowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  justifyContent: "center",
};

const ltGroupStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 6,
};

const ltGroupLabelStyle: CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: "#6b7280",
  whiteSpace: "nowrap",
};

const ltChipStyle = (selected: boolean, disabled?: boolean): CSSProperties => ({
  padding: "7px 12px",
  borderRadius: 8,
  border: selected ? "1px solid #2563eb" : "1px solid #c9d2de",
  background: selected ? "#2563eb" : "#fff",
  color: selected ? "#fff" : "#303133",
  font: "inherit",
  fontSize: 13,
  fontWeight: selected ? 700 : 500,
  cursor: disabled ? "default" : "pointer",
  opacity: disabled ? 0.4 : 1,
  boxShadow: selected ? "0 0 0 2px #93c5fd" : "none",
});

const ltCatBtnStyle = (selected: boolean, open: boolean): CSSProperties => ({
  padding: "8px 14px",
  borderRadius: 8,
  border: selected || open ? "1px solid #2563eb" : "1px solid #c9d2de",
  background: selected ? "#2563eb" : open ? "#eff6ff" : "#fff",
  color: selected ? "#fff" : "#303133",
  font: "inherit",
  fontSize: 13,
  fontWeight: selected || open ? 700 : 600,
  cursor: "pointer",
  boxShadow: selected ? "0 0 0 2px #93c5fd" : "none",
});

/** LT / 屏幕「菜单」按钮：默认只显示顶层分类，展开后才露出具体工具（一次一组）。 */
export function Feudal3dGamepadRadialOverlay() {
  const radial = useFeudal3dGamepadRadial();
  if (!radial.open) return null;

  const categories = listLtCategories(radial.actions);
  const itemsByCat = new Map<string, { action: Feudal3dGamepadMenuAction; index: number }[]>();
  radial.actions.forEach((action, index) => {
    const name = ltCategoryOf(action.group);
    const list = itemsByCat.get(name) ?? [];
    list.push({ action, index });
    itemsByCat.set(name, list);
  });

  const expanded = radial.expandedCategory;
  const expandedItems = expanded ? itemsByCat.get(expanded) ?? [] : [];

  return createElement(
    "div",
    { role: "menu", "aria-label": "草图菜单栏", style: ltPanelStyle },
    createElement(
      "div",
      { style: { ...ltRowStyle, justifyContent: "space-between" } },
      createElement(
        "div",
        { style: { display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 14 } },
        createElement("span", null, "草图菜单栏"),
        radial.status
          ? createElement("span", { style: { fontSize: 12, fontWeight: 500, color: "#6b7280" } }, radial.status)
          : null,
      ),
      createElement(
        "div",
        { style: { fontSize: 11, color: "#6b7280" } },
        "十字键选分类/项 · A 展开或确认 · B/LT 关闭",
      ),
    ),
    createElement(
      "div",
      { style: ltRowStyle, role: "group", "aria-label": "菜单分类" },
      ...categories.map((name) => {
        const open = expanded === name;
        const selected = radial.focusKind === "category" && radial.focusCategory === name;
        return createElement(
          "button",
          {
            key: name,
            type: "button",
            role: "menuitem",
            "aria-expanded": open,
            style: ltCatBtnStyle(selected, open),
            onClick: () => {
              toggleLtCategory(name);
              emitRadial();
            },
          },
          `${name}${open ? "▴" : "▾"}`,
        );
      }),
    ),
    expanded
      ? createElement(
          "div",
          { key: `items-${expanded}`, style: { ...ltRowStyle, flexDirection: expanded === "变换" ? "column" : "row", alignItems: expanded === "变换" ? "stretch" : "center" } },
          ...(() => {
            const chip = (action: Feudal3dGamepadMenuAction, index: number) => {
              const selected = radial.focusKind === "action" && radial.index === index;
              return createElement(
                "button",
                {
                  key: action.id,
                  type: "button",
                  role: "menuitem",
                  disabled: !!action.disabled,
                  style: ltChipStyle(selected, action.disabled),
                  onClick: () => {
                    if (action.disabled) return;
                    ltFocus = { kind: "action", index };
                    ltExpandedCategory = expanded;
                    action.run();
                    const leaveOpen = actionLeavesLtOpen(action);
                    if (!leaveOpen) closeFeudal3dGamepadRadial();
                    else emitRadial();
                  },
                },
                action.label,
              );
            };
            // 「变换」按细分组展示：镜像 / 线性阵列 / 环形阵列
            if (expanded === "变换") {
              const order = ["镜像", "线性阵列", "环形阵列", "环形"];
              const seen = new Set<string>();
              const groups: { label: string; items: typeof expandedItems }[] = [];
              for (const name of order) {
                const items = expandedItems.filter((x) => (x.action.group || "") === name);
                if (!items.length || seen.has(name)) continue;
                seen.add(name);
                groups.push({ label: name === "环形" ? "环形阵列" : name, items });
              }
              for (const item of expandedItems) {
                const g = item.action.group || "变换";
                if (seen.has(g) || (g === "环形" && seen.has("环形阵列"))) continue;
                seen.add(g);
                groups.push({ label: g, items: expandedItems.filter((x) => (x.action.group || "变换") === g) });
              }
              return groups.map((g) =>
                createElement(
                  "div",
                  { key: g.label, style: ltGroupStyle, role: "group", "aria-label": g.label },
                  createElement("span", { style: ltGroupLabelStyle }, `${g.label}`),
                  ...g.items.map(({ action, index }) => chip(action, index)),
                ),
              );
            }
            return [
              createElement(
                "div",
                { style: ltGroupStyle, role: "group", "aria-label": `${expanded}工具` },
                createElement("span", { style: ltGroupLabelStyle }, expanded),
                ...expandedItems.map(({ action, index }) => chip(action, index)),
              ),
            ];
          })(),
        )
      : null,
    radial.actions.length === 0
      ? createElement("div", { style: { fontSize: 13, color: "#6b7280", textAlign: "center" } }, "当前没有可执行的菜单操作")
      : categories.length && !expanded
        ? createElement("div", { style: { fontSize: 12, color: "#9ca3af", textAlign: "center" } }, "点分类展开工具")
        : null,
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

function crosshairAt(pointer: Feudal3dPointer): CSSProperties {
  const x = pointer.on ? pointer.x : 0;
  const y = pointer.on ? pointer.y : 0;
  return {
    ...crosshairStyle,
    left: `${50 + x * 50}%`,
    top: `${50 - y * 50}%`,
  };
}

/** 手柄连上后画准星，A 键按这里拾取。指针模式时准星随右摇杆移动。 */
export function Feudal3dGamepadCrosshair() {
  const [on, setOn] = useState(false);
  const [pointer, setPointer] = useState<Feudal3dPointer>({ on: false, x: 0, y: 0 });
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const connected = feudal3dGamepadConnected();
      setOn((prev) => (prev === connected ? prev : connected));
      const next = feudal3dPointer();
      setPointer((prev) => (prev.on === next.on && prev.x === next.x && prev.y === next.y ? prev : next));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  if (!on) return null;
  const color = pointer.on ? "#d97706" : "#2563eb";
  return createElement(
    "div",
    { "aria-hidden": true, style: crosshairAt(pointer) },
    createElement("div", {
      style: {
        position: "absolute",
        left: 8,
        top: 0,
        width: 2,
        height: 18,
        background: color,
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
        background: color,
        opacity: 0.85,
      },
    }),
  );
}
