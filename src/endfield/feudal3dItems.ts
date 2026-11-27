import * as THREE from "three";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { readFeudal3dProjectText } from "../feudal3dProjectFile";
import { bodyGeometry, decodeMesh, worldMatrix, type NativeBody, type SourceMesh } from "../feudal3dNative";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "../feudal3dSheet";
import { geometryFromObj } from "./objMesh";
import type { ItemRamp } from "./itemRamps";
import type { AssemblyMotor } from "../feudal3dMotor";

/** 物品栏一条。weapon=武器 obj；prop=models 里的物品网格；project=最近打开的 .f3d.json；eng=内置工程结构（梯/坡）。 */
export type Feudal3dItem = {
  id: string;
  key: string;
  name: string;
  hasMesh: boolean;
  source?: "weapon" | "prop" | "project" | "part" | "eng" | "lazy";
  /** 零件所在的 .f3d.json，编辑时打开这份项目 */
  projectPath?: string;
  /** 最近项目自带缩略图，不走零件缩略图接口 */
  thumb?: string;
  /** 工程物品自带的可行走斜面：摆上地面后人能沿坡走上去 */
  ramp?: ItemRamp;
};

/** mm → 场景单位：MMD 角色身高约 20 units ≈ 1.6m，即 1 unit ≈ 8cm */
export const FEUDAL3D_MM_TO_UNIT = 1 / 8;
const MM_TO_UNIT = FEUDAL3D_MM_TO_UNIT;

const geometryCache = new Map<string, THREE.BufferGeometry>();
const weaponMapCache = new Map<string, THREE.Texture | null>();

/** 在 Feudal3D 里编辑保存后，清掉对应项目的几何缓存（下次取物/刷新时重建）。
 * 零件键不带项目路径，传 path 时整库清最稳——重取只是一次本地 fetch + 求值。 */
export function invalidateFeudal3dGeometry(projectPath?: string) {
  if (projectPath) projectGeometryCache.delete(projectPath);
  geometryCache.clear();
}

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

export async function fetchFeudal3dItems(): Promise<{ items: Feudal3dItem[]; project: string; projectPath: string }> {
  const r = await fetch("/api/endfield/feudal3d-items");
  if (!r.ok) throw new Error("物品清单接口失败");
  return (await r.json()) as { items: Feudal3dItem[]; project: string; projectPath: string };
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

/** 拉取并解码零件网格为 BufferGeometry（模块级缓存，同一零件只解析一次）。
 * 零件带实体定义时按体重建并把 body.color 烘进顶点色；只有量化网格时退回整件解码。 */
export async function loadFeudal3dItemGeometry(key: string): Promise<THREE.BufferGeometry> {
  const cached = geometryCache.get(key);
  if (cached) return cached;
  const r = await fetch(`/api/endfield/feudal3d-item-mesh?part=${encodeURIComponent(key)}`);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "零件网格加载失败");
  const data = (await r.json()) as { name: string; mesh: SourceMesh } & ProjectPart;
  let geometry = coloredPartGeometry(data);
  if (!geometry && data.mesh) geometry = decodeSourceMesh(data.mesh);
  if (!geometry) throw new Error("零件网格加载失败");
  geometryCache.set(key, geometry);
  return geometry;
}

/** mm→units + 转 Y 朝上（不居中不落地，装配子件共用这一步保证彼此位置对齐） */
function mmOrientToScene(geometry: THREE.BufferGeometry): void {
  const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < attr.count; i++) {
    attr.setXYZ(i, attr.getX(i) * MM_TO_UNIT, attr.getY(i) * MM_TO_UNIT, attr.getZ(i) * MM_TO_UNIT);
  }
  attr.needsUpdate = true;
  geometry.rotateX(-Math.PI / 2);
}

/** 收尾：按 36° 折角拆法线（CAD 硬边模型直接平均会把平面拉成鼓包）并记录 mmPerUnit */
function finishSceneGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const creased = toCreasedNormals(geometry, Math.PI / 5);
  geometry.dispose();
  creased.userData.mmPerUnit = 1 / MM_TO_UNIT;
  return creased;
}

/** mm、Z 朝上的网格 → 场景几何：mm→units、转 Y 朝上、落地在 y=0、XZ 居中原点 */
function sceneGeometryFromMmZUp(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  mmOrientToScene(geometry);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox ?? new THREE.Box3();
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  geometry.translate(-cx, -box.min.y, -cz);
  return finishSceneGeometry(geometry);
}

/** f3d 量化网格 → 场景几何 */
function decodeSourceMesh(mesh: SourceMesh): THREE.BufferGeometry {
  const decoded = decodeMesh(mesh);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(decoded.positions, 3));
  geometry.setIndex(decoded.indices);
  return sceneGeometryFromMmZUp(geometry);
}

type ProjectComponent = {
  id?: string;
  parentId?: string;
  name?: string;
  path?: string;
  configuration?: string;
  assembly?: boolean;
  suppressed?: boolean;
  hidden?: boolean;
  fixed?: boolean;
  transformSI?: number[];
};

/** 游戏里驱动装配体电机/辨认父子层级所需的快照元数据。几何仍按加载时的位姿烘焙，运动时只把求解出的增量矩阵套到场景节点上。 */
export type Feudal3dAssemblyData = {
  components: (Omit<ProjectComponent, "id" | "parentId" | "name" | "fixed"> & { id: string; parentId: string; name: string; fixed: boolean })[];
  mates: { type: string; suppressed?: boolean; entities: { componentId: string; parametersSI?: number[]; parametersFrame?: string }[] }[];
  motors: AssemblyMotor[];
  /** 整装配归一化平移（场景单位）：几何坐标 = mm/Z-up→场景后再加它，电机增量矩阵要按它共轭 */
  sceneOffset: [number, number, number];
};

type ProjectPart = {
  nativeBodies?: NativeBody[];
  sheet?: Feudal3dSheetSpec | null;
  mesh?: SourceMesh;
  bodyMeshes?: SourceMesh[];
};

/** 装配体的单个可渲染子件（装配坐标系内，与整件合并几何共用同一归一化） */
export type Feudal3dSubPart = {
  name: string;
  partKey?: string;
  geometry: THREE.BufferGeometry;
  /** 对应快照 components[] 的实例 id；多实例同零件靠它区分 */
  componentId?: string;
  /** 装配层级里的父级组件 id（空串=直接在总装下） */
  componentParentId?: string;
  /** 本装配的运动/层级元数据（同一项目内所有子件共享同一引用） */
  assembly?: Feudal3dAssemblyData;
};

export type Feudal3dProjectModel = { geometry: THREE.BufferGeometry; subParts: Feudal3dSubPart[]; assembly?: Feudal3dAssemblyData };

const projectGeometryCache = new Map<string, Feudal3dProjectModel>();

/** 无颜色的体在彩色合并里填的默认色（与建模器 COLOR_BODY 一致） */
const DEFAULT_PART_COLOR = new THREE.Color("#98a2ae");

/** 体颜色字符串（#rgb/#rrggbb 等 CSS 色）→ THREE.Color；没配色返回 null */
function bodyFillColor(body: NativeBody): THREE.Color | null {
  const raw = typeof body.color === "string" ? body.color.trim() : "";
  if (!raw) return null;
  try {
    return new THREE.Color(raw);
  } catch {
    return null;
  }
}

type ColoredGeometry = { geometry: THREE.BufferGeometry; fill: THREE.Color | null };

/** 旧工程存盘数据的两种退化形态，归一化成 bodyGeometry 能求值的样子：
 * 负深度拉伸 = 反向拉伸（原点沿轴平移、深度取正）；
 * 首尾同点的旋转轮廓去重后不足 3 点 = 零厚度回转面，补一条约 1mm 的边。 */
function evaluableBody(body: NativeBody): NativeBody {
  if (body.type === "extrusion" && body.depth < 0) {
    const axis = new THREE.Vector3().fromArray(body.axis);
    if (axis.lengthSq() > 1e-12) {
      axis.normalize();
      const origin = new THREE.Vector3().fromArray(body.origin).addScaledVector(axis, body.depth);
      return { ...body, origin: origin.toArray(), depth: -body.depth };
    }
  }
  if (body.type === "revolve" && Array.isArray(body.profile) && body.profile.length >= 2) {
    const pts = body.profile.slice();
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-8) pts.pop();
    if (pts.length >= 1 && pts.length < 3) {
      const span = Math.max(1, Math.hypot(...pts.map((p) => Math.hypot(p[0], p[1]))) * 1e-3);
      while (pts.length < 3) pts.push([pts[0][0], pts[0][1] + span]);
      return { ...body, profile: pts };
    }
  }
  return body;
}

function geometryFromDecoded(positions: number[], indices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

function partLocalGeometries(row: ProjectPart, stats?: { total: number; ok: number }): ColoredGeometry[] {
  const out: ColoredGeometry[] = [];
  if (row.sheet) {
    try {
      out.push({ geometry: buildSheetGeometry(sheetSpecToSheetPart(row.sheet)).geometry, fill: DEFAULT_PART_COLOR });
      return out;
    } catch {
      /* 钣金画不出来时改用实体或量化网格 */
    }
  }
  const bodies = row.nativeBodies ?? [];
  if (stats) stats.total = bodies.length;
  for (const body of bodies) {
    try {
      // importedBody 顶点色由 bodyGeometry 写进 color 属性；其余按体配色填充
      out.push({ geometry: bodyGeometry(evaluableBody(body)), fill: bodyFillColor(body) ?? DEFAULT_PART_COLOR });
      if (stats) stats.ok++;
    } catch {
      /* 单个实体失败不影响其余 */
    }
  }
  if (out.length) return out;
  const meshes = row.bodyMeshes?.length ? row.bodyMeshes : row.mesh ? [row.mesh] : [];
  for (const mesh of meshes) {
    try {
      const decoded = decodeMesh(mesh);
      out.push({ geometry: geometryFromDecoded(decoded.positions, decoded.indices), fill: DEFAULT_PART_COLOR });
    } catch {
      /* 跳过坏网格 */
    }
  }
  return out;
}

function appendTransformed(
  positions: number[],
  indices: number[],
  colors: number[],
  geometry: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  fill: THREE.Color | null,
) {
  const pos = geometry.getAttribute("position");
  const col = geometry.getAttribute("color");
  const index = geometry.getIndex();
  if (!pos) {
    geometry.dispose();
    return;
  }
  const point = new THREE.Vector3();
  const base = positions.length / 3;
  for (let i = 0; i < pos.count; i++) {
    point.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(matrix);
    positions.push(point.x, point.y, point.z);
    if (col) colors.push(col.getX(i), col.getY(i), col.getZ(i));
    else {
      const c = fill ?? DEFAULT_PART_COLOR;
      colors.push(c.r, c.g, c.b);
    }
  }
  if (index) {
    for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i));
  } else {
    for (let i = 0; i < pos.count; i++) indices.push(base + i);
  }
  geometry.dispose();
}

/** 把零件的体拼成单件带色几何（单位矩阵）；半数以上体求值失败时退回 null 让调用方用整件量化网格。 */
function coloredPartGeometry(row: ProjectPart): THREE.BufferGeometry | null {
  const stats = { total: 0, ok: 0 };
  const entries = partLocalGeometries(row, stats);
  if (!entries.length) return null;
  // 有实体定义但大半画不出来时，宁可整件灰也不要缺胳膊少腿
  if (stats.total > 0 && stats.ok * 2 < stats.total) return null;
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  const identity = new THREE.Matrix4();
  for (const { geometry, fill } of entries) appendTransformed(positions, indices, colors, geometry, identity, fill);
  if (indices.length < 3) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return sceneGeometryFromMmZUp(geometry);
}

/** 最近项目整装配 → 合并几何 + 逐组件几何（mm、按组件位姿拼好，共享同一落地居中归一化）。
 * 逐组件几何让小镇里能单选子零件、单独隐藏/透明；组件都用同一套坐标，视觉上与合并件重合。 */
export async function loadFeudal3dProjectModel(filePath: string): Promise<Feudal3dProjectModel> {
  const cached = projectGeometryCache.get(filePath);
  if (cached) return cached;
  const text = await readFeudal3dProjectText(filePath);
  const proj = JSON.parse(text) as {
    components?: ProjectComponent[];
    parts?: Record<string, ProjectPart>;
    mates?: Feudal3dAssemblyData["mates"];
    motors?: AssemblyMotor[];
  };
  const parts = proj.parts ?? {};
  const components = Array.isArray(proj.components) ? proj.components : [];
  type Acc = { positions: number[]; indices: number[]; colors: number[] };
  type Entry = { acc: Acc; name?: string; partKey?: string; comp?: ProjectComponent | null };
  const bake = (includeHidden: boolean): { total: Acc; entries: Entry[] } => {
    const total: Acc = { positions: [], indices: [], colors: [] };
    const entries: Entry[] = [];
    const usable = components.filter((comp) => !comp.assembly && !comp.suppressed && (includeHidden || !comp.hidden));
    const rows = usable.length
      ? usable.map((comp) => ({
          comp,
          key: `${comp.path}|${comp.configuration || "默认"}`,
          row: parts[`${comp.path}|${comp.configuration || "默认"}`],
          matrix: worldMatrix(comp.transformSI),
        }))
      : Object.keys(parts).map((key) => ({ comp: null, key, row: parts[key], matrix: new THREE.Matrix4() }));
    for (const { comp, key, row, matrix } of rows) {
      if (!row) continue;
      const acc: Acc = { positions: [], indices: [], colors: [] };
      for (const { geometry, fill } of partLocalGeometries(row)) {
        appendTransformed(acc.positions, acc.indices, acc.colors, geometry, matrix, fill);
      }
      const base = total.positions.length / 3;
      total.positions.push(...acc.positions);
      total.colors.push(...acc.colors);
      for (const i of acc.indices) total.indices.push(i + base);
      if (acc.indices.length >= 3) {
        entries.push({ acc, name: comp?.name || comp?.path?.split("/").pop() || key, partKey: key, comp });
      }
    }
    return { total, entries };
  };
  let { total, entries } = bake(false);
  if (total.indices.length < 3) ({ total, entries } = bake(true));
  if (total.indices.length < 3) throw new Error("这个项目没有可放进空间的网格");
  // 整装配归一化一次，子件复用同一平移量，保证逐件渲染与合并件对齐
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(total.positions, 3));
  merged.setIndex(total.indices);
  merged.setAttribute("color", new THREE.Float32BufferAttribute(total.colors, 3));
  mmOrientToScene(merged);
  merged.computeBoundingBox();
  const box = merged.boundingBox ?? new THREE.Box3();
  const ox = -(box.min.x + box.max.x) / 2;
  const oy = -box.min.y;
  const oz = -(box.min.z + box.max.z) / 2;
  const assembly: Feudal3dAssemblyData = {
    components: components
      .filter((comp): comp is ProjectComponent & { id: string } => Boolean(comp?.id))
      .map((comp) => ({
        ...comp,
        id: comp.id,
        parentId: comp.parentId ?? "",
        name: comp.name || comp.id,
        fixed: Boolean(comp.fixed),
      })),
    mates: Array.isArray(proj.mates) ? proj.mates : [],
    motors: Array.isArray(proj.motors) ? proj.motors : [],
    sceneOffset: [ox, oy, oz],
  };
  const subParts: Feudal3dSubPart[] = entries.map(({ acc, name, partKey, comp }) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(acc.positions, 3));
    g.setIndex(acc.indices);
    g.setAttribute("color", new THREE.Float32BufferAttribute(acc.colors, 3));
    mmOrientToScene(g);
    g.translate(ox, oy, oz);
    return {
      name: name || "零件",
      partKey,
      componentId: comp?.id,
      componentParentId: comp?.parentId ?? "",
      assembly,
      geometry: finishSceneGeometry(g),
    };
  });
  merged.translate(ox, oy, oz);
  const model = { geometry: finishSceneGeometry(merged), subParts, assembly };
  projectGeometryCache.set(filePath, model);
  return model;
}

/** 最近项目整装配烘成一件可拿在手上的网格（mm、按组件位姿拼好，再落到场景地面）。 */
export async function loadFeudal3dProjectGeometry(filePath: string): Promise<THREE.BufferGeometry> {
  return (await loadFeudal3dProjectModel(filePath)).geometry;
}
