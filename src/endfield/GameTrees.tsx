import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { geometryFromObj } from "./objMesh";

const STEP = 25;
const TREE_GRID = 16;
const GRASS_GRID = 4;
const MAX_TREE = 400;
const MAX_PEAR = 280;
const MAX_GRASS = 1200;
const SLOPE_TREE = 14;
const SLOPE_GRASS = 10;
const SCALE_JITTER = 0.1;

type HeightField = {
  originX: number;
  originZ: number;
  minX: number;
  minZ: number;
  cols: number;
  rows: number;
  height: Float32Array;
};

type VariantMesh = { mesh: THREE.InstancedMesh; capacity: number };

function findTerrain(stage: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  stage.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && mesh.userData.kind === "terrain") found = mesh;
  });
  return found;
}

function buildField(mesh: THREE.Mesh): HeightField | null {
  const position = mesh.geometry.getAttribute("position");
  if (!position || position.count < 4) return null;
  const originX = position.getX(0);
  const originZ = position.getZ(0);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const gx = new Int32Array(position.count);
  const gz = new Int32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    gx[i] = Math.round((position.getX(i) - originX) / STEP);
    gz[i] = Math.round((position.getZ(i) - originZ) / STEP);
    if (gx[i] < minX) minX = gx[i];
    if (gx[i] > maxX) maxX = gx[i];
    if (gz[i] < minZ) minZ = gz[i];
    if (gz[i] > maxZ) maxZ = gz[i];
  }
  const cols = maxX - minX + 1;
  const rows = maxZ - minZ + 1;
  if (cols < 2 || rows < 2 || cols * rows > 2_000_000) return null;
  const height = new Float32Array(cols * rows);
  height.fill(Number.NaN);
  for (let i = 0; i < position.count; i++) {
    height[(gz[i] - minZ) * cols + (gx[i] - minX)] = position.getY(i);
  }
  return { originX, originZ, minX, minZ, cols, rows, height };
}

function heightAt(field: HeightField, gx: number, gz: number): number {
  const x = gx - field.minX;
  const z = gz - field.minZ;
  if (x < 0 || z < 0 || x >= field.cols || z >= field.rows) return Number.NaN;
  return field.height[z * field.cols + x];
}

function sample(field: HeightField, x: number, z: number): { y: number; slope: number } | null {
  const gx = (x - field.originX) / STEP;
  const gz = (z - field.originZ) / STEP;
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  const fx = gx - x0;
  const fz = gz - z0;
  const h00 = heightAt(field, x0, z0);
  const h10 = heightAt(field, x0 + 1, z0);
  const h01 = heightAt(field, x0, z0 + 1);
  const h11 = heightAt(field, x0 + 1, z0 + 1);
  if ([h00, h10, h01, h11].some((value) => Number.isNaN(value))) return null;
  const y = (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
  const slope = Math.max(Math.abs(h10 - h00), Math.abs(h01 - h00), Math.abs(h11 - h00));
  return { y, slope };
}

function hash01(x: number, z: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, z: number): number {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const fade = (t: number) => t * t * (3 - 2 * t);
  const ux = fade(fx);
  const uz = fade(fz);
  return (
    hash01(x0, z0) * (1 - ux) * (1 - uz) +
    hash01(x0 + 1, z0) * ux * (1 - uz) +
    hash01(x0, z0 + 1) * (1 - ux) * uz +
    hash01(x0 + 1, z0 + 1) * ux * uz
  );
}

async function loadRawObj(url: string): Promise<THREE.BufferGeometry> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`植被下载失败：${url}`);
  return geometryFromObj(await res.text(), { recenter: false });
}

/** 树干/树叶拆开后必须共用同一平移，否则对不齐。 */
function groundPair(a: THREE.BufferGeometry, b: THREE.BufferGeometry) {
  a.computeBoundingBox();
  b.computeBoundingBox();
  const box = new THREE.Box3().union(a.boundingBox ?? new THREE.Box3()).union(b.boundingBox ?? new THREE.Box3());
  const midX = (box.min.x + box.max.x) / 2;
  const midZ = (box.min.z + box.max.z) / 2;
  const dy = -box.min.y;
  a.translate(-midX, dy, -midZ);
  b.translate(-midX, dy, -midZ);
}

async function loadAlbedo(url: string): Promise<THREE.Texture | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  const blobUrl = URL.createObjectURL(await res.blob());
  try {
    const texture = await new Promise<THREE.Texture>((resolve, reject) => {
      new THREE.TextureLoader().load(blobUrl, resolve, undefined, () => reject(new Error("贴图失败")));
    });
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = true;
    texture.anisotropy = 8;
    return texture;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

function makeInstanced(
  geometry: THREE.BufferGeometry,
  map: THREE.Texture | null,
  name: string,
  capacity: number,
  disposed: Array<THREE.Object3D | THREE.BufferGeometry | THREE.Material | THREE.Texture>,
  alphaTest = 0,
): VariantMesh {
  // 草/叶牌是竖立 billboard，Standard 顶光几乎照不到 → 黑剪影；用 Basic 直接出贴图色
  const material = map
    ? new THREE.MeshBasicMaterial({
        color: "#ffffff",
        map,
        side: THREE.DoubleSide,
        alphaTest: alphaTest > 0 ? alphaTest : 0,
        transparent: false,
        depthWrite: true,
      })
    : new THREE.MeshStandardMaterial({
        color: "#6f8f4e",
        roughness: 0.92,
        metalness: 0,
        side: THREE.DoubleSide,
      });
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.count = 0;
  disposed.push(mesh, geometry, material);
  // 贴图可能被多棵树共用，由调用方统一 dispose
  return { mesh, capacity };
}

function pickVariant(roll: number, weights: number[]): number {
  let edge = 0;
  for (let i = 0; i < weights.length; i++) {
    edge += weights[i];
    if (roll < edge) return i;
  }
  return weights.length - 1;
}

/** 多部件树：同一变换写到 trunk/leaf（或 trunk/flowers）上。 */
function plantPairedTrees(
  field: HeightField,
  pairs: Array<{ trunk: VariantMesh; crown: VariantMesh }>,
  opts: {
    grid: number;
    maxEach: number;
    slopeLimit: number;
    weights: number[];
    density: (gx: number, gz: number) => boolean;
    jitter: number;
    near?: { centerX: number; centerZ: number; count: number; radius0: number; radiusStep: number };
    crownScale?: number;
    crownY?: number;
  },
) {
  const counts = pairs.map(() => 0);
  const dummy = new THREE.Object3D();
  const crownExtra = opts.crownScale ?? 1;
  const crownY = opts.crownY ?? 0;

  const place = (x: number, z: number, yaw: number, scale: number, variant: number) => {
    if (counts[variant] >= opts.maxEach) return;
    const ground = sample(field, x, z);
    if (!ground || ground.slope > opts.slopeLimit) return;
    const pair = pairs[variant];
    const i = counts[variant];
    dummy.position.set(x, ground.y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    pair.trunk.mesh.setMatrixAt(i, dummy.matrix);
    dummy.position.set(x, ground.y + crownY * scale, z);
    dummy.scale.setScalar(scale * crownExtra);
    dummy.updateMatrix();
    pair.crown.mesh.setMatrixAt(i, dummy.matrix);
    counts[variant] = i + 1;
  };

  for (let gz = field.minZ; gz < field.minZ + field.rows; gz += opts.grid) {
    for (let gx = field.minX; gx < field.minX + field.cols; gx += opts.grid) {
      if (!opts.density(gx, gz)) continue;
      const roll = hash01(gx + 3, gz - 8);
      const variant = pickVariant(roll, opts.weights);
      if (counts[variant] >= opts.maxEach) continue;
      const x = field.originX + gx * STEP + (hash01(gx, gz) - 0.5) * opts.jitter;
      const z = field.originZ + gz * STEP + (hash01(gz, gx) - 0.5) * opts.jitter;
      const scale = 1 + (hash01(gx + 5, gz) - 0.5) * 2 * SCALE_JITTER;
      place(x, z, roll * Math.PI * 2, scale, variant);
    }
  }

  if (opts.near) {
    const { centerX, centerZ, count, radius0, radiusStep } = opts.near;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const radius = radius0 + (i % 5) * radiusStep;
      const variant = pickVariant(hash01(i + 21, i * 5), opts.weights);
      const scale = 1 + (hash01(i, 4) - 0.5) * 2 * SCALE_JITTER;
      place(centerX + Math.cos(angle) * radius, centerZ + Math.sin(angle) * radius, angle, scale, variant);
    }
  }

  for (let i = 0; i < pairs.length; i++) {
    pairs[i].trunk.mesh.count = counts[i];
    pairs[i].crown.mesh.count = counts[i];
    pairs[i].trunk.mesh.instanceMatrix.needsUpdate = true;
    pairs[i].crown.mesh.instanceMatrix.needsUpdate = true;
  }
}

function plantGrassVariants(
  field: HeightField,
  variants: VariantMesh[],
  centerX: number,
  centerZ: number,
) {
  const counts = variants.map(() => 0);
  const dummy = new THREE.Object3D();
  const weights = [0.34, 0.22, 0.22, 0.22];

  const place = (x: number, z: number, yaw: number, scale: number, variant: number) => {
    if (counts[variant] >= MAX_GRASS) return;
    const ground = sample(field, x, z);
    if (!ground || ground.slope > SLOPE_GRASS) return;
    dummy.position.set(x, ground.y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    variants[variant].mesh.setMatrixAt(counts[variant]++, dummy.matrix);
  };

  for (let i = 0; i < 200; i++) {
    const angle = (i / 200) * Math.PI * 2 + hash01(i, 2) * 0.3;
    const radius = 6 + (i % 18) * 11;
    place(
      centerX + Math.cos(angle) * radius,
      centerZ + Math.sin(angle) * radius,
      angle,
      1 + (hash01(i, 8) - 0.5) * 0.2,
      pickVariant(hash01(i, 15), weights),
    );
  }

  for (let gz = field.minZ; gz < field.minZ + field.rows; gz += GRASS_GRID) {
    for (let gx = field.minX; gx < field.minX + field.cols; gx += GRASS_GRID) {
      if (noise(gx / 10, gz / 10) < 0.36) continue;
      if (hash01(gx - 2, gz + 9) < 0.2) continue;
      const roll = hash01(gx + 11, gz - 3);
      place(
        field.originX + gx * STEP + (hash01(gx, gz) - 0.5) * 22,
        field.originZ + gz * STEP + (hash01(gz, gx) - 0.5) * 22,
        roll * Math.PI * 2,
        1 + (hash01(gx * 3, gz * 5) - 0.5) * 0.2,
        pickVariant(roll, weights),
      );
    }
  }

  for (let i = 0; i < variants.length; i++) {
    variants[i].mesh.count = counts[i];
    variants[i].mesh.instanceMatrix.needsUpdate = true;
  }
}

/** 武陵 map02 雪杉（树干+树叶）+ 梨花树（树干+花冠）+ 多种草。 */
export function GameTrees({ stage, sceneName }: { stage: THREE.Object3D; sceneName: string }) {
  const field = useMemo(() => {
    const terrain = findTerrain(stage);
    return terrain ? buildField(terrain) : null;
  }, [stage]);
  const started = useRef(false);

  useEffect(() => {
    if (!field || started.current) return;
    started.current = true;
    let cancelled = false;
    const disposed: Array<THREE.Object3D | THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];

    (async () => {
      const base = `/api/endfield/scenes/${encodeURIComponent(sceneName)}/vegetation`;
      const [
        cedarTrunk,
        cedarLeaf,
        cedarBTrunk,
        cedarBLeaf,
        pearTrunk,
        pearFlower,
        barkMap,
        cedarLeafMap,
        cedarBLeafMap,
        pearFlowerMap,
        grassCard,
        grassMaps,
      ] = await Promise.all([
        loadRawObj(`${base}/cedar_trunk.obj`),
        loadRawObj(`${base}/cedar_leaf.obj`),
        loadRawObj(`${base}/cedar_b_trunk.obj`),
        loadRawObj(`${base}/cedar_b_leaf.obj`),
        loadRawObj(`${base}/pear_trunk.obj`),
        loadRawObj(`${base}/pear_flower.obj`),
        loadAlbedo(`${base}/bark_D.png`),
        loadAlbedo(`${base}/cedar_leaf_D.png`),
        loadAlbedo(`${base}/cedar_b_leaf_D.png`),
        loadAlbedo(`${base}/pear_flower_D.png`),
        loadRawObj(`${base}/grass_card.obj`),
        Promise.all([
          loadAlbedo(`${base}/grass_a_D.png`),
          loadAlbedo(`${base}/grass_b_D.png`),
          loadAlbedo(`${base}/grass_c_D.png`),
          loadAlbedo(`${base}/grass_d_D.png`),
        ]),
      ]);
      if (cancelled) {
        for (const geo of [cedarTrunk, cedarLeaf, cedarBTrunk, cedarBLeaf, pearTrunk, pearFlower, grassCard]) {
          geo.dispose();
        }
        for (const map of [barkMap, cedarLeafMap, cedarBLeafMap, pearFlowerMap, ...grassMaps]) map?.dispose();
        return;
      }

      groundPair(cedarTrunk, cedarLeaf);
      groundPair(cedarBTrunk, cedarBLeaf);
      // 梨花：树干先拉到约 7m（与雪杉同量级），再贴皮；花冠用武陵梨花 atlas
      pearTrunk.scale(1, 7, 1);
      pearTrunk.computeBoundingBox();
      {
        const box = pearTrunk.boundingBox ?? new THREE.Box3();
        pearTrunk.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
      }
      pearFlower.computeBoundingBox();
      {
        const box = pearFlower.boundingBox ?? new THREE.Box3();
        pearFlower.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
      }
      grassCard.computeBoundingBox();
      {
        const box = grassCard.boundingBox ?? new THREE.Box3();
        grassCard.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
      }

      const cedarPairs = [
        {
          trunk: makeInstanced(cedarTrunk, barkMap, "cedar-a-trunk", MAX_TREE, disposed, 0),
          crown: makeInstanced(cedarLeaf, cedarLeafMap, "cedar-a-leaf", MAX_TREE, disposed, 0.3),
        },
        {
          trunk: makeInstanced(cedarBTrunk, barkMap, "cedar-b-trunk", MAX_TREE, disposed, 0),
          crown: makeInstanced(cedarBLeaf, cedarBLeafMap, "cedar-b-leaf", MAX_TREE, disposed, 0.3),
        },
      ];

      const pearPair = {
        trunk: makeInstanced(pearTrunk, barkMap, "pear-trunk", MAX_PEAR, disposed, 0),
        crown: makeInstanced(pearFlower, pearFlowerMap, "pear-flower", MAX_PEAR, disposed, 0.2),
      };

      const grasses = [0, 1, 2, 3].map((i) =>
        makeInstanced(
          i === 0 ? grassCard : grassCard.clone(),
          grassMaps[i],
          `grass-${i}`,
          MAX_GRASS,
          disposed,
          0.22,
        ),
      );

      stage.updateWorldMatrix(true, false);
      const feet = stage.worldToLocal(new THREE.Vector3(0, 0, 0));

      plantPairedTrees(field, cedarPairs, {
        grid: TREE_GRID,
        maxEach: MAX_TREE,
        slopeLimit: SLOPE_TREE,
        weights: [0.55, 0.45],
        jitter: 48,
        density: (gx, gz) => noise(gx / 16, gz / 16) >= 0.58,
        near: { centerX: feet.x, centerZ: feet.z, count: 16, radius0: 360, radiusStep: 150 },
      });

      plantPairedTrees(field, [pearPair], {
        grid: TREE_GRID,
        maxEach: MAX_PEAR,
        slopeLimit: SLOPE_TREE,
        weights: [1],
        jitter: 40,
        crownScale: 3.2,
        crownY: 5.2,
        density: (gx, gz) => {
          const n = noise(gx / 14 + 3.1, gz / 14 - 1.7);
          return n >= 0.5 && n < 0.78 && hash01(gx + 9, gz) > 0.4;
        },
        near: { centerX: feet.x, centerZ: feet.z, count: 20, radius0: 80, radiusStep: 55 },
      });

      plantGrassVariants(field, grasses, feet.x, feet.z);

      for (const map of [barkMap, cedarLeafMap, cedarBLeafMap, pearFlowerMap, ...grassMaps]) {
        if (map) disposed.push(map);
      }

      stage.add(
        ...cedarPairs.flatMap((p) => [p.trunk.mesh, p.crown.mesh]),
        pearPair.trunk.mesh,
        pearPair.crown.mesh,
        ...grasses.map((g) => g.mesh),
      );
    })().catch((err) => {
      console.warn("终末地植被加载失败", err);
    });

    return () => {
      cancelled = true;
      for (const item of disposed) {
        if ((item as THREE.Object3D).isObject3D) stage.remove(item as THREE.Object3D);
        const anyItem = item as THREE.BufferGeometry & THREE.Material & THREE.Texture & { dispose?: () => void };
        anyItem.dispose?.();
      }
      started.current = false;
    };
  }, [field, sceneName, stage]);

  return null;
}
