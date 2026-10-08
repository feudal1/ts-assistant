import * as THREE from "three";

/** Feudal3D 物品（工程 parts 去重清单，网格内嵌在 f3d.json 里，直接读无需转换） */
export type Feudal3dItem = { id: string; key: string; name: string; hasMesh: boolean };

type SourceMesh = { qMm: number; minMm: number[]; pos: number[]; idx: number[] };

/** mm → 场景单位：MMD 角色身高约 20 units ≈ 1.6m，即 1 unit ≈ 8cm */
const MM_TO_UNIT = 1 / 8;

const geometryCache = new Map<string, THREE.BufferGeometry>();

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
