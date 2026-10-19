import { stepReferenceOrbit, type ReferenceOrbit } from "../src/feudal3dReferenceModel";
import {
  feudal3dGamepadLtMenuOpen,
  handleFeudal3dGamepadMenu,
  openFeudal3dGamepadLtMenu,
  registerFeudal3dGamepadMenu,
  resetFeudal3dGamepadUiForTests,
  registerFeudal3dReferenceToggle,
  registerFeudal3dReferenceSession,
  feudal3dAimNdc,
  resetFeudal3dPointerForTests,
  lockFeudal3dPointer,
  sampleFeudal3dGamepad,
  shapeStick,
  stepFeudal3dPointer,
  toggleFeudal3dGamepadLtMenu,
} from "../src/feudal3dGamepad";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

assert(shapeStick(0.1) === 0, "inside deadzone");
assert(shapeStick(1) === 1, "full stick");
assert(shapeStick(-1) === -1, "full stick left");
const mid = shapeStick(0.58);
assert(mid > 0 && mid < 0.58, `curve should soften mid stick, got ${mid}`);

function pad(axes: number[], pressed: boolean[] = [], values: Record<number, number> = {}): Gamepad {
  const buttons = Array.from({ length: 16 }, (_, i) => {
    const value = values[i] ?? (pressed[i] ? 1 : 0);
    const on = value > 0.55 || !!pressed[i];
    return { pressed: on, value, touched: on };
  });
  return { connected: true, mapping: "standard", axes, buttons, id: "test", index: 0, timestamp: 0 } as Gamepad;
}

const prev = new Array<boolean>(16).fill(false);
const idle = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], prev);
assert(idle.connected && idle.lookX === 0 && idle.zoom === 0 && !idle.confirm && idle.lt === 0, "idle pad");

const look = sampleFeudal3dGamepad([pad([0, -1, 0.05, 0])], prev);
assert(look.lookY === 1, `stick up should be +lookY, got ${look.lookY}`);
assert(look.panX === 0, "right stick inside deadzone should not pan");

const click = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], prev);
assert(click.confirm, "A edge");
const held = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], prev);
assert(!held.confirm, "A held is not a second click");
const released = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], prev);
assert(!released.confirm, "A up");

const rtNoZoom = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 7: true }))], prev);
assert(rtNoZoom.zoom === 0, `RT must not zoom, got ${rtNoZoom.zoom}`);

const ltZoom = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [], { 6: 1 })], prev);
assert(ltZoom.lt === 1, "LT value exposed");
assert(ltZoom.zoom === 0, "LT is menu-only; must not zoom");

const rbZoom = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 5: true }))], prev);
assert(rbZoom.zoom > 0.8, `RB should zoom in, got ${rbZoom.zoom}`);

const lbZoom = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 4: true }))], prev);
assert(lbZoom.zoom < -0.8, `LB should zoom out, got ${lbZoom.zoom}`);

const none = sampleFeudal3dGamepad([null], prev);
assert(!none.connected, "disconnect");

resetFeudal3dGamepadUiForTests();
const menuPrev = new Array<boolean>(16).fill(false);
const menuPress = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 8: true }))], menuPrev);
assert(menuPress.menu && !menuPress.fit, "menu key is button 8, not Start");
const startPrev = new Array<boolean>(16).fill(false);
const startPress = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 9: true }))], startPrev);
assert(startPress.fit && !startPress.menu, "三杠 / Start is button 9");
let viewed = 0;
const releaseRef = registerFeudal3dReferenceToggle(() => {
  viewed += 1;
  return true;
});
assert(handleFeudal3dGamepadMenu(startPress), "Start with a reference consumes the frame");
assert(viewed === 1, "Start toggles the reference viewer");
releaseRef();
sampleFeudal3dGamepad([pad([0, 0, 0, 0])], startPrev);
const startAgain = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 9: true }))], startPrev);
assert(!handleFeudal3dGamepadMenu(startAgain), "Start without a reference still fits the view");
resetFeudal3dGamepadUiForTests();
const sessionPrev = new Array<boolean>(16).fill(false);
let spun = 0;
const releaseSession = registerFeudal3dReferenceSession((sample) => { spun += Math.abs(sample.lookX); });
const lookFrame = sampleFeudal3dGamepad([pad([1, 0, 0, 0])], sessionPrev);
assert(handleFeudal3dGamepadMenu(lookFrame) && spun > 0, "open reference model consumes the look stick");
releaseSession();
const lookAfter = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], sessionPrev);
assert(!handleFeudal3dGamepadMenu(lookAfter), "closing the reference model returns the stick to the main view");
const orbit: ReferenceOrbit = { yaw: 0, pitch: 0, dist: 100, target: { x: 0, y: 0, z: 0 } as never, radius: 20 };
stepReferenceOrbit(orbit, 1, 0, 0, 0.5);
assert(orbit.yaw < 0, "left stick yaws the reference model");
stepReferenceOrbit(orbit, 0, 0, 1, 0.5);
assert(orbit.dist < 100, "RB zooms the reference model in");
const menuHeld = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 8: true }))], menuPrev);
assert(!menuHeld.menu, "menu key held is not a second press");
const menuRelease = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], menuPrev);
assert(!menuRelease.menu, "menu key release");

let ran = "";
const release = registerFeudal3dGamepadMenu("test", [
  { id: "fit", label: "适应窗口", group: "视图", run: () => { ran = "fit"; } },
  { id: "move", label: "移动模式", group: "视图", run: () => { ran = "move"; } },
]);
assert(!handleFeudal3dGamepadMenu(menuRelease), "closed menu does not consume");
assert(handleFeudal3dGamepadMenu(menuPress), "opening menu consumes the frame");
const downEdge = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 13: true }))], menuPrev);
assert(handleFeudal3dGamepadMenu(downEdge), "menu stays open on dpad");
const confirm = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], menuPrev);
assert(handleFeudal3dGamepadMenu(confirm) && ran === "move", `A runs the highlighted toolbar action, got ${ran}`);
assert(!handleFeudal3dGamepadMenu(menuRelease), "menu closes after confirm");
release();

// —— LT 草图菜单栏（边沿切换，非武器圈）——
resetFeudal3dGamepadUiForTests();
ran = "";
const releaseLt = registerFeudal3dGamepadMenu("lt", [
  { id: "tool-free", label: "自由绘制", group: "绘制", run: () => { ran = "free"; } },
  { id: "tool-rect", label: "矩形", group: "绘制", run: () => { ran = "rect"; } },
  { id: "finish", label: "完成轮廓", group: "完成", run: () => { ran = "finish"; } },
  { id: "extrude", label: "拉伸", group: "完成", run: () => { ran = "extrude"; } },
  { id: "exit-sketch", label: "退出草图", group: "编辑", run: () => { ran = "exit"; } },
]);

assert(!feudal3dGamepadLtMenuOpen(), "lt menu starts closed");
assert(toggleFeudal3dGamepadLtMenu() === true, "touch/mouse toggle opens");
assert(feudal3dGamepadLtMenuOpen(), "openFeudal3d via toggle");
assert(toggleFeudal3dGamepadLtMenu() === false, "toggle closes");
assert(!feudal3dGamepadLtMenuOpen(), "closed after toggle");

openFeudal3dGamepadLtMenu();
assert(feudal3dGamepadLtMenuOpen(), "openFeudal3dGamepadLtMenu");

const ltPrev = new Array<boolean>(16).fill(false);
resetFeudal3dGamepadUiForTests();
registerFeudal3dGamepadMenu("lt2", [
  { id: "tool-free", label: "自由绘制", group: "绘制", run: () => { ran = "free"; } },
  { id: "tool-rect", label: "矩形", group: "绘制", run: () => { ran = "rect"; } },
  { id: "extrude", label: "拉伸", group: "完成", run: () => { ran = "extrude"; } },
]);
ran = "";
const ltDown = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [], { 6: 1 })], ltPrev);
assert(handleFeudal3dGamepadMenu(ltDown, 0), "LT edge opens panel");
assert(feudal3dGamepadLtMenuOpen(), "LT opens sketch menu panel");
const ltHold = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [], { 6: 1 })], ltPrev);
assert(handleFeudal3dGamepadMenu(ltHold, 100), "LT held keeps panel, consumes");
assert(feudal3dGamepadLtMenuOpen(), "still open while LT held");
const ltUp = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], ltPrev);
assert(handleFeudal3dGamepadMenu(ltUp, 200), "LT release while open still consumes");
assert(feudal3dGamepadLtMenuOpen(), "release LT does not auto-close panel");

// 默认焦点在顶层「绘制」：A 展开并落到第一项 free；再 dpad 到 rect；A 执行
const aOpenDraw = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], ltPrev);
handleFeudal3dGamepadMenu(aOpenDraw, 300);
assert(ran === "", "A on category expands without running action");
assert(feudal3dGamepadLtMenuOpen(), "still open after expand");
const dpadDown = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 13: true }))], ltPrev);
handleFeudal3dGamepadMenu(dpadDown, 310);
const aConfirm = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], ltPrev);
handleFeudal3dGamepadMenu(aConfirm, 320);
assert(ran === "rect", `expand+dpad+A selects rect tool, got ${ran}`);
assert(feudal3dGamepadLtMenuOpen(), "tool pick leaves panel open");

// 焦点仍在 rect：再下到「完成」分类 → A 展开并落到拉伸 → 再 A 执行
const dpadToFinishCat = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 13: true }))], ltPrev);
handleFeudal3dGamepadMenu(dpadToFinishCat, 330);
ran = "";
const aOpenFinish = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], ltPrev);
handleFeudal3dGamepadMenu(aOpenFinish, 340);
assert(ran === "", "A on 完成 expands without running");
assert(feudal3dGamepadLtMenuOpen(), "still open after expanding 完成");
sampleFeudal3dGamepad([pad([0, 0, 0, 0])], ltPrev); // release A for next edge
const aExtrude = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], ltPrev);
handleFeudal3dGamepadMenu(aExtrude, 350);
assert(ran === "extrude", `A on 拉伸 runs extrude, got ${ran}`);
assert(!feudal3dGamepadLtMenuOpen(), "non-tool action closes panel");

// B closes
openFeudal3dGamepadLtMenu();
const bPrev = new Array<boolean>(16).fill(false);
const bPress = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 1: true }))], bPrev);
handleFeudal3dGamepadMenu(bPress, 400);
assert(!feudal3dGamepadLtMenuOpen(), "B closes LT menu");

releaseLt();
resetFeudal3dGamepadUiForTests();

resetFeudal3dPointerForTests();
const pointerPrev = new Array<boolean>(16).fill(false);
const xPress = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 2: true }))], pointerPrev);
assert(xPress.pointer && !xPress.confirm, "X is the pointer toggle, not A");
const opened = stepFeudal3dPointer(xPress, 0.016);
assert(opened.on && opened.toggled, "X enters pointer mode");
assert(feudal3dAimNdc().x === 0 && feudal3dAimNdc().y === 0, "pointer starts at center");
const xHeld = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 2: true }))], pointerPrev);
assert(!xHeld.pointer, "X held is not a second toggle");
const moved = stepFeudal3dPointer({ ...xHeld, panX: 1, panY: 0 }, 0.5);
assert(moved.on && feudal3dAimNdc().x > 0.7, `right stick moves the pointer, got ${feudal3dAimNdc().x}`);
const panBlocked = { ...xHeld, panX: 1, panY: 0, pointer: false, cancel: false };
assert(stepFeudal3dPointer(panBlocked, 0).on, "stick does not leave pointer mode");
const bExit = stepFeudal3dPointer({ ...xHeld, pointer: false, cancel: true, panX: 0, panY: 0 }, 0.016);
assert(!bExit.on && bExit.cancelConsumed, "B leaves pointer mode and consumes cancel");
assert(feudal3dAimNdc().x === 0 && feudal3dAimNdc().y === 0, "aim returns to center after exit");
resetFeudal3dPointerForTests();
lockFeudal3dPointer(true);
const locked = stepFeudal3dPointer({ ...xHeld, pointer: true, cancel: true, panX: 1, panY: 0 }, 0.2);
assert(locked.on && !locked.toggled && !locked.cancelConsumed, "sketch pen stays on when X/B are pressed");
assert(feudal3dAimNdc().x > 0.2, "right stick still moves the pen");
lockFeudal3dPointer(false);

console.log("feudal3d gamepad ok");
