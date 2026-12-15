import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Canvas, type ThreeEvent } from "@react-three/fiber";
import { GizmoHelper, GizmoViewport, Grid, OrbitControls, TransformControls } from "@react-three/drei";
import * as THREE from "three";
import { mergeBufferGeometries, STLExporter } from "three-stdlib";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";

/**
 * 机械组合建模：用机械基础零件（紧固件、传动件、支承导向件等）拼装装配体。
 * 零件位置单位为毫米，Y 轴向上，地面网格在 y=0 平面。
 */

type Vec3 = [number, number, number];

type PartType =
  | "hexBolt"
  | "hexNut"
  | "washer"
  | "spurGear"
  | "rack"
  | "pulley"
  | "coupling"
  | "shaft"
  | "parallelKey"
  | "dowelPin"
  | "bearing"
  | "linearRail"
  | "linearCarriage"
  | "flange"
  | "bracket"
  | "spring"
  | "motor";
type NodeKind = "part" | "group";
type TransformMode = "translate" | "rotate" | "scale";
type DriveKind = "rotate" | "linear";
type DriveMode = "continuous" | "cycle";
type MateType = "gearGear" | "gearRack";

interface PartDrive {
  kind: DriveKind;
  /** 旋转：°/s；平移：mm/s。可正可负。 */
  speed: number;
  /** 连续运动，或正转/反转（前进/后退）往复循环。 */
  mode?: DriveMode;
  /** 往复模式的正转角度（旋转）或前进距离（平移）。 */
  forward?: number;
  /** 往复模式的反转角度（旋转）或后退距离（平移）。 */
  reverse?: number;
  /** 往复模式是否循环；false 表示走完一正一反后停下。 */
  loop?: boolean;
}

interface CycleState {
  direction: 1 | -1;
  traveled: number;
  finished: boolean;
}

interface Mate {
  id: string;
  type: MateType;
  a: string;
  b: string;
}

interface SceneState {
  nodes: SceneNode[];
  mates: Mate[];
}

interface SceneNode {
  id: string;
  kind: NodeKind;
  /** 只有 part 节点有类型；group 节点为 undefined。 */
  type?: PartType;
  name: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  parentId: string | null;
  /** 固定的零件不参与运动，也不允许手动移动。 */
  fixed?: boolean;
  /** 零件自带的驱动（旋转绕本地 Y 轴，平移沿本地 X 轴）。 */
  drive?: PartDrive;
}

interface SceneFile {
  kind: string;
  version: number;
  nodes: SceneNode[];
  mates?: Mate[];
}

const STORAGE_KEY = "mech-assembly-scene-v1";
const SCENE_KIND = "mech-assembly.scene";
const ROTATION_SNAP_DEG = 15;
const GEAR_TEETH = 14;
/** 直齿轮 m2·z14 的节圆半径（mm）；齿条 m2 与之相配。 */
const GEAR_PITCH_RADIUS_MM = 14;
const GEAR_ROOT_RADIUS_MM = 11.5;
const GEAR_TIP_RADIUS_MM = 16;
/** 齿轮一个齿的中心相对多边形起点的角度偏移（齿形按 0.16/0.34 对称在 0.25 处）。 */
const GEAR_TOOTH_CENTER_OFFSET = ((Math.PI * 2) / GEAR_TEETH) * 0.25;
/** 齿轮转 1° 对应的齿条平移量（mm）。 */
const GEAR_ROT_TO_RACK_MM_PER_DEG = (Math.PI * GEAR_PITCH_RADIUS_MM) / 180;
/** 两个同规格直齿轮外啮合，转向相反。 */
const GEAR_GEAR_RATIO = -1;
const RACK_TEETH = 9;
const RACK_PITCH_MM = Math.PI * 2;
const RACK_BASE_HEIGHT_MM = 7;
const RACK_TOOTH_HEIGHT_MM = 5;
const RACK_DEPTH_MM = 12;
const RACK_LENGTH_MM = 60;
/** 齿条几何居中后，节线在本地 Y 上的高度。 */
const RACK_PITCH_LINE_LOCAL_Y = RACK_BASE_HEIGHT_MM / 2;

const PART_ORDER: PartType[] = [
  "hexBolt",
  "hexNut",
  "washer",
  "spurGear",
  "rack",
  "pulley",
  "coupling",
  "shaft",
  "parallelKey",
  "dowelPin",
  "bearing",
  "linearRail",
  "linearCarriage",
  "flange",
  "bracket",
  "spring",
  "motor",
];

const PART_META: Record<PartType, { label: string; spec: string; color: string }> = {
  hexBolt: { label: "六角螺栓", spec: "M10×30", color: "#98a7b6" },
  hexNut: { label: "六角螺母", spec: "M10", color: "#8b9aaa" },
  washer: { label: "平垫圈", spec: "M10", color: "#b5a06a" },
  spurGear: { label: "直齿轮", spec: "m2 · z14", color: "#c2a65c" },
  rack: { label: "齿条", spec: "m2 · 60", color: "#b59f63" },
  pulley: { label: "带轮", spec: "Ø50 · V 带", color: "#c7a85e" },
  coupling: { label: "联轴器", spec: "Ø44 法兰式", color: "#8fa0b1" },
  shaft: { label: "传动轴", spec: "Ø10×70", color: "#b3bfca" },
  parallelKey: { label: "平键", spec: "8×7×36", color: "#a28f5e" },
  dowelPin: { label: "圆柱销", spec: "Ø6×24", color: "#a7b4c0" },
  bearing: { label: "深沟球轴承", spec: "6204 近似", color: "#a9b6c4" },
  linearRail: { label: "直线导轨", spec: "120×24", color: "#9aa8b6" },
  linearCarriage: { label: "滑块", spec: "46×54", color: "#8395a5" },
  flange: { label: "法兰盘", spec: "Ø60 · 6 孔", color: "#94a3b2" },
  bracket: { label: "L 型支架", spec: "30×25×18", color: "#8b9bab" },
  spring: { label: "压缩弹簧", spec: "Ø24×44", color: "#7f8fa0" },
  motor: { label: "电机", spec: "Ø44 机身", color: "#7d92a5" },
};

/** 旧版几何零件（方块/圆柱/球…）场景的兼容映射。 */
const LEGACY_PART_TYPES: Record<string, PartType> = {
  box: "flange",
  cylinder: "shaft",
  sphere: "bearing",
  cone: "dowelPin",
  torus: "washer",
  gear: "spurGear",
};

const TAU = Math.PI * 2;

function mergePartGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  const merged = mergeBufferGeometries(prepared);
  if (!merged) throw new Error("机械零件几何体合并失败");
  return merged;
}

/** 2D 轮廓沿厚度方向挤出成沿 Y 轴的实体（机械零件的常见朝向）。 */
function extrudeAlongY(shape: THREE.Shape, thickness: number): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 40,
  });
  geometry.translate(0, 0, -thickness / 2);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function makeRingGeometry(outer: number, inner: number, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, TAU, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, TAU, true);
  shape.holes.push(hole);
  return extrudeAlongY(shape, thickness);
}

function makeHexBoltGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const head = new THREE.CylinderGeometry(9.3, 9.3, 6, 6);
  head.translate(0, 15, 0);
  parts.push(head);
  const shank = new THREE.CylinderGeometry(5, 5, 30, 28);
  shank.translate(0, -3, 0);
  parts.push(shank);
  // 螺纹段：几圈略大的细圆盘，看起来有牙纹
  for (let i = 0; i < 6; i += 1) {
    const ridge = new THREE.CylinderGeometry(5.55, 5.55, 1.1, 20);
    ridge.translate(0, -16.5 + i * 2.2, 0);
    parts.push(ridge);
  }
  return mergePartGeometries(parts);
}

function makeHexNutGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const radius = 9.3;
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * TAU + Math.PI / 6;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, 5.2, 0, TAU, true);
  shape.holes.push(hole);
  return extrudeAlongY(shape, 8.2);
}

function makeSpurGearGeometry(): THREE.BufferGeometry {
  const teeth = GEAR_TEETH;
  const rootR = GEAR_ROOT_RADIUS_MM;
  const tipR = GEAR_TIP_RADIUS_MM;
  const bore = 5.5;
  const thickness = 7;
  const shape = new THREE.Shape();
  const step = TAU / teeth;
  for (let i = 0; i < teeth; i += 1) {
    const a = i * step;
    const points: Array<[number, number]> = [
      [Math.cos(a) * rootR, Math.sin(a) * rootR],
      [Math.cos(a + step * 0.16) * tipR, Math.sin(a + step * 0.16) * tipR],
      [Math.cos(a + step * 0.34) * tipR, Math.sin(a + step * 0.34) * tipR],
      [Math.cos(a + step * 0.5) * rootR, Math.sin(a + step * 0.5) * rootR],
    ];
    points.forEach(([x, y], index) => {
      if (i === 0 && index === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    });
  }
  shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, bore, 0, TAU, true);
  shape.holes.push(hole);
  const body = extrudeAlongY(shape, thickness);
  const hub = makeRingGeometry(9.5, bore, 11);
  return mergePartGeometries([body, hub]);
}

function makeRackGeometry(): THREE.BufferGeometry {
  const halfLength = RACK_LENGTH_MM / 2;
  const baseY = RACK_BASE_HEIGHT_MM;
  const toothHeight = RACK_TOOTH_HEIGHT_MM;
  const pitch = RACK_PITCH_MM;
  const rootHalfWidth = 2;
  const tipHalfWidth = 1.3;
  const shape = new THREE.Shape();
  shape.moveTo(-halfLength, 0);
  shape.lineTo(halfLength, 0);
  shape.lineTo(halfLength, baseY);
  const centers = Array.from(
    { length: RACK_TEETH },
    (_, index) => (index - (RACK_TEETH - 1) / 2) * pitch,
  );
  for (let i = centers.length - 1; i >= 0; i -= 1) {
    const center = centers[i];
    shape.lineTo(center + rootHalfWidth, baseY);
    shape.lineTo(center + tipHalfWidth, baseY + toothHeight);
    shape.lineTo(center - tipHalfWidth, baseY + toothHeight);
    shape.lineTo(center - rootHalfWidth, baseY);
  }
  shape.lineTo(-halfLength, baseY);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: RACK_DEPTH_MM, bevelEnabled: false });
  geometry.translate(0, 0, -RACK_DEPTH_MM / 2);
  return geometry;
}

function makePulleyGeometry(): THREE.BufferGeometry {
  const profile: Array<[number, number]> = [
    [6, -10],
    [12, -10],
    [12, -8],
    [25, -8],
    [25, -4],
    [21, 0],
    [25, 4],
    [25, 8],
    [12, 8],
    [12, 10],
    [6, 10],
    [6, -10],
  ];
  const points = profile.map(([radius, y]) => new THREE.Vector2(radius, y));
  return new THREE.LatheGeometry(points, 48);
}

function makeCouplingGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const flange = new THREE.CylinderGeometry(22, 22, 8, 40);
    flange.translate(0, side * 4, 0);
    parts.push(flange);
    const hub = new THREE.CylinderGeometry(11, 11, 22, 32);
    hub.translate(0, side * 17, 0);
    parts.push(hub);
  }
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * TAU;
    const bolt = new THREE.CylinderGeometry(2.6, 2.6, 26, 12);
    bolt.translate(Math.cos(angle) * 16, 0, Math.sin(angle) * 16);
    parts.push(bolt);
  }
  return mergePartGeometries(parts);
}

function makeBearingGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [makeRingGeometry(22, 17, 7), makeRingGeometry(11, 5, 7)];
  for (let i = 0; i < 8; i += 1) {
    const angle = (i / 8) * TAU;
    const ball = new THREE.SphereGeometry(3, 16, 12);
    ball.translate(Math.cos(angle) * 14, 0, Math.sin(angle) * 14);
    parts.push(ball);
  }
  return mergePartGeometries(parts);
}

function makeLinearRailGeometry(): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(120, 8, 24);
  base.translate(0, -3, 0);
  const ridge = new THREE.BoxGeometry(120, 6, 12);
  ridge.translate(0, 4, 0);
  return mergePartGeometries([base, ridge]);
}

function makeLinearCarriageGeometry(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(36, 20, 44);
  body.translate(0, -3, 0);
  const top = new THREE.BoxGeometry(46, 6, 54);
  top.translate(0, 10, 0);
  return mergePartGeometries([body, top]);
}

function makeFlangeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, 30, 0, TAU, false);
  const bore = new THREE.Path();
  bore.absarc(0, 0, 12, 0, TAU, true);
  shape.holes.push(bore);
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * TAU;
    const hole = new THREE.Path();
    hole.absarc(Math.cos(angle) * 22, Math.sin(angle) * 22, 3.5, 0, TAU, true);
    shape.holes.push(hole);
  }
  return extrudeAlongY(shape, 8);
}

function makeMotorGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(22, 22, 50, 40);
  const shaft = new THREE.CylinderGeometry(4.5, 4.5, 20, 20);
  shaft.translate(0, 35, 0);
  const base = new THREE.BoxGeometry(52, 8, 48);
  base.translate(0, -29, 0);
  return mergePartGeometries([body, shaft, base]);
}

class HelixCurve extends THREE.Curve<THREE.Vector3> {
  constructor(private readonly radius: number, private readonly turns: number, private readonly height: number) {
    super();
  }

  getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const angle = t * this.turns * TAU;
    return target.set(Math.cos(angle) * this.radius, (t - 0.5) * this.height, Math.sin(angle) * this.radius);
  }
}

function makeSpringGeometry(): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new HelixCurve(12, 5, 44), 280, 1.6, 8, false);
}

function makeBracketGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(30, 0);
  shape.lineTo(30, 5);
  shape.lineTo(5, 5);
  shape.lineTo(5, 25);
  shape.lineTo(0, 25);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 18,
    bevelEnabled: false,
  });
  return geometry;
}

function makePartGeometry(type: PartType): THREE.BufferGeometry {
  switch (type) {
    case "hexBolt":
      return makeHexBoltGeometry();
    case "hexNut":
      return makeHexNutGeometry();
    case "washer":
      return makeRingGeometry(10, 5, 2.6);
    case "spurGear":
      return makeSpurGearGeometry();
    case "rack":
      return makeRackGeometry();
    case "pulley":
      return makePulleyGeometry();
    case "coupling":
      return makeCouplingGeometry();
    case "shaft":
      return new THREE.CylinderGeometry(5, 5, 70, 28);
    case "parallelKey":
      return new THREE.BoxGeometry(36, 7, 9);
    case "dowelPin":
      return new THREE.CylinderGeometry(3, 3, 24, 24);
    case "bearing":
      return makeBearingGeometry();
    case "linearRail":
      return makeLinearRailGeometry();
    case "linearCarriage":
      return makeLinearCarriageGeometry();
    case "flange":
      return makeFlangeGeometry();
    case "bracket":
      return makeBracketGeometry();
    case "spring":
      return makeSpringGeometry();
    case "motor":
      return makeMotorGeometry();
  }
}

const geometryCache = new Map<PartType, THREE.BufferGeometry>();

function partGeometry(type: PartType): THREE.BufferGeometry {
  let geometry = geometryCache.get(type);
  if (!geometry) {
    geometry = makePartGeometry(type);
    geometry.center();
    geometry.computeBoundingBox();
    geometryCache.set(type, geometry);
  }
  return geometry;
}

const thumbCache = new Map<PartType, string>();
const THUMB_SIZE = 128;

/** 用离屏 WebGL 给每种机械零件拍一张等轴测缩略图（透明底 PNG data URL）。 */
function renderPartThumbnails(): Partial<Record<PartType, string>> {
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_SIZE;
  canvas.height = THUMB_SIZE;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(THUMB_SIZE, THUMB_SIZE, false);
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8795a5, 2.0));
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
  keyLight.position.set(4, 6, 5);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(0xdbe6f2, 0.9);
  fillLight.position.set(-5, 1, -4);
  scene.add(fillLight);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 4000);
  const viewDirection = new THREE.Vector3(1, 0.78, 1.25).normalize();
  const result: Partial<Record<PartType, string>> = {};

  for (const type of PART_ORDER) {
    const geometry = partGeometry(type);
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    const maxSize = bounds
      ? Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, bounds.max.z - bounds.min.z)
      : 40;
    const extent = Math.max(maxSize * 0.56, 1);
    camera.left = -extent;
    camera.right = extent;
    camera.top = extent;
    camera.bottom = -extent;
    camera.position.copy(viewDirection).multiplyScalar(extent * 6 + 80);
    camera.lookAt(0, 0, 0);
    camera.near = 0.1;
    camera.far = camera.position.length() * 2 + 100;
    camera.updateProjectionMatrix();

    const material = new THREE.MeshStandardMaterial({
      color: PART_META[type].color,
      metalness: 0.35,
      roughness: 0.45,
    });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);
    renderer.render(scene, camera);
    result[type] = canvas.toDataURL("image/png");
    scene.remove(mesh);
    material.dispose();
  }

  renderer.dispose();
  return result;
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function roundVec(values: Vec3, digits = 3): Vec3 {
  return [round(values[0], digits), round(values[1], digits), round(values[2], digits)];
}

function formatNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function isVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

function baseName(kind: NodeKind, type?: PartType): string {
  return kind === "part" && type ? PART_META[type].label : "装配组";
}

function mateTypeLabel(type: MateType): string {
  return type === "gearGear" ? "齿轮–齿轮" : "齿轮–齿条";
}

function uniqueName(used: Set<string>, kind: NodeKind, type?: PartType): string {
  const label = baseName(kind, type);
  let index = 1;
  while (used.has(`${label} ${index}`)) index += 1;
  const name = `${label} ${index}`;
  used.add(name);
  return name;
}

function sanitizeNodes(raw: unknown): SceneNode[] | null {
  if (!Array.isArray(raw)) return null;
  const nodes: SceneNode[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const kind: NodeKind | null = record.kind === "group" ? "group" : record.kind === "part" ? "part" : null;
    if (!kind) continue;
    const id = typeof record.id === "string" && record.id.length > 0 ? record.id : newId();
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    let type: PartType | undefined;
    if (kind === "part") {
      const rawType = typeof record.type === "string" ? record.type : "";
      if (rawType in PART_META) type = rawType as PartType;
      else if (rawType in LEGACY_PART_TYPES) type = LEGACY_PART_TYPES[rawType];
      else type = "hexBolt";
    }
    let drive: PartDrive | undefined;
    if (kind === "part" && record.drive && typeof record.drive === "object") {
      const rawDrive = record.drive as Record<string, unknown>;
      const driveKind = rawDrive.kind === "rotate" || rawDrive.kind === "linear" ? rawDrive.kind : null;
      const speed = typeof rawDrive.speed === "number" && Number.isFinite(rawDrive.speed) ? rawDrive.speed : 0;
      const mode: DriveMode = rawDrive.mode === "cycle" ? "cycle" : "continuous";
      const forward =
        typeof rawDrive.forward === "number" && Number.isFinite(rawDrive.forward)
          ? Math.max(0, rawDrive.forward)
          : 0;
      const reverse =
        typeof rawDrive.reverse === "number" && Number.isFinite(rawDrive.reverse)
          ? Math.max(0, rawDrive.reverse)
          : 0;
      if (driveKind) {
        drive =
          mode === "cycle"
            ? { kind: driveKind, speed, mode, forward, reverse, loop: rawDrive.loop !== false }
            : { kind: driveKind, speed, mode };
      }
    }
    nodes.push({
      id,
      kind,
      type,
      name:
        typeof record.name === "string" && record.name.trim().length > 0
          ? record.name
          : baseName(kind, type),
      position: isVec3(record.position) ? [...record.position] : [0, 0, 0],
      rotation: isVec3(record.rotation) ? [...record.rotation] : [0, 0, 0],
      scale: isVec3(record.scale)
        ? [
            record.scale[0] === 0 ? 1 : record.scale[0],
            record.scale[1] === 0 ? 1 : record.scale[1],
            record.scale[2] === 0 ? 1 : record.scale[2],
          ]
        : [1, 1, 1],
      parentId: typeof record.parentId === "string" && record.parentId.length > 0 ? record.parentId : null,
      fixed: kind === "part" ? record.fixed === true : undefined,
      drive,
    });
  }
  // 清理指向不存在父节点的引用与父链环
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (node.parentId && !byId.has(node.parentId)) node.parentId = null;
  }
  for (const node of nodes) {
    const visited = new Set<string>();
    let current: SceneNode | undefined = node;
    while (current && current.parentId) {
      if (visited.has(current.id)) {
        node.parentId = null;
        break;
      }
      visited.add(current.id);
      const parent = byId.get(current.parentId);
      if (!parent) {
        node.parentId = null;
        break;
      }
      current = parent;
    }
  }
  const usedNames = new Set<string>();
  for (const node of nodes) {
    if (usedNames.has(node.name)) node.name = uniqueName(usedNames, node.kind, node.type);
    else usedNames.add(node.name);
  }
  return nodes;
}

function sanitizeMates(raw: unknown, nodes: SceneNode[]): Mate[] {
  if (!Array.isArray(raw)) return [];
  const partById = new Map<string, SceneNode>();
  for (const node of nodes) {
    if (node.kind === "part") partById.set(node.id, node);
  }
  const mates: Mate[] = [];
  const seenIds = new Set<string>();
  const seenPairs = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const type: MateType | null =
      record.type === "gearGear" || record.type === "gearRack" ? record.type : null;
    const a = typeof record.a === "string" ? record.a : "";
    const b = typeof record.b === "string" ? record.b : "";
    if (!type || !a || !b || a === b) continue;
    const partA = partById.get(a);
    const partB = partById.get(b);
    if (!partA || !partB) continue;
    if (type === "gearGear" && !(partA.type === "spurGear" && partB.type === "spurGear")) continue;
    if (type === "gearRack") {
      const oneGearOneRack =
        (partA.type === "spurGear" && partB.type === "rack") ||
        (partA.type === "rack" && partB.type === "spurGear");
      if (!oneGearOneRack) continue;
    }
    const pairKey = `${type}:${[a, b].sort().join("|")}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    let id = typeof record.id === "string" && record.id.length > 0 ? record.id : newId();
    if (seenIds.has(id)) id = newId();
    seenIds.add(id);
    mates.push({ id, type, a, b });
  }
  return mates;
}

function loadScene(): SceneState {
  try {
    const raw = readScopedLocal(STORAGE_KEY);
    if (!raw) return { nodes: [], mates: [] };
    const parsed = JSON.parse(raw) as { nodes?: unknown; mates?: unknown };
    const nodes = sanitizeNodes(parsed?.nodes) ?? [];
    return { nodes, mates: sanitizeMates(parsed?.mates, nodes) };
  } catch {
    return { nodes: [], mates: [] };
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function localMatrix(node: SceneNode): THREE.Matrix4 {
  const position = new THREE.Vector3(node.position[0], node.position[1], node.position[2]);
  const rotation = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(node.rotation[0], node.rotation[1], node.rotation[2], "XYZ"),
  );
  const scale = new THREE.Vector3(node.scale[0], node.scale[1], node.scale[2]);
  return new THREE.Matrix4().compose(position, rotation, scale);
}

function decomposeMatrix(matrix: THREE.Matrix4): { position: Vec3; rotation: Vec3; scale: Vec3 } {
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(position, quaternion, scale);
  const euler = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
  return {
    position: roundVec([position.x, position.y, position.z]),
    rotation: roundVec([euler.x, euler.y, euler.z], 5),
    scale: roundVec([scale.x, scale.y, scale.z]),
  };
}

/** 节点子树在世界坐标下的包围盒（含装配组变换）。 */
function nodeWorldBox(node: SceneNode, nodes: SceneNode[], parentMatrix = new THREE.Matrix4()): THREE.Box3 | null {
  const matrix = parentMatrix.clone().multiply(localMatrix(node));
  const box = new THREE.Box3();
  let hasGeometry = false;
  if (node.kind === "part" && node.type) {
    const geometry = partGeometry(node.type);
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (geometry.boundingBox) {
      box.union(geometry.boundingBox.clone().applyMatrix4(matrix));
      hasGeometry = true;
    }
  }
  for (const child of nodes) {
    if (child.parentId !== node.id) continue;
    const childBox = nodeWorldBox(child, nodes, matrix);
    if (childBox) {
      box.union(childBox);
      hasGeometry = true;
    }
  }
  return hasGeometry ? box : null;
}

/** 找一块避开已有根节点的空地放置新零件（按到原点的远近逐圈试）。 */
function findFreePlacement(type: PartType, nodes: SceneNode[]): Vec3 {
  const geometry = partGeometry(type);
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const halfX = bounds ? (bounds.max.x - bounds.min.x) / 2 : 15;
  const halfZ = bounds ? (bounds.max.z - bounds.min.z) / 2 : 15;
  const restY = bounds ? -bounds.min.y : 15;
  const obstacles: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [];
  for (const node of nodes) {
    if (node.parentId !== null) continue;
    const box = nodeWorldBox(node, nodes);
    if (box) obstacles.push({ minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z });
  }
  const margin = 8;
  const step = 100;
  const isFree = (x: number, z: number) =>
    obstacles.every(
      (box) =>
        x + halfX + margin <= box.minX ||
        x - halfX - margin >= box.maxX ||
        z + halfZ + margin <= box.minZ ||
        z - halfZ - margin >= box.maxZ,
    );
  for (let ring = 0; ring < 40; ring += 1) {
    for (let dz = -ring; dz <= ring; dz += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const x = dx * step;
        const z = dz * step;
        if (isFree(x, z)) return [x, round(restY), z];
      }
    }
  }
  return [0, round(restY), 0];
}

interface KinematicSource {
  key: string;
  value: number;
  partId: string;
  kind: "drive-rotate" | "drive-linear" | "fixed";
}

interface KinematicEdge {
  to: string;
  factor: number;
}

interface MotionConflict {
  partId: string;
  message: string;
}

interface MotionAnalysis {
  rotSpeed: Record<string, number>;
  linSpeed: Record<string, number>;
  /** 发生冲突的整个运动分量都会冻结，不允许任何零件继续动。 */
  frozenIds: Set<string>;
  conflicts: MotionConflict[];
  conflictById: Map<string, string>;
}

function formatSigned(value: number, digits = 2): string {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

function cycleLegTarget(drive: PartDrive, direction: 1 | -1): number {
  return Math.max(0, (direction === 1 ? drive.forward : drive.reverse) ?? 0);
}

function skipZeroCycleLegs(state: CycleState, drive: PartDrive): void {
  let guard = 0;
  while (!state.finished && cycleLegTarget(drive, state.direction) <= 1e-9 && guard < 4) {
    const forwardTarget = cycleLegTarget(drive, 1);
    const reverseTarget = cycleLegTarget(drive, -1);
    state.traveled = 0;
    if (forwardTarget <= 1e-9 && reverseTarget <= 1e-9) {
      state.finished = true;
      return;
    }
    if (state.direction === 1) {
      if (reverseTarget <= 1e-9 && drive.loop === false) {
        state.finished = true;
        return;
      }
      state.direction = -1;
    } else {
      if (drive.loop === false) {
        state.finished = true;
        return;
      }
      state.direction = 1;
    }
    guard += 1;
  }
}

/** 若当前相位已经走到下一段（例如用户改了目标角度），先把状态推进到下一次真正要走的行程。 */
function normalizeCycleState(state: CycleState, drive: PartDrive): void {
  skipZeroCycleLegs(state, drive);
  let guard = 0;
  while (!state.finished && guard < 4) {
    const target = cycleLegTarget(drive, state.direction);
    if (target > 1e-9 && state.traveled < target - 1e-9) break;
    state.traveled = 0;
    if (state.direction === 1) {
      state.direction = -1;
    } else if (drive.loop === false) {
      state.finished = true;
      return;
    } else {
      state.direction = 1;
    }
    skipZeroCycleLegs(state, drive);
    guard += 1;
  }
}

function advanceCycleState(state: CycleState, drive: PartDrive, moved: number): void {
  skipZeroCycleLegs(state, drive);
  if (state.finished) return;
  let remaining = moved;
  let guard = 0;
  while (remaining > 1e-9 && guard < 8) {
    const target = cycleLegTarget(drive, state.direction);
    if (target <= 1e-9) {
      skipZeroCycleLegs(state, drive);
      if (state.finished) return;
      guard += 1;
      continue;
    }
    const need = target - state.traveled;
    if (remaining < need) {
      state.traveled += remaining;
      remaining = 0;
    } else {
      remaining -= need;
      state.traveled = 0;
      if (state.direction === 1) {
        state.direction = -1;
      } else if (drive.loop === false) {
        state.finished = true;
        return;
      } else {
        state.direction = 1;
      }
      skipZeroCycleLegs(state, drive);
      if (state.finished) return;
    }
    guard += 1;
  }
}

/** 往复驱动按当前相位折算成瞬时驱动速度；连续驱动不在返回值里。 */
function buildCycleOverrides(
  nodes: SceneNode[],
  states: Map<string, CycleState>,
): Map<string, number> | undefined {
  let overrides: Map<string, number> | undefined;
  for (const node of nodes) {
    if (node.kind !== "part" || !node.drive || node.drive.mode !== "cycle") continue;
    const state: CycleState = states.get(node.id) ?? { direction: 1, traveled: 0, finished: false };
    if (!overrides) overrides = new Map<string, number>();
    overrides.set(node.id, state.finished ? 0 : state.direction * Math.abs(node.drive.speed));
  }
  return overrides;
}

/**
 * 运动求解与冲突检查：
 * - 齿轮—齿轮外啮合：θb = -θa（同规格 1:1 反向）
 * - 齿轮—齿条：齿条平移量 = 齿轮转角 × 节圆半径
 * - 零件的旋转驱动（°/s）落在本地 Y 轴，平移驱动（mm/s）落在本地 X 轴
 * - 固定零件同时约束两轴速度为 0
 * 约束矛盾时，把该连通的运动分量冻结，并给冲突的驱动/固定所在零件标红。
 */
function analyzeKinematics(
  nodes: SceneNode[],
  mates: Mate[],
  driveOverrides?: Map<string, number>,
): MotionAnalysis {
  const parts = new Map<string, SceneNode>();
  for (const node of nodes) {
    if (node.kind === "part" && node.type) parts.set(node.id, node);
  }
  const adjacency = new Map<string, KinematicEdge[]>();
  const addEdge = (from: string, to: string, factor: number) => {
    const list = adjacency.get(from);
    if (list) list.push({ to, factor });
    else adjacency.set(from, [{ to, factor }]);
  };
  for (const mate of mates) {
    const partA = parts.get(mate.a);
    const partB = parts.get(mate.b);
    if (!partA || !partB) continue;
    if (mate.type === "gearGear") {
      if (partA.type !== "spurGear" || partB.type !== "spurGear") continue;
      addEdge(`${partA.id}:rot`, `${partB.id}:rot`, GEAR_GEAR_RATIO);
      addEdge(`${partB.id}:rot`, `${partA.id}:rot`, 1 / GEAR_GEAR_RATIO);
    } else {
      let gear: SceneNode;
      let rack: SceneNode;
      if (partA.type === "spurGear" && partB.type === "rack") {
        gear = partA;
        rack = partB;
      } else if (partB.type === "spurGear" && partA.type === "rack") {
        gear = partB;
        rack = partA;
      } else {
        continue;
      }
      addEdge(`${gear.id}:rot`, `${rack.id}:lin`, GEAR_ROT_TO_RACK_MM_PER_DEG);
      addEdge(`${rack.id}:lin`, `${gear.id}:rot`, 1 / GEAR_ROT_TO_RACK_MM_PER_DEG);
    }
  }

  const sources: KinematicSource[] = [];
  for (const part of parts.values()) {
    if (part.drive) {
      const isRotate = part.drive.kind === "rotate";
      const override = driveOverrides?.get(part.id);
      sources.push({
        key: `${part.id}:${isRotate ? "rot" : "lin"}`,
        value: override !== undefined ? override : part.drive.speed,
        partId: part.id,
        kind: isRotate ? "drive-rotate" : "drive-linear",
      });
    }
    if (part.fixed) {
      sources.push({ key: `${part.id}:rot`, value: 0, partId: part.id, kind: "fixed" });
      sources.push({ key: `${part.id}:lin`, value: 0, partId: part.id, kind: "fixed" });
    }
  }

  const keys = new Set<string>();
  for (const key of adjacency.keys()) keys.add(key);
  for (const list of adjacency.values()) {
    for (const edge of list) keys.add(edge.to);
  }
  for (const source of sources) keys.add(source.key);

  const componentByKey = new Map<string, number>();
  const keysByComponent: string[][] = [];
  for (const start of keys) {
    if (componentByKey.has(start)) continue;
    const componentIndex = keysByComponent.length;
    const componentKeys: string[] = [];
    const stack = [start];
    componentByKey.set(start, componentIndex);
    while (stack.length > 0) {
      const key = stack.pop() as string;
      componentKeys.push(key);
      for (const edge of adjacency.get(key) ?? []) {
        if (!componentByKey.has(edge.to)) {
          componentByKey.set(edge.to, componentIndex);
          stack.push(edge.to);
        }
      }
    }
    keysByComponent.push(componentKeys);
  }
  const sourcesByComponent: KinematicSource[][] = keysByComponent.map(() => []);
  for (const source of sources) {
    const componentIndex = componentByKey.get(source.key);
    if (componentIndex !== undefined) sourcesByComponent[componentIndex].push(source);
  }

  const propagate = (componentSources: KinematicSource[]) => {
    const values = new Map<string, number>();
    const queue: string[] = [];
    let consistent = true;
    for (const source of componentSources) {
      const existing = values.get(source.key);
      if (existing !== undefined) {
        if (Math.abs(existing - source.value) > 1e-6) consistent = false;
      } else {
        values.set(source.key, source.value);
        queue.push(source.key);
      }
    }
    for (let head = 0; head < queue.length; head += 1) {
      const key = queue[head];
      const value = values.get(key) as number;
      for (const edge of adjacency.get(key) ?? []) {
        const nextValue = value * edge.factor;
        const existing = values.get(edge.to);
        if (existing === undefined) {
          values.set(edge.to, nextValue);
          queue.push(edge.to);
        } else if (Math.abs(existing - nextValue) > 1e-6) {
          consistent = false;
        }
      }
    }
    return { values, consistent };
  };

  const rotSpeed: Record<string, number> = {};
  const linSpeed: Record<string, number> = {};
  const frozenIds = new Set<string>();
  const conflictMessages = new Map<string, Set<string>>();
  const addConflict = (partId: string, message: string) => {
    let messages = conflictMessages.get(partId);
    if (!messages) {
      messages = new Set<string>();
      conflictMessages.set(partId, messages);
    }
    messages.add(message);
  };

  for (let componentIndex = 0; componentIndex < keysByComponent.length; componentIndex += 1) {
    const componentSources = sourcesByComponent[componentIndex];
    if (componentSources.length === 0) continue;
    const componentKeys = keysByComponent[componentIndex];
    const full = propagate(componentSources);
    if (full.consistent) {
      for (const key of componentKeys) {
        const value = full.values.get(key) ?? 0;
        const partId = key.slice(0, -4);
        if (key.endsWith(":rot")) rotSpeed[partId] = value;
        else linSpeed[partId] = value;
      }
      continue;
    }
    for (const key of componentKeys) frozenIds.add(key.slice(0, -4));
    let marked = false;
    for (let sourceIndex = 0; sourceIndex < componentSources.length; sourceIndex += 1) {
      const source = componentSources[sourceIndex];
      const rest = componentSources.filter((_, itemIndex) => itemIndex !== sourceIndex);
      const result = propagate(rest);
      if (!result.consistent) {
        addConflict(source.partId, "收到多个互相冲突的运动/固定约束（冲突）");
        marked = true;
        continue;
      }
      const derived = result.values.get(source.key);
      if (derived === undefined) continue;
      if (Math.abs(derived - source.value) <= 1e-6) continue;
      const unit = source.key.endsWith(":lin") ? "mm/s" : "°/s";
      if (source.kind === "fixed") {
        addConflict(source.partId, `已固定，但驱动/配对要求它以 ${formatSigned(derived)} ${unit} 运动（冲突）`);
      } else if (source.kind === "drive-rotate") {
        addConflict(
          source.partId,
          `旋转驱动 ${formatSigned(source.value)} °/s 与其余约束要求的 ${formatSigned(derived)} °/s 冲突`,
        );
      } else {
        addConflict(
          source.partId,
          `平移驱动 ${formatSigned(source.value)} mm/s 与其余约束要求的 ${formatSigned(derived)} mm/s 冲突`,
        );
      }
      marked = true;
    }
    if (!marked) {
      for (const source of componentSources) addConflict(source.partId, "配对传递的运动互相冲突");
    }
  }

  for (const partId of frozenIds) {
    delete rotSpeed[partId];
    delete linSpeed[partId];
  }
  for (const partId of frozenIds) {
    if (!conflictMessages.has(partId)) addConflict(partId, "所在运动链存在冲突，已冻结");
  }
  const conflicts: MotionConflict[] = [];
  const conflictById = new Map<string, string>();
  for (const [partId, messages] of conflictMessages) {
    const message = [...messages].join("；");
    conflictById.set(partId, message);
    conflicts.push({ partId, message });
  }
  return { rotSpeed, linSpeed, frozenIds, conflicts, conflictById };
}

/** 按求解出的速度推进一帧；有冲突的分量已在上游冻结。 */
function applyKinematics(nodes: SceneNode[], analysis: MotionAnalysis, dt: number): SceneNode[] {
  let changed = false;
  const next = nodes.map((node) => {
    if (node.kind !== "part" || analysis.frozenIds.has(node.id)) return node;
    const rotSpeed = analysis.rotSpeed[node.id] ?? 0;
    const linSpeed = analysis.linSpeed[node.id] ?? 0;
    if (rotSpeed === 0 && linSpeed === 0) return node;
    changed = true;
    const quaternion = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(node.rotation[0], node.rotation[1], node.rotation[2], "XYZ"),
    );
    const position = new THREE.Vector3(node.position[0], node.position[1], node.position[2]);
    if (linSpeed !== 0) {
      const direction = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion);
      position.addScaledVector(direction, linSpeed * dt);
    }
    if (rotSpeed !== 0) {
      const delta = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        THREE.MathUtils.degToRad(rotSpeed * dt),
      );
      quaternion.multiply(delta);
    }
    const euler = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
    return {
      ...node,
      position: roundVec([position.x, position.y, position.z], 6),
      rotation: roundVec([euler.x, euler.y, euler.z], 8),
    };
  });
  return changed ? next : nodes;
}

function normalizeAngle(angle: number): number {
  let result = angle % (Math.PI * 2);
  if (result > Math.PI) result -= Math.PI * 2;
  if (result <= -Math.PI) result += Math.PI * 2;
  return result;
}

/** 给直齿轮摆一个竖直姿态：轴沿本地 Y 轴，齿在 XY 平面内；yaw 绕世界（父级）Y，spin 绕齿轮自身轴。 */
function standingGearRotation(yaw: number, spin: number): Vec3 {
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const qStand = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const qSpin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spin);
  const quaternion = qYaw.multiply(qStand).multiply(qSpin);
  const euler = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
  return roundVec([euler.x, euler.y, euler.z], 5);
}

interface MateRepairPatch {
  position?: Vec3;
  rotation?: Vec3;
}

/**
 * 建立齿轮/齿条配对时做机械对正：
 * - 齿轮—齿轮：两齿轮立起来，轴平行等高，中心距 = 2×节圆半径，齿槽错开半个齿距
 * - 齿轮—齿条：以齿条为基准，齿轮立在齿条上方，节圆与齿条节线相切，齿轮正下方的齿落进齿条齿槽
 * 返回需要移动/旋转的零件的补丁；不在同一层级或类型不匹配时返回 null（不调整）。
 */
function computeMateRepair(
  type: MateType,
  partA: SceneNode,
  partB: SceneNode,
): Map<string, MateRepairPatch> | null {
  if (partA.kind !== "part" || partB.kind !== "part") return null;
  if (partA.parentId !== partB.parentId) return null;
  const patches = new Map<string, MateRepairPatch>();

  if (type === "gearGear") {
    if (partA.type !== "spurGear" || partB.type !== "spurGear") return null;
    let gearA = partA;
    let gearB = partB;
    if (gearB.fixed && !gearA.fixed) {
      const swap = gearA;
      gearA = gearB;
      gearB = swap;
    }
    if (gearA.fixed && gearB.fixed) return null;
    const direction = gearB.position[0] < gearA.position[0] - 1e-6 ? -1 : 1;
    const alpha = direction === 1 ? 0 : Math.PI;
    // 以第一个齿轮的一个齿正对接触点为基准，第二个齿轮的齿槽刚好接住它
    const spinA = normalizeAngle(alpha - GEAR_TOOTH_CENTER_OFFSET);
    const spinB = normalizeAngle(alpha + Math.PI + GEAR_TOOTH_CENTER_OFFSET);
    const centerY = Math.max(gearA.position[1], GEAR_TIP_RADIUS_MM);
    patches.set(gearA.id, {
      position: [gearA.position[0], centerY, gearA.position[2]],
      rotation: standingGearRotation(0, spinA),
    });
    patches.set(gearB.id, {
      position: [
        round(gearA.position[0] + direction * GEAR_PITCH_RADIUS_MM * 2),
        centerY,
        gearA.position[2],
      ],
      rotation: standingGearRotation(0, spinB),
    });
    return patches;
  }

  let gear: SceneNode | null = null;
  let rack: SceneNode | null = null;
  if (partA.type === "spurGear" && partB.type === "rack") {
    gear = partA;
    rack = partB;
  } else if (partB.type === "spurGear" && partA.type === "rack") {
    gear = partB;
    rack = partA;
  }
  if (!gear || !rack) return null;
  if (gear.fixed) return null;
  if (rack.fixed && (Math.abs(rack.rotation[0]) > 1e-6 || Math.abs(rack.rotation[2]) > 1e-6)) return null;

  const yaw = normalizeAngle(rack.rotation[1]);
  const alongX = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const relative = new THREE.Vector3(
    gear.position[0] - rack.position[0],
    0,
    gear.position[2] - rack.position[2],
  );
  const relativeAlong = relative.dot(alongX);
  const gapOffsets = Array.from(
    { length: RACK_TEETH - 1 },
    (_, index) => (index - (RACK_TEETH - 2) / 2) * RACK_PITCH_MM,
  );
  let bestGap = gapOffsets[0] ?? 0;
  let bestDistance = Infinity;
  for (const offset of gapOffsets) {
    const distance = Math.abs(offset - relativeAlong);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestGap = offset;
    }
  }
  const gearPosition: Vec3 = [
    round(rack.position[0] + alongX.x * bestGap),
    round(rack.position[1] + RACK_PITCH_LINE_LOCAL_Y + GEAR_PITCH_RADIUS_MM),
    round(rack.position[2] + alongX.z * bestGap),
  ];
  const spin = normalizeAngle(-Math.PI / 2 - GEAR_TOOTH_CENTER_OFFSET);
  patches.set(rack.id, {
    position: rack.position,
    rotation: [0, yaw, 0],
  });
  patches.set(gear.id, {
    position: gearPosition,
    rotation: standingGearRotation(yaw, spin),
  });
  return patches;
}

/** 左侧场景树用的递归行渲染数据 */
interface SceneTreeProps {
  childrenByParent: Map<string | null, SceneNode[]>;
  registerObject: (id: string, object: THREE.Object3D | null) => void;
  highlightIds: Set<string>;
  conflictIds: Set<string>;
  isGizmoBusy: () => boolean;
  onSelect: (id: string, additive: boolean) => void;
  onHoverPart: (hovered: boolean) => void;
}

interface SceneNodeViewProps extends SceneTreeProps {
  node: SceneNode;
}

function SceneNodeView({
  node,
  childrenByParent,
  highlightIds,
  conflictIds,
  registerObject,
  isGizmoBusy,
  onSelect,
  onHoverPart,
}: SceneNodeViewProps) {
  const part = node.kind === "part" ? node.type ?? "hexBolt" : null;
  const highlight = highlightIds.has(node.id);
  const conflict = conflictIds.has(node.id);
  const children = childrenByParent.get(node.id) ?? [];
  const setObjectRef = useCallback(
    (object: THREE.Object3D | null) => registerObject(node.id, object),
    [node.id, registerObject],
  );
  return (
    <group
      position={node.position}
      rotation={node.rotation}
      scale={node.scale}
      ref={setObjectRef}
    >
      {part ? (
        <mesh
          geometry={partGeometry(part)}
          onClick={(event: ThreeEvent<MouseEvent>) => {
            if (event.delta > 4 || isGizmoBusy()) return;
            event.stopPropagation();
            const additive = event.nativeEvent.ctrlKey || event.nativeEvent.metaKey || event.nativeEvent.shiftKey;
            onSelect(node.id, additive);
          }}
          onPointerOver={(event: ThreeEvent<PointerEvent>) => {
            event.stopPropagation();
            onHoverPart(true);
          }}
          onPointerOut={() => onHoverPart(false)}
        >
          <meshStandardMaterial
            color={conflict ? "#e53935" : PART_META[part].color}
            metalness={0.35}
            roughness={0.42}
            emissive={conflict ? "#8f1d1d" : highlight ? "#f59e0b" : "#000000"}
            emissiveIntensity={conflict || highlight ? 0.5 : 0}
          />
        </mesh>
      ) : null}
      {children.map((child) => (
        <SceneNodeView
          key={child.id}
          node={child}
          childrenByParent={childrenByParent}
          highlightIds={highlightIds}
          conflictIds={conflictIds}
          registerObject={registerObject}
          isGizmoBusy={isGizmoBusy}
          onSelect={onSelect}
          onHoverPart={onHoverPart}
        />
      ))}
    </group>
  );
}

function NumField({
  value,
  onChange,
  step,
  disabled = false,
  ariaLabel,
}: {
  value: number;
  onChange: (value: number) => void;
  step: number;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(() => formatNumber(value));
  useEffect(() => {
    setText(formatNumber(value));
  }, [value]);
  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed)) {
      setText(formatNumber(value));
      return;
    }
    onChange(parsed);
  };
  return (
    <input
      type="number"
      aria-label={ariaLabel}
      value={text}
      step={step}
      disabled={disabled}
      onChange={(event) => setText(event.target.value)}
      onBlur={(event) => commit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          commit((event.target as HTMLInputElement).value);
          (event.target as HTMLInputElement).blur();
        } else if (event.key === "Escape") {
          setText(formatNumber(value));
        }
      }}
      style={disabled ? { ...inputStyle, background: "#f5f6f8", color: "#a7b0bc" } : inputStyle}
    />
  );
}

function Vec3Fields({
  label,
  values,
  onChange,
  step = 1,
  disabled = false,
}: {
  label: string;
  values: Vec3;
  onChange: (values: Vec3) => void;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 12, color: "#4e5969", marginBottom: 4 }}>{label}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
        {(["X", "Y", "Z"] as const).map((axis, index) => (
          <label key={axis} style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11, color: "#86909c" }}>
            {axis}
            <NumField
              value={values[index]}
              step={step}
              disabled={disabled}
              onChange={(next) => {
                const copy = values.slice() as Vec3;
                copy[index] = next;
                onChange(copy);
              }}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

export default function MechAssemblyPage() {
  const [initialScene] = useState<SceneState>(() => loadScene());
  const [nodes, setNodes] = useState<SceneNode[]>(initialScene.nodes);
  const [mates, setMates] = useState<Mate[]>(initialScene.mates);
  const [running, setRunning] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [mode, setMode] = useState<TransformMode>("translate");
  const [snap, setSnap] = useState(true);
  const [snapStep, setSnapStep] = useState(5);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedObject, setSelectedObject] = useState<THREE.Object3D | null>(null);
  const [thumbnails, setThumbnails] = useState<Partial<Record<PartType, string>>>(() => {
    const initial: Partial<Record<PartType, string>> = {};
    for (const [type, url] of thumbCache) initial[type] = url;
    return initial;
  });

  useEffect(() => {
    if (PART_ORDER.every((type) => thumbCache.has(type))) return undefined;
    const timer = window.setTimeout(() => {
      try {
        const generated = renderPartThumbnails();
        for (const type of PART_ORDER) {
          const url = generated[type];
          if (url) thumbCache.set(type, url);
        }
        const next: Partial<Record<PartType, string>> = {};
        for (const [type, url] of thumbCache) next[type] = url;
        setThumbnails(next);
      } catch {
        // WebGL 不可用时零件按钮继续用色块占位。
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, []);

  const objectsRef = useRef(new Map<string, THREE.Object3D>());
  const cycleStateRef = useRef(new Map<string, CycleState>());
  const gizmoBusyRef = useRef(false);
  const gizmoReleaseTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const registerObject = useCallback((id: string, object: THREE.Object3D | null) => {
    if (object) objectsRef.current.set(id, object);
    else objectsRef.current.delete(id);
  }, []);

  const isGizmoBusy = useCallback(() => gizmoBusyRef.current, []);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, SceneNode[]>();
    for (const node of nodes) {
      const key = node.parentId ?? null;
      const list = map.get(key);
      if (list) list.push(node);
      else map.set(key, [node]);
    }
    return map;
  }, [nodes]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const highlightIds = useMemo(() => {
    const result = new Set<string>();
    const visit = (id: string) => {
      if (result.has(id)) return;
      result.add(id);
      for (const child of childrenByParent.get(id) ?? []) visit(child.id);
    };
    for (const id of selectedIds) visit(id);
    return result;
  }, [selectedIds, childrenByParent]);

  const selectedNodes = useMemo(
    () => nodes.filter((node) => selectedIds.includes(node.id)),
    [nodes, selectedIds],
  );
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const motion = useMemo(
    () => analyzeKinematics(nodes, mates, buildCycleOverrides(nodes, cycleStateRef.current)),
    [nodes, mates],
  );
  const conflictIdSet = useMemo(
    () => new Set(motion.conflicts.map((conflict) => conflict.partId)),
    [motion],
  );
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const matesRef = useRef(mates);
  matesRef.current = mates;
  const singleSelectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  const selectedNode = singleSelectedId ? nodes.find((node) => node.id === singleSelectedId) ?? null : null;

  useEffect(() => {
    if (!selectedNode) {
      setSelectedObject(null);
      return undefined;
    }
    // Canvas 内部的 R3F 子树在独立 root 里提交，外层 effect 触发时新对象的 ref 可能还没挂上；
    // 没取到就逐帧重试，直到 TransformControls 能挂到真正的 Object3D 上。
    let cancelled = false;
    let frame = 0;
    const resolveSelectedObject = () => {
      if (cancelled) return;
      const object = objectsRef.current.get(selectedNode.id) ?? null;
      setSelectedObject((previous) => (previous === object ? previous : object));
      if (!object) frame = window.requestAnimationFrame(resolveSelectedObject);
    };
    resolveSelectedObject();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [selectedNode?.id, nodes.length]);

  useEffect(() => {
    if (running) return undefined;
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      try {
        const payload: SceneFile = { kind: SCENE_KIND, version: 2, nodes, mates };
        writeScopedLocal(STORAGE_KEY, JSON.stringify(payload));
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [nodes, mates, running]);

  useEffect(() => {
    if (!running) return undefined;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      let dt = Math.min(Math.max((now - last) / 1000, 0), 0.05);
      last = now;
      const currentNodes = nodesRef.current;
      const cycleStates = cycleStateRef.current;
      for (const node of currentNodes) {
        if (node.kind !== "part" || !node.drive || node.drive.mode !== "cycle") continue;
        let state = cycleStates.get(node.id);
        if (!state) {
          state = { direction: 1, traveled: 0, finished: false };
          cycleStates.set(node.id, state);
        }
        normalizeCycleState(state, node.drive);
      }
      const overrides = buildCycleOverrides(currentNodes, cycleStates);
      const analysis = analyzeKinematics(currentNodes, matesRef.current, overrides);
      if (dt > 0) {
        // 往复驱动的这一帧最多走到当前行程终点，避免冲过头导致角度不准
        for (const node of currentNodes) {
          if (node.kind !== "part" || !node.drive || node.drive.mode !== "cycle") continue;
          if (analysis.frozenIds.has(node.id)) continue;
          const state = cycleStates.get(node.id);
          if (!state || state.finished) continue;
          const speed = Math.abs(overrides?.get(node.id) ?? 0);
          if (speed <= 1e-9) continue;
          const target = cycleLegTarget(node.drive, state.direction);
          const need = Math.max(0, target - state.traveled);
          if (need <= 1e-9) continue;
          dt = Math.min(dt, need / speed);
        }
      }
      if (dt > 0) {
        setNodes((previous) => applyKinematics(previous, analysis, dt));
        for (const node of currentNodes) {
          if (node.kind !== "part" || !node.drive || node.drive.mode !== "cycle") continue;
          if (analysis.frozenIds.has(node.id)) continue;
          const state = cycleStates.get(node.id);
          if (!state || state.finished) continue;
          const speed = Math.abs(overrides?.get(node.id) ?? 0);
          advanceCycleState(state, node.drive, speed * dt);
        }
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [running]);

  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => {
      try {
        const payload: SceneFile = {
          kind: SCENE_KIND,
          version: 2,
          nodes: nodesRef.current,
          mates: matesRef.current,
        };
        writeScopedLocal(STORAGE_KEY, JSON.stringify(payload));
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(
    () => () => {
      if (gizmoReleaseTimerRef.current != null) window.clearTimeout(gizmoReleaseTimerRef.current);
      document.body.style.cursor = "";
    },
    [],
  );

  const updateNode = (
    id: string,
    patch: Partial<Pick<SceneNode, "position" | "rotation" | "scale" | "name" | "fixed" | "drive">>,
  ) => {
    setNodes((previous) => previous.map((node) => (node.id === id ? { ...node, ...patch } : node)));
  };

  const resetCycleState = (partId: string) => {
    cycleStateRef.current.delete(partId);
  };

  const toggleRunning = () => {
    setRunning((previous) => {
      const next = !previous;
      if (next) {
        for (const [partId, state] of cycleStateRef.current) {
          if (state.finished) cycleStateRef.current.delete(partId);
        }
      }
      return next;
    });
  };

  const defaultDriveForward = (kind: DriveKind) => (kind === "rotate" ? 90 : 40);
  const defaultDriveSpeed = (kind: DriveKind) => (kind === "rotate" ? 90 : 30);

  const setDriveKind = (part: SceneNode, kind: DriveKind) => {
    const previous = part.drive;
    const sameKind = previous?.kind === kind;
    const mode: DriveMode = previous?.mode === "cycle" ? "cycle" : "continuous";
    const speed = sameKind && previous ? previous.speed : defaultDriveSpeed(kind);
    const drive: PartDrive = {
      kind,
      speed: mode === "cycle" ? Math.abs(speed) : speed,
      mode,
    };
    if (mode === "cycle") {
      drive.forward = sameKind && previous?.forward !== undefined ? previous.forward : defaultDriveForward(kind);
      drive.reverse = sameKind && previous?.reverse !== undefined ? previous.reverse : defaultDriveForward(kind);
      drive.loop = previous?.loop ?? true;
    }
    updateNode(part.id, { drive });
    resetCycleState(part.id);
    setRunning(true);
  };

  const setDriveMode = (part: SceneNode, nextMode: DriveMode) => {
    const current = part.drive;
    if (!current) return;
    const drive: PartDrive = {
      kind: current.kind,
      speed: nextMode === "cycle" ? Math.abs(current.speed) : current.speed,
      mode: nextMode,
    };
    if (nextMode === "cycle") {
      drive.forward = current.forward ?? defaultDriveForward(current.kind);
      drive.reverse = current.reverse ?? defaultDriveForward(current.kind);
      drive.loop = current.loop ?? true;
    }
    updateNode(part.id, { drive });
    resetCycleState(part.id);
    setRunning(true);
  };

  const addPart = (type: PartType) => {
    const id = newId();
    const used = new Set(nodes.map((node) => node.name));
    const node: SceneNode = {
      id,
      kind: "part",
      type,
      name: uniqueName(used, "part", type),
      position: findFreePlacement(type, nodes),
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      parentId: null,
    };
    setNodes((previous) => [...previous, node]);
    setSelectedIds([id]);
  };

  const deleteSelected = () => {
    if (selectedIds.length === 0) return;
    const remove = new Set<string>();
    const collect = (id: string) => {
      if (remove.has(id)) return;
      remove.add(id);
      for (const node of nodes) {
        if (node.parentId === id) collect(node.id);
      }
    };
    for (const id of selectedIds) collect(id);
    for (const id of remove) cycleStateRef.current.delete(id);
    setNodes(nodes.filter((node) => !remove.has(node.id)));
    setMates(mates.filter((mate) => !remove.has(mate.a) && !remove.has(mate.b)));
    setSelectedIds([]);
  };

  const duplicateSelected = () => {
    if (selectedIds.length !== 1) return;
    const sourceId = selectedIds[0];
    const source = nodes.find((node) => node.id === sourceId);
    if (!source) return;
    const subtree: SceneNode[] = [];
    const collect = (id: string) => {
      const node = nodes.find((item) => item.id === id);
      if (!node) return;
      subtree.push(node);
      for (const child of nodes) {
        if (child.parentId === id) collect(child.id);
      }
    };
    collect(sourceId);
    const idMap = new Map<string, string>();
    for (const item of subtree) idMap.set(item.id, newId());
    const used = new Set(nodes.map((node) => node.name));
    const clones: SceneNode[] = subtree.map((item) => {
      const cloneId = idMap.get(item.id) as string;
      const isRoot = item.id === sourceId;
      const parentId = item.parentId && idMap.has(item.parentId) ? (idMap.get(item.parentId) as string) : item.parentId;
      const position: Vec3 = isRoot
        ? [round(item.position[0] + 20), item.position[1], round(item.position[2] + 20)]
        : [...item.position];
      return {
        ...item,
        id: cloneId,
        parentId,
        position,
        name: uniqueName(used, item.kind, item.type),
        fixed: false,
        drive: undefined,
      };
    });
    const cloneRootId = idMap.get(sourceId) as string;
    setNodes([...nodes, ...clones]);
    setSelectedIds([cloneRootId]);
  };

  const createMate = (type: MateType, partA: SceneNode, partB: SceneNode) => {
    if (partA.kind !== "part" || partB.kind !== "part") return;
    let a = partA.id;
    let b = partB.id;
    if (type === "gearRack" && partA.type === "rack") {
      a = partB.id;
      b = partA.id;
    }
    const already = mates.some(
      (mate) =>
        mate.type === type && ((mate.a === a && mate.b === b) || (mate.a === b && mate.b === a)),
    );
    if (already) {
      setNotice("这两个零件已经配对过了。");
      return;
    }
    const patches = computeMateRepair(type, partA, partB);
    if (patches && patches.size > 0) {
      setNodes((previous) =>
        previous.map((node) => {
          const patch = patches.get(node.id);
          return patch ? { ...node, ...patch } : node;
        }),
      );
      for (const partId of patches.keys()) cycleStateRef.current.delete(partId);
    }
    setMates([...mates, { id: newId(), type, a, b }]);
    setMultiSelectMode(false);
    setNotice(
      `已配对：${partA.name} ↔ ${partB.name}（${type === "gearGear" ? "齿轮–齿轮" : "齿轮–齿条"}）${
        patches && patches.size > 0 ? "，已自动对正啮合位置" : ""
      }`,
    );
  };

  const removeMate = (mateId: string) => {
    setMates((previous) => previous.filter((mate) => mate.id !== mateId));
  };

  const groupSelected = () => {
    if (selectedNodes.length < 2) return;
    const parentId = selectedNodes[0].parentId;
    if (!selectedNodes.every((node) => node.parentId === parentId)) {
      setNotice("只能把同一层级的零件打成一组（先解开外层装配组）。");
      return;
    }
    const pivot: Vec3 = [
      round(selectedNodes.reduce((sum, node) => sum + node.position[0], 0) / selectedNodes.length),
      round(selectedNodes.reduce((sum, node) => sum + node.position[1], 0) / selectedNodes.length),
      round(selectedNodes.reduce((sum, node) => sum + node.position[2], 0) / selectedNodes.length),
    ];
    const used = new Set(nodes.map((node) => node.name));
    const group: SceneNode = {
      id: newId(),
      kind: "group",
      name: uniqueName(used, "group"),
      position: pivot,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      parentId,
    };
    const chosenIds = new Set(selectedNodes.map((node) => node.id));
    const next = nodes.map((node) => {
      if (!chosenIds.has(node.id)) return node;
      return {
        ...node,
        parentId: group.id,
        position: [
          round(node.position[0] - pivot[0]),
          round(node.position[1] - pivot[1]),
          round(node.position[2] - pivot[2]),
        ] as Vec3,
      };
    });
    setNodes([...next, group]);
    setSelectedIds([group.id]);
    setMultiSelectMode(false);
  };

  const ungroupSelected = () => {
    if (!selectedNode || selectedNode.kind !== "group") return;
    const group = selectedNode;
    const groupMatrix = localMatrix(group);
    const next = nodes
      .filter((node) => node.id !== group.id)
      .map((node) => {
        if (node.parentId !== group.id) return node;
        const world = groupMatrix.clone().multiply(localMatrix(node));
        const transform = decomposeMatrix(world);
        return {
          ...node,
          ...transform,
          parentId: group.parentId,
        };
      });
    setNodes(next);
    setSelectedIds(group.parentId ? [group.parentId] : []);
  };

  const alignAxis = (axis: "x" | "y" | "z") => {
    if (selectedIds.length === 0) return;
    const targetRotation: Vec3 = axis === "x" ? [0, 0, -Math.PI / 2] : axis === "z" ? [Math.PI / 2, 0, 0] : [0, 0, 0];
    const ids = new Set(selectedIds);
    setNodes((previous) =>
      previous.map((node) =>
        ids.has(node.id) && !node.fixed ? { ...node, rotation: roundVec(targetRotation, 5) } : node,
      ),
    );
  };

  const dropToGround = () => {
    if (!selectedNode) return;
    if (selectedNode.kind !== "part" || !selectedNode.type) return;
    if (selectedNode.fixed) return;
    const bounds = partGeometry(selectedNode.type).boundingBox;
    const bottom = bounds ? bounds.min.y : -13;
    updateNode(selectedNode.id, { position: [selectedNode.position[0], round(-bottom * selectedNode.scale[1]), selectedNode.position[2]] });
  };

  const handleGizmoChange = () => {
    const id = selectedIds[0];
    const object = selectedObject;
    if (!id || !object || selectedNode?.fixed) return;
    setNodes((previous) =>
      previous.map((node) =>
        node.id === id
          ? {
              ...node,
              position: roundVec([object.position.x, object.position.y, object.position.z]),
              rotation: roundVec([object.rotation.x, object.rotation.y, object.rotation.z], 5),
              scale: roundVec([object.scale.x, object.scale.y, object.scale.z]),
            }
          : node,
      ),
    );
  };

  const handleGizmoDown = () => {
    gizmoBusyRef.current = true;
    if (gizmoReleaseTimerRef.current != null) {
      window.clearTimeout(gizmoReleaseTimerRef.current);
      gizmoReleaseTimerRef.current = null;
    }
  };

  const handleGizmoUp = () => {
    if (gizmoReleaseTimerRef.current != null) window.clearTimeout(gizmoReleaseTimerRef.current);
    gizmoReleaseTimerRef.current = window.setTimeout(() => {
      gizmoBusyRef.current = false;
      gizmoReleaseTimerRef.current = null;
    }, 200);
  };

  const handleSelect = (id: string, additive: boolean) => {
    setSelectedIds((previous) => {
      if (!additive && !multiSelectMode) return [id];
      if (previous.includes(id)) return previous.filter((item) => item !== id);
      return [...previous, id];
    });
  };

  const toggleMultiSelectMode = () => {
    const next = !multiSelectMode;
    setMultiSelectMode(next);
    if (next) setSelectedIds([]);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)
      ) {
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateSelected();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelected();
        return;
      }
      if (event.key === "Escape") {
        setSelectedIds([]);
        return;
      }
      const key = event.key.toLowerCase();
      if (!mod && key === "w") setMode("translate");
      else if (!mod && key === "e") setMode("rotate");
      else if (!mod && key === "r") setMode("scale");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const clearScene = () => {
    if (nodes.length === 0) return;
    if (!window.confirm("清空当前场景里的全部零件和装配组？")) return;
    setNodes([]);
    setMates([]);
    cycleStateRef.current.clear();
    setSelectedIds([]);
  };

  const exportJson = () => {
    const payload: SceneFile = { kind: SCENE_KIND, version: 2, nodes, mates };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
      "mechanical-assembly.json",
    );
  };

  const exportStl = () => {
    if (nodes.length === 0) {
      setNotice("场景是空的，没有可导出的几何体。");
      return;
    }
    const root = new THREE.Group();
    const appendChildren = (parentObject: THREE.Object3D, parentId: string | null) => {
      for (const node of nodes) {
        if (node.parentId !== parentId) continue;
        const object = new THREE.Group();
        object.position.set(node.position[0], node.position[1], node.position[2]);
        object.rotation.set(node.rotation[0], node.rotation[1], node.rotation[2]);
        object.scale.set(node.scale[0], node.scale[1], node.scale[2]);
        if (node.kind === "part" && node.type) {
          object.add(
            new THREE.Mesh(
              partGeometry(node.type),
              new THREE.MeshStandardMaterial({ color: PART_META[node.type].color }),
            ),
          );
        }
        parentObject.add(object);
        appendChildren(object, node.id);
      }
    };
    appendChildren(root, null);
    const data = new STLExporter().parse(root, { binary: true });
    downloadBlob(new Blob([data], { type: "model/stl" }), "mechanical-assembly.stl");
  };

  const openImportPicker = () => fileInputRef.current?.click();

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { nodes?: unknown; mates?: unknown };
      const next = sanitizeNodes(parsed?.nodes);
      if (!next) {
        setNotice("这个文件不是可读取的机械装配场景。");
        return;
      }
      setNodes(next);
      setMates(sanitizeMates(parsed?.mates, next));
      cycleStateRef.current.clear();
      setRunning(false);
      setSelectedIds([]);
      setNotice("场景已导入。");
    } catch {
      setNotice("这个文件不是可读取的机械装配场景。");
    }
  };

  const canGroup =
    selectedNodes.length >= 2 && selectedNodes.every((node) => node.parentId === selectedNodes[0].parentId);
  const pairParts =
    selectedNodes.length === 2 && selectedNodes.every((node) => node.kind === "part")
      ? selectedNodes
      : null;
  let pairingType: MateType | null = null;
  if (pairParts) {
    const [partA, partB] = pairParts;
    if (partA.type === "spurGear" && partB.type === "spurGear") pairingType = "gearGear";
    else if (
      (partA.type === "spurGear" && partB.type === "rack") ||
      (partA.type === "rack" && partB.type === "spurGear")
    ) {
      pairingType = "gearRack";
    }
  }
  const pairAlreadyMated =
    Boolean(pairingType && pairParts) &&
    mates.some(
      (mate) =>
        mate.type === pairingType &&
        pairParts !== null &&
        ((mate.a === pairParts[0].id && mate.b === pairParts[1].id) ||
          (mate.a === pairParts[1].id && mate.b === pairParts[0].id)),
    );
  const selectedConflictMessage = selectedNode ? motion.conflictById.get(selectedNode.id) ?? null : null;
  let selectedMotionText = "";
  if (selectedNode && selectedNode.kind === "part") {
    if (motion.frozenIds.has(selectedNode.id)) {
      selectedMotionText = "该零件所在运动链存在冲突，已冻结。";
    } else {
      const rot = motion.rotSpeed[selectedNode.id] ?? 0;
      const lin = motion.linSpeed[selectedNode.id] ?? 0;
      const segments: string[] = [];
      if (Math.abs(rot) > 1e-6) segments.push(`旋转 ${formatSigned(rot)} °/s`);
      if (Math.abs(lin) > 1e-6) segments.push(`平移 ${formatSigned(lin)} mm/s`);
      selectedMotionText = segments.length > 0 ? `实际运动：${segments.join("，")}` : "实际运动：静止";
    }
  }

  const roots = childrenByParent.get(null) ?? [];

  const renderRows = (parentId: string | null, depth: number): ReactNode[] =>
    (childrenByParent.get(parentId) ?? []).map((node) => {
      const conflictMessage = motion.conflictById.get(node.id);
      return (
        <div key={node.id}>
          <button
            type="button"
            className="mech-scene-row"
            onClick={(event) => handleSelect(node.id, event.ctrlKey || event.metaKey || event.shiftKey)}
            style={{
              ...sceneRowStyle,
              paddingLeft: 6 + depth * 14,
              background: conflictMessage ? "#fde8e8" : selectedSet.has(node.id) ? "#fff3d6" : "transparent",
              color: conflictMessage ? "#b91c1c" : "#1d2129",
            }}
            title={
              node.kind === "group"
                ? "装配组（点选后可整体移动）"
                : conflictMessage
                  ? `冲突：${conflictMessage}`
                  : node.type
                    ? `${PART_META[node.type].label} · ${PART_META[node.type].spec}`
                    : "零件"
            }
          >
            {node.kind === "part" && node.type && thumbnails[node.type] ? (
              <img src={thumbnails[node.type]} alt="" draggable={false} style={sceneRowThumbStyle} />
            ) : (
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: node.kind === "group" ? 2 : "50%",
                  background: node.kind === "part" && node.type ? PART_META[node.type].color : "#4e5969",
                  border: node.kind === "group" ? "1px solid #4e5969" : "none",
                  flex: "0 0 auto",
                }}
              />
            )}
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>
              {node.name}
            </span>
            <span style={{ display: "flex", gap: 3, flexShrink: 0 }}>
              {node.drive ? <span style={badgeStyle}>{node.drive.kind === "rotate" ? "旋" : "移"}</span> : null}
              {node.fixed ? <span style={badgeStyle}>固</span> : null}
              {conflictMessage ? (
                <span style={{ ...badgeStyle, background: "#fee2e2", color: "#b91c1c" }}>冲突</span>
              ) : null}
            </span>
          </button>
          {renderRows(node.id, depth + 1)}
        </div>
      );
    });

  return (
    <div style={pageStyle}>
      <div style={toolbarStyle}>
        <strong style={{ fontSize: 16, color: "#1d2129" }}>机械组合建模</strong>
        <span className="toolbar-muted" style={{ flex: "1 1 260px" }}>
          点击左侧零件添加；电脑按住 Ctrl 或触屏点「多选」后可依次点选零件来打组或配对。选中后在视口里拖坐标轴移动/旋转/缩放，加驱动会自动开始运动。
        </span>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <ToolButton active={mode === "translate"} onClick={() => setMode("translate")}>
            移动
          </ToolButton>
          <ToolButton active={mode === "rotate"} onClick={() => setMode("rotate")}>
            旋转
          </ToolButton>
          <ToolButton active={mode === "scale"} onClick={() => setMode("scale")}>
            缩放
          </ToolButton>
          <span style={separatorStyle} />
          <label style={checkStyle}>
            <input type="checkbox" checked={snap} onChange={(event) => setSnap(event.target.checked)} />
            吸附
          </label>
          <select
            value={snapStep}
            onChange={(event) => setSnapStep(Number(event.target.value))}
            style={selectStyle}
            title="移动吸附步长（mm）"
            disabled={!snap}
          >
            {[1, 5, 10].map((step) => (
              <option key={step} value={step}>
                {step} mm
              </option>
            ))}
          </select>
          <span style={separatorStyle} />
          <ToolButton active={running} onClick={toggleRunning}>
            {running ? "暂停运动" : "运行运动"}
          </ToolButton>
          <span style={separatorStyle} />
          <ToolButton onClick={openImportPicker}>导入 JSON</ToolButton>
          <ToolButton onClick={exportJson}>导出 JSON</ToolButton>
          <ToolButton onClick={exportStl}>导出 STL</ToolButton>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            onChange={handleImportFile}
          />
        </div>
        <span style={{ fontSize: 12, color: saveState === "error" ? "#d4380d" : "#86909c", whiteSpace: "nowrap" }}>
          {running ? "运行中" : saveState === "saved" ? "已保存" : saveState === "saving" ? "保存中…" : "未保存"}
        </span>
      </div>
      {notice ? (
        <div style={noticeStyle} role="status">
          {notice}
        </div>
      ) : null}
      {motion.conflicts.length > 0 ? (
        <div style={conflictBannerStyle} role="alert">
          <strong>运动冲突（相关零件已标红并停止）：</strong>
          {motion.conflicts.map((conflict) => (
            <div key={conflict.partId}>
              {nodeById.get(conflict.partId)?.name ?? conflict.partId}：{conflict.message}
            </div>
          ))}
        </div>
      ) : null}
      <div style={mainStyle}>
        <aside style={{ ...panelStyle, width: 236, flex: "0 0 236px" }}>
          <h3 style={panelTitleStyle}>零件库（点击添加）</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
            {PART_ORDER.map((type) => (
              <button
                key={type}
                type="button"
                className="mech-part-button"
                title={`${PART_META[type].label} · ${PART_META[type].spec}`}
                onClick={() => addPart(type)}
                style={partButtonStyle}
              >
                <span style={thumbFrameStyle}>
                  {thumbnails[type] ? (
                    <img
                      className="mech-part-thumb"
                      src={thumbnails[type]}
                      alt=""
                      draggable={false}
                      style={thumbImageStyle}
                    />
                  ) : (
                    <span
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 3,
                        background: PART_META[type].color,
                      }}
                    />
                  )}
                </span>
                <span style={partButtonLabelStyle}>{PART_META[type].label}</span>
              </button>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 16, gap: 6 }}>
            <h3 style={{ ...panelTitleStyle, margin: 0 }}>场景</h3>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                onClick={toggleMultiSelectMode}
                title="触屏没有 Ctrl：打开后依次点选多个零件，再配对或打组"
                style={{
                  ...smallButtonStyle,
                  background: multiSelectMode ? "#2f6fed" : "#ffffff",
                  borderColor: multiSelectMode ? "#2f6fed" : "#cfd7e2",
                  color: multiSelectMode ? "#ffffff" : "#4e5969",
                }}
              >
                {multiSelectMode ? "退出多选" : "多选"}
              </button>
              <button type="button" onClick={clearScene} disabled={nodes.length === 0} style={smallButtonStyle}>
                清空
              </button>
            </div>
          </div>
          {multiSelectMode ? (
            <div className="toolbar-muted" style={{ marginTop: 6, fontSize: 11, color: "#2f6fed", lineHeight: 1.6 }}>
              多选中：依次点选要配对或打组的零件（再点一次取消），然后在右侧点「配对」。
            </div>
          ) : null}
          <div style={{ marginTop: 6 }}>{roots.length > 0 ? renderRows(null, 0) : <span className="toolbar-muted">还没有零件，点击上方按钮添加。</span>}</div>
          <div className="toolbar-muted" style={{ marginTop: 12, lineHeight: 1.6, fontSize: 11 }}>
            电脑按住 Ctrl 点击、触屏点上方「多选」后依次点零件，可多选打组或配对；配对支持 直齿轮↔直齿轮、直齿轮↔齿条，配对时会自动摆正到啮合位置。
          </div>
        </aside>
        <div style={viewportStyle}>
          <Canvas
            dpr={[1, 2]}
            gl={{ antialias: true }}
            camera={{ position: [105, 95, 130], fov: 42, near: 1, far: 3000 }}
            onPointerMissed={(event: MouseEvent) => {
              if (gizmoBusyRef.current || event.button !== 0) return;
              setSelectedIds([]);
            }}
          >
            <color attach="background" args={["#eef2f7"]} />
            <hemisphereLight args={["#ffffff", "#aab7c6", 1.5]} />
            <directionalLight position={[90, 150, 110]} intensity={2.4} />
            <directionalLight position={[-110, 70, -90]} intensity={0.8} />
            <Grid
              args={[600, 600]}
              cellSize={10}
              cellThickness={0.6}
              cellColor="#c4cfdb"
              sectionSize={50}
              sectionThickness={0.8}
              sectionColor="#9aabbd"
              fadeDistance={650}
              fadeStrength={1.1}
              position={[0, -0.05, 0]}
            />
            {roots.map((node) => (
              <SceneNodeView
                key={node.id}
                node={node}
                childrenByParent={childrenByParent}
                highlightIds={highlightIds}
                conflictIds={conflictIdSet}
                registerObject={registerObject}
                isGizmoBusy={isGizmoBusy}
                onSelect={handleSelect}
                onHoverPart={(hovered) => {
                  document.body.style.cursor = hovered ? "pointer" : "";
                }}
              />
            ))}
            {selectedObject && selectedNode && !selectedNode.fixed ? (
              <TransformControls
                object={selectedObject}
                mode={mode}
                size={0.85}
                translationSnap={snap ? snapStep : null}
                rotationSnap={snap ? THREE.MathUtils.degToRad(ROTATION_SNAP_DEG) : null}
                scaleSnap={snap ? 0.1 : null}
                onObjectChange={handleGizmoChange}
                onMouseDown={handleGizmoDown}
                onMouseUp={handleGizmoUp}
              />
            ) : null}
            <OrbitControls
              makeDefault
              enableDamping
              dampingFactor={0.12}
              target={[0, 10, 0]}
              minDistance={25}
              maxDistance={700}
              mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }}
            />
            <GizmoHelper alignment="bottom-right" margin={[58, 58]}>
              <GizmoViewport axisColors={["#ef4444", "#22c55e", "#3b82f6"]} labelColor="#ffffff" />
            </GizmoHelper>
          </Canvas>
          <div style={viewHintStyle}>
            左键拖动空白处旋转视角 · 右键拖动平移 · 滚轮缩放
          </div>
        </div>
        <aside style={{ ...panelStyle, width: 276, flex: "0 0 276px" }}>
          <h3 style={panelTitleStyle}>属性</h3>
          {selectedNodes.length === 0 ? (
            <p className="toolbar-muted" style={{ margin: 0, lineHeight: 1.6 }}>
              在场景或左侧列表中点选一个零件，查看并修改它的位置、旋转和缩放。
            </p>
          ) : selectedNodes.length > 1 ? (
            <>
              <p style={{ margin: "0 0 10px", fontSize: 13, color: "#1d2129" }}>已选 {selectedNodes.length} 个对象</p>
              <div style={actionRowStyle}>
                <ToolButton onClick={groupSelected} disabled={!canGroup} title={canGroup ? "把选中的对象组成一个装配组" : "只能把同一层级的对象打组"}>
                  打组
                </ToolButton>
                <ToolButton onClick={deleteSelected}>删除</ToolButton>
                <ToolButton onClick={() => setSelectedIds([])}>取消选择</ToolButton>
              </div>
              <p className="toolbar-muted" style={{ margin: "10px 0 0", lineHeight: 1.6 }}>
                打组后会生成一个可整体变换的装配组。
              </p>
              {pairParts ? (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12, color: "#4e5969", marginBottom: 6 }}>配对</div>
                  {pairingType ? (
                    <>
                      <ToolButton
                        onClick={() => createMate(pairingType, pairParts[0], pairParts[1])}
                        disabled={pairAlreadyMated}
                        title={pairAlreadyMated ? "这两个零件已经配过对了" : "建立运动配对"}
                      >
                        {pairAlreadyMated ? `已配对（${mateTypeLabel(pairingType)}）` : `配对（${mateTypeLabel(pairingType)}）`}
                      </ToolButton>
                      <p className="toolbar-muted" style={{ margin: "8px 0 0", lineHeight: 1.6, fontSize: 11 }}>
                        {pairingType === "gearRack"
                          ? "配对后自动把齿轮立在齿条上方并对齐齿槽；齿轮旋转会带动齿条平移。"
                          : "配对后自动立起两齿轮，中心距按节圆半径对齐；两轮 1:1 反向转动。"}
                      </p>
                    </>
                  ) : (
                    <p className="toolbar-muted" style={{ margin: 0, lineHeight: 1.6 }}>
                      当前组合不支持配对：支持 直齿轮↔直齿轮 或 直齿轮↔齿条。
                    </p>
                  )}
                </div>
              ) : selectedNodes.length === 2 ? (
                <p className="toolbar-muted" style={{ margin: "10px 0 0", lineHeight: 1.6 }}>
                  配对只能选两个零件，装配组不参与配对。
                </p>
              ) : null}
            </>
          ) : selectedNode ? (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: selectedNode.kind === "group" ? 2 : "50%",
                    background:
                      selectedNode.kind === "part" && selectedNode.type
                        ? PART_META[selectedNode.type].color
                        : "#4e5969",
                    border: selectedNode.kind === "group" ? "1px solid #1d2129" : "none",
                  }}
                />
                <strong style={{ fontSize: 13, color: "#1d2129" }}>{selectedNode.name}</strong>
                <span className="toolbar-muted" style={{ fontSize: 11 }}>
                  {selectedNode.kind === "group"
                    ? "装配组"
                    : selectedNode.type
                      ? `${PART_META[selectedNode.type].label} · ${PART_META[selectedNode.type].spec}`
                      : ""}
                </span>
              </div>
              {selectedConflictMessage ? <p style={conflictTextStyle}>{selectedConflictMessage}</p> : null}
              {running ? (
                <p className="toolbar-muted" style={{ margin: "0 0 4px", lineHeight: 1.6 }}>
                  运行中，位置/旋转不再实时显示；暂停后可查看和编辑。
                </p>
              ) : (
                <>
                  <Vec3Fields
                    label="位置（mm）"
                    values={selectedNode.position.map((value) => round(value, 3)) as Vec3}
                    onChange={(values) => updateNode(selectedNode.id, { position: roundVec(values) })}
                    disabled={selectedNode.fixed === true}
                  />
                  <Vec3Fields
                    label="旋转（°）"
                    values={selectedNode.rotation.map((value) => round(THREE.MathUtils.radToDeg(value), 2)) as Vec3}
                    onChange={(values) =>
                      updateNode(selectedNode.id, {
                        rotation: roundVec(
                          values.map((value) => THREE.MathUtils.degToRad(value)) as Vec3,
                          5,
                        ),
                      })
                    }
                    disabled={selectedNode.fixed === true}
                  />
                </>
              )}
              <Vec3Fields
                label="缩放"
                values={selectedNode.scale.map((value) => round(value, 3)) as Vec3}
                onChange={(values) =>
                  updateNode(selectedNode.id, {
                    scale: values.map((value) => (Math.abs(value) < 0.01 ? 0.01 : value)) as Vec3,
                  })
                }
                step={0.1}
                disabled={selectedNode.fixed === true}
              />
              <div style={{ marginTop: 12, fontSize: 12, color: "#4e5969" }}>轴向对齐</div>
              <div style={{ ...actionRowStyle, marginTop: 6 }}>
                <ToolButton onClick={() => alignAxis("x")} disabled={selectedNode.fixed === true}>X 轴</ToolButton>
                <ToolButton onClick={() => alignAxis("y")} disabled={selectedNode.fixed === true}>Y 轴</ToolButton>
                <ToolButton onClick={() => alignAxis("z")} disabled={selectedNode.fixed === true}>Z 轴</ToolButton>
              </div>
              <div style={{ ...actionRowStyle, marginTop: 12 }}>
                <ToolButton onClick={duplicateSelected}>复制</ToolButton>
                {selectedNode.kind === "group" ? (
                  <ToolButton onClick={ungroupSelected}>解组</ToolButton>
                ) : (
                  <ToolButton onClick={dropToGround} disabled={selectedNode.fixed === true}>贴地</ToolButton>
                )}
                <ToolButton onClick={deleteSelected}>删除</ToolButton>
              </div>
              {selectedNode.kind === "part" ? (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 12, color: "#4e5969", marginBottom: 6 }}>运动</div>
                  <label style={{ ...checkStyle, marginBottom: 8 }}>
                    <input
                      type="checkbox"
                      checked={selectedNode.fixed === true}
                      onChange={(event) => updateNode(selectedNode.id, { fixed: event.target.checked })}
                    />
                    固定这个零件（不参与运动，也不能拖动）
                  </label>
                  <div style={actionRowStyle}>
                    <ToolButton
                      active={selectedNode.drive?.kind === "rotate"}
                      onClick={() => setDriveKind(selectedNode, "rotate")}
                    >
                      旋转驱动
                    </ToolButton>
                    <ToolButton
                      active={selectedNode.drive?.kind === "linear"}
                      onClick={() => setDriveKind(selectedNode, "linear")}
                    >
                      平移驱动
                    </ToolButton>
                    {selectedNode.drive ? (
                      <ToolButton
                        onClick={() => {
                          updateNode(selectedNode.id, { drive: undefined });
                          resetCycleState(selectedNode.id);
                        }}
                      >
                        取消驱动
                      </ToolButton>
                    ) : null}
                  </div>
                  {selectedNode.drive ? (
                    <>
                      <div style={{ ...actionRowStyle, marginTop: 8 }}>
                        <ToolButton
                          active={selectedNode.drive.mode !== "cycle"}
                          onClick={() => setDriveMode(selectedNode, "continuous")}
                        >
                          连续
                        </ToolButton>
                        <ToolButton
                          active={selectedNode.drive.mode === "cycle"}
                          onClick={() => setDriveMode(selectedNode, "cycle")}
                        >
                          往复循环
                        </ToolButton>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                        <span style={{ fontSize: 12, color: "#4e5969", whiteSpace: "nowrap" }}>
                          {selectedNode.drive.kind === "rotate" ? "速度 °/s" : "速度 mm/s"}
                        </span>
                        <div style={{ width: 90 }}>
                          <NumField
                            ariaLabel="驱动速度"
                            value={round(selectedNode.drive.speed, 2)}
                            step={10}
                            onChange={(speed) => {
                              if (!selectedNode.drive) return;
                              updateNode(selectedNode.id, {
                                drive: {
                                  ...selectedNode.drive,
                                  speed: selectedNode.drive.mode === "cycle" ? Math.abs(speed) : speed,
                                },
                              });
                            }}
                          />
                        </div>
                        {selectedNode.drive.mode !== "cycle" ? (
                          <ToolButton
                            onClick={() => {
                              if (!selectedNode.drive) return;
                              updateNode(selectedNode.id, {
                                drive: { ...selectedNode.drive, speed: -selectedNode.drive.speed },
                              });
                            }}
                          >
                            反向
                          </ToolButton>
                        ) : null}
                      </div>
                      {selectedNode.drive.mode === "cycle" ? (
                        <>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                            <span style={{ fontSize: 12, color: "#4e5969", whiteSpace: "nowrap" }}>
                              {selectedNode.drive.kind === "rotate" ? "正转°" : "前进 mm"}
                            </span>
                            <div style={{ width: 76 }}>
                              <NumField
                                ariaLabel={selectedNode.drive.kind === "rotate" ? "正转角度" : "前进距离"}
                                value={round(selectedNode.drive.forward ?? 0, 2)}
                                step={15}
                                onChange={(value) => {
                                  if (!selectedNode.drive) return;
                                  updateNode(selectedNode.id, {
                                    drive: { ...selectedNode.drive, forward: Math.max(0, value) },
                                  });
                                  resetCycleState(selectedNode.id);
                                }}
                              />
                            </div>
                            <span style={{ fontSize: 12, color: "#4e5969", whiteSpace: "nowrap" }}>
                              {selectedNode.drive.kind === "rotate" ? "反转°" : "后退 mm"}
                            </span>
                            <div style={{ width: 76 }}>
                              <NumField
                                ariaLabel={selectedNode.drive.kind === "rotate" ? "反转角度" : "后退距离"}
                                value={round(selectedNode.drive.reverse ?? 0, 2)}
                                step={15}
                                onChange={(value) => {
                                  if (!selectedNode.drive) return;
                                  updateNode(selectedNode.id, {
                                    drive: { ...selectedNode.drive, reverse: Math.max(0, value) },
                                  });
                                  resetCycleState(selectedNode.id);
                                }}
                              />
                            </div>
                          </div>
                          <label style={{ ...checkStyle, marginTop: 8 }}>
                            <input
                              type="checkbox"
                              checked={selectedNode.drive.loop !== false}
                              onChange={(event) => {
                                if (!selectedNode.drive) return;
                                updateNode(selectedNode.id, {
                                  drive: { ...selectedNode.drive, loop: event.target.checked },
                                });
                                resetCycleState(selectedNode.id);
                              }}
                            />
                            循环（不勾选则一正一反后停下）
                          </label>
                        </>
                      ) : null}
                    </>
                  ) : null}
                  <p className="toolbar-muted" style={{ margin: "8px 0 0", lineHeight: 1.6, fontSize: 11 }}>
                    {selectedMotionText}
                  </p>
                  <p className="toolbar-muted" style={{ margin: "6px 0 0", lineHeight: 1.6, fontSize: 11 }}>
                    旋转绕本地 Y 轴，平移沿本地 X 轴；点驱动后自动开始运动（顶部可暂停）。往复循环模式先走「正转/前进」，再走「反转/后退」；固定后若仍有驱动或配对带动会标红报冲突。
                  </p>
                </div>
              ) : null}
              <p className="toolbar-muted" style={{ margin: "12px 0 0", lineHeight: 1.6, fontSize: 11 }}>
                装配组的位置、旋转、缩放会作用到组内全部零件；选中组内单个零件后也可以单独调整。
              </p>
            </>
          ) : null}
          <div style={{ marginTop: 18, borderTop: "1px solid #e5e6eb", paddingTop: 12 }}>
            <h3 style={panelTitleStyle}>配对（{mates.length}）</h3>
            {mates.length === 0 ? (
              <p className="toolbar-muted" style={{ margin: 0, lineHeight: 1.6 }}>
                选中 直齿轮 + 直齿轮，或 直齿轮 + 齿条（电脑可按住 Ctrl 点选，触屏先在场景上方点「多选」），然后在上方点「配对」。
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {mates.map((mate) => {
                  const partA = nodeById.get(mate.a);
                  const partB = nodeById.get(mate.b);
                  return (
                    <div key={mate.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {partA?.name ?? "?"} ↔ {partB?.name ?? "?"} · {mateTypeLabel(mate.type)}
                      </span>
                      {partA && partB ? (
                        <button
                          type="button"
                          onClick={() => {
                            const patches = computeMateRepair(mate.type, partA, partB);
                            if (!patches || patches.size === 0) {
                              setNotice("这个配对暂时不能自动对正（零件不在同一层级、被固定或类型不符）。");
                              return;
                            }
                            setNodes((previous) =>
                              previous.map((node) => {
                                const patch = patches.get(node.id);
                                return patch ? { ...node, ...patch } : node;
                              }),
                            );
                            for (const partId of patches.keys()) cycleStateRef.current.delete(partId);
                            setNotice("已按机械啮合位置对正。");
                          }}
                          style={smallButtonStyle}
                          title="重新摆正这一对零件的啮合位置"
                        >
                          对正
                        </button>
                      ) : null}
                      <button type="button" onClick={() => removeMate(mate.id)} style={smallButtonStyle}>
                        删除
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function ToolButton({
  active = false,
  children,
  onClick,
  disabled = false,
  title,
}: {
  active?: boolean;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      style={{
        padding: "5px 10px",
        fontSize: 12,
        border: `1px solid ${active ? "#2f6fed" : "#cfd7e2"}`,
        background: disabled ? "#f2f4f7" : active ? "#2f6fed" : "#ffffff",
        color: disabled ? "#a7b0bc" : active ? "#ffffff" : "#1d2129",
        borderRadius: 6,
        cursor: disabled ? "not-allowed" : "pointer",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </button>
  );
}

const pageStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const toolbarStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  flexWrap: "wrap",
  background: "#ffffff",
  borderRadius: 8,
  boxShadow: "0 1px 3px rgba(0, 0, 0, 0.08)",
  padding: "10px 12px",
};

const mainStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  gap: 10,
};

const panelStyle: CSSProperties = {
  background: "#ffffff",
  borderRadius: 8,
  boxShadow: "0 1px 3px rgba(0, 0, 0, 0.08)",
  padding: 12,
  overflowY: "auto",
  overflowX: "hidden",
  minHeight: 0,
};

const panelTitleStyle: CSSProperties = {
  margin: "0 0 8px",
  fontSize: 13,
  color: "#1d2129",
};

const viewportStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  position: "relative",
  borderRadius: 8,
  overflow: "hidden",
  boxShadow: "0 1px 3px rgba(0, 0, 0, 0.08)",
  background: "#eef2f7",
};

const viewHintStyle: CSSProperties = {
  position: "absolute",
  left: 12,
  bottom: 10,
  padding: "4px 10px",
  borderRadius: 6,
  background: "rgba(255, 255, 255, 0.86)",
  color: "#4e5969",
  fontSize: 11,
  pointerEvents: "none",
};

const noticeStyle: CSSProperties = {
  padding: "8px 12px",
  borderRadius: 6,
  background: "#fff7e6",
  border: "1px solid #ffd591",
  color: "#874d00",
  fontSize: 12,
};

const conflictBannerStyle: CSSProperties = {
  padding: "8px 12px",
  borderRadius: 6,
  background: "#fff1f0",
  border: "1px solid #ffa39e",
  color: "#b91c1c",
  fontSize: 12,
  lineHeight: 1.6,
};

const conflictTextStyle: CSSProperties = {
  margin: "0 0 8px",
  padding: "6px 8px",
  borderRadius: 5,
  background: "#fff1f0",
  color: "#b91c1c",
  fontSize: 12,
  lineHeight: 1.5,
};

const badgeStyle: CSSProperties = {
  fontSize: 10,
  lineHeight: "16px",
  padding: "0 4px",
  borderRadius: 4,
  background: "#eef2f7",
  color: "#4e5969",
  flex: "0 0 auto",
};

const separatorStyle: CSSProperties = {
  width: 1,
  height: 18,
  background: "#e5e6eb",
  margin: "0 2px",
};

const checkStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 12,
  color: "#4e5969",
};

const selectStyle: CSSProperties = {
  padding: "4px 6px",
  fontSize: 12,
  border: "1px solid #cfd7e2",
  borderRadius: 6,
  background: "#ffffff",
  color: "#1d2129",
};

const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "4px 6px",
  fontSize: 12,
  border: "1px solid #d4dbe5",
  borderRadius: 4,
  color: "#1d2129",
  background: "#ffffff",
};

const actionRowStyle: CSSProperties = {
  display: "flex",
  gap: 6,
  flexWrap: "wrap",
  alignItems: "center",
};

const partButtonStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "flex-start",
  gap: 4,
  padding: "6px 4px",
  minWidth: 0,
  fontSize: 11,
  border: "1px solid #dfe5ec",
  background: "#f7f9fb",
  color: "#1d2129",
  borderRadius: 6,
  cursor: "pointer",
  textAlign: "center",
};

const thumbFrameStyle: CSSProperties = {
  width: 48,
  height: 48,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 6,
  background: "#eef2f7",
  overflow: "hidden",
  flex: "0 0 auto",
};

const thumbImageStyle: CSSProperties = {
  width: "100%",
  height: "100%",
  objectFit: "contain",
  display: "block",
  pointerEvents: "none",
};

const partButtonLabelStyle: CSSProperties = {
  width: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const sceneRowThumbStyle: CSSProperties = {
  width: 20,
  height: 20,
  borderRadius: 4,
  background: "#eef2f7",
  objectFit: "contain",
  flex: "0 0 auto",
  display: "block",
};

const sceneRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  width: "100%",
  padding: "5px 6px",
  border: "none",
  borderRadius: 5,
  background: "transparent",
  color: "#1d2129",
  fontSize: 12,
  cursor: "pointer",
  textAlign: "left",
};

const smallButtonStyle: CSSProperties = {
  padding: "3px 8px",
  fontSize: 11,
  border: "1px solid #cfd7e2",
  background: "#ffffff",
  color: "#4e5969",
  borderRadius: 5,
  cursor: "pointer",
};
