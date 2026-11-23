import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { groundHeight, moveInWorld, type WorldCollider, type WorldCollision } from "./worldPhysics";
import { NPC_ROSTER } from "./npcRoster";
import { createWorldMaterial } from "./worldMaterials";
import { createLandscape, instancedTrees, scatterGroundDetail, seededRandom, terrainHeight } from "./villageScenery";

export const VILLAGE_SCENE = "河湾小镇（轻量）";
// Keep the established character and doorway sizes; shrink occupied land, not models.
export const WORLD_SCALE = 12.5;
export const VILLAGE_BOUNDS = { minX: -34, maxX: 34, minZ: -36, maxZ: 36 };
/** Walkable area beyond the walls: same centre, ~5x the town footprint (sqrt(5) per side). */
export const VILLAGE_PLAY_BOUNDS = {
  minX: VILLAGE_BOUNDS.minX * Math.sqrt(5), maxX: VILLAGE_BOUNDS.maxX * Math.sqrt(5),
  minZ: VILLAGE_BOUNDS.minZ * Math.sqrt(5), maxZ: VILLAGE_BOUNDS.maxZ * Math.sqrt(5),
};
export const VILLAGE_LEVELS = [0, 6.4, 12.8, 19.2, 25.6] as const;
/** The east half of every upper storey sits this much above the west half (spiral storeys). */
export const VILLAGE_HALF_STOREY = 3.2;
export const VILLAGE_SPAWN = { x: 0, z: 27 * WORLD_SCALE };
export const VILLAGE_LANDMARKS = [
  { id: "notice", name: "镇口告示牌", x: 4, z: 22, text: "欢迎来到河湾。街区像盘山路一样螺旋上升：沿桥绕一圈就上一层，西侧楼梯是近路。" },
  { id: "fountain", name: "喷泉广场", x: 0, z: 1, text: "抬头看看桥上的街巷。广场向天空敞开，西侧红顶旅舍的门为你留着。" },
  { id: "home", name: "河湾旅舍", x: -13, z: 8, text: "旅舍到了。从西侧楼梯上行，各层的桥都会带你到另一侧街区。" },
  { id: "river", name: "河畔木栈台", x: 20, z: -10, text: "从河边能看见层层屋檐。所有街区都在这片小镇占地里，往高处继续探索吧。" },
] as const;
export type VillagePoint = { x: number; z: number; height: number };
export type VillageBuilding = { x: number; z: number; width: number; depth: number; floors: number; height: number; doorX: number; doorZ: number; style: number; roofTop: number; accessRoute: VillagePoint[] };
/** Where the town horse waits (village units), at the hitching rail inside the south gate. */
export const VILLAGE_HORSE = { x: 6.5, z: 29.8, yaw: -Math.PI / 2 };
/** Where the imported race car is parked (village units): on the south country road past the gate, facing along it. */
export const VILLAGE_CAR = { x: 2.97, z: 46, yaw: 0.283 };
export type VillageWorld = { group: THREE.Group; collision: WorldCollision; water: THREE.Mesh[]; clouds: THREE.Group };

/** Original local geometry, shared by the full viewer and the offline game. */
export function createVillageWorld(): VillageWorld {
  const group = new THREE.Group(); group.name = "FeudalWorld / Vertical Riverbend";
  group.scale.setScalar(WORLD_SCALE);
  const colliders: WorldCollider[] = [], surfaces: NonNullable<WorldCollision["surfaces"]> = [];
  const playBounds = {
    minX: VILLAGE_PLAY_BOUNDS.minX * WORLD_SCALE, maxX: VILLAGE_PLAY_BOUNDS.maxX * WORLD_SCALE,
    minZ: VILLAGE_PLAY_BOUNDS.minZ * WORLD_SCALE, maxZ: VILLAGE_PLAY_BOUNDS.maxZ * WORLD_SCALE,
  };
  const townBounds = {
    minX: VILLAGE_BOUNDS.minX * WORLD_SCALE, maxX: VILLAGE_BOUNDS.maxX * WORLD_SCALE,
    minZ: VILLAGE_BOUNDS.minZ * WORLD_SCALE, maxZ: VILLAGE_BOUNDS.maxZ * WORLD_SCALE,
  };
  const sceneryHeight = (x: number, z: number) => terrainHeight(x / WORLD_SCALE, z / WORLD_SCALE) * WORLD_SCALE;
  const collision: WorldCollision = { colliders, surfaces, scale: WORLD_SCALE, bounds: playBounds, groundBounds: playBounds,
    groundTerrain: { area: townBounds, height: sceneryHeight }, sceneryHeight };
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const sphereGeometry = new THREE.IcosahedronGeometry(1, 1);
  const coneGeometry = new THREE.ConeGeometry(1, 1, 8);
  const cylinderGeometry = new THREE.CylinderGeometry(1, 1, 1, 12);
  const materialCache = new Map<string, THREE.MeshStandardMaterial>();
  const material = (color: string) => {
    if (!materialCache.has(color)) materialCache.set(color, createWorldMaterial(color));
    return materialCache.get(color)!;
  };
  function mesh(geometry: THREE.BufferGeometry, color: string, size: number[], pos: number[], parent: THREE.Object3D = group) {
    const item = new THREE.Mesh(geometry, material(color));
    item.scale.set(size[0], size[1], size[2]); item.position.set(pos[0], pos[1], pos[2]);
    item.castShadow = true; item.receiveShadow = true; parent.add(item); return item;
  }
  const box = (color: string, size: number[], pos: number[], parent: THREE.Object3D = group) => mesh(boxGeometry, color, size, pos, parent);
  // Rock uses the landscape "terrain" surface (strata bands) rather than masonry bricks.
  const rockCache = new Map<string, THREE.MeshStandardMaterial>();
  function rock(color: string, size: number[], pos: number[]) {
    if (!rockCache.has(color)) rockCache.set(color, createWorldMaterial(color, "terrain"));
    const item = new THREE.Mesh(boxGeometry, rockCache.get(color)!);
    item.scale.set(size[0], size[1], size[2]); item.position.set(pos[0], pos[1], pos[2]);
    item.castShadow = true; item.receiveShadow = true; group.add(item); return item;
  }
  function solid(x: number, z: number, width: number, depth: number, bottom: number, top: number) {
    const collider: WorldCollider = { minX: (x - width / 2) * WORLD_SCALE, maxX: (x + width / 2) * WORLD_SCALE,
      minZ: (z - depth / 2) * WORLD_SCALE, maxZ: (z + depth / 2) * WORLD_SCALE,
      minY: bottom * WORLD_SCALE, maxY: top * WORLD_SCALE };
    colliders.push(collider); return collider;
  }
  const lanes: { points: number[][]; height: number; width: number }[] = [];
  function lane(points: number[][], height: number, width = 2) {
    lanes.push({ points, height, width });
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1], [nx, nz] = points[i];
      const road = box(height ? "#c4af8a" : "#d4c5a2", [width, 0.035, Math.hypot(nx - x, nz - z) + width / 2], [(x + nx) / 2, height + 0.025, (z + nz) / 2]);
      road.rotation.y = Math.atan2(nx - x, nz - z);
    }
  }
  function deck(x: number, z: number, width: number, depth: number, height: number, color = "#b4a78d") {
    box(color, [width, 0.24, depth], [x, height - 0.12, z]);
    surfaces.push({ minX: (x - width / 2) * WORLD_SCALE, maxX: (x + width / 2) * WORLD_SCALE,
      minZ: (z - depth / 2) * WORLD_SCALE, maxZ: (z + depth / 2) * WORLD_SCALE, height: height * WORLD_SCALE, elevated: true });
  }
  function rail(x: number, z: number, length: number, height: number, axis: "x" | "z") {
    box("#655449", axis === "x" ? [length, 0.1, 0.12] : [0.12, 0.1, length], [x, height + 0.95, z]);
    for (let i = 0; i <= Math.ceil(length / 1.8); i++) {
      const offset = -length / 2 + length * i / Math.ceil(length / 1.8);
      box("#7b6650", [0.1, 1, 0.1], [x + (axis === "x" ? offset : 0), height + 0.5, z + (axis === "z" ? offset : 0)]);
    }
    solid(x, z, axis === "x" ? length : 0.1, axis === "z" ? length : 0.1, height, height + 1);
  }
  const upperRoutes: VillagePoint[][] = [], bridges: { x: number; z: number; width: number; depth: number; height: number }[] = [];
  /** Bridge between two deck inner edges; when the ends differ in height it climbs on small treads (<= 0.14 rise each). */
  function bridge(laneA: number, edgeA: number, hA: number, laneB: number, edgeB: number, hB: number, z: number) {
    const span = edgeB - edgeA, rise = hB - hA;
    const n = Math.max(1, Math.ceil(Math.abs(span) / 0.6), Math.ceil(Math.abs(rise) / 0.14));
    const heights: number[] = [];
    for (let i = 0; i < n; i++) {
      const x0 = edgeA + span * i / n, x1 = edgeA + span * (i + 1) / n, h = hA + rise * (i + 0.5) / n;
      heights.push(h);
      deck((x0 + x1) / 2, z, Math.abs(x1 - x0) + 0.02, 2.6, h, "#987e59");
      for (const side of [-1, 1]) box("#655449", [Math.abs(x1 - x0) + 0.02, 0.35, 0.2], [(x0 + x1) / 2, h - 0.4, z + side]);
    }
    // Side rails in short runs so each run follows the slope.
    const runs = Math.max(1, Math.ceil(Math.abs(span) / 3)), per = Math.ceil(n / runs);
    for (let r = 0; r * per < n; r++) {
      const i0 = r * per, i1 = Math.min(n, i0 + per), x0 = edgeA + span * i0 / n, x1 = edgeA + span * i1 / n;
      const h = Math.min(...heights.slice(i0, i1));
      for (const side of [-1, 1]) rail((x0 + x1) / 2, z + side * 1.23, Math.abs(x1 - x0), h, "x");
    }
    upperRoutes.push([{ x: laneA, z, height: hA }, { x: laneB, z, height: hB }]);
    bridges.push({ x: (edgeA + edgeB) / 2, z, width: Math.abs(span), depth: 2.6, height: Math.max(hA, hB) });
  }
  const stairFlights: { from: VillagePoint; to: VillagePoint; width: number }[] = [];
  function stairs(x: number, fromZ: number, toZ: number, from: number, to: number) {
    const count = Math.ceil((to - from) / 0.16), tread = Math.abs(toZ - fromZ) / count;
    for (let i = 0; i < count; i++) {
      const z = fromZ + (toZ - fromZ) * (i + 0.5) / count, top = from + (to - from) * (i + 1) / count;
      box(i % 2 ? "#c3b79d" : "#d0c4a8", [2.2, top - from + 0.16, tread], [x, (from - 0.16 + top) / 2, z]);
      surfaces.push({ minX: (x - 1.1) * WORLD_SCALE, maxX: (x + 1.1) * WORLD_SCALE,
        minZ: (z - tread / 2) * WORLD_SCALE, maxZ: (z + tread / 2) * WORLD_SCALE, height: top * WORLD_SCALE, elevated: true });
    }
    // Handrails follow the flight, with their ends left open at both landings.
    const slope = Math.atan2(to - from, toZ - fromZ);
    for (const side of [-1, 1]) {
      const handrail = box("#655449", [0.09, 0.09, Math.hypot(toZ - fromZ, to - from)], [x + side * 1.02, (from + to) / 2 + 0.95, (fromZ + toZ) / 2]);
      handrail.rotation.x = -slope;
      for (let i = 0; i <= 12; i++) box("#806b54", [0.08, 0.95, 0.08], [x + side * 1.02, from + (to - from) * i / 12 + 0.48, fromZ + (toZ - fromZ) * i / 12]);
    }
    stairFlights.push({ from: { x, z: fromZ, height: from }, to: { x, z: toZ, height: to }, width: 2.2 });
  }
  box("#657a60", [68, 2.2, 72], [0, -1.23, 0]);
  box("#94ad75", [68, 0.25, 72], [0, -0.15, 0]);
  // Crenellated town wall with a south gatehouse and a water gate where the river leaves town.
  const wallStone = "#a39a85", wallCap = "#b4aa90";
  function wallRun(axis: "x" | "z", fixed: number, from: number, to: number) {
    const length = to - from, mid = (from + to) / 2;
    const size = axis === "x" ? [length, 2.6, 0.6] : [0.6, 2.6, length];
    const pos = axis === "x" ? [mid, 1.3, fixed] : [fixed, 1.3, mid];
    box(wallStone, size, pos);
    box(wallCap, axis === "x" ? [length, 0.16, 0.8] : [0.8, 0.16, length], [pos[0], 2.66, pos[2]]);
    for (let i = 0; i < Math.floor(length / 1.4); i++) {
      const t = from + 0.7 + i * 1.4;
      box(wallCap, [0.7, 0.55, 0.7], axis === "x" ? [t, 3.0, fixed] : [fixed, 3.0, t]);
    }
    solid(pos[0], pos[2], size[0], size[2], 0, 2.6);
  }
  function tower(x: number, z: number, size: number, height: number, banner?: string) {
    box(wallStone, [size, height, size], [x, height / 2, z]);
    box("#8f8672", [size + 0.3, 0.5, size + 0.3], [x, 0.25, z]);
    box(wallCap, [size + 0.3, 0.2, size + 0.3], [x, height + 0.1, z]);
    for (let i = 0; i < 4; i++) for (const sign of [-1, 1]) {
      const t = -size / 2 + 0.3 + i * (size - 0.6) / 3;
      box(wallCap, [0.5, 0.6, 0.5], [x + t, height + 0.5, z + sign * (size / 2)]);
      box(wallCap, [0.5, 0.6, 0.5], [x + sign * (size / 2), height + 0.5, z + t]);
    }
    for (const dy of [height * 0.45, height * 0.75]) box("#2f2a26", [0.14, 0.6, size + 0.02], [x, dy, z]);
    solid(x, z, size, size, 0, height);
    if (banner) {
      box("#3b3330", [0.1, 2.6, 0.1], [x, height + 1.5, z]);
      box(banner, [0.05, 1.3, 0.9], [x, height + 2.0, z + 0.5]);
      box("#d6b25a", [0.06, 0.12, 0.9], [x, height + 1.4, z + 0.5]);
    }
  }
  wallRun("z", -33.7, -35.4, 35.4); wallRun("z", 33.7, -35.4, 35.4);
  wallRun("x", -35.7, -34, 23.4); wallRun("x", -35.7, 30.6, 34);
  wallRun("x", 35.7, -34, -5.3); wallRun("x", 35.7, 5.3, 23.4); wallRun("x", 35.7, 30.6, 34);
  for (const z of [-35.7, 35.7]) {
    // Water gate arch over the river.
    box(wallStone, [7.2, 1.2, 0.6], [27, 2.6, z]);
    for (let i = 0; i < 9; i++) box("#3a3532", [0.08, 1.3, 0.08], [24 + i * 0.75, 1.5, z]);
  }
  for (const sign of [-1, 1]) tower(sign * 4, 35, 2.6, 5.4, "#8e2f2a");
  for (const [x, z] of [[-33.2, -35.2], [33.2, -35.2], [-33.2, 35.2], [33.2, 35.2]]) tower(x, z, 2, 4.2);
  // Gate arch: lintel and raised portcullis above the opening (walk-through stays clear).
  box(wallStone, [5.4, 1.5, 1.4], [0, 4.25, 35.2]);
  box(wallCap, [5.6, 0.2, 1.5], [0, 5.1, 35.2]);
  for (let i = 0; i < 7; i++) box("#3a3532", [0.08, 0.6, 0.08], [-1.8 + i * 0.6, 3.25, 35.2]);
  box("#3a3532", [3.8, 0.08, 0.08], [0, 3.5, 35.2]);
  lane([[0, 33], [0, 27], [-2, 19], [0, 10], [4, 7], [4, -27]], 0, 3);
  lane([[0, 10], [-13, 10], [-17.5, 10], [-17.5, -27]], 0, 2.2);
  lane([[4, 0], [32, 0], [32, -25]], 0, 2.5);
  lane([[-6, 27], [-17.5, 27], [-17.5, 22], [-31.5, 22]], 0, 2.2);
  mesh(cylinderGeometry, "#d4c5a2", [7.4, 0.04, 7.4], [0, 0.01, 1]);
  const ascent: VillagePoint[] = [{ x: 0, z: 27, height: 0 }, { x: -6, z: 27, height: 0 }, { x: -17.5, z: 27, height: 0 }, { x: -17.5, z: 22, height: 0 }, { x: -31.5, z: 22, height: 0 }];
  const levelAccess: VillagePoint[][] = [[...ascent.slice(0, 4)]];
  const districtRandom = seededRandom(3301);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(districtRandom() * items.length)];
  /**
   * Upper districts are built from deck chunks of varying width instead of one slab per side:
   * the inner edges step in and out (with railings following them), outer edges bulge, and each
   * chunk has its own paving. Chunk joins avoid the bridge mouths so every crossing stays open.
   */
  const bridgeMouths = [-27, -2];
  const rockColors = ["#8d867a", "#7c776c", "#9a9382", "#6f6b62", "#a39b88"];
  /**
   * Layered mountain mass. `inner` is the side facing the town: its strata jitter back from that face so the
   * silhouette is ragged, while the far side stays flush with the town wall. Grass caps the top.
   */
  function mountain(x0: number, x1: number, z0: number, z1: number, y0: number, top: number, inner: "x0" | "x1" | "z0" | "z1") {
    const strata = Math.max(1, Math.round((top - y0) / 3.2)), span = (top - y0) / strata;
    for (let i = 0; i < strata; i++) {
      let a = x0, b = x1, c = z0, d = z1;
      const back = districtRandom() * 0.9;
      if (inner === "x0") a += back; else if (inner === "x1") b -= back; else if (inner === "z0") c += back; else d -= back;
      rock(pick(rockColors), [b - a, span + 0.04, d - c], [(a + b) / 2, y0 + span * (i + 0.5), (c + d) / 2]);
    }
    rock("#6f9a4e", [x1 - x0, 0.3, z1 - z0], [(x0 + x1) / 2, top + 0.1, (z0 + z1) / 2]);
    solid((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, y0, top);
  }
  function mountainWalls() {
    const top = VILLAGE_LEVELS[VILLAGE_LEVELS.length - 1] + VILLAGE_HALF_STOREY + 2.2, arch = 4.6;
    // West: a thin backing wall where the stair flights climb, full mass on the rest.
    mountain(-33.4, -27.2, -33.4, -4.6, 0, top, "x1"); mountain(-33.4, -32.7, -4.6, 24.6, 0, top, "x1"); mountain(-33.4, -27.2, 24.6, 33.4, 0, top, "x1");
    // East: the river runs under an overhanging cliff, ground lane (x = 32) stays open.
    mountain(25.4, 33.4, -33.4, 33.4, arch, top, "x0");
    mountain(31, 33.4, -33.4, -27.5, 0, arch, "x0"); mountain(31, 33.4, 2.5, 33.4, 0, arch, "x0");
    // North: river gate arch at x 23.5..30.5 stays open below the overhang.
    mountain(-33.4, 23.5, -33.4, -30.4, 0, top, "z1"); mountain(30.5, 33.4, -33.4, -30.4, 0, top, "z1"); mountain(23.5, 30.5, -33.4, -30.4, arch, top, "z1");
    // South: leave the gate lane, the river and the horse yard free.
    mountain(-33.4, -6.8, 31.2, 33.4, 0, top - 6.4, "z0"); mountain(6.8, 23.5, 31.2, 33.4, 0, top - 6.4, "z0"); mountain(23.5, 30.5, 31.2, 33.4, arch, top - 6.4, "z0");
  }
  type Chunk = { z0: number; z1: number; h: number };
  const tiers = new Map<string, Chunk[]>(), innerEdges = new Map<string, number[]>();
  /** Nominal height of one half of a storey: the east half sits half a storey above the west half. */
  const sideBase = (side: "west" | "east", level: number) => level ? VILLAGE_LEVELS[level] + (side === "east" ? VILLAGE_HALF_STOREY : 0) : 0;
  const chunkAt = (side: "west" | "east", level: number, z: number) => {
    const chunks = tiers.get(side + level)!;
    const i = chunks.findIndex(c => z >= c.z0 && z < c.z1);
    return i < 0 ? (z < chunks[0].z0 ? 0 : chunks.length - 1) : i;
  };
  /** Actual paving height at z: every deck chunk is lifted a little, so a storey never lies in one plane. */
  const tierHeight = (side: "west" | "east", level: number, z: number) => level ? tiers.get(side + level)![chunkAt(side, level, z)].h : 0;
  const innerAt = (side: "west" | "east", level: number, z: number) => innerEdges.get(side + level)![chunkAt(side, level, z)];
  function districtDecks(side: "west" | "east", level: number) {
    const base = sideBase(side, level), laneX = side === "west" ? -17.5 : 10.5;
    // Chunk joins sit between house rows (where the rock columns stand), clear of the bridge mouths.
    const cuts = [-30, ...[-15.5, -5.4, 10.5].map(target => target + (districtRandom() - 0.5) * 0.8), 26];
    // Lifts step by 0.2 (walkable without treads); the chunk holding the stair landing keeps a lift that
    // the stair flight absorbs, so the storey twists from one end to the other.
    const lift = side === "west" ? (level % 2 ? [0.4, 0.2, 0, 0.2] : [0.6, 0.4, 0.2, 0]) : (level % 2 ? [0, 0.2, 0.4, 0.6] : [0.6, 0.4, 0.2, 0]);
    const chunks: Chunk[] = [], inners: number[] = [];
    tiers.set(side + level, chunks); innerEdges.set(side + level, inners);
    const paving = ["#bbab90", "#acb19a", "#b9a98f", "#a9a48f", "#c2b496", "#a7ad99"];
    let previousInner: number | undefined, previousH = base;
    for (let i = 0; i < cuts.length - 1; i++) {
      const z0 = cuts[i], z1 = cuts[i + 1], zc = (z0 + z1) / 2, depth = z1 - z0, h = base + lift[i];
      chunks.push({ z0, z1, h });
      const inner = side === "west" ? -15 + districtRandom() * 5.6 : 6.4 + districtRandom() * 2.6;
      inners.push(inner);
      // Outer edges wander by ~2.5 m so the terraces read as natural ledges (deck limits: x -25 / 22.4, rock face at -27.2 / 25.4).
      const outer = side === "west" ? -25 - districtRandom() * 2.2 : 22.4 + districtRandom() * 2.8;
      const minX = Math.min(inner, outer), maxX = Math.max(inner, outer);
      deck((minX + maxX) / 2, zc, maxX - minX, depth, h, pick(paving));
      lane([[laneX, z0 + 0.6], [laneX, z1 - 0.6]], h);
      // Bedrock slab under the paving so each chunk sits on stone rather than a thin plank.
      box(pick(rockColors), [maxX - minX - 0.1, 1.2, depth - 0.05], [(minX + maxX) / 2, h - 0.9, zc]);
      // A low riser face where this chunk steps above its neighbour.
      if (i && h !== previousH) box("#8f8470", [maxX - minX, Math.abs(h - previousH), 0.12], [(minX + maxX) / 2, (h + previousH) / 2, z0]);
      // Fascia beam on the outer edge and a darker trim on the inner edge.
      box("#6a594a", [0.22, 0.35, depth], [outer, h - 0.25, zc]);
      box("#5d4d40", [0.16, 0.22, depth], [inner, h - 0.2, zc]);
      // Railing along this chunk's inner edge, open at bridge mouths.
      let edge = z0;
      for (const gap of [...bridgeMouths.filter(m => m > z0 && m < z1), Infinity]) {
        const end = Math.min(z1, gap - 1.6);
        if (end - edge > 0.4) rail(inner + (side === "west" ? -0.1 : 0.1), (edge + end) / 2, end - edge, h, "z");
        edge = gap + 1.6;
      }
      if (previousInner !== undefined && Math.abs(previousInner - inner) > 0.3) {
        const a = Math.min(previousInner, inner), b = Math.max(previousInner, inner);
        rail((a + b) / 2, z0, b - a, Math.max(h, previousH), "x");
      }
      previousInner = inner; previousH = h;
      // Hanging vines soften the outer edges.
      for (let v = 0; v < 3; v++) if (districtRandom() < 0.6) {
        const vz = z0 + 0.8 + districtRandom() * (depth - 1.6), length = 1 + districtRandom() * 2.4;
        box(pick(["#557d45", "#668f4c", "#4a6e40"]), [0.12, length, 0.5 + districtRandom() * 0.6], [outer + (side === "west" ? -0.12 : 0.12), h - 0.3 - length / 2, vz]);
      }
      const spare = side === "west" ? inner - -16.6 : 0;
      const px = inner - 0.9, pz = zc + (districtRandom() - 0.5) * (depth - 4);
      if (spare > 1.6 && bridgeMouths.every(mouth => Math.abs(pz - mouth) > 3.2)) {
        // Wide west chunks get a raised planter bed beside the railing (off the walking lane and bridge mouths).
        box("#8a7058", [1.1, 0.6, 2.4], [px, h + 0.3, pz]);
        box("#5f8a48", [0.9, 0.25, 2.2], [px, h + 0.66, pz]);
        for (let f = 0; f < 4; f++) mesh(sphereGeometry, pick(["#e86f6a", "#f2d35b", "#b48ad6", "#f4f0e6", "#8fb35a"]), [0.18, 0.16, 0.18], [px + (districtRandom() - 0.5) * 0.6, h + 0.85, pz - 0.8 + f * 0.53]);
        solid(px, pz, 1.1, 2.4, h, h + 0.9);
      }
    }
    // Posts and piers reach down to the half below (or the ground under the first deck).
    const below = level > 1 ? sideBase(side, level - 1) : 0, x = side === "west" ? -25.8 : 23.8;
    for (const z of [-29, -15, 10, 24]) {
      const top = tierHeight(side, level, z), tall = top - below;
      // Alternate timber posts with chunkier stone piers and diagonal braces.
      const stone = districtRandom() < 0.45, size = stone ? 0.75 + districtRandom() * 0.25 : 0.4;
      box(stone ? pick(["#9b927a", "#8f8875", "#a59d88"]) : "#86745c", [size, tall, size], [x, below + tall / 2, z]);
      if (stone) box("#7d7564", [size + 0.2, 0.4, size + 0.2], [x, below + 0.2, z]);
      solid(x, z, size, size, below, top);
      box("#645449", [1.2, 0.3, 0.55], [x, top - 0.4, z]);
      const brace = box("#6b5845", [0.14, 2.2, 0.14], [x + (x < 0 ? 0.6 : -0.6), top - 1.2, z]);
      brace.rotation.z = x < 0 ? -0.6 : 0.6;
    }
  }
  const streetRoutes: VillagePoint[][] = [];
  /**
   * Spiral (盘山) storeys: each storey is a west half and an east half lifted half a storey, and each half twists
   * chunk by chunk. North bridges (z -27) climb west L -> east L, south bridges (z -2) climb east L -> west L+1, so
   * walking the ring north-east-south-west keeps climbing: one continuous helix with no flat storey. The west
   * stair flights stay as a shortcut between the west halves.
   */
  const landingHeights: number[] = [0];
  for (let level = 0; level < VILLAGE_LEVELS.length; level++) {
    if (level) {
      districtDecks("west", level);
      districtDecks("east", level);
      const landingZ = level % 2 ? -2 : 22, h = tierHeight("west", level, landingZ);
      landingHeights.push(h);
      deck(-26.75, landingZ, 13.5, 2.8, h, "#bcae93");
      const flightX = (level - 1) % 2 ? -28.5 : -31.5;
      const lowZ = level % 2 ? 22 : -2;
      stairs(flightX, lowZ, landingZ, landingHeights[level - 1], h);
      const last = ascent[ascent.length - 1];
      if (last.x !== flightX) ascent.push({ x: flightX, z: lowZ, height: landingHeights[level - 1] });
      ascent.push({ x: flightX, z: landingZ, height: h });
      levelAccess.push([...ascent, { x: -17.5, z: landingZ, height: h }]);
      const w = (z: number) => tierHeight("west", level, z), e = (z: number) => tierHeight("east", level, z);
      streetRoutes.push([[-17.5, 22, w(22)], [-17.5, -27, w(-27)], [10.5, -27, e(-27)], [10.5, 23, e(23)]].map(([x, z, height]) => ({ x, z, height })));
    } else {
      lane([[-17.5, -27], [10.5, -27], [10.5, 23]], 0); lane([[-17.5, 23], [-17.5, -27]], 0);
      streetRoutes.push([[-17.5, 22], [-17.5, -27], [10.5, -27], [10.5, 23], [-17.5, 23], [-17.5, 22]].map(([x, z]) => ({ x, z, height: 0 })));
    }
  }
  const spiral: VillagePoint[] = [...levelAccess[1]];
  for (let level = 1; level < VILLAGE_LEVELS.length; level++) {
    const wn = tierHeight("west", level, -27), en = tierHeight("east", level, -27);
    bridge(-17.5, innerAt("west", level, -27), wn, 10.5, innerAt("east", level, -27), en, -27);
    spiral.push({ x: -17.5, z: -27, height: wn }, { x: 10.5, z: -27, height: en });
    if (level + 1 < VILLAGE_LEVELS.length) {
      const es = tierHeight("east", level, -2), ws = tierHeight("west", level + 1, -2);
      bridge(10.5, innerAt("east", level, -2), es, -17.5, innerAt("west", level + 1, -2), ws, -2);
      spiral.push({ x: 10.5, z: -2, height: es }, { x: -17.5, z: -2, height: ws });
    }
  }
  mountainWalls();
  // Rock columns in the gaps between house rows, from one half-storey down to the next.
  for (let level = 1; level < VILLAGE_LEVELS.length; level++) for (const side of ["west", "east"] as const) {
    const y0 = level > 1 ? sideBase(side, level - 1) : 0, y1 = sideBase(side, level) - 0.25, span = y1 - y0;
    const [x0, x1] = side === "west" ? [-27.2, -19.8] : [12, 25.2];
    for (const z of side === "west" ? [-15.5, -5.4] : [-15.5, -5.4, 10.5]) {
      const strata = 2, step = span / strata;
      for (let i = 0; i < strata; i++) {
        const jx = districtRandom() * 0.5, jz = districtRandom() * 0.4;
        rock(pick(rockColors), [x1 - x0 - jx, step + 0.04, 3 - jz], [(x0 + x1) / 2 + jx / 2, y0 + step * (i + 0.5), z]);
      }
      solid((x0 + x1) / 2, z, x1 - x0, 3, y0, y1);
    }
  }
  const housePlots: VillageBuilding[] = [], residentHomes: { id: string; name: string; job: string; x: number; z: number; height: number; doorX: number; doorZ: number }[] = [];
  function house(x: number, z: number, width: number, depth: number, height: number, yaw: number, style: number, role = "home") {
    const home = new THREE.Group(); home.position.set(x, height, z); home.rotation.y = yaw; group.add(home);
    const tint = districtRandom();
    const wall = tint < 0.55 ? ["#ecdfbd", "#d2c6ae", "#e3d9c2", "#c8d0ba"][style] : pick(["#e8cfb0", "#d9c9a3", "#efe4cf", "#cbbfa6", "#e2d0bb", "#d6d9c4"]);
    const roof = tint < 0.55 ? ["#a7604a", "#587c7d", "#7f7356", "#8f6554"][style] : pick(["#9a4f3f", "#4f6f78", "#6e6a4f", "#7d5a4a", "#b06e4f", "#5b6e5a"]);
    const widthCos = Math.abs(Math.cos(yaw)), widthSin = Math.abs(Math.sin(yaw));
    const doorX = x + Math.sin(yaw) * (depth / 2 + 1.1), doorZ = z + Math.cos(yaw) * (depth / 2 + 1.1);
    const plot: VillageBuilding = { x, z, width: width * widthCos + depth * widthSin, depth: width * widthSin + depth * widthCos, floors: 1, height, doorX, doorZ, style, roofTop: height + 3.6, accessRoute: [] };
    housePlots.push(plot);
    function wallPart(w: number, d: number, px: number, pz: number, h = 3.2, py = h / 2) {
      box(wall, [w, h, d], [px, py, pz], home);
      if (py - h / 2 > 1.8) return;
      // Colliders are axis-aligned, so a turned wall is split into short pieces to keep its bounding boxes tight (door gaps stay open).
      const c = Math.cos(yaw), s = Math.sin(yaw), alongW = w >= d, length = alongW ? w : d;
      const pieces = Math.abs(s * c) < 0.02 ? 1 : Math.ceil(length / 0.25), pieceLength = length / pieces;
      for (let i = 0; i < pieces; i++) {
        const t = -length / 2 + (i + 0.5) * pieceLength, qx = px + (alongW ? t : 0), qz = pz + (alongW ? 0 : t);
        const pw = alongW ? pieceLength : w, pd = alongW ? d : pieceLength;
        solid(x + qx * c + qz * s, z - qx * s + qz * c, Math.abs(pw * c) + Math.abs(pd * s), Math.abs(pw * s) + Math.abs(pd * c), height, height + 3.2);
      }
    }
    const timber = pick(["#4a3527", "#5b4030", "#3f2f25", "#6a4c36"]);
    const stone = pick(["#9b927a", "#8f8875", "#a59d88", "#b0a68f"]);
    box("#a7987d", [width + 0.35, 0.16, depth + 0.35], [0, 0.02, 0], home);
    box("#b68a60", [width - 0.2, 0.06, depth - 0.2], [0, 0.12, 0], home);
    wallPart(0.2, depth, -width / 2, 0); wallPart(0.2, depth, width / 2, 0); wallPart(width, 0.2, 0, -depth / 2);
    const door = 1.65, side = (width - door) / 2;
    wallPart(side, 0.2, -(door + side) / 2, depth / 2); wallPart(side, 0.2, (door + side) / 2, depth / 2);
    wallPart(door, 0.2, 0, depth / 2, 0.8, 2.8);
    for (const sign of [-1, 1]) {
      box("#68503c", [0.13, 3.2, 0.16], [sign * width / 2, 1.6, depth / 2 + 0.09], home);
      box("#81684e", [0.12, 2.4, 0.25], [sign * (door / 2 + 0.04), 1.2, depth / 2 + 0.04], home);
      box("#80674b", [width, 0.15, 0.14], [0, 0.55, sign * (depth / 2 + 0.03)], home);
      const wx = sign * width * 0.31;
      box("#376e73", [0.85, 1.15, 0.1], [wx, 1.85, depth / 2 + 0.13], home);
      box("#e4d3af", [1, 0.08, 0.18], [wx, 1.85, depth / 2 + 0.2], home);
      box("#e4d3af", [0.07, 1.3, 0.18], [wx, 1.85, depth / 2 + 0.2], home);
      box(style % 2 ? "#55746a" : "#916643", [0.3, 1.35, 0.11], [wx + sign * 0.6, 1.85, depth / 2 + 0.1], home);
    }
    // Medieval half-timbering: stone plinth, corner posts, rails and diagonal braces (decorative only).
    box(stone, [width + 0.1, 0.7, 0.28], [0, 0.35, -depth / 2], home);
    for (const sign of [-1, 1]) {
      box(stone, [0.28, 0.7, depth + 0.1], [sign * width / 2, 0.35, 0], home);
      box(stone, [side, 0.7, 0.28], [sign * (door + side) / 2, 0.35, depth / 2], home);
      box(timber, [0.16, 2.5, 0.16], [sign * width / 2, 1.95, -depth / 2 - 0.1], home);
      const wx = sign * (width / 2 + 0.11);
      box(timber, [0.1, 0.12, depth], [wx, 1.3, 0], home);
      box(timber, [0.1, 0.14, depth + 0.2], [wx, 3.12, 0], home);
      box(timber, [0.1, 1.82, 0.12], [wx, 2.21, 0], home);
      for (const dir of [-1, 1]) {
        const brace = box(timber, [0.09, Math.hypot(depth / 2, 1.82) - 0.1, 0.1], [wx, 2.21, dir * depth / 4], home);
        brace.rotation.x = dir * Math.atan2(depth / 2, 1.82);
      }
    }
    box(timber, [width, 0.12, 0.1], [0, 1.3, -depth / 2 - 0.11], home);
    box(timber, [width + 0.2, 0.14, 0.1], [0, 3.12, -depth / 2 - 0.11], home);
    for (const dir of [-1, 1]) {
      const brace = box(timber, [Math.hypot(width / 2, 1.82) - 0.1, 0.09, 0.1], [dir * width / 4, 2.21, -depth / 2 - 0.12], home);
      brace.rotation.z = dir * Math.atan2(1.82, width / 2);
    }
    box(timber, [width + 0.2, 0.14, 0.1], [0, 3.12, depth / 2 + 0.16], home);
    box(timber, [door + 0.4, 0.16, 0.12], [0, 2.48, depth / 2 + 0.16], home);
    if (style === 3) {
      // A stone workshop / guardhouse with a crenellated parapet.
      box(stone, [width + 0.45, 0.28, depth + 0.45], [0, 3.28, 0], home);
      for (const sign of [-1, 1]) box("#b4aa90", [0.16, 0.35, depth + 0.45], [sign * (width / 2 + 0.14), 3.55, 0], home);
      box("#b4aa90", [width + 0.45, 0.35, 0.16], [0, 3.55, -depth / 2 - 0.14], home);
      for (let i = 0; i < Math.floor(depth / 0.9); i++) for (const sign of [-1, 1]) box("#b4aa90", [0.2, 0.32, 0.42], [sign * (width / 2 + 0.14), 3.88, -depth / 2 + 0.45 + i * 0.9], home);
      for (let i = 0; i < Math.floor(width / 0.9); i++) box("#b4aa90", [0.42, 0.32, 0.2], [-width / 2 + 0.45 + i * 0.9, 3.88, -depth / 2 - 0.14], home);
      plot.roofTop = height + 4.05;
    } else {
      // Steep medieval gables: style 1 is a thick thatch, others are tiled.
      const thatch = style === 1;
      const rise = style === 2 ? 2.3 : thatch ? 2.1 + districtRandom() * 0.3 : 1.7 + districtRandom() * 0.5;
      const half = width / 2 + (thatch ? 0.65 : 0.45), length = Math.hypot(half, rise);
      const cover = thatch ? pick(["#c2a35d", "#b39250", "#cfae68"]) : roof;
      for (const sign of [-1, 1]) {
        const panel = box(cover, [length, thatch ? 0.36 : 0.18, depth + (thatch ? 1.1 : 0.9)], [sign * half / 2, 3.2 + rise / 2, 0], home);
        panel.rotation.z = -sign * Math.atan2(rise, half);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute([-width / 2, 3.2, 0, width / 2, 3.2, 0, 0, 3.2 + rise, 0], 3));
        g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2)); g.computeVertexNormals();
        const gable = new THREE.Mesh(g, material(wall)); gable.position.z = sign * depth / 2;
        if (sign < 0) gable.rotation.y = Math.PI; home.add(gable);
      }
      box(thatch ? "#8f7442" : "#705340", [thatch ? 0.42 : 0.2, thatch ? 0.3 : 0.2, depth + (thatch ? 1.15 : 1)], [0, 3.2 + rise + (thatch ? 0.05 : 0), 0], home);
      // Gable timbers: king post and struts on both gable ends.
      for (const sign of [-1, 1]) {
        box(timber, [0.12, rise - 0.15, 0.1], [0, 3.2 + (rise - 0.15) / 2, sign * (depth / 2 + 0.06)], home);
        for (const dir of [-1, 1]) {
          const strut = box(timber, [Math.hypot(width / 4, rise / 2), 0.09, 0.1], [dir * width / 8, 3.2 + rise / 4, sign * (depth / 2 + 0.06)], home);
          strut.rotation.z = -dir * Math.atan2(rise / 2, width / 4);
        }
      }
      // Tall stone chimney poking through one slope.
      const cx = pick([-1, 1]) * width * (0.18 + districtRandom() * 0.12), cz = (districtRandom() - 0.5) * depth * 0.5;
      const chimneyTop = 3.2 + rise * (1 - Math.abs(cx) / half) + 0.8;
      box(stone, [0.5, chimneyTop - 2.6, 0.5], [cx, (chimneyTop + 2.6) / 2, cz], home);
      box("#6f685b", [0.62, 0.12, 0.62], [cx, chimneyTop + 0.05, cz], home);
      if (style === 2) {
        mesh(cylinderGeometry, "#eee0b9", [0.48, 0.08, 0.48], [0, 3.9, depth / 2 + 0.12], home).rotation.x = Math.PI / 2;
        box("#76604b", [width + 0.25, 0.14, 0.18], [0, 3.15, depth / 2 + 0.12], home);
      }
      plot.roofTop = height + 3.4 + rise;
    }
    // A corbelled corner turret (bartizan) on some houses and every guardhouse.
    if (districtRandom() < 0.3 || role === "guard") {
      const extra = height >= VILLAGE_LEVELS[VILLAGE_LEVELS.length - 1] ? 2.2 : 0;
      const tx = pick([-1, 1]) * width / 2, tz = -depth / 2;
      const corbel = mesh(coneGeometry, stone, [0.62, 0.6, 0.62], [tx, 2.2, tz], home); corbel.rotation.x = Math.PI;
      mesh(cylinderGeometry, stone, [0.6, 2.1 + extra, 0.6], [tx, 2.5 + (2.1 + extra) / 2, tz], home);
      box("#2f2a26", [0.12, 0.45, 0.02], [tx, 3.6, tz + 0.6], home);
      mesh(coneGeometry, pick(["#8f4a3c", "#4f6f78", "#5b4a3c"]), [0.78, 1.3 + extra * 0.4, 0.78], [tx, 4.55 + extra + (1.3 + extra * 0.4) / 2, tz], home);
    }
    // Guild sign on a wrought bracket beside the door.
    const emblem: Record<string, string> = { farmer: "#d7b84f", smith: "#5d6064", merchant: "#e1b84b", healer: "#5f9a5c", guard: "#a8392f", innkeeper: "#8a5a34", teacher: "#4f6f9a" };
    if (emblem[role] || districtRandom() < 0.25) {
      const sx = (width / 2 - 0.35) * (role === "teacher" ? -1 : 1);
      box("#2f2b28", [0.06, 0.06, 1], [sx, 2.75, depth / 2 + 0.6], home);
      box("#2f2b28", [0.04, 0.3, 0.04], [sx, 2.6, depth / 2 + 0.95], home);
      box("#a07a52", [0.06, 0.55, 0.65], [sx, 2.2, depth / 2 + 0.85], home);
      box(emblem[role] ?? pick(["#a8392f", "#4f6f9a", "#d7b84f"]), [0.08, 0.28, 0.32], [sx, 2.2, depth / 2 + 0.85], home);
    }
    // Furnishings and profession-specific silhouettes never occupy the doorway.
    box("#816044", [1.1, 0.45, 2.1], [-width / 2 + 0.8, 0.4, -depth / 2 + 1.2], home);
    box(style % 2 ? "#829890" : "#c69975", [1.05, 0.15, 1.9], [-width / 2 + 0.8, 0.7, -depth / 2 + 1.2], home);
    box("#9b7250", [0.8, 0.8, 0.9], [width / 2 - 0.65, 0.5, -depth / 2 + 0.85], home);
    if (role === "smith") {
      box("#594e4b", [0.85, 0.45, 0.55], [width / 2 - 0.65, 1.05, -depth / 2 + 0.85], home);
      box("#766854", [0.8, 2.5, 0.75], [-width / 2 + 0.7, 1.3, -depth / 2 + 0.65], home);
    } else if (role === "teacher") {
      box("#805c42", [width - 0.6, 2.1, 0.4], [0, 1.2, -depth / 2 + 0.35], home);
      for (let i = 0; i < 12; i++) box(["#887f48", "#6b8b85", "#ac7857"][i % 3], [0.2, 0.55 + i % 3 * 0.1, 0.24], [-width / 2 + 0.5 + i * 0.35, 1.8, -depth / 2 + 0.62], home);
      // Anchor for the Megascans school desks and chairs (classroomFurniture.ts fills it async, after batching).
      const classroom = new THREE.Group(); classroom.name = "megascan-classroom"; classroom.userData.depth = depth; home.add(classroom);
    } else if (role === "merchant" || role === "healer") {
      const shade = box(role === "healer" ? "#7b9972" : "#b77658", [width - 0.2, 0.1, 0.85], [0, 2.65, depth / 2 + 0.35], home); shade.rotation.x = 0.13;
      for (const side of [-1, 1]) box("#71844f", [0.7, 0.3, 0.45], [side * width * 0.32, 0.75, depth / 2 + 0.3], home);
    }
    return plot;
  }
  const streetProps = [[-15.5, 12, 0], [-15.8, 13.2, 0], [-10.5, 12.3, 1], [6.6, -8.5, 1], [7, -9.8, 0], [3.4, 12.6, 2], [-3.4, 12.6, 2], [6, 24.5, 2], [-3.5, 24.5, 2], [14, 2, 1], [15, 2.2, 0], [19.5, -3.5, 0], [-15.6, -24.5, 1], [12.3, -24.5, 0]] as const;
  /** Walks a route in small steps with the real collision code; ground-level routes must also clear the street props. */
  function walkable(points: VillagePoint[], level: number) {
    let x = points[0].x * WORLD_SCALE, z = points[0].z * WORLD_SCALE, foot = points[0].height * WORLD_SCALE;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], dx = (b.x - a.x) * WORLD_SCALE, dz = (b.z - a.z) * WORLD_SCALE;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (0.08 * WORLD_SCALE)));
      for (let step = 0; step < steps; step++) {
        const next = moveInWorld(x, z, dx / steps, dz / steps, 0.28 * WORLD_SCALE, collision, foot);
        x = next.x; z = next.z; foot = groundHeight(x, z, collision, foot);
        if (!level && streetProps.some(([px, pz]) => Math.hypot(x / WORLD_SCALE - px, z / WORLD_SCALE - pz) < 0.9)) return false;
      }
      if (Math.hypot(x / WORLD_SCALE - b.x, z / WORLD_SCALE - b.z) >= 0.15) return false;
    }
    return true;
  }
  const residents = new Map<string, string>([["0-west-0", "farmer"], ["0-east-1", "smith"], ["2-east-2", "merchant"], ["3-west-0", "healer"], ["3-east-0", "guard"], ["1-west-3", "innkeeper"], ["4-east-3", "teacher"]]);
  for (let level = 0; level < VILLAGE_LEVELS.length; level++) for (const side of ["west", "east"] as const) for (let row = 0; row < 4; row++) {
    // Small per-house offsets break up the straight terraces; doors still face the lane.
    const z = [-21, -10, 5, 16][row] + (districtRandom() - 0.5) * 2.4 * (row === 3 && side === "west" ? 0.5 : 1);
    const h = tierHeight(side, level, z);
    const x = (side === "west" ? -22.6 : 17.6) + (districtRandom() - 0.5) * 1.8;
    const id = residents.get(level + "-" + side + "-" + row);
    const style = id === "smith" || id === "guard" ? 3 : id === "teacher" ? 2 : pick([0, 0, 1, 1, 1, 2, 3]);
    // Doors only loosely face the lane (about ±0.8 rad) so rows no longer line up; rotated footprints are kept on the deck.
    const hw = id === "teacher" ? 5.8 : 3.9 + districtRandom() * 1.5, hd = id === "smith" ? 5.4 : 3.9 + districtRandom() * 1.1;
    const deviation = (districtRandom() - 0.5) * 1.6;
    const access = [...levelAccess[level]];
    if (side === "east") access.push({ x: -17.5, z: -27, height: tierHeight("west", level, -27) }, { x: 10.5, z: -27, height: tierHeight("east", level, -27) }, { x: 10.5, z, height: h });
    else access.push({ x: -17.5, z, height: h });
    // Try the full turn first, then milder ones, until the walk from the lane to the door is free of rock, props and walls.
    let plot!: VillageBuilding, houseX = x, yaw = 0;
    for (const scale of [1, 0.6, 0.3, 0]) {
      yaw = (side === "west" ? Math.PI / 2 : -Math.PI / 2) + deviation * scale;
      const reach = (hw * Math.abs(Math.cos(yaw)) + hd * Math.abs(Math.sin(yaw))) / 2;
      houseX = side === "west" ? Math.max(x, -25 + reach) : Math.min(x, 22.4 - reach);
      const marks = { colliders: colliders.length, children: group.children.length, plots: housePlots.length };
      plot = house(houseX, z, hw, hd, h, yaw, style, id);
      // The door can face off-axis, so approach it from a point out in front of it instead of cutting across the walls.
      const porch = { x: plot.doorX + Math.sin(yaw) * 1.8, z: plot.doorZ + Math.cos(yaw) * 1.8, height: h };
      plot.accessRoute = [...access, porch, { x: plot.doorX, z: plot.doorZ, height: h }, { x: houseX, z, height: h }];
      // The door must also let a single full-length move reach the house centre (the entrance regression test does exactly that).
      const entry = moveInWorld(plot.doorX * WORLD_SCALE, plot.doorZ * WORLD_SCALE, (houseX - plot.doorX) * WORLD_SCALE, (z - plot.doorZ) * WORLD_SCALE, 0.28 * WORLD_SCALE, collision, h * WORLD_SCALE);
      const entered = Math.abs(entry.x - houseX * WORLD_SCALE) < 0.001 && Math.abs(entry.z - z * WORLD_SCALE) < 0.001;
      if (scale === 0 || (entered && walkable(plot.accessRoute.slice(access.length - 1), h))) break;
      colliders.length = marks.colliders; group.children.length = marks.children; housePlots.length = marks.plots;
    }
    if (id) {
      const npc = NPC_ROSTER.find(npc => npc.id === id)!;
      residentHomes.push({ id, name: npc.name, job: npc.job, x: houseX * WORLD_SCALE, z: z * WORLD_SCALE, height: h * WORLD_SCALE, doorX: plot.doorX * WORLD_SCALE, doorZ: plot.doorZ * WORLD_SCALE });
    }
  }
  const inn = house(-13, 4, 7, 8, 0, 0, 1, "innkeeper");
  inn.accessRoute = [...levelAccess[0], { x: -17.5, z: 10, height: 0 }, { x: -13, z: 10, height: 0 }, { x: -13, z: 4, height: 0 }];
  residentHomes.sort((a, b) => NPC_ROSTER.findIndex(npc => npc.id === a.id) - NPC_ROSTER.findIndex(npc => npc.id === b.id));
  // Fountain, riverbank and the ground bridge stay at their established quest positions.
  const waterMaterial = createWorldMaterial("#389da8", "water");
  const water: THREE.Mesh[] = [];
  mesh(cylinderGeometry, "#b6b29e", [2.9, 0.55, 2.9], [0, 0.27, 1]);
  const fountain = new THREE.Mesh(new THREE.CircleGeometry(2.6, 32), waterMaterial); fountain.rotation.x = -Math.PI / 2; fountain.position.set(0, 0.57, 1); group.add(fountain); water.push(fountain);
  mesh(cylinderGeometry, "#e1d6b9", [0.4, 1.7, 0.4], [0, 1.1, 1]); mesh(sphereGeometry, "#c4b389", [0.65, 0.65, 0.65], [0, 2.15, 1]); solid(0, 1, 5.8, 5.8, 0, 1.6);
  const river = box("#74a7a8", [6, 0.08, 64], [27, -0.015, 0]); river.material = waterMaterial; water.push(river);
  for (const x of [23.8, 30.2]) box("#b4b09a", [0.4, 0.15, 64], [x, 0, 0]);
  solid(27, -17.25, 5.6, 29.5, 0, 1.4); solid(27, 17.25, 5.6, 29.5, 0, 1.4);
  for (let i = 0; i < 18; i++) box("#a6895e", [0.45, 0.14, 4.4], [22.7 + i * 0.52, 0.08, 0]);
  for (const z of [-2.15, 2.15]) rail(27, z, 9.5, 0.12, "x");
  for (let i = 0; i < 12; i++) box("#a88c69", [4.8, 0.14, 0.4], [21.4, 0.1, -12 + i * 0.43]);
  for (const x of [-5.3, 5.3]) {
    box("#92764f", [2.5, 0.14, 0.65], [x, 0.65, 5]); box("#92764f", [2.5, 0.6, 0.13], [x, 1, 5.3]);
    for (const dx of [-0.8, 0.8]) box("#5f6455", [0.12, 0.6, 0.5], [x + dx, 0.3, 5]); solid(x, 5, 2.5, 0.8, 0, 1.2);
  }
  const glow = new THREE.MeshStandardMaterial({ color: "#f3cc83", emissive: "#f4b755", emissiveIntensity: 0.7, roughness: 0.5 });
  for (const [x, z] of [[-6, 15], [6, 15], [-6, -6], [6, -6]]) {
    mesh(cylinderGeometry, "#596153", [0.08, 2.9, 0.08], [x, 1.45, z]);
    const lamp = box("#efcf86", [0.4, 0.55, 0.4], [x, 3.1, z]); lamp.material = glow;
    mesh(coneGeometry, "#596153", [0.4, 0.25, 0.4], [x, 3.5, z]);
  }
  const townTrees: [number, number, "round" | "pine" | "birch"][] = [[-5, 32], [10, 32], [-5, -31], [-8, 33], [14, 33.5], [20, 32], [-2, -33], [6, -33], [-7, 20], [7.5, 18], [-9, -12], [7.5, -20], [2, -16]].map(([x, z], i) => [x, z, i % 4 === 3 ? "birch" : i % 5 === 4 ? "pine" : "round"]);
  for (const [x, z] of townTrees) solid(x, z, 0.45, 0.45, 0, 2.2);
  // Street props: barrels, crates, flower planters and a well give lanes some clutter.
  for (const [x, z, kind] of streetProps) {
    if (kind === 0) {
      mesh(cylinderGeometry, "#8a6646", [0.45, 1, 0.45], [x, 0.5, z]);
      for (const y of [0.18, 0.82]) mesh(cylinderGeometry, "#4f4a44", [0.47, 0.07, 0.47], [x, y, z]);
    } else if (kind === 1) {
      box("#a7845b", [0.95, 0.85, 0.95], [x, 0.43, z]).rotation.y = x;
      box("#8d6c49", [0.62, 0.55, 0.62], [x + 0.1, 1.13, z - 0.05]).rotation.y = z;
    } else {
      box("#86705a", [1.8, 0.55, 0.7], [x, 0.28, z]); box("#5d4a3a", [1.6, 0.08, 0.5], [x, 0.56, z]);
      for (let i = 0; i < 5; i++) mesh(sphereGeometry, ["#e86f6a", "#f2d35b", "#b48ad6", "#f4f0e6", "#8fb35a"][(i + Math.round(x)) % 5], [0.22, 0.2, 0.22], [x - 0.68 + i * 0.34, 0.68, z + (i % 2 ? 0.08 : -0.08)]);
    }
    const size = kind === 2 ? [1.8, 0.7] : [1, 1];
    solid(x, z, size[0], size[1], 0, 1.4);
  }
  // Parked race car on the south country road; car.ts keeps this blocker glued to the model.
  const carCollider = solid(VILLAGE_CAR.x, VILLAGE_CAR.z, 3.1, 4.7, 0, 1.6);
  // Hitching rail for the town horse beside the gate road.
  for (const x of [4.6, 8.4]) box("#5b4030", [0.16, 1.1, 0.16], [x, 0.55, 31.4]);
  box("#6a4c36", [4.2, 0.12, 0.12], [6.5, 1.0, 31.4]);
  box("#7d6a48", [1.2, 0.3, 0.6], [9.6, 0.15, 30.4]);
  solid(6.5, 31.4, 4, 0.2, 0, 1.1);
  // Market stalls with striped awnings on the east green.
  for (const [x, z, a, b] of [[7.6, 4.6, "#a8392f", "#efe6d0"], [7.6, -4.5, "#3f5f8a", "#e9d9a8"]] as const) {
    box("#7a5a3e", [2.4, 0.9, 1.2], [x, 0.45, z]);
    box("#9c7a52", [2.5, 0.08, 1.3], [x, 0.92, z]);
    for (let i = 0; i < 5; i++) mesh(sphereGeometry, ["#d7b84f", "#c0603d", "#8fb35a", "#e3c16f", "#b2553e"][i], [0.2, 0.18, 0.2], [x - 0.9 + i * 0.45, 1.05, z + 0.2]);
    for (const dx of [-1.15, 1.15]) for (const dz of [-0.55, 0.55]) box("#5b4030", [0.1, 2.3, 0.1], [x + dx, 1.15, z + dz]);
    for (let i = 0; i < 6; i++) { const stripe = box(i % 2 ? b : a, [0.42, 0.06, 1.6], [x - 1.05 + i * 0.42, 2.35, z + 0.15]); stripe.rotation.x = -0.22; }
    solid(x, z, 2.5, 1.3, 0, 1.4);
  }
  // A stone well with a little roof on the east green.
  mesh(cylinderGeometry, "#a59d8b", [1.1, 0.9, 1.1], [14, 0.45, 8]);
  mesh(cylinderGeometry, "#2f5a62", [0.9, 0.05, 0.9], [14, 0.86, 8]);
  for (const dx of [-0.95, 0.95]) box("#6b5440", [0.14, 2.3, 0.14], [14 + dx, 1.6, 8]);
  for (const sign of [-1, 1]) { const p = box("#8f5c46", [1.35, 0.1, 2.1], [14 + sign * 0.6, 2.85, 8]); p.rotation.z = -sign * 0.55; }
  solid(14, 8, 2.4, 2.4, 0, 2.5);
  // Low hedges and a picket fence frame the riverbank greens.
  for (const [z, len] of [[10.5, 4.5], [24, 6]] as const) {
    box("#5f8a48", [0.7, 0.75, len], [21.9, 0.38, z]); solid(21.9, z, 0.7, len, 0, 0.8);
  }
  for (let i = 0; i < 16; i++) box("#e9e1cf", [0.12, 0.8, 0.08], [-6.8, 0.4, -4 - i * 0.6]);
  for (const y of [0.3, 0.62]) box("#e9e1cf", [0.06, 0.07, 9.6], [-6.8, y, -8.5]);
  solid(-6.8, -8.5, 0.2, 9.6, 0, 0.9);
  box("#80674b", [0.14, 2, 0.14], [4, 1, 22]); box("#b9996b", [2.4, 1.15, 0.16], [4, 1.8, 22]); solid(4, 22, 0.5, 0.5, 0, 2.4);
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas"); canvas.width = 512; canvas.height = 256;
    const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#b9996b"; ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = "#80674b"; ctx.lineWidth = 10; ctx.strokeRect(14, 14, 484, 228);
    ctx.textAlign = "center"; ctx.fillStyle = "#4f513f"; ctx.font = 'bold 61px "Microsoft YaHei", sans-serif'; ctx.fillText("河湾 · 叠城", 256, 110);
    ctx.font = '26px "Microsoft YaHei", sans-serif'; ctx.fillText("西侧楼梯 ↑ 五层桥巷", 256, 185);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.08), new THREE.MeshStandardMaterial({ map: texture, roughness: 1 })); label.position.set(4, 1.8, 22.09); group.add(label);
  }
  const clouds = new THREE.Group(); group.add(clouds);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) mesh(sphereGeometry, "#f5f1e5", [4 + j, 1.1, 2.2], [-20 + i * 13 + j * 3, 36 + i % 2 * 3, -24 + i * 12], clouds);
  clouds.traverse(node => { node.castShadow = false; });
  group.userData.feudalworldBuildings = housePlots;
  group.userData.feudalworldResidentHomes = residentHomes;
  group.userData.feudalworldMountainRoute = ascent;
  group.userData.feudalworldSpiralRoute = spiral;
  group.userData.feudalworldUpperRoutes = upperRoutes;
  group.userData.feudalworldStreetRoutes = streetRoutes;
  group.userData.feudalworldStairFlights = stairFlights;
  group.userData.feudalworldLevels = VILLAGE_LEVELS;
  group.userData.feudalworldFootprint = { width: 68, depth: 72, area: 68 * 72, previousArea: 138 * 120 };
  group.userData.feudalworldMap = { lanes, bridges, river: { minX: 24, maxX: 30, minZ: -32, maxZ: 32 } };
  // Batch stationary geometry by material: decorative details do not each require a draw call.
  group.updateMatrixWorld(true);
  const inverseRoot = group.matrixWorld.clone().invert();
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const staticMeshes: THREE.Mesh[] = [];
  group.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || water.includes(node) || node.parent === clouds) return;
    const geometry = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone();
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverseRoot, node.matrixWorld));
    const mat = node.material as THREE.Material;
    const list = batches.get(mat) ?? [];list.push(geometry);batches.set(mat, list);staticMeshes.push(node);
  });
  staticMeshes.forEach((item) => item.removeFromParent());
  for (const [mat, geometries] of batches) {
    const geometry = mergeGeometries(geometries, false);
    geometries.forEach((item) => item.dispose());
    if (!geometry) throw new Error("Village geometry could not be batched");
    const item = new THREE.Mesh(geometry, mat);item.castShadow = true;item.receiveShadow = true;group.add(item);
  }
  // Scenery uses instancing / vertex colours, so it joins after static batching.
  const landscape = createLandscape(box, (color, size, pos, parent) => mesh(cylinderGeometry, color, size, pos, parent));
  const scenery = new THREE.Group(); scenery.name = "Riverbend scenery";
  scenery.add(landscape.terrain, landscape.trees, landscape.hills); group.add(scenery);
  // Trees and the windmill block walking inside the expanded playable area.
  const forestItems = (landscape.trees.userData.feudalTrees ?? {}) as Record<string, { x: number; y: number; z: number; scale: number }[]>;
  for (const items of Object.values(forestItems)) for (const tree of items) {
    if (Math.abs(tree.x) > VILLAGE_PLAY_BOUNDS.maxX || Math.abs(tree.z) > VILLAGE_PLAY_BOUNDS.maxZ) continue;
    solid(tree.x, tree.z, 0.55, 0.55, tree.y - 0.4, tree.y + tree.scale * 4.5);
  }
  const windmillY = terrainHeight(-48, 78);
  solid(-48, 78, 4.5, 4.5, windmillY - 0.5, windmillY + 9);
  landscape.river.material.userData.fwSurface = 6; water.push(landscape.river); group.add(landscape.river);
  const random = seededRandom(7);
  const treeItems = { round: [], pine: [], birch: [] } as Record<"round" | "pine" | "birch", Parameters<typeof instancedTrees>[1]>;
  const leaf = { round: ["#6f9a4e", "#7fa356", "#94ad5a"], pine: ["#3f6a45", "#4b7449"], birch: ["#9fbf5e", "#b6c867"] };
  for (const [x, z, kind] of townTrees) treeItems[kind].push({ x, y: 0, z, yaw: random() * 6.28, scale: 1.25 + random() * 0.35, color: new THREE.Color(leaf[kind][Math.floor(random() * leaf[kind].length)]) });
  for (const kind of ["round", "pine", "birch"] as const) scenery.add(instancedTrees(kind, treeItems[kind], true));
  const nearSegment = (x: number, z: number, a: number[], b: number[], r: number) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < r;
  };
  const groundLanes = lanes.filter(item => item.height === 0);
  scenery.add(scatterGroundDetail((x, z, r) => {
    if (x > 23 && x < 31) return false; // River and its stone banks.
    if (Math.hypot(x, z - 1) < 4.4 + r || Math.abs(x) > 33.2 || Math.abs(z) > 35.2) return false;
    if (groundLanes.some(item => item.points.some((p, i) => i > 0 && nearSegment(x, z, item.points[i - 1], p, item.width / 2 + 0.35 + r)))) return false;
    if (housePlots.some(home => home.height === 0 && Math.abs(x - home.x) < home.width / 2 + 0.8 + r && Math.abs(z - home.z) < home.depth / 2 + 0.8 + r)) return false;
    if (stairFlights.some(f => f.from.height === 0 && Math.abs(x - f.from.x) < 1.6 && (z - f.from.z) * (z - f.to.z) < 0)) return false;
    return !colliders.some(c => x * WORLD_SCALE + r * WORLD_SCALE > c.minX && x * WORLD_SCALE - r * WORLD_SCALE < c.maxX
      && z * WORLD_SCALE + r * WORLD_SCALE > c.minZ && z * WORLD_SCALE - r * WORLD_SCALE < c.maxZ && (c.minY ?? 0) < 1);
  }, 11));
  const liveGeometry = new Set<THREE.BufferGeometry>();
  group.traverse((node) => { if (node instanceof THREE.Mesh) liveGeometry.add(node.geometry); });
  new Set(staticMeshes.map((item) => item.geometry)).forEach((geometry) => { if (!liveGeometry.has(geometry)) geometry.dispose(); });
  group.userData.feudalworldCollision = collision;
  group.userData.feudalworldMapBounds = townBounds;
  group.userData.feudalworldBuiltin = true;
  group.userData.feudalworldSpawn = VILLAGE_SPAWN;
  group.userData.feudalworldHorse = { x: VILLAGE_HORSE.x * WORLD_SCALE, z: VILLAGE_HORSE.z * WORLD_SCALE, yaw: VILLAGE_HORSE.yaw };
  group.userData.feudalworldCar = { x: VILLAGE_CAR.x * WORLD_SCALE, z: VILLAGE_CAR.z * WORLD_SCALE, yaw: VILLAGE_CAR.yaw, collider: carCollider };
  group.updateMatrixWorld(true);
  return { group, collision, water, clouds };
}

/** Small original character for the shareable build, without packaging third-party character assets. */
export function createVillagePlayer() {
  const root = new THREE.Group();
  const material = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  const cloth = material("#326b76"), pants = material("#3d4d53"), skin = material("#e6bd97"), leather = material("#86684f");
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const part = (size: number[], pos: number[], mat: THREE.Material, parent = root) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.scale.set(size[0], size[1], size[2]); mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  };
  part([0.5, 0.62, 0.32], [0, 0.96, 0], cloth);
  part([0.36, 0.38, 0.34], [0, 1.47, 0], skin);
  // Shape the cap around the crown so it does not intersect the face/head block.
  part([0.4, 0.1, 0.36], [0, 1.71, -0.025], leather);
  part([0.28, 0.06, 0.05], [0, 1.5, 0.18], pants);
  part([0.38, 0.42, 0.18], [0, 1.02, -0.25], leather);
  const arms: THREE.Group[] = [], legs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();arm.position.set(side * 0.36, 1.22, 0);root.add(arm);
    // MMD-compatible joint names let the full viewer use the same locomotion controller.
    const prefix = side < 0 ? "左" : "右";
    arm.name = `${prefix}腕`; arm.userData.limb = true;
    part([0.16, 0.47, 0.18], [0, -0.21, 0], cloth, arm);part([0.14, 0.15, 0.15], [0, -0.49, 0], skin, arm);arms.push(arm);
    const leg = new THREE.Group();leg.position.set(side * 0.14, 0.68, 0);root.add(leg);
    leg.name = `${prefix}足`; leg.userData.limb = true;
    part([0.2, 0.28, 0.22], [0, -0.14, 0], pants, leg);
    const knee = new THREE.Group(); knee.name = `${prefix}ひざ`; knee.userData.limb = true;
    knee.position.y = -0.3; leg.add(knee);
    part([0.18, 0.24, 0.2], [0, -0.12, 0], pants, knee);
    part([0.22, 0.13, 0.34], [0, -0.3, 0.05], leather, knee);legs.push(leg);
  }
  root.scale.setScalar(WORLD_SCALE);
  root.position.set(VILLAGE_SPAWN.x, 0, VILLAGE_SPAWN.z);
  root.rotation.y = Math.PI;
  return { root, arms, legs };
}
