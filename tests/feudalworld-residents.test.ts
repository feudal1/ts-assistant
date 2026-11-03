import assert from "node:assert/strict";
import test from "node:test";
import { NPC_ROSTER, npcAwake } from "../src/feudalworld/npcRoster";
import { createVillageWorld, WORLD_SCALE as S } from "../src/feudalworld/villageWorld";
import { groundHeight, moveInWorld } from "../src/feudalworld/worldPhysics";
import { verticalStep } from "../src/feudalworld/verticalMotion";

test("each resident owns a reachable home in the overlapping two-level street", () => {
  const { group, collision } = createVillageWorld();
  const homes = group.userData.feudalworldResidentHomes;
  assert.equal(homes.length, 7);
  for (const home of homes) {
    const entered = moveInWorld(home.doorX, home.doorZ, home.x-home.doorX, home.z-home.doorZ, 3.5, collision, home.height);
    assert.ok(Math.hypot(entered.x-home.x, entered.z-home.z) < .01);
    assert.equal(groundHeight(home.doorX, home.doorZ, collision, home.height), home.height);
  }
  assert.equal(homes[0].x, homes[3].x);
  assert.equal(homes[0].z, homes[3].z);
  assert.notEqual(homes[0].height, homes[3].height);
  const top = moveInWorld(-4*S, 28*S, 0, 17*S, 3.5, collision, 0);
  assert.equal(top.z, 45*S);
  assert.equal(groundHeight(top.x, top.z, collision, 6.4*S), 6.4*S);
  const drop = moveInWorld(16.5*S, 40*S, 4*S, 0, 3.5, collision, 6.4*S);
  assert.equal(drop.x, 20.5*S);
  assert.equal(groundHeight(drop.x, drop.z, collision, 6.4*S), 0);
});

test("falling from high streets is continuous and lands on the lower ground", () => {
  let state = verticalStep(120, 0, 0, 1/60, false);
  assert.ok(state.y > 119 && state.y < 120);
  for (let i = 0; i < 180; i++) state = verticalStep(state.y, state.velocity, 0, 1/60, false);
  assert.deepEqual(state, { y: 0, velocity: 0, airborne: false });
  state = verticalStep(80, 0, 80, 1/60, true);
  assert.ok(state.y > 80);
  for (let i = 0; i < 180; i++) state = verticalStep(state.y, state.velocity, 0, 1/60, false);
  assert.equal(state.y, 0);
  assert.equal(state.airborne, false);
});

test("residents have distinct identities and occupations", () => {
  assert.equal(new Set(NPC_ROSTER.map(npc => npc.id)).size, 7);
  assert.equal(new Set(NPC_ROSTER.map(npc => npc.job)).size, 7);
});
test("only following or talking residents wake while visible", () => {
  for (const following of [false, true]) for (const talking of [false, true]) {
    assert.equal(npcAwake(following, talking, true), following || talking);
    assert.equal(npcAwake(following, talking, false), false);
  }
});
test("server gives each resident its own profession and rejects unknown identities", async () => {
  const { residentIdentity } = await import("../server/feudalworldResidentIdentity.mjs");
  for (const npc of NPC_ROSTER) {
    assert.ok(residentIdentity(npc.id).includes(npc.name));
    assert.ok(residentIdentity(npc.id).includes(npc.job));
  }
  assert.equal(residentIdentity("__proto__"), "");
});
