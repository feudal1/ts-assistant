import * as THREE from "three";
import { requestRootTab } from "../rootTabs";

/** 单独打开用的网格。positions 是 Z 朝上的毫米坐标，贴图是 PNG data URL。 */
export type Feudal3dMeshPart = {
  positions: number[];
  indices: number[];
  uvs?: number[];
  albedoUrl?: string;
  normalUrl?: string;
};

export type Feudal3dMeshHandoff = {
  name: string;
  parts: Feudal3dMeshPart[];
};

let pending: Feudal3dMeshHandoff | null = null;

function textureDataUrl(texture: THREE.Texture | null | undefined): string | undefined {
  const image = texture?.image as CanvasImageSource | undefined;
  const width = image && "width" in image ? Number(image.width) : 0;
  const height = image && "height" in image ? Number(image.height) : 0;
  if (!image || !(width > 0) || !(height > 0)) return undefined;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    ctx.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  } catch {
    return undefined;
  }
}

function groundAndCenter(parts: Feudal3dMeshPart[]) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  for (const part of parts) {
    const positions = part.positions;
    for (let i = 0; i < positions.length; i += 3) {
      minX = Math.min(minX, positions[i]);
      maxX = Math.max(maxX, positions[i]);
      minY = Math.min(minY, positions[i + 1]);
      maxY = Math.max(maxY, positions[i + 1]);
      minZ = Math.min(minZ, positions[i + 2]);
    }
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  for (const part of parts) {
    const positions = part.positions;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] -= cx;
      positions[i + 1] -= cy;
      positions[i + 2] -= minZ;
    }
  }
}

/** 把场景里的物体烘焙成单独查看用的毫米网格，并带走固有色和法线贴图。 */
export function meshHandoffFromObject(name: string, root: THREE.Object3D, fallbackMmPerUnit: number): Feudal3dMeshHandoff {
  root.updateWorldMatrix(true, true);
  const parts: Feudal3dMeshPart[] = [];
  const point = new THREE.Vector3();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry?.getAttribute("position");
    if (!pos) return;
    const mm = Number(mesh.geometry.userData?.mmPerUnit);
    const scale = Number.isFinite(mm) && mm > 0 ? mm : fallbackMmPerUnit;
    const positions: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      point.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(mesh.matrixWorld);
      positions.push(point.x * scale, -point.z * scale, point.y * scale);
    }
    const indices: number[] = [];
    const index = mesh.geometry.index;
    if (index) {
      for (let i = 0; i < index.count; i++) indices.push(index.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(i);
    }
    if (indices.length < 3) return;
    const uv = mesh.geometry.getAttribute("uv");
    let uvs: number[] | undefined;
    if (uv && uv.count === pos.count) {
      uvs = [];
      for (let i = 0; i < uv.count; i++) uvs.push(uv.getX(i), uv.getY(i));
    }
    const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined;
    parts.push({
      positions,
      indices,
      uvs,
      albedoUrl: textureDataUrl(material?.map),
      normalUrl: textureDataUrl(material?.normalMap),
    });
  });
  if (!parts.length) throw new Error("没有可显示的网格");
  groundAndCenter(parts);
  return { name: name.trim() || "未命名", parts };
}

export function peekFeudal3dMesh(): Feudal3dMeshHandoff | null {
  return pending;
}

export function clearFeudal3dMeshHandoff() {
  pending = null;
}

export function stageFeudal3dMesh(payload: Feudal3dMeshHandoff) {
  pending = payload;
}

export function openFeudal3dWithMesh(name: string, root: THREE.Object3D, fallbackMmPerUnit: number) {
  stageFeudal3dMesh(meshHandoffFromObject(name, root, fallbackMmPerUnit));
  requestRootTab("feudal3d");
}

/** 从空间页跳进 Feudal3D 编辑：整份项目进装配，带零件定义时再打开零件编辑。 */
export type Feudal3dEditRequest = {
  path: string;
  snapshot: unknown;
  part?: {
    name: string;
    features: [];
    nativeBodies?: unknown[];
    sheet?: unknown;
    partKey?: string;
    sourcePath?: string;
    capturedAt?: string;
  };
};

let pendingEdit: Feudal3dEditRequest | null = null;

export const FEUDAL3D_EDIT_EVENT = "feudal3d-edit-request";

export function requestFeudal3dEdit(req: Feudal3dEditRequest) {
  pendingEdit = req;
  window.dispatchEvent(new Event(FEUDAL3D_EDIT_EVENT));
  requestRootTab("feudal3d");
}

export function takeFeudal3dEdit(): Feudal3dEditRequest | null {
  const req = pendingEdit;
  pendingEdit = null;
  return req;
}
