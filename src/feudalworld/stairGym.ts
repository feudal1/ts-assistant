import * as THREE from "three";
import type { WorldCollider, WorldCollision } from "./worldPhysics";
import { WORLD_SCALE } from "./villageWorld";

export const GYM_SCENE = "四足爬梯试验场";
/** Gym local units: 1 unit = 1 sim metre (the group is scaled by WORLD_SCALE like the village). */

/** 楼梯参数与 feudal3d/simulation/hexapod/quadruped_stairs.py 训练楼梯同源：
 *  黄道 = 250mm 验收（rise .25 × tread .18 × 3 级 + .6 平台，悬空踏板开放式踢面）
 *  红道 = 300mm 验收（rise .30 × tread .30 × 3 级 + .6 平台，实体）
 *  绿道 = 热身（rise .15 × tread .25 × 4 级，实体） */
type StairLane = { x: number; width: number; rise: number; tread: number; steps: number; landing: number; open?: boolean; color: string };

const LANES: StairLane[] = [
  { x: -2.8, width: 2.4, rise: 0.15, tread: 0.25, steps: 4, landing: 0.6, color: "#7fae6e" },
  { x: 0, width: 2.4, rise: 0.25, tread: 0.18, steps: 3, landing: 0.6, open: true, color: "#c8a24e" },
  { x: 2.8, width: 2.4, rise: 0.3, tread: 0.3, steps: 3, landing: 0.6, color: "#b0624f" },
];
const STAIR_Z0 = -0.5;
const PLATE_TH = 0.025;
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
    const top = lane.steps * lane.rise;
    const surf = (z0: number, z1: number, height: number) => surfaces.push({
      minX: (lane.x - lane.width / 2) * WORLD_SCALE, maxX: (lane.x + lane.width / 2) * WORLD_SCALE,
      minZ: z0 * WORLD_SCALE, maxZ: z1 * WORLD_SCALE,
      height: height * WORLD_SCALE, elevated: true, plate: Boolean(lane.open),
    });
    for (let i = 0; i < lane.steps; i++) {
      const stepTop = (i + 1) * lane.rise;
      const z0 = STAIR_Z0 + i * lane.tread, z1 = z0 + lane.tread;
      if (lane.open) {
        // 悬空踏板（开放式踢面）：薄板，腿能从下面摆过去——与训练楼梯一致
        group.add(box(lane.width, PLATE_TH, lane.tread, lane.color, lane.x, stepTop - PLATE_TH / 2, (z0 + z1) / 2));
      } else {
        group.add(box(lane.width, stepTop, lane.tread, lane.color, lane.x, stepTop / 2, (z0 + z1) / 2));
      }
      surf(z0, z1, stepTop);
    }
    // Landing: 顶面与末级同高（训练楼梯末级踏板包含 landing 段）
    const lz0 = STAIR_Z0 + lane.steps * lane.tread, lz1 = lz0 + lane.landing;
    if (lane.open) {
      group.add(box(lane.width, PLATE_TH, lane.landing, lane.color, lane.x, top - PLATE_TH / 2, (lz0 + lz1) / 2));
    } else {
      group.add(box(lane.width, top, lane.landing, lane.color, lane.x, top / 2, (lz0 + lz1) / 2));
    }
    surf(lz0, lz1, top);
    // Start pad marker at the lane's base.
    const pad = new THREE.Mesh(new THREE.CircleGeometry(lane.width * 0.14, 24),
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
