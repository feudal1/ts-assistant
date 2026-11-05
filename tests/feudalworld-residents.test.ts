import assert from "node:assert/strict";
import test from "node:test";
import { NPC_ROSTER, npcAwake } from "../src/feudalworld/npcRoster";
import { createVillageWorld, WORLD_SCALE as S } from "../src/feudalworld/villageWorld";
import { groundHeight, moveInWorld } from "../src/feudalworld/worldPhysics";
import { verticalStep } from "../src/feudalworld/verticalMotion";

test("each resident owns a reachable home on a distinct tiered street", () => {
  const { group, collision } = createVillageWorld();
  const homes = group.userData.feudalworldResidentHomes;
  assert.equal(homes.length, 7);
  const buildings = group.userData.feudalworldBuildings as {
    x: number; z: number; height: number; doorX: number; doorZ: number;
    accessRoute: { x: number; z: number; height: number }[];
  }[];
  const walk = (points: typeof buildings[number]["accessRoute"]) => {
    let x = points[0].x * S, z = points[0].z * S, foot = points[0].height * S;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], dx = (b.x - a.x) * S, dz = (b.z - a.z) * S;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (0.08 * S)));
      for (let step = 0; step < steps; step++) {
        const next = moveInWorld(x, z, dx / steps, dz / steps, 0.28 * S, collision, foot);
        x = next.x; z = next.z; foot = groundHeight(x, z, collision, foot);
      }
      assert.ok(Math.hypot(x / S - b.x, z / S - b.z) < 0.15, "blocked resident route");
      assert.ok(Math.abs(foot / S - b.height) < 0.3, "resident route changed tiers unexpectedly");
    }
  };
  for (const home of homes) {
    const building = buildings.find((item) =>
      Math.abs(item.x * S - home.x) < 0.01 && Math.abs(item.z * S - home.z) < 0.01
      && Math.abs(item.height * S - home.height) < 0.01);
    assert.ok(building, "resident must have a matching modelled home");
    assert.ok(building.accessRoute.length >= 4);
    walk(building.accessRoute);
    walk([...building.accessRoute].reverse());
    const entered = moveInWorld(home.doorX, home.doorZ, home.x - home.doorX, home.z - home.doorZ, 3.5, collision, home.height);
    assert.ok(Math.hypot(entered.x - home.x, entered.z - home.z) < 0.01);
    assert.equal(groundHeight(home.doorX, home.doorZ, collision, home.height), home.height);
  }
  // Storeys twist (east half +3.2, chunks +0..0.6), so count storeys rather than exact heights.
  assert.equal(new Set(homes.map((home: { height: number }) => Math.floor((home.height / S + 0.01) / 6.4))).size, 5);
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
