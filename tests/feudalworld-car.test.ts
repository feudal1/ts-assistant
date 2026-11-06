import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { createVillagePlayer, createVillageWorld, VILLAGE_CAR, WORLD_SCALE as S } from "../src/feudalworld/villageWorld";
import { CAR_SEAT_LIFT, CAR_TOP_SPEED, carOf, enterCar, exitCar, nearCar, stepCar, syncCarCollider, type RaceCar } from "../src/feudalworld/car";
import { standable } from "../src/feudalworld/horse";
import { groundHeight, moveInWorld, type WorldCollider } from "../src/feudalworld/worldPhysics";

function parkedCar(spot = { x: VILLAGE_CAR.x * S, z: VILLAGE_CAR.z * S, yaw: VILLAGE_CAR.yaw }) {
  const car: RaceCar = { root: new THREE.Group(), body: new THREE.Group(), speed: 0, heading: spot.yaw };
  car.root.add(car.body);
  car.root.position.set(spot.x, 0, spot.z);
  return car;
}

test("the race car waits on the south country road and can be entered and exited", () => {
  const { collision, group } = createVillageWorld();
  const spot = group.userData.feudalworldCar;
  assert.equal(spot.x, VILLAGE_CAR.x * S);
  assert.ok(spot.z > 36 * S, "car parks outside the walls on the country road");
  const car = parkedCar();
  car.root.position.y = groundHeight(car.root.position.x, car.root.position.z, collision);
  const rider = createVillagePlayer().root;
  rider.position.set(spot.x + 1.5 * S, car.root.position.y, spot.z);
  assert.ok(nearCar(rider, car), "rider beside the car can enter");
  enterCar(rider, car, spot.collider);
  assert.ok(carOf(rider));
  assert.equal(carOf(rider)!.lift, CAR_SEAT_LIFT);
  const others = { ...collision, colliders: collision.colliders.filter((c) => c !== spot.collider) };
  exitCar(rider, (x, z) => standable(others, x, z, car.root.position.y));
  assert.equal(carOf(rider), undefined);
  assert.ok(Math.hypot(rider.position.x - car.root.position.x, rider.position.z - car.root.position.z) > S, "rider steps out beside the car");
});

test("the parked collider blocks walkers and follows the car, disabling under the driver", () => {
  const { collision, group } = createVillageWorld();
  const blocker = group.userData.feudalworldCar.collider as WorldCollider;
  assert.ok(blocker, "parked car has a blocker");
  const car = parkedCar();
  syncCarCollider(car, blocker, false);
  assert.ok(blocker.maxY! > 0, "blocker armed while parked");
  // A walker cannot pass through the parked car.
  const hx = (blocker.minX + blocker.maxX) / 2, hz = (blocker.minZ + blocker.maxZ) / 2;
  const before = moveInWorld(hx, hz - 45, 0, 80, 0.3 * S, collision, 0);
  assert.ok(before.z + 0.3 * S <= blocker.minZ + 0.5, `walker stopped at the car (z=${before.z})`);
  syncCarCollider(car, blocker, true);
  assert.ok(blocker.maxY! < 0, "blocker disabled while driving");
  syncCarCollider(car, blocker, false);
  // After driving away the blocker follows the car's new spot.
  car.root.position.set(VILLAGE_CAR.x * S, 0, (VILLAGE_CAR.z + 10) * S);
  syncCarCollider(car, blocker, false);
  assert.ok(Math.abs((blocker.minZ + blocker.maxZ) / 2 - car.root.position.z) < 1, "blocker tracks the car");
});

test("throttle accelerates along the heading and steering turns the nose", () => {
  const { collision } = createVillageWorld();
  const car = parkedCar();
  car.root.position.y = groundHeight(car.root.position.x, car.root.position.z, collision);
  const startX = car.root.position.x, startZ = car.root.position.z;
  for (let i = 0; i < 60; i++) stepCar(car, 1, 0, false, 1 / 60, collision);
  assert.ok(car.speed > CAR_TOP_SPEED * 0.5, `speed ${car.speed}`);
  assert.ok(Math.hypot(car.root.position.x - startX, car.root.position.z - startZ) > 100, "car covers ground");
  const headingBefore = car.heading;
  car.speed = 150;
  for (let i = 0; i < 60; i++) stepCar(car, 0, 1, false, 1 / 60, collision);
  assert.ok(car.heading > headingBefore, "steering right turns the nose");
});
