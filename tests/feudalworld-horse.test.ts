import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { createVillagePlayer, createVillageWorld, VILLAGE_HORSE, WORLD_SCALE as S } from "../src/feudalworld/villageWorld";
import { createHorse, dismount, followRider, HORSE_SADDLE_LIFT, HORSE_SPEED, mount, mountOf, nearHorse, standable } from "../src/feudalworld/horse";
import { moveInWorld } from "../src/feudalworld/worldPhysics";

test("the town horse waits on open ground inside the gate and can be mounted and dismounted", () => {
  const { collision, group } = createVillageWorld();
  const spot = group.userData.feudalworldHorse;
  assert.equal(spot.x, VILLAGE_HORSE.x * S);
  assert.ok(standable(collision, spot.x, spot.z, 0, 0.48 * S), "horse spot must be clear");
  const horse = createHorse(); horse.root.position.set(spot.x, 0, spot.z); horse.root.rotation.y = spot.yaw;
  const rider = createVillagePlayer().root;
  rider.position.set(spot.x + 1.5 * S, 0, spot.z);
  assert.ok(nearHorse(rider, horse));
  mount(rider, horse);
  assert.ok(mountOf(rider));
  assert.ok(Math.abs(rider.position.y - HORSE_SADDLE_LIFT * S) < 1e-6);
  followRider(rider, 0, 40, 1 / 60, 1);
  assert.equal(horse.root.position.x, rider.position.x);
  assert.ok(Math.abs((rider.getObjectByName("左足") as THREE.Object3D).rotation.x) > 1, "rider sits astride");
  dismount(rider, (x, z) => standable(collision, x, z, 0));
  assert.equal(mountOf(rider), undefined);
  assert.equal(rider.position.y, 0);
  assert.ok(standable(collision, rider.position.x, rider.position.z, 0), "dismounted rider stands on open ground");
  assert.equal((rider.getObjectByName("左足") as THREE.Object3D).rotation.x, 0);
});

test("riding is faster and the wider horse still passes the town gate", () => {
  assert.ok(HORSE_SPEED >= 2);
  const { collision } = createVillageWorld();
  // Ride north from outside the gate opening through to the main lane.
  let x = 0, z = 34.6 * S;
  for (let i = 0; i < 120; i++) ({ x, z } = moveInWorld(x, z, 0, -0.1 * S, 0.48 * S, collision, 0));
  assert.ok(z < 23 * S, `horse blocked at z=${z / S}`);
});
