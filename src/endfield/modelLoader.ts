import * as THREE from "three";
import { MMDLoader } from "three-stdlib";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { ImageBitmapLoader } from "three";
import { geometryFromObj } from "./objMesh";

const FBX_EXT = /\.fbx$/i;
const GLTF_EXT = /\.(glb|gltf)$/i;
const PMX_EXT = /\.(pmx|pmd)$/i;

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
export async function loadSceneFromGlbUrl(url: string, scale = 12.5): Promise<THREE.Group> {
  const gltf = await loadGlbStraightAlpha(url);
  const root = gltf.scene;
  root.name = "scene";
  root.userData.kind = "glb-stage";
  // Blender 米 → 场景单位（1.6m 角色 ≈ 20）；scene.json 可按场景覆盖
  root.scale.setScalar(scale);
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
  // 场景作者可以在 GLB 里放一个名为 spawn 的空节点指定出生点；
  // 顶点最密地面只是兜底，可能落在房子里（河湾·中世纪镇就落进了北屋）。
  {
    const spawnNode = root.getObjectByName("spawn") ?? root.getObjectByName("__spawn");
    if (spawnNode) {
      root.updateWorldMatrix(true, true);
      const wp = new THREE.Vector3();
      spawnNode.getWorldPosition(wp);
      const wq = new THREE.Quaternion();
      spawnNode.getWorldQuaternion(wq);
      const yaw = new THREE.Euler().setFromQuaternion(wq, "YXZ").y;
      root.userData.feudalworldSpawn = { x: wp.x, z: wp.z, yaw };
      spawnNode.visible = false;
    }
  }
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
 * 大多数 PMX/PMD 在 three.js 里实际可视前脸朝 -Z；控制器和轻量方块人统一用 +Z 当前方。
 * 「标准身体」和「莉莉」这两套模型本身已经朝 +Z；后续若有同样修过的模型，在这里登记。
 */
const PMX_FORWARD_ALREADY_POSITIVE_Z = /(^|\/)(?:标准身体|莉莉)\//;

export function visualYawOffsetForPmxPath(modelPath: string): number {
  let decoded = modelPath;
  try {
    decoded = decodeURIComponent(modelPath);
  } catch {
    // 非编码 URL 原样判断
  }
  const normalized = decoded.replaceAll("\\", "/");
  return PMX_FORWARD_ALREADY_POSITIVE_Z.test(normalized) ? 0 : Math.PI;
}

/** 找到角色逻辑根内部的蒙皮网格；未包装的旧路径传入 SkinnedMesh 时原样返回。 */
export function skinnedMeshOf(object: THREE.Object3D): THREE.SkinnedMesh | null {
  const direct = object as THREE.SkinnedMesh;
  if (direct.isSkinnedMesh) return direct;
  let found: THREE.SkinnedMesh | null = null;
  object.traverse((child) => {
    const skinned = child as THREE.SkinnedMesh;
    if (!found && skinned.isSkinnedMesh) found = skinned;
  });
  return found;
}

/**
 * 给朝向反了的 PMX 包一层“逻辑根”：控制器/掉落物/小地图继续读写外层 yaw，
 * 内层蒙皮网格只负责把视觉前脸转正。这样 MMD 物理仍跟着整只网格走，
 * 不会像只转骨骼那样把头发和裙摆扯飞。
 */
export function logicalRootForPmx(mesh: THREE.SkinnedMesh, modelPath: string): THREE.Object3D {
  const yawOffset = visualYawOffsetForPmxPath(modelPath);
  if (!yawOffset) return mesh;
  let root = mesh.userData.logicalRoot as THREE.Group | undefined;
  let pivot = mesh.userData.visualYawPivot as THREE.Group | undefined;
  if (!root || !pivot) {
    root = new THREE.Group();
    root.name = `${mesh.name || "pmx"} · 逻辑朝向`;
    pivot = new THREE.Group();
    pivot.name = "pmx · 视觉朝向";
    root.add(pivot);
    root.userData.visualMesh = mesh;
    mesh.userData.logicalRoot = root;
    mesh.userData.visualYawPivot = pivot;
  }
  if (pivot.parent !== root) root.add(pivot);
  if (mesh.parent !== pivot) pivot.add(mesh);
  pivot.position.set(0, 0, 0);
  pivot.rotation.set(0, yawOffset, 0);
  mesh.position.set(0, 0, 0);
  mesh.rotation.set(0, 0, 0);
  return root;
}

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
    // image 为空的贴图引用挂上会渲黑：先用底色，贴图若仍在异步加载（MMDLoader 不阻塞 onLoad），
    // 到位后再补回 map；超时视为真缺失保持底色
    const pending = old.map && !old.map.image ? old.map : null;
    const std = new THREE.MeshStandardMaterial({
      name: old.name,
      color: old.color?.clone() ?? new THREE.Color(0xffffff),
      map: old.map?.image ? old.map : null,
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
    if (pending) {
      let tries = 0;
      const poll = () => {
        const img = pending.image as { width?: number } | null;
        if (img && (img.width ?? 0) > 0) {
          pending.colorSpace = THREE.SRGBColorSpace;
          std.map = pending;
          std.needsUpdate = true;
          return;
        }
        if (++tries < 240) requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    }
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
  // 蒙皮网格的包围球按绑定姿势算；跳大幅度动作时骨骼把人甩出球外会被整只剔除，
  // 直接关掉蒙皮网格的视锥剔除（MMD 人物就一只，裁剪省不了多少）。
  mesh.frustumCulled = false;
  pmxCache.set(url, mesh);
  mesh.userData.bindPose = mesh.skeleton.bones.map((b) => b.position.clone());
  return mesh;
}

/** 把 MMD 模型骨骼复位到静立（绑定位姿：四元数恒等 + 原始位置） */
export function resetToBindPose(object: THREE.Object3D): void {
  const skinned = skinnedMeshOf(object);
  const bind = skinned?.userData?.bindPose as THREE.Vector3[] | undefined;
  if (!skinned?.skeleton || !bind) return;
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

/** Parsed VMD data is rig-independent; clips are built separately for each character. */
const clipCache = new Map<string, VmdData>();

export type VmdRigBinding = {
  matchedBones: string[];
  unmatchedBones: string[];
  coverage: number;
  rootMotionSuppressed: boolean;
  /** 补了跟随轨的辅助形变骨数量（袖/裙摆等平行链，没物理时会冻结拉皮） */
  auxFollowBones?: number;
};

export type VmdMotion = { boneName: string; position: number[]; rotation: number[]; [key: string]: unknown };
export type VmdData = {
  metadata: { motionCount: number; [key: string]: unknown };
  motions: VmdMotion[];
  [key: string]: unknown;
};

export function chooseMotionForModel<T extends { file: string }>(modelPath: string, motions: T[]): T | undefined {
  const modelName = modelPath.replaceAll("\\", "/").split("/").pop()?.replace(/\.[^.]+$/, "") ?? "";
  const own = motions.filter((motion) => motion.file.startsWith(`${modelName}·`));
  const generic = motions.filter((motion) => !motion.file.includes("·"));
  // 专属在前：同类动作优先专属，缺的槽位（走路/跑步）由通用动作补位。
  const candidates = [...own, ...generic];
  return candidates.find((motion) => /走路|walk/i.test(motion.file)) ??
    candidates.find((motion) => /跑步|run/i.test(motion.file)) ?? candidates[0];
}

/** 从 URL 加载 VMD（MMD 动作）并绑定到指定 SkinnedMesh，得到 AnimationClip。
 *  骨名自动重映射：配布动作多用「足L」后缀命名，而模型可能是「左足」前缀（或反过来），
 *  MMDLoader 按骨名精确匹配，不重映射的话动作会整条失效。 */
export async function loadVmdClipFromUrl(
  url: string,
  mesh: THREE.SkinnedMesh,
  options: { forwardCorrect?: boolean } = {},
): Promise<{ clip: THREE.AnimationClip; rig: VmdRigBinding }> {
  const loader = new MMDLoader();
  let source = clipCache.get(url);
  if (!source) {
    source = await new Promise<VmdData>((resolve, reject) => {
      loader.loadVMD(
        url,
        (result) => resolve(result as VmdData),
        undefined,
        (err: unknown) => {
          reject(err instanceof Error ? err : new Error(typeof err === "string" ? err : "VMD 解析失败"));
        },
      );
    });
    clipCache.set(url, source);
  }
  const { vmd, rig } = bindVmdToRig(source, mesh);
  if (!rig.matchedBones.length || rig.coverage < 0.45) {
    const missing = rig.unmatchedBones.slice(0, 5).join("、");
    throw new Error(
      `动作骨架不兼容：仅匹配 ${rig.matchedBones.length}/${rig.matchedBones.length + rig.unmatchedBones.length} 根骨骼${missing ? `；未匹配：${missing}` : ""}`,
    );
  }
  // MMDLoader adds each bone's local position to VMD offsets. Never use a live animated pose.
  const bindPose = mesh.userData.bindPose as THREE.Vector3[] | undefined;
  const bones = mesh.skeleton.bones.map((bone, index) => ({
    name: bone.name,
    position: bindPose?.[index] ?? bone.position,
  }));
  const bindingMesh = {
    skeleton: { bones, getBoneByName: (name: string) => bones.find((bone) => bone.name === name) },
    morphTargetDictionary: mesh.morphTargetDictionary ?? {},
  };
  const builder = loader.animationBuilder as {
    build(data: VmdData, target: typeof bindingMesh): THREE.AnimationClip;
  };
  const clip = builder.build(vmd, bindingMesh);
  if (options.forwardCorrect !== false && shouldYawCorrectVmdForRig(mesh)) yawRotateRootMotion(clip, mesh);
  ensureRootRotationTrack(clip, mesh);
  rig.auxFollowBones = augmentClipWithAuxFollow(clip, mesh);
  rig.rootMotionSuppressed = suppressHorizontalRootMotion(clip, mesh);
  return { clip, rig };
}

export function evictClipCache(): void {
  clipCache.clear();
}

const BONE_ALIASES: Record<string, string> = {
  "全ての親": "root", "全ての親ボーン": "root", root: "root", armature: "root", master: "root",
  "センター": "center", center: "center", centerofmass: "center",
  "グルーブ": "groove", groove: "groove", "操作中心": "controlroot",
  "腰": "hips", hips: "hips", pelvis: "hips",
  "下半身": "lowerbody", lowerbody: "lowerbody",
  "上半身": "spine", spine: "spine", spine1: "spine",
  "上半身2": "spine2", spine2: "spine2", chest: "spine2",
  "首": "neck", neck: "neck", "頭": "head", head: "head",
  "肩": "shoulder", shoulder: "shoulder",
  "腕": "upperarm", upperarm: "upperarm", arm: "upperarm",
  "ひじ": "forearm", "肘": "forearm", elbow: "forearm", forearm: "forearm", lowerarm: "forearm",
  "手首": "hand", hand: "hand",
  "足": "upperleg", thigh: "upperleg", upperleg: "upperleg", upleg: "upperleg",
  "ひざ": "lowerleg", "膝": "lowerleg", knee: "lowerleg", calf: "lowerleg", lowerleg: "lowerleg", leg: "lowerleg",
  "足首": "foot", ankle: "foot", foot: "foot",
  "つま先": "toe", toe: "toe",
};

export function normalizeBoneKey(name: string): string {
  let base = name
    .trim()
    .replace(/^mixamorig[:_\s-]*/i, "")
    .replace(/[Ａ-Ｚａ-ｚ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[.\s_-]+/g, "")
    .toLowerCase();
  let side = "";
  if (base.startsWith("左") || base.startsWith("left")) {
    side = "L";
    base = base.startsWith("左") ? base.slice(1) : base.slice(4);
  } else if (base.startsWith("右") || base.startsWith("right")) {
    side = "R";
    base = base.startsWith("右") ? base.slice(1) : base.slice(5);
  } else if (/[lr]$/.test(base) && (BONE_ALIASES[base.slice(0, -1)] || /[^\x00-\x7f]/.test(base.slice(0, -1)))) {
    side = base.slice(-1).toUpperCase();
    base = base.slice(0, -1);
  }
  base = base.replaceAll("ＩＫ", "ik").replaceAll("ひじ", "forearm").replaceAll("ヒジ", "forearm");
  return `${BONE_ALIASES[base] ?? base}${side}`;
}

function isRootMotionBone(name: string): boolean {
  const key = normalizeBoneKey(name);
  return ["root", "center", "hips", "groove", "controlroot"].includes(key);
}

/** 只承载整人根位移的骨（センター/全ての親/グルーブ）。aux 跟随里遇到它们要继续找真正的挂载骨。 */
function isRootOnlyBone(name: string): boolean {
  const key = normalizeBoneKey(name);
  return ["root", "center", "groove", "controlroot"].includes(key);
}

/** Match raw VMD names before MMDLoader builds tracks, which otherwise discards non-exact names. */
export function bindVmdToRig(
  source: VmdData,
  mesh: Pick<THREE.SkinnedMesh, "skeleton">,
): { vmd: VmdData; rig: VmdRigBinding } {
  const keyToActual = new Map<string, string | null>();
  const boneNames = new Set<string>();
  for (const bone of mesh.skeleton.bones) {
    if (!bone.name) continue;
    boneNames.add(bone.name);
    const key = normalizeBoneKey(bone.name);
    keyToActual.set(key, keyToActual.has(key) ? null : bone.name);
  }
  const matchedBones = new Set<string>();
  const unmatchedBones = new Set<string>();
  const motions: VmdMotion[] = [];
  const selectedSources = new Map<string, string>();
  const motionGroups = new Map<string, VmdMotion[]>();
  for (const motion of source.motions) {
    const frames = motionGroups.get(motion.boneName) ?? [];
    frames.push(motion);
    motionGroups.set(motion.boneName, frames);
  }
  const sourceNames = [...motionGroups.keys()];
  // Exact names take priority over aliases when multiple source bones resolve to the same target.
  sourceNames.sort((a, b) => Number(boneNames.has(b)) - Number(boneNames.has(a)));
  for (const sourceName of sourceNames) {
    const actual = boneNames.has(sourceName) ? sourceName : keyToActual.get(normalizeBoneKey(sourceName));
    if (!actual) {
      unmatchedBones.add(sourceName);
      continue;
    }
    if (selectedSources.has(actual)) {
      unmatchedBones.add(sourceName);
      continue;
    }
    matchedBones.add(sourceName);
    selectedSources.set(actual, sourceName);
  }
  // Compatibility for MMD rigs whose visible legs are skinned to separate D bones.
  const grants = (mesh as THREE.SkinnedMesh).geometry?.userData?.MMD?.grants as
    { index: number; parentIndex: number; affectRotation: boolean; ratio: number }[] | undefined;
  for (const [actual, sourceName] of [...selectedSources]) {
    const deformationBone = `${actual}D`;
    const sourceIndex = mesh.skeleton.bones.findIndex((bone) => bone.name === actual);
    const targetIndex = mesh.skeleton.bones.findIndex((bone) => bone.name === deformationBone);
    // PMX grant solver already applies this rotation. A copied track would apply it twice.
    const inheritsRotation = grants?.some((grant) => grant.index === targetIndex &&
      grant.parentIndex === sourceIndex && grant.affectRotation && grant.ratio !== 0);
    if (boneNames.has(deformationBone) && !selectedSources.has(deformationBone) && !inheritsRotation) {
      selectedSources.set(deformationBone, sourceName);
    }
  }
  for (const [actual, sourceName] of selectedSources) {
    for (const motion of motionGroups.get(sourceName) ?? []) motions.push({ ...motion, boneName: actual });
  }
  const metadata = { ...source.metadata, motionCount: motions.length };
  const total = matchedBones.size + unmatchedBones.size;
  return {
    vmd: { ...source, metadata, motions },
    rig: {
      matchedBones: [...matchedBones],
      unmatchedBones: [...unmatchedBones],
      coverage: total ? matchedBones.size / total : 0,
      rootMotionSuppressed: false,
    },
  };
}

/** PMX 的辅助形变骨（袖/装饰等平行链）不在动作里、没物理时冻结在绑定姿势会把蒙皮拉成尖刺。
 *  给「带蒙皮权重、无旋转轨、父骨也无轨」的骨补一条跟随轨：复制最近有轨骨的旋转增量。
 *  有轨父骨的子骨不补——跟随父骨刚体运动才是正确姿态。返回补轨的骨数。 */
export function augmentClipWithAuxFollow(clip: THREE.AnimationClip, mesh: THREE.SkinnedMesh): number {
  const bones = mesh.skeleton.bones;
  const indexOf = new Map<THREE.Object3D, number>(bones.map((b, i) => [b, i]));
  const parentIndex = bones.map((b) => (b.parent ? indexOf.get(b.parent) ?? -1 : -1));
  const quatTracks = new Map<string, THREE.QuaternionKeyframeTrack>();
  for (const track of clip.tracks) {
    const m = track.name.match(/^\.bones\[(.+)\]\.quaternion$/);
    if (m) quatTracks.set(m[1], track as THREE.QuaternionKeyframeTrack);
  }
  if (!quatTracks.size) return 0;
  const tracked = (i: number) => quatTracks.has(bones[i].name);
  // 哪些骨带蒙皮权重（IK/控制骨天然无权重，不会被误补）
  const si = mesh.geometry.getAttribute("skinIndex") as THREE.BufferAttribute | undefined;
  const sw = mesh.geometry.getAttribute("skinWeight") as THREE.BufferAttribute | undefined;
  const weighted = new Array<boolean>(bones.length).fill(false);
  if (si && sw) {
    for (let i = 0; i < si.count; i++) {
      for (const c of ["getX", "getY", "getZ", "getW"] as const) {
        if (sw[c](i) > 0.01) weighted[si[c](i)] = true;
      }
    }
  }
  // 绑定姿势全部从 boneInverses 反推，不受当前姿态影响
  const bindWorld = mesh.skeleton.boneInverses.map((m) => m.clone().invert());
  const bindWorldPos = bindWorld.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
  const tmpM = new THREE.Matrix4();
  const bindLocalQ = bones.map((_, i) => {
    const local = parentIndex[i] >= 0 ? tmpM.copy(bindWorld[parentIndex[i]]).invert().multiply(bindWorld[i]) : bindWorld[i];
    return new THREE.Quaternion().setFromRotationMatrix(local);
  });
  // 「主干骨」= 某个有轨骨的祖先：它们夹在有轨骨之间，保持绑定刚体关系才对（如 肩C 位于 肩 与 腕 之间）。
  // 只补「叶子侧」辅助骨：无轨、带权、不存在有轨后代、父骨既无轨也未被补——即未跟随子树的顶端。
  const ancestorOfTracked = new Array<boolean>(bones.length).fill(false);
  for (let i = 0; i < bones.length; i++) {
    if (!tracked(i)) continue;
    for (let p = parentIndex[i]; p >= 0; p = parentIndex[p]) ancestorOfTracked[p] = true;
  }
  const depth = bones.map((_, i) => {
    let d = 0;
    for (let p = parentIndex[i]; p >= 0; p = parentIndex[p]) d++;
    return d;
  });
  const order = [...bones.keys()].sort((a, b) => depth[a] - depth[b]);
  const donated = new Set<number>();
  const donorOf = new Map<number, number>();
  let added = 0;
  for (const i of order) {
    const bone = bones[i];
    const pi = parentIndex[i];
    if (!bone.name || !weighted[i] || tracked(i) || ancestorOfTracked[i]) continue;
    if (pi >= 0 && (tracked(pi) || donated.has(pi))) continue;
    // 沿父链找最近的「已被带动」祖先：
    //  - 祖先有轨且不是根骨 → 本骨已随父链刚体继承，无需补（裙摆下段链的常态）
    //  - 祖先已补 → 沿用同一供体，让裙摆/飘带/头纱整条链跟随它的挂载点，
    //    否则链子末端的骨按距离选到会选到腿骨，走路时整条像翅膀一样乱甩
    let donorIdx = -1;
    let inherited = false;
    for (let p = pi; p >= 0; p = parentIndex[p]) {
      if (tracked(p)) { inherited = !isRootOnlyBone(bones[p].name); break; }
      if (donated.has(p)) { donorIdx = donorOf.get(p) ?? -1; break; }
    }
    if (inherited) continue;
    if (donorIdx < 0) {
      let best = Infinity;
      for (let j = 0; j < bones.length; j++) {
        if (!tracked(j) || isRootOnlyBone(bones[j].name)) continue;
        const d = bindWorldPos[i].distanceToSquared(bindWorldPos[j]);
        if (d < best) { best = d; donorIdx = j; }
      }
    }
    const donor = donorIdx >= 0 ? quatTracks.get(bones[donorIdx].name) : undefined;
    if (!donor) continue;
    // q_aux(t) = qBind_aux · qBind_donor⁻¹ · q_donor(t)：把供体局部增量叠到自己的绑定旋转上
    const qb = bindLocalQ[i];
    const qbdInv = bindLocalQ[donorIdx].clone().invert();
    const q = new THREE.Quaternion(), out = new THREE.Quaternion(), prev = new THREE.Quaternion();
    const values = new Float32Array(donor.times.length * 4);
    for (let k = 0; k < donor.times.length; k++) {
      q.fromArray(donor.values, k * 4);
      out.copy(qb).multiply(qbdInv).multiply(q);
      if (k > 0 && prev.dot(out) < 0) { out.x *= -1; out.y *= -1; out.z *= -1; out.w *= -1; }
      prev.copy(out);
      out.toArray(values, k * 4);
    }
    clip.tracks.push(new THREE.QuaternionKeyframeTrack(`.bones[${bone.name}].quaternion`, Array.from(donor.times), Array.from(values)));
    donated.add(i);
    donorOf.set(i, donorIdx);
    added++;
  }
  return added;
}

/** 绑定位姿下脚尖相对脚踝的 Z 向：+Z 模型和 MMD 传统 -Z 动作的走跑相位相反。 */
export function bindPoseForwardZ(mesh: THREE.SkinnedMesh): number {
  const bind = mesh.userData.bindPose as THREE.Vector3[] | undefined;
  if (!mesh.skeleton?.bones.length || !bind) return 0;
  const index = new Map(mesh.skeleton.bones.map((bone, i) => [bone, i]));
  const world = new Map<THREE.Bone, THREE.Vector3>();
  const positionOf = (bone: THREE.Bone): THREE.Vector3 => {
    const cached = world.get(bone);
    if (cached) return cached;
    const own = bind[index.get(bone) ?? -1] ?? bone.position;
    const parent = bone.parent as THREE.Bone | null;
    const pos = parent?.isBone ? positionOf(parent).clone().add(own) : own.clone();
    world.set(bone, pos);
    return pos;
  };
  const byKey = new Map<string, THREE.Bone>();
  for (const bone of mesh.skeleton.bones) {
    const key = normalizeBoneKey(bone.name);
    if (!byKey.has(key)) byKey.set(key, bone);
  }
  let z = 0;
  let count = 0;
  for (const side of ["L", "R"] as const) {
    const foot = byKey.get(`foot${side}`);
    const toe = byKey.get(`toe${side}`);
    if (!foot || !toe) continue;
    z += positionOf(toe).z - positionOf(foot).z;
    count += 1;
  }
  return count ? z / count : 0;
}

/** 把走跑动作的整根骨骼 yaw 转半圈：保持四肢相对相位不变，只改正整只身体的朝向/步法方向。 */
export function yawRotateRootMotion(clip: THREE.AnimationClip, mesh: THREE.SkinnedMesh, yaw = Math.PI): THREE.AnimationClip {
  const topBones = mesh.skeleton.bones.filter((bone) => !(bone.parent as THREE.Bone | null)?.isBone);
  if (!topBones.length) return clip;
  const yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const bindPose = mesh.userData.bindPose as THREE.Vector3[] | undefined;
  const scratch = new THREE.Vector3();
  const rest = new THREE.Vector3();
  for (const bone of topBones) {
    const quaternionName = `.bones[${bone.name}].quaternion`;
    let quaternionTrack = clip.tracks.find((track) => track.name === quaternionName);
    if (!quaternionTrack) {
      quaternionTrack = new THREE.QuaternionKeyframeTrack(quaternionName, [0], [yawQuat.x, yawQuat.y, yawQuat.z, yawQuat.w]);
      clip.tracks.push(quaternionTrack);
    } else {
      const q = new THREE.Quaternion();
      for (let i = 0; i < quaternionTrack.values.length; i += 4) {
        q.fromArray(quaternionTrack.values, i).premultiply(yawQuat);
        q.toArray(quaternionTrack.values, i);
      }
    }

    const positionName = `.bones[${bone.name}].position`;
    const positionTrack = clip.tracks.find((track) => track.name === positionName);
    const boneIndex = mesh.skeleton.bones.indexOf(bone);
    const base = bindPose?.[boneIndex] ?? bone.position;
    if (positionTrack && base) {
      rest.copy(base);
      for (let i = 0; i + 2 < positionTrack.values.length; i += 3) {
        scratch.fromArray(positionTrack.values, i).sub(rest).applyQuaternion(yawQuat).add(rest);
        scratch.toArray(positionTrack.values, i);
      }
    }
  }
  clip.resetDuration();
  return clip;
}

/** 保证动作停止/切换时顶层根骨旋转仍由当前动作接管，避免上一段走跑校正残留到站姿。 */
export function ensureRootRotationTrack(clip: THREE.AnimationClip, mesh: THREE.SkinnedMesh): THREE.AnimationClip {
  const topBones = mesh.skeleton?.bones.filter((bone) => !(bone.parent as THREE.Bone | null)?.isBone) ?? [];
  for (const bone of topBones) {
    const quaternionName = `.bones[${bone.name}].quaternion`;
    if (clip.tracks.some((track) => track.name === quaternionName)) continue;
    clip.tracks.push(new THREE.QuaternionKeyframeTrack(quaternionName, [0], [0, 0, 0, 1]));
  }
  clip.resetDuration();
  return clip;
}

function shouldYawCorrectVmdForRig(mesh: THREE.SkinnedMesh): boolean {
  return bindPoseForwardZ(mesh) > 0.05;
}

export function suppressHorizontalRootMotion(clip: THREE.AnimationClip, mesh?: THREE.SkinnedMesh): boolean {
  let suppressed = false;
  for (const track of clip.tracks) {
    const match = track.name.match(/^\.bones\[(.+)\]\.position$/);
    if (!match || !isRootMotionBone(match[1]) || track.getValueSize() !== 3 || track.values.length < 3) continue;
    const values = track.values as Float32Array;
    const index = mesh?.skeleton.bones.findIndex((bone) => bone.name === match[1]) ?? -1;
    const rest = index >= 0 ? (mesh?.userData.bindPose as THREE.Vector3[] | undefined)?.[index] : undefined;
    const x = rest?.x ?? values[0];
    const z = rest?.z ?? values[2];
    for (let i = 0; i + 2 < values.length; i += 3) {
      values[i] = x;
      values[i + 2] = z;
    }
    suppressed = true;
  }
  return suppressed;
}
