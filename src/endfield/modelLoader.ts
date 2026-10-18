import * as THREE from "three";
import { MMDLoader } from "three-stdlib";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { ImageBitmapLoader } from "three";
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

async function loadOptionalTexture(url: string, colorSpace: THREE.ColorSpace): Promise<THREE.Texture | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  const blobUrl = URL.createObjectURL(await res.blob());
  try {
    const texture = await new Promise<THREE.Texture>((resolve, reject) => {
      new THREE.TextureLoader().load(
        blobUrl,
        resolve,
        undefined,
        () => reject(new Error("贴图解析失败")),
      );
    });
    texture.colorSpace = colorSpace;
    texture.flipY = true;
    texture.anisotropy = 8;
    return texture;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/** 游戏里解出的 obj。同目录若有 `<名>_D.png` / `<名>_N.png` 就套上固有色和法线。 */
export async function loadObjFromUrl(url: string): Promise<THREE.Group> {
  const r = await fetch(url);
  if (!r.ok) throw new Error("模型下载失败");
  const geometry = geometryFromObj(await r.text());
  const [map, normalMap] = await Promise.all([
    loadOptionalTexture(url.replace(/\.obj(?=$|\?)/i, "_D.png"), THREE.SRGBColorSpace),
    loadOptionalTexture(url.replace(/\.obj(?=$|\?)/i, "_N.png"), THREE.NoColorSpace),
  ]);
  if (normalMap) {
    try {
      geometry.computeTangents();
    } catch {
      // 切线算不出来时仍显示固有色
    }
  }
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: map ? "#ffffff" : "#d5dbe3",
      map: map ?? undefined,
      normalMap: normalMap ?? undefined,
      normalScale: new THREE.Vector2(1, -1),
      metalness: 0.02,
      roughness: 0.55,
    }),
  );
  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

const SCENE_COLORS = ["#d5dde6", "#8ea0b0", "#c2b39a"];

/** 俯视地表色在陡坡上会拉成竖条。平地只加细颗粒，陡坡改用世界坐标石纹盖住拉丝。 */
function terrainMaterial(map: THREE.Texture | null, fallback: string): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: map ? "#ffffff" : fallback,
    map: map ?? undefined,
    metalness: 0.04,
    roughness: 0.94,
    side: THREE.DoubleSide,
  });
  material.customProgramCacheKey = () => "endfield-terrain-slope";
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vTerrainWorld;\nvarying vec3 vTerrainNormal;")
      .replace(
        "#include <normal_vertex>",
        "#include <normal_vertex>\nvTerrainNormal = normalize(mat3(modelMatrix) * objectNormal);",
      )
      .replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vTerrainWorld;
varying vec3 vTerrainNormal;
float terrainHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float terrainNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(terrainHash(i), terrainHash(i + vec2(1.0, 0.0)), f.x), mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
#ifdef USE_MAP
  float slope = 1.0 - clamp(vTerrainNormal.y, 0.0, 1.0);
  float grain = terrainNoise(vTerrainWorld.xz * 0.28);
  grain = mix(grain, terrainNoise(vTerrainWorld.xz * 0.9), 0.4);
  vec3 ground = diffuseColor.rgb * mix(0.82, 1.12, grain);
  float rockN = terrainNoise(vTerrainWorld.xy * 0.62) * 0.65 + terrainNoise(vTerrainWorld.zy * 0.62) * 0.35;
  rockN = mix(rockN, terrainNoise(vTerrainWorld.xy * 1.7), 0.35);
  vec3 rock = mix(vec3(0.28, 0.27, 0.24), vec3(0.58, 0.54, 0.47), rockN);
  float hue = clamp(dot(normalize(diffuseColor.rgb + vec3(0.05)), vec3(0.3, 0.5, 0.2)), 0.0, 1.0);
  rock *= mix(0.85, 1.15, hue);
  diffuseColor.rgb = mix(ground, rock, smoothstep(0.16, 0.48, slope));
#endif`,
      );
  };
  return material;
}

function centerSceneGroup(group: THREE.Group, sinkToGround: boolean): THREE.Group {
  group.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(group);
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  // obj 地形：高度保持文件值，中心落脚底；pmx/glb：整台落到 y=0
  group.position.set(-cx, sinkToGround ? -box.min.y : 0, -cz);
  return group;
}

/** 多份 obj 组成一个场景：各自不居中，合在一起再落地、水平居中。网格不参与点选。 */
export async function loadSceneFromFiles(urls: string[]): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = "scene";
  for (let i = 0; i < urls.length; i++) {
    const r = await fetch(urls[i]);
    if (!r.ok) throw new Error("场景下载失败");
    const geometry = geometryFromObj(await r.text(), { recenter: false });
    const map = await loadOptionalTexture(
      urls[i].replace(/\.obj(?=$|\?)/i, "_D.png"),
      THREE.SRGBColorSpace,
    );
    const fallback = urls[i].includes("terrain") ? "#7f8f72" : SCENE_COLORS[Math.min(i, SCENE_COLORS.length - 1)];
    const mesh = new THREE.Mesh(
      geometry,
      urls[i].includes("terrain")
        ? terrainMaterial(map, fallback)
        : new THREE.MeshStandardMaterial({
            color: map ? "#ffffff" : fallback,
            map: map ?? undefined,
            metalness: 0.05,
            roughness: map ? 0.92 : 0.84,
            side: THREE.DoubleSide,
          }),
    );
    mesh.raycast = () => {};
    if (urls[i].includes("terrain")) mesh.userData.kind = "terrain";
    group.add(mesh);
  }
  return centerSceneGroup(group, false);
}

/**
 * three 的 ImageBitmapLoader 默认 premultiplyAlpha，alpha≈0 的像素 RGB 会被乘成黑。
 * 武陵 GLB 里不少固有色的 alpha 是导出写坏的（RGB 还在），预乘之后强制不透明也只剩黑。
 * 这次加载改成直通 alpha，读到的才是 PNG 里的颜色。
 */
async function loadGlbStraightAlpha(url: string): Promise<Awaited<ReturnType<GLTFLoader["loadAsync"]>>> {
  const orig = ImageBitmapLoader.prototype.load;
  ImageBitmapLoader.prototype.load = function (this: InstanceType<typeof ImageBitmapLoader>, loadUrl, onLoad, onProgress, onError) {
    this.setOptions({ ...this.options, premultiplyAlpha: "none" });
    return orig.call(this, loadUrl, onLoad, onProgress, onError);
  };
  try {
    return await new GLTFLoader().loadAsync(url);
  } finally {
    ImageBitmapLoader.prototype.load = orig;
  }
}

/**
 * 直通 alpha 下判断这张图该不该当镂空。
 * 几乎没有不透明像素，或 alpha 大量落在半透明（噪声/拉丝，不是叶牌的二值遮罩）→ 当无 alpha，显示整张 RGB。
 * 梨花枝这类真镂空是「大半全透明 + 一小块全不透明」，mid 很低，保留 alphaTest。
 */
function mapAlphaShouldIgnore(map: THREE.Texture): boolean {
  const image = map.image as CanvasImageSource & { width?: number; height?: number } | undefined;
  if (!image?.width || !image.height) return false;
  const canvas = document.createElement("canvas");
  const N = 48;
  canvas.width = N;
  canvas.height = N;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  try {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0, N, N);
    const data = ctx.getImageData(0, 0, N, N).data;
    let low = 0;
    let mid = 0;
    let hi = 0;
    const total = N * N;
    for (let i = 3; i < data.length; i += 4) {
      const a = data[i] ?? 0;
      if (a < 32) low++;
      else if (a >= 224) hi++;
      else mid++;
    }
    if (hi / total < 0.03) return true;
    if (mid / total >= 0.2) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * 全场景包围盒中心不是路。顶点最密的一块地面挪到原点，角色才站在园子里而不是空中。
 */
function placeDenseGroundAtOrigin(group: THREE.Group): void {
  group.updateWorldMatrix(true, true);
  const cell = 40;
  const buckets = new Map<string, { n: number; y: number[] }>();
  const world = new THREE.Vector3();
  group.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.getAttribute("position")) return;
    const attr = mesh.geometry.getAttribute("position");
    const step = Math.max(1, Math.floor(attr.count / 4000));
    for (let i = 0; i < attr.count; i += step) {
      world.fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld);
      const key = `${Math.floor(world.x / cell)},${Math.floor(world.z / cell)}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { n: 0, y: [] };
        buckets.set(key, bucket);
      }
      bucket.n++;
      if (bucket.y.length < 48) bucket.y.push(world.y);
    }
  });
  let bestKey = "";
  let bestN = 0;
  for (const [key, bucket] of buckets) {
    if (bucket.n > bestN) {
      bestN = bucket.n;
      bestKey = key;
    }
  }
  if (!bestKey) return;
  const [kx, kz] = bestKey.split(",").map((part) => Number(part));
  const ys: number[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const bucket = buckets.get(`${(kx ?? 0) + dx},${(kz ?? 0) + dz}`);
      if (bucket) ys.push(...bucket.y);
    }
  }
  if (ys.length === 0) return;
  ys.sort((a, b) => a - b);
  const groundY = ys[Math.floor(ys.length * 0.35)] ?? 0;
  group.position.x -= ((kx ?? 0) + 0.5) * cell;
  group.position.z -= ((kz ?? 0) + 0.5) * cell;
  group.position.y -= groundY;
}

/**
 * 武陵材质的 UV 贴图节点用的不是活动层 noname（glTF TEXCOORD_0）。
 * 62 个基色走 noname.1，墙/地 mat_110、mat_117、mat_133、mat_136 走 noname.2。
 * 导出仍把基色 texCoord 写成 0，所以这里按材质名换层，和 Blender 视口一致。
 */
const WULING_BASE_UV: Record<string, 1 | 2> = {
  mat_107: 1, mat_108: 1, mat_109: 1, mat_110: 2, mat_111: 1, mat_112: 1, mat_114: 1, mat_116: 1,
  mat_117: 2, mat_118: 1, mat_120: 1, mat_121: 1, mat_122: 1, mat_123: 1, mat_125: 1, mat_128: 1,
  mat_129: 1, mat_130: 1, mat_131: 1, mat_132: 1, mat_133: 2, mat_136: 2, mat_138: 1, mat_139: 1,
  mat_140: 1, mat_141: 1, mat_142: 1, mat_143: 1, mat_144: 1, mat_147: 1, mat_148: 1, mat_149: 1,
  mat_150: 1, mat_151: 1, mat_152: 1, mat_154: 1, mat_160: 1, mat_161: 1, mat_162: 1, mat_163: 1,
  mat_165: 1, mat_167: 1, mat_168: 1, mat_170: 1, mat_171: 1, mat_173: 1, mat_174: 1, mat_175: 1,
  mat_176: 1, mat_177: 1, mat_178: 1, mat_179: 1, mat_180: 1, mat_181: 1, mat_182: 1, mat_183: 1,
  mat_185: 1, mat_186: 1, mat_187: 1, mat_188: 1, mat_189: 1, mat_190: 1, mat_192: 1, mat_53: 1,
  mat_86: 1,
};

function applyWulingBaseUv(geometry: THREE.BufferGeometry, materialName: string): void {
  const channel = WULING_BASE_UV[materialName];
  if (!channel) return;
  const attr = geometry.getAttribute(channel === 1 ? "uv1" : "uv2");
  if (attr) geometry.setAttribute("uv", attr);
}

/** Blender 导出的场景 GLB（米制）。缩放到 MMD 单位后落到人流最密的地面，不可点选。 */
export async function loadSceneFromGlbUrl(url: string): Promise<THREE.Group> {
  const gltf = await loadGlbStraightAlpha(url);
  const root = gltf.scene;
  root.name = "scene";
  root.userData.kind = "glb-stage";
  // Blender 米 → 场景单位（1.6m 角色 ≈ 20）
  root.scale.setScalar(12.5);
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    const named = mats.find((mat) => mat?.name);
    if (mesh.geometry && named?.name) applyWulingBaseUv(mesh.geometry, named.name);
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      // mat_134 的图在工程里只接了法线，导出却当成固有色，画面上是一块霓虹。
      // 着色组的基色是常数灰。
      if (std.name === "mat_134") {
        std.map = null;
        std.color.setRGB(0.214, 0.214, 0.214);
        std.transparent = false;
        std.alphaTest = 0;
        std.opacity = 1;
        std.depthWrite = true;
      }
      let healed = false;
      if (std.map) {
        std.map.colorSpace = THREE.SRGBColorSpace;
        std.map.anisotropy = 8;
        std.map.premultiplyAlpha = false;
        healed = mapAlphaShouldIgnore(std.map);
        if (healed) {
          std.transparent = false;
          std.alphaTest = 0;
          std.opacity = 1;
          std.depthWrite = true;
        }
        std.map.needsUpdate = true;
      }
      if ("emissive" in std && std.emissive) std.emissive.set(0, 0, 0);
      if ("emissiveIntensity" in std) std.emissiveIntensity = 0;
      // 叶牌：直通 alpha 上用 alphaTest 去掉黑底
      if (!healed && (std.transparent || (std.opacity ?? 1) < 0.999 || std.alphaMap)) {
        std.transparent = false;
        std.alphaTest = Math.max(std.alphaTest ?? 0, 0.35);
        std.depthWrite = true;
      }
      std.side = THREE.DoubleSide;
      std.needsUpdate = true;
    }
  });
  placeDenseGroundAtOrigin(root);
  // 对齐完再禁点选，避免射线贴地时被关掉
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) mesh.raycast = () => {};
  });
  return root;
}

/** MMD 舞台 PMX：不进人物缓存，落地居中，不可点选。 */
export async function loadSceneFromPmxUrl(url: string): Promise<THREE.Group> {
  const loader = new MMDLoader();
  const mesh = await new Promise<THREE.SkinnedMesh>((resolve, reject) => {
    loader.load(
      url,
      (loaded) => resolve(loaded),
      undefined,
      (err: unknown) => {
        reject(err instanceof Error ? err : new Error(typeof err === "string" ? err : "场景 PMX 解析失败"));
      },
    );
  });
  preparePmxMaterials(mesh);
  mesh.raycast = () => {};
  mesh.traverse((node) => {
    const m = node as THREE.Mesh;
    if (m.isMesh) m.raycast = () => {};
  });
  const group = new THREE.Group();
  group.name = "scene";
  group.userData.kind = "pmx-stage";
  group.add(mesh);
  return centerSceneGroup(group, true);
}

/** 解析结果进模块级缓存：页面热更新/重挂载直接复用，不重新下载解析（多人/多开共享同一份导入进度） */
const pmxCache = new Map<string, THREE.SkinnedMesh>();

/**
 * three-stdlib 的 MMDLoader 仍走 MeshToonMaterial，且把 PMX ambient 写成高 emissive。
 * 户外谷地的强平行光一叠，整个人就洗成白模；贴图 colorSpace 也没设。
 * 这里改成 Standard，贴图按 sRGB，发光清零，透明部分留 alphaTest。
 */
function preparePmxMaterials(mesh: THREE.SkinnedMesh): void {
  if (mesh.userData.pmxMaterialsPrepared) return;
  const list = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.Material[];
  const next = list.map((mat) => {
    const old = mat as THREE.MeshToonMaterial;
    if (old.map) {
      old.map.colorSpace = THREE.SRGBColorSpace;
      old.map.flipY = false;
      old.map.needsUpdate = true;
    }
    const transparent = !!old.transparent || (old.opacity ?? 1) < 0.999;
    const std = new THREE.MeshStandardMaterial({
      name: old.name,
      color: old.color?.clone() ?? new THREE.Color(0xffffff),
      map: old.map ?? null,
      transparent,
      opacity: old.opacity ?? 1,
      side: old.side ?? THREE.FrontSide,
      alphaTest: transparent ? Math.max(old.alphaTest ?? 0, 0.2) : (old.alphaTest ?? 0),
      depthWrite: true,
      roughness: 0.58,
      metalness: 0.03,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      fog: true,
    });
    old.dispose();
    return std;
  });
  mesh.material = next.length === 1 ? next[0]! : next;
  mesh.userData.pmxMaterialsPrepared = true;
}

/**
 * 从 URL 加载 PMX（MMD 模型）成 SkinnedMesh。相对贴图路径按 PMX 所在目录解析，
 * 所以 pmx 必须用「目录型 URL」提供（/api/endfield/models/<mod>/<file>.pmx）。
 */
export async function loadPmxFromUrl(url: string): Promise<THREE.SkinnedMesh> {
  const cached = pmxCache.get(url);
  if (cached) {
    preparePmxMaterials(cached);
    return cached;
  }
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
  preparePmxMaterials(mesh);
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
