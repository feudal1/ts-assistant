import assert from "node:assert/strict";
import { test } from "node:test";
import { groundHeight, moveInWorld, type WorldCollision } from "../src/feudalworld/worldPhysics";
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

test("terraces are reached by stairs while retaining walls stop movement", () => {
  const { collision } = createVillageWorld();
  const walk = (x: number, z: number, dx: number, dz: number) => moveInWorld(x * S, z * S, dx * S, dz * S, 0.28 * S, collision);
  assert.equal(groundHeight(0, 27 * S, collision), 0);
  const west = walk(-15, -9, -8, 0);
  assert.equal(west.x, -23 * S);
  assert.equal(groundHeight(west.x, west.z, collision), 1.6 * S);
  const middle = walk(-29, -7, 0, -5);
  assert.equal(middle.z, -12 * S);
  assert.equal(groundHeight(middle.x, middle.z, collision), 3.2 * S);
  const top = walk(-32, -11, 0, -9);
  assert.equal(top.z, -20 * S);
  assert.equal(groundHeight(top.x, top.z, collision), 4.8 * S);
  assert.ok(walk(-19, -18, -5, 0).x > -21 * S);
  const north = walk(11, -19, 0, -12);
  assert.equal(north.z, -31 * S);
  assert.equal(groundHeight(north.x, north.z, collision), 1.6 * S);
  assert.equal(walk(11, -31, 0, 12).z, -19 * S);
});

test("four residential levels connect by stairs and upper homes have open doors", () => {
  const { collision } = createVillageWorld();
  for (const [z, height] of [[27, 0], [-29, 1.6], [-39, 3.2], [-47, 4.8]]) {
    assert.equal(groundHeight(7 * S, z * S, collision), height * S);
  }
  for (const [start, end] of [[-34, -39], [-42, -47]]) {
    const up = moveInWorld(7 * S, start * S, 0, (end - start) * S, 0.28 * S, collision);
    assert.equal(up.z, end * S);
    const down = moveInWorld(up.x, up.z, 0, (start - end) * S, 0.28 * S, collision);
    assert.equal(down.z, start * S);
  }
  for (const [z, height] of [[-33, 1.6], [-42, 3.2], [-50, 4.8]]) {
    const doorway = moveInWorld(0, (z + 3) * S, 0, -3 * S, 0.28 * S, collision);
    assert.equal(doorway.z, z * S);
    assert.equal(groundHeight(doorway.x, doorway.z, collision), height * S);
    const wall = moveInWorld(2 * S, (z + 3) * S, 0, -3 * S, 0.28 * S, collision);
    assert.ok(wall.z > (z + 2) * S);
  }
});
