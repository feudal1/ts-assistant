import assert from "node:assert/strict";
import { test } from "node:test";
import { moveInWorld, type WorldCollision } from "../src/feudalworld/worldPhysics";
import { createVillageWorld, WORLD_SCALE as S } from "../src/feudalworld/villageWorld";

const world: WorldCollision = { colliders: [{ minX: 5, maxX: 6, minZ: -2, maxZ: 2 }], bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 } };

test("a swept move stops at a wall even when one frame crosses its entire thickness", () => {
  assert.equal(moveInWorld(0, 0, 15, 0, 0.5, world).x, 4.5);
  assert.equal(moveInWorld(12, 0, -15, 0, 0.5, world).x, 6.5);
});

test("players can slide along a wall and stay within the world boundary", () => {
  assert.deepEqual(moveInWorld(4.5, 0, 1, 1, 0.5, world), { x: 4.5, z: 1 });
  assert.deepEqual(moveInWorld(19, 19, 10, 10, 0.5, world), { x: 19.5, z: 19.5 });
});

test("the actual village has an open inn doorway, solid walls, and a traversable river bridge", () => {
  const village = createVillageWorld();
  const door = moveInWorld(-13 * S, 11 * S, 0, -5 * S, 0.28 * S, village.collision);
  assert.equal(door.z, 6 * S);
  const wall = moveInWorld(-16 * S, 11 * S, 0, -5 * S, 0.28 * S, village.collision);
  assert.ok(wall.z > 8 * S);
  const bridge = moveInWorld(22 * S, 0, 11 * S, 0, 0.28 * S, village.collision);
  assert.equal(bridge.x, 33 * S);
  const water = moveInWorld(22 * S, 12 * S, 11 * S, 0, 0.28 * S, village.collision);
  assert.ok(water.x < 24 * S);
  let meshCount = 0;
  village.group.traverse((object) => { if ((object as { isMesh?: boolean }).isMesh) meshCount += 1; });
  assert.ok(meshCount < 100, `batched village has ${meshCount} meshes`);
});
