import * as THREE from "three";
import { MMDLoader } from "three-stdlib";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { geometryFromObj } from "./objMesh";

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

/** 游戏里解出的 obj（无骨骼）按米换算后放进场景，当静态角色看 */
export async function loadObjFromUrl(url: string): Promise<THREE.Group> {
  const r = await fetch(url);
  if (!r.ok) throw new Error("模型下载失败");
  const geometry = geometryFromObj(await r.text());
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: "#d5dbe3", metalness: 0.12, roughness: 0.72 }),
  );
  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

/** 解析结果进模块级缓存：页面热更新/重挂载直接复用，不重新下载解析（多人/多开共享同一份导入进度） */
const pmxCache = new Map<string, THREE.SkinnedMesh>();

/**
 * 从 URL 加载 PMX（MMD 模型）成 SkinnedMesh。相对贴图路径按 PMX 所在目录解析，
 * 所以 pmx 必须用「目录型 URL」提供（/api/endfield/models/<mod>/<file>.pmx）。
 */
export async function loadPmxFromUrl(url: string): Promise<THREE.SkinnedMesh> {
  const cached = pmxCache.get(url);
  if (cached) return cached;
  const loader = new MMDLoader();
  const mesh = await new Promise<THREE.SkinnedMesh>((resolve, reject) => {
    loader.load(
      url,
      (mesh) => resolve(mesh),
      undefined,
      (err: unknown) => {
        reject(err instanceof Error ? err : new Error(typeof err === "string" ? err : "PMX 解析失败"));
      },
    );
  });
  pmxCache.set(url, mesh);
  mesh.userData.bindPose = mesh.skeleton.bones.map((b) => b.position.clone());
  return mesh;
}

/** 把 MMD 模型骨骼复位到静立（绑定位姿：四元数恒等 + 原始位置） */
export function resetToBindPose(mesh: THREE.Object3D): void {
  const skinned = mesh as THREE.SkinnedMesh;
  const bind = skinned.userData?.bindPose as THREE.Vector3[] | undefined;
  if (!skinned.skeleton || !bind) return;
  skinned.skeleton.bones.forEach((bone, i) => {
    bone.quaternion.set(0, 0, 0, 1);
    if (bind[i]) bone.position.copy(bind[i]);
  });
}

/** 清除 PMX 缓存；不传 url 清全部（配合显式「清除」按钮释放显存） */
export function evictPmxCache(url?: string): void {
  if (url) pmxCache.delete(url);
  else pmxCache.clear();
}

/** VMD 解析结果缓存（键=动作 URL；轨道已按当前骨架重命名） */
const clipCache = new Map<string, THREE.AnimationClip>();

/** 从 URL 加载 VMD（MMD 动作）并绑定到指定 SkinnedMesh，得到 AnimationClip。
 *  骨名自动重映射：配布动作多用「足L」后缀命名，而模型可能是「左足」前缀（或反过来），
 *  MMDLoader 按骨名精确匹配，不重映射的话动作会整条失效。 */
export async function loadVmdClipFromUrl(url: string, mesh: THREE.SkinnedMesh): Promise<THREE.AnimationClip> {
  const cached = clipCache.get(url);
  if (cached) return cached;
  const loader = new MMDLoader();
  const clip = await new Promise<THREE.AnimationClip>((resolve, reject) => {
    loader.loadAnimation(
      url,
      mesh,
      (result) => resolve(result as THREE.AnimationClip),
      undefined,
      (err: unknown) => {
        reject(err instanceof Error ? err : new Error(typeof err === "string" ? err : "VMD 解析失败"));
      },
    );
  });
  remapClipBoneNames(clip, mesh);
  clipCache.set(url, clip);
  return clip;
}

export function evictClipCache(): void {
  clipCache.clear();
}

/** 骨名归一化键：去掉 左/右 前缀或 L/R 后缀，统一 ひじ→肘、ＩＫ→IK，再加边。 */
function normalizeBoneKey(name: string): string {
  let side = "";
  let base = name;
  if (base.startsWith("左")) {
    side = "L";
    base = base.slice(1);
  } else if (base.startsWith("右")) {
    side = "R";
    base = base.slice(1);
  } else if (/[LRＬＲ]$/.test(base)) {
    side = base.slice(-1).toUpperCase().replace("Ｌ", "L").replace("Ｒ", "R");
    base = base.slice(0, -1);
  } else {
    return name; // 无左右之分（センター/首/頭/足IK…）原样作为键
  }
  base = base.replaceAll("ＩＫ", "IK").replaceAll("ひじ", "肘").replaceAll("ヒジ", "肘");
  return `${base}${side}`;
}

/** 把 clip 的骨轨道重命名成骨架里实际存在的骨名。
 *  另外把腿骨轨道复制一份到同名 D 骨（左足D 等）：游戏改造模型的可见腿蒙皮常在
 *  D 物理链上，而 D 链父级不是主腿骨，不复制的话腿不会弯。 */
function remapClipBoneNames(clip: THREE.AnimationClip, mesh: THREE.SkinnedMesh): void {
  const keyToActual = new Map<string, string>();
  const boneNames = new Set<string>();
  for (const bone of mesh.skeleton.bones) {
    if (!bone.name) continue;
    boneNames.add(bone.name);
    const key = normalizeBoneKey(bone.name);
    if (!keyToActual.has(key)) keyToActual.set(key, bone.name);
  }
  const seen = new Set<string>();
  const extra: THREE.KeyframeTrack[] = [];
  for (const track of clip.tracks) {
    const m = track.name.match(/^\.bones\[(.+)\]\.(position|quaternion|scale)$/);
    if (!m) continue;
    const actual = keyToActual.get(normalizeBoneKey(m[1]));
    if (actual && actual !== m[1]) {
      track.name = `.bones[${actual}].${m[2]}`;
    }
    const key = track.name;
    if (seen.has(key)) continue;
    seen.add(key);
    const cm = track.name.match(/^\.bones\[(.+)\]\.(position|quaternion|scale)$/);
    if (cm && boneNames.has(cm[1] + "D") && !seen.has(`.bones[${cm[1]}D].${cm[2]}`)) {
      const copy = track.clone();
      copy.name = `.bones[${cm[1]}D].${cm[2]}`;
      seen.add(copy.name);
      extra.push(copy);
    }
  }
  clip.tracks.push(...extra);
}
