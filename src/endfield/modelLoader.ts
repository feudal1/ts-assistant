import * as THREE from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const FBX_EXT = /\.fbx$/i;
const GLTF_EXT = /\.(glb|gltf)$/i;
const PMX_EXT = /\.pmx$/i;

export type SupportedModelKind = "fbx" | "glb" | "gltf";

export function detectModelKind(fileName: string): SupportedModelKind | "pmx" | null {
  if (FBX_EXT.test(fileName)) return "fbx";
  if (/\.glb$/i.test(fileName)) return "glb";
  if (/\.gltf$/i.test(fileName)) return "gltf";
  if (PMX_EXT.test(fileName)) return "pmx";
  return null;
}

export function isSupportedModelFile(fileName: string): boolean {
  return FBX_EXT.test(fileName) || GLTF_EXT.test(fileName);
}

/** Load FBX / GLB / GLTF from a local File into a Three.js Group. Caller owns disposal. */
export async function loadModelFromFile(file: File): Promise<THREE.Group> {
  const kind = detectModelKind(file.name);
  if (!kind || kind === "pmx") {
    throw new Error(
      kind === "pmx"
        ? "尚不支持直接解析 PMX，请先转换为 FBX 或 GLB 后再导入"
        : `不支持的格式：${file.name}（请使用 .fbx / .glb / .gltf）`,
    );
  }

  const url = URL.createObjectURL(file);
  try {
    if (kind === "fbx") {
      const loader = new FBXLoader();
      return await new Promise<THREE.Group>((resolve, reject) => {
        loader.load(
          url,
          (group) => resolve(group),
          undefined,
          (err: unknown) => {
            reject(err instanceof Error ? err : new Error(typeof err === "string" ? err : "FBX 解析失败"));
          },
        );
      });
    }

    const loader = new GLTFLoader();
    return await new Promise<THREE.Group>((resolve, reject) => {
      loader.load(
        url,
        (gltf) => resolve(gltf.scene),
        undefined,
        (err: unknown) => {
          reject(err instanceof Error ? err : new Error(typeof err === "string" ? err : "GLTF 解析失败"));
        },
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
