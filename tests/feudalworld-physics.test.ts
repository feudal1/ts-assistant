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
  assert.ok(Math.abs(bridge.x - 33 * S) < 1e-6);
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
  assert.ok(Math.abs(west.x + 23 * S) < 1e-6);
  assert.equal(groundHeight(west.x, west.z, collision), 1.6 * S);
  const middle = walk(-29, -7, 0, -5);
  assert.ok(Math.abs(middle.z - -12 * S) < 1e-6);
  assert.equal(groundHeight(middle.x, middle.z, collision), 3.2 * S);
  const top = walk(-32, -11, 0, -7);
  assert.ok(Math.abs(top.z + 18 * S) < 1e-6);
  assert.equal(groundHeight(top.x, top.z, collision), 4.8 * S);
  assert.ok(walk(-19, -18, -5, 0).x > -21 * S);
  const north = walk(11, -19, 0, -12);
  assert.ok(Math.abs(north.z + 31 * S) < 1e-6);
  assert.equal(groundHeight(north.x, north.z, collision), 1.6 * S);
  assert.ok(Math.abs(walk(11, -31, 0, 12).z + 19 * S) < 1e-6);
});

test("all four valley sides have connected switchback stairs and four elevations", () => {
  const { collision } = createVillageWorld();
  const stairs = [
    [-15, -9, -23, -9], [-29, -7, -29, -12], [-32, -11, -32, -18],
    [11, -19, 11, -29], [7, -33, 7, -39], [-5, -43, -5, -49],
    [36, -2, 36, 5], [36, 7, 41, 7], [47, 10, 53, 10],
    [-16, 22, -16, 30], [-14, 34, -14, 40], [-10, 44, -10, 50],
  ];
  for (const [x, z, tx, tz] of stairs) {
    const up = moveInWorld(x * S, z * S, (tx - x) * S, (tz - z) * S, 0.28 * S, collision);
    assert.ok(Math.abs(up.x - tx * S) < 0.001 && Math.abs(up.z - tz * S) < 0.001, `blocked stair ${x},${z} -> ${tx},${tz}`);
    const down = moveInWorld(up.x, up.z, (x - tx) * S, (z - tz) * S, 0.28 * S, collision);
    assert.ok(Math.abs(down.x - x * S) < 0.001 && Math.abs(down.z - z * S) < 0.001);
  }
  for (const [x, z] of [[-32, -18], [-5, -49], [55, 10], [-10, 50]]) {
    assert.equal(groundHeight(x * S, z * S, collision), 4.8 * S);
  }
  assert.equal(groundHeight(0, 27 * S, collision), 0);
});

test("staggered hillside homes have traversable doors in different directions", () => {
  const { collision } = createVillageWorld();
  for (const [x, z, yaw, depth, height] of [
    [-12, -33, 0, 4, 1.6], [-2, -42, 0, 4, 3.2], [-7, -53, 0, 4, 4.8],
    [-34, -22, Math.PI / 2, 4, 4.8], [55, 14, Math.PI, 4.5, 4.8],
    [-4, 54, -Math.PI / 2, 4, 4.8],
  ]) {
    const distance = depth / 2 + 1;
    const dx = Math.sin(yaw) * distance, dz = Math.cos(yaw) * distance;
    const door = moveInWorld((x + dx) * S, (z + dz) * S, -dx * S, -dz * S, 0.28 * S, collision);
    assert.ok(Math.abs(door.x - x * S) < 0.001 && Math.abs(door.z - z * S) < 0.001, `blocked door at ${x},${z}`);
    assert.equal(groundHeight(door.x, door.z, collision), height * S);
  }
});

test("dense multi-storey housing keeps every entrance clear and buildings apart", () => {
  const { group, collision } = createVillageWorld();
  const homes = group.userData.feudalworldBuildings;
  assert.ok(homes.length >= 40);
  assert.ok(homes.every((home: { floors: number }) => home.floors === 1));

  for (const home of homes) {
    const entry = moveInWorld(home.doorX * S, home.doorZ * S,
      (home.x - home.doorX) * S, (home.z - home.doorZ) * S, 0.28 * S, collision, home.height * S);
    assert.ok(Math.abs(entry.x - home.x * S) < 0.001 && Math.abs(entry.z - home.z * S) < 0.001,
      `entrance blocked at ${home.x},${home.z}`);
    for (const other of homes) {
      if (home === other || Math.abs(home.height - other.height) >= 3.2) continue;
      assert.ok(Math.abs(home.x - other.x) >= (home.width + other.width) / 2
        || Math.abs(home.z - other.z) >= (home.depth + other.depth) / 2, "house footprints overlap");
    }
  }
});

test("mountain neighbourhood is walkable from the valley through all four roof streets and back", () => {
  const { group, collision } = createVillageWorld();
  const route = group.userData.feudalworldMountainRoute as { x: number; z: number; height: number }[];
  const walk = (points: typeof route) => {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const moved = moveInWorld(a.x * S, a.z * S, (b.x - a.x) * S, (b.z - a.z) * S, 0.28 * S, collision);
      assert.ok(Math.abs(moved.x / S - b.x) < 0.001 && Math.abs(moved.z / S - b.z) < 0.001, `blocked mountain route ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
      assert.ok(Math.abs(groundHeight(moved.x, moved.z, collision) / S - b.height) < 0.17);
    }
  };
  walk(route);walk([...route].reverse());
  assert.equal(Math.max(...route.map((point) => point.height)), 9.6);
});


test("upper streets connect the four neighbourhoods directly without returning to ground", () => {
  const { group, collision } = createVillageWorld();
  for (const route of group.userData.feudalworldUpperRoutes as { x: number; z: number; height: number }[][]) {
    for (const points of [route, [...route].reverse()]) for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const moved = moveInWorld(a.x * S, a.z * S, (b.x - a.x) * S, (b.z - a.z) * S, 0.28 * S, collision, a.height * S);
      assert.ok(Math.abs(moved.x / S - b.x) < 0.001 && Math.abs(moved.z / S - b.z) < 0.001, `blocked upper connection ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
      assert.ok(Math.abs(groundHeight(moved.x, moved.z, collision, b.height * S) - b.height * S) < 0.17 * S);
    }
  }
  assert.equal(groundHeight(59 * S, 40 * S, collision, 0), 0, "ground below a bridge remains ground");
});
