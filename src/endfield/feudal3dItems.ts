import * as THREE from "three";
import { geometryFromObj } from "./objMesh";

/** 物品栏一条。weapon=武器 obj；prop=models 里的物品网格（如龙泡泡）。 */
export type Feudal3dItem = {
  id: string;
  key: string;
  name: string;
  hasMesh: boolean;
  source?: "weapon" | "prop";
};

type SourceMesh = { qMm: number; minMm: number[]; pos: number[]; idx: number[] };

/** mm → 场景单位：MMD 角色身高约 20 units ≈ 1.6m，即 1 unit ≈ 8cm */
const MM_TO_UNIT = 1 / 8;

const geometryCache = new Map<string, THREE.BufferGeometry>();
const weaponMapCache = new Map<string, THREE.Texture | null>();

export async function fetchEndfieldWeapons(): Promise<Feudal3dItem[]> {
  const r = await fetch("/api/endfield/weapons");
  if (!r.ok) return [];
  const data = (await r.json()) as {
    weapons?: { name: string; file: string }[];
    props?: { name: string; file: string }[];
  };
  const weapons = (data.weapons ?? []).map((weapon) => ({
    id: `wpn-${weapon.file}`,
    key: weapon.file,
    name: weapon.name,
    hasMesh: true,
    source: "weapon" as const,
  }));
  const props = (data.props ?? []).map((prop) => ({
    id: `prop-${prop.file}`,
    key: prop.file,
    name: prop.name,
    hasMesh: true,
    source: "prop" as const,
  }));
  return [...props, ...weapons];
}

export async function loadWeaponGeometry(file: string): Promise<THREE.BufferGeometry> {
  const cached = geometryCache.get(`wpn:${file}`);
  if (cached) return cached;
  const r = await fetch(`/api/endfield/weapons/${encodeURIComponent(file)}`);
  if (!r.ok) throw new Error("武器网格加载失败");
  const geometry = geometryFromObj(await r.text());
  geometryCache.set(`wpn:${file}`, geometry);
  return geometry;
}

function modelFileUrl(file: string): string {
  return `/api/endfield/models/${file.split("/").map((part) => encodeURIComponent(part)).join("/")}`;
}

/** 人物目录之外的物品 obj（固有色是旁边的 `_D.png`）。 */
export async function loadPropGeometry(file: string): Promise<THREE.BufferGeometry> {
  const cached = geometryCache.get(`prop:${file}`);
  if (cached) return cached;
  const r = await fetch(modelFileUrl(file));
  if (!r.ok) throw new Error("物品网格加载失败");
  const geometry = geometryFromObj(await r.text());
  geometryCache.set(`prop:${file}`, geometry);
  return geometry;
}

export function loadPropMap(file: string): Promise<THREE.Texture | null> {
  const cacheKey = `prop-map:${file}`;
  if (weaponMapCache.has(cacheKey)) return Promise.resolve(weaponMapCache.get(cacheKey) ?? null);
  const url = modelFileUrl(file.replace(/\.obj$/i, "_D.png"));
  return new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        weaponMapCache.set(cacheKey, tex);
        resolve(tex);
      },
      undefined,
      () => {
        weaponMapCache.set(cacheKey, null);
        resolve(null);
      },
    );
  });
}
export function loadWeaponMap(file: string): Promise<THREE.Texture | null> {
  if (weaponMapCache.has(file)) return Promise.resolve(weaponMapCache.get(file) ?? null);
  const png = file.replace(/\.obj$/i, ".png");
  const url = `/api/endfield/weapons/${encodeURIComponent(png)}`;
  return new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.needsUpdate = true;
        weaponMapCache.set(file, tex);
        resolve(tex);
      },
      undefined,
      () => {
        weaponMapCache.set(file, null);
        resolve(null);
      },
    );
  });
}

export async function fetchFeudal3dItems(): Promise<{ items: Feudal3dItem[]; project: string }> {
  const r = await fetch("/api/endfield/feudal3d-items");
  if (!r.ok) throw new Error("物品清单接口失败");
  return (await r.json()) as { items: Feudal3dItem[]; project: string };
}

/** 物品栏缩略图。rev 用来在生成完成后强制重拉。 */
export function itemThumbnailUrl(item: Feudal3dItem, rev = 0): string {
  const query =
    item.source === "weapon"
      ? `weapon=${encodeURIComponent(item.key)}`
      : item.source === "prop"
        ? `prop=${encodeURIComponent(item.key)}`
        : `part=${encodeURIComponent(item.key)}`;
  return `/api/endfield/item-thumbnail?${query}&v=${rev}`;
}

/** 拉取并解码零件内嵌网格为 BufferGeometry（模块级缓存，同一零件只解析一次） */
export async function loadFeudal3dItemGeometry(key: string): Promise<THREE.BufferGeometry> {
  const cached = geometryCache.get(key);
  if (cached) return cached;
  const r = await fetch(`/api/endfield/feudal3d-item-mesh?part=${encodeURIComponent(key)}`);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "零件网格加载失败");
  const data = (await r.json()) as { name: string; mesh: SourceMesh };
  const geometry = decodeSourceMesh(data.mesh);
  geometryCache.set(key, geometry);
  return geometry;
}

/** f3d 量化网格 → 场景几何：mm→units、Z 朝上转 Y 朝上、落地在 y=0、XZ 居中原点 */
function decodeSourceMesh(mesh: SourceMesh): THREE.BufferGeometry {
  if (!(mesh.qMm > 0) || mesh.minMm.length !== 3 || mesh.pos.length % 3 || mesh.idx.length % 3) {
    throw new Error("零件网格格式无效");
  }
  const positions = new Float32Array(mesh.pos.length);
  for (let i = 0; i < mesh.pos.length; i++) {
    positions[i] = (mesh.pos[i] * mesh.qMm + mesh.minMm[i % 3]) * MM_TO_UNIT;
  }
  const indices = new Uint32Array(mesh.idx);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.rotateX(-Math.PI / 2); // STEP/Z-up → three/Y-up
  geometry.computeBoundingBox();
  const box = geometry.boundingBox ?? new THREE.Box3();
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  geometry.translate(-cx, -box.min.y, -cz);
  geometry.computeVertexNormals();
  geometry.userData.mmPerUnit = 1 / MM_TO_UNIT;
  return geometry;
}
