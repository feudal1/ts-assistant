import * as THREE from "three";
import { geometryFromObj } from "./objMesh";

/** 物品栏一条。source 为 weapon 时 key 是 weapons 目录里的 obj 文件名。 */
export type Feudal3dItem = {
  id: string;
  key: string;
  name: string;
  hasMesh: boolean;
  source?: "weapon";
};

type SourceMesh = { qMm: number; minMm: number[]; pos: number[]; idx: number[] };

/** mm → 场景单位：MMD 角色身高约 20 units ≈ 1.6m，即 1 unit ≈ 8cm */
const MM_TO_UNIT = 1 / 8;

const geometryCache = new Map<string, THREE.BufferGeometry>();
const weaponMapCache = new Map<string, THREE.Texture | null>();

export async function fetchEndfieldWeapons(): Promise<Feudal3dItem[]> {
  const r = await fetch("/api/endfield/weapons");
  if (!r.ok) return [];
  const data = (await r.json()) as { weapons?: { name: string; file: string }[] };
  return (data.weapons ?? []).map((weapon) => ({
    id: `wpn-${weapon.file}`,
    key: weapon.file,
    name: weapon.name,
    hasMesh: true,
    source: "weapon" as const,
  }));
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

/** 和 obj 同名的 png 是游戏里的颜色贴图。没有就保持灰模。 */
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
  return geometry;
}
