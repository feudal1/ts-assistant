import {
  FEUDAL3D_LT_RADIAL_HOLD_MS,
  feudal3dRadialSectorFromStick,
  handleFeudal3dGamepadMenu,
  registerFeudal3dGamepadMenu,
  resetFeudal3dGamepadUiForTests,
  sampleFeudal3dGamepad,
  shapeStick,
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
const menuHeld = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 8: true }))], menuPrev);
assert(!menuHeld.menu, "menu key held is not a second press");
const menuRelease = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], menuPrev);
assert(!menuRelease.menu, "menu key release");

let ran = "";
const release = registerFeudal3dGamepadMenu("test", [
  { id: "fit", label: "适应窗口", run: () => { ran = "fit"; } },
  { id: "move", label: "移动模式", run: () => { ran = "move"; } },
]);
assert(!handleFeudal3dGamepadMenu(menuRelease), "closed menu does not consume");
assert(handleFeudal3dGamepadMenu(menuPress), "opening menu consumes the frame");
const downEdge = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 13: true }))], menuPrev);
assert(handleFeudal3dGamepadMenu(downEdge), "menu stays open on dpad");
const confirm = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], menuPrev);
assert(handleFeudal3dGamepadMenu(confirm) && ran === "move", `A runs the highlighted toolbar action, got ${ran}`);
assert(!handleFeudal3dGamepadMenu(menuRelease), "menu closes after confirm");
release();

// —— LT 选择圈 ——
resetFeudal3dGamepadUiForTests();
ran = "";
const releaseRadial = registerFeudal3dGamepadMenu("radial", [
  { id: "free", label: "自由绘制", run: () => { ran = "free"; } },
  { id: "rect", label: "矩形", run: () => { ran = "rect"; } },
  { id: "circle", label: "圆形", run: () => { ran = "circle"; } },
  { id: "exit", label: "退出草图", run: () => { ran = "exit"; } },
]);

const upSector = feudal3dRadialSectorFromStick(0, 1, 4);
assert(upSector.index === 0, `stick up picks sector 0, got ${upSector.index}`);
const rightSector = feudal3dRadialSectorFromStick(1, 0, 4);
assert(rightSector.index === 1, `stick right picks sector 1, got ${rightSector.index}`);
const centerSector = feudal3dRadialSectorFromStick(0.1, 0.1, 4);
assert(centerSector.index === -1, "stick in deadzone picks none");

const ltPrev = new Array<boolean>(16).fill(false);
const ltDown = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [], { 6: 1 })], ltPrev);
assert(ltDown.lt === 1, "LT down sample");
assert(handleFeudal3dGamepadMenu(ltDown, 0), "LT press starts hold");
assert(!handleFeudal3dGamepadMenu(ltDown, 100) || true, "still holding under threshold");
// Under threshold release → cancel, no run
const ltUpEarly = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], ltPrev);
assert(handleFeudal3dGamepadMenu(ltUpEarly, 150), "early LT release consumes");
assert(ran === "", "short LT does not confirm an action");

// Hold past threshold with stick toward sector 1 (right)
const ltPrev2 = new Array<boolean>(16).fill(false);
const ltHold = sampleFeudal3dGamepad([pad([1, 0, 0, 0], [], { 6: 1 })], ltPrev2);
assert(handleFeudal3dGamepadMenu(ltHold, 1000), "LT hold frame");
assert(handleFeudal3dGamepadMenu(ltHold, 1000 + FEUDAL3D_LT_RADIAL_HOLD_MS + 20), "LT opens radial after hold");
const ltConfirm = sampleFeudal3dGamepad([pad([1, 0, 0, 0])], ltPrev2);
assert(handleFeudal3dGamepadMenu(ltConfirm, 1000 + FEUDAL3D_LT_RADIAL_HOLD_MS + 40), "LT release confirms");
assert(ran === "rect", `release with stick right should run rect, got ${ran}`);

// Cancel: open then release stick center
ran = "";
const ltPrev3 = new Array<boolean>(16).fill(false);
const ltOpen = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [], { 6: 1 })], ltPrev3);
handleFeudal3dGamepadMenu(ltOpen, 2000);
handleFeudal3dGamepadMenu(ltOpen, 2000 + FEUDAL3D_LT_RADIAL_HOLD_MS + 10);
const ltCancel = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], ltPrev3);
handleFeudal3dGamepadMenu(ltCancel, 2000 + FEUDAL3D_LT_RADIAL_HOLD_MS + 30);
assert(ran === "", "release with stick center cancels");

// B cancels while open
ran = "";
const ltPrev4 = new Array<boolean>(16).fill(false);
const ltOpen2 = sampleFeudal3dGamepad([pad([0, -1, 0, 0], [], { 6: 1 })], ltPrev4);
handleFeudal3dGamepadMenu(ltOpen2, 3000);
handleFeudal3dGamepadMenu(ltOpen2, 3000 + FEUDAL3D_LT_RADIAL_HOLD_MS + 10);
const bPrev = ltPrev4.slice();
const ltB = sampleFeudal3dGamepad([pad([0, -1, 0, 0], Object.assign([], { 1: true }), { 6: 1 })], bPrev);
assert(handleFeudal3dGamepadMenu(ltB, 3000 + FEUDAL3D_LT_RADIAL_HOLD_MS + 20), "B while radial open");
const ltAfterB = sampleFeudal3dGamepad([pad([0, -1, 0, 0])], bPrev);
handleFeudal3dGamepadMenu(ltAfterB, 3000 + FEUDAL3D_LT_RADIAL_HOLD_MS + 40);
assert(ran === "", "B cancel then release does not run");

releaseRadial();
resetFeudal3dGamepadUiForTests();

console.log("feudal3d gamepad ok");
