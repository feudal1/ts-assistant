import * as THREE from "three";
import { WORLD_SCALE, VILLAGE_CAR } from "./villageWorld";
import { groundHeight, moveInWorld, type WorldCollider, type WorldCollision } from "./worldPhysics";

/**
 * Imported race car (poly.pizza "Racing car" by scaranto, CC0) parked on the south
 * country road. Unlike the code-built horse it is a real GLB; physics is a small
 * arcade model shared by the standalone build and the full viewer.
 */

/** Parked spot in village units, on the dirt road just past the south gate. */
export const CAR_SPOT = VILLAGE_CAR;
/** Car length in village units (~4.4 m at this world's scale). */
export const CAR_LENGTH = 4.2;
/** Car width in village units. */
export const CAR_WIDTH = 1.9;
/** Top speed in world units / s: about 3x the mounted horse's run. */
export const CAR_TOP_SPEED = 340;
export const CAR_REVERSE_SPEED = 100;
const CAR_ACCEL = 330;
const CAR_BRAKE = 620;
const CAR_REVERSE_ACCEL = 210;
const CAR_DRAG = 0.55;
const CAR_STEER = 2.1;
const CAR_RADIUS = 0.78 * WORLD_SCALE;
/** Rider hip height above the road while driving (player is hidden inside the car). */
export const CAR_SEAT_LIFT = 0.85 * WORLD_SCALE;
export const CAR_ENTER_RANGE = 3.4 * WORLD_SCALE;
const CAR_COLLIDER_HEIGHT = 1.5 * WORLD_SCALE;

export type RaceCar = { root: THREE.Group; body: THREE.Group; speed: number; heading: number };
export type CarSeat = "driver" | "passenger";
export type CarState = { car: RaceCar; lift: number; collider?: WorldCollider; seat?: CarSeat };

/**
 * Arcade step: throttle >0 accelerates, <0 brakes then reverses; steer -1..1 turns the
 * nose (inverted in reverse). The car sweeps through world collision like a fat player.
 */
export function stepCar(car: RaceCar, throttle: number, steer: number, boost: boolean, dt: number, world: WorldCollision) {
  const top = CAR_TOP_SPEED * (boost ? 1.22 : 1);
  if (throttle > 0) car.speed = Math.min(top, car.speed + CAR_ACCEL * throttle * dt);
  else if (throttle < 0) {
    if (car.speed > 4) car.speed = Math.max(0, car.speed + CAR_BRAKE * throttle * dt);
    else car.speed = Math.max(-CAR_REVERSE_SPEED, car.speed + CAR_REVERSE_ACCEL * throttle * dt);
  } else car.speed *= Math.exp(-CAR_DRAG * dt);
  if (Math.abs(car.speed) < 2 && throttle === 0) car.speed = 0;
  const speedFactor = Math.min(1, Math.abs(car.speed) / 110);
  const dir = car.speed < 0 ? -1 : 1;
  car.heading += steer * CAR_STEER * dt * speedFactor * dir * (1 - 0.35 * Math.min(1, Math.abs(car.speed) / CAR_TOP_SPEED));
  const dx = Math.sin(car.heading) * car.speed * dt;
  const dz = Math.cos(car.heading) * car.speed * dt;
  const before = { x: car.root.position.x, z: car.root.position.z };
  const next = moveInWorld(before.x, before.z, dx, dz, CAR_RADIUS, world, car.root.position.y);
  const intended = Math.hypot(dx, dz);
  const moved = Math.hypot(next.x - before.x, next.z - before.z);
  if (intended > 1e-6 && moved < intended * 0.45) car.speed *= Math.exp(-8 * dt); // clipped something: scrub speed
  car.root.position.set(next.x, groundHeight(next.x, next.z, world, car.root.position.y), next.z);
  car.root.rotation.y = car.heading;
  car.body.rotation.z = -steer * speedFactor * dir * 0.05;
}

export const carOf = (rider: THREE.Object3D) => rider.userData.feudalCar as CarState | undefined;

export function nearCar(rider: THREE.Object3D, car: RaceCar) {
  return Math.hypot(rider.position.x - car.root.position.x, rider.position.z - car.root.position.z) < CAR_ENTER_RANGE
    && Math.abs(rider.position.y - car.root.position.y) < 3 * WORLD_SCALE;
}

export function enterCar(rider: THREE.Object3D, car: RaceCar, collider?: WorldCollider) {
  rider.userData.feudalCar = { car, lift: CAR_SEAT_LIFT, collider, seat: "driver" } satisfies CarState;
  rider.rotation.y = car.heading;
  rider.position.set(car.root.position.x, car.root.position.y, car.root.position.z);
}

/** Lateral seat offset in world units: passengers ride on the right side of the imported single-seat car body. */
function seatLateral(state: CarState) {
  return state.seat === "passenger" ? -0.58 * WORLD_SCALE : 0;
}

/** Glue a rider's root to its seat. The returned position is foot/base height; callers add `lift` for display. */
export function syncCarRider(rider: THREE.Object3D) {
  const state = carOf(rider);
  if (!state) return;
  const yaw = state.car.heading;
  const lateral = seatLateral(state);
  rider.position.set(
    state.car.root.position.x + Math.cos(yaw) * lateral,
    state.car.root.position.y,
    state.car.root.position.z - Math.sin(yaw) * lateral,
  );
  rider.rotation.y = yaw;
}

export function enterCarPassenger(rider: THREE.Object3D, car: RaceCar) {
  rider.userData.feudalCar = { car, lift: CAR_SEAT_LIFT, seat: "passenger" } satisfies CarState;
  syncCarRider(rider);
}

/** Step out on the car's left side; `canStand` lets the caller reject spots inside walls. */
export function exitCar(rider: THREE.Object3D, canStand?: (x: number, z: number) => boolean, sideSign = 1) {
  const state = carOf(rider);
  if (!state) return;
  delete rider.userData.feudalCar;
  const { car } = state;
  const yaw = car.heading;
  const side = {
    x: car.root.position.x + Math.cos(yaw) * 1.7 * WORLD_SCALE * sideSign,
    z: car.root.position.z - Math.sin(yaw) * 1.7 * WORLD_SCALE * sideSign,
  };
  const spot = !canStand || canStand(side.x, side.z) ? side : { x: car.root.position.x, z: car.root.position.z };
  rider.position.set(spot.x, car.root.position.y, spot.z);
  rider.rotation.y = yaw;
  return state;
}

/** Keep the parked car's blocker glued to it; pass driving=true to disable it under the driver. */
export function syncCarCollider(car: RaceCar, collider: WorldCollider | undefined, driving: boolean) {
  if (!collider) return;
  if (driving) { collider.maxY = -1e9; return; }
  const c = Math.abs(Math.cos(car.heading)), s = Math.abs(Math.sin(car.heading));
  const halfL = (CAR_LENGTH / 2) * WORLD_SCALE, halfW = (CAR_WIDTH / 2) * WORLD_SCALE;
  const hx = halfL * s + halfW * c, hz = halfL * c + halfW * s;
  collider.minX = car.root.position.x - hx; collider.maxX = car.root.position.x + hx;
  collider.minZ = car.root.position.z - hz; collider.maxZ = car.root.position.z + hz;
  collider.minY = 0; collider.maxY = CAR_COLLIDER_HEIGHT;
}
