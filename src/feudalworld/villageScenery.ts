import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createWorldMaterial } from "./worldMaterials";

/**
 * Procedural landscape around the compact village: mountains to the north, wooded hills
 * east/west, farmland to the south and the river continuing through a valley. Everything
 * lives outside the walkable footprint, so collision and quest routes are unaffected.
 * Coordinates are village units (the parent group applies WORLD_SCALE).
 */
const HALF_X = 34, HALF_Z = 36;
const STEP = 4;
const EXTENT_X = 330, EXTENT_Z = 332; // Grid lines land exactly on the footprint edges.

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function hash(x: number, z: number) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function fbm(x: number, z: number, octaves = 4) {
  let sum = 0, amp = 0.5, total = 0;
  for (let i = 0; i < octaves; i++) { sum += noise(x, z) * amp; total += amp; x = x * 2.03 + 17.1; z = z * 2.03 - 9.3; amp *= 0.5; }
  return sum / total;
}
export function seededRandom(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const outside = (x: number, z: number) => Math.hypot(Math.max(Math.abs(x) - HALF_X, 0), Math.max(Math.abs(z) - HALF_Z, 0));
/** The town river (x = 27) meanders away north and south once it leaves the walls. */
export function riverCenter(z: number) {
  const t = Math.max(Math.abs(z) - HALF_Z, 0);
  return 27 + Math.sin(t * 0.035) * 14 * smooth(0, 60, t) * (z < 0 ? 1 : -1);
}
/** The south road continues the town gate lane (x = 0) into the farmland. */
const roadCenter = (z: number) => Math.sin(Math.max(z - HALF_Z, 0) * 0.025) * 12;
const riverWeight = (x: number, z: number) => Math.abs(z) < HALF_Z - 1 ? 0 : 1 - smooth(5, 17, Math.abs(x - riverCenter(z)));
const roadWeight = (x: number, z: number) => z < HALF_Z ? 0 : 1 - smooth(2.5, 6, Math.abs(x - roadCenter(z)));
const fieldWeight = (x: number, z: number) => smooth(42, 52, z) * (1 - smooth(130, 170, outside(x, z))) * smooth(-120, -95, x);

export function terrainHeight(x: number, z: number) {
  const d = outside(x, z);
  if (d <= 0) return Math.abs(x) < HALF_X && Math.abs(z) < HALF_Z ? -0.6 : -0.04;
  const n = fbm(x * 0.018, z * 0.018, 4);
  const ridge = 1 - Math.abs(fbm(x * 0.009 + 11, z * 0.009 - 7, 4) * 2 - 1);
  const north = smooth(HALF_Z, 130, -z), south = smooth(HALF_Z, 90, z);
  const west = smooth(HALF_X, 100, -x), east = smooth(HALF_X, 100, x);
  let amp = 3 + 12 * n;
  amp += north * (18 + 46 * ridge * ridge) * smooth(20, 170, d);
  amp += west * 16 * n + east * 22 * ridge;
  amp *= 1 - 0.85 * south * (1 - smooth(110, 190, d));
  let h = amp * smooth(0, 28, d) + (n - 0.5) * 1.4 * smooth(0, 10, d);
  h += smooth(150, 320, d) * (35 + 60 * ridge);
  const field = fieldWeight(x, z);
  h = h * (1 - 0.8 * field) + field * (0.6 + n * 1.5);
  const road = roadWeight(x, z);
  h = h * (1 - 0.7 * road) + road * 0.15 * h;
  const river = riverWeight(x, z);
  h = h * (1 - river) - 1.6 * river;
  return -0.04 + (h + 0.04) * smooth(0, 3, d);
}

function terrainColor(x: number, z: number, h: number, ny: number, out: THREE.Color) {
  const n = fbm(x * 0.05 + 3, z * 0.05 - 5, 3), dry = smooth(0.62, 0.75, fbm(x * 0.02 - 40, z * 0.02 + 8, 3));
  out.set("#7c9a5a").lerp(tmp.set("#9db56c"), n).lerp(tmp.set("#b4ab6c"), dry * 0.7);
  const field = fieldWeight(x, z) * (1 - roadWeight(x, z));
  if (field > 0.5 && h < 4) {
    const strip = Math.floor((x * 0.9 + z * 0.3 + 400) / 9) + Math.floor((z + 400) / 26) * 7;
    out.set(["#c9b35c", "#8fae58", "#a37f55", "#bcc26b", "#d4bf6e", "#7fa04f"][Math.floor(hash(strip, 3.7) * 6)]);
    out.multiplyScalar(0.94 + 0.08 * Math.sin((x * 0.9 + z * 0.3) * 2.2));
  }
  const forest = smooth(0.48, 0.6, forestNoise(x, z)) * smooth(6, 14, outside(x, z));
  out.lerp(tmp.set("#5d7d47"), forest * 0.55);
  out.lerp(tmp.set("#c6b78f"), smooth(0.25, 0.7, riverWeight(x, z)));
  out.lerp(tmp.set("#b59a72"), smooth(0.4, 0.8, roadWeight(x, z)));
  const rock = smooth(0.86, 0.66, ny) + smooth(42, 60, h) * 0.8;
  out.lerp(tmp.set(hash(Math.floor(h / 3), 1.3) > 0.5 ? "#8b8478" : "#7d766c"), Math.min(1, rock));
  out.lerp(tmp.set("#f2f4f6"), smooth(62, 82, h + n * 10) * smooth(0.55, 0.78, ny));
  return out;
}
const tmp = new THREE.Color();
const forestNoise = (x: number, z: number) => fbm(x * 0.012 + 50, z * 0.012 + 20, 3);

function slopeY(x: number, z: number) {
  const e = 1.5;
  const dx = terrainHeight(x + e, z) - terrainHeight(x - e, z), dz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return 2 * e / Math.hypot(dx, 2 * e, dz);
}

function terrainMesh() {
  const cols = EXTENT_X * 2 / STEP + 1, rows = EXTENT_Z * 2 / STEP + 1;
  const position = new Float32Array(cols * rows * 3);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = -EXTENT_X + c * STEP, z = -EXTENT_Z + r * STEP, i = (r * cols + c) * 3;
    position[i] = x; position[i + 1] = terrainHeight(x, z); position[i + 2] = z;
  }
  const index: number[] = [];
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
    // Skip quads fully hidden under the town slab.
    const x = -EXTENT_X + c * STEP, z = -EXTENT_Z + r * STEP;
    if (x >= -HALF_X && x + STEP <= HALF_X && z >= -HALF_Z && z + STEP <= HALF_Z) continue;
    index.push(a, d, b, b, d, e);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal"), colors = new Float32Array(position.length), color = new THREE.Color();
  for (let i = 0; i < cols * rows; i++) {
    terrainColor(position[i * 3], position[i * 3 + 2], position[i * 3 + 1], normal.getY(i), color);
    colors.set([color.r, color.g, color.b], i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const material = createWorldMaterial("#ffffff", "terrain");
  material.vertexColors = true;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Riverbend landscape";
  mesh.receiveShadow = true;
  return mesh;
}

/** Water ribbon following the river valley outside the walls. */
function riverRibbon() {
  const position: number[] = [], index: number[] = [];
  for (const sign of [-1, 1]) {
    const base = position.length / 3;
    for (let i = 0; i <= 80; i++) {
      const z = sign * (HALF_Z - 0.4 + i * 3.6), x = riverCenter(z), width = 3 + smooth(0, 120, i * 3.6) * 2.5;
      const dz = 1.8, slope = (riverCenter(z + dz) - riverCenter(z - dz)) / (2 * dz);
      const nx = 1 / Math.hypot(1, slope), nz = -slope * nx;
      position.push(x - nx * width, -0.015, z - nz * width, x + nx * width, -0.015, z + nz * width);
      if (i) { const a = base + (i - 1) * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index); geometry.computeVertexNormals();
  // Winding differs per side; render both faces so the ribbon never disappears.
  const mat = createWorldMaterial("#389da8", "water"); mat.side = THREE.DoubleSide;
  return new THREE.Mesh(geometry, mat);
}

type TreeKind = "pine" | "round" | "birch";
/** Merged low-poly tree parts (trunk, crown) used by instanced forests and town trees. */
export function treeGeometry(kind: TreeKind) {
  const trunk = new THREE.CylinderGeometry(kind === "birch" ? 0.07 : 0.1, kind === "birch" ? 0.11 : 0.17, 1.6, 6).translate(0, 0.8, 0);
  const crownParts: THREE.BufferGeometry[] = [];
  if (kind === "pine") {
    for (let i = 0; i < 4; i++) crownParts.push(new THREE.ConeGeometry(1.05 - i * 0.22, 1.25, 7).translate(0, 1.4 + i * 0.62, 0));
  } else {
    const blobs = kind === "birch" ? [[0, 2.3, 0, 0.7], [0.3, 2.9, 0.1, 0.5], [-0.25, 2.7, -0.2, 0.55]] : [[0, 2.1, 0, 1.0], [0.55, 2.4, 0.2, 0.7], [-0.5, 2.5, -0.15, 0.75], [0.05, 2.9, -0.3, 0.65]];
    for (const [x, y, z, r] of blobs) crownParts.push(new THREE.IcosahedronGeometry(r, 1).scale(1, 0.85, 1).translate(x, y, z));
  }
  const crown = mergeGeometries(crownParts.map(part => part.index ? part.toNonIndexed() : part))!;
  crownParts.forEach(part => part.dispose());
  return { trunk, crown };
}

const noRaycast = () => { /* Decorative scenery never blocks the third-person camera. */ };
type Instance = { x: number; y: number; z: number; scale: number; yaw: number; color: THREE.Color };
/** Two instanced meshes (trunk + crown) per kind, sharing per-instance matrices. */
export function instancedTrees(kind: TreeKind, items: Instance[], castShadow: boolean) {
  const group = new THREE.Group();
  if (!items.length) return group;
  const { trunk, crown } = treeGeometry(kind);
  const trunkMesh = new THREE.InstancedMesh(trunk, createWorldMaterial(kind === "birch" ? "#ddd8c8" : "#6e5640", kind === "birch" ? "plain" : "wood"), items.length);
  const crownMesh = new THREE.InstancedMesh(crown, createWorldMaterial("#ffffff", "leaf"), items.length);
  const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  items.forEach((item, i) => {
    matrix.compose(new THREE.Vector3(item.x, item.y, item.z), quaternion.setFromAxisAngle(up, item.yaw), new THREE.Vector3(item.scale, item.scale * (0.9 + (i % 5) * 0.05), item.scale));
    trunkMesh.setMatrixAt(i, matrix); crownMesh.setMatrixAt(i, matrix); crownMesh.setColorAt(i, item.color);
  });
  for (const mesh of [trunkMesh, crownMesh]) {
    mesh.castShadow = castShadow; mesh.receiveShadow = true; mesh.raycast = noRaycast;
    mesh.computeBoundingSphere(); group.add(mesh);
  }
  return group;
}

const leafColors: Record<TreeKind, string[]> = {
  pine: ["#3f6a45", "#4b7449", "#365e40", "#527a4c"],
  round: ["#6f9a4e", "#7fa356", "#5d8a47", "#94ad5a", "#b5a14f"],
  birch: ["#9fbf5e", "#b6c867", "#8fb35a", "#d1b55a"],
};

function forest(random: () => number) {
  const items: Record<TreeKind, Instance[]> = { pine: [], round: [], birch: [] };
  for (let attempt = 0; attempt < 9000 && items.pine.length + items.round.length + items.birch.length < 1100; attempt++) {
    const x = (random() * 2 - 1) * (EXTENT_X - 8), z = (random() * 2 - 1) * (EXTENT_Z - 8);
    const d = outside(x, z);
    if (d < 5 || d > 240) continue;
    const density = smooth(0.42, 0.58, forestNoise(x, z)) * 0.9 + 0.06;
    if (random() > density) continue;
    if (riverWeight(x, z) > 0.05 || roadWeight(x, z) > 0.05 || (fieldWeight(x, z) > 0.3 && random() > 0.04)) continue;
    const h = terrainHeight(x, z), ny = slopeY(x, z);
    if (ny < 0.72 || h > 58 + random() * 10) continue;
    const kind: TreeKind = h > 22 || random() < 0.25 ? "pine" : random() < 0.22 ? "birch" : "round";
    const palette = leafColors[kind];
    items[kind].push({ x, y: h - 0.1, z, yaw: random() * Math.PI * 2, scale: (kind === "pine" ? 1.8 : 1.5) + random() * 1.4,
      color: new THREE.Color(palette[Math.floor(random() * palette.length)]) });
  }
  const group = new THREE.Group(); group.name = "Riverbend forests";
  // Positions stay available so the walkable area can put trunk colliders on the trees.
  group.userData.feudalTrees = items;
  for (const kind of ["pine", "round", "birch"] as const) group.add(instancedTrees(kind, items[kind], false));
  return group;
}

/** Simple landmarks on the hills: a windmill over the farmland and a watchtower in the north. */
function landmarks(box: (color: string, size: number[], pos: number[], parent?: THREE.Object3D) => THREE.Mesh, cylinder: (color: string, size: number[], pos: number[], parent?: THREE.Object3D) => THREE.Mesh) {
  const group = new THREE.Group(); group.name = "Riverbend hill landmarks";
  const mill = new THREE.Group(); const mx = -48, mz = 78; mill.position.set(mx, terrainHeight(mx, mz) - 0.3, mz); mill.rotation.y = 0.5; group.add(mill);
  cylinder("#e4d9bf", [2.2, 7, 2.2], [0, 3.5, 0], mill);
  const cap = cylinder("#8f5c46", [2.5, 1.6, 2.5], [0, 7.6, 0], mill); cap.scale.set(2.5, 1.6, 2.5);
  box("#6b5440", [0.9, 1.7, 0.2], [0, 0.85, 2.15], mill);
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Group(); blade.position.set(0, 7.2, 2.5); blade.rotation.z = i * Math.PI / 2 + 0.3; mill.add(blade);
    box("#6e5844", [0.18, 5.2, 0.12], [0, 2.6, 0], blade);
    box("#efe6d0", [1.2, 4, 0.06], [0.68, 3, 0], blade);
  }
  const tower = new THREE.Group(); const tx = -22, tz = -96; tower.position.set(tx, terrainHeight(tx, tz) - 0.5, tz); group.add(tower);
  box("#a49c8a", [5, 12, 5], [0, 6, 0], tower);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    const angle = i * Math.PI / 2, off = (j - 1) * 1.8;
    box("#a49c8a", [1, 1.1, 1], [Math.sin(angle) * 2.6 + Math.cos(angle) * off, 12.5, Math.cos(angle) * 2.6 - Math.sin(angle) * off], tower);
  }
  box("#3d3a35", [0.9, 1.8, 0.1], [0, 8.5, 2.55], tower);
  box("#8f5c46", [0.12, 3, 0.12], [0, 14.5, 0], tower);
  box("#c64a3d", [1.5, 0.9, 0.05], [0.78, 15.4, 0], tower);
  return group;
}

export function createLandscape(box: (color: string, size: number[], pos: number[], parent?: THREE.Object3D) => THREE.Mesh, cylinder: (color: string, size: number[], pos: number[], parent?: THREE.Object3D) => THREE.Mesh) {
  const random = seededRandom(20261105);
  const terrain = terrainMesh(); terrain.raycast = noRaycast;
  const river = riverRibbon(); river.name = "Riverbend valley river"; river.raycast = noRaycast;
  const trees = forest(random);
  const hills = landmarks(box, cylinder);
  hills.traverse(node => { if (node instanceof THREE.Mesh) { node.castShadow = false; node.raycast = noRaycast; } });
  return { terrain, river, trees, hills };
}

/** Scatter instanced ground detail (grass tufts, flowers, pebbles) wherever `free` allows. */
export function scatterGroundDetail(free: (x: number, z: number, radius: number) => boolean, seed: number) {
  const random = seededRandom(seed);
  const group = new THREE.Group(); group.name = "Riverbend ground detail";
  const place = (count: number, radius: number, attempts: number) => {
    const points: { x: number; z: number; r: number }[] = [];
    for (let i = 0; i < attempts && points.length < count; i++) {
      const x = (random() * 2 - 1) * (HALF_X - 1), z = (random() * 2 - 1) * (HALF_Z - 1);
      // Cluster detail into natural patches rather than an even sprinkle.
      if (fbm(x * 0.12 + seed, z * 0.12, 2) < 0.42 || !free(x, z, radius)) continue;
      points.push({ x, z, r: random() });
    }
    return points;
  };
  const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, points: { x: number; z: number; r: number }[], size: (r: number) => number, colors?: string[], y = 0) => {
    if (!points.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material, points.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    points.forEach((p, i) => {
      const s = size(p.r);
      m.compose(new THREE.Vector3(p.x, y, p.z), q.setFromAxisAngle(up, p.r * 40), new THREE.Vector3(s, s * (0.8 + p.r * 0.5), s));
      mesh.setMatrixAt(i, m);
      if (colors) mesh.setColorAt(i, new THREE.Color(colors[Math.floor(p.r * 997) % colors.length]));
    });
    mesh.raycast = noRaycast; mesh.receiveShadow = true; group.add(mesh);
    return mesh;
  };
  // Tufts: three crossed blades.
  const blades = mergeGeometries([0, 1, 2].map(i => new THREE.ConeGeometry(0.07, 0.42, 3).translate(0.08 * Math.cos(i * 2.1), 0.2, 0.08 * Math.sin(i * 2.1)).rotateY(i).toNonIndexed()))!;
  instanced(blades, createWorldMaterial("#ffffff", "leaf"), place(1800, 0.2, 14000), r => 0.8 + r * 0.9, ["#7fa356", "#6c9549", "#93b062", "#a7b569"]);
  const flower = mergeGeometries([new THREE.CylinderGeometry(0.015, 0.015, 0.32, 3).translate(0, 0.16, 0).toNonIndexed(), new THREE.IcosahedronGeometry(0.075, 0).translate(0, 0.34, 0).toNonIndexed()])!;
  instanced(flower, createWorldMaterial("#ffffff", "plain"), place(520, 0.15, 9000), r => 0.9 + r * 0.6, ["#f2d35b", "#e86f6a", "#f4f0e6", "#b48ad6", "#f39a4f", "#7aa6e0"]);
  const pebble = new THREE.IcosahedronGeometry(0.22, 0);
  const rocks = instanced(pebble, createWorldMaterial("#ffffff", "plain"), place(160, 0.3, 6000), r => 0.5 + r * 1.3, ["#c9c2b4", "#b5ad9f", "#d6cfbf"], 0.02);
  if (rocks) rocks.castShadow = true;
  return group;
}
