import { handleFeudal3dGamepadMenu, registerFeudal3dGamepadMenu, sampleFeudal3dGamepad, shapeStick } from "../src/feudal3dGamepad";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

assert(shapeStick(0.1) === 0, "inside deadzone");
assert(shapeStick(1) === 1, "full stick");
assert(shapeStick(-1) === -1, "full stick left");
const mid = shapeStick(0.58);
assert(mid > 0 && mid < 0.58, `curve should soften mid stick, got ${mid}`);

function pad(axes: number[], pressed: boolean[] = []): Gamepad {
  const buttons = Array.from({ length: 16 }, (_, i) => {
    const on = !!pressed[i];
    return { pressed: on, value: on ? 1 : 0, touched: on };
  });
  return { connected: true, mapping: "standard", axes, buttons, id: "test", index: 0, timestamp: 0 } as Gamepad;
}

const prev = new Array<boolean>(16).fill(false);
const idle = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], prev);
assert(idle.connected && idle.lookX === 0 && idle.zoom === 0 && !idle.confirm, "idle pad");

const look = sampleFeudal3dGamepad([pad([0, -1, 0.05, 0])], prev);
assert(look.lookY === 1, `stick up should be +lookY, got ${look.lookY}`);
assert(look.panX === 0, "right stick inside deadzone should not pan");

const click = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], prev);
assert(click.confirm, "A edge");
const held = sampleFeudal3dGamepad([pad([0, 0, 0, 0], [true])], prev);
assert(!held.confirm, "A held is not a second click");
const released = sampleFeudal3dGamepad([pad([0, 0, 0, 0])], prev);
assert(!released.confirm, "A up");

const zoom = sampleFeudal3dGamepad([pad([0, 0, 0, 0], Object.assign([], { 7: true }))], prev);
assert(zoom.zoom > 0.9, `RT should zoom in, got ${zoom.zoom}`);

const none = sampleFeudal3dGamepad([null], prev);
assert(!none.connected, "disconnect");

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

console.log("feudal3d gamepad ok");
