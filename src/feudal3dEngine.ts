import {groupCadFaces,type CadSurface} from "./feudal3dFaces";
import {bodyGeometry, type NativeBody,type NativeOperation} from "./feudal3dNative";
import type {Feudal3dBodyPick} from "./Feudal3dBodyEditor";
import * as THREE from "three";
import { appendFeudal3dLog } from "./feudal3dLog";

/**
 * Feudal3D 三维建模引擎（纯 three.js，自绘视图控制，为平板触摸优化）。
 *
 * 第一版能力：
 * - 点按选择实体平面 → 进入草图模式（相机自动正对所选面）
 * - 草图：拖动一笔自由绘制 / 点按逐个添加角点，自动闭合成多边形
 * - 拉伸：实时预览深度与方向，确认后生成新实体（可撤销）
 * - 倒圆角：选中侧面 → 点选平行于拉伸方向的边线 → 设半径生成圆角（可撤销）
 * - 视图：画布拖动旋转、滚轮/双指缩放、双指平移；右侧按钮：适应窗口
 *
 * 实体都是「轮廓沿法向挤出」的棱柱，没有做布尔并（面与面交界处保留接缝线），
 * 几何烘焙到世界坐标（mesh 无变换），三角形按「法线+平面距离」聚类成可拾取的面。
 */

/** 工作模式：select=选择面；sketch=面上画草图；extrude=拉伸预览；edgeFillet=选边倒圆角 */
export type Feudal3dMode = "select" | "sketch" | "extrude" | "edgeFillet";

/** 引擎回推给 React UI 的状态 */
export type Feudal3dState = {
  mode: Feudal3dMode;
  /** 是否选中了一个面 */
  hasSelection: boolean;
  selectedSurface?:CadSurface["kind"];
  /** 草图多边形顶点数 */
  sketchPoints: number;
  /** 当前草图工具 */
  tool: Feudal3dTool;
  /** 当前草图图元类型（none = 自由轮廓，无自动标注） */
  primKind: "none" | "rect" | "circle" | "tube";
  /** 拉伸深度 */
  depth: number;
  /** 拉伸方向：1 = 沿面法向向外，-1 = 向内 */
  dir: 1 | -1;
  /** 方管工具：壁厚（mm） */
  tubeWall: number;
  /** 场景实体数（含基座） */
  solidCount: number;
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
  /** 瞬时提示消息 */
  message: string;
  messageSeq: number;
};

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
  id: number;
  name: string;
  type: "box" | "extrude" | "fillet";
  solid: Solid;
  bbox: { min: THREE.Vector3; max: THREE.Vector3 };
  /** box：三向尺寸 */
  size?: THREE.Vector3;
  /** box/extrude：构建棱柱的精确参数（倒圆角重建用） */
  prism?: Prism;
  /** box/extrude：未倒圆角的原始轮廓（棱柱重建用） */
  contourBase?: THREE.Vector2[];
  /** extrude（方管）：内腔原始轮廓（与 contourBase 同一草图成孔），无内腔为 null */
  contourInner?: THREE.Vector2[] | null;
  /** extrude（方管）：壁厚 mm */
  wall?: number;
  /** box/extrude：已应用的圆角（cornerIndex 为外轮廓角点序号；圆角半径恒存外角值） */
  fillets?: FilletSpec[];
  /** extrude：草图面信息 */
  sketchOn?: {
    hostName: string;
    plane: SketchPlane;
    faceBBox: { min: THREE.Vector3; max: THREE.Vector3 };
  };
  /** extrude：草图图元（矩形/圆形） */
  sketchPrim?: SketchPrim | null;
  /** extrude：自由绘制轮廓 */
  sketchPolygon?: THREE.Vector2[] | null;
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
};

/** 面上的草图坐标系：原点 + 两个切向轴 + 外法线 */
type SketchPlane = {
  origin: THREE.Vector3;
  xAxis: THREE.Vector3;
  yAxis: THREE.Vector3;
  normal: THREE.Vector3;
  plane: THREE.Plane;
};

type CamState = { tx: number; ty: number; tz: number; yaw: number; pitch: number; dist: number };

/** 草图图元：矩形 / 圆形 / 空心方管（自由绘制时为 null，轮廓直接存 polygon） */
type SketchPrim =
  | { kind: "rect"; cx: number; cy: number; w: number; h: number }
  | { kind: "circle"; cx: number; cy: number; r: number }
  | { kind: "tube"; cx: number; cy: number; w: number; h: number; wall: number };

/** 草图工具：自由绘制 / 矩形 / 圆形 / 空心方管 */
export type Feudal3dTool = "free" | "rect" | "circle" | "tube";

/** 包围盒快照（世界坐标，圆整到 0.1） */
export type Feudal3dBBox = { min: number[]; max: number[]; center: number[] };

/** 特征树节点快照（JSON 可序列化，供 UI 特征树与 AI 代码视图阅读） */
export type Feudal3dFeatureInfo = {
  id: number;
  name: string;
  type: "box" | "extrude" | "fillet";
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
    | { kind: "polygon"; points: number[][] };
  /** extrude：拉伸参数 */
  extrude?: { depth: number; direction: "向外" | "向内"; dirVec: number[] };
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

/** 图元 → 外轮廓点（草图平面坐标；方管返回外框） */
function primPoints(p: SketchPrim): THREE.Vector2[] {
  if (p.kind === "rect") return rectContour(p.cx, p.cy, p.w, p.h);
  if (p.kind === "tube") return rectContour(p.cx, p.cy, p.w, p.h);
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

const COLOR_BODY = "#98a2ae";
const COLOR_SELECTED = "#f59e0b";
const COLOR_HOVER = "#fcd34d";
const COLOR_SKETCH = "#1d4ed8";
const COLOR_PREVIEW = "#22c55e";
const COLOR_EDGE = "#39404a";

const BASE_BOX = { w: 150, h: 24, d: 100 };

/** 原点基准面：上视基准面（过原点的水平面），点选后可直接作为草图面（模型为空也能开始建模） */
const ORIGIN_PLANE_SIZE = 240;
const ORIGIN_PLANES = [
  { name: "上视基准面", n: new THREE.Vector3(0, 1, 0), x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 0, -1) },
];
const DEFAULT_CAM: CamState = { tx: 0, ty: 12, tz: 0, yaw: -0.62, pitch: 0.5, dist: 320 };
const TAP_MOVE_PX = 6; // 点按与拖动的位移阈值（像素）
const STROKE_SPACING = 1.6; // 手绘采样最小间距（世界单位）
const RDP_EPSILON = 0.9; // 折线简化容差（世界单位）
const STROKE_JOIN_DIST = 14; // 一笔起点接近多边形末点时视为续画
const SNAP_CLOSE_DIST = 8; // 点/收笔接近轮廓起点时自动闭合
const MIN_AREA = 2; // 最小轮廓面积（世界单位²）
const DEPTH_MIN = 0.5;
const DEPTH_MAX = 2000;
const DIST_MIN = 30;
const DIST_MAX = 4000;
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

export class Feudal3dEngine {
  private nativeGroup: THREE.Group | null = null;
  private nativeSolids:Solid[]=[];
  private nativeBodies:NativeBody[]=[];
  private nativeTarget:number|null=null;
  private nativeEditing:string|null=null;
  private nativeInnerLoops:number[][][]=[];
  editNativeSelectedFeature(){
    const selected=this.selected,i=selected?.solid.mesh.userData.bodyIndex;if(!selected||typeof i!=="number")return;
    const b=this.nativeBodies[i],tri=selected.solid.faceTris.get(selected.faceId)?.[0];
    if(tri===undefined)return;const p=selected.solid.mesh.geometry.getAttribute("position"),point=new THREE.Vector3();for(let k=0;k<3;k++)point.add(new THREE.Vector3().fromBufferAttribute(p,tri*3+k));point.multiplyScalar(1/3);
    for(const op of [...(b.operations??[])].reverse()){
      if(!op.profile)continue;const g=bodyGeometry({type:"extrusion",name:op.name,origin:op.origin,axis:op.axis,x:op.profile.x,y:op.profile.y,loops:op.profile.loops,depth:op.depth}),v=g.getAttribute("position"),idx=g.index;let matches=false;const t=new THREE.Triangle(),closest=new THREE.Vector3();
      for(let j=0;j<(idx?.count??v.count);j+=3){t.a.fromBufferAttribute(v,idx?idx.getX(j):j);t.b.fromBufferAttribute(v,idx?idx.getX(j+1):j+1);t.c.fromBufferAttribute(v,idx?idx.getX(j+2):j+2);t.closestPointToPoint(point,closest);if(closest.distanceTo(point)<.02){matches=true;break;}}g.dispose();if(matches){this.editNativeFeature(i,op.id);return;}
    }
    this.editNativeFeature(i);
  }

  editNativeFeature(index:number,id?:string){
    const b=this.nativeBodies[index],op=b?.operations?.find(o=>o.id===id);
    if(!b||(!op?.profile&&b.type!=="extrusion")){this.msg("此导入体没有基础草图，请选面新建特征");return;}
    this.backToSelectHard();this.nativeTarget=index;this.nativeEditing=op?.id??`base:${index}`;
    const data=op?.profile?{origin:op.origin,x:op.profile.x,y:op.profile.y,axis:op.axis,loops:op.profile.loops,depth:op.depth}:b.type==="extrusion"?b:null;if(!data)return;
    const origin=new THREE.Vector3().fromArray(data.origin),normal=new THREE.Vector3().fromArray(data.axis);this.sketch={origin,normal,xAxis:new THREE.Vector3().fromArray(data.x),yAxis:new THREE.Vector3().fromArray(data.y),plane:new THREE.Plane().setFromNormalAndCoplanarPoint(normal,origin)};
    this.polygon=data.loops[0].map(p=>new THREE.Vector2(p[0],p[1]));this.nativeInnerLoops=op?.sketchPrim?[]:data.loops.slice(1).map(l=>l.map(p=>[...p]));this.prim=op?.sketchPrim?{...op.sketchPrim}:null;this.depth=data.depth;this.dir=1;this.mode="extrude";this.rebuildPreview();this.updateDims();this.updateSketchObjects();this.emit();
  }

  private nativePick: ((pick:Feudal3dBodyPick)=>void) | null = null;
  private nativeCommit:((index:number,operation:NativeOperation)=>void)|null=null;
  highlightNativeBody(index:number){this.clearSelection();const solid=this.nativeSolids[index];if(!solid)return;const faceId=solid.faceTris.keys().next().value;if(faceId!==undefined){this.selected={solid,faceId};this.repaint(solid);this.emit();}}
  setNativeCommit(callback:((index:number,operation:NativeOperation)=>void)|null){this.nativeCommit=callback;}
  showNativeBodies(bodies:NativeBody[],onPick:(pick:Feudal3dBodyPick)=>void,fit=false){
    const geometries=bodies.map(b=>bodyGeometry(b));
    this.backToSelectHard();this.hideNativeBodies();const group=new THREE.Group();this.nativeGroup=group;this.nativePick=onPick;this.nativeBodies=bodies;
    geometries.forEach((g,i)=>{const solid=this.addSolid(g);this.solids.pop();solid.mesh.userData.bodyIndex=i;group.add(solid.mesh);this.nativeSolids.push(solid);});
    for(const solid of this.solids)solid.mesh.visible=false;
    this.scene.add(group);if(fit)this.fitView();this.emit();
  }
  hideNativeBodies(){
    this.backToSelectHard();
    if(this.nativeGroup){this.scene.remove(this.nativeGroup);for(const solid of this.nativeSolids)this.disposeSolid(solid);}
    this.nativeGroup=null;this.nativePick=null;this.nativeSolids=[];for(const solid of this.solids)solid.mesh.visible=true;
  }


  private host: HTMLElement;
  private onState: (s: Feudal3dState) => void;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private raycaster = new THREE.Raycaster();
  private canvas: HTMLCanvasElement;
  private resizeOb: ResizeObserver;
  private msgTimer: number | null = null;

  private solids: Solid[] = [];
  private baseColor = new THREE.Color(COLOR_BODY);
  private selected: { solid: Solid; faceId: number } | null = null;
  private hover: { solid: Solid; faceId: number } | null = null;

  private mode: Feudal3dMode = "select";
  private sketch: SketchPlane | null = null;
  private polygon: THREE.Vector2[] = [];
  private tool: Feudal3dTool = "free";
  private prim: SketchPrim | null = null;
  /** 矩形/圆形拖拽中：记录起点（草图平面坐标） */
  private primDrag: { ax: number; ay: number } | null = null;
  private dimEditing = false;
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
  private dimLabels: { el: HTMLDivElement; anchor: THREE.Vector3 }[] = [];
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
  /** 倒圆角模式的边线高亮 */
  private edgeHiGroup = new THREE.Group();

  private sketchLine: THREE.Line;
  private sketchInnerLine: THREE.Line;
  private sketchVertexPts: THREE.Points;

  // 相机（绕 target 的球坐标）+ 过渡动画
  private cam: CamState = { ...DEFAULT_CAM };
  private camAnim: { from: CamState; to: CamState; start: number; dur: number } | null = null;

  // 指针状态
  private pointers = new Map<number, { x: number; y: number }>();
  private dragInfo: { startX: number; startY: number; x: number; y: number; moved: boolean } | null =
    null;
  private pendingTap: { x: number; y: number } | null = null;
  private pinch: { fingerDist: number; midX: number; midY: number } | null = null;

  private message = "";
  private messageSeq = 0;

  constructor(host: HTMLElement, onState: (s: Feudal3dState) => void) {
    this.host = host;
    this.onState = onState;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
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

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 8000);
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
    this.sketchLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: COLOR_SKETCH, depthTest: false, transparent: true }),
    );
    this.sketchLine.renderOrder = 20;
    this.sketchLine.visible = false;
    this.scene.add(this.sketchLine);
    this.sketchVertexPts = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: COLOR_SKETCH,
        size: 6,
        sizeAttenuation: false,
        depthTest: false,
      }),
    );
    this.sketchVertexPts.renderOrder = 21;
    this.sketchVertexPts.visible = false;
    this.scene.add(this.sketchVertexPts);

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
      el.title = "点击选中上视基准面，可直接在上面画草图";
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
        this.toggleOriginPlane(idx);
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

    this.resizeOb = new ResizeObserver(() => this.resize());
    this.resizeOb.observe(host);
    this.resize();

    this.renderer.setAnimationLoop(this.loop);
    // 调试句柄：控制台/测试里可 window.__feudal3d.renderOnce() 手动渲染一帧
    (window as unknown as Record<string, unknown>).__feudal3d = this;
    this.emit();
  }

  /** 手动渲染一帧（rAF 被挂起的环境下可用于调试/测试） */
  renderOnce() {
    this.loop();
  }

  // ===== 视图控制（右侧按钮） =====

  /** 缩放下限：保持在模型包围球外。相机进到实体内部会因背面剔除什么都看不见 */
  private minDist(): number {
    const box = new THREE.Box3();
    if(this.nativeGroup)box.expandByObject(this.nativeGroup);else for (const s of this.solids) box.expandByObject(s.mesh);
    if (box.isEmpty()) return DIST_MIN;
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    return Math.max(DIST_MIN, radius * 1.15);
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
    const vHalf = (this.camera.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    const dist = THREE.MathUtils.clamp(radius / Math.sin(Math.min(vHalf, hHalf)) * 1.1, this.minDist(), DIST_MAX);
    this.animateCamTo(
      { tx: center.x, ty: center.y, tz: center.z, yaw: this.cam.yaw, pitch: this.cam.pitch, dist },
      350,
    );
  }

  // ===== 建模操作（React UI 调用） =====

  /** 从选择面（或上视基准面）进入草图模式 */
  enterSketch() {
    if (this.mode !== "select") return;
    this.clearFeatureSelection();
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
    this.polygon = [];
    this.prim = null;
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.mode = "sketch";
    this.preSketchCam = { ...this.cam };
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
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  /** 结束草图，进入拉伸预览 */
  finishSketch() {
    if (this.mode !== "sketch") return;
    if (this.stroking) this.endStroke(true);
    const c = this.contour;
    if (c.length < 3) {
      this.msg("轮廓至少需要 3 个点");
      return;
    }
    if (polyArea(c) < MIN_AREA) {
      this.msg("轮廓太小，请重新绘制");
      return;
    }
    this.mode = "extrude";
    this.canvas.style.cursor = "default";
    this.rebuildPreview();
    this.updateSketchObjects();
    this.emit();
  }

  /** 退出草图（保留面的选中状态） */
  cancelSketch() {
    if (this.mode !== "sketch") return;
    this.polygon = [];
    this.prim = null;
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.sketch = null;
    this.sketchFaceRect = null;
    this.mode = "select";
    this.canvas.style.cursor = "default";
    if (this.preSketchCam) this.animateCamTo(this.preSketchCam, 320);
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  /** 从拉伸预览返回草图，继续编辑轮廓 */
  backToSketch() {
    if (this.mode !== "extrude") return;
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
    this.polygon = [];
    this.prim = null;
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.updateDims();
    this.updateSketchObjects();
    this.emit();
  }

  setDepth(v: number) {
    const d = THREE.MathUtils.clamp(Number.isFinite(v) ? v : this.depth, DEPTH_MIN, DEPTH_MAX);
    if (d === this.depth) return;
    this.depth = d;
    if (this.mode === "extrude") this.rebuildPreview();
    this.emit();
  }

  setDir(dir: 1 | -1) {
    if (dir === this.dir) return;
    this.dir = dir;
    if (this.mode === "extrude") this.rebuildPreview();
    this.emit();
  }

  /** 方管工具壁厚（拖新管/改当前草图共用）；当前图元是方管时实时生效 */
  setTubeWall(v: number) {
    const wall = clampSize(Number.isFinite(v) ? v : this.tubeWall);
    if (wall === this.tubeWall && this.prim?.kind !== "tube") return;
    this.tubeWall = wall;
    if (this.prim?.kind === "tube") {
      this.prim = { ...this.prim, wall };
      this.updateDims();
      this.updateSketchObjects();
      if (this.mode === "extrude") this.rebuildPreview();
    }
    this.emit();
  }

  /** 确认拉伸：把当前轮廓沿方向挤出成新实体（方管图元生成带内腔的空心体） */
  confirmExtrude() {
    if (this.mode !== "extrude" || !this.sketch) return;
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
    if(this.nativeGroup&&this.nativeCommit){
      if(this.nativeTarget===null){this.msg("请在目标实体的面上绘制草图");return;}
      const operation:NativeOperation={id:this.nativeEditing??crypto.randomUUID(),name:this.dir===1?"草图凸台":"草图切除",type:this.dir===1?"addSketch":"cutSketch",origin:this.sketch.origin.clone().addScaledVector(zAxis,-.01).toArray(),axis:zAxis.toArray(),depth:this.depth+.01,diameter:0,width:0,height:0,sketchPrim:this.prim?{...this.prim,cy:this.prim.cy*this.dir}:undefined,profile:{x:this.sketch.xAxis.toArray(),y:this.sketch.yAxis.clone().multiplyScalar(this.dir).toArray(),loops:[outerPts,...(innerPts?[innerPts]:[])].map(l=>l.map(p=>[p.x,p.y*this.dir]))}};
      if(this.nativeEditing){operation.origin=this.sketch.origin.toArray();operation.depth=this.depth;operation.profile!.loops.push(...this.nativeInnerLoops);const prior=this.nativeBodies[this.nativeTarget].operations?.find(o=>o.id===this.nativeEditing);if(prior){operation.type=prior.type;operation.name=prior.name;}}
      this.nativeCommit(this.nativeTarget,operation);this.backToSelectHard();this.emit();return;
    }
    const geo = extrudePrismGeometry(outerPts, prism, innerPts);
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
      contourBase: c.map((v) => v.clone()),
      contourInner: inner ? inner.map((v) => v.clone()) : null,
      wall: prim && prim.kind === "tube" ? prim.wall : undefined,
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
      sketchPrim: this.prim ? { ...this.prim } : null,
      sketchPolygon: this.prim ? null : this.contour.map((v) => v.clone()),
      depth: this.depth,
      dir: this.dir,
    });
    this.featureVersion++;
    this.removePreview();
    this.polygon = [];
    this.prim = null;
    this.sketch = null;
    this.sketchFaceRect = null;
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
    const last = this.features[this.features.length - 1];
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
    while (this.solids.length > 0) {
      const last = this.solids.pop()!;
      this.disposeSolid(last);
      this.scene.remove(last.mesh);
    }
    this.features = [];
    this.extrudeCount = 0;
    this.filletCount = 0;
    this.createBaseSolid();
    this.selectedFeatureId = null;
    this.refreshFeatureHighlight();
    this.featureVersion++;
    this.msg("模型已重置为基座");
    appendFeudal3dLog("info", "重置模型", "已清除全部实体与特征，重建初始基座");
    this.emit();
  }

  /** 清空模型并按特征数据重建（装配页「零件反向建模」入口），box=轴对齐盒、extrudeCircle=沿轴线圆棒 */
  loadFeatures(specs: Feudal3dLoadSpec[]) {
    if (specs.length === 0) return;
    this.backToSelectHard();
    while (this.solids.length > 0) {
      const last = this.solids.pop()!;
      this.disposeSolid(last);
      this.scene.remove(last.mesh);
    }
    this.features = [];
    this.extrudeCount = 0;
    this.filletCount = 0;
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

  /** 进入倒圆角模式：高亮所选面上平行于拉伸方向的边线 */
  enterEdgeFillet() {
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
    const v = p.clone().project(this.camera);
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
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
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
        info.radius = r1(f.radius ?? 0);
      }
      if (f.type === "extrude") {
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
      "// 语法: f<N> = box(size,pos) | extrudeRect(host,o,n,ax,cx,cy,w,h,depth,outward) | extrudeTube(...,w,h,wall,...) | extrudeCircle(...,dia,...) | extrudePolygon(...,pts,...) | fillet(host,corner,r)（导出 SolidWorks 时按角点坐标生成圆角特征；方管圆角以 R内 为参数默认 R1，外角 = R内 + 壁厚）",
    );
    lines.push(
      features.length > 0
        ? `part "Feudal3D 模型"   // 实体 ${features.length} | 全局bbox (${min.map(r1).join(",")})→(${max.map(r1).join(",")})`
        : `part "Feudal3D 模型"`,
    );
    const nameToId = new Map(features.map((f) => [f.name, `f${f.id}`]));
    for (const f of features) {
      const tag = `f${f.id}`;
      const bboxCmt = `bbox (${f.bbox.min.join(",")})→(${f.bbox.max.join(",")})`;
      if (f.type === "fillet") {
        const hostRef = nameToId.get(f.hostName ?? "") ?? "0";
        lines.push(
          `${tag} = fillet(host=${hostRef}, corner=${f.cornerIndex}, r=${r1(f.radius ?? 0)})   // ${f.name} | ${bboxCmt}`,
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

  /** 特征树点选：再点一次取消。选中后持续高亮并在面板里可改参数/删除 */
  selectFeature(id: number) {
    if (this.mode !== "select") {
      this.msg("先退出当前模式再编辑特征");
      return;
    }
    if (this.selectedFeatureId === id) {
      this.clearFeatureSelection();
      return;
    }
    const f = this.findFeature(id);
    if (!f) return;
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

  /** 持续高亮选中特征所在实体（圆角与宿主共享实体，会一并点亮） */
  private refreshFeatureHighlight() {
    for (const s of this.solids) {
      (s.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
    }
    const sel = this.selectedFeatureId === null ? null : this.findFeature(this.selectedFeatureId);
    if (sel) {
      const mat = sel.solid.mesh.material as THREE.MeshStandardMaterial;
      mat.emissive.set("#f59e0b");
      mat.emissiveIntensity = 0.35;
    }
  }

  /** 当前所选面所属的可编辑宿主特征 id（box/extrude），供「编辑特征」按钮用 */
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
    for (const g of this.features) {
      if (g.sketchOn?.hostName === old) g.sketchOn.hostName = next;
    }
    this.featureVersion++;
    this.msg(`已重命名：${old} → ${next}`);
    appendFeudal3dLog("info", `重命名 ${old} → ${next}`, "特征树、代码视图与导出 SolidWorks 已同步使用新名称");
    this.emit();
    return true;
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
    if (f.type === "fillet") {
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
    } else {
      const solid = f.solid;
      this.features = this.features.filter(
        (g) => g !== f && !(g.type === "fillet" && g.hostId === f.id),
      );
      const si = this.solids.indexOf(solid);
      if (si >= 0) this.solids.splice(si, 1);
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

  private disposeSolid(solid: Solid) {    solid.mesh.geometry.dispose();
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
    if (this.selected?.solid === solid) this.writeFaceColor(arr, solid, this.selected.faceId, COLOR_SELECTED);
    if (this.hover && this.hover.solid === solid) {
      const same = this.selected && this.selected.solid === solid && this.selected.faceId === this.hover.faceId;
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

  /** 当前草图轮廓：图元（矩形/圆形）展开成点，或自由绘制多边形 */
  private get contour(): THREE.Vector2[] {
    if (this.prim) return primPoints(this.prim);
    return this.polygon;
  }

  /** 切换草图工具（切换即清空当前草图，重新画） */
  setTool(tool: Feudal3dTool) {
    if (tool === this.tool) return;
    this.tool = tool;
    this.prim = null;
    this.primDrag = null;
    this.polygon = [];
    this.strokePts = [];
    this.stroking = false;
    this.updateDims();
    this.updateSketchObjects();
    this.msg(
      tool === "rect"
        ? "矩形：在面上按住拖动画出矩形，松开生成宽/高与距面左下角位置标注（点击可改）"
        : tool === "circle"
          ? "圆形：按住从圆心拖出半径，松开生成直径与圆心距面左下角位置标注（点击可改）"
          : tool === "tube"
            ? "方管：按住拖出外框，壁厚在底栏设置；生成即带内外圆角（内角默认 R1，外角自动 R内+壁厚），可在倒圆角面板修改"
            : "自由绘制：拖动一笔画出轮廓，或点按逐个添加角点",
    );
    this.emit();
  }

  /** 点击尺寸标注进入编辑（label 内替换为输入框，回车/失焦提交） */
  private beginDimEdit(id: string, el: HTMLDivElement) {
    if (this.primDrag || this.dimEditing) return;
    if (id.startsWith("feat-")) {
      this.beginFeatureDimEdit(id, el);
      return;
    }
    const prim = this.prim;
    if (!prim) return;
    // 尺寸标注与放置位置标注（距面左下角）都可点击改数值
    const fr = this.sketchFaceRect;
    let value: number;
    let isPosDim = false;
    if (prim.kind === "rect" || prim.kind === "tube") {
      if (id === "rect-w") value = prim.w;
      else if (id === "rect-h") value = prim.h;
      else if (id === "tube-wall" && prim.kind === "tube") value = prim.wall;
      else if (id === "rect-px" && fr) {
        isPosDim = true;
        value = prim.cx - prim.w / 2 - fr.minU;
      } else if (id === "rect-py" && fr) {
        isPosDim = true;
        value = prim.cy - prim.h / 2 - fr.minV;
      } else return;
    } else {
      if (id === "circle-d") value = prim.r * 2;
      else if (id === "circle-px" && fr) {
        isPosDim = true;
        value = prim.cx - fr.minU;
      } else if (id === "circle-py" && fr) {
        isPosDim = true;
        value = prim.cy - fr.minV;
      } else return;
    }
    this.mountDimInput(el, value, isPosDim, String(DIM_MIN), (v) => this.applyDimEdit(id, v));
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
      } else return;
    } else if (f.type === "fillet") {
      if (id !== "feat-fl-r") return;
      value = f.radius ?? DIM_MIN;
      min = "0.2";
    } else return;
    this.mountDimInput(el, value, isPosDim, min, (v) => this.applyDimEdit(id, v));
  }

  /** 在标注文字位置挂一个输入框，回车/失焦提交、Esc 取消 */
  private mountDimInput(
    el: HTMLDivElement,
    value: number,
    isPosDim: boolean,
    min: string,
    onCommit: (v: number) => void,
  ) {
    const input = document.createElement("input");
    input.type = "number";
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
    const done = (commit: boolean) => {
      if (!this.dimEditing) return;
      this.dimEditing = false;
      const v = parseFloat(input.value);
      if (commit && Number.isFinite(v)) onCommit(v);
      else this.updateDims();
    };
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") done(true);
      else if (ev.key === "Escape") done(false);
    });
    input.addEventListener("blur", () => done(true));
    input.addEventListener("click", (ev) => ev.stopPropagation());
    input.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    el.replaceChildren(input);
    input.focus();
    input.select();
  }

  /** 修改尺寸/位置数值：几何即时重建 */
  applyDimEdit(id: string, value: number) {
    if (id.startsWith("feat-")) {
      this.applyFeatureDimEdit(id, value);
      return;
    }
    const prim = this.prim;
    const fr = this.sketchFaceRect;
    if (!prim) return;
    if (prim.kind === "rect" || prim.kind === "tube") {
      if (id === "rect-w") prim.w = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX);
      else if (id === "rect-h") prim.h = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX);
      else if (id === "tube-wall" && prim.kind === "tube")
        prim.wall = clampSize(value);
      else if (id === "rect-px" && fr)
        prim.cx = fr.minU + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX) + prim.w / 2;
      else if (id === "rect-py" && fr)
        prim.cy = fr.minV + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX) + prim.h / 2;
    } else {
      if (id === "circle-d") prim.r = THREE.MathUtils.clamp(value, DIM_MIN, DIM_MAX) / 2;
      else if (id === "circle-px" && fr)
        prim.cx = fr.minU + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
      else if (id === "circle-py" && fr)
        prim.cy = fr.minV + THREE.MathUtils.clamp(value, -DIM_MAX, DIM_MAX);
    }
    this.updateDims();
    this.updateSketchObjects();
    if (this.mode === "extrude") this.rebuildPreview();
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
      }
      return;
    }
    if (f.type === "fillet" && id === "feat-fl-r") {
      this.setFilletFeatureRadius(f.id, value);
    }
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
    const show =
      this.prim !== null &&
      this.sketch !== null &&
      (this.mode === "sketch" || this.mode === "extrude");
    this.dimGroup.visible = show;
    this.dimsActive = show;
    if (!show || !this.prim) return;
    if (this.prim.kind === "rect" || this.prim.kind === "tube") {
      const { cx, cy, w, h } = this.prim;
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
      // 放置位置：矩形左下角距面左下角的横向/纵向距离（点击可改位置）
      const fr = this.sketchFaceRect;
      if (fr) {
        this.addLinearDim(
          new THREE.Vector2(fr.minU, y0),
          new THREE.Vector2(x0, y0),
          new THREE.Vector2(fr.minU, y0 - 2 * DIM_OFFSET),
          new THREE.Vector2(x0, y0 - 2 * DIM_OFFSET),
          new THREE.Vector2((fr.minU + x0) / 2, y0 - 2 * DIM_OFFSET),
          `距左 ${fmtDim(x0 - fr.minU)}`,
          "rect-px",
        );
        this.addLinearDim(
          new THREE.Vector2(x1, fr.minV),
          new THREE.Vector2(x1, y0),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, fr.minV),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, y0),
          new THREE.Vector2(x1 + 2 * DIM_OFFSET, (fr.minV + y0) / 2),
          `距下 ${fmtDim(y0 - fr.minV)}`,
          "rect-py",
        );
      }
      if (this.prim.kind === "tube") {
        // 壁厚标注：落在底边壁厚带中点，点击可改
        this.addDimLabel(
          this.dimWorld(new THREE.Vector2(cx, y0 + this.prim.wall / 2)),
          `壁 ${fmtDim(this.prim.wall)}`,
          "tube-wall",
        );
      }
    } else {
      const { cx, cy, r } = this.prim;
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
      // 放置位置：圆心距面左下角的横向/纵向距离（点击可改位置）
      const fr = this.sketchFaceRect;
      if (fr) {
        this.addLinearDim(
          new THREE.Vector2(fr.minU, cy),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(fr.minU, cy),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2((fr.minU + cx) / 2, cy),
          `距左 ${fmtDim(cx - fr.minU)}`,
          "circle-px",
        );
        this.addLinearDim(
          new THREE.Vector2(cx, fr.minV),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(cx, fr.minV),
          new THREE.Vector2(cx, cy),
          new THREE.Vector2(cx, (fr.minV + cy) / 2),
          `距下 ${fmtDim(cy - fr.minV)}`,
          "circle-py",
        );
      }
    }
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
    el.title = "点击修改尺寸";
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
    s.cursor = "pointer";
    s.pointerEvents = "auto";
    s.userSelect = "none";
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.beginDimEdit(id, el);
    });
    this.labelLayer.appendChild(el);
    this.dimLabels.push({ el, anchor });
  }

  /** 每帧把标注/基准面文字投到屏幕位置 */
  private updateLabelsScreen() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const showPlanes = this.mode === "select" && !this.nativeGroup;
    for (const l of this.planeLabels) {
      l.el.style.display = showPlanes ? "block" : "none";
      if (!showPlanes) continue;
      const p = l.anchor.clone().project(this.camera);
      l.el.style.left = `${((p.x * 0.5 + 0.5) * w).toFixed(1)}px`;
      l.el.style.top = `${((-p.y * 0.5 + 0.5) * h).toFixed(1)}px`;
    }
    for (const l of this.dimLabels) {
      const p = l.anchor.clone().project(this.camera);
      l.el.style.left = `${((p.x * 0.5 + 0.5) * w).toFixed(1)}px`;
      l.el.style.top = `${((-p.y * 0.5 + 0.5) * h).toFixed(1)}px`;
    }
  }

  private rebuildPreview() {
    this.removePreview();
    if (!this.sketch || this.contour.length < 3) return;
    const shape = new THREE.Shape(this.contour.map((v) => v.clone()));
    const inner = this.prim ? primInnerPoints(this.prim) : null;
    if (inner && inner.length >= 3) shape.holes.push(new THREE.Path(inner.map((v) => v.clone())));
    if(this.nativeGroup&&this.nativeEditing)for(const loop of this.nativeInnerLoops)shape.holes.push(new THREE.Path(loop.map(p=>new THREE.Vector2(p[0],p[1]))));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: this.depth, bevelEnabled: false });
    const zAxis = this.sketch.normal.clone().multiplyScalar(this.dir);
    geo.applyMatrix4(
      new THREE.Matrix4()
        .makeBasis(this.sketch.xAxis, this.sketch.yAxis, zAxis)
        .setPosition(this.sketch.origin.clone()),
    );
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
    const show = (this.mode === "sketch" || this.mode === "extrude") && this.sketch !== null;
    this.sketchLine.visible = show;
    this.sketchInnerLine.visible = false;
    this.sketchVertexPts.visible = show && this.prim === null;
    if (!show || !this.sketch) return;
    const linePts = this.contour.map((v) => this.planeToWorld(v));
    if (this.mode === "sketch" && !this.prim && this.stroking) {
      for (const v of this.strokePts) linePts.push(this.planeToWorld(v));
    }
    const closed = this.mode === "extrude" || this.prim !== null;
    if (closed && linePts.length >= 3) linePts.push(linePts[0].clone());
    this.sketchLine.geometry.dispose();
    this.sketchLine.geometry = new THREE.BufferGeometry().setFromPoints(linePts);
    // 方管：内腔轮廓一并显示（拉伸成孔）
    const inner = this.prim ? primInnerPoints(this.prim) : null;
    if (inner && inner.length >= 3) {
      const innerPts = inner.map((v) => this.planeToWorld(v));
      innerPts.push(innerPts[0].clone());
      this.sketchInnerLine.geometry.dispose();
      this.sketchInnerLine.geometry = new THREE.BufferGeometry().setFromPoints(innerPts);
      this.sketchInnerLine.visible = true;
    }
    // 顶点圆点只给自由绘制用（矩形/圆形有尺寸标注，不需要顶点）
    const vtx = this.prim ? [] : this.polygon.map((v) => this.planeToWorld(v));
    this.sketchVertexPts.geometry.dispose();
    this.sketchVertexPts.geometry = new THREE.BufferGeometry().setFromPoints(vtx);
  }

  // —— 相机 ——

  private camDir(yaw: number, pitch: number): THREE.Vector3 {
    return new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    );
  }

  private applyCam() {
    const d = this.camDir(this.cam.yaw, this.cam.pitch);
    this.camera.position.set(
      this.cam.tx + d.x * this.cam.dist,
      this.cam.ty + d.y * this.cam.dist,
      this.cam.tz + d.z * this.cam.dist,
    );
    this.camera.lookAt(this.cam.tx, this.cam.ty, this.cam.tz);
  }

  private animateCamTo(to: CamState, dur: number) {
    const from = { ...this.cam };
    // yaw 走最短弧
    to = { ...to, yaw: from.yaw + wrapPi(to.yaw - from.yaw) };
    this.camAnim = { from, to, start: performance.now(), dur };
  }

  private panBy(dx: number, dy: number) {
    const h = this.canvas.clientHeight || 1;
    const wpp = (2 * this.cam.dist * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1);
    this.cam.tx += (-dx * right.x + dy * up.x) * wpp;
    this.cam.ty += (-dx * right.y + dy * up.y) * wpp;
    this.cam.tz += (-dx * right.z + dy * up.z) * wpp;
  }

  private rotateBy(dx: number, dy: number) {
    this.cam.yaw -= dx * 0.0075;
    this.cam.pitch = THREE.MathUtils.clamp(this.cam.pitch + dy * 0.0075, -1.52, 1.52);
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
      if (k >= 1) this.camAnim = null;
    }
    this.applyCam();
    this.renderer.render(this.scene, this.camera);
    this.updateLabelsScreen();
  };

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
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.sketch.plane, hit)) return null;
    return this.planeToLocal(hit);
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

    if (this.mode === "sketch") {
      if (this.tool === "free") {
        this.pendingTap = { x: e.clientX, y: e.clientY };
      } else {
        // 矩形/圆形：记录拖拽起点（面上点）
        const p = this.sketchPointAt(e);
        if (p) this.primDrag = { ax: p.x, ay: p.y };
      }
    } else {
      this.dragInfo = {
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        moved: false,
      };
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    // 无按下的悬停（桌面端）：选择模式下预高亮面
    if (!this.pointers.has(e.pointerId)) {
      this.updateHover(e);
      return;
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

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

    if (this.mode === "sketch") {
      if (this.primDrag) {
        // 矩形/方管/圆形拖拽预览：实时更新图元与尺寸标注
        const p = this.sketchPointAt(e);
        if (p) {
          if (this.tool === "rect" || this.tool === "tube") {
            const base = {
              cx: (this.primDrag.ax + p.x) / 2,
              cy: (this.primDrag.ay + p.y) / 2,
              w: Math.abs(p.x - this.primDrag.ax),
              h: Math.abs(p.y - this.primDrag.ay),
            };
            this.prim =
              this.tool === "rect" ? { kind: "rect", ...base } : { kind: "tube", ...base, wall: this.tubeWall };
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
      } else if (this.stroking) {
        const p = this.sketchPointAt(e);
        if (p) this.appendStrokePoint(p);
      } else if (this.pendingTap) {
        const dx = e.clientX - this.pendingTap.x;
        const dy = e.clientY - this.pendingTap.y;
        if (Math.hypot(dx, dy) > TAP_MOVE_PX) {
          // 点按变成了拖动：开始一笔自由绘制
          const p = this.sketchPointAt(e);
          if (p) {
            this.stroking = true;
            this.strokePts = [p];
          }
          this.pendingTap = null;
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
        if (total > TAP_MOVE_PX) this.dragInfo.moved = true;
      }
      if (this.dragInfo.moved) {
        this.rotateBy(dx, dy);
      }
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pinch && this.pointers.size < 2) this.pinch = null;

    if (this.mode === "sketch") {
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
      if (!this.dragInfo.moved && e.button === 0) {
        if (this.mode === "select") this.pickAt(e);
        else if (this.mode === "edgeFillet") this.pickEdgeAt(e);
      }
      this.dragInfo = null;
    }
  };

  private onPointerLeave = () => {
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
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoomBy(e.deltaY > 0 ? 1.12 : 1 / 1.12);
  };

  private updateHover(e: PointerEvent) {

    if (this.mode !== "select") {
      this.onPointerLeave();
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
  private pickNearest(
    e: { clientX: number; clientY: number },
  ): { kind: "face"; solid: Solid; faceId: number } | { kind: "plane"; idx: number } | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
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

  /** 点选/再点取消上视基准面（与面选择互斥） */
  private toggleOriginPlane(i: number) {
    if (this.mode !== "select") return;
    if (this.selected) {
      const sel = this.selected;
      this.selected = null;
      this.repaint(sel.solid);
    }
    if (this.selectedPlaneIdx === i) {
      this.selectedPlaneIdx = null;
      this.repaintPlane(i);
    } else {
      if (this.selectedPlaneIdx !== null) this.repaintPlane(this.selectedPlaneIdx);
      this.selectedPlaneIdx = i;
      this.repaintPlane(i);
    }
    this.clearFeatureSelection();
    this.emit();
  }

  private pickAt(e: { clientX: number; clientY: number }) {


    const target = this.pickNearest(e);
    const prev = this.selected;
    if (target?.kind === "plane") {
      this.toggleOriginPlane(target.idx);
      return;
    }
    if (!target) {
      // 点空白：清掉全部选择
      const prevPlane = this.selectedPlaneIdx;
      if (prevPlane !== null) {
        this.selectedPlaneIdx = null;
        this.repaintPlane(prevPlane);
      }
      if (prev) {
        this.selected = null;
        this.repaint(prev.solid);
        this.emit();
      }
      this.clearFeatureSelection();
      return;
    }
    const hit = { solid: target.solid, faceId: target.faceId };
    if (prev && prev.solid === hit.solid && prev.faceId === hit.faceId) {
      // 再点同一个面 = 取消选择
      this.selected = null;
      this.repaint(prev.solid);
      this.emit();
      return;
    }
    this.selected = hit;
    const surface=hit.solid.surfaces?.get(hit.faceId);if(surface?.kind==="cylinder")this.msg(`已选择完整圆柱面，直径 ${(surface.radius*2).toFixed(3)} mm`);else if(surface?.kind==="curved")this.msg("已选择完整曲面");
    if(this.nativeGroup){const plane=this.sketchPlaneOf(hit.solid,hit.faceId);if(plane)this.nativePick?.({bodyIndex:hit.solid.mesh.userData.bodyIndex,point:plane.origin.toArray(),normal:plane.normal.toArray()});}
    if (prev) this.repaint(prev.solid);
    this.repaint(hit.solid);
    // 面选择与特征编辑互斥：选面时退出特征编辑
    this.clearFeatureSelection();
    this.emit();
  }

  /** 矩形/方管/圆形拖拽收笔：太小的丢弃，合法的保留图元并自动进入拉伸预览 */
  private commitPrimDrag() {
    this.primDrag = null;
    const prim = this.prim;
    if (!prim) return;
    const valid =
      prim.kind === "circle" ? prim.r >= 1 : prim.w >= 2 && prim.h >= 2;
    if (!valid) {
      this.prim = null;
      this.updateDims();
      this.updateSketchObjects();
      this.msg("拖动范围太小，请重新画");
      return;
    }
    this.msg("点击尺寸标注（橙色数字）可直接修改数值");
    this.finishSketch();
  }

  private addSketchVertex(p: THREE.Vector2) {    // 点在起点附近且已有足够点 → 自动闭合进入拉伸
    if (this.polygon.length >= 3 && p.distanceTo(this.polygon[0]) < SNAP_CLOSE_DIST) {
      this.polygon.push(this.polygon[0].clone());
      this.finishSketch();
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

  private endStroke(silent: boolean) {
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
    const last = this.polygon[this.polygon.length - 1];
    if (this.polygon.length > 0 && last && pts[0].distanceTo(last) < STROKE_JOIN_DIST) {
      // 续画：接在已有轮廓后面
      for (const p of pts.slice(1)) this.polygon.push(p);
    } else {
      // 另起轮廓（覆盖之前未完成的点）
      this.polygon = pts;
    }
    // 闭合 → 直接进入拉伸
    if (
      this.polygon.length >= 3 &&
      this.polygon[0].distanceTo(this.polygon[this.polygon.length - 1]) < SNAP_CLOSE_DIST
    ) {
      this.finishSketch();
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
    this.prim = null;
    this.primDrag = null;
    this.strokePts = [];
    this.stroking = false;
    this.sketch = null;
    this.sketchFaceRect = null;
    this.edgeCtx = null;
    this.clearEdgeHighlight();
    this.mode = "select";
    this.canvas.style.cursor = "default";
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
  }

  private emit() {
    this.onState({
      mode: this.mode,
      hasSelection: this.selected !== null,
      selectedSurface:this.selected?.solid.surfaces?.get(this.selected.faceId)?.kind,
      sketchPoints: this.contour.length,
      tool: this.tool,
      primKind: this.prim ? this.prim.kind : "none",
      depth: this.depth,
      dir: this.dir,
      tubeWall: this.tubeWall,
      solidCount: this.nativeGroup?this.nativeSolids.length:this.solids.length,
      filletRadius: this.filletRadius,
      edgeFilletPicked: this.edgeCtx?.picked != null,
      features: this.snapshotFeatures(),
      featureVersion: this.featureVersion,
      selectedFeatureId: this.selectedFeatureId,
      selectedPlaneName: this.selectedPlaneIdx !== null ? ORIGIN_PLANES[this.selectedPlaneIdx].name : null,
      message: this.message,
      messageSeq: this.messageSeq,
    });
  }
}
