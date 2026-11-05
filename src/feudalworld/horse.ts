import * as THREE from "three";
import { WORLD_SCALE } from "./villageWorld";
import { groundHeight, type WorldCollision } from "./worldPhysics";

/** Rider hip height above the horse's hooves, in village units (player root sits here when mounted). */
export const HORSE_SADDLE_LIFT = 0.86;
/** Movement multiplier while riding; Shift / run still stacks on top. */
export const HORSE_SPEED = 2.4;
export const HORSE_MOUNT_RANGE = 2.6;

export type Horse = {
  root: THREE.Group;
  legs: { hip: THREE.Group; knee: THREE.Group; phase: number }[];
  neck: THREE.Group;
  tail: THREE.Group;
  gait: number;
};
export type MountInfo = { lift: number; speed: number };

/** Original low-poly destrier with a heraldic caparison; built from boxes like the villagers. */
export function createHorse(coat = "#7a4f33"): Horse {
  const root = new THREE.Group(); root.name = "FeudalWorld horse";
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  const mat = (color: string) => {
    if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.82 }));
    return mats.get(color)!;
  };
  const part = (color: string, size: number[], pos: number[], parent: THREE.Object3D = root, rot?: number[]) => {
    const mesh = new THREE.Mesh(geometry, mat(color));
    mesh.scale.set(size[0], size[1], size[2]); mesh.position.set(pos[0], pos[1], pos[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  };
  const dark = "#3b2a20", mane = "#2a1d16", cloth = "#8e2f2a", trim = "#d6b25a", leather = "#5a3b28";
  // Barrel body, chest and rump (horse faces +z, like the player).
  part(coat, [0.6, 0.62, 1.55], [0, 1.08, 0]);
  part(coat, [0.56, 0.6, 0.4], [0, 1.1, 0.78]);
  part(coat, [0.62, 0.6, 0.45], [0, 1.12, -0.72]);
  part(coat, [0.5, 0.3, 1.2], [0, 0.8, 0]);
  // Caparison: a long cloth hanging both sides, gold trim, and a saddle with pommel and stirrups.
  for (const side of [-1, 1]) {
    part(cloth, [0.04, 0.55, 1.15], [side * 0.32, 0.98, -0.05]);
    part(trim, [0.05, 0.06, 1.15], [side * 0.325, 0.72, -0.05]);
    part(trim, [0.05, 0.22, 0.22], [side * 0.33, 1.0, -0.05]);
    part(leather, [0.03, 0.45, 0.04], [side * 0.33, 1.08, 0.12]);
    part("#8d8a84", [0.1, 0.04, 0.14], [side * 0.34, 0.84, 0.12]);
  }
  part(cloth, [0.66, 0.06, 1.1], [0, 1.4, -0.05]);
  part(leather, [0.46, 0.12, 0.62], [0, 1.47, 0.0]);
  part(leather, [0.36, 0.16, 0.1], [0, 1.56, 0.3]);
  part(leather, [0.4, 0.12, 0.1], [0, 1.54, -0.3]);
  // Neck pivots at the withers so it can nod while trotting.
  const neck = new THREE.Group(); neck.position.set(0, 1.28, 0.82); root.add(neck);
  part(coat, [0.34, 0.85, 0.42], [0, 0.32, 0.12], neck, [0.55, 0, 0]);
  part(mane, [0.1, 0.8, 0.14], [0, 0.42, -0.02], neck, [0.55, 0, 0]);
  const head = new THREE.Group(); head.position.set(0, 0.72, 0.38); neck.add(head);
  part(coat, [0.3, 0.32, 0.38], [0, 0, 0], head);
  part(coat, [0.24, 0.24, 0.42], [0, -0.1, 0.32], head, [0.25, 0, 0]);
  part(dark, [0.22, 0.1, 0.12], [0, -0.17, 0.52], head);
  for (const side of [-1, 1]) {
    part(coat, [0.07, 0.17, 0.06], [side * 0.1, 0.24, -0.08], head, [-0.2, 0, side * 0.15]);
    part("#141010", [0.03, 0.05, 0.06], [side * 0.155, 0.03, 0.08], head);
    part(leather, [0.02, 0.04, 0.5], [side * 0.14, -0.08, 0.22], head);
  }
  part(cloth, [0.32, 0.06, 0.2], [0, 0.17, 0.02], head);
  part(trim, [0.06, 0.16, 0.04], [0, 0.04, 0.2], head);
  // Reins from bit to pommel.
  part(leather, [0.03, 0.03, 0.85], [0, 1.68, 0.62], root, [-0.45, 0, 0]);
  const tail = new THREE.Group(); tail.position.set(0, 1.32, -0.95); root.add(tail);
  part(mane, [0.14, 0.7, 0.14], [0, -0.32, -0.1], tail, [-0.35, 0, 0]);
  part(mane, [0.18, 0.3, 0.18], [0, -0.66, -0.2], tail, [-0.15, 0, 0]);
  const legs: Horse["legs"] = [];
  for (const [x, z, phase] of [[-0.2, 0.72, 0], [0.2, 0.72, Math.PI], [-0.2, -0.68, Math.PI], [0.2, -0.68, 0]] as const) {
    const hip = new THREE.Group(); hip.position.set(x, 0.92, z); root.add(hip);
    part(coat, [0.18, 0.5, 0.22], [0, -0.22, 0], hip);
    const knee = new THREE.Group(); knee.position.y = -0.46; hip.add(knee);
    part(coat, [0.13, 0.36, 0.15], [0, -0.17, 0], knee);
    part(z > 0 ? "#e9e2d2" : coat, [0.15, 0.08, 0.17], [0, -0.33, 0], knee);
    part(dark, [0.16, 0.08, 0.2], [0, -0.41, 0.01], knee);
    legs.push({ hip, knee, phase });
  }
  root.scale.setScalar(WORLD_SCALE);
  return { root, legs, neck, tail, gait: 0 };
}

/** Trot cycle driven by ground speed (world units / s); idle breathing and tail swish otherwise. */
export function animateHorse(horse: Horse, speed: number, dt: number, time: number) {
  const pace = speed / WORLD_SCALE; // village units / s
  const amount = Math.min(1, pace / 4);
  horse.gait += dt * (4 + pace * 1.6) * (amount > 0.02 ? 1 : 0);
  for (const leg of horse.legs) {
    const swing = Math.sin(horse.gait + leg.phase);
    leg.hip.rotation.x = THREE.MathUtils.lerp(leg.hip.rotation.x, swing * 0.55 * amount, Math.min(1, dt * 12));
    leg.knee.rotation.x = THREE.MathUtils.lerp(leg.knee.rotation.x, Math.max(0, -Math.cos(horse.gait + leg.phase)) * 0.9 * amount, Math.min(1, dt * 12));
  }
  horse.neck.rotation.x = Math.sin(horse.gait * 2) * 0.06 * amount + Math.sin(time * 0.8) * 0.03 * (1 - amount);
  horse.tail.rotation.z = Math.sin(time * (1.4 + amount * 3)) * (0.18 + amount * 0.1);
  horse.tail.rotation.x = -0.25 * amount;
}

/** Seated rider pose for the built-in villager rig or PMX bones (same joint names). Call after animation updates. */
export function seatRider(rider: THREE.Object3D) {
  const set = (name: string, x: number, z = 0) => {
    const joint = rider.getObjectByName(name);
    if (!joint) return;
    joint.rotation.set(x, 0, z);
  };
  set("左足", -1.25, -0.32); set("右足", -1.25, 0.32);
  set("左ひざ", 1.3); set("右ひざ", 1.3);
  set("左腕", -0.75, 0.08); set("右腕", -0.75, -0.08);
}

/** Point beside the horse where a dismounting rider lands (left side, world units). */
export function dismountPoint(horse: THREE.Object3D) {
  const yaw = horse.rotation.y;
  return { x: horse.position.x + Math.cos(yaw) * 1.3 * WORLD_SCALE, z: horse.position.z - Math.sin(yaw) * 1.3 * WORLD_SCALE };
}

/** Shared mount state stored on the rider's userData.feudalMount. */
export type MountState = { horse: Horse; lift: number; speed: number };
export const mountOf = (rider: THREE.Object3D) => rider.userData.feudalMount as MountState | undefined;

export function mount(rider: THREE.Object3D, horse: Horse) {
  rider.userData.feudalMount = { horse, lift: HORSE_SADDLE_LIFT * WORLD_SCALE, speed: HORSE_SPEED } satisfies MountState;
  rider.rotation.y = horse.root.rotation.y;
  rider.position.set(horse.root.position.x, horse.root.position.y + HORSE_SADDLE_LIFT * WORLD_SCALE, horse.root.position.z);
}
/** Step off to the left of the horse; `canStand` lets the caller reject points inside walls. */
export function dismount(rider: THREE.Object3D, canStand: (x: number, z: number) => boolean) {
  const state = mountOf(rider);
  if (!state) return;
  delete rider.userData.feudalMount;
  for (const name of ["左足", "右足", "左ひざ", "右ひざ", "左腕", "右腕"]) rider.getObjectByName(name)?.rotation.set(0, 0, 0);
  const side = dismountPoint(state.horse.root);
  const spot = canStand(side.x, side.z) ? side : { x: state.horse.root.position.x, z: state.horse.root.position.z };
  rider.position.set(spot.x, state.horse.root.position.y, spot.z);
}
/** Horse follows the rider's foot position each frame; returns the seat lift so callers can restore physics height. */
export function followRider(rider: THREE.Object3D, footY: number, groundSpeed: number, dt: number, time: number) {
  const state = mountOf(rider);
  if (!state) return;
  state.horse.root.position.set(rider.position.x, footY, rider.position.z);
  state.horse.root.rotation.y = rider.rotation.y;
  animateHorse(state.horse, groundSpeed, dt, time);
  seatRider(rider);
}
export function nearHorse(rider: THREE.Object3D, horse: Horse) {
  return Math.hypot(rider.position.x - horse.root.position.x, rider.position.z - horse.root.position.z) < HORSE_MOUNT_RANGE * WORLD_SCALE
    && Math.abs(rider.position.y - horse.root.position.y) < 2 * WORLD_SCALE;
}

/** True when a rider's feet fit at (x, z) without overlapping a wall at that height. */
export function standable(world: WorldCollision, x: number, z: number, footY: number, radius = 0.3 * WORLD_SCALE) {
  const b = world.bounds;
  if (x < b.minX + radius || x > b.maxX - radius || z < b.minZ + radius || z > b.maxZ - radius) return false;
  if (Math.abs(groundHeight(x, z, world, footY + 0.24 * WORLD_SCALE) - footY) > 0.3 * WORLD_SCALE) return false;
  return !world.colliders.some((c) => x + radius > c.minX && x - radius < c.maxX && z + radius > c.minZ && z - radius < c.maxZ
    && (c.minY ?? 0) < footY + 1.6 * WORLD_SCALE && (c.maxY ?? Infinity) > footY + 0.05);
}
