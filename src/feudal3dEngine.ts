import {groupCadFaces,type CadSurface} from "./feudal3dFaces";
import {bodyGeometry, copyNativeBody, type NativeBody,type NativeOperation} from "./feudal3dNative";
import {subtractGeometry} from "./feudal3dCsg";
import { sprocketGeometry, sprocketLoop, sprocketTipRadius, SPROCKET_08B } from "./feudal3dSprocket";
import type {Feudal3dBodyPick} from "./Feudal3dBodyEditor";
import * as THREE from "three";
import { matchesSheetFeature, resolveSheetHistory, sheetPatternInstances, type SheetHistoryFeature } from './feudal3dSheetFeatures';
import { appendFeudal3dLog } from "./feudal3dLog";
import { aabbSizeMm, download3mf, downloadStl as saveStlFile, fileStem3mf, meshFromGeometry, type Mesh3mf } from "./feudal3d3mf";
import {
  buildSheetFlatGeometry,
  buildSheetGeometry,
  type SheetFlangeSpec,
  type SheetPart,
  type SheetPickEdge,
} from "./feudal3dSheet";
import {
  FEUDAL3D_DEMO_DOCUMENT,
  type Feudal3dDocument,
  type Feudal3dSolidDoc,
  type Feudal3dSolidFeatureDoc,
} from "./feudal3dDocument";
import {
  FEUDAL3D_GAMEPAD_HINT,
  feudal3dAimClient,
  feudal3dPointer,
  lockFeudal3dPointer,
  setFeudal3dPointer,
  stepFeudal3dPointer,
  feudal3dGamepadAllows,
  feudal3dGamepadTyping,
  handleFeudal3dGamepadMenu,
  readFeudal3dGamepad,
} from "./feudal3dGamepad";

/**
 * Feudal3D 三维建模引擎（纯 three.js，自绘视图控制，为平板触摸优化）。
 *
 * 第一版能力：
 * - 双击实体平面 → 进入草图模式（相机自动正对所选面）；单击只选中面
 * - 移动模式：按住零件沿当前视线平移，相机不转动、不切到正对面
 * - 草图：拖动一笔自由绘制 / 点按逐个添加角点，自动闭合成多边形
 * - 拉伸：实时预览深度与方向，确认后生成新实体（可撤销）
 * - 倒圆角：选中侧面 → 点选平行于拉伸方向的边线 → 设半径生成圆角（可撤销）
 * - 测量：点选两个平面，显示沿法向的垂直距离（须平行）
 * - 视图：画布拖动旋转、滚轮/双指缩放、双指平移；右侧按钮：适应窗口、正交/透视。
 *   标准手柄：左摇杆旋转、右摇杆平移、扳机缩放，A 选画面中心。
 *   实体建模（「实体」工作区 / 特征建模编辑）自动用正交投影（视锥随视距派生，切换取景不变）
 *
 * 实体都是「轮廓沿法向挤出」的棱柱，没有做布尔并（面与面交界处保留接缝线），
 * 几何烘焙到世界坐标（mesh 无变换），三角形按「法线+平面距离」聚类成可拾取的面。
 */

/** 工作模式：select=选择面；sketch=面上画草图；extrude=拉伸预览；edgeFillet=选边倒圆角；baseFlange/edgeFlange=钣金；measure=两面垂直距离 */
export type Feudal3dMode = "select" | "sketch" | "extrude" | "edgeFillet" | "baseFlange" | "edgeFlange" | "measure";
export type Feudal3dWorkspace = "solid" | "sheet";

/** 引擎回推给 React UI 的状态 */
export type Feudal3dState = {
  mode: Feudal3dMode;
  workspace: Feudal3dWorkspace;
  /** 当前零件名（装配页反向建模带过来，空 = 无） */
  partName: string;
  /** 视图投影：true = 正交（实体建模默认），false = 透视 */
  ortho: boolean;
  /** 钣金：板厚 / K 因子 / 折弯角 / 法兰长度 / 内半径 / 展开预览 */
  thickness: number;
  kFactor: number;
  bendAngle: number;
  flangeLength: number;
  flangeReverse?: boolean;
  innerRadius: number;
  sheetFlat: boolean;
  hasSheetBase: boolean;
  /** 是否选中了一个面 */
  hasSelection: boolean;
  selectedSurface?:CadSurface["kind"];
  /** 草图多边形顶点数 */
  sketchPoints: number;
  /** 当前草图工具 */
  tool: Feudal3dTool;
  /** 当前草图图元类型（none = 自由轮廓，无自动标注） */
  primKind: "none" | "rect" | "circle" | "tube" | "hex" | "sprocket";
  sprocketTeeth: number;
  /** 拉伸深度 */
  depth: number;
  /** 拉伸方向：1 = 沿面法向向外，-1 = 向内 */
  dir: 1 | -1;
  /** 方管工具：壁厚（mm） */
  tubeWall: number;
  /** 场景实体数（含基座） */
  solidCount: number;
  /** 每个可见实体自身的包围框尺寸（毫米，X × Y × Z） */
  solidSizes: Feudal3dSolidSize[];
  /** 倒圆角半径（edgeFillet 模式） */
  filletRadius: number;
  /** 倒圆角模式是否已点选边线 */
  edgeFilletPicked: boolean;
  /** 特征树快照（每次树变化时更新） */
  features: Feudal3dFeatureInfo[];
  /** 特征树版本号（树变化时 +1） */
  featureVersion: number;
  /** 当前选中待编辑的特征 id（特征树点选），null = 未选 */
  selectedFeatureId: number | null;
  /** 当前选中的原点基准面名（null = 未选） */
  selectedPlaneName: string | null;
  /** 正在点选阵列对象（创建或改种子） */
  patternPick: boolean;
  /** 瞬时提示消息 */
  message: string;
  messageSeq: number;
  /** 草图意图：新建轮廓 / 修改已有草图 */
  sketchIntent: "create" | "edit" | "";
  /** 选面模式下保留的未拉伸草图（退出草图不清空，可拖中心手柄拉伸/切除） */
  pendingSketch: boolean;
  /** 拖拽保留草图中心手柄时的实时深度（mm，正=拉伸负=切除；未拖拽为 null） */
  pendingDepth: number | null;
  /** 完成轮廓后固定在 2D，尚未进入拉伸 */
  sketchLocked: boolean;
  /** 修改草图时已选中的顶点数 */
  sketchSelCount: number;
  /** 草图内已选中的线条数（含整图选中） */
  sketchLineSelCount: number;
  /** 测量：已点选的平面数 0/1/2 */
  measureCount: number;
  /** 测量：两平行平面的垂直距离（mm）；未完成或不平行为 null */
  measureDistance: number | null;
  /** 移动模式：拖动零件平移，不旋转、不切到正对视角 */
  moveMode: boolean;
  /** 草图移动：已选参考点（待吸附到目标） */
  moveSnapHasBase: boolean;
  /** 草图移动：当前悬停/拖动是否吸附到某候选点 */
  moveSnapActive: boolean;
  /** 草图移动：吸附目标标签（原点 / 顶点），无吸附为空 */
  moveSnapLabel: string;
  /** 当前选中的实体是否已透明 */
  selectedGhost: boolean;
  /** 当前处于透明状态的实体数 */
  ghostCount: number;
};

type SketchSegRef = { chain: number; edge: number };

type Solid = {
  mesh: THREE.Mesh;
  /** 三角形索引 → 面 id（同一平面上的三角形归为一个“面”） */
  triFace: Int32Array;
  surfaces?:Map<number,CadSurface>;
  /** 面 id → 三角形索引列表 */
  faceTris: Map<number, number[]>;
  /** 包围盒中心（世界坐标），用于判断面法线是否朝外 */
  center: THREE.Vector3;
};

/** 棱柱构建参数（倒圆角重建几何时复用） */
type Prism = {
  origin: THREE.Vector3;
  xAxis: THREE.Vector3;
  yAxis: THREE.Vector3;
  zAxis: THREE.Vector3;
  depth: number;
};

/** 倒圆角：contourBase 中的角点序号 + 半径 */
type FilletSpec = { cornerIndex: number; radius: number };

/** 特征树内部记录（solid 引用 + 完整参数；fillet 记录与宿主特征共享同一 Solid） */
type FeatureRecord = {
  sheetFeature?: SheetHistoryFeature;
  id: number;
  name: string;
  type: "box" | "extrude" | "fillet" | "baseFlange" | "edgeFlange" | "cut" | "linearPattern" | "cutExtrude";
  solid: Solid;
  bbox: { min: THREE.Vector3; max: THREE.Vector3 };
  /** box：三向尺寸 */
  size?: THREE.Vector3;
  /** box/extrude/cutExtrude：构建棱柱的精确参数（倒圆角重建用；cutExtrude 为切除工具棱柱） */
  prism?: Prism;
  /** box/extrude：未倒圆角的原始轮廓（棱柱重建用）；cutExtrude 为外轮廓（切除工具重建用） */
  contourBase?: THREE.Vector2[];
  /** extrude（方管）：内腔原始轮廓（与 contourBase 同一草图成孔），无内腔为 null */
  contourInner?: THREE.Vector2[] | null;
  /** extrude（方管）：壁厚 mm */
  wall?: number;
  /** box/extrude：已应用的圆角（cornerIndex 为外轮廓角点序号；圆角半径恒存外角值） */
  fillets?: FilletSpec[];
  /** extrude/cutExtrude：草图面信息 */
  sketchOn?: {
    hostName: string;
    plane: SketchPlane;
    faceBBox: { min: THREE.Vector3; max: THREE.Vector3 };
  };
  /** extrude：草图图元（矩形/圆形） */
  sketchPrim?: SketchPrim | null;
  /** extrude：自由绘制轮廓 */
  sketchPolygon?: THREE.Vector2[] | null;
  /** extrude：镜像/阵列后的全部封闭环（含种子；多于 1 环时优先于 sketchPrim）；cutExtrude：全部切除环 */
  sketchLoops?: THREE.Vector2[][] | null;
  depth?: number;
  dir?: 1 | -1;
  // —— type = "fillet" 的记录字段 ——
  /** 宿主特征 id */
  hostId?: number;
  /** 圆角对应的轮廓角点序号 */
  cornerIndex?: number;
  /** 圆角半径 */
  radius?: number;
  /** 操作前宿主的圆角列表（撤销时恢复） */
  prevFillets?: FilletSpec[];
  /** 钣金边线法兰参数 */
  sheetFlange?: SheetFlangeSpec;
  /** 线性阵列各实例包围盒（含 seed），供代码视图逐片核对 */
  instanceBBoxes?: { id: number; bbox: { min: THREE.Vector3; max: THREE.Vector3 } }[];
};

/** 面上的草图坐标系：原点 + 两个切向轴 + 外法线 */
type SketchPlane = {
  origin: THREE.Vector3;
  xAxis: THREE.Vector3;
  yAxis: THREE.Vector3;
  normal: THREE.Vector3;
  plane: THREE.Plane;
};

/** 退出草图后保留在选面模式里的未拉伸草图：闭环可拉伸/切除，全部线条继续显示 */
type PendingSketch = {
  plane: SketchPlane;
  /** 可拉伸的封闭环（图元与闭合折线展开后的平面坐标） */
  loops: THREE.Vector2[][];
  /** 显示用全部线条（含未闭合折线） */
  chains: { pts: THREE.Vector2[]; closed: boolean }[];
  /** native 零件编辑态的宿主 body 下标（经典工作区为 null） */
  nativeTarget: number | null;
  /** 经典工作区宿主实体（切除用；基准面草图无宿主为 null） */
  hostSolid: Solid | null;
  /** 经典工作区宿主特征 id */
  hostFeatureId: number | null;
  hostName: string;
  /** 画草图时所在面的包围盒（世界坐标，标注/记录用） */
  faceBBox: { min: THREE.Vector3; max: THREE.Vector3 } | null;
};

/**
 * 草图会话的可序列化快照：草图自动存档/恢复只认这一份模型。
 * 新增草图数据（新图元、约束、圆角列表等）时在这里补字段，sketchSessionNow/applySketchSession 会自动带上。
 */
type SketchSession = {
  v: 1;
  at: number;
  plane: { origin: number[]; xAxis: number[]; yAxis: number[]; normal: number[] };
  onOrigin: boolean;
  hostName: string;
  faceRect: { minU: number; minV: number; maxU: number; maxV: number } | null;
  nativeTarget: number | null;
  tool: Feudal3dTool;
  sketchLocked: boolean;
  prim: SketchPrim | null;
  polygon: number[][];
  polygonClosed: boolean;
  extraPolys: number[][][];
  extraClosed: boolean[];
};

type CamState = { tx: number; ty: number; tz: number; yaw: number; pitch: number; dist: number };

/** 草图图元：矩形 / 圆形 / 空心方管 / 正六角形（自由绘制时为 null，轮廓直接存 polygon） */
type SketchPrim =
  | { kind: "rect"; cx: number; cy: number; w: number; h: number }
  | { kind: "circle"; cx: number; cy: number; r: number }
  | { kind: "tube"; cx: number; cy: number; w: number; h: number; wall: number }
  | { kind: "hex"; cx: number; cy: number; r: number }
  | { kind: "sprocket"; cx: number; cy: number; r: number; teeth: number; chamfer: number };

/** 草图撤销快照：一步改动（落笔/画图元/移动/删除/改尺寸）前的完整草图内容 */
type SketchUndoSnap = {
  prim: SketchPrim | null;
  polygon: THREE.Vector2[];
  polygonClosed: boolean;
  extraPolys: THREE.Vector2[][];
  extraClosed: boolean[];
  sketchLocked: boolean;
};

/** 草图工具：自由绘制 / 矩形 / 圆形 / 空心方管 / 六角形 / 链轮 / 移动（选中几何平移） */
export type Feudal3dTool = "free" | "polyline" | "rect" | "circle" | "tube" | "hex" | "sprocket" | "move";

/** 一个实体的包围框尺寸（毫米，X × Y × Z，圆整到 0.1） */
export type Feudal3dSolidSize = { name: string; size: [number, number, number]; index: number };

/** 包围盒快照（世界坐标，圆整到 0.1） */
export type Feudal3dBBox = { min: number[]; max: number[]; center: number[] };

/** 特征树节点快照（JSON 可序列化，供 UI 特征树与 AI 代码视图阅读） */
export type Feudal3dFeatureInfo = {
  sheetFeature?: SheetHistoryFeature;
  id: number;
  name: string;
  type: "box" | "extrude" | "fillet" | "baseFlange" | "edgeFlange" | "cut" | "linearPattern" | "cutExtrude";
  /** 特征整体包围盒（世界坐标） */
  bbox: Feudal3dBBox;
  /** box 特征：三向尺寸 */
  size?: number[];
  /** box/extrude：已应用的圆角（uv = 草图平面内角点坐标，radius mm；导出 SolidWorks 用） */
  fillets?: { cornerIndex: number; radius: number; uv: number[] }[];
  /** 有圆角时提供：棱柱草图面原点（世界坐标，box 导出换算成矩形拉伸用） */
  prismOrigin?: number[];
  /** fillet：宿主特征名 / 轮廓角点序号 / 半径 */
  hostName?: string;
  cornerIndex?: number;
  radius?: number;
  /** extrude：草图面（宿主特征名 + 草图平面基向量 + 所在面的包围盒） */
  sketchOn?: {
    host: string;
    planeOrigin: number[];
    normal: number[];
    xDir: number[];
    yDir: number[];
    faceBBox: { min: number[]; max: number[] };
  };
  /** extrude：草图轮廓参数（平面内坐标，配合 xDir/yDir 可换算到世界） */
  sketch?:
    | { kind: "rect"; center: number[]; width: number; height: number }
    | { kind: "circle"; center: number[]; diameter: number }
    | { kind: "tube"; center: number[]; width: number; height: number; wall: number }
    | { kind: "hex"; center: number[]; acrossFlats: number }
    | { kind: "sprocket"; center: number[]; teeth: number; tipDia: number; chamfer: number }
    | { kind: "polygon"; points: number[][] };
  /** extrude：拉伸参数 */
  extrude?: { depth: number; direction: "向外" | "向内"; dirVec: number[] };
  /** 钣金边线法兰 */
  sheetFlange?: { parentName: string; edgeIndex: number; length: number; angleDeg: number; radius: number; reverse?: boolean };
  thickness?: number;
  instanceBBoxes?: { id: number; bbox: Feudal3dBBox }[];
};

/** loadFeatures 的输入特征（JSON 可序列化；由装配页零件反向建模产生） */
export type Feudal3dLoadSpec =
  | { type: "box"; name: string; min: number[]; max: number[] }
  | { type: "extrudeCircle"; name: string; o: number[]; n: number[]; dia: number; depth: number };

const r1 = (v: number) => Math.round(v * 10) / 10;
const vec3Arr = (v: THREE.Vector3) => [r1(v.x), r1(v.y), r1(v.z)];
const bboxInfo = (b: { min: THREE.Vector3; max: THREE.Vector3 }): Feudal3dBBox => ({
  min: vec3Arr(b.min),
  max: vec3Arr(b.max),
  center: vec3Arr(new THREE.Vector3().addVectors(b.min, b.max).multiplyScalar(0.5)),
});

const DIM_COLOR = "#b45309";
const DIM_OFFSET = 9; // 尺寸线到轮廓边的距离（世界单位）
const CIRCLE_SEGMENTS = 48; // 圆形轮廓逼近段数
const DIM_MIN = 0.5;
const DIM_MAX = 10000;
/** 拉伸底面沉入原实体的深度（避免共面闪烁），重建特征几何时保持一致 */
const PRISM_EMBED = 0.05;

const fmtDim = (v: number): string => String(Math.round(v * 10) / 10);
/** 输入框的 NaN（清空/敲负号中）回退为当前值，避免跳变 */
const numOr = (v: number, fallback: number | undefined): number =>
  Number.isFinite(v) ? v : (fallback ?? 0);
/** 尺寸类输入（宽/高/半径/深度）钳制 */
const clampSize = (v: number) =>
  THREE.MathUtils.clamp(Number.isFinite(v) ? v : DIM_MIN, DIM_MIN, DIM_MAX);
/** 坐标类输入（草图中心）钳制，允许负值 */
const clampCoord = (v: number) => THREE.MathUtils.clamp(Number.isFinite(v) ? v : 0, -DIM_MAX, DIM_MAX);

type Pt2 = { x: number; y: number };

/** 关于过 (ox,oy) 的水平轴（x）或竖直轴（y）镜像 */
export function mirrorPointList(pts: Pt2[], axis: "x" | "y", ox: number, oy: number): Pt2[] {
  return pts.map((p) =>
    axis === "x" ? { x: p.x, y: oy * 2 - p.y } : { x: ox * 2 - p.x, y: p.y },
  );
}

export function translatePointList(pts: Pt2[], dx: number, dy: number): Pt2[] {
  return pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** 绕 (cx,cy) 逆时针旋转 */
export function rotatePointList(pts: Pt2[], cx: number, cy: number, angle: number): Pt2[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return pts.map((p) => {
    const x = p.x - cx;
    const y = p.y - cy;
    return { x: cx + x * c - y * s, y: cy + x * s + y * c };
  });
}

export function pointListBounds(loops: Pt2[][]): { cx: number; cy: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const loop of loops) {
    for (const p of loop) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { cx: 0, cy: 0 };
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/** 两环是否为同一几何（允许起点轮换与反向） */
export function samePointLoop(a: Pt2[], b: Pt2[], tol = 0.2): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const n = a.length;
  const match = (rev: boolean) => {
    for (let shift = 0; shift < n; shift++) {
      let ok = true;
      for (let i = 0; i < n; i++) {
        const p = a[i];
        const j = rev ? (shift - i + n * 2) % n : (i + shift) % n;
        if (Math.hypot(p.x - b[j].x, p.y - b[j].y) > tol) {
          ok = false;
          break;
        }
      }
      if (ok) return true;
    }
    return false;
  };
  return match(false) || match(true);
}

/** 把新闭合轮廓追加到已有环列表（用于草图内连续画多个图形） */
export function appendSketchLoop(loops: Pt2[][], next: Pt2[]): Pt2[][] {
  if (next.length < 2) return loops.map((l) => l.map((p) => ({ x: p.x, y: p.y })));
  return [...loops.map((l) => l.map((p) => ({ x: p.x, y: p.y }))), next.map((p) => ({ x: p.x, y: p.y }))];
}


/** 矩形四角（草图平面坐标）：左下 → 右下 → 右上 → 左上 */
function rectContour(cx: number, cy: number, w: number, h: number): THREE.Vector2[] {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  return [
    new THREE.Vector2(x0, y0),
    new THREE.Vector2(x1, y0),
    new THREE.Vector2(x1, y1),
    new THREE.Vector2(x0, y1),
  ];
}

/** 正六角形（尖顶朝上：顶点在 30°+k·60°；左右为对边）：r 为外接圆半径；对边距离 = r·√3 */
function hexContour(cx: number, cy: number, r: number): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    pts.push(new THREE.Vector2(cx + r * Math.cos(a), cy + r * Math.sin(a)));
  }
  return pts;
}
const hexAf = (r: number) => r * Math.sqrt(3);
const hexRFromAf = (af: number) => af / Math.sqrt(3);

/** 图元 → 外轮廓点（草图平面坐标；方管返回外框） */
/** 折线链是否近似圆（并入轮廓的圆）：是则返回拟合的圆心/半径，否则 null */
function chainCircleFit(pts: THREE.Vector2[]): { cx: number; cy: number; r: number } | null {
  if (pts.length < 8) return null;
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  const cx = sx / pts.length;
  const cy = sy / pts.length;
  let sum = 0;
  const ds: number[] = [];
  for (const p of pts) {
    const d = Math.hypot(p.x - cx, p.y - cy);
    ds.push(d);
    sum += d;
  }
  const r = sum / pts.length;
  if (r < 1e-6) return null;
  for (const d of ds) if (Math.abs(d - r) / r > 0.02) return null;
  return { cx, cy, r };
}

function primPoints(p: SketchPrim): THREE.Vector2[] {
  if (p.kind === "rect") return rectContour(p.cx, p.cy, p.w, p.h);
  if (p.kind === "tube") return rectContour(p.cx, p.cy, p.w, p.h);
  if (p.kind === "hex") return hexContour(p.cx, p.cy, p.r);
  if (p.kind === "sprocket") return sprocketLoop(p.teeth, p.r).map(([u, v]) => new THREE.Vector2(p.cx + u, p.cy + v));
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
    const a = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
    pts.push(new THREE.Vector2(p.cx + p.r * Math.cos(a), p.cy + p.r * Math.sin(a)));
  }
  return pts;
}

/** 图元 → 内腔轮廓点（方管：向内缩壁厚的矩形）；非方管返回 null */
function primInnerPoints(p: SketchPrim): THREE.Vector2[] | null {
  if (p.kind !== "tube") return null;
  return rectContour(p.cx, p.cy, p.w - 2 * p.wall, p.h - 2 * p.wall);
}

/** 外角圆角列表 → 内角圆角列表：半径 = 外角 − 壁厚（放不下则该内角保持直角） */
function innerFilletsOf(fillets: FilletSpec[], wall: number, cornerCount: number): FilletSpec[] {
  return fillets
    .filter((f) => f.cornerIndex >= 0 && f.cornerIndex < cornerCount)
    .map((f) => ({ cornerIndex: f.cornerIndex, radius: f.radius - wall }))
    .filter((f) => f.radius > 0.05);
}

/**
 * 按圆角列表把基础轮廓的角点替换成圆弧（离散为短线段）。
 * cornerIndex 对应 base 的角点序号；半径过大（切点超出相邻边线）时返回 error。
 */
export function roundedContour(
  base: THREE.Vector2[],
  fillets: FilletSpec[],
): { pts: THREE.Vector2[] } | { error: string } {
  const n = base.length;
  if (n < 3) return { error: "轮廓至少需要 3 个点" };
  const tOff = new Map<number, number>();
  const arcs = new Map<
    number,
    { t1: THREE.Vector2; t2: THREE.Vector2; c: THREE.Vector2; a1: number; span: number; dir: 1 | -1; k: number; r: number }
  >();
  for (const f of fillets) {
    const i = f.cornerIndex;
    if (!(i >= 0 && i < n) || !(f.radius > 0) || arcs.has(i)) continue;
    const p = base[i];
    const a = base[(i + n - 1) % n];
    const b = base[(i + 1) % n];
    const d1 = new THREE.Vector2().subVectors(p, a);
    const d2 = new THREE.Vector2().subVectors(b, p);
    const l1 = d1.length();
    const l2 = d2.length();
    if (l1 < 1e-6 || l2 < 1e-6) return { error: "边线太短，无法倒圆角" };
    d1.divideScalar(l1);
    d2.divideScalar(l2);
    const theta = Math.acos(THREE.MathUtils.clamp(d1.dot(d2), -1, 1));
    if (theta < 0.03 || theta > Math.PI - 0.03) return { error: "边线夹角异常，无法倒圆角" };
    const t = f.radius / Math.tan(theta / 2);
    if (!Number.isFinite(t) || t <= 0) return { error: "圆角半径不合法" };
    tOff.set(i, t);
    const t1 = p.clone().addScaledVector(d1, -t);
    const t2 = p.clone().addScaledVector(d2, t);
    const c = p
      .clone()
      .addScaledVector(
        new THREE.Vector2().subVectors(d2, d1).normalize(),
        f.radius / Math.sin(theta / 2),
      );
    const cross = d1.x * d2.y - d1.y * d2.x;
    arcs.set(i, {
      t1,
      t2,
      c,
      r: f.radius,
      a1: Math.atan2(t1.y - c.y, t1.x - c.x),
      span: Math.PI - theta,
      dir: cross >= 0 ? 1 : -1,
      k: Math.max(2, Math.ceil((Math.PI - theta) / (Math.PI / 16))),
    });
  }
  if (arcs.size === 0) return { pts: base.map((v) => v.clone()) };
  // 每条边两端被切点占用的长度之和不得超过边长
  for (let i = 0; i < n; i++) {
    const used = (tOff.get(i) ?? 0) + (tOff.get((i + 1) % n) ?? 0);
    if (used > base[i].distanceTo(base[(i + 1) % n]) - 0.05)
      return { error: "圆角半径过大：超出相邻边线长度" };
  }
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const g = arcs.get(i);
    if (!g) {
      pts.push(base[i].clone());
      continue;
    }
    pts.push(g.t1.clone());
    for (let s = 1; s < g.k; s++) {
      const a = g.a1 + (g.dir * g.span * s) / g.k;
      pts.push(new THREE.Vector2(g.c.x + g.r * Math.cos(a), g.c.y + g.r * Math.sin(a)));
    }
    pts.push(g.t2.clone());
  }
  return { pts };
}

/** 轮廓按棱柱参数挤出成世界坐标几何（innerContour 非空时同一草图嵌套成孔，用于方管） */
function extrudePrismGeometry(
  contour: THREE.Vector2[],
  prism: Prism,
  innerContour?: THREE.Vector2[] | null,
): THREE.BufferGeometry {
  const shape = new THREE.Shape(contour.map((v) => v.clone()));
  if (innerContour && innerContour.length >= 3) {
    // three.js ExtrudeGeometry 会自动整环处理孔洞绕向
    shape.holes.push(new THREE.Path(innerContour.map((v) => v.clone())));
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: prism.depth, bevelEnabled: false });
  geo.applyMatrix4(
    new THREE.Matrix4().makeBasis(prism.xAxis, prism.yAxis, prism.zAxis).setPosition(prism.origin),
  );
  return geo;
}

/** 宿主特征应用新圆角后的圆角列表（同角点覆盖） */
function nextFilletsOf(
  host: { fillets?: FilletSpec[] },
  cornerIndex: number,
  radius: number,
): FilletSpec[] {
  return [
    ...(host.fillets ?? []).filter((f) => f.cornerIndex !== cornerIndex),
    { cornerIndex, radius },
  ];
}

/** 点到线段距离（屏幕像素命中检测用） */
function distPtToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  const t = len2 < 1e-9 ? 0 : THREE.MathUtils.clamp(((px - ax) * abx + (py - ay) * aby) / len2, 0, 1);
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

function polyEdgeList(pts: THREE.Vector2[], wrap: boolean): [number, number][] {
  const edges: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) edges.push([i - 1, i]);
  if (wrap && pts.length >= 3) edges.push([pts.length - 1, 0]);
  return edges;
}

function rebuildChainsAfterDelete(
  pts: THREE.Vector2[],
  drop: Set<number>,
  wrap: boolean,
): THREE.Vector2[][] {
  const edges = polyEdgeList(pts, wrap).filter((_, i) => !drop.has(i));
  if (!edges.length) return [];
  const adj = new Map<number, number[]>();
  for (const [a, b] of edges) {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  const used = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const walk = (start: number, next: number): number[] => {
    const chain = [start, next];
    used.add(key(start, next));
    let prev = start;
    let cur = next;
    while (true) {
      const nb = (adj.get(cur) ?? []).filter((x) => x !== prev && !used.has(key(cur, x)));
      if (nb.length !== 1) break;
      used.add(key(cur, nb[0]));
      chain.push(nb[0]);
      prev = cur;
      cur = nb[0];
      if (cur === chain[0]) break;
    }
    return chain;
  };
  const chains: THREE.Vector2[][] = [];
  for (const [v, ns] of adj) {
    if (ns.length !== 1) continue;
    if (used.has(key(v, ns[0]))) continue;
    chains.push(walk(v, ns[0]).map((i) => pts[i].clone()));
  }
  for (const [a, b] of edges) {
    if (used.has(key(a, b))) continue;
    const idx = walk(a, b);
    if (idx.length >= 2 && idx[0] === idx[idx.length - 1]) idx.pop();
    if (idx.length >= 2) chains.push(idx.map((i) => pts[i].clone()));
  }
  return chains.filter((c) => c.length >= 2);
}

const COLOR_BODY = "#98a2ae";
const COLOR_SELECTED = "#f59e0b";
const COLOR_HOVER = "#fcd34d";
const COLOR_SKETCH = "#1d4ed8";
const COLOR_PREVIEW = "#22c55e";
const COLOR_EDGE = "#39404a";
const COLOR_SNAP = "#06b6d4";
const COLOR_SNAP_ACTIVE = "#22c55e";
const COLOR_SNAP_BASE = "#ec4899";
const COLOR_SNAP_ORIGIN = "#a855f7";
/** 移动吸附：屏幕像素半径（粗指针略大） */
const MOVE_SNAP_PX = 16;
const MOVE_SNAP_PX_COARSE = 28;

const BASE_BOX = { w: 150, h: 24, d: 100 };

/** 原点基准面：上视基准面（过原点的水平面），点选后可直接作为草图面（模型为空也能开始建模） */
const ORIGIN_PLANE_SIZE = 240;
const ORIGIN_PLANES = [
  { name: "上视基准面", n: new THREE.Vector3(0, 1, 0), x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 0, -1) },
];
const DEFAULT_CAM: CamState = { tx: 0, ty: 12, tz: 0, yaw: -0.62, pitch: 0.5, dist: 320 };
const TAP_MOVE_PX = 6; // 点按与拖动的位移阈值（像素）
const TAP_MOVE_PX_COARSE = 18; // 手指点按的抖动更大，超过这个才当拖动视角
const DBLCLICK_MS = 280; // 单击编辑 / 双击草图 的间隔
const STROKE_SPACING = 1.6; // 手绘采样最小间距（世界单位）
const RDP_EPSILON = 0.9; // 折线简化容差（世界单位）
const STROKE_JOIN_DIST = 14; // 一笔起点接近多边形末点时视为续画
const SNAP_CLOSE_DIST = 8; // 点/收笔接近轮廓起点时自动闭合
const SKETCH_AUTOSAVE_KEY = "feudal3d.sketch.autosave.v1"; // 刷新页面后恢复未完成草图
/** 手柄十字键 ←/→ 循环切换的绘制工具序列 */
const DRAW_TOOLS: Feudal3dTool[] = ["free", "polyline", "rect", "circle", "tube", "hex", "sprocket"];
const MIN_AREA = 2; // 最小轮廓面积（世界单位²）
const DEPTH_MIN = 0.5;
const DEPTH_MAX = 2000;
const DIST_MIN = 8;
const DIST_MAX = 4000;
/** 透视默认视角；放大时用更长焦 + 相机停在模型外，避免近裁剪面切进实体看到内部 */
const CAM_FOV_DEG = 45;
const PINCH_ZOOM_GAIN = 1.8; // 双指缩放灵敏度：按指距比的该次幂放大（1 为严格 1:1，手感偏弱）

/** 三角形按「法线 + 平面偏距」聚类成可拾取的平面片 */
/** Ramer–Douglas–Peucker 折线简化（首尾点保留） */
function simplifyPolyline(pts: THREE.Vector2[], eps: number): THREE.Vector2[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  const v = new THREE.Vector2();
  while (stack.length > 0) {
    const [s, e] = stack.pop()!;
    let maxD = -1;
    let maxI = -1;
    const a = pts[s];
    const b = pts[e];
    for (let i = s + 1; i < e; i++) {
      // 点到线段所在直线的距离（用垂距即可，RDP 标准做法）
      v.subVectors(b, a);
      const len2 = v.lengthSq();
      const d =
        len2 < 1e-9
          ? pts[i].distanceTo(a)
          : Math.abs((b.x - a.x) * (a.y - pts[i].y) - (a.x - pts[i].x) * (b.y - a.y)) /
            Math.sqrt(len2);
      if (d > maxD) {
        maxD = d;
        maxI = i;
      }
    }
    if (maxD > eps && maxI > 0) {
      keep[maxI] = 1;
      stack.push([s, maxI], [maxI, e]);
    }
  }
  return pts.filter((_, i) => keep[i] === 1);
}

/**
 * 手绘矩形放宽：边可以弯、拐点可以多，只要闭合笔画大体沿水平/竖直走、
 * 四角都挨到自己的外接盒，并且面积填满这个盒子（圆/椭圆大约只占 0.785，进不来）。
 */
function looseAxisRect(loop: THREE.Vector2[]): Extract<SketchPrim, { kind: "rect" }> | null {
  if (loop.length < 4) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of loop) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < 2 || h < 2) return null;
  // 圆/椭圆面积最多约 π/4 ≈ 0.785 个外接盒；手绘矩形即使边有起伏也填得更满
  if (polyArea(loop) < w * h * 0.8) return null;
  let peri = 0;
  let axis = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const len = a.distanceTo(b);
    if (len < 1e-6) continue;
    peri += len;
    const adx = Math.abs(b.x - a.x) / len;
    const ady = Math.abs(b.y - a.y) / len;
    // 偏离轴线约 37° 以内算顺着边走
    if (adx >= 0.8 || ady >= 0.8) axis += len;
  }
  if (peri < 8 || axis / peri < 0.62) return null;
  const reach = Math.max(2, Math.min(w, h) * 0.32);
  const targets: [number, number][] = [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
  ];
  for (const [tx, ty] of targets) {
    let best = Infinity;
    for (const p of loop) {
      const d = Math.hypot(p.x - tx, p.y - ty);
      if (d < best) best = d;
    }
    if (best > reach) return null;
  }
  return { kind: "rect", cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w, h };
}

/** 鞋带公式求多边形面积 */
function polyArea(pts: THREE.Vector2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

function wrapPi(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** 保留草图环 → 拉伸/切除几何参数。sign>0 沿法线向外，sign<0 沿 −法线向内（y 翻转保持右手系）；lift 为沿法线抬升 */
function pendingLoopsDoc(
  ps: PendingSketch,
  sign: 1 | -1,
  lift: number,
): { origin: number[]; x: number[]; y: number[]; axis: number[]; loops: number[][][] } {
  const yAxis = sign > 0 ? ps.plane.yAxis : ps.plane.yAxis.clone().negate();
  return {
    origin: ps.plane.origin.clone().addScaledVector(ps.plane.normal, lift).toArray(),
    x: ps.plane.xAxis.toArray(),
    y: yAxis.toArray(),
    axis: ps.plane.normal.clone().multiplyScalar(sign).toArray(),
    loops: ps.loops.map((l) => l.map((p) => (sign > 0 ? [p.x, p.y] : [p.x, -p.y]))),
  };
}

function cloneSketchPlane(p: SketchPlane): SketchPlane {
  return {
    origin: p.origin.clone(),
    xAxis: p.xAxis.clone(),
    yAxis: p.yAxis.clone(),
    normal: p.normal.clone(),
    plane: p.plane.clone(),
  };
}

export class Feudal3dEngine {
  private nativeGroup: THREE.Group | null = null;
  private nativeSolids:Solid[]=[];
  private nativeBodies:NativeBody[]=[];
  private nativeTarget:number|null=null;
  private nativeEditing:string|null=null;
  private nativeInnerLoops:number[][][]=[];
  editNativeFeature(index:number,id?:string){
    const b=this.nativeBodies[index],op=b?.operations?.find(o=>o.id===id);
    if(b?.type==="sprocket"&&!op){
      this.backToSelectHard();this.nativeTarget=index;this.nativeEditing=`base:${index}`;
      const origin=new THREE.Vector3().fromArray(b.origin),normal=new THREE.Vector3().fromArray(b.axis);
      this.sketch={origin,normal,xAxis:new THREE.Vector3().fromArray(b.x),yAxis:new THREE.Vector3().fromArray(b.y),plane:new THREE.Plane().setFromNormalAndCoplanarPoint(normal,origin)};
      this.prim={kind:"sprocket",cx:b.cx??0,cy:b.cy??0,r:b.tipR??sprocketTipRadius(b.teeth),teeth:b.teeth,chamfer:b.chamfer??SPROCKET_08B.chamfer};
      this.polygon=primPoints(this.prim);this.nativeInnerLoops=[];this.depth=b.depth;this.dir=1;
      this.beginSketchEdit(true);return;
    }
    if(!b||(!op?.profile&&b.type!=="extrusion")){this.msg(b?.type==="revolve"?"旋转体请在特征代码中改轮廓":"此导入体没有基础草图，请选面新建特征");return;}
    this.backToSelectHard();this.nativeTarget=index;this.nativeEditing=op?.id??`base:${index}`;
    const data=op?.profile?{origin:op.origin,x:op.profile.x,y:op.profile.y,axis:op.axis,loops:op.profile.loops,depth:op.depth}:b.type==="extrusion"?b:null;if(!data)return;
    const origin=new THREE.Vector3().fromArray(data.origin),normal=new THREE.Vector3().fromArray(data.axis);this.sketch={origin,normal,xAxis:new THREE.Vector3().fromArray(data.x),yAxis:new THREE.Vector3().fromArray(data.y),plane:new THREE.Plane().setFromNormalAndCoplanarPoint(normal,origin)};
    this.polygon=data.loops[0].map(p=>new THREE.Vector2(p[0],p[1]));this.nativeInnerLoops=op?.sketchPrim?[]:data.loops.slice(1).map(l=>l.map(p=>[...p]));this.prim=op?.sketchPrim?{...op.sketchPrim}:null;this.depth=data.depth;this.dir=1;
    this.beginSketchEdit(true);
  }

  private nativePick: ((pick:Feudal3dBodyPick)=>void) | null = null;
  private nativeCommit:((index:number,operation:NativeOperation)=>void)|null=null;
  private nativeMove:((index:number,delta:number[])=>boolean)|null=null;
  highlightNativeBody(index:number){this.clearSelection();const solid=this.nativeSolids[index];if(!solid)return;const faceId=solid.faceTris.keys().next().value;if(faceId!==undefined){this.selected={solid,faceId};this.repaint(solid);this.emit();}}
  setNativeCommit(callback:((index:number,operation:NativeOperation)=>void)|null){this.nativeCommit=callback;}
  setNativeMove(callback:((index:number,delta:number[])=>boolean)|null){this.nativeMove=callback;}
  showNativeBodies(bodies:NativeBody[],onPick:(pick:Feudal3dBodyPick)=>void,fit=false){
    const geometries=bodies.map(b=>bodyGeometry(b));
    this.backToSelectHard();this.hideNativeBodies(true);const group=new THREE.Group();this.nativeGroup=group;this.nativePick=onPick;this.nativeBodies=bodies;
    geometries.forEach((g,i)=>{const solid=this.addSolid(g);this.solids.pop();solid.mesh.userData.bodyIndex=i;group.add(solid.mesh);this.nativeSolids.push(solid);if(this.nativeGhost.has(i))this.ghostSolids.add(solid);this.syncSolidGhost(solid);});
    for(const solid of this.solids)solid.mesh.visible=false;
    this.scene.add(group);if(fit){this.setOrtho(true);this.fitView();}
    if(this.moveMode)this.canvas.style.cursor="move";
    this.emit();
  }
  hideNativeBodies(keepIndexes=false){
    this.backToSelectHard();
    this.clearPendingSketch();
    if(this.nativeGroup){this.scene.remove(this.nativeGroup);for(const solid of this.nativeSolids)this.disposeSolid(solid);}
    this.nativeGroup=null;this.nativePick=null;this.nativeSolids=[];for(const solid of this.solids)solid.mesh.visible=true;
    if(!keepIndexes)this.nativeGhost.clear();
  }

  /** 复制到剪贴板：优先参数化实体，否则用当前网格，钣金同时带可编辑定义 */
  clipboardModel(): { name: string; nativeBodies: NativeBody[]; sheet: import("./feudal3dSheet").Feudal3dSheetSpec | null; features: Feudal3dFeatureInfo[] } {
    const name = this.partName.trim() || "未命名零件";
    const features = this.snapshotFeatures();
    if (this.nativeBodies.length) {
      return { name, nativeBodies: this.nativeBodies.map((b) => copyNativeBody(b)), sheet: null, features };
    }
    const doc = this.exportDocument();
    const sheet = this.workspace === "sheet" && doc.sheet ? doc.sheet : null;
    const meshes: THREE.Mesh[] = [];
    if (sheet && this.sheetSolid) meshes.push(this.sheetSolid.mesh);
    else for (const solid of this.solids) if (solid.mesh.visible) meshes.push(solid.mesh);
    const nativeBodies = meshes.map((mesh, i) => this.meshAsImportedBody(mesh, meshes.length === 1 ? name : `${name}-${i + 1}`));
    return { name, nativeBodies, sheet, features };
  }

  /** 当前可见实体，网格已经乘上世界矩阵。建模坐标 Y 朝上，导出前转成 3MF 的 Z 朝上；从装配打开的参数化零件本身就是 Z 朝上。 */
  meshesFor3mf(): Mesh3mf[] {
    const solids = this.nativeGroup ? this.nativeSolids : this.solids.filter((solid) => solid.mesh.visible);
    const convertYUp = !this.nativeGroup;
    const out: Mesh3mf[] = [];
    solids.forEach((solid, index) => {
      solid.mesh.updateWorldMatrix(true, false);
      const mesh = meshFromGeometry(this.meshExportName(solid, index), solid.mesh.geometry, solid.mesh.matrixWorld, convertYUp);
      if (mesh) out.push(mesh);
    });
    return out;
  }

  download3mf() {
    const objects = this.meshesFor3mf();
    if (!objects.length) {
      this.msg("当前没有可导出的实体");
      return;
    }
    const stem = fileStem3mf(this.partName || "feudal3d");
    download3mf(`${stem}.3mf`, objects);
    this.msg(`已导出 ${stem}.3mf，共 ${objects.length} 个网格`);
    appendFeudal3dLog("info", `导出 ${stem}.3mf`, `${objects.length} 个网格，单位毫米`);
  }

  downloadStl() {
    const objects = this.meshesFor3mf();
    if (!objects.length) {
      this.msg("当前没有可导出的实体");
      return;
    }
    const stem = fileStem3mf(this.partName || "feudal3d");
    const saved = saveStlFile(stem, objects);
    const detail = objects.length === 1 ? "1 个实体" : `${objects.length} 个 STL，每个实体一个文件`;
    this.msg(`已导出 ${saved}，${detail}`);
    appendFeudal3dLog("info", `导出 ${saved}`, `${detail}，单位毫米`);
  }

  private snapshotSolidSizes(): Feudal3dSolidSize[] {
    const solids = this.nativeGroup ? this.nativeSolids : this.solids.filter((solid) => solid.mesh.visible);
    const out: Feudal3dSolidSize[] = [];
    solids.forEach((solid, index) => {
      const size = aabbSizeMm(solid.mesh.geometry);
      if (size) out.push({ name: this.meshExportName(solid, index), size, index });
    });
    return out;
  }

  private meshExportName(solid: Solid, index: number): string {
    const bodyIndex = solid.mesh.userData.bodyIndex;
    if (typeof bodyIndex === "number" && this.nativeBodies[bodyIndex]?.name) return this.nativeBodies[bodyIndex].name;
    return this.features.find((feature) => feature.solid === solid && feature.type !== "fillet")?.name ?? `实体 ${index + 1}`;
  }

  /** 当前视图缩成小图，随剪贴板带走，粘贴端写成缩略图 */
  clipboardThumbnail(): string {
    try {
      const src = this.renderer.domElement;
      if (!src.width || !src.height) return "";
      const maxW = 160;
      const maxH = 120;
      const scale = Math.min(maxW / src.width, maxH / src.height, 1);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(src.width * scale));
      canvas.height = Math.max(1, Math.round(src.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";
      ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    } catch {
      return "";
    }
  }

  private meshAsImportedBody(mesh: THREE.Mesh, name: string): NativeBody {
    mesh.updateWorldMatrix(true, false);
    const attr = mesh.geometry.getAttribute("position");
    const positions: number[] = [];
    const point = new THREE.Vector3();
    for (let i = 0; i < attr.count; i++) {
      point.fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld);
      positions.push(point.x, point.y, point.z);
    }
    const src = mesh.geometry.index;
    const indices: number[] = [];
    if (src) {
      for (let i = 0; i < src.count; i++) indices.push(src.getX(i));
    } else {
      for (let i = 0; i < attr.count; i++) indices.push(i);
    }
    return { type: "importedBody", name, positions, indices, scale: [1, 1, 1], evaluated: { positions, indices, volumeMm3: 0 } };
  }



  private host: HTMLElement;
  private onState: (s: Feudal3dState) => void;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  /** 正交渲染相机：视锥每帧由视距派生（见 renderCam），切换投影瞬间取景不变 */
  private orthoCam: THREE.OrthographicCamera;
  /** 正交投影；实体建模（「实体」工作区 / 特征建模编辑）始终自动开启 */
  private ortho = true;
  private raycaster = new THREE.Raycaster();
  private canvas: HTMLCanvasElement;
  private resizeOb: ResizeObserver;
  private msgTimer: number | null = null;

  private solids: Solid[] = [];
  /** 半透明显示的实体（零件里按网格对象记，参数化零件另按序号记住，重建后还能套回去） */
  private ghostSolids = new Set<Solid>();
  private nativeGhost = new Set<number>();
  private baseColor = new THREE.Color(COLOR_BODY);
  private selected: { solid: Solid; faceId: number } | null = null;
  private hover: { solid: Solid; faceId: number } | null = null;

  private mode: Feudal3dMode = "select";
  private sketch: SketchPlane | null = null;
  /** 草图自动保存防抖定时器（刷新页面后可恢复未画的草图） */
  private sketchSaveTimer: number | null = null;
  private polygon: THREE.Vector2[] = [];
  /** 删除线条后拆出的其余折线（与 polygon 一起显示） */
  private extraPolys: THREE.Vector2[][] = [];
  /** 镜像/阵列写入的封闭标记（创建草图时也画出闭合边） */
  private polygonClosed = false;
  private extraClosed: boolean[] = [];
  /** 草图撤销栈：每步改动前快照，Ctrl+Z 回退一步；离开草图/载入文档时清空 */
  private sketchUndoStack: SketchUndoSnap[] = [];
  private tool: Feudal3dTool = "free";
  private prim: SketchPrim | null = null;
  /** 矩形/圆形拖拽中：记录起点（草图平面坐标） */
  private primDrag: { ax: number; ay: number } | null = null;
  private sketchIntent: "create" | "edit" | "" = "";
  private sketchLocked = false;
  private sketchOnOrigin = false;
  private editingFeatureId: number | null = null;
  private selectedSketchPts: number[] = [];
  private selectedSketchSegs: SketchSegRef[] = [];
  /** 草图移动：参考点顶点下标（sketchVertices）；null = 尚未选参考点 */
  private moveBaseIdx: number | null = null;
  /** 拖动中：base0 为拖开始时参考点，applied 为本次已施加的平移 */
  private moveDrag: {
    last: THREE.Vector2;
    base0: THREE.Vector2;
    applied: THREE.Vector2;
    snapped: boolean;
    snapLabel: string;
  } | null = null;
  /** 悬停预览的吸附目标（草图 XY）；null = 无 */
  private moveSnapHover: { x: number; y: number; label: string } | null = null;
  private boxDrag: { ax: number; ay: number; bx: number; by: number } | null = null;
  private boxOverlay: HTMLDivElement | null = null;
  private dimEditing = false;
  /** 当前打开的尺寸编辑器的关闭函数（点下一个尺寸时先提交上一个） */
  private dimEditDone: ((commit: boolean) => void) | null = null;
  private strokePts: THREE.Vector2[] = [];
  private stroking = false;
  private depth = 20;
  private dir: 1 | -1 = 1;
  private previewMesh: THREE.Mesh | null = null;
  private preSketchCam: CamState | null = null;
  /** 尺寸标注线/箭头（世界坐标，随图元重建） */
  private dimGroup = new THREE.Group();
  /** 尺寸标注文字的 HTML 覆盖层 */
  private labelLayer: HTMLDivElement;
  private dimLabels: { el: HTMLDivElement; anchor: THREE.Vector3; id: string }[] = [];
  /** 草图选中线条后的浮动「删除」按钮（跟随选中处，等价 Delete 键） */
  private sketchDeleteBtn: HTMLButtonElement;
  /** 删除按钮是否显示：有选中外接框时按钮画在视图右上角 */
  private sketchDeleteBox: THREE.Box3 | null = null;
  /** 标注所在平面框架：草图模式用当前草图面，特征编辑用特征顶面（dimWorld 优先取它） */
  private dimFrame: SketchPlane | null = null;
  /** 当前是否显示了尺寸标注（决定 HTML 覆盖层显隐） */
  private dimsActive = false;

  // 上视基准面（可点选为草图面）
  private planeMeshes: THREE.Mesh[] = [];
  private planeBorders: THREE.LineLoop[] = [];
  private planeLabels: { el: HTMLDivElement; anchor: THREE.Vector3 }[] = [];
  private selectedPlaneIdx: number | null = null;
  private hoverPlaneIdx: number | null = null;

  // 特征树
  private features: FeatureRecord[] = [];
  private featureVersion = 0;
  private nextFeatureId = 1;
  private extrudeCount = 0;
  /** 进入草图时记住宿主特征名与所在面包围盒，供特征树记录 */
  private sketchHostName = "";
  private sketchFaceBBox: { min: THREE.Vector3; max: THREE.Vector3 } | null = null;
  /** 所选面在草图坐标下的外接矩形（放置位置标注基准：面左下角 = (minU,minV)） */
  private sketchFaceRect: { minU: number; minV: number; maxU: number; maxV: number } | null = null;
  /** 特征树点选的待编辑特征（持续高亮 + 参数面板） */
  private selectedFeatureId: number | null = null;
  /** null=普通选择；-1=点选后新建阵列；>0=把点到的特征设为该阵列的种子 */
  private patternSeedPick: number | null = null;

  // 倒圆角
  /** 倒圆角上下文：宿主特征 + 所选面上可倒角的边线 + 已点选边线 */
  private edgeCtx: {
    solid: Solid;
    host: FeatureRecord;
    edges: { a: THREE.Vector3; b: THREE.Vector3; cornerIndex: number }[];
    picked: number | null;
  } | null = null;
  private filletRadius = 1;
  private filletCount = 0;
  /** 方管工具：壁厚（mm），画新方管与拖拽预览共用 */
  private tubeWall = 4;
  private sprocketTeeth = 11;
  /** 倒圆角模式的边线高亮 */
  private edgeHiGroup = new THREE.Group();
  /** 测量：已点选的平面（最多两个） */
  private measureFaces: { solid: Solid; faceId: number }[] = [];
  private workspace: Feudal3dWorkspace = "solid";
  private sheetThickness = 2;
  private sheetKFactor = 0.5;
  private sheetBendAngle = 90;
  private sheetFlangeLength = 40;
  private sheetFlangeReverse = false;
  private sheetInnerRadius = 2;
  private sheetFlat = false;
  private sheetPart: SheetPart | null = null;
  private sheetSolid: Solid | null = null;
  private sheetEdges: SheetPickEdge[] = [];
  private sheetEdgePicked: number | null = null;
  private sheetFlangeCount = 0;
  /** 当前零件名（装配页反向建模带过来；重置/新建基体法兰时清空） */
  private partName = "";
  private savedSolidDepth = 20;

  private sketchLine: THREE.LineSegments;
  /** 选中实体的中心手柄渲染点 */
  private centerHandlePts!: THREE.Points;
  private sketchInnerLine: THREE.Line;
  private sketchSelLine: THREE.LineSegments;
  /** 指针靠近未选中图形中点时的预亮（已选中的仍走 sketchSelLine） */
  private sketchHoverLine!: THREE.LineSegments;
  private sketchVertexPts: THREE.Points;
  private sketchSnapCandPts: THREE.Points;
  private sketchSnapOriginPts: THREE.Points;
  private sketchSnapBasePts: THREE.Points;
  private sketchSnapActivePts: THREE.Points;
  private sketchSnapGuide: THREE.LineSegments;
  /** 保留草图（选面模式）的线条与中心手柄 */
  private pendingLine: THREE.LineSegments;
  private pendingHandlePts: THREE.Points;
  /** 拖拽拉伸/切除时的深度浮标签 */
  private pendingDepthLabel: HTMLDivElement;

  // 相机（绕 target 的球坐标）+ 过渡动画
  private cam: CamState = { ...DEFAULT_CAM };
  /** 轨迹球轨道的相机 up；越过极点也不用 yaw/pitch 夹死 */
  private camUp = new THREE.Vector3(0, 1, 0);
  private camAnim: { from: CamState; to: CamState; start: number; dur: number } | null = null;
  private gamepadClock = 0;
  private gamepadSeen = false;
  private gamepadPen = false;
  private gamepadMark: HTMLDivElement | null = null;

  // 指针状态
  private pointers = new Map<number, { x: number; y: number }>();
  private dragInfo: { startX: number; startY: number; x: number; y: number; moved: boolean; pan?: boolean; coarse?: boolean } | null =
    null;
  /** 移动模式：沿视线平面拖零件，提交前只改 mesh.position，相机不动 */
  private moveMode = false;
  private partDrag: { solid: Solid; plane: THREE.Plane; start: THREE.Vector3; origin: THREE.Vector3; delta: THREE.Vector3 } | null = null;
  private pendingTap: { x: number; y: number } | null = null;
  /** 图形工具按下点落在已有线上时先记下起点，拖动超过阈值才开画（点按仍是选中） */
  private pendingPrimTap: THREE.Vector2 | null = null;
  /** 主轮廓被选中（Ctrl+点选加入多选） */
  private selPoly = false;
  /** 被选中的附加轮廓下标（Ctrl+点选加入多选） */
  private selExtras: number[] = [];
  /** 选中实体中心的拖动手柄（草图局部坐标，updateDims 重建） */
  private centerHandles: { sel: "prim" | "poly" | number; x: number; y: number }[] = [];
  /** 拖动中心手柄平移实体时的拖拽态 */
  private centerDrag: { sel: "prim" | "poly" | number } | null = null;
  /** 指针停在某图形中点附近时临时选中；移开即取消，按下中点后变为正式选中 */
  private centerArm: "prim" | "poly" | number | null = null;
  /** 指针靠近、但已有正式选中时，另一个图形的中点预亮 */
  private centerHover: "prim" | "poly" | number | null = null;
  private pointerClient: { clientX: number; clientY: number } | null = null;
  private pinch: { fingerDist: number; midX: number; midY: number } | null = null;
  private pickClick: { x: number; y: number; timer: number } | null = null;
  /** 草图里是否选中了圆/矩形等图元；未选中时点空白退出草图 */
  private sketchEntitySel = false;
  private sketchTap: { x: number; y: number; outside: boolean; onEntity: boolean } | null = null;
  /** 退出草图后保留的未拉伸草图（选面模式显示，可拖中心手柄拉伸/切除） */
  private pendingSketch: PendingSketch | null = null;
  /** 保留草图的拖拽拉伸/切除态（depth 实时更新，正=向外拉伸，负=向内切除） */
  private pendingExtrudeDrag: { pointerId: number; startX: number; startY: number; moved: boolean; depth: number } | null = null;
  private pendingPreview: THREE.Mesh | null = null;
  private cutCount = 0;

  private message = "";
  private messageSeq = 0;

  constructor(host: HTMLElement, onState: (s: Feudal3dState) => void) {
    this.host = host;
    this.onState = onState;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.canvas = this.renderer.domElement;
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.canvas.style.display = "block";
    this.canvas.style.touchAction = "none";
    this.canvas.style.cursor = "default";
    host.appendChild(this.canvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#f2f4f8");

    this.camera = new THREE.PerspectiveCamera(CAM_FOV_DEG, 1, 0.5, 8000);
    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 8000);
    this.applyCam();

    // 灯光与地面网格
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7280, 1.05));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(140, 240, 160);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.45);
    fill.position.set(-160, 100, -120);
    this.scene.add(fill);
    const grid = new THREE.GridHelper(600, 30, 0x9fb0c0, 0xd9dfe7);
    grid.position.y = -0.05;
    this.scene.add(grid);

    // 草图显示对象（画在面上方一点，关闭深度测试保证可见）
    this.sketchLine = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: COLOR_SKETCH, depthTest: false, transparent: true }),
    );
    this.sketchLine.renderOrder = 20;
    this.sketchLine.visible = false;
    this.scene.add(this.sketchLine);
    // 选中实体的中心手柄（屏幕等大小圆点，可拖动平移实体）
    this.centerHandlePts = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ color: "#f59e0b", size: 11, sizeAttenuation: false, depthTest: false }),
    );
    this.centerHandlePts.renderOrder = 21;
    this.centerHandlePts.visible = false;
    this.scene.add(this.centerHandlePts);
    this.sketchSelLine = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: COLOR_SELECTED, depthTest: false, transparent: true }),
    );
    this.sketchSelLine.renderOrder = 22;
    this.sketchSelLine.visible = false;
    this.scene.add(this.sketchSelLine);
    this.sketchHoverLine = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: COLOR_HOVER, depthTest: false, transparent: true }),
    );
    this.sketchHoverLine.renderOrder = 22;
    this.sketchHoverLine.visible = false;
    this.scene.add(this.sketchHoverLine);
    this.sketchVertexPts = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: "#ffffff",
        vertexColors: true,
        size: 6,
        sizeAttenuation: false,
        depthTest: false,
      }),
    );
    this.sketchVertexPts.renderOrder = 21;
    this.sketchVertexPts.visible = false;
    this.scene.add(this.sketchVertexPts);

    // 保留草图（选面模式）：紫色线条 + 可拖拽拉伸/切除的中心手柄
    this.pendingLine = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: "#7c3aed", depthTest: false, transparent: true, opacity: 0.9 }),
    );
    this.pendingLine.renderOrder = 20;
    this.pendingLine.visible = false;
    this.scene.add(this.pendingLine);
    this.pendingHandlePts = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ color: "#7c3aed", size: 11, sizeAttenuation: false, depthTest: false }),
    );
    this.pendingHandlePts.renderOrder = 21;
    this.pendingHandlePts.visible = false;
    this.scene.add(this.pendingHandlePts);

    // 移动吸附：候选点 / 原点 / 参考点 / 当前吸附 / 参考→目标引导线
    this.sketchSnapCandPts = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: COLOR_SNAP,
        size: 8,
        sizeAttenuation: false,
        depthTest: false,
        transparent: true,
        opacity: 0.85,
      }),
    );
    this.sketchSnapCandPts.renderOrder = 24;
    this.sketchSnapCandPts.visible = false;
    this.scene.add(this.sketchSnapCandPts);
    this.sketchSnapOriginPts = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: COLOR_SNAP_ORIGIN,
        size: 11,
        sizeAttenuation: false,
        depthTest: false,
      }),
    );
    this.sketchSnapOriginPts.renderOrder = 25;
    this.sketchSnapOriginPts.visible = false;
    this.scene.add(this.sketchSnapOriginPts);
    this.sketchSnapBasePts = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: COLOR_SNAP_BASE,
        size: 10,
        sizeAttenuation: false,
        depthTest: false,
      }),
    );
    this.sketchSnapBasePts.renderOrder = 26;
    this.sketchSnapBasePts.visible = false;
    this.scene.add(this.sketchSnapBasePts);
    this.sketchSnapActivePts = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: COLOR_SNAP_ACTIVE,
        size: 12,
        sizeAttenuation: false,
        depthTest: false,
      }),
    );
    this.sketchSnapActivePts.renderOrder = 27;
    this.sketchSnapActivePts.visible = false;
    this.scene.add(this.sketchSnapActivePts);
    this.sketchSnapGuide = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({
        color: COLOR_SNAP_ACTIVE,
        depthTest: false,
        transparent: true,
        opacity: 0.7,
      }),
    );
    this.sketchSnapGuide.renderOrder = 23;
    this.sketchSnapGuide.visible = false;
    this.scene.add(this.sketchSnapGuide);

    // 方管内腔轮廓线（与外轮廓同一草图，拉伸成孔）
    this.sketchInnerLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: COLOR_SKETCH, depthTest: false, transparent: true }),
    );
    this.sketchInnerLine.renderOrder = 20;
    this.sketchInnerLine.visible = false;
    this.scene.add(this.sketchInnerLine);

    // 尺寸标注（线/箭头在 3D 场景，文字用 HTML 覆盖层）
    this.dimGroup.visible = false;
    this.scene.add(this.dimGroup);
    this.labelLayer = document.createElement("div");
    this.labelLayer.style.position = "absolute";
    this.labelLayer.style.inset = "0";
    this.labelLayer.style.pointerEvents = "none";
    host.appendChild(this.labelLayer);
    this.boxOverlay = document.createElement("div");
    const bs = this.boxOverlay.style;
    bs.position = "absolute";
    bs.display = "none";
    bs.border = "1px dashed #2563eb";
    bs.background = "rgba(37,99,235,0.12)";
    bs.pointerEvents = "none";
    this.labelLayer.appendChild(this.boxOverlay);
    // 草图选中线条后出现在视图右上角的「删除」按钮（点线即出现，等价 Delete 键）
    this.sketchDeleteBtn = document.createElement("button");
    this.sketchDeleteBtn.type = "button";
    this.sketchDeleteBtn.textContent = "删除";
    this.sketchDeleteBtn.title = "删除所选线条（Delete）";
    const db = this.sketchDeleteBtn.style;
    db.position = "absolute";
    db.display = "none";
    db.padding = "3px 12px";
    db.fontSize = "12px";
    db.lineHeight = "16px";
    db.color = "#fff";
    db.background = "#ef4444";
    db.border = "1px solid #dc2626";
    db.borderRadius = "999px";
    db.cursor = "pointer";
    db.boxShadow = "0 2px 6px rgba(0,0,0,0.25)";
    db.transform = "translate(-50%, calc(-100% - 12px))";
    db.pointerEvents = "auto";
    db.touchAction = "none";
    this.sketchDeleteBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.deleteSelectedSketchLines();
    });
    this.labelLayer.appendChild(this.sketchDeleteBtn);

    // 保留草图拖拽时的深度浮标签（跟随中心手柄上方）
    this.pendingDepthLabel = document.createElement("div");
    {
      const s = this.pendingDepthLabel.style;
      s.position = "absolute";
      s.display = "none";
      s.padding = "2px 8px";
      s.borderRadius = "6px";
      s.background = "rgba(124,58,237,0.92)";
      s.color = "#fff";
      s.fontSize = "12px";
      s.fontWeight = "600";
      s.whiteSpace = "nowrap";
      s.pointerEvents = "none";
      s.userSelect = "none";
      s.transform = "translate(-50%, -100%)";
      this.labelLayer.appendChild(this.pendingDepthLabel);
    }

    // 上视基准面：半透明方块 + 边框 + 角标文字，点选后可直接作为草图面
    ORIGIN_PLANES.forEach((def, idx) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(ORIGIN_PLANE_SIZE, ORIGIN_PLANE_SIZE),
        new THREE.MeshBasicMaterial({
          color: "#3b82f6",
          transparent: true,
          opacity: 0.05,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), def.n);
      const half = ORIGIN_PLANE_SIZE / 2;
      const border = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-half, -half, 0),
          new THREE.Vector3(half, -half, 0),
          new THREE.Vector3(half, half, 0),
          new THREE.Vector3(-half, half, 0),
        ]),
        new THREE.LineBasicMaterial({ color: "#60a5fa", transparent: true, opacity: 0.4 }),
      );
      mesh.add(border);
      this.scene.add(mesh);
      this.planeMeshes.push(mesh);
      this.planeBorders.push(border);
      const el = document.createElement("div");
      el.textContent = def.name.replace("基准面", "");
      el.title = "单击选中上视基准面，双击进入草图";
      const s = el.style;
      s.position = "absolute";
      s.left = "0px";
      s.top = "0px";
      s.transform = "translate(-50%, -50%)";
      s.padding = "1px 8px";
      s.borderRadius = "999px";
      s.border = "1px solid #93c5fd";
      s.background = "rgba(255,255,255,0.85)";
      s.color = "#2563eb";
      s.fontSize = "11px";
      s.fontWeight = "600";
      s.whiteSpace = "nowrap";
      s.cursor = "pointer";
      s.pointerEvents = "auto";
      s.userSelect = "none";
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.selectOriginPlane(idx);
      });
      el.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        this.selectOriginPlane(idx);
        this.enterSketch();
      });
      el.addEventListener("pointerdown", (ev) => ev.stopPropagation());
      this.labelLayer.appendChild(el);
      const anchor = new THREE.Vector3(half * 0.62, -half * 0.62, 0).applyQuaternion(mesh.quaternion);
      this.planeLabels.push({ el, anchor });
    });

    // 倒圆角模式的边线高亮
    this.edgeHiGroup.visible = false;
    this.scene.add(this.edgeHiGroup);

    // 新建时模型为空（不留默认基体）；需要基座用「重置模型」→ createBaseSolid()

    this.applyCam();

    // 事件
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    window.addEventListener("keydown", this.onSketchKeyDown);

    this.resizeOb = new ResizeObserver(() => this.resize());
    this.resizeOb.observe(host);
    this.resize();

    this.renderer.setAnimationLoop(this.loop);
    // 调试句柄：控制台/测试里可 window.__feudal3d.renderOnce() 手动渲染一帧
    (window as unknown as Record<string, unknown>).__feudal3d = this;
    // 刷新后恢复上次未完成的草图（等一拍让宿主先完成布局）
    window.setTimeout(() => this.restoreSketchAutosave(), 0);
    this.emit();
  }

  /** 手动渲染一帧（rAF 被挂起的环境下可用于调试/测试） */
  renderOnce() {
    this.loop();
  }

  // ===== 视图控制（右侧按钮） =====

  /** 缩放下限：保持在模型包围球外。相机进到实体内部会因背面剔除什么都看不见 */
  private minDist(): number {
    return DIST_MIN;
  }

  zoomBy(factor: number) {
    this.camAnim = null;
    this.cam.dist = THREE.MathUtils.clamp(this.cam.dist * factor, this.minDist(), DIST_MAX);
  }

  /** 适应窗口：保持当前视角，把模型整体适配到视口；模型为空时回到默认视角 */
  fitView() {
    const box = new THREE.Box3();
    if(this.nativeGroup)box.expandByObject(this.nativeGroup);else for (const s of this.solids) box.expandByObject(s.mesh);
    if (box.isEmpty()) {
      this.animateCamTo({ ...DEFAULT_CAM }, 350);
      return;
    }
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    // 距离取垂直/水平视野中较紧的那个，留 10% 边距
    const vHalf = (CAM_FOV_DEG * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    const dist = THREE.MathUtils.clamp(radius / Math.sin(Math.min(vHalf, hHalf)) * 1.1, this.minDist(), DIST_MAX);
    this.animateCamTo(
      { tx: center.x, ty: center.y, tz: center.z, yaw: this.cam.yaw, pitch: this.cam.pitch, dist },
      350,
    );
  }

  /** 当前可以透明化的实体：优先面上的选择，否则用特征树选中的特征所属实体 */
  private ghostTarget(): Solid | null {
    if (this.selected) return this.selected.solid;
    if (this.selectedFeatureId != null) return this.findFeature(this.selectedFeatureId)?.solid ?? null;
    return null;
  }

  /** 把选中实体改成半透明，再点一次恢复。参数化零件按实体序号记住，网格重建后仍生效。 */
  toggleSelectedGhost() {
    const solid = this.ghostTarget();
    if (!solid) {
      this.msg("先选中要透明的实体");
      return;
    }
    const on = this.ghostSolids.has(solid);
    if (on) this.ghostSolids.delete(solid);
    else this.ghostSolids.add(solid);
    const index = solid.mesh.userData.bodyIndex;
    if (typeof index === "number") {
      if (on) this.nativeGhost.delete(index);
      else this.nativeGhost.add(index);
    }
    this.syncSolidGhost(solid);
    const name = this.ghostName(solid);
    this.msg(on ? `已取消透明：${name}` : `已透明化：${name}`);
    this.emit();
  }

  /** 恢复全部透明实体。silent 用于切换零件时清掉上一件的记录，不弹提示。 */
  clearGhost(silent = false) {
    const solids = [...this.ghostSolids];
    this.ghostSolids.clear();
    this.nativeGhost.clear();
    for (const solid of solids) this.syncSolidGhost(solid);
    if (!silent && solids.length) this.msg("已恢复全部实体");
    if (solids.length || !silent) this.emit();
  }

  private ghostName(solid: Solid): string {
    const index = solid.mesh.userData.bodyIndex;
    if (typeof index === "number" && this.nativeBodies[index]?.name) return this.nativeBodies[index].name;
    return this.features.find((f) => f.solid === solid)?.name ?? "实体";
  }

  private syncSolidGhost(solid: Solid) {
    const on = this.ghostSolids.has(solid);
    const mats = Array.isArray(solid.mesh.material) ? solid.mesh.material : [solid.mesh.material];
    for (const material of mats) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      material.transparent = on;
      material.opacity = on ? 0.28 : 1;
      material.depthWrite = !on;
      material.side = on ? THREE.DoubleSide : THREE.FrontSide;
      material.needsUpdate = true;
    }
    solid.mesh.renderOrder = on ? 2 : 0;
    for (const child of solid.mesh.children) {
      if (!(child instanceof THREE.LineSegments)) continue;
      const line = child.material as THREE.LineBasicMaterial;
      line.transparent = on;
      line.opacity = on ? 0.72 : 1;
      line.depthWrite = !on;
      line.needsUpdate = true;
    }
  }

  // ===== 建模操作（React UI 调用） =====

  /** 从选择面（或上视基准面）进入草图模式 */
  enterSketch() {
    if (this.mode !== "select") return;
    if (this.moveMode) this.setMoveMode(false);
    this.clearFeatureSelection();
    this.clearSketchUndo();
    this.nativeTarget=this.nativeGroup?this.selected?.solid.mesh.userData.bodyIndex??null:null;this.nativeEditing=null;this.nativeInnerLoops=[];
    let plane: SketchPlane | null = null;
    if (this.selected) {
      plane = this.sketchPlaneOf(this.selected.solid, this.selected.faceId);
      if (!plane) {
        this.msg("这是完整曲面，请选择端部平面绘制草图");
        return;
      }
      // 记录宿主特征与所在面包围盒（供特征树“画在哪个特征的哪个面上”）
      const host = this.features.find((f) => f.solid === this.selected!.solid);
      this.sketchHostName = host?.name ?? "";
      this.sketchFaceBBox = this.faceBBoxOf(this.selected!.solid, this.selected!.faceId);
    } else if (this.selectedPlaneIdx !== null) {
      const def = ORIGIN_PLANES[this.selectedPlaneIdx];
      const origin = new THREE.Vector3();
      plane = {
        origin,
        xAxis: def.x.clone(),
        yAxis: def.y.clone(),
        normal: def.n.clone(),
        plane: new THREE.Plane().setFromNormalAndCoplanarPoint(def.n, origin),
      };
      this.sketchHostName = def.name;
      this.sketchFaceBBox = null;
    } else {
      this.msg("请先点按选择一个面");
      return;
    }
    this.sketch = plane;
    // 草图 x 轴对齐到正对该面时相机的右方向：屏幕横向 = 宽、纵向 = 高，标注更直观
    {
      const n = plane.normal;
      const worldUp = new THREE.Vector3(0, 1, 0);
      let xCam = new THREE.Vector3().crossVectors(worldUp, n);
      if (xCam.lengthSq() < 1e-6) {
        // 法线接近世界 up 时退化，按 lookAt 的方式对 n 加微小扰动再求右向量
        const n2 = n.clone();
        n2.z += 1e-4;
        n2.normalize();
        xCam = new THREE.Vector3().crossVectors(worldUp, n2);
      }
      xCam.normalize();
      plane.xAxis.copy(xCam);
      plane.yAxis.copy(new THREE.Vector3().crossVectors(n, xCam).normalize());
    }
    if (this.selected) {
      // 面在草图坐标下的外接矩形：放置位置标注以面左下角 (minU,minV) 为基准
      this.sketchFaceRect = this.faceUVBoundsOf(this.selected!.solid, this.selected!.faceId);
    } else {
      // 基准面：矩形即基准面方块本身
      const half = ORIGIN_PLANE_SIZE / 2;
      this.sketchFaceRect = { minU: -half, minV: -half, maxU: half, maxV: half };
      const min = new THREE.Vector3(Infinity, Infinity, Infinity);
      const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
      for (const [u, v] of [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half],
      ]) {
        const w = plane.origin
          .clone()
          .addScaledVector(plane.xAxis, u)
          .addScaledVector(plane.yAxis, v);
        min.min(w);
        max.max(w);
      }
      this.sketchFaceBBox = { min, max };
    }
    // 同一张面再进草图：把保留草图装回来继续画/改（不同面则另起）
    const restore = this.pendingSketch;
    let restored = false;
    if (restore) {
      const samePlane =
        restore.plane.origin.distanceTo(plane.origin) < 1e-4 &&
        restore.plane.normal.dot(plane.normal) > 0.99999;
      if (samePlane) {
        const [head, ...rest] = restore.chains;
        this.polygon = head ? head.pts.map((p) => p.clone()) : [];
        this.polygonClosed = this.polygon.length >= 3 && this.polyChainClosed(this.polygon);
        this.extraPolys = rest.map((c) => c.pts.map((p) => p.clone()));
        this.extraClosed = rest.map((c) => c.closed || (c.pts.length >= 3 && this.polyChainClosed(c.pts)));
        this.prim = null;
        this.pendingSketch = null;
        restored = true;
      }
    }
    if (!restored) {
      this.polygon = [];
      this.polygonClosed = false;
      this.extraPolys = [];
      this.extraClosed = [];
      this.prim = null;
    }
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.sketchIntent = "create";
    this.sketchLocked = false;
    this.sketchOnOrigin = this.selectedPlaneIdx !== null;
    this.editingFeatureId = null;
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.tool = "free";
    this.mode = "sketch";
    this.preSketchCam = { ...this.cam };
    this.updatePendingSketchObjects();
    // 相机转到正对该面
    const n = plane.normal;
    this.animateCamTo(
      {
        tx: plane.origin.x,
        ty: plane.origin.y,
        tz: plane.origin.z,
        yaw: Math.atan2(n.x, n.z),
        pitch: THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)), -1.5, 1.5),
        dist: THREE.MathUtils.clamp(this.cam.dist, 80, 420),
      },
      380,
    );
    this.canvas.style.cursor = "crosshair";
    this.sketchEntitySel = false;
    this.clearMultiSelection();
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  /** 进入修改草图：平移顶点，位置标注随动 */
  private beginSketchEdit(onOrigin: boolean) {
    if (!this.sketch) return;
    if (this.moveMode) this.setMoveMode(false);
    this.sketchIntent = "edit";
    this.sketchOnOrigin = onOrigin;
    this.tool = "move";
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.extraPolys = [];
    this.mode = "sketch";
    this.canvas.style.cursor = "default";
    this.preSketchCam = { ...this.cam };
    this.updatePendingSketchObjects();
    const n = this.sketch.normal;
    this.animateCamTo(
      {
        tx: this.sketch.origin.x,
        ty: this.sketch.origin.y,
        tz: this.sketch.origin.z,
        yaw: Math.atan2(n.x, n.z),
        pitch: THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)), -1.5, 1.5),
        dist: THREE.MathUtils.clamp(this.cam.dist, 80, 420),
      },
      320,
    );
    this.updateDims();
    this.updateSketchObjects();
    this.msg("修改草图：框选顶点后拖动平移，或在底栏按 X/Y 平移；点左上角「退出草图」退出");
    this.emit();
  }

  private enterSketchEditFromFeature(f: FeatureRecord) {
    if (f.type === "fillet") {
      this.selectFeature(f.id);
      return;
    }
    const plane = f.sketchOn?.plane ?? (f.prism
      ? {
          origin: f.prism.origin.clone(),
          xAxis: f.prism.xAxis.clone(),
          yAxis: f.prism.yAxis.clone(),
          normal: f.prism.zAxis.clone(),
          plane: new THREE.Plane().setFromNormalAndCoplanarPoint(f.prism.zAxis, f.prism.origin),
        }
      : null);
    if (!plane) {
      this.msg("该特征没有可编辑草图");
      return;
    }
    this.editingFeatureId = f.id;
    this.nativeEditing = null;
    this.sketch = {
      origin: plane.origin.clone(),
      xAxis: plane.xAxis.clone(),
      yAxis: plane.yAxis.clone(),
      normal: plane.normal.clone(),
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(plane.normal, plane.origin),
    };
    this.sketchHostName = f.sketchOn?.hostName ?? "";
    this.prim = f.sketchPrim ? { ...f.sketchPrim } : null;
    this.polygon = (f.sketchPolygon ?? f.contourBase ?? []).map((p) => p.clone());
    this.depth = f.depth ?? this.depth;
    this.dir = f.dir ?? 1;
    this.beginSketchEdit(this.sketchHostName.includes("上视") || !f.sketchOn);
    if (f.sketchLoops && f.sketchLoops.length > 1) {
      this.prim = null;
      this.polygon = f.sketchLoops[0].map((p) => p.clone());
      this.extraPolys = f.sketchLoops.slice(1).map((l) => l.map((p) => p.clone()));
      this.polygonClosed = true;
      this.extraClosed = this.extraPolys.map(() => true);
      this.updateSketchObjects();
      this.emit();
    }
  }

  /** 按草图 XY 平移选中点（无选中则平移整张草图）；修改草图或「移动」工具下可用 */
  nudgeSketch(dx: number, dy: number) {
    if (this.mode !== "sketch") return;
    if (this.sketchIntent !== "edit" && this.tool !== "move") return;
    this.translateSketch(dx, dy);
  }

  /** 镜像当前草图（无选中则整图）。左右=关于 X=0 的竖直线，上下=关于 Y=0 的水平线；与原轮廓重合时改为贴着外边界镜像。 */
  mirrorSketch(line: "horizontal" | "vertical") {
    this.withSketchCopies("镜像", (seeds) => {
      const axis = line === "horizontal" ? "x" : "y";
      const aboutOrigin = seeds.map((e) => ({ pts: mirrorPointList(e.pts, axis, 0, 0), closed: e.closed }));
      const overlapped = aboutOrigin.every((c) => seeds.some((s) => samePointLoop(s.pts, c.pts)));
      if (!overlapped) return aboutOrigin;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const e of seeds) {
        for (const p of e.pts) {
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }
      const ox = line === "vertical" ? maxX : 0;
      const oy = line === "horizontal" ? maxY : 0;
      return seeds.map((e) => ({ pts: mirrorPointList(e.pts, axis, ox, oy), closed: e.closed }));
    });
  }

  /** 线性阵列。count 含原轮廓；spacing 为相邻间距（mm），可为负。 */
  patternSketchLinear(axis: "x" | "y", count: number, spacing: number) {
    const n = Math.round(THREE.MathUtils.clamp(Number.isFinite(count) ? count : 2, 2, 40));
    const sp = THREE.MathUtils.clamp(Number.isFinite(spacing) ? spacing : 40, -2000, 2000);
    if (Math.abs(sp) < 0.05) {
      this.msg("阵列间距不能为 0");
      this.emit();
      return;
    }
    this.withSketchCopies("线性阵列", (seeds) => {
      const copies: { pts: Pt2[]; closed: boolean }[] = [];
      for (const e of seeds) {
        for (let i = 1; i < n; i++) {
          copies.push({ pts: translatePointList(e.pts, axis === "x" ? sp * i : 0, axis === "y" ? sp * i : 0), closed: e.closed });
        }
      }
      return copies;
    });
  }

  /** 环形阵列。count 含原轮廓；around=origin 绕草图原点，center 绕所选轮廓中心。 */
  patternSketchCircular(count: number, around: "origin" | "center") {
    const n = Math.round(THREE.MathUtils.clamp(Number.isFinite(count) ? count : 4, 2, 36));
    this.withSketchCopies("环形阵列", (seeds) => {
      const b = pointListBounds(seeds.map((e) => e.pts));
      const cx = around === "origin" ? 0 : b.cx;
      const cy = around === "origin" ? 0 : b.cy;
      const step = (Math.PI * 2) / n;
      const copies: { pts: Pt2[]; closed: boolean }[] = [];
      for (const e of seeds) {
        for (let i = 1; i < n; i++) copies.push({ pts: rotatePointList(e.pts, cx, cy, step * i), closed: e.closed });
      }
      return copies;
    }, around === "origin" ? "轮廓在草图原点上会重合，可改用「绕中心」" : undefined);
  }

  /** 确认修改草图并写回特征 */
  confirmSketchEdit() {
    if (this.mode !== "sketch" || this.sketchIntent !== "edit") return;
    if (this.nativeGroup && this.nativeCommit) {
      this.mode = "extrude";
      this.confirmExtrude();
      return;
    }
    const id = this.editingFeatureId;
    const f = id !== null ? this.findFeature(id) : null;
    if (f && f.type === "extrude" && this.prim) {
      this.mode = "select";
      this.setExtrudeSketchPrim(f.id, { ...this.prim });
      this.backToSelectHard();
      this.emit();
      return;
    }
    const editedLoops = this.sketchExtrudeLoops();
    if (f && editedLoops.length > 1) {
      f.contourBase = editedLoops[0].map((p) => p.clone());
      f.sketchPolygon = editedLoops[0].map((p) => p.clone());
      f.sketchLoops = editedLoops.map((l) => l.map((p) => p.clone()));
      f.sketchPrim = null;
      f.contourInner = null;
      this.rebuildHostWithFillets(f);
      this.featureVersion++;
    } else if (f && f.contourBase && this.polygon.length >= 3) {
      f.contourBase = this.polygon.map((p) => p.clone());
      f.sketchPolygon = this.polygon.map((p) => p.clone());
      f.sketchLoops = null;
      this.rebuildHostWithFillets(f);
      this.featureVersion++;
    }
    this.backToSelectHard();
    this.emit();
  }

  /** 结束绘制：校验/闭合轮廓并固定在 2D 草图，不进入拉伸/法兰预览 */
  finishSketch() {
    if (this.mode !== "sketch") return;
    if (this.stroking) this.endStroke(true);
    // 自由轮廓未闭合时，自动接到起点再固定
    if (!this.prim && this.polygon.length >= 3) {
      const first = this.polygon[0];
      const last = this.polygon[this.polygon.length - 1];
      if (first.distanceTo(last) >= SNAP_CLOSE_DIST) this.polygon.push(first.clone());
    }
    const loops = this.sketchExtrudeLoops();
    const c = loops[0] ?? this.contour;
    if (c.length < 3) {
      this.msg("轮廓至少需要 3 个点");
      return;
    }
    if (polyArea(c) < MIN_AREA) {
      this.msg("轮廓太小，请重新绘制");
      return;
    }
    this.sketchLocked = true;
    this.polygonClosed = !this.prim;
    this.canvas.style.cursor = "default";
    this.updateDims();
    this.updateSketchObjects();
    this.msg(this.workspace === "sheet" ? "草图已固定在 2D，点「基体法兰」或按 E 继续" : "草图已固定在 2D，点「拉伸」或按 E 继续");
    this.emit();
  }

  /** 从已固定的 2D 草图进入拉伸或基体法兰预览 */
  beginExtrudeFromSketch() {
    if (this.mode !== "sketch") return;
    if (this.stroking) this.endStroke(true);
    const loops = this.sketchExtrudeLoops();
    const c = loops[0] ?? this.contour;
    if (c.length < 3) {
      this.msg("轮廓至少需要 3 个点");
      return;
    }
    if (polyArea(c) < MIN_AREA) {
      this.msg("轮廓太小，请重新绘制");
      return;
    }
    if (this.workspace === "sheet") {
      if (this.sheetPart) {
        this.msg("基体法兰已存在：退出草图，选中面后点「边线法兰」");
        return;
      }
      this.mode = "baseFlange";
    } else {
      this.mode = "extrude";
    }
    this.sketchLocked = false;
    this.canvas.style.cursor = "default";
    this.rebuildPreview();
    this.updateSketchObjects();
    this.emit();
  }

  /** 草图内容变化后防抖保存到 localStorage（刷新页面可恢复）；不在草图态或没内容时清掉存档 */
  private scheduleSketchAutosave() {
    if (this.sketchSaveTimer !== null) window.clearTimeout(this.sketchSaveTimer);
    this.sketchSaveTimer = window.setTimeout(() => {
      this.sketchSaveTimer = null;
      this.sketchAutosaveNow();
    }, 400);
  }

  /** 当前草图会话快照；不在草图态或没画任何东西时返回 null（调用方据此清存档） */
  private sketchSessionNow(): SketchSession | null {
    if (this.mode !== "sketch" || !this.sketch) return null;
    if (!this.prim && !this.polygon.length && !this.extraPolys.some((p) => p.length > 0)) return null;
    const r3 = (p: THREE.Vector2): number[] => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000];
    return {
      v: 1,
      at: Date.now(),
      plane: {
        origin: this.sketch.origin.toArray(),
        xAxis: this.sketch.xAxis.toArray(),
        yAxis: this.sketch.yAxis.toArray(),
        normal: this.sketch.normal.toArray(),
      },
      onOrigin: this.sketchOnOrigin,
      hostName: this.sketchHostName,
      faceRect: this.sketchFaceRect,
      nativeTarget: this.nativeTarget,
      tool: this.tool,
      sketchLocked: this.sketchLocked,
      prim: this.prim,
      polygon: this.polygon.map(r3),
      polygonClosed: this.polygonClosed,
      extraPolys: this.extraPolys.map((poly) => poly.map(r3)),
      extraClosed: [...this.extraClosed],
    };
  }

  private sketchAutosaveNow() {
    try {
      const session = this.sketchSessionNow();
      if (!session) {
        window.localStorage.removeItem(SKETCH_AUTOSAVE_KEY);
        return;
      }
      window.localStorage.setItem(SKETCH_AUTOSAVE_KEY, JSON.stringify(session));
    } catch {
      /* 存储不可用（隐私模式/超配额）就跳过 */
    }
  }

  /** 把快照应用回引擎：重建草图平面、轮廓与图元，回到草图模式并对正草图面 */
  private applySketchSession(d: SketchSession) {
    const origin = new THREE.Vector3().fromArray(d.plane.origin);
    const xAxis = new THREE.Vector3().fromArray(d.plane.xAxis);
    const yAxis = new THREE.Vector3().fromArray(d.plane.yAxis);
    const normal = new THREE.Vector3().fromArray(d.plane.normal);
    this.sketch = {
      origin,
      xAxis,
      yAxis,
      normal,
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin),
    };
    this.sketchOnOrigin = d.onOrigin;
    this.sketchHostName = d.hostName || "上次草图";
    if (d.faceRect) {
      this.sketchFaceRect = d.faceRect;
      const min = new THREE.Vector3(Infinity, Infinity, Infinity);
      const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
      for (const [u, v] of [
        [d.faceRect.minU, d.faceRect.minV],
        [d.faceRect.maxU, d.faceRect.minV],
        [d.faceRect.maxU, d.faceRect.maxV],
        [d.faceRect.minU, d.faceRect.maxV],
      ] as [number, number][]) {
        const w = origin.clone().addScaledVector(xAxis, u).addScaledVector(yAxis, v);
        min.min(w);
        max.max(w);
      }
      this.sketchFaceBBox = { min, max };
    } else {
      this.sketchFaceRect = null;
      this.sketchFaceBBox = null;
    }
    this.nativeTarget = d.nativeTarget;
    this.prim = d.prim;
    this.polygon = (d.polygon ?? []).map((p) => new THREE.Vector2(p[0], p[1]));
    this.polygonClosed = d.polygonClosed;
    this.extraPolys = (d.extraPolys ?? []).map((poly) => poly.map((p) => new THREE.Vector2(p[0], p[1])));
    this.extraClosed = [...(d.extraClosed ?? [])];
    this.sketchIntent = "create";
    this.editingFeatureId = null;
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.clearMultiSelection();
    this.sketchLocked = d.sketchLocked;
    this.tool = d.tool ?? "free";
    this.mode = "sketch";
    this.preSketchCam = { ...this.cam };
    this.cam = {
      tx: origin.x,
      ty: origin.y,
      tz: origin.z,
      yaw: Math.atan2(normal.x, normal.z),
      pitch: THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(normal.y, -1, 1)), -1.5, 1.5),
      dist: THREE.MathUtils.clamp(this.cam.dist, 80, 420),
    };
    this.applyCam();
    this.canvas.style.cursor = "crosshair";
    this.updateDims();
    this.updateSketchObjects();
    this.msg("已恢复上次未完成的草图；可继续画或点「拉伸」，不要了就退出草图");
    this.emit();
  }

  /** 页面加载时恢复上次未完成的草图：识别到存档就直接回到草图模式 */
  private restoreSketchAutosave() {
    try {
      if (this.mode !== "select" || this.sketch || this.selected) return;
      const raw = window.localStorage.getItem(SKETCH_AUTOSAVE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw) as SketchSession;
      if (d?.v !== 1 || !d.plane) return;
      this.applySketchSession(d);
    } catch {
      /* 存档损坏就忽略 */
    }
  }

  /** 退出草图（保留面的选中状态）；画了闭合轮廓时转成保留草图，选面模式可继续拖拽拉伸/切除 */
  cancelSketch() {
    if (this.mode !== "sketch") return;
    this.clearSketchUndo();
    if (this.sketchIntent !== "edit") this.stashPendingSketch();
    this.polygon = [];
    this.extraPolys = [];
    this.prim = null;
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.sketch = null;
    this.sketchFaceRect = null;
    this.sketchIntent = "";
    window.localStorage.removeItem(SKETCH_AUTOSAVE_KEY);
    this.sketchLocked = false;
    this.editingFeatureId = null;
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.hideBoxOverlay();
    this.mode = "select";
    this.canvas.style.cursor = "default";
    this.sketchEntitySel = false;
    this.clearMultiSelection();
    if (this.preSketchCam) this.animateCamTo(this.preSketchCam, 320);
    this.updateDims();
    this.updateSketchObjects();
    this.updatePendingSketchObjects();
    this.emit();
  }

  /** 把当前草图内容（封闭环 + 全部线条）存成保留草图；没有封闭环就不留 */
  private stashPendingSketch() {
    const src = this.sketch;
    if (!src) return;
    const loops = this.sketchExtrudeLoops();
    if (!loops.length) return;
    const chains: { pts: THREE.Vector2[]; closed: boolean }[] = [];
    if (this.prim) {
      chains.push({ pts: primPoints(this.prim), closed: true });
      const inner = primInnerPoints(this.prim);
      if (inner) chains.push({ pts: inner, closed: true });
      if (this.polygon.length >= 2 && !this.primMatchesPolygon()) {
        chains.push({ pts: this.polygon, closed: this.polygonClosed || this.polyChainClosed(this.polygon) });
      }
      for (let i = 0; i < this.extraPolys.length; i++) {
        const pts = this.extraPolys[i];
        if (pts.length) chains.push({ pts, closed: !!this.extraClosed[i] || this.polyChainClosed(pts) });
      }
    } else {
      const polys = this.sketchPolys();
      for (let i = 0; i < polys.length; i++) {
        chains.push({ pts: polys[i], closed: this.chainShowsWrap(i, polys[i]) || this.polyChainClosed(polys[i]) });
      }
    }
    const host = this.selected ? this.features.find((f) => f.solid === this.selected!.solid) : null;
    this.pendingSketch = {
      plane: {
        origin: src.origin.clone(),
        xAxis: src.xAxis.clone(),
        yAxis: src.yAxis.clone(),
        normal: src.normal.clone(),
        plane: src.plane.clone(),
      },
      loops: loops.map((l) => l.map((p) => p.clone())),
      chains: chains.map((c) => ({ pts: c.pts.map((p) => p.clone()), closed: c.closed })),
      nativeTarget: this.nativeTarget,
      hostSolid: this.selected?.solid ?? null,
      hostFeatureId: host?.id ?? null,
      hostName: this.sketchHostName,
      faceBBox: this.sketchFaceBBox ? { min: this.sketchFaceBBox.min.clone(), max: this.sketchFaceBBox.max.clone() } : null,
    };
    this.updatePendingSketchObjects();
    this.msg("草图已保留在模型上：拖它的中心手柄上下移动 = 拉伸（往下切）;再点该面进草图可继续改");
  }

  /** 清掉保留草图（底栏「清除草图」/提交消费/重置模型时） */
  clearPendingSketch() {
    if (!this.pendingSketch) return;
    this.pendingSketch = null;
    this.removePendingPreview();
    this.updatePendingSketchObjects();
    this.emit();
  }

  hasPendingSketch(): boolean {
    return this.pendingSketch !== null;
  }

  /** 保留草图中心手柄的世界坐标（封闭环包围盒中心投影在草图面上） */
  private pendingHandlePoint(): THREE.Vector3 | null {
    const ps = this.pendingSketch;
    if (!ps || !ps.loops.length) return null;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const l of ps.loops) {
      for (const p of l) {
        if (p.x < x0) x0 = p.x;
        if (p.x > x1) x1 = p.x;
        if (p.y < y0) y0 = p.y;
        if (p.y > y1) y1 = p.y;
      }
    }
    return this.planeToWorldOn(ps.plane, new THREE.Vector2((x0 + x1) / 2, (y0 + y1) / 2));
  }

  /** 选面模式下保留草图的显示刷新（进入草图/提交/清除后自动隐藏） */
  private updatePendingSketchObjects() {
    const ps = this.pendingSketch;
    const show = this.mode === "select" && ps !== null;
    this.pendingLine.visible = show;
    this.pendingHandlePts.visible = show;
    if (!show || !ps) {
      if (!ps) this.removePendingPreview();
      return;
    }
    const pairs: THREE.Vector3[] = [];
    for (const c of ps.chains) {
      for (let i = 1; i < c.pts.length; i++) {
        pairs.push(this.planeToWorldOn(ps.plane, c.pts[i - 1]), this.planeToWorldOn(ps.plane, c.pts[i]));
      }
      if (c.closed && c.pts.length >= 3) {
        pairs.push(this.planeToWorldOn(ps.plane, c.pts[c.pts.length - 1]), this.planeToWorldOn(ps.plane, c.pts[0]));
      }
    }
    this.pendingLine.geometry.dispose();
    this.pendingLine.geometry = new THREE.BufferGeometry().setFromPoints(pairs);
    const handle = this.pendingHandlePoint();
    this.pendingHandlePts.geometry.dispose();
    this.pendingHandlePts.geometry = new THREE.BufferGeometry().setFromPoints(handle ? [handle] : []);
    this.pendingHandlePts.visible = handle !== null;
  }

  /** 命中保留草图的中心手柄（屏幕 16px 内） */
  private hitPendingHandle(e: { clientX: number; clientY: number }): boolean {
    const handle = this.pendingHandlePoint();
    if (!handle) return false;
    const rect = this.canvas.getBoundingClientRect();
    const v = handle.clone().project(this.viewCam);
    const sx = (v.x * 0.5 + 0.5) * rect.width + rect.left;
    const sy = (-v.y * 0.5 + 0.5) * rect.height + rect.top;
    return Math.hypot(e.clientX - sx, e.clientY - sy) <= 16;
  }

  /** 拖拽点对应的拉伸深度（mm）：屏幕位移沿法线屏幕方向投影，正=沿法线向外，负=向内 */
  private pendingExtrudeDepthAt(e: { clientX: number; clientY: number }): number {
    const ps = this.pendingSketch;
    const drag = this.pendingExtrudeDrag;
    if (!ps || !drag) return 0;
    const rect = this.canvas.getBoundingClientRect();
    const toScreen = (w: THREE.Vector3) => {
      const v = w.clone().project(this.viewCam);
      return new THREE.Vector2((v.x * 0.5 + 0.5) * rect.width + rect.left, (-v.y * 0.5 + 0.5) * rect.height + rect.top);
    };
    const o = toScreen(ps.plane.origin);
    const outV = toScreen(ps.plane.origin.clone().addScaledVector(ps.plane.normal, 10)).sub(o);
    const sideV = toScreen(ps.plane.origin.clone().addScaledVector(ps.plane.xAxis, 10)).sub(o);
    const pxPerMm = Math.max(outV.length(), sideV.length()) / 10;
    if (pxPerMm < 1e-6) return 0;
    // 法线几乎正对/背对相机时屏幕投影退化：按「屏幕上方 = 向外」处理（正对草图面正是拖拽的典型姿势）
    const dir =
      outV.length() >= sideV.length() * 0.35
        ? outV.normalize()
        : new THREE.Vector2(0, -1);
    const delta = new THREE.Vector2(e.clientX - drag.startX, e.clientY - drag.startY);
    return THREE.MathUtils.clamp(delta.dot(dir) / pxPerMm, -DEPTH_MAX, DEPTH_MAX);
  }

  /** 拖拽实时预览：向上紫色半透明凸台，向下红色半透明切除工具 */
  private updatePendingPreview(depth: number) {
    const ps = this.pendingSketch;
    if (!ps || !ps.loops.length || Math.abs(depth) < 0.05) {
      this.removePendingPreview();
      return;
    }
    const sign = depth > 0 ? 1 : -1;
    const doc = pendingLoopsDoc(ps, sign, 0);
    let geo: THREE.BufferGeometry;
    try {
      geo = bodyGeometry({
        type: "extrusion",
        name: "预览",
        origin: doc.origin,
        x: doc.x,
        y: doc.y,
        axis: doc.axis,
        depth: Math.abs(depth),
        loops: doc.loops,
      });
    } catch {
      return;
    }
    if (this.pendingPreview) {
      this.scene.remove(this.pendingPreview);
      this.pendingPreview.geometry.dispose();
      (this.pendingPreview.material as THREE.Material).dispose();
    }
    this.pendingPreview = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color: sign > 0 ? "#7c3aed" : "#ef4444",
        transparent: true,
        opacity: 0.5,
        roughness: 0.6,
        metalness: 0.1,
        depthWrite: false,
      }),
    );
    this.scene.add(this.pendingPreview);
  }

  private removePendingPreview() {
    if (!this.pendingPreview) return;
    this.scene.remove(this.pendingPreview);
    this.pendingPreview.geometry.dispose();
    (this.pendingPreview.material as THREE.Material).dispose();
    this.pendingPreview = null;
  }

  /** 松手提交：向上 = 拉伸凸台（classic 新实体 / native addSketch），向下 = 切除（classic 布尔差 / native cutSketch） */
  private async commitPendingExtrude(depth: number) {
    const ps = this.pendingSketch;
    if (!ps || Math.abs(depth) < DEPTH_MIN) {
      if (ps) this.msg("拖动距离太小，没有生成特征");
      return;
    }
    const sign = depth > 0 ? 1 : -1;
    const d = Math.abs(depth);
    if (this.nativeGroup && this.nativeCommit) {
      if (sign < 0 && ps.nativeTarget === null) {
        this.msg("这张草图不在实体面上，切不了；请在要切除的实体面上重画草图");
        return;
      }
      const doc = pendingLoopsDoc(ps, sign, sign > 0 ? -0.01 : 0.01);
      const operation: NativeOperation = {
        id: crypto.randomUUID(),
        name: sign > 0 ? "草图凸台" : "草图切除",
        type: sign > 0 ? "addSketch" : "cutSketch",
        origin: doc.origin,
        axis: doc.axis,
        depth: d + 0.01,
        diameter: 0,
        width: 0,
        height: 0,
        profile: { x: doc.x, y: doc.y, loops: doc.loops },
      };
      this.nativeCommit(ps.nativeTarget ?? -1, operation);
      this.clearPendingSketch();
      this.msg(sign > 0 ? `已向上拉伸 ${r1(d)} mm` : `已向下切除 ${r1(d)} mm`);
      return;
    }
    if (sign > 0) {
      // 经典工作区：与「拉伸」一致，新建凸台实体 + 特征记录
      const doc = pendingLoopsDoc(ps, 1, -PRISM_EMBED);
      const zAxis = ps.plane.normal.clone();
      const prism: Prism = {
        origin: new THREE.Vector3().fromArray(doc.origin),
        xAxis: ps.plane.xAxis.clone(),
        yAxis: ps.plane.yAxis.clone(),
        zAxis,
        depth: d + PRISM_EMBED,
      };
      let geo: THREE.BufferGeometry;
      try {
        geo = ps.loops.length > 1
          ? bodyGeometry({
              type: "extrusion",
              name: "拉伸",
              origin: doc.origin,
              x: doc.x,
              y: doc.y,
              axis: doc.axis,
              depth: prism.depth,
              loops: doc.loops,
            })
          : extrudePrismGeometry(ps.loops[0], prism);
      } catch (err) {
        this.msg(`拉伸轮廓无效：${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      const newSolid = this.addSolid(geo);
      this.extrudeCount++;
      const featName = `拉伸${this.extrudeCount}`;
      this.features.push({
        id: this.nextFeatureId++,
        name: featName,
        type: "extrude",
        solid: newSolid,
        bbox: this.solidBBox(newSolid),
        prism,
        contourBase: ps.loops[0].map((v) => v.clone()),
        sketchLoops: ps.loops.length > 1 ? ps.loops.map((l) => l.map((v) => v.clone())) : null,
        sketchOn: {
          hostName: ps.hostName,
          plane: cloneSketchPlane(ps.plane),
          faceBBox: ps.faceBBox ?? this.solidBBox(newSolid),
        },
        sketchPrim: null,
        sketchPolygon: ps.loops[0].map((v) => v.clone()),
        depth: d,
        dir: 1,
      });
      this.featureVersion++;
      this.clearPendingSketch();
      this.msg(`已向上拉伸 ${r1(d)} mm`);
      appendFeudal3dLog("ok", `${featName} 已生成`, `拖拽保留草图 · 深度 ${r1(d)} mm`);
      this.updateDims();
      this.emit();
      return;
    }
    // 经典工作区切除：对宿主实体做布尔差
    if (!ps.hostSolid || ps.hostFeatureId === null) {
      this.msg("这张草图不在实体面上，切不了；请在要切除的实体面上重画草图");
      return;
    }
    await this.applyPendingCut(ps, d);
  }

  /** 经典工作区布尔切除：工具棱柱 = 草图环沿 −法线 方向 |depth| mm */
  private async applyPendingCut(ps: PendingSketch, depth: number) {
    const host = ps.hostSolid!;
    const hostFeat = this.features.find((f) => f.id === ps.hostFeatureId);
    const toolPrism: Prism = (() => {
      const zAxis = ps.plane.normal.clone().negate();
      return {
        origin: ps.plane.origin.clone().addScaledVector(ps.plane.normal, 0.01),
        xAxis: ps.plane.xAxis.clone(),
        yAxis: ps.plane.yAxis.clone(),
        zAxis,
        depth: depth + 0.01,
      };
    })();
    const doc = pendingLoopsDoc(ps, -1, 0.01);
    let toolGeo: THREE.BufferGeometry;
    let resultGeo: THREE.BufferGeometry;
    try {
      toolGeo = bodyGeometry({
        type: "extrusion",
        name: "切除工具",
        origin: doc.origin,
        x: doc.x,
        y: doc.y,
        axis: doc.axis,
        depth: toolPrism.depth,
        loops: doc.loops,
      });
    } catch (err) {
      this.msg(`切除轮廓无效：${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    try {
      resultGeo = await subtractGeometry(host.mesh.geometry, toolGeo);
    } catch (err) {
      this.msg(err instanceof Error ? err.message : String(err));
      toolGeo.dispose();
      return;
    }
    toolGeo.dispose();
    if (this.hover?.solid === host) this.hover = null;
    this.applySolidGeometry(host, resultGeo);
    for (const g of this.features) if (g.solid === host) g.bbox = this.solidBBox(host);
    this.cutCount++;
    const featName = `切除${this.cutCount}`;
    this.features.push({
      id: this.nextFeatureId++,
      name: featName,
      type: "cutExtrude",
      solid: host,
      bbox: this.solidBBox(host),
      hostId: ps.hostFeatureId ?? undefined,
      prism: toolPrism,
      contourBase: ps.loops[0].map((v) => v.clone()),
      sketchLoops: ps.loops.map((l) => l.map((v) => v.clone())),
      sketchOn: {
        hostName: ps.hostName,
        plane: cloneSketchPlane(ps.plane),
        faceBBox: ps.faceBBox ?? this.solidBBox(host),
      },
      sketchPrim: null,
      sketchPolygon: ps.loops[0].map((v) => v.clone()),
      depth,
      dir: -1,
    });
    this.featureVersion++;
    if (this.selected?.solid === host) {
      this.selected = null;
      this.repaint(host);
    }
    this.clearPendingSketch();
    this.msg(`已向下切除 ${r1(depth)} mm`);
    appendFeudal3dLog("ok", `${featName} 已生成`, `宿主 ${hostFeat?.name ?? ""} · 深度 ${r1(depth)} mm`);
    this.updateDims();
    this.emit();
  }

  /** 切除工具棱柱几何（按特征记录参数重建，撤销/重放宿主时用）；左手系帧（沿 −法线切除）y 取反还原同一几何 */
  private cutToolGeometry(f: FeatureRecord): THREE.BufferGeometry | null {
    if (!f.prism || !f.sketchLoops?.length) return null;
    const p = f.prism;
    const flip = p.xAxis.clone().cross(p.yAxis).dot(p.zAxis) < 0;
    try {
      return bodyGeometry({
        type: "extrusion",
        name: f.name,
        origin: p.origin.toArray(),
        x: p.xAxis.toArray(),
        y: (flip ? p.yAxis.clone().negate() : p.yAxis).toArray(),
        axis: p.zAxis.toArray(),
        depth: p.depth,
        loops: f.sketchLoops.map((l) => l.map((q) => (flip ? [q.x, -q.y] : [q.x, q.y]))),
      });
    } catch {
      return null;
    }
  }

  /** 宿主几何重建后把登记在其上的切除特征按序补切回去（当前几何 = 已重建的基体） */
  private async replayCutsOnSolid(solid: Solid) {
    const cuts = this.features.filter((f) => f.type === "cutExtrude" && f.solid === solid);
    if (!cuts.length) return;
    for (const cut of cuts) {
      const tool = this.cutToolGeometry(cut);
      if (!tool) continue;
      try {
        const result = await subtractGeometry(solid.mesh.geometry, tool);
        if (this.hover?.solid === solid) this.hover = null;
        this.applySolidGeometry(solid, result);
      } catch {
        /* 切不回去（参数过期等）就停在当前结果 */
      } finally {
        tool.dispose();
      }
    }
    for (const g of this.features) if (g.solid === solid) g.bbox = this.solidBBox(solid);
    this.updateDims();
    this.emit();
  }

  /** 从拉伸预览返回草图，继续编辑轮廓 */
  backToSketch() {
    if (this.mode !== "extrude" && this.mode !== "baseFlange") return;
    this.removePreview();
    this.mode = "sketch";
    this.updateSketchObjects();
    this.emit();
  }

  /** 取消选择（仅选择模式）：面与基准面一并清掉 */
  clearSelection() {
    if (this.mode !== "select") return;
    if (!this.selected && this.selectedPlaneIdx === null) return;
    const solid = this.selected?.solid;
    this.selected = null;
    if (this.selectedPlaneIdx !== null) {
      const i = this.selectedPlaneIdx;
      this.selectedPlaneIdx = null;
      this.repaintPlane(i);
    }
    if (solid) this.repaint(solid);
    this.emit();
  }

  /** 清空草图重新画 */
  clearSketch() {
    if (this.mode !== "sketch") return;
    this.clearSketchUndo();
    this.polygon = [];
    this.extraPolys = [];
    this.extraClosed = [];
    this.polygonClosed = false;
    this.prim = null;
    this.primDrag = null;
    this.sketchLocked = false;
    this.strokePts = [];
    this.stroking = false;
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.sketchEntitySel = false;
    this.clearMultiSelection();
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  /** 捕获当前草图内容（撤销快照 / 等值比较用） */
  private sketchUndoCapture(): SketchUndoSnap {
    return {
      prim: this.prim ? { ...this.prim } : null,
      polygon: this.polygon.map((q) => q.clone()),
      polygonClosed: this.polygonClosed,
      extraPolys: this.extraPolys.map((poly) => poly.map((q) => q.clone())),
      extraClosed: [...this.extraClosed],
      sketchLocked: this.sketchLocked,
    };
  }

  /** 把改动前的草图状态压入撤销栈（必须在改动发生前调用），栈深上限 80 */
  private pushSketchUndo() {
    if (this.mode !== "sketch") return;
    this.sketchUndoStack.push(this.sketchUndoCapture());
    if (this.sketchUndoStack.length > 80) this.sketchUndoStack.shift();
  }

  private sketchUndoEquals(a: SketchUndoSnap, b: SketchUndoSnap): boolean {
    if (a.sketchLocked !== b.sketchLocked) return false;
    if ((a.prim == null) !== (b.prim == null)) return false;
    if (a.prim && b.prim && JSON.stringify(a.prim) !== JSON.stringify(b.prim)) return false;
    if (!this.sketchPolyEquals(a.polygon, b.polygon)) return false;
    if (a.extraPolys.length !== b.extraPolys.length || a.extraClosed.length !== b.extraClosed.length) return false;
    for (let i = 0; i < a.extraPolys.length; i++) {
      if (a.extraClosed[i] !== b.extraClosed[i]) return false;
      if (!this.sketchPolyEquals(a.extraPolys[i], b.extraPolys[i])) return false;
    }
    return true;
  }

  private sketchPolyEquals(x: THREE.Vector2[], y: THREE.Vector2[]): boolean {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) {
      if (Math.abs(x[i].x - y[i].x) > 1e-6 || Math.abs(x[i].y - y[i].y) > 1e-6) return false;
    }
    return true;
  }

  /** Ctrl+Z：回退一步草图操作（撤销栈里的无变化空快照自动跳过） */
  undoSketchStep() {
    if (this.mode !== "sketch") return;
    let undone = false;
    for (let i = 0; i < 12; i++) {
      const snap = this.sketchUndoStack.pop();
      if (!snap) break;
      const before = this.sketchUndoCapture();
      this.prim = snap.prim;
      this.polygon = snap.polygon;
      this.polygonClosed = snap.polygonClosed;
      this.extraPolys = snap.extraPolys;
      this.extraClosed = snap.extraClosed;
      this.sketchLocked = snap.sketchLocked;
      if (!this.sketchUndoEquals(before, snap)) {
        undone = true;
        break;
      }
    }
    if (!undone) {
      this.msg("草图没有可撤销的操作");
      return;
    }
    this.primDrag = null;
    this.moveDrag = null;
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.sketchEntitySel = false;
    this.updateDims();
    this.updateSketchObjects();
    this.refreshSketchHighlight();
    this.msg("已撤销一步草图");
    this.emit();
  }

  private clearSketchUndo() {
    this.sketchUndoStack = [];
  }

  /** 删除草图内当前选中的线条（矩形/圆/方管整图删除；自由折线按段删除） */
  deleteSelectedSketchLines() {
    if (this.mode !== "sketch") return;
    this.pushSketchUndo();
    // 当前图元自身被选中：整图删除（含内孔）。
    // 注意：图元存在但选中的是 stash 进轮廓的其它图形时，必须继续往下删那段轮廓（否则"画了第二个图形后删不掉第一个"）
    if (this.prim && this.sketchEntitySel) {
      this.prim = null;
      this.primDrag = null;
      this.selectedSketchPts = [];
      this.selectedSketchSegs = [];
      this.sketchEntitySel = false;
      this.clearMultiSelection();
      this.updateDims();
      this.updateSketchObjects();
      this.msg("已删除所选线条");
      this.emit();
      return;
    }
    const chains = this.sketchPolys();
    // 选中整条轮廓（点选或 Ctrl 多选）：删除对应轮廓
    if (this.selPoly || this.selExtras.length) {
      if (this.selPoly) this.polygon = [];
      for (const i of [...this.selExtras].sort((a, b) => b - a)) {
        this.extraPolys.splice(i, 1);
        this.extraClosed.splice(i, 1);
      }
      this.selPoly = false;
      this.selExtras = [];
      this.centerHandles = [];
      this.updateDims();
      this.updateSketchObjects();
      this.msg("已删除所选图形");
      this.emit();
      return;
    }
    const segs = this.selectedSketchSegs.length ? this.selectedSketchSegs : this.inferredSegsFromPts();
    if (!segs.length) {
      if (this.selectedSketchPts.length) {
        this.msg("请点选线条后再删除（框选一条线的两端也可）");
        return;
      }
      this.msg("请先点选要删除的线条");
      return;
    }
    const drop = new Map<number, Set<number>>();
    for (const s of segs) {
      if (!drop.has(s.chain)) drop.set(s.chain, new Set());
      drop.get(s.chain)!.add(s.edge);
    }
    const next: THREE.Vector2[][] = [];
    for (let i = 0; i < chains.length; i++) {
      const removed = drop.get(i);
      if (!removed || !removed.size) {
        if (chains[i].length >= 2) next.push(chains[i].map((p) => p.clone()));
        continue;
      }
      next.push(...rebuildChainsAfterDelete(chains[i], removed, this.chainShowsWrap(i, chains[i])));
    }
    this.polygon = next[0] ?? [];
    this.extraPolys = next.slice(1);
    this.polygonClosed = false;
    this.extraClosed = [];
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.sketchEntitySel = false;
    this.clearMultiSelection();
    this.updateDims();
    this.updateSketchObjects();
    this.msg(this.polygon.length || this.extraPolys.length ? "已删除所选线条" : "已删除所选线条，草图为空");
    this.emit();
  }

  setDepth(v: number) {
    const d = THREE.MathUtils.clamp(Number.isFinite(v) ? v : this.depth, DEPTH_MIN, DEPTH_MAX);
    if (d === this.depth) return;
    this.depth = d;
    if (this.mode === "extrude" || this.mode === "baseFlange") this.rebuildPreview();
    if (this.mode === "baseFlange") this.sheetThickness = d;
    this.emit();
  }

  workspaceOf(): Feudal3dWorkspace {
    return this.workspace;
  }

  setWorkspace(ws: Feudal3dWorkspace) {
    if (ws === this.workspace) return;
    this.backToSelectHard();
    this.clearPendingSketch();
    if (ws === "sheet") {
      this.savedSolidDepth = this.depth;
      this.workspace = "sheet";
      this.clearModelBodies();
      this.sheetPart = null;
      this.sheetSolid = null;
      this.sheetEdges = [];
      this.sheetEdgePicked = null;
      this.sheetFlangeCount = 0;
      this.sheetFlat = false;
      this.depth = this.sheetThickness;
      this.msg("钣金：选上视基准面画轮廓，完成后面板厚生成基体法兰");
      appendFeudal3dLog("info", "进入钣金模块", "基体法兰 → 点选边线做法兰");
    } else {
      this.workspace = "solid";
      this.clearModelBodies();
      this.sheetPart = null;
      this.sheetSolid = null;
      this.sheetEdges = [];
      this.depth = this.savedSolidDepth;
      this.setOrtho(true);
      this.msg("已返回实体建模");
    }
    this.emit();
  }

  setSheetThickness(v: number) {
    const t = clampSize(Number.isFinite(v) ? v : this.sheetThickness);
    if (t === this.sheetThickness) return;
    this.sheetThickness = t;
    if (this.workspace === "sheet") this.depth = t;
    if (this.mode === "baseFlange") this.rebuildPreview();
    if (this.sheetPart) {
      this.sheetPart.thickness = t;
      this.rebuildSheetSolid();
    }
    this.emit();
  }

  setSheetKFactor(v: number) {
    const k = THREE.MathUtils.clamp(Number.isFinite(v) ? v : this.sheetKFactor, 0.1, 1);
    if (k === this.sheetKFactor) return;
    this.sheetKFactor = k;
    if (this.sheetPart) {
      this.sheetPart.kFactor = k;
      if (this.sheetFlat) this.rebuildSheetSolid();
    }
    this.emit();
  }

  setBendAngle(v: number) {
    const a = THREE.MathUtils.clamp(Number.isFinite(v) ? v : this.sheetBendAngle, 1, 179);
    if (a === this.sheetBendAngle) return;
    this.sheetBendAngle = a;
    if (this.mode === "edgeFlange") this.rebuildSheetFlangePreview();
    this.emit();
  }

  setFlangeReverse(reverse: boolean) {
    this.sheetFlangeReverse = reverse;
    if (this.mode === "edgeFlange") this.rebuildSheetFlangePreview();
    this.emit();
  }

  setFlangeLength(v: number) {
    const L = clampSize(Number.isFinite(v) ? v : this.sheetFlangeLength);
    if (L === this.sheetFlangeLength) return;
    this.sheetFlangeLength = L;
    if (this.mode === "edgeFlange") this.rebuildSheetFlangePreview();
    this.emit();
  }

  setInnerRadius(v: number) {
    const r = THREE.MathUtils.clamp(Number.isFinite(v) ? v : this.sheetInnerRadius, 0.2, 200);
    if (r === this.sheetInnerRadius) return;
    this.sheetInnerRadius = r;
    if (this.mode === "edgeFlange") this.rebuildSheetFlangePreview();
    this.emit();
  }

  setSheetFlat(on: boolean) {
    if (on === this.sheetFlat) return;
    this.sheetFlat = on;
    if (this.sheetPart) this.rebuildSheetSolid();
    this.emit();
  }

  /** 设置当前零件名（装配页反向建模带入；空串清除），顶栏「复制零件名」用 */
  setPartName(name: string) {
    const next = name.trim();
    if (next === this.partName) return;
    this.partName = next;
    this.emit();
  }

  confirmBaseFlange() {
    if (this.mode !== "baseFlange" || !this.sketch) return;
    this.clearSketchUndo();
    const c = this.contour;
    if (c.length < 3) return;
    const extraFlangeLoops = this.sketchExtrudeLoops().length > 1 && this.prim?.kind !== "tube";
    const T = this.sheetThickness;
    this.partName = "";
    this.sheetPart = {
      thickness: T,
      kFactor: this.sheetKFactor,
      contour: c.map((p) => p.clone()),
      plane: {
        origin: this.sketch.origin.clone(),
        x: this.sketch.xAxis.clone(),
        y: this.sketch.yAxis.clone(),
        n: this.sketch.normal.clone(),
      },
      dir: this.dir,
      flanges: [],
    };
    const built = this.sheetMeshOf(this.sheetPart);
    const solid = this.addSolid(built.geometry);
    this.sheetSolid = solid;
    this.sheetEdges = built.edges;
    this.features.push({
      id: this.nextFeatureId++,
      name: "基体法兰1",
      type: "baseFlange",
      solid,
      bbox: this.solidBBox(solid),
      contourBase: c.map((p) => p.clone()),
      sketchOn: {
        hostName: this.sketchHostName || "基准面",
        plane: this.sketch,
        faceBBox: this.solidBBox(solid),
      },
      sketchPrim: this.prim ? { ...this.prim } : null,
      sketchPolygon: this.prim ? null : c.map((p) => p.clone()),
      depth: T,
      dir: this.dir,
    });
    this.featureVersion++;
    this.removePreview();
    this.polygon = [];
    this.extraPolys = [];
    this.selectedSketchSegs = [];
    this.prim = null;
    this.sketch = null;
    this.sketchFaceRect = null;
    window.localStorage.removeItem(SKETCH_AUTOSAVE_KEY);
    this.mode = "select";
    this.preSketchCam = null;
    const sel = this.selected;
    this.selected = null;
    if (sel) this.repaint(sel.solid);
    if (this.selectedPlaneIdx !== null) {
      const pi = this.selectedPlaneIdx;
      this.selectedPlaneIdx = null;
      this.repaintPlane(pi);
    }
    this.updateDims();
    this.updateSketchObjects();
    this.msg(extraFlangeLoops ? "已生成基体法兰（只用第一个封闭轮廓）。镜像和阵列的其余轮廓请用实体拉伸" : "已生成基体法兰，选中面后可点「边线法兰」");
    appendFeudal3dLog("ok", "基体法兰1 已生成", `板厚 ${r1(T)} mm`);
    this.emit();
  }

  enterEdgeFlange() {
    if (this.mode !== "select" || this.workspace !== "sheet") return;
    if (!this.sheetPart || !this.sheetSolid) {
      this.msg("请先画轮廓生成基体法兰");
      return;
    }
    if (this.sheetFlat) {
      this.msg("先关闭展开预览再添加法兰");
      return;
    }
    this.clearFeatureSelection();
    this.sheetEdges = this.sheetMeshOf(this.sheetPart).edges;
    if (this.sheetEdges.length === 0) {
      this.msg("没有可做法兰的边（每条边只能有一个法兰）");
      return;
    }
    this.sheetEdgePicked = null;
    this.mode = "edgeFlange";
    this.canvas.style.cursor = "crosshair";
    this.refreshSheetEdgeHighlight();
    this.emit();
  }

  exitEdgeFlange() {
    if (this.mode !== "edgeFlange") return;
    this.sheetEdgePicked = null;
    this.clearEdgeHighlight();
    this.removePreview();
    this.mode = "select";
    this.canvas.style.cursor = "default";
    this.emit();
  }

  confirmEdgeFlange() {
    if (this.mode !== "edgeFlange" || !this.sheetPart || this.sheetEdgePicked == null) {
      this.msg("先点选一条高亮边线");
      return;
    }
    const edge = this.sheetEdges[this.sheetEdgePicked];
    if (!edge) return;
    this.sheetFlangeCount++;
    const spec: SheetFlangeSpec = {
      id: this.nextFeatureId,
      name: `边线法兰${this.sheetFlangeCount}`,
      parentId: edge.regionId,
      edgeIndex: edge.edgeIndex,
      length: this.sheetFlangeLength,
      reverse: this.sheetFlangeReverse,
      angleDeg: this.sheetBendAngle,
      radius: this.sheetInnerRadius,
    };
    this.sheetPart.flanges.push(spec);
    this.ensureSheetHistory();
    const parentHist = this.sheetPart.history!.find((f) => f.regions?.includes(edge.regionId))
      ?? this.sheetPart.history!.find((f) => f.type === "baseFlange");
    this.sheetPart.history!.push({
      id: spec.id,
      name: spec.name,
      type: "edgeFlange",
      regions: [spec.id],
      dependsOn: parentHist ? [parentHist.id] : [1],
    });
    this.rebuildSheetSolid();
    this.syncSheetFeatureTree();
    this.exitEdgeFlange();
    this.msg(`${spec.name} 已生成`);
    appendFeudal3dLog(
      "ok",
      `${spec.name} 已生成`,
      `长度 ${r1(spec.length)} · 折弯 ${r1(spec.angleDeg)}° · 内半径 ${r1(spec.radius)}`,
    );
    this.emit();
  }

  exportDocument(): Feudal3dDocument {
    const part = this.sheetPart;
    return {
      v: 1,
      savedAt: Date.now(),
      workspace: this.workspace,
      ...(this.partName ? { partName: this.partName } : {}),
      thickness: this.sheetThickness,
      kFactor: this.sheetKFactor,
      bendAngle: this.sheetBendAngle,
      flangeLength: this.sheetFlangeLength,
      innerRadius: this.sheetInnerRadius,
      sheetFlat: this.sheetFlat,
      dir: this.dir,
      sheet: part
        ? {
            contour: part.contour.map((p) => [p.x, p.y]),
            holes: part.holes,
            history: part.history,
            plane: {
              origin: [part.plane.origin.x, part.plane.origin.y, part.plane.origin.z],
              x: [part.plane.x.x, part.plane.x.y, part.plane.x.z],
              y: [part.plane.y.x, part.plane.y.y, part.plane.y.z],
              n: [part.plane.n.x, part.plane.n.y, part.plane.n.z],
            },
            dir: part.dir,
            thickness: part.thickness,
            kFactor: part.kFactor,
            flanges: part.flanges.map((f) => ({ ...f })),
          }
        : null,
      solid: this.exportSolidDoc(),
    };
  }

  /** solid 工作区特征树序列化；钣金态 / native 零件编辑态返回 null（各自另有存储） */
  private exportSolidDoc(): Feudal3dSolidDoc | null {
    if (this.workspace !== "solid" || this.nativeGroup) return null;
    const filletList = (fs: FilletSpec[]): { cornerIndex: number; radius: number }[] =>
      fs.map((f) => ({ cornerIndex: f.cornerIndex, radius: f.radius }));
    const vec2List = (pts: THREE.Vector2[] | null | undefined): [number, number][] | null =>
      pts && pts.length ? pts.map((p) => [p.x, p.y]) : null;
    const prismDoc = (p: Prism | undefined) =>
      p
        ? {
            origin: [p.origin.x, p.origin.y, p.origin.z] as [number, number, number],
            xAxis: [p.xAxis.x, p.xAxis.y, p.xAxis.z] as [number, number, number],
            yAxis: [p.yAxis.x, p.yAxis.y, p.yAxis.z] as [number, number, number],
            zAxis: [p.zAxis.x, p.zAxis.y, p.zAxis.z] as [number, number, number],
            depth: p.depth,
          }
        : null;
    const features: Feudal3dSolidFeatureDoc[] = [];
    for (const f of this.features) {
      if (f.sheetFeature || f.sheetFlange) continue;
      if (f.type === "fillet") {
        if (f.hostId === undefined || f.cornerIndex === undefined) continue;
        features.push({
          type: "fillet",
          id: f.id,
          name: f.name,
          hostId: f.hostId,
          cornerIndex: f.cornerIndex,
          radius: f.radius ?? 0,
        });
        continue;
      }
      const prism = prismDoc(f.prism);
      if (!prism) continue;
      const fillets = filletList(f.fillets ?? []);
      if (f.type === "box") {
        features.push({
          type: "box",
          id: f.id,
          name: f.name,
          size: f.size ? [f.size.x, f.size.y, f.size.z] : [0, 0, 0],
          prism,
          contourBase: vec2List(f.contourBase) ?? [],
          fillets,
        });
      } else if (f.type === "extrude") {
        features.push({
          type: "extrude",
          id: f.id,
          name: f.name,
          depth: f.depth ?? 0,
          dir: f.dir ?? 1,
          prism,
          contourBase: vec2List(f.contourBase) ?? [],
          contourInner: vec2List(f.contourInner),
          sketchLoops: f.sketchLoops?.length ? f.sketchLoops.map((l) => vec2List(l) ?? []) : null,
          ...(f.wall !== undefined ? { wall: f.wall } : {}),
          sketchOn: f.sketchOn
            ? {
                hostName: f.sketchOn.hostName,
                plane: {
                  origin: [f.sketchOn.plane.origin.x, f.sketchOn.plane.origin.y, f.sketchOn.plane.origin.z] as [number, number, number],
                  xAxis: [f.sketchOn.plane.xAxis.x, f.sketchOn.plane.xAxis.y, f.sketchOn.plane.xAxis.z] as [number, number, number],
                  yAxis: [f.sketchOn.plane.yAxis.x, f.sketchOn.plane.yAxis.y, f.sketchOn.plane.yAxis.z] as [number, number, number],
                  normal: [f.sketchOn.plane.normal.x, f.sketchOn.plane.normal.y, f.sketchOn.plane.normal.z] as [number, number, number],
                },
                faceBBox: {
                  min: [f.sketchOn.faceBBox.min.x, f.sketchOn.faceBBox.min.y, f.sketchOn.faceBBox.min.z] as [number, number, number],
                  max: [f.sketchOn.faceBBox.max.x, f.sketchOn.faceBBox.max.y, f.sketchOn.faceBBox.max.z] as [number, number, number],
                },
              }
            : null,
          sketchPrim: f.sketchPrim ? { ...f.sketchPrim } : null,
          sketchPolygon: vec2List(f.sketchPolygon),
          fillets,
        });
      } else if (f.type === "cutExtrude") {
        if (f.hostId === undefined || !f.sketchLoops?.length) continue;
        features.push({
          type: "cutExtrude",
          id: f.id,
          name: f.name,
          hostId: f.hostId,
          depth: f.depth ?? 0,
          prism,
          sketchLoops: f.sketchLoops.map((l) => vec2List(l) ?? []),
          sketchOn: f.sketchOn
            ? {
                hostName: f.sketchOn.hostName,
                plane: {
                  origin: [f.sketchOn.plane.origin.x, f.sketchOn.plane.origin.y, f.sketchOn.plane.origin.z] as [number, number, number],
                  xAxis: [f.sketchOn.plane.xAxis.x, f.sketchOn.plane.xAxis.y, f.sketchOn.plane.xAxis.z] as [number, number, number],
                  yAxis: [f.sketchOn.plane.yAxis.x, f.sketchOn.plane.yAxis.y, f.sketchOn.plane.yAxis.z] as [number, number, number],
                  normal: [f.sketchOn.plane.normal.x, f.sketchOn.plane.normal.y, f.sketchOn.plane.normal.z] as [number, number, number],
                },
                faceBBox: {
                  min: [f.sketchOn.faceBBox.min.x, f.sketchOn.faceBBox.min.y, f.sketchOn.faceBBox.min.z] as [number, number, number],
                  max: [f.sketchOn.faceBBox.max.x, f.sketchOn.faceBBox.max.y, f.sketchOn.faceBBox.max.z] as [number, number, number],
                },
              }
            : null,
        });
      }
    }
    return { extrudeCount: this.extrudeCount, features };
  }

  applyDocument(doc: Feudal3dDocument, note = "已载入上次模型") {
    this.clearSketchUndo();
    if (doc.workspace === "sheet") {
      if (this.workspace !== "sheet") this.setWorkspace("sheet");
      else this.resetAll();
    } else if (this.workspace !== "solid") {
      this.setWorkspace("solid");
    }
    this.sheetThickness = clampSize(doc.thickness);
    this.sheetKFactor = THREE.MathUtils.clamp(doc.kFactor, 0.1, 1);
    this.sheetBendAngle = THREE.MathUtils.clamp(doc.bendAngle, 1, 179);
    this.sheetFlangeLength = clampSize(doc.flangeLength);
    this.sheetInnerRadius = THREE.MathUtils.clamp(doc.innerRadius, 0.2, 200);
    this.sheetFlat = Boolean(doc.sheetFlat);
    this.dir = doc.dir === -1 ? -1 : 1;
    if (this.workspace === "sheet") this.depth = this.sheetThickness;
    this.partName = typeof doc.partName === "string" ? doc.partName.trim() : "";
    const src = doc.sheet;
    if (this.workspace === "sheet" && src && src.contour.length >= 3) {
      this.installSheetPart(src);
      this.fitView();
      this.msg(note);
      appendFeudal3dLog("ok", note, `法兰 ${src.flanges.length} 条 · 板厚 ${r1(src.thickness)} mm`);
    } else if (this.workspace === "solid" && doc.solid?.features.length) {
      this.installSolidDoc(doc.solid);
      this.fitView();
      this.msg(note);
      appendFeudal3dLog("ok", note, `特征 ${doc.solid.features.length} 条`);
    }
    this.emit();
  }

  /** 按 solid 文档重建特征树（自动缓存恢复）：清空后按序重放几何与圆角 */
  private installSolidDoc(doc: Feudal3dSolidDoc) {
    if (this.nativeGroup) return;
    this.backToSelectHard();
    while (this.solids.length > 0) {
      const last = this.solids.pop()!;
      this.disposeSolid(last);
      this.scene.remove(last.mesh);
    }
    this.features = [];
    this.extrudeCount = 0;
    this.filletCount = 0;
    this.cutCount = 0;
    this.clearPendingSketch();
    this.selected = null;
    this.hover = null;
    for (const fd of doc.features) {
      if (fd.type === "fillet") {
        const host = this.features.find((f) => f.id === fd.hostId);
        if (!host || fd.cornerIndex < 0) continue;
        const spec = this.filletSpecForPick(host, fd.cornerIndex, fd.radius);
        if ("error" in spec) continue;
        const prevFillets = (host.fillets ?? []).map((f) => ({ ...f }));
        host.fillets = nextFilletsOf(host, spec.cornerIndex, spec.radius);
        this.features.push({
          id: fd.id,
          name: fd.name,
          type: "fillet",
          solid: host.solid,
          bbox: this.solidBBox(host.solid),
          hostId: host.id,
          cornerIndex: fd.cornerIndex,
          radius: fd.radius,
          prevFillets,
        });
        this.filletCount++;
        continue;
      }
      if (fd.type === "cutExtrude") {
        const host = this.features.find((f) => f.id === fd.hostId);
        if (!host || !fd.sketchLoops.length) continue;
        const rec: FeatureRecord = {
          id: fd.id,
          name: fd.name,
          type: "cutExtrude",
          solid: host.solid,
          bbox: this.solidBBox(host.solid),
          hostId: fd.hostId,
          prism: {
            origin: new THREE.Vector3(...fd.prism.origin),
            xAxis: new THREE.Vector3(...fd.prism.xAxis),
            yAxis: new THREE.Vector3(...fd.prism.yAxis),
            zAxis: new THREE.Vector3(...fd.prism.zAxis),
            depth: fd.prism.depth,
          },
          contourBase: fd.sketchLoops[0].map(([x, y]) => new THREE.Vector2(x, y)),
          sketchLoops: fd.sketchLoops.map((l) => l.map(([x, y]) => new THREE.Vector2(x, y))),
          sketchOn: fd.sketchOn
            ? {
                hostName: fd.sketchOn.hostName,
                plane: {
                  origin: new THREE.Vector3(...fd.sketchOn.plane.origin),
                  xAxis: new THREE.Vector3(...fd.sketchOn.plane.xAxis),
                  yAxis: new THREE.Vector3(...fd.sketchOn.plane.yAxis),
                  normal: new THREE.Vector3(...fd.sketchOn.plane.normal),
                  plane: new THREE.Plane().setFromNormalAndCoplanarPoint(
                    new THREE.Vector3(...fd.sketchOn.plane.normal),
                    new THREE.Vector3(...fd.sketchOn.plane.origin),
                  ),
                },
                faceBBox: {
                  min: new THREE.Vector3(...fd.sketchOn.faceBBox.min),
                  max: new THREE.Vector3(...fd.sketchOn.faceBBox.max),
                },
              }
            : undefined,
          sketchPrim: null,
          sketchPolygon: fd.sketchLoops[0].map(([x, y]) => new THREE.Vector2(x, y)),
          depth: fd.depth,
          dir: -1,
        };
        this.features.push(rec);
        this.cutCount++;
        continue;
      }
      const prism: Prism = {
        origin: new THREE.Vector3(...fd.prism.origin),
        xAxis: new THREE.Vector3(...fd.prism.xAxis),
        yAxis: new THREE.Vector3(...fd.prism.yAxis),
        zAxis: new THREE.Vector3(...fd.prism.zAxis),
        depth: fd.prism.depth,
      };
      const contourBase = fd.contourBase.map(([x, y]) => new THREE.Vector2(x, y));
      if (contourBase.length < 3) continue;
      const rec: FeatureRecord =
        fd.type === "box"
          ? {
              id: fd.id,
              name: fd.name,
              type: "box",
              solid: null as unknown as Solid,
              bbox: { min: new THREE.Vector3(), max: new THREE.Vector3() },
              size: new THREE.Vector3(...fd.size),
              prism,
              contourBase,
              fillets: fd.fillets.map((f) => ({ ...f })),
            }
          : {
              id: fd.id,
              name: fd.name,
              type: "extrude",
              solid: null as unknown as Solid,
              bbox: { min: new THREE.Vector3(), max: new THREE.Vector3() },
              prism,
              contourBase,
              contourInner: fd.contourInner?.length ? fd.contourInner.map(([x, y]) => new THREE.Vector2(x, y)) : null,
              sketchLoops: fd.sketchLoops?.length ? fd.sketchLoops.map((l) => l.map(([x, y]) => new THREE.Vector2(x, y))) : null,
              ...(fd.wall !== undefined ? { wall: fd.wall } : {}),
              fillets: fd.fillets.map((f) => ({ ...f })),
              sketchOn: fd.sketchOn
                ? {
                    hostName: fd.sketchOn.hostName,
                    plane: {
                      origin: new THREE.Vector3(...fd.sketchOn.plane.origin),
                      xAxis: new THREE.Vector3(...fd.sketchOn.plane.xAxis),
                      yAxis: new THREE.Vector3(...fd.sketchOn.plane.yAxis),
                      normal: new THREE.Vector3(...fd.sketchOn.plane.normal),
                      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(
                        new THREE.Vector3(...fd.sketchOn.plane.normal),
                        new THREE.Vector3(...fd.sketchOn.plane.origin),
                      ),
                    },
                    faceBBox: {
                      min: new THREE.Vector3(...fd.sketchOn.faceBBox.min),
                      max: new THREE.Vector3(...fd.sketchOn.faceBBox.max),
                    },
                  }
                : undefined,
              sketchPrim: fd.sketchPrim ? ({ ...fd.sketchPrim } as FeatureRecord["sketchPrim"]) : null,
              sketchPolygon: fd.sketchPolygon?.length ? fd.sketchPolygon.map(([x, y]) => new THREE.Vector2(x, y)) : null,
              depth: fd.depth,
              dir: fd.dir,
            };
      const built = this.hostPrismGeometry(rec);
      const geo = "geo" in built ? built.geo : extrudePrismGeometry(rec.contourBase!, rec.prism!);
      const solid = this.addSolid(geo);
      rec.solid = solid;
      rec.bbox = this.solidBBox(solid);
      this.features.push(rec);
      if (fd.type === "extrude") this.extrudeCount++;
    }
    this.extrudeCount = Math.max(this.extrudeCount, doc.extrudeCount || 0);
    this.nextFeatureId = Math.max(1, ...this.features.map((f) => f.id)) + 1;
    this.selectedFeatureId = null;
    this.refreshFeatureHighlight();
    this.updateDims();
    this.featureVersion++;
    // 序列化时只存切除参数：全部基体装完后按宿主分组补切（manifold 主线程惰性加载，异步）
    const cutSolids = new Set(
      this.features.filter((f) => f.type === "cutExtrude").map((f) => f.solid),
    );
    for (const solid of cutSolids) void this.replayCutsOnSolid(solid);
  }

  /** Agent/演示：矩形基体法兰 + 一条 90° 边线法兰 */
  loadSheetDemo() {
    this.applyDocument(FEUDAL3D_DEMO_DOCUMENT, "演示：80×50 基体法兰 + 边线法兰 30mm / 90° / R2");
  }

  private installSheetPart(src: NonNullable<Feudal3dDocument["sheet"]>) {
    const contour = src.contour.map((p) => new THREE.Vector2(Number(p[0]) || 0, Number(p[1]) || 0));
    const v3 = (a: number[]) =>
      new THREE.Vector3(Number(a[0]) || 0, Number(a[1]) || 0, Number(a[2]) || 0);
    const flanges: SheetFlangeSpec[] = src.flanges.map((f, i) => ({
      ...f,
      id: Number.isFinite(f.id) ? f.id : i + 2,
      name: f.name || `边线法兰${i + 1}`,
      parentId: Number.isFinite(f.parentId) ? f.parentId : 0,
      edgeIndex: Number.isFinite(f.edgeIndex) ? f.edgeIndex : 0,
      length: clampSize(f.length),
      angleDeg: THREE.MathUtils.clamp(f.angleDeg, 1, 179),
      reverse: f.reverse === true,
      radius: THREE.MathUtils.clamp(f.radius, 0.2, 200),
    }));
    this.sheetPart = {
      thickness: clampSize(src.thickness),
      holes: src.holes,
      history: structuredClone(src.history),
      kFactor: THREE.MathUtils.clamp(src.kFactor, 0.1, 1),
      contour,
      plane: {
        origin: v3(src.plane.origin),
        x: v3(src.plane.x).normalize(),
        y: v3(src.plane.y).normalize(),
        n: v3(src.plane.n).normalize(),
      },
      dir: src.dir === -1 ? -1 : 1,
      flanges,
    };
    const built = this.sheetMeshOf(this.sheetPart);
    const solid = this.addSolid(built.geometry);
    this.sheetSolid = solid;
    this.sheetEdges = built.edges;
    this.syncSheetFeatureTree();
    this.mode = "select";
  }

  private syncSheetFeatureTree() {
    const part = this.sheetPart;
    const solid = this.sheetSolid;
    if (!part || !solid) return;
    const flanges = part.flanges;
    this.sheetFlangeCount = flanges.length;
    this.features = this.features.filter((f) => f.solid !== solid);
    const origin = part.plane.origin.clone();
    const xAxis = part.plane.x.clone();
    const yAxis = part.plane.y.clone();
    const normal = part.plane.n.clone();
    const plane: SketchPlane = {
      origin,
      xAxis,
      yAxis,
      normal,
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin),
    };
    const xs = part.contour.map((p) => p.x);
    const ys = part.contour.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    const previous: FeatureRecord[] = [{
      id: 1,
      name: "基体法兰1",
      type: "baseFlange",
      solid,
      bbox: this.solidBBox(solid),
      contourBase: part.contour.map((p) => p.clone()),
      sketchOn: { hostName: "上视基准面", plane, faceBBox: this.solidBBox(solid) },
      sketchPrim: { kind: "rect", cx, cy, w, h },
      sketchPolygon: null,
      depth: part.thickness,
      dir: part.dir,
    }];
    for (const flange of flanges) {
      previous.push({
        id: flange.id,
        name: flange.name,
        type: "edgeFlange",
        solid,
        bbox: this.solidBBox(solid),
        hostId: 1,
        sheetFlange: flange,
      });
    }
    if (part.history?.length) {
      for (const source of part.history) {
        const region = source.regions?.[0];
        const existing = previous.find((f) => f.id === (region === 0 ? 1 : region));
        const sourceFlange = flanges.find((f) => f.id === region);
        const parentRegion = sourceFlange?.parentId;
        const hostId = source.type === "fillet" ? source.dependsOn?.[0] : (parentRegion === 0 ? 1 : part.history.find((f) => f.regions?.includes(parentRegion ?? -1))?.id);
        this.features.push({
          ...existing,
          id: source.id,
          name: source.name,
          type: source.type,
          solid,
          bbox: this.solidBBox(solid),
          sheetFeature: source,
          hostId,
          sheetFlange: source.type === "edgeFlange" ? flanges.find((f) => f.id === region) : undefined,
        });
      }
    } else {
      this.features.push(...previous);
    }
    this.nextFeatureId = Math.max(1, ...this.features.map((f) => f.id), ...flanges.map((f) => f.id)) + 1;
    this.updateSheetFeatureBounds();
    this.featureVersion++;
  }

  private sheetMeshOf(part: SheetPart) {
    return this.sheetFlat ? { geometry: buildSheetFlatGeometry(part), edges: [] as SheetPickEdge[] } : buildSheetGeometry(part);
  }

  private rebuildSheetSolid() {
    if (!this.sheetPart || !this.sheetSolid) return;
    const built = this.sheetMeshOf(this.sheetPart);
    if (this.hover?.solid === this.sheetSolid) this.hover = null;
    if (this.selected?.solid === this.sheetSolid) this.selected = null;
    this.applySolidGeometry(this.sheetSolid, built.geometry);
    this.sheetEdges = built.edges;
    for (const f of this.features) if (f.solid === this.sheetSolid) f.bbox = this.solidBBox(this.sheetSolid);
    this.updateSheetFeatureBounds();
    this.refreshFeatureHighlight();
    this.featureVersion++;
  }

  private rebuildSheetFlangePreview() {
    this.removePreview();
    if (!this.sheetPart || this.sheetEdgePicked == null) return;
    const edge = this.sheetEdges[this.sheetEdgePicked];
    if (!edge) return;
    const preview: SheetPart = {
      ...this.sheetPart,
      flanges: [
        ...this.sheetPart.flanges,
        {
          id: -1,
          name: "预览",
          parentId: edge.regionId,
          edgeIndex: edge.edgeIndex,
          length: this.sheetFlangeLength,
          reverse: this.sheetFlangeReverse,
          angleDeg: this.sheetBendAngle,
          radius: this.sheetInnerRadius,
        },
      ],
    };
    const mesh = new THREE.Mesh(
      buildSheetGeometry(preview).geometry,
      new THREE.MeshStandardMaterial({
        color: COLOR_PREVIEW,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.renderOrder = 5;
    this.previewMesh = mesh;
    this.scene.add(mesh);
  }

  private refreshSheetEdgeHighlight() {
    this.clearEdgeHighlight();
    const picked = this.sheetEdgePicked;
    const build = (idxs: number[], color: string) => {
      if (idxs.length === 0) return;
      const pts: THREE.Vector3[] = [];
      for (const i of idxs) {
        const e = this.sheetEdges[i];
        if (!e) continue;
        pts.push(e.a.clone(), e.b.clone());
      }
      const line = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }),
      );
      line.renderOrder = 18;
      this.edgeHiGroup.add(line);
    };
    build(this.sheetEdges.map((_, i) => i).filter((i) => i !== picked), "#0ea5e9");
    if (picked != null) build([picked], "#f59e0b");
    this.edgeHiGroup.visible = true;
  }

  private pickSheetEdgeAt(e: { clientX: number; clientY: number }) {
    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    let best = -1;
    let bestD = 24;
    this.sheetEdges.forEach((edge, i) => {
      const sa = this.screenPosOf(edge.a);
      const sb = this.screenPosOf(edge.b);
      if (!sa || !sb) return;
      const d = distPtToSeg(px, py, sa.x, sa.y, sb.x, sb.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) {
      // 边线太细难点：点在钣金面上时，吸附到离命中点最近的一条边线
      this.raycaster.setFromCamera(this.ndc(e), this.viewCam);
      const hit = this.raycaster.intersectObjects(this.solids.map((s) => s.mesh), false)[0];
      if (hit) {
        const p = hit.point;
        let bestD3 = Math.max(this.sheetThickness * 4, 8);
        this.sheetEdges.forEach((edge, i) => {
          const ab = edge.b.clone().sub(edge.a);
          const t = THREE.MathUtils.clamp(p.clone().sub(edge.a).dot(ab) / Math.max(ab.lengthSq(), 1e-9), 0, 1);
          const d = p.distanceTo(edge.a.clone().addScaledVector(ab, t));
          // 不允许从面中央跨很远吸到背面/相邻法兰边；超过局部吸附范围就保持未选中。
          if (d < bestD3) {
            bestD3 = d;
            best = i;
          }
        });
      }
    }
    if (best < 0) return;
    this.sheetEdgePicked = best;
    this.refreshSheetEdgeHighlight();
    this.rebuildSheetFlangePreview();
    this.emit();
  }

  private clearModelBodies() {
    while (this.solids.length > 0) {
      const last = this.solids.pop()!;
      this.disposeSolid(last);
      this.scene.remove(last.mesh);
    }
    this.features = [];
    this.extrudeCount = 0;
    this.filletCount = 0;
    this.cutCount = 0;
    this.selectedFeatureId = null;
    this.selected = null;
    this.hover = null;
    this.featureVersion++;
  }

  setDir(dir: 1 | -1) {
    if (dir === this.dir) return;
    this.dir = dir;
    if (this.mode === "extrude" || this.mode === "baseFlange") this.rebuildPreview();
    this.emit();
  }

  /** 方管工具壁厚（拖新管/改当前草图共用）；当前图元是方管时实时生效 */
  setTubeWall(v: number) {
    const wall = clampSize(Number.isFinite(v) ? v : this.tubeWall);
    if (wall === this.tubeWall && this.prim?.kind !== "tube") return;
    this.tubeWall = wall;
    if (this.prim?.kind === "tube") {
      this.pushSketchUndo();
      this.prim = { ...this.prim, wall };
      this.updateDims();
      this.updateSketchObjects();
      if (this.mode === "extrude" || this.mode === "baseFlange") this.rebuildPreview();
    }
    this.emit();
  }

  setSprocketTeeth(v: number) {
    const teeth = Math.round(THREE.MathUtils.clamp(Number.isFinite(v) ? v : this.sprocketTeeth, 6, 120));
    if (teeth === this.sprocketTeeth && this.prim?.kind !== "sprocket") return;
    this.sprocketTeeth = teeth;
    if (this.prim?.kind === "sprocket") {
      this.pushSketchUndo();
      this.prim = { ...this.prim, teeth };
      this.updateDims();
      this.updateSketchObjects();
      if (this.mode === "extrude" || this.mode === "baseFlange") this.rebuildPreview();
    }
    this.emit();
  }
  confirmExtrude() {
    if (this.mode !== "extrude" || !this.sketch) return;
    this.clearSketchUndo();
    const c = this.contour;
    if (c.length < 3) return;
    const prim = this.prim;
    if (prim && prim.kind === "tube" && (prim.w - 2 * prim.wall < 1 || prim.h - 2 * prim.wall < 1)) {
      this.msg("壁厚太大：内腔两边至少留 1mm，改小壁厚或画大外框");
      return;
    }
    const inner = prim ? primInnerPoints(prim) : null;
    const zAxis = this.sketch.normal.clone().multiplyScalar(this.dir);
    const origin = this.sketch.origin.clone().addScaledVector(zAxis, -PRISM_EMBED);
    const prism: Prism = {
      origin,
      xAxis: this.sketch.xAxis.clone(),
      yAxis: this.sketch.yAxis.clone(),
      zAxis,
      depth: this.depth + PRISM_EMBED,
    };
    // 方管默认带内外圆角：内角 R1（可在倒圆角面板改），外角 = R内 + 壁厚，转角壁厚均匀；
    // 截面放不下时（边长/内腔过小）不带圆角
    let defaultFillets: FilletSpec[] = [];
    let outerPts = c;
    let innerPts = inner;
    if (prim && prim.kind === "tube") {
      const innerR = 1;
      const outerR = innerR + prim.wall;
      if (
        Math.min(prim.w, prim.h) / 2 > outerR &&
        Math.min(prim.w, prim.h) - 2 * prim.wall > 2 * innerR + 0.05
      ) {
        defaultFillets = [0, 1, 2, 3].map((cornerIndex) => ({ cornerIndex, radius: outerR }));
        const ro = roundedContour(c, defaultFillets);
        if ("error" in ro) {
          defaultFillets = [];
        } else {
          outerPts = ro.pts;
          if (inner) {
            const ri = roundedContour(inner, innerFilletsOf(defaultFillets, prim.wall, c.length));
            if (!("error" in ri)) innerPts = ri.pts;
          }
        }
      }
    }
    const loops = this.sketchExtrudeLoops();
    const multi = loops.length > 1 && !(prim && !this.sketchHasExtraChains());
    if(this.nativeGroup&&this.nativeCommit){
      if(this.nativeTarget===null&&this.dir!==1){this.msg("空零件或基准面草图请先向外拉伸生成基体");return;}
      const profileLoops = (multi ? loops : [outerPts, ...(innerPts ? [innerPts] : [])]).map((l) => l.map((p) => [p.x, p.y * this.dir]));
      const operation:NativeOperation={id:this.nativeEditing??crypto.randomUUID(),name:this.dir===1?"草图凸台":"草图切除",type:this.dir===1?"addSketch":"cutSketch",origin:this.sketch.origin.clone().addScaledVector(zAxis,-.01).toArray(),axis:zAxis.toArray(),depth:this.depth+.01,diameter:0,width:0,height:0,sketchPrim:!multi&&this.prim?{...this.prim,cy:this.prim.cy*this.dir}:undefined,profile:{x:this.sketch.xAxis.toArray(),y:this.sketch.yAxis.clone().multiplyScalar(this.dir).toArray(),loops:profileLoops}};
      if(this.nativeTarget!==null&&this.nativeEditing){operation.origin=this.sketch.origin.toArray();operation.depth=this.depth;if(!multi)operation.profile!.loops.push(...this.nativeInnerLoops);const prior=this.nativeBodies[this.nativeTarget].operations?.find(o=>o.id===this.nativeEditing);if(prior){operation.type=prior.type;operation.name=prior.name;}}
      this.nativeCommit(this.nativeTarget??-1,operation);this.backToSelectHard();this.emit();return;
    }
    const geo = !multi && prim?.kind === "sprocket"
      ? sprocketGeometry({ origin: prism.origin.toArray(), x: prism.xAxis.toArray(), y: prism.yAxis.toArray(), axis: prism.zAxis.toArray(), depth: prism.depth, teeth: prim.teeth, chamfer: prim.chamfer, tipR: prim.r, cx: prim.cx, cy: prim.cy })
      : multi
        ? bodyGeometry({ type: "extrusion", name: "拉伸", origin: prism.origin.toArray(), x: prism.xAxis.toArray(), y: prism.yAxis.toArray(), axis: prism.zAxis.toArray(), depth: prism.depth, loops: loops.map((l) => l.map((p) => [p.x, p.y])) })
        : extrudePrismGeometry(outerPts, prism, innerPts);
    const newSolid = this.addSolid(geo);
    // 登记拉伸特征（参数 + 包围盒），供特征树 / AI 代码视图 / 倒圆角重建
    this.extrudeCount++;
    const faceBBox = this.sketchFaceBBox ?? this.solidBBox(newSolid);
    const featName = `拉伸${this.extrudeCount}`;
    this.features.push({
      id: this.nextFeatureId++,
      name: featName,
      type: "extrude",
      solid: newSolid,
      bbox: this.solidBBox(newSolid),
      prism,
      contourBase: (multi ? loops[0] : c).map((v) => v.clone()),
      contourInner: !multi && inner ? inner.map((v) => v.clone()) : null,
      sketchLoops: multi ? loops.map((l) => l.map((v) => v.clone())) : null,
      wall: !multi && prim && prim.kind === "tube" ? prim.wall : undefined,
      fillets: defaultFillets,
      sketchOn: {
        hostName: this.sketchHostName,
        plane: {
          origin: this.sketch.origin.clone(),
          xAxis: this.sketch.xAxis.clone(),
          yAxis: this.sketch.yAxis.clone(),
          normal: this.sketch.normal.clone(),
          plane: this.sketch.plane.clone(),
        },
        faceBBox,
      },
      sketchPrim: !multi && this.prim ? { ...this.prim } : null,
      sketchPolygon: !multi && this.prim ? null : (multi ? loops[0] : this.contour).map((v) => v.clone()),
      depth: this.depth,
      dir: this.dir,
    });
    this.featureVersion++;
    this.removePreview();
    this.polygon = [];
    this.extraPolys = [];
    this.polygonClosed = false;
    this.extraClosed = [];
    this.selectedSketchSegs = [];
    this.prim = null;
    this.sketch = null;
    this.sketchFaceRect = null;
    window.localStorage.removeItem(SKETCH_AUTOSAVE_KEY);
    this.mode = "select";
    this.preSketchCam = null;
    const sel = this.selected;
    this.selected = null;
    if (sel) this.repaint(sel.solid);
    if (this.selectedPlaneIdx !== null) {
      const pi = this.selectedPlaneIdx;
      this.selectedPlaneIdx = null;
      this.repaintPlane(pi);
    }
    this.updateDims();
    this.updateSketchObjects();
    this.msg("已生成实体，可继续选面或撤销");
    appendFeudal3dLog(
      "ok",
      `${featName} 已生成`,
      `画于 ${this.sketchHostName || "草图面"} · 深度 ${r1(this.depth)} mm · ${this.dir === 1 ? "向外" : "向内"}`,
    );
    this.emit();
  }

  /** 重建初始基座（构造时与「重置模型」在模型被清空后调用） */
  private createBaseSolid() {
    const basePrism: Prism = {
      origin: new THREE.Vector3(0, 0, 0),
      xAxis: new THREE.Vector3(1, 0, 0),
      yAxis: new THREE.Vector3(0, 0, -1),
      zAxis: new THREE.Vector3(0, 1, 0),
      depth: BASE_BOX.h,
    };
    const baseContour = [
      new THREE.Vector2(-BASE_BOX.w / 2, -BASE_BOX.d / 2),
      new THREE.Vector2(BASE_BOX.w / 2, -BASE_BOX.d / 2),
      new THREE.Vector2(BASE_BOX.w / 2, BASE_BOX.d / 2),
      new THREE.Vector2(-BASE_BOX.w / 2, BASE_BOX.d / 2),
    ];
    const baseSolid = this.addSolid(extrudePrismGeometry(baseContour, basePrism));
    this.features.push({
      id: this.nextFeatureId++,
      name: "基体1",
      type: "box",
      solid: baseSolid,
      bbox: this.solidBBox(baseSolid),
      size: new THREE.Vector3(BASE_BOX.w, BASE_BOX.h, BASE_BOX.d),
      prism: basePrism,
      contourBase: baseContour,
      fillets: [],
    });
    this.featureVersion++;
  }

  /** 撤销最近一次操作（圆角 → 恢复宿主几何；拉伸 → 删除实体） */
  undo() {
    if (this.mode !== "select") return;
    this.clearSketchUndo();
    const last = this.features[this.features.length - 1];
    if (last && last.type === "edgeFlange" && this.sheetPart) {
      this.sheetPart.flanges = this.sheetPart.flanges.filter((x) => x.id !== last.id);
      this.features.pop();
      if (this.selectedFeatureId === last.id) this.selectedFeatureId = null;
      this.rebuildSheetSolid();
      this.refreshFeatureHighlight();
      this.msg("已撤销边线法兰");
      appendFeudal3dLog("info", `撤销 ${last.name}`, "钣金按剩余法兰重建");
      this.emit();
      return;
    }
    if (last && last.type === "baseFlange") {
      this.deleteFeature(last.id);
      return;
    }
    if (last && last.type === "cutExtrude") {
      this.features.pop();
      if (this.selectedFeatureId === last.id) this.selectedFeatureId = null;
      const host = this.features.find((f) => f.id === last.hostId);
      if (host) {
        if (this.hover?.solid === host.solid) this.hover = null;
        this.rebuildPrismSolid(host);
        for (const f of this.features) if (f.solid === host.solid) f.bbox = this.solidBBox(host.solid);
      }
      this.refreshFeatureHighlight();
      this.updateDims();
      this.featureVersion++;
      this.msg("已撤销切除");
      appendFeudal3dLog("info", `撤销 ${last.name}`, "宿主按剩余切除重建");
      this.emit();
      return;
    }
    if (last && last.type === "fillet") {
      const host = this.features.find((f) => f.id === last.hostId);
      if (host && host.prism && host.contourBase) {
        if (this.hover?.solid === host.solid) this.hover = null;
        host.fillets = last.prevFillets ?? [];
        this.rebuildPrismSolid(host);
        for (const f of this.features) if (f.solid === host.solid) f.bbox = this.solidBBox(host.solid);
      }
      this.features.pop();
      if (this.selectedFeatureId === last.id) this.selectedFeatureId = null;
      this.refreshFeatureHighlight();
      this.updateDims();
      this.featureVersion++;
      this.msg("已撤销圆角");
      appendFeudal3dLog(
        "info",
        `撤销 ${last.name}`,
        `宿主 ${this.features.find((f) => f.id === last.hostId)?.name ?? ""} 的圆角已恢复`,
      );
      this.emit();
      return;
    }
    if (this.solids.length === 0) {
      this.msg("模型里已经没有实体了");
      return;
    }
    const lastSolid = this.solids.pop()!;
    const fi = this.features.findIndex((f) => f.solid === lastSolid);
    const undoneName = fi >= 0 ? this.features[fi].name : "实体";
    if (fi >= 0) {
      if (this.selectedFeatureId === this.features[fi].id) this.selectedFeatureId = null;
      this.features.splice(fi, 1);
    }
    if (this.pendingSketch?.hostSolid === lastSolid) this.clearPendingSketch();
    this.refreshFeatureHighlight();
    this.updateDims();
    this.featureVersion++;
    if (this.selected?.solid === lastSolid) this.selected = null;
    if (this.hover?.solid === lastSolid) this.hover = null;
    this.disposeSolid(lastSolid);
    this.scene.remove(lastSolid.mesh);
    this.msg("已撤销上一个实体");
    appendFeudal3dLog("info", `撤销 ${undoneName}`, "实体已从模型移除");
    this.emit();
  }

  /** 重置模型：清掉全部实体与特征，重建初始基座 */
  resetAll() {
    this.backToSelectHard();
    this.clearSketchUndo();
    this.clearPendingSketch();
    while (this.solids.length > 0) {
      const last = this.solids.pop()!;
      this.disposeSolid(last);
      this.scene.remove(last.mesh);
    }
    this.features = [];
    this.extrudeCount = 0;
    this.filletCount = 0;
    this.sheetPart = null;
    this.sheetSolid = null;
    this.sheetEdges = [];
    this.sheetFlangeCount = 0;
    this.partName = "";
    if (this.workspace !== "sheet") this.createBaseSolid();
    this.selectedFeatureId = null;
    this.refreshFeatureHighlight();
    this.featureVersion++;
    this.msg(this.workspace === "sheet" ? "钣金已清空，可重新画基体法兰" : "模型已重置为基座");
    appendFeudal3dLog("info", "重置模型", this.workspace === "sheet" ? "已清除钣金特征" : "已清除全部实体与特征，重建初始基座");
    this.emit();
  }

  /** 清空模型并按特征数据重建（装配页「零件反向建模」入口），box=轴对齐盒、extrudeCircle=沿轴线圆棒 */
  loadFeatures(specs: Feudal3dLoadSpec[]) {
    if (specs.length === 0) return;
    this.backToSelectHard();
    this.clearPendingSketch();
    while (this.solids.length > 0) {
      const last = this.solids.pop()!;
      this.disposeSolid(last);
      this.scene.remove(last.mesh);
    }
    this.features = [];
    this.extrudeCount = 0;
    this.filletCount = 0;
    this.cutCount = 0;
    this.selectedFeatureId = null;
    for (const spec of specs) {
      if (spec.type === "box") this.loadBox(spec);
      else this.loadExtrudeCircle(spec);
    }
    this.refreshFeatureHighlight();
    this.featureVersion++;
    this.updateDims();
    this.updateSketchObjects();
    this.fitView();
    this.msg(`已载入 ${specs.length} 个反向建模特征`);
    appendFeudal3dLog("info", "载入反向建模零件", `${specs.length} 个特征（盒/圆柱），可在特征树直接改尺寸后生成到 SolidWorks`);
    this.emit();
  }

  /** 轴对齐盒 → box 特征（等价于沿 +Y 的矩形拉伸棱柱，与基座同构） */
  private loadBox(spec: Extract<Feudal3dLoadSpec, { type: "box" }>) {
    const x0 = Math.min(spec.min[0], spec.max[0]), x1 = Math.max(spec.min[0], spec.max[0]);
    const y0 = Math.min(spec.min[1], spec.max[1]), y1 = Math.max(spec.min[1], spec.max[1]);
    const z0 = Math.min(spec.min[2], spec.max[2]), z1 = Math.max(spec.min[2], spec.max[2]);
    const w = x1 - x0, hh = y1 - y0, dd = z1 - z0;
    if (w < 0.05 || hh < 0.05 || dd < 0.05) return;
    const prism: Prism = {
      origin: new THREE.Vector3(x0, y0, z1),
      xAxis: new THREE.Vector3(1, 0, 0),
      yAxis: new THREE.Vector3(0, 0, -1),
      zAxis: new THREE.Vector3(0, 1, 0),
      depth: hh,
    };
    const contour = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(w, 0),
      new THREE.Vector2(w, dd),
      new THREE.Vector2(0, dd),
    ];
    const solid = this.addSolid(extrudePrismGeometry(contour, prism));
    this.features.push({
      id: this.nextFeatureId++,
      name: spec.name,
      type: "box",
      solid,
      bbox: this.solidBBox(solid),
      size: new THREE.Vector3(w, hh, dd),
      prism,
      contourBase: contour,
      fillets: [],
    });
  }

  /** 沿 ±X/±Y/±Z 的圆棒 → extrude 特征（圆草图），与「生成到 SolidWorks」的映射一致 */
  private loadExtrudeCircle(spec: Extract<Feudal3dLoadSpec, { type: "extrudeCircle" }>) {
    if (spec.dia < 0.1 || spec.depth < 0.05) return;
    const rawN = new THREE.Vector3(spec.n[0], spec.n[1], spec.n[2]);
    // 吸附到主导轴（feudal3d_build_model 只支持标准基准面法线）
    const a =
      Math.abs(rawN.x) >= Math.abs(rawN.y) && Math.abs(rawN.x) >= Math.abs(rawN.z) ? 0 :
      Math.abs(rawN.y) >= Math.abs(rawN.z) ? 1 : 2;
    const normal = new THREE.Vector3();
    if (a === 0) normal.x = Math.sign(rawN.x) || 1;
    else if (a === 1) normal.y = Math.sign(rawN.y) || 1;
    else normal.z = Math.sign(rawN.z) || 1;
    // xDir 取与法线不平行的标准轴（正常线→X，否则→Y），yDir = normal × xDir 保证右手系
    const xAxis = a === 2 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const yAxis = new THREE.Vector3().crossVectors(normal, xAxis);
    const origin = new THREE.Vector3(spec.o[0], spec.o[1], spec.o[2]);
    const prim: SketchPrim = { kind: "circle", cx: 0, cy: 0, r: spec.dia / 2 };
    const contour = primPoints(prim);
    const zAxis = normal.clone();
    const prism: Prism = {
      origin: origin.clone().addScaledVector(zAxis, -PRISM_EMBED),
      xAxis,
      yAxis,
      zAxis,
      depth: spec.depth + PRISM_EMBED,
    };
    const solid = this.addSolid(extrudePrismGeometry(contour, prism));
    this.extrudeCount++;
    this.features.push({
      id: this.nextFeatureId++,
      name: spec.name,
      type: "extrude",
      solid,
      bbox: this.solidBBox(solid),
      prism,
      contourBase: contour,
      contourInner: null,
      fillets: [],
      sketchOn: {
        hostName: "反向建模",
        plane: {
          origin,
          xAxis,
          yAxis,
          normal,
          plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin),
        },
        faceBBox: this.solidBBox(solid),
      },
      sketchPrim: prim,
      sketchPolygon: null,
      depth: spec.depth,
      dir: 1,
    });
  }

  // ===== 倒圆角（选中面 → 点选边线 → 设半径） =====

  /** 进入测量：点选两个平面，显示沿法向的垂直距离 */
  enterMeasure() {
    if (this.mode === "measure") {
      this.exitMeasure();
      return;
    }
    if (this.mode !== "select") this.backToSelectHard();
    this.clearFeatureSelection();
    this.patternSeedPick = null;
    this.measureFaces = [];
    this.mode = "measure";
    this.canvas.style.cursor = "crosshair";
    if (this.selected) {
      const sel = this.selected;
      const plane = this.sketchPlaneOf(sel.solid, sel.faceId);
      this.selected = null;
      if (!plane) {
        this.repaint(sel.solid);
        this.msg("测量只支持平面：请点选第一个平面");
      } else {
        this.measureFaces = [{ solid: sel.solid, faceId: sel.faceId }];
        this.repaint(sel.solid);
        this.msg("已选第一个面，再点选第二个平面");
      }
    } else {
      this.msg("点选第一个平面");
    }
    if (this.selectedPlaneIdx !== null) {
      const i = this.selectedPlaneIdx;
      this.selectedPlaneIdx = null;
      this.repaintPlane(i);
    }
    this.updateDims();
    this.emit();
  }

  /** 退出测量（清掉高亮与标注） */
  exitMeasure() {
    if (this.mode !== "measure") return;
    const solids = this.measureFaces.map((f) => f.solid);
    this.measureFaces = [];
    this.mode = "select";
    this.canvas.style.cursor = "default";
    for (const solid of solids) this.repaint(solid);
    this.updateDims();
    this.emit();
  }

  /** 进入倒圆角模式：高亮所选面上平行于拉伸方向的边线 */
  enterEdgeFillet() {
    if (this.workspace === "sheet") {
      this.msg("钣金模式请用边线法兰");
      return;
    }
    if (this.mode !== "select") return;
    if (!this.selected) {
      this.msg("请先点按选择一个面");
      return;
    }
    this.clearFeatureSelection();
    const host = this.features.find(
      (f) => f.solid === this.selected!.solid && (f.type === "box" || f.type === "extrude"),
    );
    if (!host || !host.prism || !host.contourBase) {
      this.msg("该特征暂不支持倒圆角");
      return;
    }
    const edges = this.verticalEdgesOfFace(this.selected.solid, this.selected.faceId, host);
    if (edges.length === 0) {
      this.msg("这个面上没有可倒圆角的边线：请选侧面（只支持平行于拉伸方向的边）");
      return;
    }
    this.edgeCtx = { solid: this.selected.solid, host, edges, picked: null };
    this.mode = "edgeFillet";
    this.canvas.style.cursor = "crosshair";
    this.refreshEdgeHighlight();
    this.emit();
  }

  /** 退出倒圆角模式（保留面选中状态） */
  exitEdgeFillet() {
    if (this.mode !== "edgeFillet") return;
    this.edgeCtx = null;
    this.clearEdgeHighlight();
    this.removePreview();
    this.mode = "select";
    this.canvas.style.cursor = "default";
    this.emit();
  }

  setFilletRadius(v: number) {
    const r = THREE.MathUtils.clamp(Number.isFinite(v) ? v : this.filletRadius, 0.2, 1000);
    if (r === this.filletRadius) return;
    this.filletRadius = r;
    if (this.mode === "edgeFillet") this.rebuildFilletPreview();
    this.emit();
  }

  /** 确认倒圆角：重建宿主实体几何，特征树记录一条圆角 */
  confirmEdgeFillet() {
    if (this.mode !== "edgeFillet") return;
    const ctx = this.edgeCtx;
    if (!ctx || ctx.picked == null) {
      this.msg("先点选一条高亮边线");
      return;
    }
    const { host, solid } = ctx;
    const edge = ctx.edges[ctx.picked];
    const spec = this.filletSpecForPick(host, edge.cornerIndex, this.filletRadius);
    if ("error" in spec) {
      this.msg(spec.error);
      return;
    }
    const prevFillets = (host.fillets ?? []).map((f) => ({ ...f }));
    const fillets = nextFilletsOf(host, spec.cornerIndex, spec.radius);
    const built = this.hostPrismGeometry(host, fillets);
    if ("error" in built) {
      this.msg(built.error);
      return;
    }
    if (this.hover?.solid === solid) this.hover = null;
    this.applySolidGeometry(solid, built.geo);
    host.fillets = fillets;
    for (const f of this.features) if (f.solid === solid) f.bbox = this.solidBBox(solid);
    this.filletCount++;
    const filletName = `圆角${this.filletCount}`;
    this.features.push({
      id: this.nextFeatureId++,
      name: filletName,
      type: "fillet",
      solid,
      bbox: this.solidBBox(solid),
      hostId: host.id,
      cornerIndex: edge.cornerIndex,
      radius: this.filletRadius,
      prevFillets,
    });
    this.featureVersion++;
    this.exitEdgeFillet();
    const sel = this.selected;
    this.selected = null;
    if (sel) this.repaint(sel.solid);
    this.msg("已倒圆角，可继续选面或撤销");
    appendFeudal3dLog("ok", `${filletName} 已生成`, `宿主 ${host.name} · 半径 r=${r1(this.filletRadius)} mm`);
    this.emit();
  }

  /**
   * 点选边线 → 宿主圆角列表用的规格。方管统一以「内角半径」为参数（默认 1）：
   * 内角边 = 该值；外角边 = 该值 + 壁厚（转角壁厚均匀）。
   */
  private filletSpecForPick(
    host: FeatureRecord,
    cornerIndex: number,
    radius: number,
  ): { cornerIndex: number; radius: number } | { error: string } {
    const innerBase = host.contourInner;
    const outerCount = host.contourBase?.length ?? 0;
    if (!(radius > 0)) return { error: "圆角半径不合法" };
    if (innerBase && cornerIndex >= outerCount) {
      return { cornerIndex: cornerIndex - outerCount, radius };
    }
    if (innerBase) {
      return { cornerIndex, radius: radius + (host.wall ?? 0) };
    }
    return { cornerIndex, radius };
  }

  /** 圆角记录的 cornerIndex → 宿主圆角列表里的外角序号（方管内腔边减去外角数偏移） */
  private outerCornerIndexOf(host: FeatureRecord, cornerIndex: number | undefined): number {
    if (cornerIndex === undefined) return -1;
    const outerCount = host.contourBase?.length ?? 0;
    return host.contourInner && cornerIndex >= outerCount ? cornerIndex - outerCount : cornerIndex;
  }

  /**
   * 宿主特征按「棱柱参数 + 圆角列表」构建几何。
   * 方管（contourInner 非空）：内角圆角自动 = 外角半径 − 壁厚，放不下则该内角保持直角。
   */
  private hostPrismGeometry(
    host: FeatureRecord,
    filletsOverride?: FilletSpec[],
  ): { geo: THREE.BufferGeometry } | { error: string } {
    const fillets = filletsOverride ?? host.fillets ?? [];
    if (host.sketchPrim?.kind === "sprocket" && host.prism) {
      const p = host.sketchPrim;
      return { geo: sprocketGeometry({ origin: host.prism.origin.toArray(), x: host.prism.xAxis.toArray(), y: host.prism.yAxis.toArray(), axis: host.prism.zAxis.toArray(), depth: host.prism.depth, teeth: p.teeth, chamfer: p.chamfer, tipR: p.r, cx: p.cx, cy: p.cy }) };
    }
    if (host.sketchLoops && host.sketchLoops.length > 1 && host.prism) {
      const loops = host.sketchLoops.map((l) => l.map((p) => p.clone()));
      if (fillets.length && loops[0].length >= 3) {
        const rounded = roundedContour(
          loops[0],
          fillets.filter((f) => f.cornerIndex >= 0 && f.cornerIndex < loops[0].length),
        );
        if ("error" in rounded) return { error: rounded.error };
        loops[0] = rounded.pts;
      }
      try {
        return {
          geo: bodyGeometry({
            type: "extrusion",
            name: host.name,
            origin: host.prism.origin.toArray(),
            x: host.prism.xAxis.toArray(),
            y: host.prism.yAxis.toArray(),
            axis: host.prism.zAxis.toArray(),
            depth: host.prism.depth,
            loops: loops.map((l) => l.map((p) => [p.x, p.y])),
          }),
        };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    }
    const rounded = roundedContour(host.contourBase!, fillets);
    if ("error" in rounded) return { error: rounded.error };
    let inner: THREE.Vector2[] | null = null;
    if (host.contourInner && host.contourInner.length >= 3) {
      const innerRounded = roundedContour(
        host.contourInner,
        innerFilletsOf(fillets, host.wall ?? 0, host.contourBase!.length),
      );
      if ("error" in innerRounded) return { error: innerRounded.error };
      inner = innerRounded.pts;
    }
    return { geo: extrudePrismGeometry(rounded.pts, host.prism!, inner) };
  }

  /** 按宿主当前的棱柱参数 + 圆角列表重建实体几何（撤销/删除圆角时用） */
  private rebuildPrismSolid(host: FeatureRecord) {
    const built = this.hostPrismGeometry(host);
    this.applySolidGeometry(host.solid, "geo" in built ? built.geo : extrudePrismGeometry(host.contourBase!, host.prism!));
    // 宿主上登记过布尔切除：按序补切回去（异步，manifold 惰性加载）
    if (this.features.some((f) => f.type === "cutExtrude" && f.solid === host.solid)) {
      void this.replayCutsOnSolid(host.solid);
    }
  }

  /** 倒圆角预览：绿色半透明显示加圆角后的宿主几何 */
  private rebuildFilletPreview() {
    this.removePreview();
    const ctx = this.edgeCtx;
    if (!ctx || ctx.picked == null || !ctx.host.prism || !ctx.host.contourBase) return;
    const edge = ctx.edges[ctx.picked];
    const spec = this.filletSpecForPick(ctx.host, edge.cornerIndex, this.filletRadius);
    if ("error" in spec) {
      this.msg(spec.error);
      return;
    }
    const fillets = nextFilletsOf(ctx.host, spec.cornerIndex, spec.radius);
    const built = this.hostPrismGeometry(ctx.host, fillets);
    if ("error" in built) {
      this.msg(built.error);
      return;
    }
    const mesh = new THREE.Mesh(
      built.geo,
      new THREE.MeshStandardMaterial({
        color: COLOR_PREVIEW,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.renderOrder = 5;
    this.previewMesh = mesh;
    this.scene.add(mesh);
  }

  /** 选中面的边界边中、平行于拉伸方向的侧边（映射到轮廓角点序号；内腔边 = 外角数 + 内角序号） */
  private verticalEdgesOfFace(
    solid: Solid,
    faceId: number,
    host: FeatureRecord,
  ): { a: THREE.Vector3; b: THREE.Vector3; cornerIndex: number }[] {
    const prism = host.prism;
    const base = host.contourBase;
    const inner = host.contourInner;
    if (!prism || !base) return [];
    const out: { a: THREE.Vector3; b: THREE.Vector3; cornerIndex: number }[] = [];
    for (const [a, b] of this.faceBoundaryEdges(solid, faceId)) {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      if (len < 1e-6) continue;
      dir.divideScalar(len);
      if (Math.abs(dir.dot(prism.zAxis)) < 0.99) continue;
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5).sub(prism.origin);
      const u = mid.dot(prism.xAxis);
      const v = mid.dot(prism.yAxis);
      let ci = -1;
      for (let k = 0; k < base.length; k++) {
        if (Math.hypot(base[k].x - u, base[k].y - v) < 1.0) {
          ci = k;
          break;
        }
      }
      if (ci < 0 && inner) {
        for (let k = 0; k < inner.length; k++) {
          if (Math.hypot(inner[k].x - u, inner[k].y - v) < 1.0) {
            ci = base.length + k;
            break;
          }
        }
      }
      if (ci >= 0) out.push({ a: a.clone(), b: b.clone(), cornerIndex: ci });
    }
    return out;
  }

  /** 平面片（面）的边界边：在面内只被一个三角形使用的边 */
  private faceBoundaryEdges(solid: Solid, faceId: number): [THREE.Vector3, THREE.Vector3][] {
    const tris = solid.faceTris.get(faceId);
    if (!tris || tris.length === 0) return [];
    const pos = solid.mesh.geometry.getAttribute("position");
    const keyOf = (v: THREE.Vector3) =>
      `${Math.round(v.x * 10)},${Math.round(v.y * 10)},${Math.round(v.z * 10)}`;
    const count = new Map<string, number>();
    const ends = new Map<string, [THREE.Vector3, THREE.Vector3]>();
    const va = new THREE.Vector3();
    const vb = new THREE.Vector3();
    const vc = new THREE.Vector3();
    const add = (p: THREE.Vector3, q: THREE.Vector3) => {
      const k1 = keyOf(p);
      const k2 = keyOf(q);
      const k = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      count.set(k, (count.get(k) ?? 0) + 1);
      if (!ends.has(k)) ends.set(k, [p.clone(), q.clone()]);
    };
    for (const t of tris) {
      va.fromBufferAttribute(pos, t * 3);
      vb.fromBufferAttribute(pos, t * 3 + 1);
      vc.fromBufferAttribute(pos, t * 3 + 2);
      add(va, vb);
      add(vb, vc);
      add(vc, va);
    }
    return [...count.entries()].filter(([, c]) => c === 1).map(([k]) => ends.get(k)!);
  }

  /** 重建边线高亮：待选边线亮蓝色，已点选边线橙色 */
  private refreshEdgeHighlight() {
    this.clearEdgeHighlight();
    const ctx = this.edgeCtx;
    if (!ctx) return;
    const build = (idx: number[], color: string) => {
      if (idx.length === 0) return;
      const pts: THREE.Vector3[] = [];
      for (const i of idx) pts.push(ctx.edges[i].a.clone(), ctx.edges[i].b.clone());
      const line = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }),
      );
      line.renderOrder = 18;
      this.edgeHiGroup.add(line);
    };
    const picked = ctx.picked;
    build(ctx.edges.map((_, i) => i).filter((i) => i !== picked), "#0ea5e9");
    if (picked != null) build([picked], "#f59e0b");
    this.edgeHiGroup.visible = true;
  }

  private clearEdgeHighlight() {
    for (const child of [...this.edgeHiGroup.children]) {
      this.edgeHiGroup.remove(child);
      const obj = child as THREE.Line;
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
    this.edgeHiGroup.visible = false;
  }

  /** 世界坐标 → 画布像素坐标（在相机后方时返回 null） */
  private screenPosOf(p: THREE.Vector3): { x: number; y: number } | null {
    const v = p.clone().project(this.viewCam);
    if (v.z < -1 || v.z > 1) return null;
    return {
      x: (v.x * 0.5 + 0.5) * this.canvas.clientWidth,
      y: (-v.y * 0.5 + 0.5) * this.canvas.clientHeight,
    };
  }

  /** 点选边线：屏幕像素距离最近的亮蓝边线（阈值 24px，适配触摸） */
  private pickEdgeAt(e: { clientX: number; clientY: number }) {
    const ctx = this.edgeCtx;
    if (!ctx) return;
    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    let best = -1;
    let bestD = 24;
    ctx.edges.forEach((edge, i) => {
      const sa = this.screenPosOf(edge.a);
      const sb = this.screenPosOf(edge.b);
      if (!sa || !sb) return;
      const d = distPtToSeg(px, py, sa.x, sa.y, sb.x, sb.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return;
    ctx.picked = best;
    this.refreshEdgeHighlight();
    this.rebuildFilletPreview();
    this.emit();
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    if (this.msgTimer !== null) window.clearTimeout(this.msgTimer);
    if (this.pickClick) window.clearTimeout(this.pickClick.timer);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("keydown", this.onSketchKeyDown);
    this.resizeOb.disconnect();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
    this.renderer.dispose();
    this.gamepadMark?.remove();
    this.gamepadMark = null;
    if (this.canvas.parentElement === this.host) this.host.removeChild(this.canvas);
    this.labelLayer.remove();
  }

  // ===== 内部实现 =====

  private addSolid(geoInput: THREE.BufferGeometry): Solid {
    const mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.12 }),
    );
    this.scene.add(mesh);
    const solid: Solid = {
      mesh,
      triFace: new Int32Array(0),
      faceTris: new Map(),
      center: new THREE.Vector3(),
    };
    this.applySolidGeometry(solid, geoInput);
    this.solids.push(solid);
    return solid;
  }

  /** 替换实体几何：统一转非索引，重算面聚类/顶点色/边线（倒圆角重建用） */
  private applySolidGeometry(solid: Solid, geoInput: THREE.BufferGeometry) {
    // 统一转非索引：面聚类、顶点色、面拾取都按“每 3 个顶点一个三角形”处理
    const geo = geoInput.index ? geoInput.toNonIndexed() : geoInput;
    const { triFace, faceTris,surfaces } = groupCadFaces(geo);
    solid.surfaces=surfaces;
    const count = geo.getAttribute("position").count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = this.baseColor.r;
      colors[i * 3 + 1] = this.baseColor.g;
      colors[i * 3 + 2] = this.baseColor.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    for (const child of [...solid.mesh.children]) {
      if (child instanceof THREE.LineSegments) {
        solid.mesh.remove(child);
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
    solid.mesh.geometry.dispose();
    solid.mesh.geometry = geo;
    solid.mesh.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(geo, 24),
        new THREE.LineBasicMaterial({ color: COLOR_EDGE }),
      ),
    );
    geo.computeBoundingBox();
    const center = new THREE.Vector3();
    geo.boundingBox?.getCenter(center);
    solid.triFace = triFace;
    solid.faceTris = faceTris;
    solid.center = center;
    this.syncSolidGhost(solid);
  }

  // ===== 特征树 =====

  private solidBBox(solid: Solid): { min: THREE.Vector3; max: THREE.Vector3 } {
    solid.mesh.geometry.computeBoundingBox();
    return {
      min: solid.mesh.geometry.boundingBox!.min.clone(),
      max: solid.mesh.geometry.boundingBox!.max.clone(),
    };
  }

  /** 某个平面片（面）的包围盒 */
  private faceBBoxOf(solid: Solid, faceId: number): { min: THREE.Vector3; max: THREE.Vector3 } | null {
    const tris = solid.faceTris.get(faceId);
    if (!tris || tris.length === 0) return null;
    const pos = solid.mesh.geometry.getAttribute("position");
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    const v = new THREE.Vector3();
    for (const t of tris) {
      for (let i = 0; i < 3; i++) {
        v.fromBufferAttribute(pos, t * 3 + i);
        min.min(v);
        max.max(v);
      }
    }
    return { min, max };
  }

  /** 所选面投影到草图平面 u/v 坐标后的外接矩形（进入草图且轴向对齐后调用） */
  private faceUVBoundsOf(
    solid: Solid,
    faceId: number,
  ): { minU: number; minV: number; maxU: number; maxV: number } | null {
    const tris = solid.faceTris.get(faceId);
    const s = this.sketch;
    if (!tris || tris.length === 0 || !s) return null;
    const pos = solid.mesh.geometry.getAttribute("position");
    const v = new THREE.Vector3();
    let minU = Infinity;
    let minV = Infinity;
    let maxU = -Infinity;
    let maxV = -Infinity;
    for (const t of tris) {
      for (let i = 0; i < 3; i++) {
        v.fromBufferAttribute(pos, t * 3 + i).sub(s.origin);
        const u = v.dot(s.xAxis);
        const w = v.dot(s.yAxis);
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (w < minV) minV = w;
        if (w > maxV) maxV = w;
      }
    }
    return { minU, minV, maxU, maxV };
  }

  /** 特征树快照（JSON 可序列化） */
  private snapshotFeatures(): Feudal3dFeatureInfo[] {
    return this.features.map((f) => {
      const info: Feudal3dFeatureInfo = { id: f.id, name: f.name, type: f.type, bbox: bboxInfo(f.bbox) };
      if(f.sheetFeature)info.sheetFeature=structuredClone(f.sheetFeature);
      if(f.instanceBBoxes?.length)info.instanceBBoxes=f.instanceBBoxes.map((b)=>({id:b.id,bbox:bboxInfo(b.bbox)}));
      if (f.type === "box" && f.size) info.size = vec3Arr(f.size);
      if (
        (f.type === "box" || f.type === "extrude") &&
        f.fillets &&
        f.fillets.length > 0 &&
        f.contourBase &&
        f.prism
      ) {
        info.fillets = f.fillets
          .filter((fl) => fl.cornerIndex >= 0 && fl.cornerIndex < f.contourBase!.length)
          .map((fl) => ({
            cornerIndex: fl.cornerIndex,
            radius: r1(fl.radius),
            uv: [r1(f.contourBase![fl.cornerIndex].x), r1(f.contourBase![fl.cornerIndex].y)],
          }));
        info.prismOrigin = vec3Arr(f.prism.origin);
      }
      if (f.type === "fillet") {
        const host = this.features.find((h) => h.id === f.hostId);
        info.hostName = host?.name ?? "";
        info.cornerIndex = f.cornerIndex;
        info.radius = f.sheetFeature?.radius ?? r1(f.radius ?? 0);
      }
      if (f.type === "baseFlange") {
        info.thickness = r1(this.sheetThickness);
        if (f.sketchOn) {
          info.sketchOn = {
            host: f.sketchOn.hostName,
            planeOrigin: vec3Arr(f.sketchOn.plane.origin),
            normal: vec3Arr(f.sketchOn.plane.normal),
            xDir: vec3Arr(f.sketchOn.plane.xAxis),
            yDir: vec3Arr(f.sketchOn.plane.yAxis),
            faceBBox: {
              min: vec3Arr(f.sketchOn.faceBBox.min),
              max: vec3Arr(f.sketchOn.faceBBox.max),
            },
          };
        }
        const p = f.sketchPrim;
        if (p && p.kind === "rect") {
          info.sketch = { kind: "rect", center: [r1(p.cx), r1(p.cy)], width: r1(p.w), height: r1(p.h) };
        } else if (p && p.kind === "circle") {
          info.sketch = { kind: "circle", center: [r1(p.cx), r1(p.cy)], diameter: r1(p.r * 2) };
        } else if (p && p.kind === "hex") {
          info.sketch = { kind: "hex", center: [r1(p.cx), r1(p.cy)], acrossFlats: r1(hexAf(p.r)) };
        } else if (p && p.kind === "sprocket") {
          info.sketch = { kind: "sprocket", center: [r1(p.cx), r1(p.cy)], teeth: p.teeth, tipDia: r1(p.r * 2), chamfer: r1(p.chamfer) };
        } else if (f.sketchPolygon) {
          info.sketch = { kind: "polygon", points: f.sketchPolygon.map((v) => [r1(v.x), r1(v.y)]) };
        }
        info.extrude = {
          depth: r1(f.depth ?? this.sheetThickness),
          direction: f.dir === -1 ? "向内" : "向外",
          dirVec: f.sketchOn ? vec3Arr(f.sketchOn.plane.normal.clone().multiplyScalar(f.dir ?? 1)) : [0, 0, 0],
        };
      }
      if (f.type === "edgeFlange" && f.sheetFlange) {
        const host = this.features.find((h) => h.id === f.hostId);
        info.hostName = host?.name ?? "";
        info.sheetFlange = {
          parentName: host?.name ?? "",
          edgeIndex: f.sheetFlange.edgeIndex,
          length: r1(f.sheetFlange.length),
          angleDeg: Math.round(f.sheetFlange.angleDeg*100)/100,
          reverse: f.sheetFlange.reverse === true,
          radius: r1(f.sheetFlange.radius),
        };
      }
      if (f.type === "extrude" || f.type === "cutExtrude") {
        if (f.sketchOn) {
          info.sketchOn = {
            host: f.sketchOn.hostName,
            planeOrigin: vec3Arr(f.sketchOn.plane.origin),
            normal: vec3Arr(f.sketchOn.plane.normal),
            xDir: vec3Arr(f.sketchOn.plane.xAxis),
            yDir: vec3Arr(f.sketchOn.plane.yAxis),
            faceBBox: {
              min: vec3Arr(f.sketchOn.faceBBox.min),
              max: vec3Arr(f.sketchOn.faceBBox.max),
            },
          };
        }
        const p = f.sketchPrim;
        if (p && p.kind === "rect") {
          info.sketch = { kind: "rect", center: [r1(p.cx), r1(p.cy)], width: r1(p.w), height: r1(p.h) };
        } else if (p && p.kind === "tube") {
          info.sketch = {
            kind: "tube",
            center: [r1(p.cx), r1(p.cy)],
            width: r1(p.w),
            height: r1(p.h),
            wall: r1(p.wall),
          };
        } else if (p && p.kind === "circle") {
          info.sketch = { kind: "circle", center: [r1(p.cx), r1(p.cy)], diameter: r1(p.r * 2) };
        } else if (p && p.kind === "hex") {
          info.sketch = { kind: "hex", center: [r1(p.cx), r1(p.cy)], acrossFlats: r1(hexAf(p.r)) };
        } else if (p && p.kind === "sprocket") {
          info.sketch = { kind: "sprocket", center: [r1(p.cx), r1(p.cy)], teeth: p.teeth, tipDia: r1(p.r * 2), chamfer: r1(p.chamfer) };
        } else if (f.sketchPolygon) {
          info.sketch = { kind: "polygon", points: f.sketchPolygon.map((v) => [r1(v.x), r1(v.y)]) };
        }
        const dirVec =
          f.sketchOn && f.dir !== undefined
            ? vec3Arr(f.sketchOn.plane.normal.clone().multiplyScalar(f.dir))
            : [0, 0, 0];
        info.extrude = { depth: r1(f.depth ?? 0), direction: f.dir === -1 ? "向内" : "向外", dirVec };
      }
      return info;
    });
  }

  /**
   * 特征树代码（类 JS 建模 DSL，每特征一行）：AI 阅读与后续转换的入口。
   * 语法固定、可解析，转换按钮可把它 1:1 翻译成 SolidWorks 生成代码：
   * box → 草图矩形+拉伸；extrudeRect/Circle/Polygon → 基准面(o,n)→草图→拉伸凸台。
   * 控制台可直接 window.__feudal3d.getFeatureTreeCode() 取到。
   */
  getFeatureTreeCode(): string {
    const features = this.snapshotFeatures();
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const f of features) {
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], f.bbox.min[i]);
        max[i] = Math.max(max[i], f.bbox.max[i]);
      }
    }
    const arr = (a: (number | string)[]) => `[${a.join(",")}]`;
    const lines: string[] = [];
    lines.push("// Feudal3D 模型代码 | 单位 mm | 世界坐标 y 向上");
    lines.push(
      "// 换算: 平面内(u,v) → 世界 = o + u*ax + v*(n×ax)；outward=true 沿 n 拉伸，false 沿 -n",
    );
    lines.push(
      "// 语法: f<N> = box(size,pos) | extrudeRect(host,o,n,ax,cx,cy,w,h,depth,outward) | extrudeTube(...,w,h,wall,...) | extrudeCircle(...,dia,...) | extrudeHex(...,af,...) | extrudePolygon(...,pts,...) | fillet(host,corner,r)（导出 SolidWorks 时按角点坐标生成圆角特征；方管圆角以 R内 为参数默认 R1，外角 = R内 + 壁厚）",
    );
    lines.push(
      features.length > 0
        ? `part "Feudal3D 模型"   // 实体 ${features.length} | 全局bbox (${min.map(r1).join(",")})→(${max.map(r1).join(",")})`
        : `part "Feudal3D 模型"`,
    );
    const nameToId = new Map(features.map((f) => [f.name, `f${f.id}`]));
    for (const f of features) {
      const tag = `f${f.id}`;
      if(f.sheetFeature?.suppressed){lines.push(`// ${f.name} (suppressed)`);continue;}
      if(f.type==='cut' || f.type==='linearPattern' || (f.type==='fillet' && f.sheetFeature)){
        const bboxCmt = `bbox (${f.bbox.min.join(",")})→(${f.bbox.max.join(",")})`;
        const inst = f.instanceBBoxes?.map((b, i) => `[${i}] id=${b.id} (${b.bbox.min.join(",")})→(${b.bbox.max.join(",")})`).join("; ") ?? "";
        lines.push(`${tag} = ${f.type}(${JSON.stringify(f.sheetFeature)}) // ${f.name} | ${bboxCmt}${inst ? ` | instances ${inst}` : ""}`);
        continue;
      }
      const bboxCmt = `bbox (${f.bbox.min.join(",")})→(${f.bbox.max.join(",")})`;
      if (f.type === "fillet") {
        const hostRef = nameToId.get(f.hostName ?? "") ?? "0";
        lines.push(
          `${tag} = fillet(host=${hostRef}, corner=${f.cornerIndex}, r=${r1(f.radius ?? 0)})   // ${f.name} | ${bboxCmt}`,
        );
        continue;
      }
      if (f.type === "baseFlange") {
        const s = f.sketchOn;
        const planeArgs = s
          ? `o=${arr(s.planeOrigin)}, n=${arr(s.normal)}, ax=${arr(s.xDir)}`
          : "";
        const sk = f.sketch;
        const body =
          sk && sk.kind === "rect"
            ? `w=${sk.width}, h=${sk.height}, cx=${sk.center[0]}, cy=${sk.center[1]}`
            : sk && sk.kind === "polygon"
              ? `pts=${arr(sk.points.map((p) => `[${p[0]},${p[1]}]`))}`
              : sk && sk.kind === "circle"
                ? `dia=${sk.diameter}`
                : "contour";
        lines.push(
          `${tag} = baseFlange(${planeArgs}, ${body}, t=${r1(f.thickness ?? 0)})   // ${f.name} | ${bboxCmt}`,
        );
        continue;
      }
      if (f.type === "edgeFlange" && f.sheetFlange) {
        const hostRef = nameToId.get(f.sheetFlange.parentName) ?? nameToId.get(f.hostName ?? "") ?? "0";
        const sf = f.sheetFlange;
        lines.push(
          `${tag} = edgeFlange(parent=${hostRef}, edge=${sf.edgeIndex}, L=${sf.length}, angle=${sf.angleDeg}, R=${sf.radius})   // ${f.name} | ${bboxCmt}`,
        );
        continue;
      }
      if (f.type === "box") {
        lines.push(
          `${tag} = box(size=${arr(f.size ?? [])}, pos=${arr(f.bbox.min)})   // ${f.name} | ${bboxCmt}`,
        );
        continue;
      }
      const s = f.sketchOn;
      const hostRef = s && nameToId.has(s.host) ? nameToId.get(s.host)! : "0";
      const planeArgs = s
        ? `host=${hostRef}, o=${arr(s.planeOrigin)}, n=${arr(s.normal)}, ax=${arr(s.xDir)}`
        : `host=${hostRef}`;
      const ex = f.extrude;
      const depthArg = `depth=${ex ? r1(ex.depth) : 0}, outward=${ex ? (ex.direction === "向外" ? "true" : "false") : "true"}`;
      const sk = f.sketch;
      let call: string;
      if (sk && sk.kind === "rect") {
        call = `extrudeRect(${planeArgs}, cx=${sk.center[0]}, cy=${sk.center[1]}, w=${sk.width}, h=${sk.height}, ${depthArg})`;
      } else if (sk && sk.kind === "tube") {
        call = `extrudeTube(${planeArgs}, cx=${sk.center[0]}, cy=${sk.center[1]}, w=${sk.width}, h=${sk.height}, wall=${sk.wall}, ${depthArg})`;
      } else if (sk && sk.kind === "circle") {
        call = `extrudeCircle(${planeArgs}, cx=${sk.center[0]}, cy=${sk.center[1]}, dia=${sk.diameter}, ${depthArg})`;
      } else if (sk && sk.kind === "hex") {
        call = `extrudeHex(${planeArgs}, cx=${sk.center[0]}, cy=${sk.center[1]}, af=${sk.acrossFlats}, ${depthArg})`;
      } else if (sk && sk.kind === "sprocket") {
        call = `extrudeSprocket(${planeArgs}, cx=${sk.center[0]}, cy=${sk.center[1]}, teeth=${sk.teeth}, tipDia=${sk.tipDia}, chamfer=${sk.chamfer}, ${depthArg})`;
      } else if (sk && sk.kind === "polygon") {
        call = `extrudePolygon(${planeArgs}, pts=${arr(sk.points.map((p) => `[${p[0]},${p[1]}]`))}, ${depthArg})`;
      } else {
        call = `extrudePolygon(${planeArgs}, pts=[], ${depthArg})`;
      }
      const faceCmt = s
        ? `画于 ${s.host} 面bbox (${s.faceBBox.min.join(",")})→(${s.faceBBox.max.join(",")})`
        : "";
      lines.push(`${tag} = ${call}   // ${f.name} | ${faceCmt} | ${bboxCmt}`);
    }
    return lines.join("\n");
  }

  /** 钣金调试快照：控制台 window.__feudal3d.getSheetDebug() */
  getSheetDebug(): Record<string, unknown> {
    const part = this.sheetPart;
    const colors=this.sheetSolid?.mesh.geometry.getAttribute('color');
    const selectedColor=new THREE.Color(COLOR_SELECTED);let highlightedVertices=0;
    if(colors)for(let i=0;i<colors.count;i++)if(Math.abs(colors.getX(i)-selectedColor.r)<1e-5 && Math.abs(colors.getY(i)-selectedColor.g)<1e-5 && Math.abs(colors.getZ(i)-selectedColor.b)<1e-5)highlightedVertices++;
    return {
      selectedFeatureId:this.selectedFeatureId,
      highlightedVertices,totalVertices:colors?.count??0,
      history:part?.history,
      workspace: this.workspace,
      thickness: this.sheetThickness,
      kFactor: this.sheetKFactor,
      bendAngle: this.sheetBendAngle,
      flangeLength: this.sheetFlangeLength,
      innerRadius: this.sheetInnerRadius,
      sheetFlat: this.sheetFlat,
      contour: part?.contour.map((p) => [r1(p.x), r1(p.y)]),
      plane: part
        ? {
            origin: vec3Arr(part.plane.origin),
            x: vec3Arr(part.plane.x),
            y: vec3Arr(part.plane.y),
            n: vec3Arr(part.plane.n),
            dir: part.dir,
          }
        : null,
      flanges: part?.flanges.map((f) => ({ ...f })),
      resolvedFlanges: part ? resolveSheetHistory(part).flanges.map((f) => ({
        id: f.id,
        name: f.name,
        parentId: f.parentId,
        angleDeg: f.angleDeg,
        length: f.length,
        radius: f.radius,
        attachment: f.attachment,
      })) : [],
      patternInstances: this.features.filter((f) => f.instanceBBoxes?.length).map((f) => ({
        id: f.id,
        name: f.name,
        instances: f.instanceBBoxes!.map((b) => ({ id: b.id, bbox: bboxInfo(b.bbox) })),
      })),
      code: this.getFeatureTreeCode(),
    };
  }

  /** 工程图数据源：native 编辑优先项目实体；钣金给 sheetPart（出平板型式）；实体给全部特征实体网格 */
  getDrawingSource(): {
    name: string;
    sheetPart: SheetPart | null;
    meshes: { positions: ArrayLike<number>; indices?: ArrayLike<number> }[];
  } | null {
    const meshOf = (g: THREE.BufferGeometry) => {
      const p = g.getAttribute("position");
      return { positions: p.array as ArrayLike<number>, indices: g.index ? (g.index.array as ArrayLike<number>) : undefined };
    };
    if (this.nativeBodies.length) {
      return { name: this.partName || "项目零件", sheetPart: null, meshes: this.nativeBodies.map((b) => meshOf(bodyGeometry(b))) };
    }
    if (this.workspace === "sheet") {
      if (!this.sheetPart || !this.sheetSolid) return null;
      return { name: this.partName || "钣金件", sheetPart: this.sheetPart, meshes: [meshOf(this.sheetSolid.mesh.geometry)] };
    }
    const seen = new Set<THREE.Mesh>();
    const meshes: { positions: ArrayLike<number>; indices?: ArrayLike<number> }[] = [];
    for (const f of this.features) {
      if (f.type === "fillet") continue;
      if (seen.has(f.solid.mesh)) continue;
      seen.add(f.solid.mesh);
      meshes.push(meshOf(f.solid.mesh.geometry));
    }
    if (!meshes.length) return null;
    return { name: this.partName || "Feudal3D 零件", sheetPart: null, meshes };
  }

  // ===== 特征编辑（特征树点选 → 改参数 / 删除） =====

  private findFeature(id: number): FeatureRecord | null {
    return this.features.find((f) => f.id === id) ?? null;
  }

  /** 特征参数编辑只允许在选择模式下做（避免重建几何打断草图/倒圆角流程） */
  private canEditFeature(): boolean {
    if (this.mode === "select") return true;
    this.msg("先退出当前模式再编辑特征参数");
    return false;
  }

  /** 特征树点选：拉伸/基体进入修改草图；圆角仍只高亮改半径 */
  selectFeature(id: number) {
    if (this.mode !== "select") {
      this.msg("先退出当前模式再编辑特征");
      return;
    }
    const f = this.findFeature(id);
    if (!f) return;
    if (this.patternSeedPick != null) {
      const seed = this.patternableSeed(f);
      if (seed) {
        if (this.patternSeedPick < 0) this.createLinearPattern(seed.id);
        else this.setPatternSeed(this.patternSeedPick, seed.id);
        return;
      }
      this.patternSeedPick = null;
    }
    if ((f.type === "extrude" || f.type === "box") && (f.sketchOn || f.prism)) {
      this.enterSketchEditFromFeature(f);
      return;
    }
    if (this.selectedFeatureId === id) {
      this.clearFeatureSelection();
      return;
    }
    this.selectedFeatureId = id;
    // 面选择与特征编辑互斥：进入特征编辑时取消面选择
    if (this.selected) {
      const sel = this.selected;
      this.selected = null;
      this.repaint(sel.solid);
    }
    this.refreshFeatureHighlight();
    this.updateDims();
    this.emit();
  }

  clearFeatureSelection() {
    if (this.selectedFeatureId === null) return;
    this.selectedFeatureId = null;
    this.refreshFeatureHighlight();
    this.updateDims();
    this.emit();
  }

  /** 钣金按生成区域/孔壁/圆角标记高亮；独立实体保留材质高亮。 */
  private refreshFeatureHighlight() {
    for (const s of this.solids) {
      (s.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
      this.repaint(s);
    }
    const sel = this.selectedFeatureId === null ? null : this.findFeature(this.selectedFeatureId);
    if (sel && sel.solid!==this.sheetSolid) {
      const mat = sel.solid.mesh.material as THREE.MeshStandardMaterial;
      mat.emissive.set("#f59e0b");
      mat.emissiveIntensity = 0.35;
    }
  }

  private sheetSelector(f: FeatureRecord): SheetHistoryFeature {
    return f.sheetFeature ?? {id:f.id,name:f.name,type:f.type==='baseFlange'?'baseFlange':'edgeFlange',regions:[f.type==='baseFlange'?0:f.id]};
  }

  private updateSheetFeatureBounds(){
    if(!this.sheetSolid)return;
    const g=this.sheetSolid.mesh.geometry,p=g.getAttribute('position'),r=g.getAttribute('sheetRegion'),h=g.getAttribute('sheetHole'),c=g.getAttribute('sheetRounded');
    if(!r)return;
    const pointAt=(i:number)=>new THREE.Vector3().fromBufferAttribute(p,i);
    for(const f of this.features.filter(f=>f.solid===this.sheetSolid)){
      const box=new THREE.Box3(), selector=this.sheetSelector(f);
      for(let i=0;i<p.count;i++)if(matchesSheetFeature(selector,r.getX(i),h?.getX(i)??-1,c?.getX(i)??-1))box.expandByPoint(pointAt(i));
      if(!box.isEmpty())f.bbox={min:box.min,max:box.max};
      const instances=sheetPatternInstances(selector);
      f.instanceBBoxes=instances.length?instances.flatMap(({id,region,hole})=>{
        const inst=new THREE.Box3();
        for(let i=0;i<p.count;i++){
          if(r.getX(i)!==region)continue;
          if(hole>=0 && (h?.getX(i)??-1)!==hole)continue;
          inst.expandByPoint(pointAt(i));
        }
        return inst.isEmpty()?[]:[{id,bbox:{min:inst.min.clone(),max:inst.max.clone()}}];
      }):undefined;
    }
  }

  updateSheetFeature(id:number,patch:{radius?:number;diameter?:number;count?:number;spacing?:number;direction?:number[];seedFeatureId?:number}){
    if(!this.canEditFeature() || !this.sheetPart)return;
    if(patch.seedFeatureId!=null){this.setPatternSeed(id,patch.seedFeatureId);return;}
    const feature=this.sheetPart.history?.find(f=>f.id===id);if(!feature || feature.suppressed)return;
    if(patch.radius!=null && Number.isFinite(patch.radius))feature.radius=THREE.MathUtils.clamp(patch.radius,0.2,9.5);
    if(patch.diameter!=null && Number.isFinite(patch.diameter))feature.diameter=THREE.MathUtils.clamp(patch.diameter,0.2,19);
    if(feature.pattern){
      if(patch.count!=null && Number.isFinite(patch.count))feature.pattern.count=THREE.MathUtils.clamp(Math.round(patch.count),1,100);
      if(patch.spacing!=null && Number.isFinite(patch.spacing))feature.pattern.spacing=THREE.MathUtils.clamp(patch.spacing,0.1,2000);
      if(patch.direction?.length===2)feature.pattern.direction=[patch.direction[0],patch.direction[1]];
    }
    this.rebuildSheetSolid();this.emit();
  }

  beginCreateSketch() {
    if (this.mode !== "select") {
      this.msg("先退出当前模式再创建草图");
      return;
    }
    this.patternSeedPick = null;
    if (!this.selected && this.selectedPlaneIdx === null) this.selectOriginPlane(0);
    this.enterSketch();
  }

  beginCreatePattern() {
    if (this.mode !== "select" || this.workspace !== "sheet" || !this.sheetPart) {
      this.msg("先进入钣金并生成基体法兰");
      return;
    }
    const seedId = this.selectedFeatureId;
    if (seedId != null && this.patternableSeed(this.findFeature(seedId))) {
      this.createLinearPattern(seedId);
      return;
    }
    this.patternSeedPick = -1;
    this.msg("点选要阵列的法兰或切除（也可点模型上的对应面）");
    this.emit();
  }

  beginPatternSeedPick(patternId: number) {
    const f = this.findFeature(patternId);
    if (!f || f.type !== "linearPattern") return;
    this.patternSeedPick = patternId;
    this.msg("点选要阵列的法兰或切除，或点模型上的对应面");
    this.emit();
  }

  createLinearPattern(seedId: number) {
    if (!this.canEditFeature() || !this.sheetPart) return;
    const seed = this.patternableSeed(this.findFeature(seedId));
    if (!seed) {
      this.msg("请选择边线法兰或切除作为阵列对象");
      return;
    }
    this.ensureSheetHistory();
    const id = this.nextFeatureId++;
    const direction = this.inferPatternDirection();
    const node: SheetHistoryFeature = {
      id,
      name: `阵列(线性)${this.sheetPart.history!.filter((h) => h.type === "linearPattern").length + 1}`,
      type: "linearPattern",
      pattern: this.patternFromSeed(seed, direction, 2, 50),
      dependsOn: [seed.id],
    };
    this.sheetPart.history!.push(node);
    this.patternSeedPick = null;
    this.rebuildSheetSolid();
    this.syncSheetFeatureTree();
    this.selectFeature(id);
    this.msg(`${node.name}：已阵列 ${seed.name}，可改数量、间距、方向和对象`);
  }

  setPatternSeed(patternId: number, seedId: number) {
    if (!this.canEditFeature() || !this.sheetPart?.history) return;
    const pattern = this.sheetPart.history.find((h) => h.id === patternId && h.type === "linearPattern");
    const seed = this.patternableSeed(this.findFeature(seedId));
    if (!pattern?.pattern || !seed) {
      this.msg("阵列对象须是边线法兰或切除");
      return;
    }
    const prev = pattern.pattern;
    pattern.pattern = this.patternFromSeed(seed, prev.direction, prev.count, prev.spacing);
    pattern.dependsOn = [seed.id];
    this.patternSeedPick = null;
    this.rebuildSheetSolid();
    this.syncSheetFeatureTree();
    this.selectedFeatureId = patternId;
    this.refreshFeatureHighlight();
    this.msg(`${pattern.name} 已改为阵列 ${seed.name}`);
    this.emit();
  }

  fitFeature(id?: number) {
    const f = this.findFeature(id ?? this.selectedFeatureId ?? -1);
    if (!f) {
      this.msg("先选中一个特征");
      return;
    }
    const center = f.bbox.min.clone().add(f.bbox.max).multiplyScalar(0.5);
    const radius = Math.max(8, f.bbox.max.clone().sub(f.bbox.min).length() / 2);
    const vHalf = (CAM_FOV_DEG * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    const dist = THREE.MathUtils.clamp(radius / Math.sin(Math.min(vHalf, hHalf)) * 1.35, DIST_MIN, DIST_MAX);
    this.animateCamTo({ tx: center.x, ty: center.y, tz: center.z, yaw: this.cam.yaw, pitch: this.cam.pitch, dist }, 280);
    this.msg(`视图已对准 ${f.name}`);
  }

  private patternableSeed(f: FeatureRecord | null): FeatureRecord | null {
    if (!f || f.sheetFeature?.suppressed) return null;
    if (f.type === "fillet" && f.hostId != null) return this.patternableSeed(this.findFeature(f.hostId));
    if (f.type === "edgeFlange" || f.type === "cut") return f;
    return null;
  }

  private inferPatternDirection(): number[] {
    const c = this.sheetPart?.contour;
    if (!c?.length) return [-1, 0];
    const xs = c.map((p) => p.x), ys = c.map((p) => p.y);
    return Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? [-1, 0] : [0, -1];
  }

  private patternFromSeed(seed: FeatureRecord, direction: number[], count: number, spacing: number): NonNullable<SheetHistoryFeature["pattern"]> {
    const src = seed.sheetFeature;
    if (seed.type === "cut" && src?.holes?.[0]) {
      return { count, spacing, direction, seedRegionId: src.holes[0].regionId, seedHoleIndex: src.holes[0].index, memberIds: [] };
    }
    const region = src?.regions?.[0] ?? seed.id;
    return { count, spacing, direction, seedRegionId: region, memberIds: [] };
  }

  private ensureSheetHistory() {
    if (!this.sheetPart || this.sheetPart.history?.length) return;
    this.sheetPart.history = this.features.filter((f) => f.solid === this.sheetSolid).map((f) => {
      if (f.sheetFeature) return structuredClone(f.sheetFeature);
      if (f.type === "baseFlange") return { id: f.id, name: f.name, type: "baseFlange" as const, regions: [0] };
      return { id: f.id, name: f.name, type: "edgeFlange" as const, regions: [f.id], dependsOn: f.hostId != null ? [f.hostId] : [1] };
    });
  }

  private sheetFeatureIdAtFace(faceId: number): number | null {
    if (!this.sheetSolid) return null;
    const g = this.sheetSolid.mesh.geometry;
    const regions = g.getAttribute("sheetRegion");
    const holes = g.getAttribute("sheetHole");
    const rounded = g.getAttribute("sheetRounded");
    const tris = this.sheetSolid.faceTris.get(faceId);
    if (!regions || !tris?.length) return null;
    const hits = new Map<number, number>();
    for (const t of tris) for (let v = 0; v < 3; v++) {
      const i = t * 3 + v;
      const region = regions.getX(i), hole = holes?.getX(i) ?? -1, round = rounded?.getX(i) ?? -1;
      for (const f of this.features) if (f.solid === this.sheetSolid && matchesSheetFeature(this.sheetSelector(f), region, hole, round)) {
        hits.set(f.id, (hits.get(f.id) ?? 0) + 1);
      }
    }
    let best: { id: number; score: number } | null = null;
    for (const [id, count] of hits) {
      const f = this.findFeature(id);
      const spec = f?.type === "fillet" ? 50 : f?.type === "cut" ? 40 : f?.type === "edgeFlange" ? 30 : f?.type === "linearPattern" ? 20 : 10;
      const score = spec * 1e6 + count;
      if (!best || score > best.score) best = { id, score };
    }
    return best?.id ?? null;
  }

  /** 当前所选面所属的可编辑宿主特征 id（box/extrude） */
  featureIdOfSelectedFace(): number | null {
    if (!this.selected) return null;
    const host = this.features.find(
      (f) => f.solid === this.selected!.solid && (f.type === "box" || f.type === "extrude"),
    );
    return host?.id ?? null;
  }

  /** 重建宿主实体几何（改特征参数/圆角后用），失败返回错误信息 */
  private rebuildHostWithFillets(f: FeatureRecord): string | null {
    if (!f.prism || !f.contourBase) return "该特征缺少构建参数";
    const built = this.hostPrismGeometry(f);
    if ("error" in built) return built.error;
    this.applySolidGeometry(f.solid, built.geo);
    for (const g of this.features) if (g.solid === f.solid) g.bbox = this.solidBBox(f.solid);
    if (this.features.some((g) => g.type === "cutExtrude" && g.solid === f.solid)) {
      void this.replayCutsOnSolid(f.solid);
    }
    return null;
  }

  /** 修改基体尺寸（长×高×宽）：轮廓按中心缩放 + 改挤出深度，已有圆角放不下则拒绝 */
  setBoxSize(id: number, w: number, h: number, d: number) {
    if (!this.canEditFeature()) return;
    const f = this.findFeature(id);
    if (!f || f.type !== "box" || !f.prism || !f.contourBase || !f.size) return;
    const W = clampSize(numOr(w, f.size.x));
    const H = THREE.MathUtils.clamp(numOr(h, f.size.y), DEPTH_MIN, DEPTH_MAX);
    const D = clampSize(numOr(d, f.size.z));
    const base = f.contourBase;
    const curW = Math.max(...base.map((p) => p.x)) - Math.min(...base.map((p) => p.x));
    const curD = Math.max(...base.map((p) => p.y)) - Math.min(...base.map((p) => p.y));
    if (curW < 1e-6 || curD < 1e-6) return;
    const c = new THREE.Vector2();
    for (const p of base) c.add(p);
    c.divideScalar(base.length);
    const newBase = base.map(
      (p) => new THREE.Vector2(c.x + ((p.x - c.x) * W) / curW, c.y + ((p.y - c.y) * D) / curD),
    );
    const rounded = roundedContour(newBase, f.fillets ?? []);
    if ("error" in rounded) {
      this.msg(rounded.error);
      return;
    }
    if (this.hover?.solid === f.solid) this.hover = null;
    f.contourBase = newBase;
    f.prism.depth = H;
    f.size.set(W, H, D);
    this.rebuildHostWithFillets(f);
    this.featureVersion++;
    this.updateDims();
    this.emit();
  }

  /** 修改拉伸特征深度 */
  setExtrudeDepth(id: number, depth: number) {
    if (!this.canEditFeature()) return;
    const f = this.findFeature(id);
    if (!f || f.type !== "extrude" || !f.prism) return;
    const d = THREE.MathUtils.clamp(numOr(depth, f.depth), DEPTH_MIN, DEPTH_MAX);
    if ((f.depth ?? -1) === d) return;
    f.depth = d;
    f.prism.depth = d + PRISM_EMBED;
    if (this.hover?.solid === f.solid) this.hover = null;
    this.rebuildHostWithFillets(f);
    this.featureVersion++;
    this.updateDims();
    this.emit();
  }

  /** 修改拉伸方向（沿草图面法向向外/向内），草图面与轮廓保持不变 */
  setExtrudeDir(id: number, dir: 1 | -1) {
    if (!this.canEditFeature()) return;
    const f = this.findFeature(id);
    if (!f || f.type !== "extrude" || !f.prism || !f.sketchOn) return;
    if (f.dir === dir) return;
    f.dir = dir;
    const zAxis = f.sketchOn.plane.normal.clone().multiplyScalar(dir);
    f.prism.zAxis = zAxis;
    f.prism.origin = f.sketchOn.plane.origin.clone().addScaledVector(zAxis, -PRISM_EMBED);
    if (this.hover?.solid === f.solid) this.hover = null;
    this.rebuildHostWithFillets(f);
    this.featureVersion++;
    this.updateDims();
    this.emit();
  }

  /** 修改矩形草图拉伸的轮廓（草图平面内：中心 + 宽高），圆角按角点序号保留 */
  setExtrudeRectSketch(id: number, cx: number, cy: number, w: number, h: number) {
    const p = this.findFeature(id)?.sketchPrim;
    const cur = p && p.kind === "rect" ? p : null;
    this.setExtrudeSketchPrim(id, {
      kind: "rect",
      cx: clampCoord(numOr(cx, cur?.cx)),
      cy: clampCoord(numOr(cy, cur?.cy)),
      w: clampSize(numOr(w, cur?.w)),
      h: clampSize(numOr(h, cur?.h)),
    });
  }

  /** 修改方管草图拉伸（中心 + 宽高 + 壁厚），圆角按角点序号保留 */
  setExtrudeTubeSketch(id: number, cx: number, cy: number, w: number, h: number, wall: number) {
    const p = this.findFeature(id)?.sketchPrim;
    const cur = p && p.kind === "tube" ? p : null;
    this.setExtrudeSketchPrim(id, {
      kind: "tube",
      cx: clampCoord(numOr(cx, cur?.cx)),
      cy: clampCoord(numOr(cy, cur?.cy)),
      w: clampSize(numOr(w, cur?.w)),
      h: clampSize(numOr(h, cur?.h)),
      wall: clampSize(numOr(wall, cur?.wall)),
    });
  }

  /** 修改圆形草图拉伸的轮廓（中心 + 直径） */
  setExtrudeCircleSketch(id: number, cx: number, cy: number, dia: number) {
    const p = this.findFeature(id)?.sketchPrim;
    const cur = p && p.kind === "circle" ? p : null;
    this.setExtrudeSketchPrim(id, {
      kind: "circle",
      cx: clampCoord(numOr(cx, cur?.cx)),
      cy: clampCoord(numOr(cy, cur?.cy)),
      r: clampSize(numOr(dia, cur ? cur.r * 2 : DIM_MIN)) / 2,
    });
  }

  /** 修改六角形草图拉伸（中心 + 对边距离） */
  setExtrudeHexSketch(id: number, cx: number, cy: number, acrossFlats: number) {
    const p = this.findFeature(id)?.sketchPrim;
    const cur = p && p.kind === "hex" ? p : null;
    this.setExtrudeSketchPrim(id, {
      kind: "hex",
      cx: clampCoord(numOr(cx, cur?.cx)),
      cy: clampCoord(numOr(cy, cur?.cy)),
      r: hexRFromAf(clampSize(numOr(acrossFlats, cur ? hexAf(cur.r) : DIM_MIN))),
    });
  }

  /** 按字段名修改矩形/方管草图拉伸的单个尺寸（特征标注编辑路由用） */
  private setExtrudeSketchValue(id: number, value: number, field: "cx" | "cy" | "w" | "h" | "wall") {
    const f = this.findFeature(id);
    const p = f?.sketchPrim;
    if (!f || !p || (p.kind !== "rect" && p.kind !== "tube")) return;
    const v = field === "cx" || field === "cy" ? clampCoord(value) : clampSize(value);
    this.setExtrudeSketchPrim(id, { ...p, [field]: v });
  }

  private setExtrudeSketchPrim(id: number, prim: SketchPrim) {
    if (!this.canEditFeature()) return;
    const f = this.findFeature(id);
    if (!f || f.type !== "extrude" || !f.prism) return;
    if (!f.sketchPrim) {
      this.msg("自由轮廓特征暂不支持改草图参数（只能改深度/方向）");
      return;
    }
    if (prim.kind !== f.sketchPrim.kind) return;
    if (prim.kind === "tube" && (prim.w - 2 * prim.wall < 1 || prim.h - 2 * prim.wall < 1)) {
      this.msg("壁厚太大：内腔两边至少留 1mm");
      return;
    }
    const fillets = f.fillets ?? [];
    const rounded = roundedContour(primPoints(prim), fillets);
    if ("error" in rounded) {
      this.msg(rounded.error);
      return;
    }
    const innerBase = primInnerPoints(prim);
    if (innerBase) {
      const innerRounded = roundedContour(
        innerBase,
        innerFilletsOf(fillets, prim.kind === "tube" ? prim.wall : 0, primPoints(prim).length),
      );
      if ("error" in innerRounded) {
        this.msg(innerRounded.error);
        return;
      }
    }
    if (this.hover?.solid === f.solid) this.hover = null;
    f.sketchPrim = prim;
    f.contourBase = primPoints(prim);
    f.contourInner = innerBase;
    if (prim.kind === "tube") f.wall = prim.wall;
    this.rebuildHostWithFillets(f);
    this.featureVersion++;
    this.updateDims();
    this.emit();
  }

  /** 修改圆角特征半径：更新宿主圆角列表并重建宿主几何（内腔边半径按 外角 = R + 壁厚 换算） */
  setFilletFeatureRadius(id: number, radius: number) {
    if (!this.canEditFeature()) return;
    const f = this.findFeature(id);
    if (!f || f.type !== "fillet" || f.cornerIndex === undefined) return;
    const host = this.features.find((h) => h.id === f.hostId);
    if (!host || !host.prism || !host.contourBase) return;
    const r = THREE.MathUtils.clamp(numOr(radius, f.radius), 0.2, 1000);
    if ((f.radius ?? -1) === r) return;
    const spec = this.filletSpecForPick(host, f.cornerIndex, r);
    if ("error" in spec) {
      this.msg(spec.error);
      return;
    }
    const outerCi = this.outerCornerIndexOf(host, f.cornerIndex);
    const fillets = (host.fillets ?? []).map((x) =>
      x.cornerIndex === outerCi ? { cornerIndex: outerCi, radius: spec.radius } : x,
    );
    const rounded = this.hostPrismGeometry(host, fillets);
    if ("error" in rounded) {
      this.msg(rounded.error);
      return;
    }
    if (this.hover?.solid === host.solid) this.hover = null;
    host.fillets = fillets;
    f.radius = r;
    this.applySolidGeometry(host.solid, rounded.geo);
    for (const g of this.features) if (g.solid === host.solid) g.bbox = this.solidBBox(host.solid);
    this.featureVersion++;
    this.updateDims();
    this.emit();
  }

  /** 重命名特征：同步更新引用旧名字的草图宿主名（fillet 按 hostId 引用，无需处理） */
  renameFeature(id: number, name: string) {
    if (!this.canEditFeature()) return false;
    const f = this.findFeature(id);
    if (!f) return false;
    const next = name.trim();
    if (!next) {
      this.msg("特征名不能为空");
      return false;
    }
    if (next === f.name) return true;
    const old = f.name;
    f.name = next;
    if(f.sheetFeature)f.sheetFeature.name=next;
    for (const g of this.features) {
      if (g.sketchOn?.hostName === old) g.sketchOn.hostName = next;
    }
    this.featureVersion++;
    this.msg(`已重命名：${old} → ${next}`);
    appendFeudal3dLog("info", `重命名 ${old} → ${next}`, "特征树、代码视图与导出 SolidWorks 已同步使用新名称");
    this.emit();
    return true;
  }

  updateEdgeFlange(
    id: number,
    patch: { length?: number; angleDeg?: number; radius?: number; reverse?: boolean },
  ) {
    if (!this.canEditFeature() || !this.sheetPart) return;
    const f = this.findFeature(id);
    if (!f || f.type !== "edgeFlange" || !f.sheetFlange) return;
    const regionIds=f.sheetFeature?.regions ?? [id];
    const spec = this.sheetPart.flanges.find((x) => x.id === regionIds[0]);
    if (!spec) return;
    if (patch.reverse != null) spec.reverse = patch.reverse;
    if (patch.length != null) spec.length = clampSize(patch.length);
    if (patch.angleDeg != null) spec.angleDeg = THREE.MathUtils.clamp(patch.angleDeg, 1, 179);
    if (patch.radius != null) spec.radius = THREE.MathUtils.clamp(patch.radius, 0.2, 200);
    for(const other of this.sheetPart.flanges.filter(x=>regionIds.includes(x.id) && x!==spec))Object.assign(other,{length:spec.length,angleDeg:spec.angleDeg,radius:spec.radius,reverse:spec.reverse});
    f.sheetFlange = { ...spec };
    this.rebuildSheetSolid();
    this.emit();
  }

  /**
   * 删除特征：
   * 圆角 → 从宿主圆角列表移除并重建宿主；
   * 基体/拉伸 → 删除实体，宿主为它的圆角特征一并删除（画在它上面的子特征保留）。
   */
  deleteFeature(id: number) {
    if (!this.canEditFeature()) return;
    const f = this.findFeature(id);
    if (!f) return;
    if (this.selectedFeatureId === id) this.selectedFeatureId = null;
    if (f.type === "edgeFlange" && this.sheetPart) {
      const drop = new Set<number>([f.id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const fl of this.sheetPart.flanges) {
          if (!drop.has(fl.id) && drop.has(fl.parentId)) {
            drop.add(fl.id);
            grew = true;
          }
        }
      }
      this.sheetPart.flanges = this.sheetPart.flanges.filter((x) => !drop.has(x.id));
      this.features = this.features.filter((g) => g.type !== "edgeFlange" || !drop.has(g.id));
      this.rebuildSheetSolid();
      this.msg(`已删除 ${f.name}`);
      appendFeudal3dLog("info", `删除 ${f.name}`, "钣金按剩余法兰重建");
    } else if (f.type === "baseFlange") {
      this.sheetPart = null;
      this.sheetSolid = null;
      this.sheetEdges = [];
      this.features = [];
      if (f.solid) {
        const si = this.solids.indexOf(f.solid);
        if (si >= 0) this.solids.splice(si, 1);
        if (this.selected?.solid === f.solid) this.selected = null;
        if (this.hover?.solid === f.solid) this.hover = null;
        this.scene.remove(f.solid.mesh);
        this.disposeSolid(f.solid);
      }
      this.msg(`已删除 ${f.name}，钣金件已清空`);
      appendFeudal3dLog("info", `删除 ${f.name}`, "边线法兰一并删除");
    } else if (f.type === "fillet") {
      const host = this.features.find((h) => h.id === f.hostId);
      if (host && host.prism && host.contourBase) {
        if (this.hover?.solid === host.solid) this.hover = null;
        const outerCi = this.outerCornerIndexOf(host, f.cornerIndex);
        host.fillets = (host.fillets ?? []).filter((x) => x.cornerIndex !== outerCi);
        this.rebuildPrismSolid(host);
        for (const g of this.features) if (g.solid === host.solid) g.bbox = this.solidBBox(host.solid);
      }
      this.features.splice(this.features.indexOf(f), 1);
      this.msg(`已删除 ${f.name}`);
      appendFeudal3dLog("info", `删除 ${f.name}`, `宿主 ${host?.name ?? ""} 按剩余圆角重建`);
    } else if (f.type === "cutExtrude") {
      const host = this.features.find((h) => h.id === f.hostId);
      this.features.splice(this.features.indexOf(f), 1);
      if (host) {
        if (this.hover?.solid === host.solid) this.hover = null;
        this.rebuildPrismSolid(host);
        for (const g of this.features) if (g.solid === host.solid) g.bbox = this.solidBBox(host.solid);
      }
      this.msg(`已删除 ${f.name}（切口已还原）`);
      appendFeudal3dLog("info", `删除 ${f.name}`, `宿主 ${host?.name ?? ""} 按剩余切除重建`);
    } else {
      const solid = f.solid;
      this.features = this.features.filter(
        (g) => g !== f && !(g.type === "fillet" && g.hostId === f.id) && !(g.type === "cutExtrude" && g.hostId === f.id),
      );
      const si = this.solids.indexOf(solid);
      if (si >= 0) this.solids.splice(si, 1);
      if (this.pendingSketch?.hostSolid === solid) this.clearPendingSketch();
      if (this.selected?.solid === solid) this.selected = null;
      if (this.hover?.solid === solid) this.hover = null;
      this.scene.remove(solid.mesh);
      this.disposeSolid(solid);
      this.msg(`已删除 ${f.name}（画在它上面的特征保留）`);
      appendFeudal3dLog("info", `删除 ${f.name}`, "其上的圆角一并删除，画在它上面的特征保留");
    }
    this.refreshFeatureHighlight();
    this.updateDims();
    this.featureVersion++;
    this.emit();
  }

  private disposeSolid(solid: Solid) {
    this.ghostSolids.delete(solid);
    solid.mesh.geometry.dispose();
    (solid.mesh.material as THREE.Material).dispose();
    solid.mesh.children.forEach((child) => {
      if (child instanceof THREE.LineSegments) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    });
  }

  /** 重绘一个实体的顶点色（底色 + 选中面 + 悬停面） */
  private repaint(solid: Solid) {
    const attr = solid.mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i] = this.baseColor.r;
      arr[i + 1] = this.baseColor.g;
      arr[i + 2] = this.baseColor.b;
    }
    const feature=this.selectedFeatureId==null?null:this.findFeature(this.selectedFeatureId);
    if(feature?.solid===solid && solid===this.sheetSolid){
      const geometry=solid.mesh.geometry,regions=geometry.getAttribute('sheetRegion'),holes=geometry.getAttribute('sheetHole'),rounded=geometry.getAttribute('sheetRounded');
      if(regions){
        const selector=this.sheetSelector(feature),color=new THREE.Color(COLOR_SELECTED);
        for(let i=0;i<regions.count;i++)if(matchesSheetFeature(selector,regions.getX(i),holes?.getX(i)??-1,rounded?.getX(i)??-1)){
          arr[i*3]=color.r;arr[i*3+1]=color.g;arr[i*3+2]=color.b;
        }
      }
    }
    if (this.selected?.solid === solid) this.writeFaceColor(arr, solid, this.selected.faceId, COLOR_SELECTED);
    if (this.mode === "measure") {
      for (const f of this.measureFaces) {
        if (f.solid === solid) this.writeFaceColor(arr, solid, f.faceId, COLOR_SELECTED);
      }
    }
    if (this.hover && this.hover.solid === solid) {
      const same =
        (this.selected && this.selected.solid === solid && this.selected.faceId === this.hover.faceId) ||
        (this.mode === "measure" && this.measureFaces.some((f) => f.solid === solid && f.faceId === this.hover!.faceId));
      if (!same) this.writeFaceColor(arr, solid, this.hover.faceId, COLOR_HOVER);
    }
    attr.needsUpdate = true;
  }

  private writeFaceColor(arr: Float32Array, solid: Solid, faceId: number, cssColor: string) {
    const c = new THREE.Color(cssColor);
    const tris = solid.faceTris.get(faceId);
    if (!tris) return;
    for (const t of tris) {
      for (let v = 0; v < 3; v++) {
        const i = (t * 3 + v) * 3;
        arr[i] = c.r;
        arr[i + 1] = c.g;
        arr[i + 2] = c.b;
      }
    }
  }

  /** 由选中面推出草图平面（面重心为原点、朝外法线、正交切向轴） */
  private sketchPlaneOf(solid: Solid, faceId: number): SketchPlane | null {
    if(solid.surfaces?.get(faceId)?.kind!=="plane")return null;
    const tris = solid.faceTris.get(faceId);
    if (!tris || tris.length === 0) return null;
    const pos = solid.mesh.geometry.getAttribute("position");
    const nAcc = new THREE.Vector3();
    const pAcc = new THREE.Vector3();
    let vCount = 0;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const cr = new THREE.Vector3();
    for (const t of tris) {
      a.fromBufferAttribute(pos, t * 3);
      b.fromBufferAttribute(pos, t * 3 + 1);
      c.fromBufferAttribute(pos, t * 3 + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      cr.crossVectors(ab, ac); // 长度 = 2×三角形面积，天然按面积加权
      nAcc.add(cr);
      pAcc.add(a).add(b).add(c);
      vCount += 3;
    }
    if (nAcc.lengthSq() < 1e-12) return null;
    const normal = nAcc.normalize();
    const origin = pAcc.multiplyScalar(1 / vCount);
    // 保证法线朝外
    if (normal.dot(origin.clone().sub(solid.center)) < 0) normal.negate();
    // 构造正交基：选一个与法线不太平行的世界轴
    const aux = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const xAxis = new THREE.Vector3().crossVectors(aux, normal).normalize();
    const yAxis = new THREE.Vector3().crossVectors(normal, xAxis).normalize();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
    return { origin, xAxis, yAxis, normal, plane };
  }

  private planeToLocal(p: THREE.Vector3): THREE.Vector2 {
    const s = this.sketch!;
    const d = p.clone().sub(s.origin);
    return new THREE.Vector2(d.dot(s.xAxis), d.dot(s.yAxis));
  }

  private planeToWorld(v: THREE.Vector2): THREE.Vector3 {
    const s = this.sketch!;
    return s.origin
      .clone()
      .addScaledVector(s.xAxis, v.x)
      .addScaledVector(s.yAxis, v.y)
      .addScaledVector(s.normal, 0.25);
  }

  /** 同 planeToWorld，但用显式平面（保留草图在退出草图后仍要显示，此时 this.sketch 已为 null） */
  private planeToWorldOn(plane: SketchPlane, v: THREE.Vector2): THREE.Vector3 {
    return plane.origin
      .clone()
      .addScaledVector(plane.xAxis, v.x)
      .addScaledVector(plane.yAxis, v.y)
      .addScaledVector(plane.normal, 0.25);
  }

  /** 当前草图轮廓：图元（矩形/圆形）展开成点，或自由绘制多边形 */
  private get contour(): THREE.Vector2[] {
    if (this.prim) return primPoints(this.prim);
    return this.polygon;
  }

  /** 切换草图工具：保留已完成图形，仅取消进行中的拖拽/笔画；进「移动」时保留图元以便改尺寸/拖动 */
  /** 手柄十字键 ←/→：在绘制工具序列里循环切换（仅草图模式调用） */
  private cycleDrawTool(dir: number) {
    const list = DRAW_TOOLS;
    const cur = list.indexOf(this.tool);
    const next = list[(((cur < 0 ? 0 : cur) + dir) % list.length + list.length) % list.length];
    this.setTool(next);
  }

  /** 上一次使用的绘制工具（选中模式切回绘画时恢复） */
  private lastDrawTool: Feudal3dTool = "free";

  /** 草图「绘画 / 选中」模式切换：选中模式即移动工具（点线选图形、拖手柄/顶点移动、框选） */
  toggleSketchPick() {
    if (this.mode !== "sketch" && this.sketchIntent !== "edit") return;
    if (this.tool === "move") {
      this.setTool(this.lastDrawTool ?? "free");
      this.msg("绘画模式：拖动画图形，自动识别圆/矩形；点线选中改尺寸");
    } else {
      this.lastDrawTool = this.tool;
      this.setTool("move");
      this.msg("选中模式：点线选图形（Ctrl 加选），拖中心手柄移动（近原点吸附），框选/拖顶点细调；再按 S 回绘画");
    }
  }

  setTool(tool: Feudal3dTool) {
    if (tool === this.tool) return;
    if (tool !== "move") this.lastDrawTool = tool;
    this.tool = tool;
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.pendingTap = null;
    if (tool === "move") {
      // 丢弃未完成的过小预览，已完成图元留着供移动与标注
      if (this.prim && !this.primIsValid(this.prim)) this.prim = null;
      this.canvas.style.cursor = "default";
      this.clearMoveSnap(false);
    } else {
      this.stashPrimIntoPolys();
      this.sketchEntitySel = false;
      this.clearMultiSelection();
      this.selectedSketchPts = [];
      this.selectedSketchSegs = [];
      this.clearMoveSnap(false);
      this.canvas.style.cursor = "crosshair";
    }
    this.updateDims();
    this.updateSketchObjects();
    this.msg(
      tool === "rect"
        ? "矩形：在面上按住拖动画出矩形，松开生成宽/高与距面左下角位置标注（点击可改）"
        : tool === "circle"
          ? "圆形：按住从圆心拖出半径，松开生成直径与圆心距面左下角位置标注（点击可改）"
          : tool === "tube"
            ? "方管：按住拖出外框，壁厚在底栏设置；生成即带内外圆角（内角默认 R1，外角自动 R内+壁厚），可在倒圆角面板修改"
            : tool === "hex"
              ? "六角形：按住从中心拖出外接半径，松开生成对边距离与中心位置标注（点击可改）"
              : tool === "sprocket"
                ? "链轮：按住从中心拖出齿顶圆半径，齿数在底栏设置；拉伸后齿顶自带两侧倒角，不再是方棱柱"
                : tool === "move"
                  ? "移动：先点参考点，再拖到目标；原点(0,0)始终可吸附，靠近其它顶点也会吸附。手柄：准星+A 选点/确认"
                  : tool === "polyline"
                    ? "多段线：拖动一笔画任意形状，或点按逐个加角点；不做圆/矩形识别"
                    : "自由绘制：拖动一笔画出轮廓，自动识别圆/矩形；要画任意形状请选「多段线」",
    );
    this.emit();
  }

  /** 图元尺寸是否达到可固定的下限 */
  private primIsValid(prim: SketchPrim): boolean {
    return prim.kind === "circle" || prim.kind === "hex" || prim.kind === "sprocket"
      ? prim.r >= 1
      : prim.w >= 2 && prim.h >= 2;
  }

  /** 形状/轮廓固定到 2D 后的收尾：留在当前绘制工具可连续画下一个；取消选中让尺寸收起 */
  private settleDrawState() {
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.pendingTap = null;
    this.pendingPrimTap = null;
    this.sketchEntitySel = false;
    this.clearMultiSelection();
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.canvas.style.cursor = "crosshair";
    this.updateDims();
    this.emit();
  }

  /** 点击尺寸标注进入编辑（label 内替换为输入框，回车/失焦提交）；已有编辑器先提交再开新的 */
  private beginDimEdit(id: string, el?: HTMLDivElement) {
    if (this.primDrag) return;
    // 点了尺寸就变成正式选中，移开指针不再自动取消
    this.centerArm = null;
    if (this.dimEditing) {
      // 直接点下一个尺寸：按失焦提交关掉当前编辑器（会整体重建标签）
      this.dimEditDone?.(true);
      if (this.dimEditing) {
        this.dimEditing = false;
        this.updateDims();
      }
    }
    if (id === "measure-dist") return;
    // 提交重建后传入的 el 可能已脱离 DOM，按 id 找回当前节点
    const live = el && el.isConnected ? el : this.dimLabels.find((l) => l.id === id && l.el.isConnected)?.el;
    if (!live) return;
    if (id.startsWith("feat-")) {
      this.beginFeatureDimEdit(id, live);
      return;
    }
    if (id.startsWith("chain-")) {
      this.beginChainDimEdit(id, live);
      return;
    }
    const prim = this.prim;
    const ref = this.placementRef();
    if (!prim && (id === "poly-px" || id === "poly-py") && this.polygon.length) {
      const b = this.contourBounds(this.polygon);
      this.mountDimInput(live, id === "poly-px" ? b.x0 - ref.u : b.y0 - ref.v, true, String(DIM_MIN), (v) => this.applyDimEdit(id, v));
      return;
    }
    if (!prim) return;
    let value: number;
    let isPosDim = false;
    if (prim.kind === "rect" || prim.kind === "tube") {
      if (id === "rect-w") value = prim.w;
      else if (id === "rect-h") value = prim.h;
      else if (id === "tube-wall" && prim.kind === "tube") value = prim.wall;
      else if (id === "rect-px") {
        isPosDim = true;
        value = prim.cx - prim.w / 2 - ref.u;
      } else if (id === "rect-py") {
        isPosDim = true;
        value = prim.cy - prim.h / 2 - ref.v;
      } else return;
    } else if (prim.kind === "hex") {
      if (id === "hex-af") value = hexAf(prim.r);
      else if (id === "hex-px") {
        isPosDim = true;
        value = prim.cx - ref.u;
      } else if (id === "hex-py") {
        isPosDim = true;
        value = prim.cy - ref.v;
      } else return;
    } else if (prim.kind === "sprocket") {
      if (id === "sprocket-d") value = prim.r * 2;
      else if (id === "sprocket-z") value = prim.teeth;
      else if (id === "sprocket-px") {
        isPosDim = true;
        value = prim.cx - ref.u;
      } else if (id === "sprocket-py") {
        isPosDim = true;
        value = prim.cy - ref.v;
      } else return;
    } else {
      if (id === "circle-d") value = prim.r * 2;
      else if (id === "circle-px") {
        isPosDim = true;
        value = prim.cx - ref.u;
      } else if (id === "circle-py") {
        isPosDim = true;
        value = prim.cy - ref.v;
      } else return;
    }
    this.mountDimInput(live, value, isPosDim, String(DIM_MIN), (v) => this.applyDimEdit(id, v));
  }

  /** 特征标注编辑：从特征记录读当前值 */
  private beginFeatureDimEdit(id: string, el: HTMLDivElement) {
    const f = this.selectedFeatureId !== null ? this.findFeature(this.selectedFeatureId) : null;
    if (!f) return;
    let value = 0;
    let isPosDim = false;
    let min = String(DIM_MIN);
    if (f.type === "box" && f.size) {
      if (id === "feat-box-w") value = f.size.x;
      else if (id === "feat-box-h") value = f.size.y;
      else if (id === "feat-box-d") value = f.size.z;
      else return;
    } else if (f.type === "extrude") {
      const p = f.sketchPrim;
      if (id === "feat-ex-depth") {
        value = f.depth ?? DIM_MIN;
      } else if (p && (p.kind === "rect" || p.kind === "tube")) {
        if (id === "feat-ex-w") value = p.w;
        else if (id === "feat-ex-h") value = p.h;
        else if (id === "feat-ex-wall" && p.kind === "tube") value = p.wall;
        else if (id === "feat-ex-cx") {
          isPosDim = true;
          value = p.cx;
        } else if (id === "feat-ex-cy") {
          isPosDim = true;
          value = p.cy;
        } else return;
      } else if (p && p.kind === "circle") {
        if (id === "feat-ex-dia") value = p.r * 2;
        else if (id === "feat-ex-cx") {
          isPosDim = true;
          value = p.cx;
        } else if (id === "feat-ex-cy") {
          isPosDim = true;
          value = p.cy;
        } else return;
      } else if (p && p.kind === "hex") {
        if (id === "feat-ex-af") value = hexAf(p.r);
        else if (id === "feat-ex-cx") {
          isPosDim = true;
          value = p.cx;
        } else if (id === "feat-ex-cy") {
          isPosDim = true;
          value = p.cy;
        } else return;
      } else return;
    } else if (f.type === "fillet") {
      if (id !== "feat-fl-r") return;
      value = f.radius ?? DIM_MIN;
      min = "0.2";
    } else return;
    this.mountDimInput(el, value, isPosDim, min, (v) => this.applyFeatureDimEdit(id, v));
  }

  /** 在标注文字位置挂一个输入框，回车/失焦提交、Esc 取消；下方附带虚拟数字键盘（触屏不唤起系统软键盘） */
  private mountDimInput(
    el: HTMLDivElement,
    value: number,
    isPosDim: boolean,
    min: string,
    onCommit: (v: number) => void,
  ) {
    const input = document.createElement("input");
    // 用 text：number 输入框会把 "45." 这类带尾点的中间态清成空串，虚拟键盘就输不了小数点
    input.type = "text";
    input.inputMode = "none";
    input.value = fmtDim(value);
    input.min = isPosDim ? String(-DIM_MAX) : min;
    input.step = "1";
    input.style.width = "72px";
    input.style.font = "inherit";
    input.style.fontSize = "12px";
    input.style.textAlign = "center";
    input.style.border = "1px solid #d97706";
    input.style.borderRadius = "999px";
    input.style.padding = "1px 6px";
    input.style.outline = "none";
    input.style.color = "#92400e";
    this.dimEditing = true;
    el.style.padding = "0";
    // 标签的 transform 会创建层叠上下文，键盘的 z-index 出不去；
    // 编辑期把整个标签抬到其余标注之上，键盘才不会被后创建的标签盖住
    el.style.zIndex = "40";
    const pad: HTMLDivElement[] = [];
    const done = (commit: boolean) => {
      if (!this.dimEditing) return;
      this.dimEditing = false;
      this.dimEditDone = null;
      el.style.zIndex = "";
      pad.forEach((p) => p.remove());
      const v = parseFloat(input.value);
      if (commit && Number.isFinite(v)) onCommit(v);
      else this.updateDims();
    };
    this.dimEditDone = done;
    // fresh：编辑器刚打开，键盘首键替换预填值；物理键盘一打字也退出 fresh
    const padState = { fresh: true };
    const keypad = this.buildDimKeypad(input, () => done(true), () => done(false), padState);
    pad.push(keypad);
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") done(true);
      else if (ev.key === "Escape") done(false);
    });
    // 物理键盘输入过滤：只留数字、一个小数点、开头一个负号
    input.addEventListener("input", () => {
      padState.fresh = false;
      let v = input.value.replace(/[^\d.-]/g, "");
      const dot = v.indexOf(".");
      if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, "");
      const neg = v.startsWith("-");
      v = (neg ? "-" : "") + v.slice(neg ? 1 : 0).replace(/-/g, "");
      if (v !== input.value) input.value = v;
    });
    input.addEventListener("blur", () => done(true));
    input.addEventListener("click", (ev) => ev.stopPropagation());
    input.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    el.replaceChildren(input, keypad);
    this.clampDimKeypad(keypad);
    input.focus();
    input.select();
  }

  /** 尺寸输入框下方的虚拟数字键盘：触屏/鼠标都可直接点按输入；fresh 期首键替换预填值 */
  private buildDimKeypad(
    input: HTMLInputElement,
    commit: () => void,
    cancel: () => void,
    padState: { fresh: boolean },
  ): HTMLDivElement {
    const el = document.createElement("div");
    const s = el.style;
    s.position = "absolute";
    s.top = "calc(100% + 6px)";
    s.left = "50%";
    s.transform = "translateX(-50%)";
    s.display = "grid";
    s.gridTemplateColumns = "repeat(4, 42px)";
    s.gap = "5px";
    s.padding = "6px";
    s.borderRadius = "10px";
    s.border = "1px solid #d97706";
    s.background = "rgba(255,251,235,0.97)";
    s.boxShadow = "0 4px 14px rgba(0,0,0,0.18)";
    s.zIndex = "30";
    s.userSelect = "none";
    s.setProperty("-webkit-touch-callout", "none");
    const cur = () => input.value;
    const set = (t: string) => {
      input.value = t;
    };
    const digit = (d: string) => {
      // 编辑器刚打开：首键直接替换预填的当前值（计算器习惯，不用先按 C）
      if (padState.fresh) {
        set(d);
        padState.fresh = false;
        return;
      }
      const v = cur();
      set(v === "" || v === "0" ? d : v === "-0" ? "-" + d : v + d);
    };
    const key = (text: string, act: () => void, kind?: "ok" | "cancel") => {
      const b = document.createElement("div");
      b.textContent = text;
      const bs = b.style;
      bs.height = "34px";
      bs.display = "flex";
      bs.alignItems = "center";
      bs.justifyContent = "center";
      bs.borderRadius = "7px";
      bs.fontSize = "14px";
      bs.fontWeight = "600";
      bs.cursor = "pointer";
      bs.touchAction = "manipulation";
      if (kind === "ok") {
        bs.background = "#d97706";
        bs.color = "#fff";
      } else if (kind === "cancel") {
        bs.background = "#e5e7eb";
        bs.color = "#374151";
      } else {
        bs.background = "#fff";
        bs.color = "#1f2937";
        bs.border = "1px solid #e5e7eb";
      }
      b.addEventListener("pointerdown", (ev) => {
        // preventDefault：别把焦点从输入框抢走（blur 会触发提前提交）
        ev.preventDefault();
        ev.stopPropagation();
        act();
      });
      b.addEventListener("pointerup", (ev) => ev.stopPropagation());
      b.addEventListener("contextmenu", (ev) => ev.preventDefault());
      el.appendChild(b);
    };
    for (const d of ["7", "8", "9"]) key(d, () => digit(d));
    key("⌫", () => {
      padState.fresh = false;
      set(cur().slice(0, -1));
    });
    for (const d of ["4", "5", "6"]) key(d, () => digit(d));
    key("C", () => {
      padState.fresh = false;
      set("");
    });
    for (const d of ["1", "2", "3"]) key(d, () => digit(d));
    key(".", () => {
      if (padState.fresh) {
        set("0.");
        padState.fresh = false;
        return;
      }
      const v = cur();
      if (!v.includes(".")) set(v === "" ? "0." : v === "-" ? "-0." : v + ".");
    });
    key("±", () => {
      const v = cur();
      if (v !== "" && v !== "0") set(v.startsWith("-") ? v.slice(1) : "-" + v);
    });
    key("0", () => digit("0"));
    key("取消", cancel, "cancel");
    key("确定", commit, "ok");
    return el;
  }

  /** 键盘贴到视口边缘时翻转/平移，避免伸出画布外点不到 */
  private clampDimKeypad(pad: HTMLDivElement) {
    const area = this.labelLayer.getBoundingClientRect();
    const r = pad.getBoundingClientRect();
    const s = pad.style;
    if (r.bottom > area.bottom - 6) {
      s.top = "auto";
      s.bottom = "calc(100% + 6px)";
    }
    if (r.right > area.right - 6) {
      s.left = "auto";
      s.transform = "none";
      s.right = "0";
    } else if (r.left < area.left + 6) {
      s.left = "0";
      s.transform = "none";
    }
  }

  /** 修改尺寸/位置数值：几何即时重建 */
  applyDimEdit(id: string, value: number) {
    if (id.startsWith("feat-")) {
      this.applyFeatureDimEdit(id, value);
      return;
    }
    this.pushSketchUndo();
    const prim = this.prim;
    const ref = this.placementRef();
    if (!prim) {
      if ((id === "poly-px" || id === "poly-py") && this.polygon.length) {
        const b = this.contourBounds(this.polygon);
        const dx = id === "poly-px" ? value - (b.x0 - ref.u) : 0;
        const dy = id === "poly-py" ? value - (b.y0 - ref.v) : 0;
        this.translateSketch(dx, dy);
      }
      return;
    }
    if (prim.kind === "rect" || prim.kind === "tube") {
      if (id === "rect-w") prim.w = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX);
      else if (id === "rect-h") prim.h = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX);
      else if (id === "tube-wall" && prim.kind === "tube")
        prim.wall = clampSize(value);
      else if (id === "rect-px")
        prim.cx = ref.u + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX) + prim.w / 2;
      else if (id === "rect-py")
        prim.cy = ref.v + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX) + prim.h / 2;
    } else if (prim.kind === "hex") {
      if (id === "hex-af") prim.r = hexRFromAf(THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX));
      else if (id === "hex-px")
        prim.cx = ref.u + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
      else if (id === "hex-py")
        prim.cy = ref.v + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
    } else if (prim.kind === "sprocket") {
      if (id === "sprocket-d") prim.r = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX) / 2;
      else if (id === "sprocket-z") {
        prim.teeth = Math.round(THREE.MathUtils.clamp(value, 6, 120));
        this.sprocketTeeth = prim.teeth;
      } else if (id === "sprocket-px")
        prim.cx = ref.u + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
      else if (id === "sprocket-py")
        prim.cy = ref.v + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
    } else {
      if (id === "circle-d") prim.r = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX) / 2;
      else if (id === "circle-px")
        prim.cx = ref.u + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
      else if (id === "circle-py")
        prim.cy = ref.v + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
    }
    this.updateDims();
    this.updateSketchObjects();
    if (this.mode === "extrude" || this.mode === "baseFlange") this.rebuildPreview();
    this.emit();
  }

  /** 特征标注提交：路由到对应特征的参数 setter（内部自带钳制与重建） */
  private applyFeatureDimEdit(id: string, value: number) {
    const f = this.selectedFeatureId !== null ? this.findFeature(this.selectedFeatureId) : null;
    if (!f) return;
    if (f.type === "box" && f.size) {
      if (id === "feat-box-w") this.setBoxSize(f.id, value, f.size.y, f.size.z);
      else if (id === "feat-box-h") this.setBoxSize(f.id, f.size.x, value, f.size.z);
      else if (id === "feat-box-d") this.setBoxSize(f.id, f.size.x, f.size.y, value);
      return;
    }
    if (f.type === "extrude") {
      const p = f.sketchPrim;
      if (id === "feat-ex-depth") {
        this.setExtrudeDepth(f.id, value);
      } else if (p && (p.kind === "rect" || p.kind === "tube")) {
        if (id === "feat-ex-w") this.setExtrudeSketchValue(f.id, value, "w");
        else if (id === "feat-ex-h") this.setExtrudeSketchValue(f.id, value, "h");
        else if (id === "feat-ex-cx") this.setExtrudeSketchValue(f.id, value, "cx");
        else if (id === "feat-ex-cy") this.setExtrudeSketchValue(f.id, value, "cy");
        else if (id === "feat-ex-wall") this.setExtrudeSketchValue(f.id, value, "wall");
      } else if (p && p.kind === "circle") {
        if (id === "feat-ex-dia") this.setExtrudeCircleSketch(f.id, p.cx, p.cy, value);
        else if (id === "feat-ex-cx") this.setExtrudeCircleSketch(f.id, value, p.cy, p.r * 2);
        else if (id === "feat-ex-cy") this.setExtrudeCircleSketch(f.id, p.cx, value, p.r * 2);
      } else if (p && p.kind === "hex") {
        if (id === "feat-ex-af") this.setExtrudeHexSketch(f.id, p.cx, p.cy, value);
        else if (id === "feat-ex-cx") this.setExtrudeHexSketch(f.id, value, p.cy, hexAf(p.r));
        else if (id === "feat-ex-cy") this.setExtrudeHexSketch(f.id, p.cx, value, hexAf(p.r));
      }
      return;
    }
    if (f.type === "fillet" && id === "feat-fl-r") {
      this.setFilletFeatureRadius(f.id, value);
    }
  }

  /** 当前显示链尺寸的轮廓链（选中主轮廓 + 附加轮廓），与 updateDims 的 chainTargets 一致 */
  private chainTargetsNow(): THREE.Vector2[][] {
    const targets: THREE.Vector2[][] = [];
    if (this.selPoly && this.polygon.length >= 3) targets.push(this.polygon);
    for (const i of this.selExtras) {
      const pts = this.extraPolys[i];
      if (pts && pts.length >= 3) targets.push(pts);
    }
    return targets;
  }

  /** 链尺寸编辑（自由绘制的近似圆/多边形轮廓）：近似圆显示 ⌀/位置，其余显示宽高/位置 */
  private beginChainDimEdit(id: string, el: HTMLDivElement) {
    const key = id.slice("chain-".length);
    const targets = this.chainTargetsNow();
    if (!targets.length) return;
    const pts = targets.flat();
    const b = this.contourBounds(pts);
    const circ = chainCircleFit(pts);
    const ref = this.placementRef();
    let value: number;
    let isPosDim = false;
    if (key === "d") {
      if (!circ) return;
      value = circ.r * 2;
    } else if (key === "w") value = b.x1 - b.x0;
    else if (key === "h") value = b.y1 - b.y0;
    else if (key === "px") {
      isPosDim = true;
      value = (circ ? circ.cx : (b.x0 + b.x1) / 2) - ref.u;
    } else if (key === "py") {
      isPosDim = true;
      value = (circ ? circ.cy : (b.y0 + b.y1) / 2) - ref.v;
    } else return;
    this.mountDimInput(el, value, isPosDim, String(DIM_MIN), (v) => this.applyChainDimEdit(key, v));
  }

  /** 链尺寸提交：⌀/宽/高按比例缩放选中链，位置尺寸整体平移 */
  private applyChainDimEdit(key: string, value: number) {
    const targets = this.chainTargetsNow();
    if (!targets.length) return;
    const all = targets.flat();
    const b = this.contourBounds(all);
    if (key === "px" || key === "py") {
      const ref = this.placementRef();
      const circ = chainCircleFit(all);
      const cur = key === "px"
        ? circ ? circ.cx : (b.x0 + b.x1) / 2
        : circ ? circ.cy : (b.y0 + b.y1) / 2;
      const want = (key === "px" ? ref.u : ref.v) + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
      const d = want - cur;
      for (const p of all) {
        if (key === "px") p.x += d;
        else p.y += d;
      }
    } else if (key === "d") {
      const circ = chainCircleFit(all);
      if (!circ) return;
      const s = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX) / 2 / circ.r;
      for (const p of all) {
        p.x = circ.cx + (p.x - circ.cx) * s;
        p.y = circ.cy + (p.y - circ.cy) * s;
      }
    } else if (key === "w" || key === "h") {
      const old = key === "w" ? b.x1 - b.x0 : b.y1 - b.y0;
      if (old < 1e-6) return;
      const s = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX) / old;
      const c = key === "w" ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2;
      for (const p of all) {
        if (key === "w") p.x = c + (p.x - c) * s;
        else p.y = c + (p.y - c) * s;
      }
    }
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  /** 标注平面坐标 → 世界坐标（沿法线抬高一点避免与面冲突）；特征编辑时用 dimFrame */
  private dimWorld(v: THREE.Vector2, lift = 0.3): THREE.Vector3 {
    const s = this.dimFrame ?? this.sketch;
    if (!s) return new THREE.Vector3();
    return s.origin
      .clone()
      .addScaledVector(s.xAxis, v.x)
      .addScaledVector(s.yAxis, v.y)
      .addScaledVector(s.normal, lift);
  }

  /** 重建尺寸标注：选择模式下选中特征 → 显示该特征的标注；草图/拉伸态显示当前图元标注 */
  private updateDims() {
    for (const child of [...this.dimGroup.children]) {
      this.dimGroup.remove(child);
      const obj = child as THREE.Mesh | THREE.Line;
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
    for (const l of this.dimLabels) l.el.remove();
    this.dimLabels = [];
    this.dimFrame = null;
    if (this.mode === "measure") {
      this.buildMeasureDims();
      this.dimsActive = this.dimGroup.children.length > 0 || this.dimLabels.length > 0;
      this.dimGroup.visible = this.dimsActive;
      return;
    }
    const feat =
      this.mode === "select" && this.selectedFeatureId !== null
        ? this.findFeature(this.selectedFeatureId)
        : null;
    if (feat) {
      this.buildFeatureDims(feat);
      this.dimsActive = this.dimGroup.children.length > 0 || this.dimLabels.length > 0;
      this.dimGroup.visible = this.dimsActive;
      return;
    }
    // 草图模式下：点到线/面选中后才显示尺寸（拉伸等编辑态保持常显）
    const sketchSelected = this.sketchHasSelection();
    const show =
      this.sketch !== null &&
      (this.mode === "sketch" || this.mode === "extrude" || this.mode === "baseFlange") &&
      (this.mode === "sketch" ? sketchSelected : true) &&
      (this.prim !== null || this.polygon.length >= 1);
    this.dimGroup.visible = show;
    this.dimsActive = show;
    if (!show) return;
    // 选中实体的中心手柄（updateSketchObjects 里渲染成屏幕等大的圆点）
    this.centerHandles = [];
    if (this.sketchEntitySel && this.prim) {
      this.centerHandles.push({ sel: "prim", x: this.prim.cx, y: this.prim.cy });
    }
    if (this.selPoly && this.polygon.length >= 3) {
      const b = this.contourBounds(this.polygon);
      this.centerHandles.push({ sel: "poly", x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
    }
    for (const i of this.selExtras) {
      const pts = this.extraPolys[i];
      if (!pts || pts.length < 3) continue;
      const b = this.contourBounds(pts);
      this.centerHandles.push({ sel: i, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
    }
    // 尺寸跟选中走：选中图元 → 图元尺寸；选中轮廓链（含并入的旧图形，如先画的圆）→ 该链自己的尺寸；
    // 只选线段/顶点时不显示尺寸（否则点这个圆显示的是"另一个圆"的）
    const prim = this.prim;
    const primDims = this.mode !== "sketch" || (this.sketchEntitySel && prim !== null);
    const chainTargets: THREE.Vector2[][] = [];
    if (this.mode === "sketch" && !primDims) {
      if (this.selPoly && this.polygon.length >= 3) chainTargets.push(this.polygon);
      for (const i of this.selExtras) {
        const pts = this.extraPolys[i];
        if (pts && pts.length >= 3) chainTargets.push(pts);
      }
    }
    if (prim && primDims && (prim.kind === "rect" || prim.kind === "tube")) {
      const { cx, cy, w, h } = prim;
      const x0 = cx - w / 2;
      const x1 = cx + w / 2;
      const y0 = cy - h / 2;
      const y1 = cy + h / 2;
      // 宽度标注：底边下方
      this.addLinearDim(
        new THREE.Vector2(x0, y0),
        new THREE.Vector2(x1, y0),
        new THREE.Vector2(x0, y0 - DIM_OFFSET),
        new THREE.Vector2(x1, y0 - DIM_OFFSET),
        new THREE.Vector2(cx, y0 - DIM_OFFSET),
        `宽 ${fmtDim(w)}`,
        "rect-w",
      );
      // 高度标注：右侧
      this.addLinearDim(
        new THREE.Vector2(x1, y0),
        new THREE.Vector2(x1, y1),
        new THREE.Vector2(x1 + DIM_OFFSET, y0),
        new THREE.Vector2(x1 + DIM_OFFSET, y1),
        new THREE.Vector2(x1 + DIM_OFFSET, cy),
        `高 ${fmtDim(h)}`,
        "rect-h",
      );
      // 放置位置：相对原点或已有面左下角
      const ref = this.placementRef();
      this.addLinearDim(
        new THREE.Vector2(ref.u, y0),
        new THREE.Vector2(x0, y0),
        new THREE.Vector2(ref.u, y0 - 2 * DIM_OFFSET),
        new THREE.Vector2(x0, y0 - 2 * DIM_OFFSET),
        new THREE.Vector2((ref.u + x0) / 2, y0 - 2 * DIM_OFFSET),
        `${ref.xName} ${fmtDim(x0 - ref.u)}`,
        "rect-px",
      );
      this.addLinearDim(
        new THREE.Vector2(x1, ref.v),
        new THREE.Vector2(x1, y0),
        new THREE.Vector2(x1 + 2 * DIM_OFFSET, ref.v),
        new THREE.Vector2(x1 + 2 * DIM_OFFSET, y0),
        new THREE.Vector2(x1 + 2 * DIM_OFFSET, (ref.v + y0) / 2),
        `${ref.yName} ${fmtDim(y0 - ref.v)}`,
        "rect-py",
      );
      if (prim.kind === "tube") {
        // 壁厚标注：落在底边壁厚带中点，点击可改
        this.addDimLabel(
          this.dimWorld(new THREE.Vector2(cx, y0 + prim.wall / 2)),
          `壁 ${fmtDim(prim.wall)}`,
          "tube-wall",
        );
      }
    } else if (prim && primDims && prim.kind === "hex") {
      const { cx, cy, r } = prim;
      const af = hexAf(r);
      const half = af / 2;
      this.addLinearDim(
        new THREE.Vector2(cx - half, cy),
        new THREE.Vector2(cx + half, cy),
        new THREE.Vector2(cx - half, cy + DIM_OFFSET),
        new THREE.Vector2(cx + half, cy + DIM_OFFSET),
        new THREE.Vector2(cx, cy + DIM_OFFSET),
        `对边 ${fmtDim(af)}`,
        "hex-af",
      );
      const ref = this.placementRef();
      this.addLinearDim(
        new THREE.Vector2(ref.u, cy),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(ref.u, cy),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2((ref.u + cx) / 2, cy),
        `${ref.xName} ${fmtDim(cx - ref.u)}`,
        "hex-px",
      );
      this.addLinearDim(
        new THREE.Vector2(cx, ref.v),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(cx, ref.v),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(cx, (ref.v + cy) / 2),
        `${ref.yName} ${fmtDim(cy - ref.v)}`,
        "hex-py",
      );
    } else if (prim && primDims && prim.kind === "sprocket") {
      const { cx, cy, r, teeth } = prim;
      this.addLinearDim(
        new THREE.Vector2(cx - r, cy),
        new THREE.Vector2(cx + r, cy),
        new THREE.Vector2(cx - r, cy + DIM_OFFSET),
        new THREE.Vector2(cx + r, cy + DIM_OFFSET),
        new THREE.Vector2(cx, cy + DIM_OFFSET),
        `齿顶 ⌀${fmtDim(r * 2)}`,
        "sprocket-d",
      );
      this.addDimLabel(this.dimWorld(new THREE.Vector2(cx, cy)), `${teeth}齿`, "sprocket-z");
      const ref = this.placementRef();
      this.addLinearDim(
        new THREE.Vector2(ref.u, cy),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(ref.u, cy),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2((ref.u + cx) / 2, cy),
        `${ref.xName} ${fmtDim(cx - ref.u)}`,
        "sprocket-px",
      );
      this.addLinearDim(
        new THREE.Vector2(cx, ref.v),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(cx, ref.v),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(cx, (ref.v + cy) / 2),
        `${ref.yName} ${fmtDim(cy - ref.v)}`,
        "sprocket-py",
      );
    } else if (prim && primDims && prim.kind === "circle") {
      const { cx, cy, r } = prim;
      const a = this.dimWorld(new THREE.Vector2(cx - r, cy));
      const b = this.dimWorld(new THREE.Vector2(cx + r, cy));
      this.dimGroup.add(
        this.dimLine(a, b, new THREE.LineBasicMaterial({ color: DIM_COLOR, depthTest: false })),
      );
      this.addArrow(a, a.clone().sub(b).normalize());
      this.addArrow(b, b.clone().sub(a).normalize());
      this.addDimLabel(
        this.dimWorld(new THREE.Vector2(cx, cy + Math.min(8, r * 0.35))),
        `⌀ ${fmtDim(r * 2)}`,
        "circle-d",
      );
      const ref = this.placementRef();
      this.addLinearDim(
        new THREE.Vector2(ref.u, cy),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(ref.u, cy),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2((ref.u + cx) / 2, cy),
        `${ref.xName} ${fmtDim(cx - ref.u)}`,
        "circle-px",
      );
      this.addLinearDim(
        new THREE.Vector2(cx, ref.v),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(cx, ref.v),
        new THREE.Vector2(cx, cy),
        new THREE.Vector2(cx, (ref.v + cy) / 2),
        `${ref.yName} ${fmtDim(cy - ref.v)}`,
        "circle-py",
      );
    } else if (chainTargets.length) {
      // 选中轮廓链：近似圆的链显示直径+位置（与图元圆一致），其余显示宽高+位置
      const pts = chainTargets.flat();
      const ref = this.placementRef();
      const circ = chainCircleFit(pts);
      if (circ) {
        const a = this.dimWorld(new THREE.Vector2(circ.cx - circ.r, circ.cy));
        const b = this.dimWorld(new THREE.Vector2(circ.cx + circ.r, circ.cy));
        this.dimGroup.add(
          this.dimLine(a, b, new THREE.LineBasicMaterial({ color: DIM_COLOR, depthTest: false })),
        );
        this.addArrow(a, a.clone().sub(b).normalize());
        this.addArrow(b, b.clone().sub(a).normalize());
        this.addDimLabel(
          this.dimWorld(new THREE.Vector2(circ.cx, circ.cy + Math.min(8, circ.r * 0.35))),
          `⌀ ${fmtDim(circ.r * 2)}`,
          "chain-d",
        );
        this.addLinearDim(
          new THREE.Vector2(ref.u, circ.cy),
          new THREE.Vector2(circ.cx, circ.cy),
          new THREE.Vector2(ref.u, circ.cy),
          new THREE.Vector2(circ.cx, circ.cy),
          new THREE.Vector2((ref.u + circ.cx) / 2, circ.cy),
          `${ref.xName} ${fmtDim(circ.cx - ref.u)}`,
          "chain-px",
        );
        this.addLinearDim(
          new THREE.Vector2(circ.cx, ref.v),
          new THREE.Vector2(circ.cx, circ.cy),
          new THREE.Vector2(circ.cx, ref.v),
          new THREE.Vector2(circ.cx, circ.cy),
          new THREE.Vector2(circ.cx, (ref.v + circ.cy) / 2),
          `${ref.yName} ${fmtDim(circ.cy - ref.v)}`,
          "chain-py",
        );
      } else {
        const { x0, y0, x1, y1 } = this.contourBounds(pts);
        this.addLinearDim(
          new THREE.Vector2(x0, y0),
          new THREE.Vector2(x1, y0),
          new THREE.Vector2(x0, y0 - DIM_OFFSET),
          new THREE.Vector2(x1, y0 - DIM_OFFSET),
          new THREE.Vector2((x0 + x1) / 2, y0 - DIM_OFFSET),
          `宽 ${fmtDim(x1 - x0)}`,
          "chain-w",
        );
        this.addLinearDim(
          new THREE.Vector2(x1, y0),
          new THREE.Vector2(x1, y1),
          new THREE.Vector2(x1 + DIM_OFFSET, y0),
          new THREE.Vector2(x1 + DIM_OFFSET, y1),
          new THREE.Vector2(x1 + DIM_OFFSET, (y0 + y1) / 2),
          `高 ${fmtDim(y1 - y0)}`,
          "chain-h",
        );
        this.addLinearDim(
          new THREE.Vector2(ref.u, y0),
          new THREE.Vector2(x0, y0),
          new THREE.Vector2(ref.u, y0 - 2 * DIM_OFFSET),
          new THREE.Vector2(x0, y0 - 2 * DIM_OFFSET),
          new THREE.Vector2((ref.u + x0) / 2, y0 - 2 * DIM_OFFSET),
          `${ref.xName} ${fmtDim(x0 - ref.u)}`,
          "chain-px",
        );
        this.addLinearDim(
          new THREE.Vector2(x1, ref.v),
          new THREE.Vector2(x1, y0),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, ref.v),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, y0),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, (ref.v + y0) / 2),
          `${ref.yName} ${fmtDim(y0 - ref.v)}`,
          "chain-py",
        );
      }
    }
    this.dimsActive = this.dimGroup.children.length > 0 || this.dimLabels.length > 0;
    this.dimGroup.visible = this.dimsActive;
  }

  /** 选中特征的标注平面框架：box/拉伸取顶面，圆角取宿主棱柱半高 */
  private dimFrameOf(f: FeatureRecord): SketchPlane | null {
    const mk = (
      origin: THREE.Vector3,
      xAxis: THREE.Vector3,
      yAxis: THREE.Vector3,
      normal: THREE.Vector3,
    ): SketchPlane => ({
      origin,
      xAxis,
      yAxis,
      normal,
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin),
    });
    if (f.type === "box" && f.prism) {
      return mk(
        f.prism.origin.clone().addScaledVector(f.prism.zAxis, f.prism.depth),
        f.prism.xAxis.clone(),
        f.prism.yAxis.clone(),
        f.prism.zAxis.clone(),
      );
    }
    if (f.type === "extrude" && f.sketchOn && f.prism) {
      const pl = f.sketchOn.plane;
      return mk(
        pl.origin.clone().addScaledVector(f.prism.zAxis, f.depth ?? 0),
        pl.xAxis.clone(),
        pl.yAxis.clone(),
        f.prism.zAxis.clone(),
      );
    }
    if (f.type === "fillet") {
      const host = this.features.find((h) => h.id === f.hostId);
      if (!host || !host.prism) return null;
      return mk(
        host.prism.origin.clone().addScaledVector(host.prism.zAxis, host.prism.depth / 2),
        host.prism.xAxis.clone(),
        host.prism.yAxis.clone(),
        host.prism.zAxis.clone(),
      );
    }
    return null;
  }

  /** 轮廓的 uv 包围盒与中心 */
  private contourBounds(base: THREE.Vector2[]) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of base) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }

  /** 世界空间线性尺寸（深度/高度这类垂直于标注平面的尺寸），offset 为尺寸线外移向量 */
  private addWorldLinearDim(
    a: THREE.Vector3,
    b: THREE.Vector3,
    offset: THREE.Vector3,
    text: string,
    id: string,
  ) {
    const aa = a.clone().add(offset);
    const bb = b.clone().add(offset);
    this.dimGroup.add(
      this.dimLine(aa, bb, new THREE.LineBasicMaterial({ color: DIM_COLOR, depthTest: false })),
    );
    const extMat = new THREE.LineBasicMaterial({
      color: DIM_COLOR,
      transparent: true,
      opacity: 0.45,
      depthTest: false,
    });
    this.dimGroup.add(this.dimLine(a, aa, extMat));
    this.dimGroup.add(this.dimLine(b, bb, extMat));
    this.addArrow(aa, aa.clone().sub(bb).normalize());
    this.addArrow(bb, bb.clone().sub(aa).normalize());
    this.addDimLabel(aa.clone().add(bb).multiplyScalar(0.5), text, id);
  }

  private measurePlaneOf(face: { solid: Solid; faceId: number }): SketchPlane | null {
    return this.sketchPlaneOf(face.solid, face.faceId);
  }

  private measureDistanceOf(): number | null {
    if (this.measureFaces.length !== 2) return null;
    const a = this.measurePlaneOf(this.measureFaces[0]);
    const b = this.measurePlaneOf(this.measureFaces[1]);
    if (!a || !b) return null;
    if (Math.abs(Math.abs(a.normal.dot(b.normal)) - 1) > 0.02) return null;
    return Math.abs(a.normal.dot(b.origin.clone().sub(a.origin)));
  }

  private buildMeasureDims() {
    if (this.measureFaces.length !== 2) return;
    const a = this.measurePlaneOf(this.measureFaces[0]);
    const b = this.measurePlaneOf(this.measureFaces[1]);
    if (!a || !b) return;
    if (Math.abs(Math.abs(a.normal.dot(b.normal)) - 1) > 0.02) return;
    const dist = a.normal.dot(b.origin.clone().sub(a.origin));
    const p2 = b.origin.clone();
    const p1 = p2.clone().addScaledVector(a.normal, -dist);
    const abs = Math.abs(dist);
    if (abs < 1e-6) {
      this.addDimLabel(p2.clone().addScaledVector(a.normal, 0.3), `${fmtDim(0)} mm`, "measure-dist");
      return;
    }
    const aux = Math.abs(a.normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const side = new THREE.Vector3().crossVectors(aux, a.normal).normalize().multiplyScalar(DIM_OFFSET);
    this.addWorldLinearDim(p1, p2, side, `${fmtDim(abs)} mm`, "measure-dist");
  }

  /** 选中特征的 3D 尺寸标注（点标注文字可直接改数值，id 走 feat-* 路由） */
  private buildFeatureDims(f: FeatureRecord) {
    const frame = this.dimFrameOf(f);
    if (!frame) return;
    this.dimFrame = frame;
    const outOffset = (corner: THREE.Vector2, c: { cx: number; cy: number }) => {
      const d = new THREE.Vector2(corner.x - c.cx, corner.y - c.cy);
      if (d.lengthSq() < 1e-9) d.set(1, 0);
      d.normalize();
      return frame.xAxis
        .clone()
        .multiplyScalar(d.x)
        .addScaledVector(frame.yAxis, d.y)
        .multiplyScalar(DIM_OFFSET);
    };
    if (f.type === "box" && f.size && f.prism && f.contourBase) {
      const { x0, y0, x1, y1, cx, cy } = this.contourBounds(f.contourBase);
      const c = { cx, cy };
      this.addLinearDim(
        new THREE.Vector2(x0, y0),
        new THREE.Vector2(x1, y0),
        new THREE.Vector2(x0, y0 - DIM_OFFSET),
        new THREE.Vector2(x1, y0 - DIM_OFFSET),
        new THREE.Vector2(cx, y0 - DIM_OFFSET),
        `长 ${fmtDim(f.size.x)}`,
        "feat-box-w",
      );
      this.addLinearDim(
        new THREE.Vector2(x0, y0),
        new THREE.Vector2(x0, y1),
        new THREE.Vector2(x0 - DIM_OFFSET, y0),
        new THREE.Vector2(x0 - DIM_OFFSET, y1),
        new THREE.Vector2(x0 - DIM_OFFSET, cy),
        `宽 ${fmtDim(f.size.z)}`,
        "feat-box-d",
      );
      const top = this.dimWorld(new THREE.Vector2(x0, y0));
      const bottom = top.clone().addScaledVector(f.prism.zAxis, -f.size.y);
      this.addWorldLinearDim(
        top,
        bottom,
        outOffset(new THREE.Vector2(x0, y0), c),
        `高 ${fmtDim(f.size.y)}`,
        "feat-box-h",
      );
      return;
    }
    if (f.type === "extrude" && f.sketchOn && f.prism) {
      const zAxis = f.prism.zAxis;
      const depth = f.depth ?? 0;
      const cb = f.contourBase;
      if (!cb || cb.length === 0) return;
      const depthDim = (corner: THREE.Vector2, c: { cx: number; cy: number }) => {
        const top = this.dimWorld(corner);
        const bottom = top.clone().addScaledVector(zAxis, -depth);
        this.addWorldLinearDim(top, bottom, outOffset(corner, c), `深 ${fmtDim(depth)}`, "feat-ex-depth");
      };
      const p = f.sketchPrim;
      if (p && (p.kind === "rect" || p.kind === "tube")) {
        const { x0, y0, x1, y1, cx, cy } = this.contourBounds(cb);
        const c = { cx, cy };
        this.addLinearDim(
          new THREE.Vector2(x0, y0),
          new THREE.Vector2(x1, y0),
          new THREE.Vector2(x0, y0 - DIM_OFFSET),
          new THREE.Vector2(x1, y0 - DIM_OFFSET),
          new THREE.Vector2(cx, y0 - DIM_OFFSET),
          `宽 ${fmtDim(p.w)}`,
          "feat-ex-w",
        );
        this.addLinearDim(
          new THREE.Vector2(x1, y0),
          new THREE.Vector2(x1, y1),
          new THREE.Vector2(x1 + DIM_OFFSET, y0),
          new THREE.Vector2(x1 + DIM_OFFSET, y1),
          new THREE.Vector2(x1 + DIM_OFFSET, y0 + (y1 - y0) * 0.75),
          `高 ${fmtDim(p.h)}`,
          "feat-ex-h",
        );
        this.addLinearDim(
          new THREE.Vector2(0, y0),
          new THREE.Vector2(cx, y0),
          new THREE.Vector2(0, y0 - 2 * DIM_OFFSET),
          new THREE.Vector2(cx, y0 - 2 * DIM_OFFSET),
          new THREE.Vector2(cx / 2, y0 - 2 * DIM_OFFSET),
          `中心U ${fmtDim(cx)}`,
          "feat-ex-cx",
        );
        this.addLinearDim(
          new THREE.Vector2(x1, 0),
          new THREE.Vector2(x1, cy),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, 0),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, cy),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, cy / 2),
          `中心V ${fmtDim(cy)}`,
          "feat-ex-cy",
        );
        if (p.kind === "tube") {
          this.addDimLabel(
            this.dimWorld(new THREE.Vector2(cx, y0 + p.wall / 2)),
            `壁 ${fmtDim(p.wall)}`,
            "feat-ex-wall",
          );
        }
        depthDim(new THREE.Vector2(x1, y1), c);
        return;
      }
      if (p && p.kind === "circle") {
        const { cx, cy } = this.contourBounds(cb);
        const c = { cx, cy };
        const r = p.r;
        const a = this.dimWorld(new THREE.Vector2(cx - r, cy));
        const b = this.dimWorld(new THREE.Vector2(cx + r, cy));
        this.dimGroup.add(
          this.dimLine(a, b, new THREE.LineBasicMaterial({ color: DIM_COLOR, depthTest: false })),
        );
        this.addArrow(a, a.clone().sub(b).normalize());
        this.addArrow(b, b.clone().sub(a).normalize());
        this.addDimLabel(
          this.dimWorld(new THREE.Vector2(cx, cy + Math.min(8, r * 0.35))),
          `⌀ ${fmtDim(r * 2)}`,
          "feat-ex-dia",
        );
        this.addLinearDim(
          new THREE.Vector2(0, cy),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(0, cy),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(cx / 2, cy),
          `中心U ${fmtDim(cx)}`,
          "feat-ex-cx",
        );
        this.addLinearDim(
          new THREE.Vector2(cx, 0),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(cx, 0),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(cx, cy / 2),
          `中心V ${fmtDim(cy)}`,
          "feat-ex-cy",
        );
        depthDim(new THREE.Vector2(cx + r, cy), c);
        return;
      }
      if (p && p.kind === "hex") {
        const { cx, cy } = this.contourBounds(cb);
        const c = { cx, cy };
        const af = hexAf(p.r);
        const half = af / 2;
        this.addLinearDim(
          new THREE.Vector2(cx - half, cy),
          new THREE.Vector2(cx + half, cy),
          new THREE.Vector2(cx - half, cy + DIM_OFFSET),
          new THREE.Vector2(cx + half, cy + DIM_OFFSET),
          new THREE.Vector2(cx, cy + DIM_OFFSET),
          `对边 ${fmtDim(af)}`,
          "feat-ex-af",
        );
        this.addLinearDim(
          new THREE.Vector2(0, cy),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(0, cy),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(cx / 2, cy),
          `中心U ${fmtDim(cx)}`,
          "feat-ex-cx",
        );
        this.addLinearDim(
          new THREE.Vector2(cx, 0),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(cx, 0),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(cx, cy / 2),
          `中心V ${fmtDim(cy)}`,
          "feat-ex-cy",
        );
        depthDim(new THREE.Vector2(cx + half, cy), c);
        return;
      }
      // 自由轮廓：只有深度可标
      depthDim(cb[0].clone(), this.contourBounds(cb));
      return;
    }
    if (f.type === "fillet" && f.cornerIndex !== undefined) {
      const host = this.features.find((h) => h.id === f.hostId);
      if (!host || !host.contourBase || !host.prism) return;
      // 内腔边圆角（cornerIndex ≥ 外角数）锚到内轮廓角点
      const outerCount = host.contourBase.length;
      const uv =
        host.contourInner && f.cornerIndex >= outerCount
          ? host.contourInner[f.cornerIndex - outerCount]
          : host.contourBase[f.cornerIndex];
      if (!uv) return;
      const pos = this.dimWorld(uv).add(outOffset(uv, this.contourBounds(host.contourBase)).multiplyScalar(1.4));
      this.addDimLabel(pos, `R ${fmtDim(f.radius ?? 0)}`, "feat-fl-r");
    }
  }

  private dimLine(a: THREE.Vector3, b: THREE.Vector3, mat: THREE.LineBasicMaterial): THREE.Line {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), mat);
    line.renderOrder = 30;
    return line;
  }

  /** 线性尺寸：尺寸线 + 两端箭头 + 延长线 + 文字标注 */
  private addLinearDim(
    edgeA: THREE.Vector2,
    edgeB: THREE.Vector2,
    lineA: THREE.Vector2,
    lineB: THREE.Vector2,
    anchor: THREE.Vector2,
    text: string,
    id: string,
  ) {
    const wa = this.dimWorld(edgeA);
    const wb = this.dimWorld(edgeB);
    const qa = this.dimWorld(lineA);
    const qb = this.dimWorld(lineB);
    this.dimGroup.add(
      this.dimLine(qa, qb, new THREE.LineBasicMaterial({ color: DIM_COLOR, depthTest: false })),
    );
    const extMat = new THREE.LineBasicMaterial({
      color: DIM_COLOR,
      transparent: true,
      opacity: 0.45,
      depthTest: false,
    });
    this.dimGroup.add(this.dimLine(wa, qa, extMat));
    this.dimGroup.add(this.dimLine(wb, qb, extMat));
    this.addArrow(qa, qa.clone().sub(qb).normalize());
    this.addArrow(qb, qb.clone().sub(qa).normalize());
    this.addDimLabel(this.dimWorld(anchor), text, id);
  }

  private addArrow(tip: THREE.Vector3, dir: THREE.Vector3) {
    const len = 4.5;
    const mesh = new THREE.Mesh(
      new THREE.ConeGeometry(1.3, len, 10),
      new THREE.MeshBasicMaterial({ color: DIM_COLOR, depthTest: false }),
    );
    mesh.renderOrder = 30;
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    mesh.position.copy(tip).addScaledVector(dir, -len / 2);
    this.dimGroup.add(mesh);
  }

  private addDimLabel(anchor: THREE.Vector3, text: string, id: string) {
    const el = document.createElement("div");
    el.textContent = text;
    el.title = id === "measure-dist" ? "两面垂直距离" : "点击修改尺寸";
    const s = el.style;
    s.position = "absolute";
    s.left = "0px";
    s.top = "0px";
    s.transform = "translate(-50%, -50%)";
    s.padding = "1px 8px";
    s.borderRadius = "999px";
    s.border = "1px solid #d97706";
    s.background = "rgba(255,255,255,0.95)";
    s.color = "#92400e";
    s.fontSize = "12px";
    s.fontWeight = "600";
    s.lineHeight = "1.5";
    s.whiteSpace = "nowrap";
    s.cursor = id === "measure-dist" ? "default" : "pointer";
    s.pointerEvents = "auto";
    s.userSelect = "none";
    if (id !== "measure-dist") {
      el.addEventListener("pointerdown", (ev) => {
        // preventDefault：别把焦点从打开的输入框抢走（失焦会提前提交）；
        // 用 pointerdown 而非 click 触发：失焦提交会重建标签，click 中途节点被换会吞掉那次点击
        ev.preventDefault();
        ev.stopPropagation();
        this.beginDimEdit(id, el);
      });
    }
    this.labelLayer.appendChild(el);
    this.dimLabels.push({ el, anchor, id });
  }

  /** 每帧把标注/基准面文字投到屏幕位置 */
  private updateLabelsScreen() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    // 草图浮动删除按钮：有选中时固定在视图右上角（不压在图形中间）
    {
      const btn = this.sketchDeleteBtn;
      const show =
        this.mode === "sketch" &&
        !!this.sketch &&
        this.sketchHasSelection() &&
        !!this.sketchDeleteBox &&
        !this.centerArm;
      if (show) {
        btn.style.left = `${Math.max(12, w - 12).toFixed(1)}px`;
        btn.style.top = "12px";
        btn.style.transform = "translate(-100%, 0)";
        btn.style.display = "block";
      } else if (btn.style.display !== "none") {
        btn.style.display = "none";
      }
    }
    // 保留草图拖拽深度标签：跟随中心手柄上方（每帧跟随相机）
    {
      const el = this.pendingDepthLabel;
      const drag = this.pendingExtrudeDrag;
      const handle = drag?.moved ? this.pendingHandlePoint() : null;
      if (drag?.moved && handle) {
        const p = handle.clone().project(this.viewCam);
        el.style.left = `${((p.x * 0.5 + 0.5) * w).toFixed(1)}px`;
        el.style.top = `${((-p.y * 0.5 + 0.5) * h - 26).toFixed(1)}px`;
        el.textContent = `${drag.depth >= 0 ? "拉伸" : "切除"} ${Math.abs(Math.round(drag.depth * 10) / 10)} mm`;
        el.style.display = "block";
      } else if (el.style.display !== "none") {
        el.style.display = "none";
      }
    }
    const showPlanes = this.mode === "select" && !(this.nativeGroup && this.nativeSolids.length);
    for (const l of this.planeLabels) {
      l.el.style.display = showPlanes ? "block" : "none";
      if (!showPlanes) continue;
      const p = l.anchor.clone().project(this.viewCam);
      l.el.style.left = `${((p.x * 0.5 + 0.5) * w).toFixed(1)}px`;
      l.el.style.top = `${((-p.y * 0.5 + 0.5) * h).toFixed(1)}px`;
    }
    // 尺寸标注避让：锚点相同的标签（圆心上的直径+位置尺寸）上下错开，不互相压盖
    type PlacedDim = { x0: number; y0: number; x1: number; y1: number };
    const placedDims: PlacedDim[] = [];
    const DIM_GAP = 4;
    const dimHits = (r: PlacedDim) =>
      placedDims.some((p) => r.x0 < p.x1 + DIM_GAP && r.x1 > p.x0 - DIM_GAP && r.y0 < p.y1 + DIM_GAP && r.y1 > p.y0 - DIM_GAP);
    // 中心手柄占位：标注（pointer-events:auto 会吃掉点击）必须错开圆心的拖动手柄，否则手柄点不到、拖不动
    if (this.mode === "sketch" && this.centerHandles.length) {
      for (const hd of this.centerHandles) {
        const hp = this.planeToWorld(new THREE.Vector2(hd.x, hd.y)).project(this.viewCam);
        const hx = (hp.x * 0.5 + 0.5) * w;
        const hy = (-hp.y * 0.5 + 0.5) * h;
        placedDims.push({ x0: hx - 16, y0: hy - 16, x1: hx + 16, y1: hy + 16 });
      }
    }
    for (const l of this.dimLabels) {
      const p = l.anchor.clone().project(this.viewCam);
      const sx = (p.x * 0.5 + 0.5) * w;
      const sy = (-p.y * 0.5 + 0.5) * h;
      const cw = l.el.offsetWidth;
      const ch = l.el.offsetHeight;
      const clampY = (y: number) => Math.min(Math.max(y, ch / 2), Math.max(ch / 2, h - ch / 2));
      let y = clampY(sy);
      if (dimHits({ x0: sx - cw / 2, y0: y - ch / 2, x1: sx + cw / 2, y1: y + ch / 2 })) {
        const step = ch + 4;
        let moved: number | null = null;
        for (let i = 1; i <= 8 && moved === null; i++) {
          for (const s of [i, -i]) {
            const ty = clampY(sy - s * step);
            if (!dimHits({ x0: sx - cw / 2, y0: ty - ch / 2, x1: sx + cw / 2, y1: ty + ch / 2 })) {
              moved = ty;
              break;
            }
          }
        }
        y = moved ?? y;
      }
      l.el.style.left = `${sx}px`;
      l.el.style.top = `${y}px`;
      placedDims.push({ x0: sx - cw / 2, y0: y - ch / 2, x1: sx + cw / 2, y1: y + ch / 2 });
    }
  }

  private rebuildPreview() {
    this.removePreview();
    if (!this.sketch || this.contour.length < 3) return;
    const loops = this.sketchExtrudeLoops();
    const zAxis = this.sketch.normal.clone().multiplyScalar(this.dir);
    const origin = this.sketch.origin.clone();
    const depth = this.mode === "baseFlange" ? this.sheetThickness : this.depth;
    const singlePrim =
      !!this.prim &&
      !this.sketchHasExtraChains() &&
      (this.polygon.length < 3 || this.primMatchesPolygon());
    const geo = singlePrim && this.prim?.kind === "sprocket"
      ? sprocketGeometry({ origin: origin.toArray(), x: this.sketch.xAxis.toArray(), y: this.sketch.yAxis.toArray(), axis: zAxis.toArray(), depth, teeth: this.prim.teeth, chamfer: this.prim.chamfer, tipR: this.prim.r, cx: this.prim.cx, cy: this.prim.cy })
      : singlePrim
        ? (() => {
            const shape = new THREE.Shape(this.contour.map((v) => v.clone()));
            const inner = primInnerPoints(this.prim!);
            if (inner && inner.length >= 3) shape.holes.push(new THREE.Path(inner.map((v) => v.clone())));
            if (this.nativeGroup && this.nativeEditing) for (const loop of this.nativeInnerLoops) shape.holes.push(new THREE.Path(loop.map((p) => new THREE.Vector2(p[0], p[1]))));
            const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
            g.applyMatrix4(new THREE.Matrix4().makeBasis(this.sketch.xAxis, this.sketch.yAxis, zAxis).setPosition(origin));
            return g;
          })()
        : loops.length <= 1
          ? (() => {
              const shape = new THREE.Shape((loops[0] ?? this.contour).map((v) => v.clone()));
              const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
              g.applyMatrix4(new THREE.Matrix4().makeBasis(this.sketch.xAxis, this.sketch.yAxis, zAxis).setPosition(origin));
              return g;
            })()
          : bodyGeometry({
              type: "extrusion",
              name: "预览",
              origin: origin.toArray(),
              x: this.sketch.xAxis.toArray(),
              y: this.sketch.yAxis.toArray(),
              axis: zAxis.toArray(),
              depth,
              loops: loops.map((l) => l.map((p) => [p.x, p.y])),
            });
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color: COLOR_PREVIEW,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.renderOrder = 5;
    this.previewMesh = mesh;
    this.scene.add(mesh);
  }

  private removePreview() {
    if (!this.previewMesh) return;
    this.scene.remove(this.previewMesh);
    this.previewMesh.geometry.dispose();
    (this.previewMesh.material as THREE.Material).dispose();
    this.previewMesh = null;
  }

  private updateSketchObjects() {
    this.scheduleSketchAutosave();
    const show = (this.mode === "sketch" || this.mode === "extrude" || this.mode === "baseFlange") && this.sketch !== null;
    this.sketchLine.visible = show;
    this.sketchInnerLine.visible = false;
    if (!show || !this.sketch) {
      this.sketchSelLine.visible = false;
      this.sketchHoverLine.visible = false;
      this.sketchVertexPts.visible = false;
      this.centerHandlePts.visible = false;
      this.hideMoveSnapVisuals();
      return;
    }
    const pairs: THREE.Vector3[] = [];
    const pushChain = (pts: THREE.Vector2[], wrap: boolean) => {
      for (let i = 1; i < pts.length; i++) pairs.push(this.planeToWorld(pts[i - 1]), this.planeToWorld(pts[i]));
      if (wrap && pts.length >= 3) pairs.push(this.planeToWorld(pts[pts.length - 1]), this.planeToWorld(pts[0]));
    };
    if (this.prim) {
      pushChain(this.contour, true);
      // 已 stash 的其它轮廓（与当前图元并存）
      for (let i = 0; i < this.extraPolys.length; i++) {
        const pts = this.extraPolys[i];
        if (pts.length) pushChain(pts, !!this.extraClosed[i] || this.polyChainClosed(pts));
      }
      // 编辑态下 polygon 可能与 prim 重复；仅在明显不同时绘制
      if (this.polygon.length >= 2 && !this.primMatchesPolygon()) {
        pushChain(this.polygon, this.polygonClosed || this.polyChainClosed(this.polygon));
      }
    } else {
      const chains = this.sketchPolys();
      for (let i = 0; i < chains.length; i++) pushChain(chains[i], this.chainShowsWrap(i, chains[i]));
      if (this.mode === "sketch" && this.stroking && this.strokePts.length) {
        const prevClosed =
          this.polygon.length >= 3 && (this.polygonClosed || this.polyChainClosed(this.polygon));
        const prev = this.polygon.length && !prevClosed ? this.polygon[this.polygon.length - 1] : null;
        if (prev) pairs.push(this.planeToWorld(prev), this.planeToWorld(this.strokePts[0]));
        for (let i = 1; i < this.strokePts.length; i++) {
          pairs.push(this.planeToWorld(this.strokePts[i - 1]), this.planeToWorld(this.strokePts[i]));
        }
        if (!prev && this.strokePts.length === 1) {
          const p = this.planeToWorld(this.strokePts[0]);
          pairs.push(p, p.clone());
        }
      }
    }
    this.sketchLine.geometry.dispose();
    this.sketchLine.geometry = new THREE.BufferGeometry().setFromPoints(pairs);
    this.paintCenterHandles();
    this.refreshSketchHighlight();
    const inner = this.prim ? primInnerPoints(this.prim) : null;
    if (inner && inner.length >= 3) {
      const innerPts = inner.map((v) => this.planeToWorld(v));
      innerPts.push(innerPts[0].clone());
      this.sketchInnerLine.geometry.dispose();
      this.sketchInnerLine.geometry = new THREE.BufferGeometry().setFromPoints(innerPts);
      this.sketchInnerLine.visible = true;
    }
    const vtxSrc =
      this.sketchIntent === "edit" || this.tool === "move" || !this.prim
        ? this.sketchVertices()
        : this.polygon;
    this.sketchVertexPts.visible = show && vtxSrc.length > 0;
    this.sketchVertexPts.geometry.dispose();
    this.sketchVertexPts.geometry = new THREE.BufferGeometry().setFromPoints(vtxSrc.map((v) => this.planeToWorld(v)));
    this.refreshSketchVertexColors();
    this.refreshMoveSnapVisuals();
  }

  // —— 相机 ——

  private camDir(yaw: number, pitch: number): THREE.Vector3 {
    return new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    );
  }

  private sceneBox(): THREE.Box3 {
    const box = new THREE.Box3();
    if (this.nativeGroup) box.expandByObject(this.nativeGroup);
    for (const s of this.solids) box.expandByObject(s.mesh);
    return box;
  }

  /** 相机沿视线停在整个包围盒外侧，放大只收视锥/焦距，近裁剪面不会切穿零件。 */
  private cameraPlacement(dir: THREE.Vector3): { dist: number; near: number; far: number } {
    const zoom = this.cam.dist;
    const box = this.sceneBox();
    if (box.isEmpty()) {
      return { dist: zoom, near: Math.max(0.05, zoom * 0.02), far: Math.max(4000, zoom * 20) };
    }
    const target = new THREE.Vector3(this.cam.tx, this.cam.ty, this.cam.tz);
    const corner = new THREE.Vector3();
    let maxAlong = -Infinity;
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          maxAlong = Math.max(maxAlong, corner.set(x, y, z).sub(target).dot(dir));
        }
      }
    }
    const span = box.getSize(corner).length();
    const dist = Math.max(zoom, maxAlong + Math.max(8, span * 0.01));
    const gap = dist - maxAlong;
    return {
      dist,
      near: Math.max(0.05, Math.min(gap * 0.35, dist * 0.05)),
      far: Math.max(dist + span * 2, 4000),
    };
  }

  /** 程序化视角（适应窗口/正对草图面）时，把 up 收回世界 Y，避免轨迹球滚转残留 */
  private resetCamUpForEuler() {
    this.camUp.set(0, Math.cos(this.cam.pitch) >= 0 ? 1 : -1, 0);
  }

  private applyCam() {
    const d = this.camDir(this.cam.yaw, this.cam.pitch);
    const place = this.cameraPlacement(d);
    this.camera.position.set(
      this.cam.tx + d.x * place.dist,
      this.cam.ty + d.y * place.dist,
      this.cam.tz + d.z * place.dist,
    );
    // up 与视线正交；退化时回退世界 Y / X
    const up = this.camUp.clone().sub(d.clone().multiplyScalar(this.camUp.dot(d)));
    if (up.lengthSq() < 1e-10) {
      up.set(0, Math.cos(this.cam.pitch) >= 0 ? 1 : -1, 0);
      up.sub(d.clone().multiplyScalar(up.dot(d)));
      if (up.lengthSq() < 1e-10) up.set(1, 0, 0);
    }
    up.normalize();
    this.camUp.copy(up);
    this.camera.up.copy(up);
    this.camera.lookAt(this.cam.tx, this.cam.ty, this.cam.tz);
    const half = (CAM_FOV_DEG * Math.PI) / 360;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) * this.cam.dist / place.dist));
    this.camera.near = place.near;
    this.camera.far = place.far;
    this.camera.updateProjectionMatrix();
  }

  /** 正交视锥由当前视距派生：高 = 2·dist·tan(fov/2)，与透视在目标处取景一致，切换瞬间画面大小不变 */
  private renderCam(): THREE.Camera {
    if (!this.ortho) return this.camera;
    const oc = this.orthoCam;
    oc.position.copy(this.camera.position);
    oc.quaternion.copy(this.camera.quaternion);
    const h = 2 * this.cam.dist * Math.tan((CAM_FOV_DEG * Math.PI) / 360);
    const w = h * (this.camera.aspect || 1);
    oc.left = -w / 2;
    oc.right = w / 2;
    oc.top = h / 2;
    oc.bottom = -h / 2;
    oc.near = this.camera.near;
    oc.far = this.camera.far;
    oc.updateProjectionMatrix();
    oc.updateMatrixWorld();
    oc.matrixWorldInverse.copy(oc.matrixWorld).invert();
    return oc;
  }

  /** 拾取 / 标注投影必须用实际渲染的相机，正交时透视投影算屏幕坐标会偏 */
  private get viewCam(): THREE.Camera {
    return this.ortho ? this.orthoCam : this.camera;
  }

  /** 移动模式：拖零件平移，不旋转相机、不切到草图正对面 */
  setMoveMode(on: boolean) {
    if (on && this.mode !== "select") {
      this.msg("请先退出当前草图或编辑，再进入移动模式");
      return;
    }
    if (on === this.moveMode) return;
    if (!on) this.finishPartDrag();
    this.moveMode = on;
    this.canvas.style.cursor = on ? "move" : "default";
    this.msg(on
      ? "移动模式：按住零件拖动平移，视角保持不变；空白处拖动平移视图，滚轮缩放；Esc 或再点一次退出"
      : "已退出移动模式");
    this.emit();
  }

  /** 松手：把视线平面上的位移写回零件；拖拽过程不改相机 */
  private finishPartDrag() {
    const drag = this.partDrag;
    this.partDrag = null;
    if (this.moveMode) this.canvas.style.cursor = "move";
    if (!drag) return;
    const delta = drag.delta;
    if (delta.lengthSq() < 1e-6) {
      drag.solid.mesh.position.copy(drag.origin);
      return;
    }
    const fmt = (v: number) => String(Math.round(v * 10) / 10);
    const text = `Δ ${fmt(delta.x)}, ${fmt(delta.y)}, ${fmt(delta.z)} mm，视角未变`;
    if (this.nativeSolids.includes(drag.solid)) {
      const index = Number(drag.solid.mesh.userData.bodyIndex);
      const ok = this.nativeMove?.(index, [delta.x, delta.y, delta.z]);
      if (ok !== true) {
        drag.solid.mesh.position.copy(drag.origin);
        this.msg(ok === false ? "正在处理，请稍候" : "这个实体还不能写入位移");
        return;
      }
      const name = this.nativeBodies[index]?.name ?? "零件";
      this.msg(`已移动「${name}」${text}`);
      return;
    }
    if (drag.solid === this.sheetSolid) {
      drag.solid.mesh.position.copy(drag.origin);
      this.msg("钣金件请用特征参数改位置");
      return;
    }
    this.bakeSolidTranslation(drag.solid, delta);
    this.msg(`已平移零件 ${text}`);
  }

  /** 把临时的 mesh.position 烘进几何与特征原点，烘完位置归零，画面不跳 */
  private bakeSolidTranslation(solid: Solid, delta: THREE.Vector3) {
    const pos = solid.mesh.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) + delta.x, pos.getY(i) + delta.y, pos.getZ(i) + delta.z);
    pos.needsUpdate = true;
    solid.mesh.position.set(0, 0, 0);
    solid.mesh.updateMatrix();
    solid.mesh.geometry.computeBoundingBox();
    solid.mesh.geometry.computeBoundingSphere();
    for (const child of [...solid.mesh.children]) {
      if (child instanceof THREE.LineSegments) {
        solid.mesh.remove(child);
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
    solid.mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(solid.mesh.geometry, 24), new THREE.LineBasicMaterial({ color: COLOR_EDGE })));
    this.syncSolidGhost(solid);
    solid.center.add(delta);
    for (const f of this.features) {
      if (f.solid !== solid) continue;
      f.bbox.min.add(delta);
      f.bbox.max.add(delta);
      f.prism?.origin.add(delta);
      if (f.sketchOn) {
        f.sketchOn.plane.origin.add(delta);
        f.sketchOn.plane.plane.setFromNormalAndCoplanarPoint(f.sketchOn.plane.normal, f.sketchOn.plane.origin);
        f.sketchOn.faceBBox.min.add(delta);
        f.sketchOn.faceBBox.max.add(delta);
      }
      for (const inst of f.instanceBBoxes ?? []) {
        inst.bbox.min.add(delta);
        inst.bbox.max.add(delta);
      }
    }
    this.featureVersion++;
    this.emit();
  }

  /** 正交 / 透视切换（实体建模入口自动切正交，右侧视图栏可手动切换） */
  setOrtho(on: boolean) {
    if (this.ortho === on) return;
    this.ortho = on;
    this.emit();
  }

  private animateCamTo(to: CamState, dur: number) {
    const from = { ...this.cam };
    // yaw 走最短弧
    to = { ...to, yaw: from.yaw + wrapPi(to.yaw - from.yaw) };
    this.camAnim = { from, to, start: performance.now(), dur };
    // 动画用欧拉插值，结束后 up 按世界 Y 对齐
    this.resetCamUpForEuler();
  }

  private panBy(dx: number, dy: number) {
    const h = this.canvas.clientHeight || 1;
    const wpp = (2 * this.cam.dist * Math.tan((CAM_FOV_DEG * Math.PI) / 360)) / h;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1);
    this.cam.tx += (-dx * right.x + dy * up.x) * wpp;
    this.cam.ty += (-dx * right.y + dy * up.y) * wpp;
    this.cam.tz += (-dx * right.z + dy * up.z) * wpp;
  }

  private rotateBy(dx: number, dy: number) {
    // 轨迹球：绕当前屏幕 up / right 转，越过极点不夹死；水平拖在任何俯仰角都有响应
    if (!dx && !dy) return;
    const sens = 0.0075;
    const eye = this.camDir(this.cam.yaw, this.cam.pitch);
    let up = this.camUp.clone().sub(eye.clone().multiplyScalar(this.camUp.dot(eye)));
    if (up.lengthSq() < 1e-10) {
      up = Math.abs(eye.y) < 0.99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      up.sub(eye.clone().multiplyScalar(up.dot(eye)));
    }
    up.normalize();
    const right = new THREE.Vector3().crossVectors(up, eye);
    if (right.lengthSq() < 1e-10) return;
    right.normalize();

    const qYaw = new THREE.Quaternion().setFromAxisAngle(up, -dx * sens);
    eye.applyQuaternion(qYaw).normalize();
    up.applyQuaternion(qYaw);
    up.sub(eye.clone().multiplyScalar(up.dot(eye)));
    if (up.lengthSq() < 1e-10) up.set(0, 1, 0);
    else up.normalize();
    right.crossVectors(up, eye);
    if (right.lengthSq() > 1e-10 && dy) {
      right.normalize();
      const qPitch = new THREE.Quaternion().setFromAxisAngle(right, -dy * sens);
      eye.applyQuaternion(qPitch).normalize();
      up.applyQuaternion(qPitch);
      up.sub(eye.clone().multiplyScalar(up.dot(eye)));
      if (up.lengthSq() < 1e-10) up.set(0, 1, 0);
      else up.normalize();
    }
    this.camUp.copy(up);
    this.cam.pitch = Math.asin(THREE.MathUtils.clamp(eye.y, -1, 1));
    this.cam.yaw = Math.atan2(eye.x, eye.z);
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.applyGamepad();
    const planesVisible = this.mode === "select" && !this.nativeGroup;
    for (const m of this.planeMeshes) {
      if (m.visible !== planesVisible) m.visible = planesVisible;
    }
    if (this.camAnim) {
      const k = Math.min(1, (performance.now() - this.camAnim.start) / this.camAnim.dur);
      const e = k * k * (3 - 2 * k);
      const f = this.camAnim.from;
      const t = this.camAnim.to;
      this.cam.tx = f.tx + (t.tx - f.tx) * e;
      this.cam.ty = f.ty + (t.ty - f.ty) * e;
      this.cam.tz = f.tz + (t.tz - f.tz) * e;
      this.cam.yaw = f.yaw + (t.yaw - f.yaw) * e;
      this.cam.pitch = f.pitch + (t.pitch - f.pitch) * e;
      this.cam.dist = f.dist + (t.dist - f.dist) * e;
      this.resetCamUpForEuler();
      if (k >= 1) this.camAnim = null;
    }
    this.applyCam();
    this.renderer.render(this.scene, this.renderCam());
    this.updateLabelsScreen();
  };

  /** 标准手柄驱动当前零件视图。装配页独占时这里让出。 */
  private applyGamepad() {
    if (!feudal3dGamepadAllows("part")) {
      this.gamepadSeen = false;
      this.gamepadClock = 0;
      this.setGamepadCrosshair(false);
      return;
    }
    const now = performance.now();
    const dt = this.gamepadClock ? Math.min(0.05, (now - this.gamepadClock) / 1000) : 0;
    this.gamepadClock = now;
    if (feudal3dGamepadTyping()) return;
    const pad = readFeudal3dGamepad();
    this.setGamepadCrosshair(pad.connected);
    if (!pad.connected) {
      this.gamepadSeen = false;
      stepFeudal3dPointer(pad, 0);
      return;
    }
    if (!this.gamepadSeen) {
      this.gamepadSeen = true;
      this.msg(FEUDAL3D_GAMEPAD_HINT);
    }
    if (handleFeudal3dGamepadMenu(pad)) return;
    const pen = this.mode === "sketch" && this.tool !== "move" && this.sketchIntent !== "edit";
    lockFeudal3dPointer(pen);
    if (pen && !this.gamepadPen) {
      this.gamepadPen = true;
      this.msg(this.isFreeHandTool()
        ? "草图笔：右摇杆移动笔尖，A 落点。靠近起点再按 A 会闭合"
        : "草图笔：右摇杆移动，A 定起点，再按 A 定大小，B 取消这一笔");
    } else if (!pen && this.gamepadPen) {
      this.gamepadPen = false;
      setFeudal3dPointer(false);
    }
    const pointer = stepFeudal3dPointer(pad, dt);
    this.placeGamepadCrosshair();
    if (pointer.toggled) this.msg(pointer.on ? "指针模式：右摇杆移动准星，A 选零件，B 或 X 退出" : "已退出指针模式");
    if (pen && this.primDrag) this.previewPrimAtAim();
    if (pen && pad.cancel && this.primDrag) {
      this.primDrag = null;
      this.prim = null;
      this.updateDims();
      this.updateSketchObjects();
      this.msg("已取消这一笔");
      this.emit();
      return;
    }
    if (pen && pad.confirm) {
      const aim = feudal3dAimClient(this.canvas.getBoundingClientRect());
      const near = !this.primDrag && !this.stroking ? this.centerNearPointer(aim) : null;
      if (near !== null) {
        this.centerArm = null;
        if (!this.sketchTargetSelected(near)) this.selectSketchTarget(near, false);
        else this.emit();
        this.msg("已选中图形，可拖中心手柄移动");
        return;
      }
      this.gamepadSketchConfirm();
      return;
    }
    if (this.pointers.size || this.dragInfo || this.pinch || this.partDrag || !dt) return;
    if (!this.moveMode && !pen && (pad.lookX || pad.lookY)) {
      this.camAnim = null;
      const px = (1.55 * dt) / 0.0075;
      this.rotateBy(pad.lookX * px, -pad.lookY * px);
    }
    const panX = (pointer.on ? 0 : pad.panX) || (this.moveMode ? pad.lookX : 0);
    const panY = (pointer.on ? 0 : pad.panY) || (this.moveMode ? pad.lookY : 0);
    if (panX || panY) {
      this.camAnim = null;
      this.panBy(panX * 480 * dt, -panY * 480 * dt);
    }
    if (pad.zoom) this.zoomBy(Math.exp(-pad.zoom * dt * 1.2));
    if (pad.fit) this.fitView();
    if (pad.toggleProjection) this.setOrtho(!this.ortho);
    // 十字键 ←/→：草图里循环切换绘制工具（自由→多段线→矩形→圆→方管→六角→链轮）
    if (pad.cycleTool && this.mode === "sketch" && this.sketchIntent !== "edit") this.cycleDrawTool(pad.cycleTool);
    // 左摇杆按键（LSB）：绘画 / 选中模式切换
    if (pad.pickToggle && this.mode === "sketch" && this.sketchIntent !== "edit") this.toggleSketchPick();
    if (pad.cancel && !pointer.cancelConsumed && this.moveMode) this.setMoveMode(false);
    if (pad.cancel && !pointer.cancelConsumed && this.isSketchMoveMode() && (this.moveBaseIdx != null || this.moveDrag)) {
      this.clearMoveSnap(true);
      this.msg("移动：已取消参考点");
      return;
    }
    if (this.mode === "sketch" && pointer.on && (pad.panX || pad.panY)) {
      this.pointerClient = feudal3dAimClient(this.canvas.getBoundingClientRect());
      this.refreshCenterHover(this.pointerClient);
    }
    if (pad.confirm && this.isSketchMoveMode()) {
      this.gamepadMoveSnapConfirm();
      return;
    }
    if (pad.confirm && this.mode === "select") {
      this.noteSelectClick(feudal3dAimClient(this.canvas.getBoundingClientRect()));
    }
  }

  private setGamepadCrosshair(show: boolean) {
    if (!show) {
      this.gamepadMark?.remove();
      this.gamepadMark = null;
      return;
    }
    if (this.gamepadMark) return;
    const el = document.createElement("div");
    el.setAttribute("aria-hidden", "true");
    el.style.cssText =
      "position:absolute;left:50%;top:50%;width:18px;height:18px;margin:-9px 0 0 -9px;pointer-events:none;z-index:4;";
    el.innerHTML =
      '<div data-arm="v" style="position:absolute;left:8px;top:0;width:2px;height:18px;background:#2563eb;opacity:.85"></div>' +
      '<div data-arm="h" style="position:absolute;left:0;top:8px;width:18px;height:2px;background:#2563eb;opacity:.85"></div>';
    this.host.appendChild(el);
    this.gamepadMark = el;
    this.placeGamepadCrosshair();
  }

  private placeGamepadCrosshair() {
    const el = this.gamepadMark;
    if (!el) return;
    const pointer = feudal3dPointer();
    const x = pointer.on ? pointer.x : 0;
    const y = pointer.on ? pointer.y : 0;
    el.style.left = `${50 + x * 50}%`;
    el.style.top = `${50 - y * 50}%`;
    const color = pointer.on ? "#d97706" : "#2563eb";
    for (const arm of el.querySelectorAll<HTMLElement>("[data-arm]")) arm.style.background = color;
  }

  // —— 指针交互 ——

  private ndc(e: { clientX: number; clientY: number }): THREE.Vector2 {
    const rect = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
  }

  /** 事件坐标 → 草图平面上的点（不在草图模式返回 null） */
  private sketchPointAt(e: { clientX: number; clientY: number }): THREE.Vector2 | null {
    if (!this.sketch) return null;
    this.raycaster.setFromCamera(this.ndc(e), this.viewCam);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.sketch.plane, hit)) return null;
    return this.planeToLocal(hit);
  }

  /** iPad Safari 触摸的 pointerup 上 button 是 -1，仍应算一次点选或测量 */
  private isPrimaryPointer(e: PointerEvent) {
    return e.pointerType === "touch" || e.pointerType === "pen" || e.button === 0;
  }

  private coarsePointer(e: PointerEvent) {
    return e.pointerType === "touch" || e.pointerType === "pen";
  }

  private tapSlop(coarse: boolean) {
    return coarse ? TAP_MOVE_PX_COARSE : TAP_MOVE_PX;
  }

  private onPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* 忽略捕获失败 */
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.camAnim = null;

    if (this.pointers.size >= 2 && this.mode !== "sketch") {
      this.finishPartDrag();
      this.pendingExtrudeDrag = null;
      this.removePendingPreview();
      // 进入双指手势（缩放 + 平移）；取最近两个指针，残留的幽灵指针不影响
      const [p1, p2] = [...this.pointers.values()].slice(-2);
      this.pinch = {
        fingerDist: Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1,
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
      };
      this.dragInfo = null;
      this.pendingTap = null;
      return;
    }
    if (this.pointers.size !== 1) return;

    if (this.moveMode && this.mode === "select") {
      if (this.isPrimaryPointer(e)) {
        const target = this.pickNearest(e);
        if (target?.kind === "face") {
          const mesh = target.solid.mesh;
          this.raycaster.setFromCamera(this.ndc(e), this.viewCam);
          const hit = this.raycaster.intersectObject(mesh, false)[0]?.point.clone() ?? mesh.getWorldPosition(new THREE.Vector3());
          const viewDir = this.viewCam.getWorldDirection(new THREE.Vector3());
          this.partDrag = {
            solid: target.solid,
            plane: new THREE.Plane().setFromNormalAndCoplanarPoint(viewDir, hit),
            start: hit,
            origin: mesh.position.clone(),
            delta: new THREE.Vector3(),
          };
          this.dragInfo = null;
          this.canvas.style.cursor = "grabbing";
          return;
        }
      }
      this.dragInfo = { startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, moved: false, pan: true, coarse: this.coarsePointer(e) };
      return;
    }

    if (this.mode === "sketch") {
      // Ctrl / 中键拖动 = 平移画布（不触发绘制与选择）
      if (e.ctrlKey || e.metaKey || e.button === 1) {
        this.dragInfo = { startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, moved: false, pan: true, coarse: this.coarsePointer(e) };
        this.pendingTap = null;
        this.pendingPrimTap = null;
        this.sketchTap = null;
        return;
      }
      // 指针已在图形中点上：直接选中并拖中心手柄，不必先点轮廓线
      const nearCenter = this.centerNearPointer(e);
      if (nearCenter !== null) {
        const additive = e.ctrlKey || e.metaKey;
        if (additive || !this.sketchTargetSelected(nearCenter)) this.selectSketchTarget(nearCenter, additive);
        this.centerArm = null;
        if (!additive) {
          this.centerDrag = { sel: nearCenter };
          this.sketchTap = null;
          this.pendingTap = null;
          this.pendingPrimTap = null;
        }
        return;
      }
      if (this.centerArm) {
        const onEntity = this.hitSketchEntity(e);
        this.centerArm = null;
        this.clearSketchSelection();
        this.refreshSketchHighlight();
        this.updateDims();
        this.updateSketchObjects();
        this.emit();
        if (!onEntity) return;
      }
      // 拖动选中实体的中心手柄 = 平移该实体（靠近原点/其它顶点吸附）
      if (this.centerDrag) {
        this.applyCenterDragTo(e);
        return;
      }
      // 修改草图，或新建草图下的「移动」：先选参考点，再拖到吸附目标（原点始终可吸）
      if (this.sketchIntent === "edit" || this.tool === "move") {
        const vtx = this.hitSketchVertex(e);
        if (vtx >= 0) {
          this.selectedSketchSegs = [];
          this.sketchEntitySel = false;
          this.clearMultiSelection();
          if (this.selectedSketchPts.length && !this.selectedSketchPts.includes(vtx)) {
            this.selectedSketchPts = [vtx];
          }
          this.beginMoveDragFromBase(e, vtx);
          this.sketchTap = { x: e.clientX, y: e.clientY, outside: false, onEntity: true };
          this.refreshSketchHighlight();
          this.emit();
          return;
        }
        if (this.moveBaseIdx != null && this.sketchVertices()[this.moveBaseIdx]) {
          if (this.hitSketchEntity(e) || !this.isBackgroundClick(e)) {
            this.beginMoveDragFromBase(e, this.moveBaseIdx);
            this.sketchTap = { x: e.clientX, y: e.clientY, outside: false, onEntity: true };
            return;
          }
        }
        if (this.hitSketchEntity(e)) {
          // 选中模式点线：按实体选（点圆选整圆），手柄/尺寸随选中出现
          this.clearSketchSelection();
          const target = this.sketchChainAt(e);
          if (target === "prim") this.sketchEntitySel = true;
          else if (target === "poly") this.selPoly = true;
          else if (typeof target === "number") this.selExtras.push(target);
          this.selectedSketchPts = [];
          this.selectedSketchSegs = [];
          const base = this.moveBaseIdx;
          if (base != null) this.beginMoveDragFromBase(e, base);
          else this.msg("移动：已选中图形，可拖中心手柄移动（近原点吸附）；或点一个参考顶点做精确平移（吸附原点）");
          this.refreshSketchHighlight();
          this.emit();
          return;
        }
        const seg = this.hitSketchSegment(e);
        if (seg) {
          this.selectSketchSegment(seg);
          const base = this.moveBaseIdx ?? this.selectedSketchPts[0] ?? null;
          if (base != null) this.beginMoveDragFromBase(e, base);
          else this.msg("移动：请先点一个参考顶点，再拖到目标（原点可吸附）");
          this.sketchTap = { x: e.clientX, y: e.clientY, outside: false, onEntity: true };
          return;
        }
        const outside = this.isBackgroundClick(e);
        this.sketchTap = { x: e.clientX, y: e.clientY, outside, onEntity: false };
        if (outside && this.moveBaseIdx != null) {
          this.clearMoveSnap(true);
          this.msg("移动：已取消参考点，再点顶点选择");
          return;
        }
        if (!outside) this.boxDrag = { ax: e.clientX, ay: e.clientY, bx: e.clientX, by: e.clientY };
        return;
      }
      const outside = this.isBackgroundClick(e);
      // 已有选中：禁止画新图形——只允许拖中心手柄、点线选图（Ctrl=加选）、点空白取消选中
      if (this.sketchHasSelection()) {
        const hit = this.hitCenterHandle(e);
        if (hit !== null) {
          this.centerDrag = { sel: hit };
          this.sketchTap = null;
          this.pendingTap = null;
          this.pendingPrimTap = null;
          return;
        }
        this.sketchTap = { x: e.clientX, y: e.clientY, outside, onEntity: !outside && this.hitSketchEntity(e) };
        this.pendingTap = null;
        this.pendingPrimTap = null;
        return;
      }
      const onEntity = this.hitSketchEntity(e);
      this.sketchTap = { x: e.clientX, y: e.clientY, outside, onEntity };
      if (outside) return;
      // 画图优先：起点压在已有线上也允许起笔（拖动=画，点按=选中，见 up）
      if (this.isFreeHandTool()) {
        this.pendingTap = { x: e.clientX, y: e.clientY };
      } else {
        const p = this.sketchPointAt(e);
        if (!p) return;
        if (onEntity) {
          // 起点在已有线上：先记下，拖动超过阈值才真正开画（点按只选中，避免把图元误转成折线）
          this.pendingPrimTap = p;
        } else {
          // 已有完成图元时先并入轮廓列表，再画下一个（避免覆盖）
          this.pushSketchUndo();
          this.stashPrimIntoPolys();
          this.primDrag = { ax: p.x, ay: p.y };
        }
      }
    } else {
      // 保留草图的中心手柄：按下即进入拖拽拉伸/切除（不转视角、不选面）
      if (this.pendingSketch && this.hitPendingHandle(e)) {
        this.pendingExtrudeDrag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false, depth: 0 };
        this.dragInfo = null;
        this.pendingTap = null;
        this.canvas.style.cursor = "ns-resize";
        return;
      }
      this.dragInfo = {
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        moved: false,
        coarse: this.coarsePointer(e),
      };
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    this.pointerClient = { clientX: e.clientX, clientY: e.clientY };
    // 无按下的悬停：选择模式预高亮面；移动工具预览吸附；草图中点悬停即显示为可选
    if (!this.pointers.has(e.pointerId)) {
      if (this.isSketchMoveMode() && this.moveBaseIdx != null) {
        const raw = this.sketchPointAt(e);
        this.moveSnapHover = this.findMoveSnapAt(e, raw);
        this.refreshMoveSnapVisuals();
        this.emit();
      } else if (this.isSketchMoveMode()) {
        this.moveSnapHover = null;
        this.refreshMoveSnapVisuals();
      }
      this.refreshCenterHover(this.pointerClient);
      this.updateHover(e);
      return;
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 草图模式：Ctrl/中键平移拖动（sketch 分支会提前 return，这里先处理平移）
    if (this.dragInfo?.pan && this.mode === "sketch") {
      const dx = e.clientX - this.dragInfo.x;
      const dy = e.clientY - this.dragInfo.y;
      this.dragInfo.x = e.clientX;
      this.dragInfo.y = e.clientY;
      if (!this.dragInfo.moved) {
        const total = Math.hypot(e.clientX - this.dragInfo.startX, e.clientY - this.dragInfo.startY);
        if (total > this.tapSlop(!!this.dragInfo.coarse)) this.dragInfo.moved = true;
      }
      if (this.dragInfo.moved) this.panBy(dx, dy);
      return;
    }

    if (this.pointers.size >= 2 && this.mode !== "sketch") {
      const [p1, p2] = [...this.pointers.values()].slice(-2);
      const fingerDist = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      if (!this.pinch) {
        // 自愈：手势中途 pinch 丢失（如漏掉 pointerup 的残留指针干扰）时重建基准
        this.pinch = { fingerDist, midX, midY };
        this.dragInfo = null;
        this.pendingTap = null;
        this.camAnim = null;
        return;
      }
      // 缩放按每步指距比累积（基准是当前 dist，不能用手势开始时的 dist，
      // 否则每个 move 事件只反映本步的微小比值、互相覆盖，缩放几乎不动）
      this.cam.dist = THREE.MathUtils.clamp(
        this.cam.dist * Math.pow(this.pinch.fingerDist / fingerDist, PINCH_ZOOM_GAIN),
        this.minDist(),
        DIST_MAX,
      );
      this.panBy(midX - this.pinch.midX, midY - this.pinch.midY);
      this.pinch.fingerDist = fingerDist;
      this.pinch.midX = midX;
      this.pinch.midY = midY;
      return;
    }

    if (this.partDrag) {
      this.raycaster.setFromCamera(this.ndc(e), this.viewCam);
      const hit = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.partDrag.plane, hit)) {
        this.partDrag.delta.copy(hit).sub(this.partDrag.start);
        this.partDrag.solid.mesh.position.copy(this.partDrag.origin).add(this.partDrag.delta);
      }
      return;
    }

    // 保留草图拖拽拉伸/切除：屏幕位移沿法线投影成深度，实时预览
    if (this.pendingExtrudeDrag) {
      const drag = this.pendingExtrudeDrag;
      if (e.pointerId !== drag.pointerId) return;
      if (!drag.moved) {
        const total = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
        if (total <= this.tapSlop(this.coarsePointer(e))) return;
        drag.moved = true;
      }
      const depth = this.pendingExtrudeDepthAt(e);
      if (!this.pendingPreview || Math.abs(depth - drag.depth) >= 0.4) {
        drag.depth = depth;
        this.updatePendingPreview(depth);
        this.emit();
      }
      return;
    }

    if (this.mode === "sketch") {
      if (this.centerDrag) {
        this.applyCenterDragTo(e);
        return;
      }
      if (this.moveDrag) {
        this.applyMoveDragTo(e);
        return;
      }
      if (this.boxDrag) {
        this.boxDrag.bx = e.clientX;
        this.boxDrag.by = e.clientY;
        this.syncBoxOverlay();
        return;
      }
      if (this.primDrag) {
        const p = this.sketchPointAt(e);
        if (p) this.applyPrimDragPoint(p);
      } else if (this.stroking) {
        const p = this.sketchPointAt(e);
        if (p) this.appendStrokePoint(p);
      } else if (this.pendingTap) {
        const dx = e.clientX - this.pendingTap.x;
        const dy = e.clientY - this.pendingTap.y;
        if (Math.hypot(dx, dy) > this.tapSlop(this.coarsePointer(e))) {
          // 点按变成了拖动：开始一笔自由绘制
          const p = this.sketchPointAt(e);
          if (p) {
            this.stroking = true;
            this.strokePts = [p];
          }
          this.pendingTap = null;
        }
      } else if (this.pendingPrimTap) {
        const dx = e.clientX - (this.sketchTap?.x ?? e.clientX);
        const dy = e.clientY - (this.sketchTap?.y ?? e.clientY);
        if (Math.hypot(dx, dy) > this.tapSlop(this.coarsePointer(e))) {
          // 点按变成了拖动：从按下的点开始画新图元（此时才把旧图元并入轮廓）
          this.pushSketchUndo();
          this.stashPrimIntoPolys();
          this.primDrag = { ax: this.pendingPrimTap.x, ay: this.pendingPrimTap.y };
          this.pendingPrimTap = null;
        }
      }
      return;
    }

    if (this.dragInfo) {
      const dx = e.clientX - this.dragInfo.x;
      const dy = e.clientY - this.dragInfo.y;
      this.dragInfo.x = e.clientX;
      this.dragInfo.y = e.clientY;
      if (!this.dragInfo.moved) {
        // 相对按下起点的累计位移超过阈值才算拖动，避免点选时视角抖动
        const total = Math.hypot(e.clientX - this.dragInfo.startX, e.clientY - this.dragInfo.startY);
        if (total > this.tapSlop(!!this.dragInfo.coarse)) this.dragInfo.moved = true;
      }
      if (this.dragInfo.moved) {
        if (this.dragInfo.pan) this.panBy(dx, dy);
        else this.rotateBy(dx, dy);
      }
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pinch && this.pointers.size < 2) this.pinch = null;

    // 保留草图拖拽拉伸/切除：松手提交（轻点不动 = 不生成）
    if (this.pendingExtrudeDrag) {
      const drag = this.pendingExtrudeDrag;
      this.pendingExtrudeDrag = null;
      this.canvas.style.cursor = "default";
      this.removePendingPreview();
      if (drag.moved && e.type !== "pointercancel" && this.isPrimaryPointer(e)) {
        void this.commitPendingExtrude(drag.depth).finally(() => this.emit());
      } else {
        this.emit();
      }
      return;
    }

    if (this.partDrag) {
      this.finishPartDrag();
      this.dragInfo = null;
      return;
    }
    if (this.moveMode && this.mode === "select") {
      this.dragInfo = null;
      return;
    }

    if (this.mode === "sketch") {
      this.dragInfo = null;
      if (this.centerDrag) {
        const snapped = this.moveSnapHover;
        this.centerDrag = null;
        this.moveSnapHover = null;
        this.refreshMoveSnapVisuals();
        if (snapped) this.msg(`移动：中心手柄已吸附到${snapped.label}`);
      }
      if (this.sketchIntent === "edit" || this.tool === "move") {
        if (this.moveDrag) {
          const drag = this.moveDrag;
          const moved = Math.hypot(drag.applied.x, drag.applied.y) > 1e-6;
          const snapped = drag.snapped;
          const label = drag.snapLabel;
          this.moveDrag = null;
          this.sketchTap = null;
          if (snapped) {
            // 吸附成功：结束本次移动（清参考点；移动工具则退出，下次需重新点「移动」）
            this.completeMoveAfterSnap(label || "目标点");
            return;
          }
          if (moved) this.msg("移动：已平移；可再拖或重选参考点");
          else if (this.moveBaseIdx != null) this.msg("移动：已选参考点，拖到目标（可吸附原点）");
          this.refreshMoveSnapVisuals();
          this.emit();
          return;
        }
        if (this.boxDrag) {
          const small = Math.hypot(this.boxDrag.bx - this.boxDrag.ax, this.boxDrag.by - this.boxDrag.ay) < 8;
          if (small) {
            if (this.sketchTap?.outside) this.clickOutsideSketch();
            else {
              this.selectedSketchPts = [];
              this.selectedSketchSegs = [];
              this.sketchEntitySel = false;
              this.clearMultiSelection();
              this.refreshSketchHighlight();
              this.emit();
            }
          } else this.selectSketchInBox();
          this.hideBoxOverlay();
          this.sketchTap = null;
          return;
        }
        if (this.sketchTap?.outside) this.clickOutsideSketch();
        this.sketchTap = null;
        this.pendingTap = null;
        return;
      }
      const tap = this.sketchTap;
      this.sketchTap = null;
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= this.tapSlop(this.coarsePointer(e))) {
        if (tap.onEntity) {
          this.pendingPrimTap = null;
          this.pendingTap = null;
          // 点中的是哪个草图实体："prim"=当前图元，"poly"=主轮廓，number=附加轮廓
          const target = this.sketchChainAt(e);
          if (target === null) return;
          if (e.ctrlKey || e.metaKey) {
            // Ctrl：加入/移出多选
            if (target === "prim") this.sketchEntitySel = !this.sketchEntitySel;
            else if (target === "poly") this.selPoly = !this.selPoly;
            else {
              const k = this.selExtras.indexOf(target);
              if (k >= 0) this.selExtras.splice(k, 1);
              else this.selExtras.push(target);
            }
          } else {
            // 普通点击：换成只选这一个
            this.clearSketchSelection();
            if (target === "prim") this.sketchEntitySel = true;
            else if (target === "poly") this.selPoly = true;
            else this.selExtras.push(target);
          }
          this.refreshSketchHighlight();
          this.updateDims();
          this.updateSketchObjects();
          this.emit();
          return;
        }
        if (tap.outside) {
          this.clickOutsideSketch();
          this.pendingTap = null;
          return;
        }
        // 面内空白：有选中就取消选中（没选中才落点加角点）
        if (this.sketchHasSelection()) {
          this.clearSketchSelection();
          this.refreshSketchHighlight();
          this.updateDims();
          this.updateSketchObjects();
          this.emit();
          return;
        }
      }
      this.pendingPrimTap = null;
      if (this.primDrag) {
        this.commitPrimDrag();
      } else if (this.stroking) {
        this.endStroke(false);
      } else if (this.pendingTap) {
        const p = this.sketchPointAt(e);
        if (p) this.addSketchVertex(p);
      }
      this.pendingTap = null;
      return;
    }

    if (this.dragInfo) {
      if (!this.dragInfo.moved && this.isPrimaryPointer(e)) {
        if (this.mode === "select") this.noteSelectClick(e);
        else if (this.mode === "extrude" && this.isBackgroundClick(e)) this.exitCurrentEdit();
        else if (this.mode === "edgeFillet") this.pickEdgeAt(e);
        else if (this.mode === "edgeFlange") this.pickSheetEdgeAt(e);
        else if (this.mode === "measure") this.pickMeasureAt(e);
      }
      this.dragInfo = null;
    }
  };

  private clearFaceHover() {
    if (this.hover) {
      const solid = this.hover.solid;
      this.hover = null;
      this.repaint(solid);
    }
    if (this.hoverPlaneIdx !== null) {
      const i = this.hoverPlaneIdx;
      this.hoverPlaneIdx = null;
      this.repaintPlane(i);
    }
  }

  private onPointerLeave = (e: PointerEvent) => {
    const next = e.relatedTarget;
    const ontoChrome =
      next instanceof Node &&
      (this.sketchDeleteBtn.contains(next) || this.dimLabels.some((l) => l.el.contains(next)));
    if (!ontoChrome) {
      this.pointerClient = null;
      this.disarmCenterHover();
    }
    this.clearFaceHover();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoomBy(e.deltaY > 0 ? 1.12 : 1 / 1.12);
  };

  private onSketchKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && this.moveMode) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      this.setMoveMode(false);
      return;
    }
    if (e.key === "Escape" && this.isSketchMoveMode() && (this.moveBaseIdx != null || this.moveDrag)) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      this.clearMoveSnap(true);
      this.msg("移动：已取消参考点");
      return;
    }
    if (this.mode !== "sketch") return;
    // Ctrl+Z：撤销上一步草图操作（画图元/落笔/移动/删除/改尺寸）
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.repeat && e.key.toLowerCase() === "z") {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      this.undoSketchStep();
      return;
    }
    // S：绘画 / 选中模式切换
    if ((e.key === "s" || e.key === "S") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      this.toggleSketchPick();
      return;
    }
    // E：把当前草图拉伸成体（钣金即基体法兰），轮廓不足在 beginExtrudeFromSketch 里提示
    if ((e.key === "e" || e.key === "E") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      this.beginExtrudeFromSketch();
      return;
    }
    if (e.key === "Escape" && this.sketchHasSelection()) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      this.centerArm = null;
      this.clearSketchSelection();
      this.refreshSketchHighlight();
      this.updateDims();
      this.updateSketchObjects();
      this.emit();
      return;
    }
    // 没有选中：Esc 退出草图（有选中时先取消选中）
    if (e.key === "Escape") {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      this.cancelSketch();
      return;
    }
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    if (this.dimEditing) return;
    e.preventDefault();
    this.deleteSelectedSketchLines();
  };

  private updateHover(e: PointerEvent) {

    if (this.mode !== "select" && this.mode !== "measure") {
      this.clearFaceHover();
      return;
    }
    const target = this.pickNearest(e);
    const hit = target?.kind === "face" ? { solid: target.solid, faceId: target.faceId } : null;
    const planeIdx = !hit && target?.kind === "plane" ? target.idx : null;
    if (this.hoverPlaneIdx !== planeIdx) {
      const old = this.hoverPlaneIdx;
      this.hoverPlaneIdx = planeIdx;
      if (old !== null) this.repaintPlane(old);
      if (planeIdx !== null) this.repaintPlane(planeIdx);
    }
    const prev = this.hover;
    if (!hit) {
      if (prev) {
        this.hover = null;
        this.repaint(prev.solid);
      }
      return;
    }
    if (prev && prev.solid === hit.solid && prev.faceId === hit.faceId) return;
    this.hover = hit;
    if (prev) this.repaint(prev.solid);
    this.repaint(hit.solid);
  }

  /** 射线拾取最近的命中：优先实体面，其次上视基准面（按距离取近者） */
  private refreshSketchHighlight() {
    // 基线恒为草图蓝：选中高亮只由 sketchSelLine 描亮（整条 sketchLine 变色就是"点一根线全选"）
    (this.sketchLine.material as THREE.LineBasicMaterial).color.set(COLOR_SKETCH);
    (this.sketchInnerLine.material as THREE.LineBasicMaterial).color.set(COLOR_SKETCH);
    this.refreshSketchVertexColors();
    const selPairs: THREE.Vector3[] = [];
    if (this.mode === "sketch" && this.sketch) {
      const pushLoop = (pts: THREE.Vector2[], wrap: boolean) => {
        for (let i = 1; i < pts.length; i++) selPairs.push(this.planeToWorld(pts[i - 1]), this.planeToWorld(pts[i]));
        if (wrap && pts.length >= 3) selPairs.push(this.planeToWorld(pts[pts.length - 1]), this.planeToWorld(pts[0]));
      };
      // 选中的图元：外轮廓（含内孔）描亮——不再把整条 sketchLine 变色（那就是"点一根线全选"）
      if (this.sketchEntitySel && this.prim) {
        pushLoop(this.contour, true);
        const inner = primInnerPoints(this.prim);
        if (inner && inner.length >= 3) pushLoop(inner, true);
      }
      // Ctrl 多选的轮廓
      if (this.selPoly && this.polygon.length >= 2) {
        pushLoop(this.polygon, this.polygonClosed || this.polyChainClosed(this.polygon));
      }
      for (const i of this.selExtras) {
        const pts = this.extraPolys[i];
        if (pts && pts.length >= 2) pushLoop(pts, !!this.extraClosed[i] || this.polyChainClosed(pts));
      }
      // 选中的单段（自由折线按段）
      if (!this.prim) {
        const segs = this.selectedSketchSegs.length ? this.selectedSketchSegs : this.inferredSegsFromPts();
        const chains = this.sketchPolys();
        for (const s of segs) {
          const pts = chains[s.chain];
          if (!pts) continue;
          const edges = polyEdgeList(pts, this.chainShowsWrap(s.chain, pts));
          const e = edges[s.edge];
          if (!e) continue;
          selPairs.push(this.planeToWorld(pts[e[0]]), this.planeToWorld(pts[e[1]]));
        }
      }
    }
    this.sketchSelLine.geometry.dispose();
    this.sketchSelLine.geometry = new THREE.BufferGeometry().setFromPoints(selPairs);
    this.sketchSelLine.visible = selPairs.length > 0;
    this.refreshCenterHoverLine();
    // 浮动删除按钮：有选中外接盒才显示，位置固定在视图右上角
    if (selPairs.length) {
      const box = new THREE.Box3();
      for (let i = 0; i < selPairs.length; i++) box.expandByPoint(selPairs[i]);
      this.sketchDeleteBox = box;
    } else if (this.sketchHasSelection() && this.selectedSketchPts.length) {
      const box = new THREE.Box3();
      for (const idx of this.selectedSketchPts) {
        const v = this.sketchVertices()[idx];
        if (v) box.expandByPoint(this.planeToWorld(v));
      }
      this.sketchDeleteBox = box.isEmpty() ? null : box;
    } else {
      this.sketchDeleteBox = null;
    }
  }

  /** 顶点点逐点着色：选中的橙、其余蓝（整批变色会在选中一段时把所有点都点亮） */
  private refreshSketchVertexColors() {
    const geo = this.sketchVertexPts.geometry;
    const pos = geo.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!pos || pos.count === 0) return;
    let colors = geo.getAttribute("color") as THREE.BufferAttribute | null;
    if (!colors || colors.count !== pos.count) {
      colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
      geo.setAttribute("color", colors);
    }
    const sel = new THREE.Color(COLOR_SELECTED);
    const base = new THREE.Color(COLOR_SKETCH);
    for (let i = 0; i < pos.count; i++) {
      const c = this.selectedSketchPts.includes(i) ? sel : base;
      colors.setXYZ(i, c.r, c.g, c.b);
    }
    colors.needsUpdate = true;
  }

  private distToSeg(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number {
    const ab = b.clone().sub(a);
    const t = ab.lengthSq() < 1e-8 ? 0 : THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
    return a.clone().addScaledVector(ab, t).distanceTo(p);
  }

  private placementRef(): { u: number; v: number; xName: string; yName: string } {
    if (this.sketchOnOrigin || !this.sketchFaceRect) {
      return { u: 0, v: 0, xName: "距原点X", yName: "距原点Y" };
    }
    return { u: this.sketchFaceRect.minU, v: this.sketchFaceRect.minV, xName: "距左", yName: "距下" };
  }

  private sketchVertices(): THREE.Vector2[] {
    if (this.prim) {
      if (this.prim.kind === "circle") return [new THREE.Vector2(this.prim.cx, this.prim.cy)];
      if (this.prim.kind === "hex") return hexContour(this.prim.cx, this.prim.cy, this.prim.r);
      return primPoints(this.prim);
    }
    return this.sketchPolys().flat();
  }


  /** 是否处于草图「移动/改图」交互（点选参考点 + 吸附平移） */
  private isSketchMoveMode(): boolean {
    return this.mode === "sketch" && (this.tool === "move" || this.sketchIntent === "edit");
  }

  private moveSnapRadiusPx(): number {
    return window.matchMedia("(pointer: coarse)").matches ? MOVE_SNAP_PX_COARSE : MOVE_SNAP_PX;
  }

  private clearMoveSnap(emit = true) {
    this.moveBaseIdx = null;
    this.moveDrag = null;
    this.moveSnapHover = null;
    this.hideMoveSnapVisuals();
    if (emit) this.emit();
  }

  /** 吸附成功后结束移动：清参考点；若当前是「移动」工具则退回自由绘制 */
  private completeMoveAfterSnap(label: string) {
    const leaveMoveTool = this.tool === "move";
    this.clearMoveSnap(false);
    if (leaveMoveTool) {
      this.tool = "free";
      this.canvas.style.cursor = "crosshair";
    }
    this.msg(`移动：已吸附到${label}，移动结束`);
    this.refreshMoveSnapVisuals();
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  private hideMoveSnapVisuals() {
    this.sketchSnapCandPts.visible = false;
    this.sketchSnapOriginPts.visible = false;
    this.sketchSnapBasePts.visible = false;
    this.sketchSnapActivePts.visible = false;
    this.sketchSnapGuide.visible = false;
  }

  /** 当前会一起平移的顶点下标（无选中 = 全部） */
  private movingSketchVertSet(): Set<number> {
    const verts = this.sketchVertices();
    if (!verts.length) return new Set();
    if (this.selectedSketchPts.length) return new Set(this.selectedSketchPts);
    if (this.sketchEntitySel || this.prim) return new Set(verts.map((_, i) => i));
    return new Set(verts.map((_, i) => i));
  }

  /** 吸附候选：原点永远在列；其它草图顶点（不含正在移动的那批） */
  private collectMoveSnapTargets(): { x: number; y: number; label: string }[] {
    const out: { x: number; y: number; label: string }[] = [{ x: 0, y: 0, label: "原点" }];
    const moving = this.movingSketchVertSet();
    const verts = this.sketchVertices();
    const seen = new Set<string>(["0,0"]);
    for (let i = 0; i < verts.length; i++) {
      if (moving.has(i)) continue;
      const p = verts[i];
      const key = `${Math.round(p.x * 1000) / 1000},${Math.round(p.y * 1000) / 1000}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ x: p.x, y: p.y, label: `顶点${i + 1}` });
    }
    return out;
  }

  /** 屏幕距离最近的吸附点；无命中返回 null（原点也按半径判定，不强制） */
  private findMoveSnapAt(
    client: { clientX: number; clientY: number },
    prefer?: THREE.Vector2 | null,
  ): { x: number; y: number; label: string } | null {
    if (!this.sketch) return null;
    const targets = this.collectMoveSnapTargets();
    const rad = this.moveSnapRadiusPx();
    let best: { x: number; y: number; label: string } | null = null;
    let bestD = rad;
    for (const t of targets) {
      const c = this.worldToClient(this.planeToWorld(new THREE.Vector2(t.x, t.y)));
      const d = Math.hypot(client.clientX - c.x, client.clientY - c.y);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    // 若指针落在草图面，也可用平面距离兜底（远距离视图时像素半径偏紧）
    if (!best && prefer) {
      let bestPlane: { x: number; y: number; label: string } | null = null;
      let bestPlaneD = 6; // 草图单位 mm 量级
      for (const t of targets) {
        const d = Math.hypot(prefer.x - t.x, prefer.y - t.y);
        if (d < bestPlaneD) {
          bestPlaneD = d;
          bestPlane = t;
        }
      }
      best = bestPlane;
    }
    return best;
  }

  private setMoveBaseIdx(idx: number) {
    const verts = this.sketchVertices();
    if (idx < 0 || idx >= verts.length) return;
    this.moveBaseIdx = idx;
    if (!this.selectedSketchPts.includes(idx)) {
      // 参考点并入选区：无选中则只标参考点，仍可拖整体（selected 空=整体）
      // 保持「空选=整体」语义：仅记录 base，不强行改成单点选
    }
    this.moveSnapHover = null;
    this.refreshMoveSnapVisuals();
    this.msg(`移动：已选参考点，拖到目标（可吸附原点或其它顶点）；Esc/再点空白取消参考点`);
    this.emit();
  }

  private beginMoveDragFromBase(e: { clientX: number; clientY: number }, baseIdx: number) {
    const verts = this.sketchVertices();
    const base = verts[baseIdx];
    if (!base) return;
    this.pushSketchUndo();
    const p = this.sketchPointAt(e) ?? base.clone();
    this.moveBaseIdx = baseIdx;
    this.moveDrag = {
      last: p.clone(),
      base0: base.clone(),
      applied: new THREE.Vector2(0, 0),
      snapped: false,
      snapLabel: "",
    };
    this.applyMoveDragTo(e);
  }

  private applyMoveDragTo(e: { clientX: number; clientY: number }) {
    const drag = this.moveDrag;
    if (!drag) return;
    const raw = this.sketchPointAt(e);
    if (!raw) return;
    const hit = this.findMoveSnapAt(e, raw);
    const target = hit ? new THREE.Vector2(hit.x, hit.y) : raw;
    drag.snapped = !!hit;
    drag.snapLabel = hit?.label ?? "";
    this.moveSnapHover = hit;
    const need = target.clone().sub(drag.base0);
    const stepX = need.x - drag.applied.x;
    const stepY = need.y - drag.applied.y;
    if (stepX || stepY) {
      this.translateSketch(stepX, stepY);
      drag.applied.set(need.x, need.y);
    } else {
      this.refreshMoveSnapVisuals();
      this.emit();
    }
    drag.last.copy(raw);
  }

  /** 拖中心手柄平移实体：手柄跟随指针，靠近原点（或未在移动的顶点）时吸附过去 */
  private applyCenterDragTo(e: { clientX: number; clientY: number }) {
    const drag = this.centerDrag;
    if (!drag) return;
    const cur = this.sketchPointAt(e);
    if (!cur) return;
    const handle = this.centerHandles.find((h) => h.sel === drag.sel);
    if (!handle) return;
    const snap = this.findMoveSnapAt(e, cur);
    this.moveSnapHover = snap;
    const target = snap ? new THREE.Vector2(snap.x, snap.y) : cur;
    const dx = target.x - handle.x;
    const dy = target.y - handle.y;
    if (dx || dy) {
      this.moveSketchEntityBy(drag.sel, dx, dy);
      this.updateDims();
      this.updateSketchObjects();
    }
    this.refreshMoveSnapVisuals();
    this.emit();
  }

  private refreshMoveSnapVisuals() {
    if ((!this.isSketchMoveMode() && !this.centerDrag) || !this.sketch) {
      this.hideMoveSnapVisuals();
      return;
    }
    // 原点始终显示
    const originW = this.planeToWorld(new THREE.Vector2(0, 0));
    this.sketchSnapOriginPts.geometry.dispose();
    this.sketchSnapOriginPts.geometry = new THREE.BufferGeometry().setFromPoints([originW]);
    this.sketchSnapOriginPts.visible = true;

    const candWorld: THREE.Vector3[] = [];
    for (const t of this.collectMoveSnapTargets()) {
      if (t.label === "原点") continue;
      candWorld.push(this.planeToWorld(new THREE.Vector2(t.x, t.y)));
    }
    this.sketchSnapCandPts.geometry.dispose();
    this.sketchSnapCandPts.geometry = new THREE.BufferGeometry().setFromPoints(candWorld);
    this.sketchSnapCandPts.visible = candWorld.length > 0;

    const verts = this.sketchVertices();
    if (this.moveBaseIdx != null && verts[this.moveBaseIdx]) {
      const bw = this.planeToWorld(verts[this.moveBaseIdx]);
      this.sketchSnapBasePts.geometry.dispose();
      this.sketchSnapBasePts.geometry = new THREE.BufferGeometry().setFromPoints([bw]);
      this.sketchSnapBasePts.visible = true;
    } else {
      this.sketchSnapBasePts.visible = false;
    }

    const active = this.moveSnapHover;
    if (active) {
      const aw = this.planeToWorld(new THREE.Vector2(active.x, active.y));
      this.sketchSnapActivePts.geometry.dispose();
      this.sketchSnapActivePts.geometry = new THREE.BufferGeometry().setFromPoints([aw]);
      this.sketchSnapActivePts.visible = true;
      if (this.moveBaseIdx != null && verts[this.moveBaseIdx]) {
        const bw = this.planeToWorld(verts[this.moveBaseIdx]);
        this.sketchSnapGuide.geometry.dispose();
        this.sketchSnapGuide.geometry = new THREE.BufferGeometry().setFromPoints([bw, aw]);
        this.sketchSnapGuide.visible = true;
      } else {
        this.sketchSnapGuide.visible = false;
      }
    } else {
      this.sketchSnapActivePts.visible = false;
      this.sketchSnapGuide.visible = false;
    }
  }

  /** 手柄准星：选参考点或确认吸附到准星下目标（优先原点） */
  private gamepadMoveSnapConfirm() {
    if (!this.isSketchMoveMode()) return;
    const e = feudal3dAimClient(this.canvas.getBoundingClientRect());
    if (this.moveBaseIdx == null) {
      const near = this.centerNearPointer(e);
      if (near !== null) {
        this.centerArm = null;
        if (!this.sketchTargetSelected(near)) this.selectSketchTarget(near, false);
        this.msg("移动：已选中图形，可拖中心手柄移动");
        return;
      }
      const vtx = this.hitSketchVertex(e);
      if (vtx >= 0) {
        this.setMoveBaseIdx(vtx);
        return;
      }
      this.msg("移动：请把准星对准参考顶点或图形中点后按 A");
      return;
    }
    const raw = this.sketchPointAt(e);
    const hit = this.findMoveSnapAt(e, raw) ?? { x: 0, y: 0, label: "原点" };
    const verts = this.sketchVertices();
    const base = verts[this.moveBaseIdx];
    if (!base) return;
    const dx = hit.x - base.x;
    const dy = hit.y - base.y;
    this.translateSketch(dx, dy);
    // 手柄确认吸附后同样结束移动会话
    this.completeMoveAfterSnap(hit.label);
  }

  private translateSketch(dx: number, dy: number) {
    if (!dx && !dy) return;
    if (this.prim) {
      const moveAll = this.selectedSketchPts.length === 0 || this.prim.kind === "circle" || this.prim.kind === "hex" || this.prim.kind === "sprocket";
      if (moveAll) {
        this.prim.cx += dx;
        this.prim.cy += dy;
      } else if (this.prim.kind === "rect" || this.prim.kind === "tube") {
        this.prim.cx += dx;
        this.prim.cy += dy;
      }
    } else {
      const verts = this.sketchVertices();
      const idx = this.selectedSketchPts.length ? this.selectedSketchPts : verts.map((_, i) => i);
      const seen = new Set<THREE.Vector2>();
      for (const i of idx) {
        const p = verts[i];
        if (!p || seen.has(p)) continue;
        seen.add(p);
        p.add(new THREE.Vector2(dx, dy));
      }
    }
    for (const loop of this.nativeInnerLoops) for (const p of loop) { p[0] += dx; p[1] += dy; }
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  private hideBoxOverlay() {
    if (this.boxOverlay) this.boxOverlay.style.display = "none";
    this.boxDrag = null;
  }

  private syncBoxOverlay() {
    const el = this.boxOverlay;
    const b = this.boxDrag;
    if (!el || !b) return;
    const rect = this.canvas.getBoundingClientRect();
    const x0 = Math.min(b.ax, b.bx) - rect.left;
    const y0 = Math.min(b.ay, b.by) - rect.top;
    el.style.display = "block";
    el.style.left = `${x0}px`;
    el.style.top = `${y0}px`;
    el.style.width = `${Math.abs(b.bx - b.ax)}px`;
    el.style.height = `${Math.abs(b.by - b.ay)}px`;
  }

  private worldToClient(w: THREE.Vector3): { x: number; y: number } {
    const v = w.clone().project(this.viewCam);
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
  }

  private hitSketchVertex(e: { clientX: number; clientY: number }): number {
    const pts = this.sketchVertices();
    let best = -1;
    let bestD = window.matchMedia("(pointer: coarse)").matches ? 24 : 14;
    for (let i = 0; i < pts.length; i++) {
      const c = this.worldToClient(this.planeToWorld(pts[i]));
      const d = Math.hypot(e.clientX - c.x, e.clientY - c.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  private selectSketchInBox() {
    const b = this.boxDrag;
    if (!b) return;
    const x0 = Math.min(b.ax, b.bx), x1 = Math.max(b.ax, b.bx);
    const y0 = Math.min(b.ay, b.by), y1 = Math.max(b.ay, b.by);
    const pts = this.sketchVertices();
    const hit: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const c = this.worldToClient(this.planeToWorld(pts[i]));
      if (c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1) hit.push(i);
    }
    this.selectedSketchPts = hit;
    this.selectedSketchSegs = this.inferredSegsFromPts();
    this.sketchEntitySel = hit.length > 0 || this.selectedSketchSegs.length > 0;
    this.refreshSketchHighlight();
    this.emit();
  }

  /** 点是否落在当前草图图元（圆/矩形/折线）上 */
  private hitSketchEntity(e: { clientX: number; clientY: number }): boolean {
    if (this.mode !== "sketch" && this.mode !== "extrude") return false;
    const p = this.sketchPointAt(e);
    if (!p) return false;
    // 容差随缩放自适应：至少 4 个世界单位，或约 6 个屏幕像素
    // （正交相机没有 fov，按透视公式会算出 NaN → pad=NaN → 什么都点不中；正交直接用视锥高度）
    const rect = this.canvas.getBoundingClientRect();
    const h = Math.max(1, rect.height);
    const wpp = this.ortho
      ? (this.orthoCam.top - this.orthoCam.bottom) / h
      : (2 * this.viewCam.position.distanceTo(this.sketch ? this.sketch.origin : this.viewCam.position) *
          Math.tan(((this.viewCam as THREE.PerspectiveCamera).fov * Math.PI) / 360)) /
        h;
    const pad = Math.max(4, wpp * 6);
    if (this.prim) {
      // 图元只认轮廓线附近，圈内/框内不算（否则内圆永远点不中）
      if (this.prim.kind === "circle" || this.prim.kind === "hex" || this.prim.kind === "sprocket") {
        if (Math.abs(Math.hypot(p.x - this.prim.cx, p.y - this.prim.cy) - this.prim.r) <= pad) return true;
      } else {
        const dx = Math.abs(p.x - this.prim.cx);
        const dy = Math.abs(p.y - this.prim.cy);
        if (
          (Math.abs(dx - this.prim.w / 2) <= pad && dy <= this.prim.h / 2 + pad) ||
          (Math.abs(dy - this.prim.h / 2) <= pad && dx <= this.prim.w / 2 + pad)
        ) {
          return true;
        }
      }
    }
    if (this.polygon.length === 0 && this.extraPolys.length === 0) return false;
    const hitChains = this.sketchPolys();
    for (let i = 0; i < hitChains.length; i++) {
      const poly = hitChains[i];
      for (const v of poly) if (v.distanceTo(p) < pad) return true;
      const wrap = this.prim ? this.polyChainClosed(poly) || this.forcedClosedAt(i) : this.chainShowsWrap(i, poly);
      const edges = polyEdgeList(poly, wrap);
      for (const [a, b] of edges) {
        if (this.distToSeg(p, poly[a], poly[b]) < pad) return true;
      }
    }
    return false;
  }

  private isBackgroundClick(e: { clientX: number; clientY: number }): boolean {
    if (this.pickNearest(e)) return false;
    if (this.hitSketchEntity(e)) return false;
    if (this.previewMesh) {
      this.raycaster.setFromCamera(this.ndc(e), this.viewCam);
      if (this.raycaster.intersectObject(this.previewMesh, false).length > 0) return false;
    }
    return true;
  }

  /** 未选中草图图元时点空白退出；已选中则先取消选中 */
  /** 草图里是否有任何选中（图元/主轮廓/附加轮廓/顶点/线段） */
  private sketchHasSelection(): boolean {
    return (
      this.sketchEntitySel ||
      this.selPoly ||
      this.selExtras.length > 0 ||
      this.selectedSketchPts.length > 0 ||
      this.selectedSketchSegs.length > 0
    );
  }

  /** 清掉全部草图选中（含 Ctrl 多选与手柄拖拽态） */
  private clearSketchSelection() {
    this.sketchEntitySel = false;
    this.selPoly = false;
    this.selExtras = [];
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.centerHandles = [];
    this.centerDrag = null;
  }

  /** 只清 Ctrl 多选部分（保留图元/顶点/线段选中） */
  private clearMultiSelection() {
    this.selPoly = false;
    this.selExtras = [];
    this.centerHandles = [];
    this.centerDrag = null;
  }

  /** 各图形中点（图元用圆心/矩形中心，轮廓用包围盒中心） */
  private sketchCenters(): { sel: "prim" | "poly" | number; x: number; y: number }[] {
    const out: { sel: "prim" | "poly" | number; x: number; y: number }[] = [];
    if (this.prim) out.push({ sel: "prim", x: this.prim.cx, y: this.prim.cy });
    if (this.polygon.length >= 2 && !(this.prim && this.primMatchesPolygon())) {
      const b = this.contourBounds(this.polygon);
      if (Number.isFinite(b.cx) && Number.isFinite(b.cy)) out.push({ sel: "poly", x: b.cx, y: b.cy });
    }
    for (let i = 0; i < this.extraPolys.length; i++) {
      const pts = this.extraPolys[i];
      if (pts.length < 2) continue;
      const b = this.contourBounds(pts);
      if (Number.isFinite(b.cx) && Number.isFinite(b.cy)) out.push({ sel: i, x: b.cx, y: b.cy });
    }
    return out;
  }

  private centerEnterPx(): number {
    return window.matchMedia("(pointer: coarse)").matches ? 32 : 24;
  }

  private centerKeepPx(): number {
    return window.matchMedia("(pointer: coarse)").matches ? 180 : 140;
  }

  /** 屏幕上离指针最近、且进入可选半径的图形中点 */
  private centerNearPointer(e: { clientX: number; clientY: number }): "prim" | "poly" | number | null {
    if (!this.sketch || this.mode !== "sketch") return null;
    let best: "prim" | "poly" | number | null = null;
    let bestD = this.centerEnterPx();
    for (const h of this.sketchCenters()) {
      const c = this.worldToClient(this.planeToWorld(new THREE.Vector2(h.x, h.y)));
      const d = Math.hypot(e.clientX - c.x, e.clientY - c.y);
      if (d < bestD) {
        bestD = d;
        best = h.sel;
      }
    }
    return best;
  }

  private sketchTargetSelected(target: "prim" | "poly" | number): boolean {
    if (target === "prim") return this.sketchEntitySel;
    if (target === "poly") return this.selPoly;
    return this.selExtras.includes(target);
  }

  /** 点选或悬停选中一个草图图形（圆/矩形/轮廓） */
  private selectSketchTarget(target: "prim" | "poly" | number, additive: boolean) {
    if (additive) {
      if (target === "prim") this.sketchEntitySel = !this.sketchEntitySel;
      else if (target === "poly") this.selPoly = !this.selPoly;
      else {
        const k = this.selExtras.indexOf(target);
        if (k >= 0) this.selExtras.splice(k, 1);
        else this.selExtras.push(target);
      }
    } else {
      this.clearSketchSelection();
      if (target === "prim") this.sketchEntitySel = true;
      else if (target === "poly") this.selPoly = true;
      else this.selExtras.push(target);
    }
    this.centerHover = null;
    this.refreshSketchHighlight();
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  private pointerKeepsArm(e: { clientX: number; clientY: number }): boolean {
    const arm = this.centerArm;
    if (arm == null) return false;
    const c = this.sketchCenters().find((h) => h.sel === arm);
    if (c) {
      const p = this.worldToClient(this.planeToWorld(new THREE.Vector2(c.x, c.y)));
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= this.centerKeepPx()) return true;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (el && (el === this.sketchDeleteBtn || this.sketchDeleteBtn.contains(el))) return true;
    for (const l of this.dimLabels) {
      const r = l.el.getBoundingClientRect();
      const pad = 36;
      if (e.clientX >= r.left - pad && e.clientX <= r.right + pad && e.clientY >= r.top - pad && e.clientY <= r.bottom + pad) {
        return true;
      }
    }
    return false;
  }

  /** 指针移到图形中点：自动亮起尺寸和中心手柄，变成可选；移开则取消这次临时选中 */
  private refreshCenterHover(e: { clientX: number; clientY: number }) {
    if (
      this.mode !== "sketch" ||
      !this.sketch ||
      this.primDrag ||
      this.stroking ||
      this.centerDrag ||
      this.moveDrag ||
      this.dimEditing
    ) {
      return;
    }
    if (this.centerArm) {
      const entered = this.centerNearPointer(e);
      if (entered != null && entered !== this.centerArm) {
        this.disarmCenterHover();
      } else if (this.pointerKeepsArm(e)) {
        if (!this.sketchTargetSelected(this.centerArm) && entered === this.centerArm) {
          const arm = this.centerArm;
          this.selectSketchTarget(arm, false);
          this.centerArm = arm;
        }
        this.setCenterHover(null);
        this.canvas.style.cursor = "pointer";
        return;
      } else {
        this.disarmCenterHover();
      }
    }
    const near = this.centerNearPointer(e);
    if (near != null && !this.sketchHasSelection()) {
      this.selectSketchTarget(near, false);
      this.centerArm = near;
      this.setCenterHover(null);
      this.canvas.style.cursor = "pointer";
      return;
    }
    this.setCenterHover(near != null && !this.sketchTargetSelected(near) ? near : null);
    if (near != null) this.canvas.style.cursor = "pointer";
    else if (this.canvas.style.cursor === "pointer") this.canvas.style.cursor = "default";
  }

  private disarmCenterHover() {
    this.setCenterHover(null);
    if (this.canvas.style.cursor === "pointer") this.canvas.style.cursor = "default";
    if (!this.centerArm) return;
    const armed = this.centerArm;
    this.centerArm = null;
    if (!this.sketchTargetSelected(armed)) return;
    this.clearSketchSelection();
    this.refreshSketchHighlight();
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  private setCenterHover(next: "prim" | "poly" | number | null) {
    if (this.centerHover === next) return;
    this.centerHover = next;
    this.refreshCenterHoverLine();
    this.paintCenterHandles();
  }

  private appendEntityOutline(sel: "prim" | "poly" | number, into: THREE.Vector3[]) {
    const pushLoop = (pts: THREE.Vector2[], wrap: boolean) => {
      for (let i = 1; i < pts.length; i++) into.push(this.planeToWorld(pts[i - 1]), this.planeToWorld(pts[i]));
      if (wrap && pts.length >= 3) into.push(this.planeToWorld(pts[pts.length - 1]), this.planeToWorld(pts[0]));
    };
    if (sel === "prim" && this.prim) {
      pushLoop(this.contour, true);
      const inner = primInnerPoints(this.prim);
      if (inner && inner.length >= 3) pushLoop(inner, true);
      return;
    }
    if (sel === "poly") {
      pushLoop(this.polygon, this.polygon.length >= 3 && (this.polygonClosed || this.polyChainClosed(this.polygon)));
      return;
    }
    if (typeof sel !== "number") return;
    const pts = this.extraPolys[sel];
    if (!pts) return;
    pushLoop(pts, pts.length >= 3 && (!!this.extraClosed[sel] || this.polyChainClosed(pts)));
  }

  private refreshCenterHoverLine() {
    if (!this.sketchHoverLine) return;
    const pairs: THREE.Vector3[] = [];
    const hover = this.centerHover;
    if (this.mode === "sketch" && this.sketch && hover != null && !this.sketchTargetSelected(hover)) {
      this.appendEntityOutline(hover, pairs);
    }
    this.sketchHoverLine.geometry.dispose();
    this.sketchHoverLine.geometry = new THREE.BufferGeometry().setFromPoints(pairs);
    this.sketchHoverLine.visible = pairs.length > 0;
  }

  private paintCenterHandles() {
    const handles = this.centerHandles.slice();
    if (this.centerHover != null && !handles.some((h) => h.sel === this.centerHover)) {
      const extra = this.sketchCenters().find((h) => h.sel === this.centerHover);
      if (extra) handles.push(extra);
    }
    this.centerHandlePts.visible = handles.length > 0 && !!this.sketch && this.mode === "sketch";
    this.centerHandlePts.geometry.dispose();
    this.centerHandlePts.geometry = new THREE.BufferGeometry().setFromPoints(
      handles.map((h) => this.planeToWorld(new THREE.Vector2(h.x, h.y))),
    );
  }

  /** 命中选中实体的中心手柄（屏幕 14px 内），返回其选择标识 */
  private hitCenterHandle(e: { clientX: number; clientY: number }): "prim" | "poly" | number | null {
    if (!this.centerHandles.length || !this.sketch) return null;
    const rect = this.canvas.getBoundingClientRect();
    let best: { sel: "prim" | "poly" | number; d: number } | null = null;
    for (const h of this.centerHandles) {
      const v = this.planeToWorld(new THREE.Vector2(h.x, h.y)).project(this.viewCam);
      const sx = (v.x * 0.5 + 0.5) * rect.width + rect.left;
      const sy = (-v.y * 0.5 + 0.5) * rect.height + rect.top;
      const d = Math.hypot(e.clientX - sx, e.clientY - sy);
      if (d <= 14 && (!best || d < best.d)) best = { sel: h.sel, d };
    }
    return best ? best.sel : null;
  }

  /** 平移选中的草图实体：图元改中心，轮廓平移全部顶点 */
  private moveSketchEntityBy(sel: "prim" | "poly" | number, dx: number, dy: number) {
    if (sel === "prim") {
      if (this.prim) {
        this.prim.cx += dx;
        this.prim.cy += dy;
      }
    } else if (sel === "poly") {
      for (const p of this.polygon) {
        p.x += dx;
        p.y += dy;
      }
    } else {
      const pts = this.extraPolys[sel as number];
      if (pts) {
        for (const p of pts) {
          p.x += dx;
          p.y += dy;
        }
      }
    }
  }

  /** 点击位置命中的草图实体："prim"=当前图元，"poly"=主轮廓，number=附加轮廓下标，null=没点中 */
  private sketchChainAt(e: { clientX: number; clientY: number }): "prim" | "poly" | number | null {
    const seg = this.hitSketchSegment(e);
    if (seg) {
      if (seg.chain === 0) return "poly";
      let seen = 0;
      for (let i = 0; i < this.extraPolys.length; i++) {
        if (!this.extraPolys[i].length) continue;
        seen++;
        if (seen === seg.chain) return i;
      }
      return null;
    }
    if (this.prim && this.hitSketchEntity(e)) return "prim";
    return null;
  }

  private clickOutsideSketch() {
    if (this.sketchHasSelection()) {
      this.clearSketchSelection();
      this.refreshSketchHighlight();
      this.updateDims();
      this.updateSketchObjects();
      this.emit();
      return;
    }
    // 点空白只取消选中，不再退出草图（原来连点两次空白会丢弃整张草图）；退出走「退出草图」按钮
  }

  /** 特征编辑 / 拉伸预览：点空白退出 */
  private exitCurrentEdit() {
    if (this.mode === "extrude") {
      this.backToSelectHard();
      this.clearFeatureSelection();
      this.emit();
      return;
    }
    if (this.selectedFeatureId !== null) this.clearFeatureSelection();
    this.clearSelection();
  }

  private pickNearest(
    e: { clientX: number; clientY: number },
  ): { kind: "face"; solid: Solid; faceId: number } | { kind: "plane"; idx: number } | null {
    this.raycaster.setFromCamera(this.ndc(e), this.viewCam);
    let best:
      | { d: number; kind: "face"; solid: Solid; faceId: number }
      | { d: number; kind: "plane"; idx: number }
      | null = null;
    const solidHits = this.raycaster.intersectObjects((this.nativeGroup?this.nativeSolids:this.solids).map((s) => s.mesh), false);
    const sHit = solidHits[0];
    if (sHit && sHit.faceIndex !== undefined && sHit.faceIndex !== null) {
      const solid = (this.nativeGroup?this.nativeSolids:this.solids).find((s) => s.mesh === sHit.object);
      const faceId = solid ? solid.triFace[sHit.faceIndex] : undefined;
      if (solid && faceId !== undefined) best = { d: sHit.distance, kind: "face", solid, faceId };
    }
    if(this.nativeGroup)return best;
    const planeHits = this.raycaster.intersectObjects(this.planeMeshes, false);
    const pHit = planeHits[0];
    if (pHit) {
      const idx = this.planeMeshes.indexOf(pHit.object as THREE.Mesh);
      if (idx >= 0 && (!best || pHit.distance < best.d)) best = { d: pHit.distance, kind: "plane", idx };
    }
    return best;
  }

  /** 基准面顶点色/边框随选中与悬停状态刷新 */
  private repaintPlane(i: number) {
    const mesh = this.planeMeshes[i];
    const border = this.planeBorders[i];
    if (!mesh || !border) return;
    const selected = this.selectedPlaneIdx === i;
    const hovered = this.hoverPlaneIdx === i;
    const fill = mesh.material as THREE.MeshBasicMaterial;
    fill.color.set(selected ? "#f59e0b" : "#3b82f6");
    fill.opacity = selected ? 0.16 : hovered ? 0.12 : 0.05;
    const bm = border.material as THREE.LineBasicMaterial;
    bm.color.set(selected ? "#f59e0b" : "#60a5fa");
    bm.opacity = selected ? 0.9 : hovered ? 0.7 : 0.4;
  }

  private pickMeasureAt(e: { clientX: number; clientY: number }) {
    if (this.isBackgroundClick(e)) {
      this.exitMeasure();
      return;
    }
    const target = this.pickNearest(e);
    if (target?.kind !== "face") {
      this.msg("请点选实体平面");
      return;
    }
    const hit = { solid: target.solid, faceId: target.faceId };
    if (!this.sketchPlaneOf(hit.solid, hit.faceId)) {
      this.msg("测量只支持平面，请点选平面");
      return;
    }
    if (
      this.measureFaces.length === 1 &&
      this.measureFaces[0].solid === hit.solid &&
      this.measureFaces[0].faceId === hit.faceId
    ) {
      this.msg("请点选另一个平面");
      return;
    }
    const prev = this.measureFaces.slice();
    if (this.measureFaces.length >= 2) this.measureFaces = [hit];
    else this.measureFaces.push(hit);
    const solids = new Set([...prev, ...this.measureFaces].map((f) => f.solid));
    for (const solid of solids) this.repaint(solid);
    if (this.measureFaces.length === 1) this.msg("已选第一个面，再点选第二个平面");
    else {
      const d = this.measureDistanceOf();
      this.msg(d == null ? "两个面不平行，无法测垂直距离" : `垂直距离 ${fmtDim(d)} mm`);
    }
    this.updateDims();
    this.emit();
  }

  /** 始终选中上视基准面（不切换取消） */
  private selectOriginPlane(i: number) {
    if (this.mode !== "select") return;
    if (this.selected) {
      const sel = this.selected;
      this.selected = null;
      this.repaint(sel.solid);
    }
    if (this.selectedPlaneIdx !== null && this.selectedPlaneIdx !== i) this.repaintPlane(this.selectedPlaneIdx);
    this.selectedPlaneIdx = i;
    this.repaintPlane(i);
    this.clearFeatureSelection();
    this.emit();
  }

  private clearPickClickTimer() {
    if (!this.pickClick) return;
    window.clearTimeout(this.pickClick.timer);
    this.pickClick = null;
  }

  /** 单击选中面，双击进草图 */
  private noteSelectClick(e: { clientX: number; clientY: number }) {
    if (this.isBackgroundClick(e)) {
      this.clearPickClickTimer();
      this.exitCurrentEdit();
      return;
    }
    const x = e.clientX;
    const y = e.clientY;
    if (this.pickClick) {
      const near = Math.hypot(x - this.pickClick.x, y - this.pickClick.y) < 14;
      const prev = this.pickClick;
      this.clearPickClickTimer();
      if (near) {
        this.pickAt({ clientX: x, clientY: y }, "sketch");
        return;
      }
      this.pickAt({ clientX: prev.x, clientY: prev.y }, "edit");
    }
    this.pickClick = {
      x,
      y,
      timer: window.setTimeout(() => {
        const pos = this.pickClick;
        this.pickClick = null;
        if (pos) this.pickAt({ clientX: pos.x, clientY: pos.y }, "edit");
      }, DBLCLICK_MS),
    };
  }

  private applyFaceSelection(hit: { solid: Solid; faceId: number }) {
    const prev = this.selected;
    this.selected = hit;
    const surface = hit.solid.surfaces?.get(hit.faceId);
    if (surface?.kind === "cylinder") this.msg(`已选择完整圆柱面，直径 ${(surface.radius * 2).toFixed(3)} mm`);
    else if (surface?.kind === "curved") this.msg("已选择完整曲面");
    if (this.nativeGroup) {
      const plane = this.sketchPlaneOf(hit.solid, hit.faceId);
      if (plane) this.nativePick?.({ bodyIndex: hit.solid.mesh.userData.bodyIndex, point: plane.origin.toArray(), normal: plane.normal.toArray() });
    }
    if (prev && prev.solid !== hit.solid) this.repaint(prev.solid);
    this.repaint(hit.solid);
  }

  private pickAt(e: { clientX: number; clientY: number }, intent: "sketch" | "edit") {
    const target = this.pickNearest(e);
    if (target?.kind === "plane") {
      if (intent === "sketch") {
        this.selectOriginPlane(target.idx);
        this.enterSketch();
      } else {
        this.selectOriginPlane(target.idx);
      }
      return;
    }
    if (!target) {
      const prevPlane = this.selectedPlaneIdx;
      if (prevPlane !== null) {
        this.selectedPlaneIdx = null;
        this.repaintPlane(prevPlane);
      }
      if (this.selected) {
        const prev = this.selected;
        this.selected = null;
        this.repaint(prev.solid);
        this.emit();
      }
      this.clearFeatureSelection();
      return;
    }
    const hit = { solid: target.solid, faceId: target.faceId };
    if (intent === "edit" && this.sheetSolid && hit.solid === this.sheetSolid) {
      const featureId = this.sheetFeatureIdAtFace(hit.faceId);
      if (featureId != null) {
        if (this.selected) {
          const prev = this.selected;
          this.selected = null;
          this.repaint(prev.solid);
        }
        if (this.patternSeedPick != null || this.selectedFeatureId !== featureId) this.selectFeature(featureId);
        else this.emit();
        return;
      }
    }
    this.applyFaceSelection(hit);
    const surface = hit.solid.surfaces?.get(hit.faceId);
    const canSketch = surface?.kind !== "cylinder" && surface?.kind !== "curved";
    // 单击只选中面：进草图走双击（新建）、特征树点选（修改）或「草图」菜单
    if (intent === "edit") {
      this.emit();
      return;
    }
    if (canSketch) this.enterSketch();
    else this.emit();
  }

  private previewPrimAtAim() {
    const p = this.sketchPointAt(feudal3dAimClient(this.canvas.getBoundingClientRect()));
    if (p) this.applyPrimDragPoint(p);
  }

  /** 手柄草图笔：自由绘制按 A 落点；矩形/圆/方管/六角/链轮第一次 A 定起点，第二次 A 定大小。 */
  private gamepadSketchConfirm() {
    const p = this.sketchPointAt(feudal3dAimClient(this.canvas.getBoundingClientRect()));
    if (!p) {
      this.msg("笔尖不在草图面上，先把右摇杆移到草图里");
      return;
    }
    if (this.isFreeHandTool()) {
      this.addSketchVertex(p);
      return;
    }
    if (!this.primDrag) {
      this.stashPrimIntoPolys();
      this.primDrag = { ax: p.x, ay: p.y };
      this.msg("右摇杆拉出大小，再按 A 确定，B 取消");
      return;
    }
    this.applyPrimDragPoint(p);
    this.commitPrimDrag();
  }

  private applyPrimDragPoint(p: THREE.Vector2) {
    if (!this.primDrag) return;
    if (this.tool === "rect" || this.tool === "tube") {
      const base = {
        cx: (this.primDrag.ax + p.x) / 2,
        cy: (this.primDrag.ay + p.y) / 2,
        w: Math.abs(p.x - this.primDrag.ax),
        h: Math.abs(p.y - this.primDrag.ay),
      };
      this.prim = this.tool === "rect" ? { kind: "rect", ...base } : { kind: "tube", ...base, wall: this.tubeWall };
    } else if (this.tool === "hex") {
      this.prim = {
        kind: "hex",
        cx: this.primDrag.ax,
        cy: this.primDrag.ay,
        r: Math.hypot(p.x - this.primDrag.ax, p.y - this.primDrag.ay),
      };
    } else if (this.tool === "sprocket") {
      this.prim = {
        kind: "sprocket",
        cx: this.primDrag.ax,
        cy: this.primDrag.ay,
        r: Math.hypot(p.x - this.primDrag.ax, p.y - this.primDrag.ay),
        teeth: this.sprocketTeeth,
        chamfer: SPROCKET_08B.chamfer,
      };
    } else {
      this.prim = {
        kind: "circle",
        cx: this.primDrag.ax,
        cy: this.primDrag.ay,
        r: Math.hypot(p.x - this.primDrag.ax, p.y - this.primDrag.ay),
      };
    }
    this.updateDims();
    this.updateSketchObjects();
  }

  /** 矩形/方管/圆形拖拽收笔：太小的丢弃，合法的保留图元并固定在 2D 草图（不自动进拉伸）；画完退出绘制工具 */
  private commitPrimDrag() {
    this.primDrag = null;
    const prim = this.prim;
    if (!prim) return;
    if (!this.primIsValid(prim)) {
      this.prim = null;
      this.updateDims();
      this.updateSketchObjects();
      this.msg("拖动范围太小，请重新画");
      this.emit();
      return;
    }
    this.updateDims();
    this.updateSketchObjects();
    this.sketchLocked = true;
    this.msg("图案已固定在 2D；可继续画下一个、点线改尺寸，点「拉伸」生成");
    this.settleDrawState();
  }

  private addSketchVertex(p: THREE.Vector2) {
    this.pushSketchUndo();    // 点在起点附近且已有足够点 → 自动闭合，仍留在 2D 草图
    // 上一轮廓已闭合：把点作为新轮廓的起点，旧轮廓保留在 extraPolys
    if (this.polygon.length >= 3 && (this.polygonClosed || this.polyChainClosed(this.polygon))) {
      if (p.distanceTo(this.polygon[0]) >= SNAP_CLOSE_DIST) {
        this.extraPolys.push(this.polygon.map((q) => q.clone()));
        this.extraClosed.push(true);
        this.polygon = [p.clone()];
        this.polygonClosed = false;
        this.sketchLocked = false;
        this.updateSketchObjects();
        this.emit();
        return;
      }
      return;
    }
    if (this.polygon.length >= 3 && p.distanceTo(this.polygon[0]) < SNAP_CLOSE_DIST) {
      this.polygon.push(this.polygon[0].clone());
      this.updateSketchObjects();
      this.sketchLocked = true;
      this.polygonClosed = true;
      this.msg("轮廓已闭合固定在 2D；可继续画下一个，点「拉伸」生成");
      this.settleDrawState();
      return;
    }
    const last = this.polygon[this.polygon.length - 1];
    if (last && last.distanceTo(p) < 0.6) return;
    this.polygon.push(p);
    this.updateSketchObjects();
    this.emit();
  }

  private appendStrokePoint(p: THREE.Vector2) {
    const last = this.strokePts[this.strokePts.length - 1];
    if (last && last.distanceTo(p) < STROKE_SPACING) return;
    this.strokePts.push(p);
    this.updateSketchObjects();
  }

  /** 自由手绘类工具（自由 = 自动识别圆/矩形；多段线 = 原样折线）共用的笔画入口 */
  private isFreeHandTool(): boolean {
    return this.tool === "free" || this.tool === "polyline";
  }

  /** 笔画里的闭合环（带过圈容忍）：在笔画前 70% 里找离收笔最近的点，从那里截断重叠段成环；最近回环距 ≥32 视为不闭合 */
  private closedLoopOfStroke(pts: THREE.Vector2[]): THREE.Vector2[] | null {
    if (pts.length < 3) return null;
    const n = pts.length;
    let closeIdx = 0;
    let closeDist = Number.POSITIVE_INFINITY;
    const searchEnd = Math.max(3, Math.floor(n * 0.7));
    for (let i = 0; i < searchEnd; i++) {
      const d = pts[n - 1].distanceTo(pts[i]);
      if (d < closeDist) {
        closeDist = d;
        closeIdx = i;
      }
    }
    if (closeDist >= 32) return null;
    const loop = pts.slice(closeIdx);
    loop[loop.length - 1] = loop[0].clone();
    if (loop.length > 3 && loop[0].distanceTo(loop[loop.length - 1]) < 1e-6) loop.pop();
    return loop.length >= 3 ? loop : null;
  }

  /** 「自由」笔画的任意闭合环按轮廓固定：已有闭合轮廓时追加为下一环（与多段线闭合同款语义） */
  private acceptClosedStrokeLoop(loop: THREE.Vector2[]) {
    if (this.prim) this.stashPrimIntoPolys();
    const prevClosed = this.polygon.length >= 3 && (this.polygonClosed || this.polyChainClosed(this.polygon));
    if (prevClosed) {
      this.extraPolys.push(loop);
      this.extraClosed.push(true);
    } else {
      this.polygon = loop;
      this.polygonClosed = true;
    }
    this.sketchLocked = true;
    this.updateSketchObjects();
    this.msg(`已识别闭合轮廓（${loop.length} 点）；点「拉伸」生成，退出草图也不丢，可拖中心手柄拉伸`);
    this.settleDrawState();
  }

  /**
   * 笔画形状识别（带过圈容忍：手绘圆/矩形收笔常越过起点，见 closedLoopOfStroke）：
   * - 圆：≥5 个简化点，重心距离平均偏差 ≤17% 且最大 ≤40%；
   * - 矩形：反复去掉近共线的多余角后剩 4 角；或者闭合笔画大体轴对齐、四角都挨到外接盒
   *   （手绘边可以弯、可以多拐点，见 looseAxisRect）。
   * 其余返回 null，「自由」工具下若笔画闭合会按闭合轮廓保留（closedLoopOfStroke），不闭合才丢弃。
   */
  private recognizeStrokePrim(pts: THREE.Vector2[]): Extract<SketchPrim, { kind: "rect" | "circle" }> | null {
    if (pts.length < 4) return null;
    const loop = this.closedLoopOfStroke(pts);
    if (!loop) return null;
    // 圆
    if (loop.length >= 5) {
      const c = new THREE.Vector2();
      for (const p of loop) c.add(p);
      c.divideScalar(loop.length);
      const radii = loop.map((p) => p.distanceTo(c));
      const r = radii.reduce((a, b) => a + b, 0) / radii.length;
      const meanDev = radii.reduce((a, b) => a + Math.abs(b - r), 0) / radii.length;
      const maxDev = Math.max(...radii.map((d) => Math.abs(d - r)));
      if (r >= 1 && meanDev <= r * 0.17 && maxDev <= r * 0.4) {
        return { kind: "circle", cx: c.x, cy: c.y, r };
      }
    }
    // 矩形：去掉首尾重复后，反复删掉最接近共线的角，直到剩 4 个或再也删不动
    let corners = loop.filter((p, i) => i === 0 || p.distanceTo(loop[i - 1]) > RDP_EPSILON);
    if (corners.length > 2 && corners[0].distanceTo(corners[corners.length - 1]) <= RDP_EPSILON) corners.pop();
    while (corners.length > 4) {
      let flatIdx = -1;
      let flatTurn = Number.POSITIVE_INFINITY;
      for (let i = 0; i < corners.length; i++) {
        const a = corners[(i + corners.length - 1) % corners.length];
        const b = corners[i];
        const d = corners[(i + 1) % corners.length];
        const v1 = b.clone().sub(a);
        const v2 = d.clone().sub(b);
        const cos = Math.abs(v1.dot(v2) / (v1.length() * v2.length() || 1));
        const turn = 1 - cos; // 越小越接近共线
        if (turn < flatTurn) {
          flatTurn = turn;
          flatIdx = i;
        }
      }
      // ≤0.34 ≈ 拐角偏离直线不到约 49°，手绘矩形边上的浅弯折可以抹掉；正六边形（0.5）不会被收成矩形
      if (flatIdx < 0 || flatTurn > 0.34) break;
      corners.splice(flatIdx, 1);
    }
    if (corners.length === 4) {
      let shortEdge = false;
      for (let i = 0; i < 4; i++) {
        if (corners[i].distanceTo(corners[(i + 1) % 4]) < 2) shortEdge = true;
      }
      const xs = corners.map((p) => p.x);
      const ys = corners.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs);
      const h = Math.max(...ys) - Math.min(...ys);
      if (!shortEdge && w >= 2 && h >= 2) {
        return {
          kind: "rect",
          cx: (Math.max(...xs) + Math.min(...xs)) / 2,
          cy: (Math.max(...ys) + Math.min(...ys)) / 2,
          w,
          h,
        };
      }
    }
    return looseAxisRect(loop);
  }

  /** 把最近一笔（原始点 + 简化点 + 识别结果）追加到本地笔画日志（my_data/feudal3d_sketch_log），便于诊断识别效果；失败静默。 */
  private logStroke(tool: string, raw: THREE.Vector2[], pts: THREE.Vector2[], result: string, shape: unknown) {
    const round = (p: THREE.Vector2): number[] => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
    const sample = (list: THREE.Vector2[]): number[][] => {
      const stride = Math.max(1, Math.ceil(list.length / 64));
      const out: number[][] = [];
      for (let i = 0; i < list.length; i += stride) out.push(round(list[i]));
      return out;
    };
    void fetch("/api/feudal3d-sketch-log", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tool,
        result,
        raw: sample(raw),
        pts: sample(pts),
        ...(shape ? { shape } : {}),
      }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
  }

  private endStroke(silent: boolean) {
    this.pushSketchUndo();
    const raw = this.strokePts;
    this.stroking = false;
    this.strokePts = [];
    let pts = simplifyPolyline(raw, RDP_EPSILON);
    if (pts.length >= 3 && polyArea(pts) < 1) pts = [];
    if (pts.length < 3) {
      if (!silent) this.msg("这一笔太短，请画大一点");
      this.updateSketchObjects();
      return;
    }
    // 收笔点接近起点 → 吸附闭合
    if (pts[0].distanceTo(pts[pts.length - 1]) < SNAP_CLOSE_DIST) {
      pts[pts.length - 1] = pts[0].clone();
    }
    if (this.tool === "polyline") this.logStroke(this.tool, raw, pts, "polyline", null);
    // 「自由」工具先做形状识别（圆/矩形转图元）；只有「多段线」才原样入轮廓
    if (this.tool !== "polyline") {
      const rec = this.recognizeStrokePrim(pts);
      if (rec && this.primIsValid(rec)) {
        this.logStroke(this.tool, raw, pts, rec.kind, rec);
        const hadPrim = !!this.prim;
        if (hadPrim) this.stashPrimIntoPolys();
        if (!hadPrim) {
          // 之前没有图元：丢弃可能残留的未完成折线，放上新图元。
          // 有图元时不能清 polygon——stash 刚把旧图元放进去了，清掉就是"画第二个圆第一个消失"
          this.polygon = [];
          this.polygonClosed = false;
        }
        this.prim = rec;
        this.commitPrimDrag();
        this.msg(
          rec.kind === "circle"
            ? `已识别为圆形 Ø${(rec.r * 2).toFixed(1)}；可移动或改直径，点「拉伸」生成`
            : `已识别为矩形 ${rec.w.toFixed(0)}×${rec.h.toFixed(0)}；可移动或改尺寸，点「拉伸」生成`,
        );
        return;
      }
      // 识别不出圆/矩但笔画闭合：按任意闭合轮廓保留（不再丢弃）
      const loop = this.closedLoopOfStroke(pts);
      if (loop && polyArea(loop) >= MIN_AREA) {
        this.logStroke(this.tool, raw, loop, "loop", null);
        this.acceptClosedStrokeLoop(loop);
        return;
      }
      this.logStroke(this.tool, raw, pts, "none", null);
      this.updateSketchObjects();
      this.msg(loop ? "闭合轮廓太小，请画大一点" : "这一笔没闭合：收笔回到起点附近就能成轮廓（任意形状都认）");
      this.emit();
      return;
    }
    const last = this.polygon[this.polygon.length - 1];
    const prevClosed =
      this.polygon.length >= 3 && (this.polygonClosed || this.polyChainClosed(this.polygon));
    if (!prevClosed && this.polygon.length > 0 && last && pts[0].distanceTo(last) < STROKE_JOIN_DIST) {
      // 续画：接在未闭合轮廓后面
      for (const p of pts.slice(1)) this.polygon.push(p);
    } else if (prevClosed) {
      // 上一轮廓已完成：新笔画追加为额外环，不覆盖
      const closed =
        pts.length >= 3 && pts[0].distanceTo(pts[pts.length - 1]) < SNAP_CLOSE_DIST;
      this.extraPolys.push(pts);
      this.extraClosed.push(closed);
      if (closed) {
        this.sketchLocked = true;
        this.updateSketchObjects();
        this.msg("轮廓已闭合固定在 2D；可继续画下一个，点「拉伸」生成");
        this.settleDrawState();
        return;
      }
      this.updateSketchObjects();
      this.emit();
      return;
    } else {
      // 另起轮廓（覆盖之前未完成的点）
      this.polygon = pts;
    }
    // 闭合 → 固定在 2D 草图，不自动进拉伸
    if (
      this.polygon.length >= 3 &&
      this.polygon[0].distanceTo(this.polygon[this.polygon.length - 1]) < SNAP_CLOSE_DIST
    ) {
      this.updateSketchObjects();
      this.sketchLocked = true;
      this.polygonClosed = true;
      this.msg("轮廓已闭合固定在 2D；可继续画下一个，点「拉伸」生成");
      this.settleDrawState();
      return;
    }
    this.updateSketchObjects();
    this.emit();
  }

  private msg(text: string) {
    this.message = text;
    this.messageSeq++;
    if (this.msgTimer !== null) window.clearTimeout(this.msgTimer);
    this.msgTimer = window.setTimeout(() => {
      this.message = "";
      this.emit();
    }, 3200);
  }

  private backToSelectHard() {
    this.removePreview();
    this.polygon = [];
    this.extraPolys = [];
    this.prim = null;
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.sketch = null;
    this.sketchFaceRect = null;
    this.sketchIntent = "";
    window.localStorage.removeItem(SKETCH_AUTOSAVE_KEY);
    this.editingFeatureId = null;
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.hideBoxOverlay();
    this.edgeCtx = null;
    this.clearEdgeHighlight();
    this.nativeEditing = null;
    this.nativeTarget = null;
    this.sketchEntitySel = false;
    this.clearMultiSelection();
    this.sheetEdgePicked = null;
    if (this.measureFaces.length) {
      const solids = this.measureFaces.map((f) => f.solid);
      this.measureFaces = [];
      for (const solid of solids) this.repaint(solid);
    }
    this.mode = "select";
    this.canvas.style.cursor = this.moveMode ? "move" : "default";
    const sel = this.selected;
    this.selected = null;
    if (sel) this.repaint(sel.solid);
    if (this.selectedPlaneIdx !== null) {
      const pi = this.selectedPlaneIdx;
      this.selectedPlaneIdx = null;
      this.repaintPlane(pi);
    }
    this.updateDims();
    this.updateSketchObjects();
    this.updatePendingSketchObjects();
  }

  private emit() {
    this.onState({
      flangeReverse: this.sheetFlangeReverse,
      mode: this.mode,
      workspace: this.workspace,
      partName: this.partName,
      ortho: this.ortho,
      thickness: this.sheetThickness,
      kFactor: this.sheetKFactor,
      bendAngle: this.sheetBendAngle,
      flangeLength: this.sheetFlangeLength,
      innerRadius: this.sheetInnerRadius,
      sheetFlat: this.sheetFlat,
      hasSheetBase: this.sheetPart != null,
      hasSelection: this.selected !== null,
      selectedSurface:this.selected?.solid.surfaces?.get(this.selected.faceId)?.kind,
      sketchPoints: (() => {
        const loops = this.sketchExtrudeLoops();
        if (loops.length) return loops.reduce((n, l) => n + l.length, 0);
        if (this.stroking) return this.strokePts.length;
        return this.contour.length || this.sketchPolys().reduce((n, p) => n + p.length, 0);
      })(),
      tool: this.tool,
      primKind: this.prim ? this.prim.kind : "none",
      depth: this.depth,
      dir: this.dir,
      tubeWall: this.tubeWall,
      sprocketTeeth: this.sprocketTeeth,
      solidCount: this.nativeGroup?this.nativeSolids.length:this.solids.length,
      solidSizes: this.snapshotSolidSizes(),
      filletRadius: this.filletRadius,
      edgeFilletPicked: this.edgeCtx?.picked != null || this.sheetEdgePicked != null,
      features: this.snapshotFeatures(),
      featureVersion: this.featureVersion,
      selectedFeatureId: this.selectedFeatureId,
      patternPick: this.patternSeedPick != null,
      selectedPlaneName: this.selectedPlaneIdx !== null ? ORIGIN_PLANES[this.selectedPlaneIdx].name : null,
      message: this.message,
      messageSeq: this.messageSeq,
      sketchIntent: this.mode === "sketch" ? this.sketchIntent : "",
      sketchLocked: this.mode === "sketch" && this.sketchLocked,
      pendingSketch: this.pendingSketch !== null,
      pendingDepth: this.pendingExtrudeDrag?.moved ? Math.round(this.pendingExtrudeDrag.depth * 10) / 10 : null,
      sketchSelCount: this.selectedSketchPts.length,
      sketchLineSelCount: this.sketchLineSelCount(),
      measureCount: this.mode === "measure" ? this.measureFaces.length : 0,
      measureDistance: this.mode === "measure" ? this.measureDistanceOf() : null,
      moveMode: this.moveMode,
      moveSnapHasBase: this.isSketchMoveMode() && this.moveBaseIdx != null,
      moveSnapActive: this.isSketchMoveMode() && !!(this.moveDrag?.snapped || this.moveSnapHover),
      moveSnapLabel: this.isSketchMoveMode()
        ? (this.moveDrag?.snapLabel || this.moveSnapHover?.label || "")
        : "",
      selectedGhost: (() => {
        const solid = this.ghostTarget();
        return solid != null && this.ghostSolids.has(solid);
      })(),
      ghostCount: this.ghostSolids.size,
    });
  }

  /** 折线是否首尾闭合 */
  private polyChainClosed(pts: THREE.Vector2[]): boolean {
    return pts.length >= 3 && pts[0].distanceTo(pts[pts.length - 1]) < SNAP_CLOSE_DIST;
  }

  /** 编辑态下 polygon 常与 prim 同轮廓，避免重复计入 */
  private primMatchesPolygon(): boolean {
    if (!this.prim || this.polygon.length < 3) return false;
    const a = primPoints(this.prim).map((p) => ({ x: p.x, y: p.y }));
    const b = this.polygon.map((p) => ({ x: p.x, y: p.y }));
    return samePointLoop(a, b);
  }

  /** 将当前完成的图元展开并入 polygon/extraPolys，便于继续画下一张 */
  private stashPrimIntoPolys() {
    if (!this.prim) return;
    const outer = primPoints(this.prim).map((p) => p.clone());
    const inner = primInnerPoints(this.prim)?.map((p) => p.clone()) ?? null;
    this.prim = null;
    if (!this.polygon.length) {
      this.polygon = outer;
      this.polygonClosed = true;
    } else {
      this.extraPolys.push(outer);
      this.extraClosed.push(true);
    }
    if (inner && inner.length >= 3) {
      this.extraPolys.push(inner);
      this.extraClosed.push(true);
    }
  }

  private sketchPolys(): THREE.Vector2[][] {
    return [this.polygon, ...this.extraPolys].filter((p) => p.length > 0);
  }

  /** 过滤空链后的下标 → 镜像/阵列写入的封闭标记 */
  private forcedClosedAt(filteredIndex: number): boolean {
    let n = 0;
    if (this.polygon.length) {
      if (n === filteredIndex) return this.polygonClosed;
      n++;
    }
    for (let i = 0; i < this.extraPolys.length; i++) {
      if (!this.extraPolys[i].length) continue;
      if (n === filteredIndex) return !!this.extraClosed[i];
      n++;
    }
    return false;
  }

  /** 是否画出闭合边：阵列副本强制闭合，其余沿用草图原规则 */
  private chainShowsWrap(index: number, pts: THREE.Vector2[]): boolean {
    if (this.forcedClosedAt(index)) {
      if (pts.length < 3) return false;
      if (pts[0].distanceTo(pts[pts.length - 1]) < 1e-3) return false;
      return true;
    }
    return this.polyHasWrapEdge(pts);
  }

  private collectSketchEntities(): { pts: Pt2[]; closed: boolean; selected: boolean }[] {
    const toPt = (p: THREE.Vector2): Pt2 => ({ x: p.x, y: p.y });
    if (this.prim) {
      const list = [{ pts: primPoints(this.prim).map(toPt), closed: true, selected: true }];
      const inner = primInnerPoints(this.prim);
      if (inner) list.push({ pts: inner.map(toPt), closed: true, selected: true });
      if (this.polygon.length >= 2 && !this.primMatchesPolygon()) {
        list.push({
          pts: this.polygon.map(toPt),
          closed: this.polygonClosed || this.polyChainClosed(this.polygon),
          selected: true,
        });
      }
      for (let i = 0; i < this.extraPolys.length; i++) {
        const pts = this.extraPolys[i];
        if (pts.length < 2) continue;
        list.push({
          pts: pts.map(toPt),
          closed: !!this.extraClosed[i] || this.polyChainClosed(pts),
          selected: true,
        });
      }
      return list;
    }
    const chains = this.sketchPolys();
    const sel = new Set(this.selectedSketchSegs.map((s) => s.chain));
    const list = chains
      .map((pts, i) => ({
        pts: pts.map(toPt),
        closed:
          this.chainShowsWrap(i, pts) ||
          (pts.length >= 3 && pts[0].distanceTo(pts[pts.length - 1]) < SNAP_CLOSE_DIST),
        selected: sel.size > 0 ? sel.has(i) : true,
      }))
      .filter((e) => e.pts.length >= 2);
    if (sel.size === 0) for (const e of list) e.selected = true;
    if (!sel.size) {
      for (const loop of this.nativeInnerLoops) {
        if (loop.length >= 3) list.push({ pts: loop.map((p) => ({ x: p[0], y: p[1] })), closed: true, selected: true });
      }
    }
    return list;
  }

  private writeSketchEntities(entities: { pts: Pt2[]; closed: boolean }[]) {
    const usable = entities.filter((e) => e.pts.length >= 2);
    const asVec = (pts: Pt2[]) => pts.map((p) => new THREE.Vector2(p.x, p.y));
    this.prim = null;
    this.primDrag = null;
    this.nativeInnerLoops = [];
    this.polygon = usable[0] ? asVec(usable[0].pts) : [];
    this.polygonClosed = !!usable[0]?.closed;
    this.extraPolys = usable.slice(1).map((e) => asVec(e.pts));
    this.extraClosed = usable.slice(1).map((e) => e.closed);
    this.selectedSketchPts = [];
    this.selectedSketchSegs = [];
    this.sketchEntitySel = false;
    this.clearMultiSelection();
  }

  /** 当前可拉伸的封闭环（图元、闭合折线、孔） */
  private sketchExtrudeLoops(): THREE.Vector2[][] {
    const loops: THREE.Vector2[][] = [];
    const push = (pts: THREE.Vector2[]) => {
      const c = pts.map((p) => p.clone());
      if (c.length >= 2 && c[0].distanceTo(c[c.length - 1]) < 1e-3) c.pop();
      if (c.length >= 3) loops.push(c);
    };
    if (this.prim) {
      push(primPoints(this.prim));
      const inner = primInnerPoints(this.prim);
      if (inner) push(inner);
      if (this.polygon.length >= 3 && !this.primMatchesPolygon()) {
        if (this.polygonClosed || this.polyChainClosed(this.polygon)) push(this.polygon);
      }
      for (let i = 0; i < this.extraPolys.length; i++) {
        const pts = this.extraPolys[i];
        if (!pts.length) continue;
        if (!!this.extraClosed[i] || this.polyChainClosed(pts)) push(pts);
      }
    } else {
      const chains = this.sketchPolys();
      for (let i = 0; i < chains.length; i++) {
        const pts = chains[i];
        const closed =
          this.chainShowsWrap(i, pts) ||
          (pts.length >= 3 && pts[0].distanceTo(pts[pts.length - 1]) < SNAP_CLOSE_DIST);
        if (closed) push(pts);
      }
    }
    for (const loop of this.nativeInnerLoops) push(loop.map((p) => new THREE.Vector2(p[0], p[1])));
    return loops;
  }

  private sketchHasExtraChains(): boolean {
    return this.extraPolys.some((p) => p.length >= 2);
  }

  private withSketchCopies(
    label: string,
    make: (seeds: { pts: Pt2[]; closed: boolean }[]) => { pts: Pt2[]; closed: boolean }[],
    overlapHint?: string,
  ) {
    if (this.mode !== "sketch" && this.mode !== "extrude" && this.mode !== "baseFlange") return;
    const entities = this.collectSketchEntities();
    const seeds = entities.filter((e) => e.selected);
    if (!seeds.length) {
      this.msg(`没有可${label}的草图轮廓`);
      this.emit();
      return;
    }
    const existing = entities.map((e) => e.pts);
    const copies: { pts: Pt2[]; closed: boolean }[] = [];
    for (const copy of make(seeds)) {
      if (existing.some((e) => samePointLoop(e, copy.pts)) || copies.some((c) => samePointLoop(c.pts, copy.pts))) continue;
      copies.push(copy);
      if (entities.length + copies.length > 80) break;
    }
    if (!copies.length) {
      this.msg(overlapHint ?? `${label}结果与原草图重合，未添加副本`);
      this.emit();
      return;
    }
    this.writeSketchEntities([...entities.map((e) => ({ pts: e.pts, closed: e.closed })), ...copies]);
    this.updateDims();
    this.updateSketchObjects();
    if (this.mode === "extrude" || this.mode === "baseFlange") this.rebuildPreview();
    this.msg(`已${label}，新增 ${copies.length} 段轮廓`);
    this.emit();
  }

  private polyHasWrapEdge(pts: THREE.Vector2[]): boolean {
    if (pts.length < 3) return false;
    if (pts[0].distanceTo(pts[pts.length - 1]) < SNAP_CLOSE_DIST) return false;
    return this.sketchIntent === "edit" || this.mode === "extrude";
  }

  private inferredSegsFromPts(): SketchSegRef[] {
    const set = new Set(this.selectedSketchPts);
    if (set.size < 2) return [];
    const refs: SketchSegRef[] = [];
    let base = 0;
    const chains = this.sketchPolys();
    for (let c = 0; c < chains.length; c++) {
      const pts = chains[c];
      const edges = polyEdgeList(pts, this.chainShowsWrap(c, pts));
      for (let e = 0; e < edges.length; e++) {
        const [a, b] = edges[e];
        if (set.has(base + a) && set.has(base + b)) refs.push({ chain: c, edge: e });
      }
      base += pts.length;
    }
    return refs;
  }

  private sketchLineSelCount(): number {
    if (this.mode !== "sketch") return 0;
    if (this.prim && this.sketchEntitySel) return 1;
    if (this.selPoly) return 1;
    if (this.selExtras.length) return this.selExtras.length;
    const n = this.selectedSketchSegs.length || this.inferredSegsFromPts().length;
    if (n) return n;
    if (this.sketchEntitySel && this.sketchPolys().some((c) => c.length >= 2)) return 1;
    return 0;
  }

  private selectSketchSegment(seg: SketchSegRef) {
    this.selectedSketchSegs = [seg];
    this.sketchEntitySel = false;
    this.clearMultiSelection();
    const chains = this.sketchPolys();
    const pts = chains[seg.chain];
    const edges = pts ? polyEdgeList(pts, this.chainShowsWrap(seg.chain, pts)) : [];
    const e = edges[seg.edge];
    if (pts && e) {
      let base = 0;
      for (let i = 0; i < seg.chain; i++) base += chains[i].length;
      this.selectedSketchPts = [base + e[0], base + e[1]];
    }
    this.refreshSketchHighlight();
    this.updateDims();
    this.emit();
  }

  private hitSketchSegment(e: { clientX: number; clientY: number }): SketchSegRef | null {
    // 图元轮廓不在 sketchPolys 里，二者不冲突；有图元时也要能点选 stash 进轮廓的旧图形
    if (!this.sketch) return null;
    let best: SketchSegRef | null = null;
    let bestD = window.matchMedia("(pointer: coarse)").matches ? 24 : 14;
    const chains = this.sketchPolys();
    for (let c = 0; c < chains.length; c++) {
      const pts = chains[c];
      const edges = polyEdgeList(pts, this.chainShowsWrap(c, pts));
      for (let i = 0; i < edges.length; i++) {
        const a = this.worldToClient(this.planeToWorld(pts[edges[i][0]]));
        const b = this.worldToClient(this.planeToWorld(pts[edges[i][1]]));
        const d = distPtToSeg(e.clientX, e.clientY, a.x, a.y, b.x, b.y);
        if (d < bestD) {
          bestD = d;
          best = { chain: c, edge: i };
        }
      }
    }
    return best;
  }
}
