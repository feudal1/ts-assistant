import assert from "node:assert/strict";
import { test } from "node:test";
import { groundHeight, moveInWorld, type WorldCollision } from "../src/feudalworld/worldPhysics";
import { createVillageWorld, VILLAGE_PLAY_BOUNDS, WORLD_SCALE as S } from "../src/feudalworld/villageWorld";
import { terrainHeight } from "../src/feudalworld/villageScenery";

const world: WorldCollision = { colliders: [{ minX: 5, maxX: 6, minZ: -2, maxZ: 2 }], bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 } };

test("a swept move stops at a wall even when one frame crosses its entire thickness", () => {
  assert.equal(moveInWorld(0, 0, 15, 0, 0.5, world).x, 4.5);
  assert.equal(moveInWorld(12, 0, -15, 0, 0.5, world).x, 6.5);
});

test("players can slide along a wall and stay within the world boundary", () => {
  assert.deepEqual(moveInWorld(4.5, 0, 1, 1, 0.5, world), { x: 4.5, z: 1 });
  assert.deepEqual(moveInWorld(19, 19, 10, 10, 0.5, world), { x: 19.5, z: 19.5 });
});

test("the playable bounds cover five times the town footprint", () => {
  const { collision, group } = createVillageWorld();
  assert.ok(Math.abs(collision.bounds.maxX - collision.bounds.minX - 68 * Math.sqrt(5) * S) < 1e-6);
  assert.ok(Math.abs(collision.bounds.maxZ - collision.bounds.minZ - 72 * Math.sqrt(5) * S) < 1e-6);
  assert.deepEqual(collision.groundBounds, collision.bounds);
  assert.ok(VILLAGE_PLAY_BOUNDS.maxZ > 80);
  const ground = moveInWorld(0, 0, 80 * S, 0, 0.28 * S, collision, 0);
  assert.ok(ground.x <= 33.2 * S && ground.x > 32 * S, `east wall still blocks at ${ground.x / S}`);
  assert.ok((group.userData.feudalworldLevels as number[]).length >= 5);
});

test("the south gate opens onto walkable outer terrain", () => {
  const { collision } = createVillageWorld();
  let x = 0, z = 30 * S, foot = 0;
  for (let i = 0; i < 500; i++) {
    const next = moveInWorld(x, z, 0, 2 * S, 0.28 * S, collision, foot);
    x = next.x; z = next.z; foot = groundHeight(x, z, collision, foot);
  }
  assert.ok(z / S > 40, `expected to walk out of the south gate, stopped at z=${z / S}`);
  assert.ok(Math.abs(foot / S - terrainHeight(x / S, z / S)) < 0.2, `feet should follow terrain, got ${foot / S} vs ${terrainHeight(x / S, z / S)}`);
});

test("the actual village has an open inn doorway, solid walls, and a traversable river bridge", () => {
  const village = createVillageWorld();
  const door = moveInWorld(-13 * S, 11 * S, 0, -5 * S, 0.28 * S, village.collision);
  assert.ok(Math.abs(door.z - 6 * S) < 1e-6);
  const wall = moveInWorld(-16 * S, 11 * S, 0, -5 * S, 0.28 * S, village.collision);
  assert.ok(wall.z > 8 * S);
  const bridge = moveInWorld(22 * S, 0, 11 * S, 0, 0.28 * S, village.collision);
  assert.ok(Math.abs(bridge.x - 33 * S) < 1e-6);
  const water = moveInWorld(22 * S, 12 * S, 11 * S, 0, 0.28 * S, village.collision);
  assert.ok(water.x < 24 * S);
  let meshCount = 0;
  village.group.traverse((object) => { if ((object as { isMesh?: boolean }).isMesh) meshCount += 1; });
  assert.ok(meshCount < 500, `batched village has ${meshCount} meshes`);
});

test("the compact base has a west stair route to the fifth level", () => {
  const { collision, group } = createVillageWorld();
  assert.equal(groundHeight(0, 27 * S, collision), 0);
  const route = group.userData.feudalworldMountainRoute as { x: number; z: number; height: number }[];
  assert.equal(Math.max(...route.map((point) => point.height)), 25.6);
  assert.ok(collision.groundBounds);
  const walk = (points: typeof route) => {
    let x = points[0].x * S, z = points[0].z * S, foot = points[0].height * S;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], dx = (b.x - a.x) * S, dz = (b.z - a.z) * S;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (0.08 * S)));
      for (let step = 0; step < steps; step++) {
        const next = moveInWorld(x, z, dx / steps, dz / steps, 0.28 * S, collision, foot);
        x = next.x; z = next.z; foot = groundHeight(x, z, collision, foot);
      }
      assert.ok(Math.hypot(x / S - b.x, z / S - b.z) < 0.15, "blocked stair at " + b.x + "," + b.z);
      assert.ok(Math.abs(foot / S - b.height) < 0.3, "wrong level at " + b.x + "," + b.z);
    }
  };
  walk(route);
  walk([...route].reverse());
});

test("upper bridges and stairs reach the raised neighbourhood from the compact base", () => {
  const { collision, group } = createVillageWorld();
  const routes = group.userData.feudalworldUpperRoutes as { x: number; z: number; height: number }[][];
  assert.ok(routes.length > 5);
  assert.ok(routes.some((route) => route.some((point) => point.height >= 6.4)));
});

test("tiered housing keeps every entrance clear and buildings apart", () => {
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

test("the stepped hillside district reaches five occupied street levels", () => {
  const { group, collision } = createVillageWorld();
  const route = group.userData.feudalworldMountainRoute as { x: number; z: number; height: number }[];
  const walk = (points: typeof route) => {
    let x = points[0].x * S, z = points[0].z * S, foot = points[0].height * S;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], dx = (b.x - a.x) * S, dz = (b.z - a.z) * S;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (0.08 * S)));
      for (let step = 0; step < steps; step++) {
        const next = moveInWorld(x, z, dx / steps, dz / steps, 0.28 * S, collision, foot);
        x = next.x; z = next.z; foot = groundHeight(x, z, collision, foot);
      }
      assert.ok(Math.hypot(x / S - b.x, z / S - b.z) < 0.15, `blocked stair at ${b.x},${b.z}`);
      assert.ok(Math.abs(foot / S - b.height) < 0.3, `wrong level at ${b.x},${b.z}`);
    }
  };
  assert.equal(Math.max(...route.map((point) => point.height)), 25.6);
  assert.ok(collision.surfaces!.some((surface) => surface.height === 25.6 * S));
  walk(route); walk([...route].reverse());
});


test("upper streets and bridges retain walkable elevated decks", () => {
  const { group, collision } = createVillageWorld();
  for (const route of group.userData.feudalworldUpperRoutes as { x: number; z: number; height: number }[][]) {
    assert.ok(route.length >= 2);
    assert.ok(route.every((point) => collision.surfaces!.some((surface) => surface.elevated
      && surface.height === point.height * S
      && point.x * S >= surface.minX && point.x * S <= surface.maxX
      && point.z * S >= surface.minZ && point.z * S <= surface.maxZ)));
    for (const points of [route, [...route].reverse()]) {
      let x = points[0].x * S, z = points[0].z * S, foot = points[0].height * S;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], dx = (b.x - a.x) * S, dz = (b.z - a.z) * S;
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (0.08 * S)));
        for (let step = 0; step < steps; step++) {
          const next = moveInWorld(x, z, dx / steps, dz / steps, 0.28 * S, collision, foot);
          x = next.x; z = next.z; foot = groundHeight(x, z, collision, foot);
        }
        assert.ok(Math.hypot(x / S - b.x, z / S - b.z) < 0.15, `blocked upper bridge at ${b.x},${b.z}`);
        assert.ok(Math.abs(foot / S - b.height) < 0.3);
      }
    }
  }
  assert.equal(groundHeight(0, -2 * S, collision, 0), 0, "ground below the raised bridge remains ground");
});

test("spiral storeys climb as one helix and no upper storey lies in a single plane", () => {
  const { group, collision } = createVillageWorld();
  const route = group.userData.feudalworldSpiralRoute as { x: number; z: number; height: number }[];
  for (let i = 1; i < route.length; i++) assert.ok(route[i].height >= route[i - 1].height - 0.61, `helix drops at ${route[i].x},${route[i].z}`);
  assert.ok(route[route.length - 1].height >= 28.8);
  for (const points of [route, [...route].reverse()]) {
    let x = points[0].x * S, z = points[0].z * S, foot = points[0].height * S;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], dx = (b.x - a.x) * S, dz = (b.z - a.z) * S;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (0.08 * S)));
      for (let step = 0; step < steps; step++) {
        const next = moveInWorld(x, z, dx / steps, dz / steps, 0.28 * S, collision, foot);
        x = next.x; z = next.z; foot = groundHeight(x, z, collision, foot);
      }
      assert.ok(Math.hypot(x / S - b.x, z / S - b.z) < 0.15, `blocked helix at ${b.x},${b.z}`);
      assert.ok(Math.abs(foot / S - b.height) < 0.3, `wrong helix height at ${b.x},${b.z}`);
    }
  }
  for (const level of [1, 2, 3, 4]) {
    const heights = new Set(collision.surfaces!.filter(s => s.elevated && Math.floor((s.height / S + 0.01) / 6.4) === level).map(s => Math.round(s.height / S * 10)));
    assert.ok(heights.size >= 6, `storey ${level} has only ${heights.size} heights`);
  }
});
