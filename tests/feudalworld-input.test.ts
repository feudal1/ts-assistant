import assert from "node:assert/strict";
import { test } from "node:test";
import { updateRunToggle } from "../src/feudalworld/playerInput";

test("L3 keeps running after release and a second press switches back to walking", () => {
  const state = { running: false, pressed: false };
  assert.equal(updateRunToggle(state, false), false);
  assert.equal(updateRunToggle(state, true), true);
  for (let i = 0; i < 120; i++) assert.equal(updateRunToggle(state, true), true);
  assert.equal(updateRunToggle(state, false), true);
  assert.equal(updateRunToggle(state, true), false);
  assert.equal(updateRunToggle(state, false), false);
});

test("pressing L3 in menus does not toggle or carry a press into gameplay", () => {
  const state = { running: false, pressed: false };
  assert.equal(updateRunToggle(state, true, false), false);
  assert.equal(updateRunToggle(state, true, true), false);
  updateRunToggle(state, false);
  assert.equal(updateRunToggle(state, true), true);
});
