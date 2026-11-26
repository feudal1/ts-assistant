import * as THREE from "three";
import type { WorldCollider, WorldCollision } from "./worldPhysics";
import { WORLD_SCALE } from "./villageWorld";

export const GYM_SCENE = "四足爬梯试验场";
/** Gym local units: 1 unit = 1 sim metre (the group is scaled by WORLD_SCALE like the village). */

type StairLane = { x: number; width: number; rise: number; tread: number; steps: number; color: string };

const LANES: StairLane[] = [
  { x: -2.3, width: 1.0, rise: 0.1, tread: 0.45, steps: 6, color: "#7fae6e" },
  { x: 0, width: 1.0, rise: 0.15, tread: 0.45, steps: 6, color: "#c8a24e" },
  { x: 2.3, width: 1.0, rise: 0.2, tread: 0.5, steps: 6, color: "#b0624f" },
];
const STAIR_Z0 = -0.5;
const PLATFORM_Z1 = 3.4;
const BOUNDS = { minX: -6, maxX: 6, minZ: -6, maxZ: 4 };

function box(w: number, h: number, d: number, color: string, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05 }));
  mesh.position.set(x, y, z);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

export function createStairGymWorld() {
  const group = new THREE.Group();
  group.name = GYM_SCENE;
  const colliders: WorldCollider[] = [];
  const surfaces: NonNullable<WorldCollision["surfaces"]> = [];

  // Floor slab.
  const floor = box(BOUNDS.maxX - BOUNDS.minX, 0.1, BOUNDS.maxZ - BOUNDS.minZ, "#8f9a86",
    (BOUNDS.minX + BOUNDS.maxX) / 2, -0.05, (BOUNDS.minZ + BOUNDS.maxZ) / 2);
  floor.castShadow = false;
  group.add(floor);

  // Border walls (visible + collide for both player and physics terrain).
  const wallH = 0.6;
  const walls: [number, number, number, number][] = [
    [BOUNDS.minX, BOUNDS.minZ, BOUNDS.maxX, BOUNDS.minZ + 0.1],
    [BOUNDS.minX, BOUNDS.maxZ - 0.1, BOUNDS.maxX, BOUNDS.maxZ],
    [BOUNDS.minX, BOUNDS.minZ, BOUNDS.minX + 0.1, BOUNDS.maxZ],
    [BOUNDS.maxX - 0.1, BOUNDS.minZ, BOUNDS.maxX, BOUNDS.maxZ],
  ];
  for (const [minX, minZ, maxX, maxZ] of walls) {
    group.add(box(maxX - minX, wallH, maxZ - minZ, "#5d6b74", (minX + maxX) / 2, wallH / 2, (minZ + maxZ) / 2));
    colliders.push({ minX: minX * WORLD_SCALE, maxX: maxX * WORLD_SCALE, minZ: minZ * WORLD_SCALE, maxZ: maxZ * WORLD_SCALE, maxY: wallH * WORLD_SCALE });
  }

  for (const lane of LANES) {
    for (let i = 0; i < lane.steps; i++) {
      const top = (i + 1) * lane.rise;
      const z0 = STAIR_Z0 + i * lane.tread, z1 = z0 + lane.tread;
      group.add(box(lane.width, top, lane.tread, lane.color, lane.x, top / 2, (z0 + z1) / 2));
      surfaces.push({ minX: (lane.x - lane.width / 2) * WORLD_SCALE, maxX: (lane.x + lane.width / 2) * WORLD_SCALE,
        minZ: z0 * WORLD_SCALE, maxZ: z1 * WORLD_SCALE, height: top * WORLD_SCALE, elevated: true });
    }
    // Top platform: same height, extends to PLATFORM_Z1.
    const top = lane.steps * lane.rise;
    const z0 = STAIR_Z0 + lane.steps * lane.tread;
    group.add(box(lane.width, top, PLATFORM_Z1 - z0, lane.color, lane.x, top / 2, (z0 + PLATFORM_Z1) / 2));
    surfaces.push({ minX: (lane.x - lane.width / 2) * WORLD_SCALE, maxX: (lane.x + lane.width / 2) * WORLD_SCALE,
      minZ: z0 * WORLD_SCALE, maxZ: PLATFORM_Z1 * WORLD_SCALE, height: top * WORLD_SCALE, elevated: true });
    // Start pad marker at the lane's base.
    const pad = new THREE.Mesh(new THREE.CircleGeometry(lane.width * 0.28, 24),
      new THREE.MeshBasicMaterial({ color: lane.color }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(lane.x, 0.005, STAIR_Z0 - 0.55);
    group.add(pad);
  }

  const collision: WorldCollision = {
    colliders, surfaces, scale: WORLD_SCALE,
    bounds: { minX: BOUNDS.minX * WORLD_SCALE, maxX: BOUNDS.maxX * WORLD_SCALE, minZ: BOUNDS.minZ * WORLD_SCALE, maxZ: BOUNDS.maxZ * WORLD_SCALE },
    groundBounds: { minX: BOUNDS.minX * WORLD_SCALE, maxX: BOUNDS.maxX * WORLD_SCALE, minZ: BOUNDS.minZ * WORLD_SCALE, maxZ: BOUNDS.maxZ * WORLD_SCALE },
  };

  group.scale.setScalar(WORLD_SCALE);
  group.userData.feudalworldCollision = collision;
  group.userData.feudalworldSpawn = { x: 0, z: -4.5 * WORLD_SCALE };
  group.userData.feudalworldStairGym = true;
  return { group };
}
