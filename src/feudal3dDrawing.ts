import * as THREE from "three";
import { sheetFlatLayout, type SheetPart } from "./feudal3dSheet";

/**
 * Feudal3D 工程图模块：参照 SolidWorks 插件 newdrw（1004）的出图内容——
 * A4 图纸 2×2 视图网格（主视图 + 两个正交视图 + 平板型式/等轴测）、总长宽尺寸、
 * 展开图折弯线标注、右下角零件信息表（名称/材质/板厚/数量/比例/日期）。
 * 另出一张「下料展开」图（干净轮廓 + 折弯线 + 总长宽），对应 newdrw 图纸外的下料展开视图。
 *
 * 几何路线：网格焊接 → 二面角特征边 + 逐视图轮廓边 → 软件 z-buffer 消隐
 * （可见实线 / 不可见虚线），纯 TS 无 DOM 依赖，可 headless 测试。
 */

export type Feudal3dDrawingMesh = { positions: ArrayLike<number>; indices?: ArrayLike<number> };

export type Feudal3dDrawingInput = {
  name: string;
  material: string;
  quantity: number;
  /** 钣金件：给定后在视图网格放「平板型式」并额外生成下料展开图 */
  sheetPart?: SheetPart | null;
  meshes: Feudal3dDrawingMesh[];
};

export type Feudal3dDrawingSheet = { name: string; svg: string; dxf?: string };
export type Feudal3dDrawingDoc = { scaleText: string; sheets: Feudal3dDrawingSheet[] };

const PAPER_W = 297;
const PAPER_H = 210;
const FRAME = 5;
const TITLE_W = 72;
const TITLE_H = 30;
/** 视图网格区（y 向上，paper 坐标） */
const GRID = { x0: 9, x1: 288, y0: 39, y1: 196, colSplit: 148.5, rowSplit: 117.5 };
/** 尺寸标注/视图名在视图外占用的纸面 mm */
const DIM_MARGIN = 14;
const LABEL_H = 6;

type LineClass = "o" | "t" | "h" | "c";

/** 通用绘图输出接口：SVG 和 DXF 共用同一套布局逻辑 */
type OutDriver = {
  line(x1: number, y1: number, x2: number, y2: number, cls: LineClass): void;
  polyline(pts: number[][], cls: LineClass, close?: boolean): void;
  rect(x: number, y: number, w: number, h: number, cls: LineClass): void;
  arrow(tip: number[], angleDeg: number): void;
  text(x: number, y: number, str: string, opts?: { size?: number; anchor?: "start" | "middle" | "end"; rotateDeg?: number; bold?: boolean; dim?: boolean }): void;
};

// ===== SVG 输出（paper 坐标 y 向上，写出时统一翻转到 SVG 的 y 向下） =====

class SvgOut implements OutDriver {
  private body: string[] = [];

  private py(y: number): number {
    return r2(PAPER_H - y);
  }

  line(x1: number, y1: number, x2: number, y2: number, cls: LineClass) {
    this.body.push(`<line x1="${r2(x1)}" y1="${this.py(y1)}" x2="${r2(x2)}" y2="${this.py(y2)}" class="${cls}"/>`);
  }

  polyline(pts: number[][], cls: LineClass, close = false) {
    if (pts.length < 2) return;
    const d = pts.map((p, i) => `${i ? "L" : "M"}${r2(p[0])} ${r2(this.py(p[1]))}`).join("");
    this.body.push(`<path d="${d}${close ? "Z" : ""}" class="${cls}"/>`);
  }

  rect(x: number, y: number, w: number, h: number, cls: LineClass) {
    this.body.push(`<rect x="${r2(x)}" y="${r2(this.py(y + h))}" width="${r2(w)}" height="${r2(h)}" class="${cls}"/>`);
  }

  /** 实心箭头：tip 为箭尖，angleDeg 为指向（paper 坐标系，度） */
  arrow(tip: number[], angleDeg: number) {
    const a = (angleDeg * Math.PI) / 180;
    const len = 3;
    const wide = 1;
    const bx = tip[0] - len * Math.cos(a);
    const by = tip[1] - len * Math.sin(a);
    const nx = -Math.sin(a) * wide * 0.5;
    const ny = Math.cos(a) * wide * 0.5;
    const p = (x: number, y: number) => `${r2(x)} ${r2(this.py(y))}`;
    this.body.push(`<path d="M${p(tip[0], tip[1])}L${p(bx + nx, by + ny)}L${p(bx - nx, by - ny)}Z" class="t"/>`);
  }

  text(x: number, y: number, str: string, opts: { size?: number; anchor?: "start" | "middle" | "end"; rotateDeg?: number; bold?: boolean; dim?: boolean } = {}) {
    const size = opts.size ?? 3.2;
    const esc = str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rotate = opts.rotateDeg ? ` transform="rotate(${r2(-opts.rotateDeg)} ${r2(x)} ${r2(this.py(y))})"` : "";
    const weight = opts.bold ? ' font-weight="700"' : "";
    const cls = opts.dim ? ' class="dim"' : "";
    this.body.push(
      `<text x="${r2(x)}" y="${r2(this.py(y))}" font-size="${size}" text-anchor="${opts.anchor ?? "middle"}"${weight}${cls}${rotate}>${esc}</text>`,
    );
  }

  out(): string {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${PAPER_W}mm" height="${PAPER_H}mm" viewBox="0 0 ${PAPER_W} ${PAPER_H}">`,
      `<style>.o{stroke:#111;stroke-width:.5;fill:none;stroke-linecap:round;stroke-linejoin:round}`,
      `.t{stroke:#00a000;stroke-width:.22;fill:none}.h{stroke:#111;stroke-width:.3;fill:none;stroke-dasharray:2.4 1.2}`,
      `.c{stroke:#111;stroke-width:.22;fill:none;stroke-dasharray:7 1.8 1.8 1.8}`,
      `path.t{fill:#00a000}`,
      `text{fill:#111;font-family:Arial,'Microsoft YaHei',sans-serif;paint-order:stroke;stroke:#fff;stroke-width:.9;stroke-linejoin:round}`,
      `text.dim{fill:#00a000}</style>`,
      ...this.body,
      "</svg>",
    ].join("");
  }
}

// ===== DXF 输出（R12 / AC1009，paper 坐标 Y 向上） =====
// 只用 LINE + TEXT 的 R12。不要 TTF、不要 VPORT。
// 中文：txt + 大字体 gbcbig.shx，落盘 GBK（中文 AutoCAD 读双字节，不用 \\U+ 转义）。

const CLS_LAYER: Record<LineClass, string> = {
  o: "OUTLINE",
  t: "DIMENSION",
  h: "HIDDEN",
  c: "CENTER",
};

function dxfPair(code: number, value: string | number): string {
  return `${String(code).padStart(3, " ")}\r\n${value}`;
}

function dxfTextValue(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 32) continue;
    out += ch === "\\" ? "\\\\" : ch;
  }
  return out || " ";
}

class DxfOut implements OutDriver {
  private entities: string[] = [];

  private layer(cls: LineClass): string {
    return CLS_LAYER[cls];
  }

  line(x1: number, y1: number, x2: number, y2: number, cls: LineClass) {
    this.entities.push(
      [
        dxfPair(0, "LINE"),
        dxfPair(8, this.layer(cls)),
        ...(cls === "t" ? [dxfPair(62, 3)] : []),
        dxfPair(10, r2(x1)),
        dxfPair(20, r2(y1)),
        dxfPair(30, "0.0"),
        dxfPair(11, r2(x2)),
        dxfPair(21, r2(y2)),
        dxfPair(31, "0.0"),
      ].join("\r\n"),
    );
  }

  polyline(pts: number[][], cls: LineClass, close = false) {
    if (pts.length < 2) return;
    const n = pts.length;
    const last = close ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      this.line(a[0], a[1], b[0], b[1], cls);
    }
  }

  rect(x: number, y: number, w: number, h: number, cls: LineClass) {
    this.polyline(
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      cls,
      true,
    );
  }

  arrow(tip: number[], angleDeg: number) {
    const a = (angleDeg * Math.PI) / 180;
    const len = 3;
    const wide = 1;
    const bx = tip[0] - len * Math.cos(a);
    const by = tip[1] - len * Math.sin(a);
    const nx = -Math.sin(a) * wide * 0.5;
    const ny = Math.cos(a) * wide * 0.5;
    this.polyline(
      [
        [tip[0], tip[1]],
        [bx + nx, by + ny],
        [bx - nx, by - ny],
      ],
      "t",
      true,
    );
  }

  text(x: number, y: number, str: string, opts: { size?: number; anchor?: "start" | "middle" | "end"; rotateDeg?: number; bold?: boolean; dim?: boolean } = {}) {
    const h = opts.size ?? 3.2;
    const angle = opts.rotateDeg ?? 0;
    const anchor = opts.anchor ?? "middle";
    const halign = anchor === "start" ? 0 : anchor === "end" ? 2 : 1;
    const rows = [
      dxfPair(0, "TEXT"),
      dxfPair(8, opts.dim ? "DIMENSION" : "TEXT"),
      ...(opts.dim ? [dxfPair(62, 3)] : []),
      dxfPair(10, r2(x)),
      dxfPair(20, r2(y)),
      dxfPair(30, "0.0"),
      dxfPair(40, r2(h)),
      dxfPair(1, dxfTextValue(str)),
      dxfPair(50, r2(angle)),
      dxfPair(7, "STANDARD"),
    ];
    if (halign !== 0) {
      rows.push(dxfPair(72, halign), dxfPair(11, r2(x)), dxfPair(21, r2(y)), dxfPair(31, "0.0"));
    }
    this.entities.push(rows.join("\r\n"));
  }

  out(): string {
    const header = [
      dxfPair(0, "SECTION"),
      dxfPair(2, "HEADER"),
      dxfPair(9, "$ACADVER"),
      dxfPair(1, "AC1009"),
      dxfPair(9, "$INSBASE"),
      dxfPair(10, "0.0"),
      dxfPair(20, "0.0"),
      dxfPair(30, "0.0"),
      dxfPair(9, "$EXTMIN"),
      dxfPair(10, "0.0"),
      dxfPair(20, "0.0"),
      dxfPair(30, "0.0"),
      dxfPair(9, "$EXTMAX"),
      dxfPair(10, String(PAPER_W)),
      dxfPair(20, String(PAPER_H)),
      dxfPair(30, "0.0"),
      dxfPair(9, "$LIMMIN"),
      dxfPair(10, "0.0"),
      dxfPair(20, "0.0"),
      dxfPair(9, "$LIMMAX"),
      dxfPair(10, String(PAPER_W)),
      dxfPair(20, String(PAPER_H)),
      dxfPair(9, "$LUNITS"),
      dxfPair(70, 2),
      dxfPair(9, "$LUPREC"),
      dxfPair(70, 4),
      dxfPair(9, "$LTSCALE"),
      dxfPair(40, "1.0"),
      dxfPair(0, "ENDSEC"),
    ];
    const ltypes = [
      dxfPair(0, "TABLE"),
      dxfPair(2, "LTYPE"),
      dxfPair(70, 3),
      dxfPair(0, "LTYPE"),
      dxfPair(2, "CONTINUOUS"),
      dxfPair(70, 0),
      dxfPair(3, "Solid line"),
      dxfPair(72, 65),
      dxfPair(73, 0),
      dxfPair(40, "0.0"),
      dxfPair(0, "LTYPE"),
      dxfPair(2, "DASHED"),
      dxfPair(70, 0),
      dxfPair(3, "Dashed"),
      dxfPair(72, 65),
      dxfPair(73, 2),
      dxfPair(40, "3.6"),
      dxfPair(49, "2.4"),
      dxfPair(49, "-1.2"),
      dxfPair(0, "LTYPE"),
      dxfPair(2, "CENTER"),
      dxfPair(70, 0),
      dxfPair(3, "Center"),
      dxfPair(72, 65),
      dxfPair(73, 4),
      dxfPair(40, "12.4"),
      dxfPair(49, "7.0"),
      dxfPair(49, "-1.8"),
      dxfPair(49, "1.8"),
      dxfPair(49, "-1.8"),
      dxfPair(0, "ENDTAB"),
    ];
    const layers = [
      dxfPair(0, "TABLE"),
      dxfPair(2, "LAYER"),
      dxfPair(70, 6),
      ...this.layerDef("0", "CONTINUOUS", 7),
      ...this.layerDef("OUTLINE", "CONTINUOUS", 7),
      ...this.layerDef("DIMENSION", "CONTINUOUS", 3),
      ...this.layerDef("HIDDEN", "DASHED", 8),
      ...this.layerDef("CENTER", "CENTER", 8),
      ...this.layerDef("TEXT", "CONTINUOUS", 7),
      dxfPair(0, "ENDTAB"),
    ];
    const styles = [
      dxfPair(0, "TABLE"),
      dxfPair(2, "STYLE"),
      dxfPair(70, 1),
      dxfPair(0, "STYLE"),
      dxfPair(2, "STANDARD"),
      dxfPair(70, 0),
      dxfPair(40, "0.0"),
      dxfPair(41, "1.0"),
      dxfPair(50, "0.0"),
      dxfPair(71, 0),
      dxfPair(42, "2.5"),
      dxfPair(3, "txt"),
      dxfPair(4, "gbcbig.shx"),
      dxfPair(0, "ENDTAB"),
    ];
    const tables = [dxfPair(0, "SECTION"), dxfPair(2, "TABLES"), ...ltypes, ...layers, ...styles, dxfPair(0, "ENDSEC")];
    const blocks = [dxfPair(0, "SECTION"), dxfPair(2, "BLOCKS"), dxfPair(0, "ENDSEC")];
    const ents = [dxfPair(0, "SECTION"), dxfPair(2, "ENTITIES"), ...this.entities, dxfPair(0, "ENDSEC")];
    return [...header, ...tables, ...blocks, ...ents, dxfPair(0, "EOF")].join("\r\n") + "\r\n";
  }

  private layerDef(name: string, ltype: string, color: number): string[] {
    return [dxfPair(0, "LAYER"), dxfPair(2, name), dxfPair(70, 0), dxfPair(62, color), dxfPair(6, ltype)];
  }
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** 尺寸值：1 位小数（与 newdrw 的 swDetailingLinearDimPrecision=1 同口径） */
function fmtDim(v: number): string {
  return (Math.round(v * 10) / 10).toFixed(1);
}

function fmtR(v: number): string {
  const s = (Math.round(v * 10) / 10).toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

// ===== 网格焊接与特征边 =====

type WeldedMesh = {
  positions: number[];
  tris: number[];
  triNormal: THREE.Vector3[];
  /** 全部边：a,b 为焊接后顶点 id；sharp = 二面角超阈值或边界；t = 两侧三角形号 */
  edges: { a: number; b: number; sharp: boolean; t: number[] }[];
};

const WELD_Q = 1e-4;

function weldMesh(mesh: Feudal3dDrawingMesh): WeldedMesh {
  const src = mesh.positions;
  const idx = mesh.indices;
  const triCount = (idx ? idx.length : src.length / 3) / 3;
  if (!Number.isFinite(triCount) || triCount < 1) throw new Error("出图网格没有三角形");
  const points: number[][] = [];
  const buckets = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.round(x / WELD_Q)},${Math.round(y / WELD_Q)},${Math.round(z / WELD_Q)}`;
  const weld = (x: number, y: number, z: number): number => {
    const bx = Math.round(x / WELD_Q);
    const by = Math.round(y / WELD_Q);
    const bz = Math.round(z / WELD_Q);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const id of buckets.get(`${bx + dx},${by + dy},${bz + dz}`) ?? [])
            if (Math.hypot(points[id][0] - x, points[id][1] - y, points[id][2] - z) <= WELD_Q * 1.5) return id;
    const id = points.length;
    points.push([x, y, z]);
    buckets.set(key(x, y, z), [...(buckets.get(key(x, y, z)) ?? []), id]);
    return id;
  };
  const tris: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const ids: number[] = [];
    for (let k = 0; k < 3; k++) {
      const j = (idx ? idx[t * 3 + k] : t * 3 + k) * 3;
      ids.push(weld(src[j], src[j + 1], src[j + 2]));
    }
    if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2]) tris.push(...ids);
  }
  const triNormal: THREE.Vector3[] = [];
  for (let t = 0; t < tris.length / 3; t++) {
    const a = points[tris[t * 3]];
    const b = points[tris[t * 3 + 1]];
    const c = points[tris[t * 3 + 2]];
    const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      .cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
    triNormal.push(n.lengthSq() < 1e-20 ? new THREE.Vector3(0, 0, 0) : n.normalize());
  }
  const edgeTris = new Map<string, { a: number; b: number; t: number[] }>();
  for (let t = 0; t < tris.length / 3; t++)
    for (let k = 0; k < 3; k++) {
      const a = tris[t * 3 + k];
      const b = tris[t * 3 + (k + 1) % 3];
      const key2 = a < b ? `${a}_${b}` : `${b}_${a}`;
      const found = edgeTris.get(key2);
      if (found) found.t.push(t);
      else edgeTris.set(key2, { a, b, t: [t] });
    }
  const cosSharp = Math.cos((15 * Math.PI) / 180);
  const edges: WeldedMesh["edges"] = [];
  for (const e of edgeTris.values()) {
    let sharp = e.t.length !== 2;
    if (!sharp) {
      const dot = triNormal[e.t[0]].dot(triNormal[e.t[1]]);
      sharp = dot < cosSharp;
    }
    edges.push({ a: e.a, b: e.b, sharp, t: e.t });
  }
  return { positions: points.flat(), tris, triNormal, edges };
}

// ===== 视图投影与消隐 =====

type Basis = { d: THREE.Vector3; r: THREE.Vector3; u: THREE.Vector3 };

function makeBasis(d: THREE.Vector3): Basis {
  const dir = d.clone().normalize();
  const upHint = Math.abs(dir.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const u = upHint.clone().addScaledVector(dir, -upHint.dot(dir));
  if (u.lengthSq() < 1e-8) u.set(0, 1, 0);
  u.normalize();
  const r = new THREE.Vector3().crossVectors(u, dir).normalize();
  return { d: dir, r, u };
}

type BBox2 = { minU: number; minV: number; maxU: number; maxV: number };

function projectPoint(p: number[], b: Basis): { u: number; v: number; w: number } {
  return { u: p[0] * b.r.x + p[1] * b.r.y + p[2] * b.r.z, v: p[0] * b.u.x + p[1] * b.u.y + p[2] * b.u.z, w: p[0] * b.d.x + p[1] * b.d.y + p[2] * b.d.z };
}

function meshBBox(meshes: WeldedMesh[], b: Basis): BBox2 {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const m of meshes)
    for (let i = 0; i < m.positions.length; i += 3) {
      const p = projectPoint([m.positions[i], m.positions[i + 1], m.positions[i + 2]], b);
      minU = Math.min(minU, p.u); maxU = Math.max(maxU, p.u);
      minV = Math.min(minV, p.v); maxV = Math.max(maxV, p.v);
    }
  return { minU, minV, maxU, maxV };
}

/** 软件正交 z-buffer：相机沿 +d 看，深度 w 越大越近；返回按像素的最近深度查询 */
function buildDepthBuffer(meshes: WeldedMesh[], b: Basis, bbox: BBox2, res: number) {
  const spanU = Math.max(bbox.maxU - bbox.minU, 1e-6);
  const spanV = Math.max(bbox.maxV - bbox.minV, 1e-6);
  const scale = res / Math.max(spanU, spanV);
  const w = Math.max(2, Math.ceil(spanU * scale) + 2);
  const h = Math.max(2, Math.ceil(spanV * scale) + 2);
  const zbuf = new Float32Array(w * h).fill(-Infinity);
  const toPx = (u: number, v: number): [number, number] => [(u - bbox.minU) * scale + 1, (v - bbox.minV) * scale + 1];
  for (const m of meshes) {
    const proj: { x: number; y: number; w: number }[] = [];
    for (let i = 0; i < m.positions.length; i += 3) {
      const p = projectPoint([m.positions[i], m.positions[i + 1], m.positions[i + 2]], b);
      const [px, py] = toPx(p.u, p.v);
      proj.push({ x: px, y: py, w: p.w });
    }
    for (let t = 0; t < m.tris.length / 3; t++) {
      const A = proj[m.tris[t * 3]], B = proj[m.tris[t * 3 + 1]], C = proj[m.tris[t * 3 + 2]];
      const x0 = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x)));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(A.x, B.x, C.x)));
      const y0 = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y)));
      const y1 = Math.min(h - 1, Math.ceil(Math.max(A.y, B.y, C.y)));
      const det = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
      if (Math.abs(det) < 1e-12) continue;
      for (let py = y0; py <= y1; py++)
        for (let px = x0; px <= x1; px++) {
          const gx = px + 0.5, gy = py + 0.5;
          const l1 = ((gx - A.x) * (C.y - A.y) - (gy - A.y) * (C.x - A.x)) / det;
          const l2 = -((gx - A.x) * (B.y - A.y) - (gy - A.y) * (B.x - A.x)) / det;
          if (l1 < -1e-9 || l2 < -1e-9 || l1 + l2 > 1 + 1e-9) continue;
          const depth = A.w + (B.w - A.w) * l1 + (C.w - A.w) * l2;
          const i = py * w + px;
          if (depth > zbuf[i]) zbuf[i] = depth;
        }
    }
  }
  const worldPerPx = Math.max(spanU, spanV) / res;
  let minW = Infinity, maxW = -Infinity;
  for (const m of meshes)
    for (let i = 0; i < m.positions.length; i += 3) {
      const dep = projectPoint([m.positions[i], m.positions[i + 1], m.positions[i + 2]], b).w;
      minW = Math.min(minW, dep); maxW = Math.max(maxW, dep);
    }
  const eps = worldPerPx * 2 + (maxW - minW) * 5e-4;
  return {
    visible(u: number, v: number, depth: number): boolean {
      const px = Math.min(w - 1, Math.max(0, Math.round((u - bbox.minU) * scale + 1)));
      const py = Math.min(h - 1, Math.max(0, Math.round((v - bbox.minV) * scale + 1)));
      return depth >= zbuf[py * w + px] - eps;
    },
  };
}

type ViewRun = number[][];

type RenderedView = {
  label: string;
  bbox: BBox2;
  solid: ViewRun[];
  hidden: ViewRun[];
  iso?: boolean;
  /** 钣金平板型式：直接给 2D 内容（基体草图坐标），不走投影 */
  flat?: { pieces: THREE.Vector2[][]; bends: { a: THREE.Vector2; b: THREE.Vector2; spec: SheetPart["flanges"][number] }[] };
};

const RES = 640;

/** 正交投影一个视图：特征边 + 本视图轮廓边，按 z-buffer 分成实线/虚线段 */
function renderProjection(meshes: WeldedMesh[], d: THREE.Vector3, label: string): RenderedView {
  const basis = makeBasis(d);
  const bbox = meshBBox(meshes, basis);
  const depth = buildDepthBuffer(meshes, basis, bbox, RES);
  const solid: ViewRun[] = [];
  const hidden: ViewRun[] = [];
  const pxPerMm = RES / Math.max(bbox.maxU - bbox.minU, bbox.maxV - bbox.minV);
  for (const m of meshes) {
    const facing = m.triNormal.map((n) => n.dot(basis.d));
    for (const e of m.edges) {
      // 非特征边：两侧三角形朝向一正一反时是曲面轮廓（弯弧侧影），也要画
      const silhouette = !e.sharp && e.t.length === 2 && facing[e.t[0]] * facing[e.t[1]] < 0;
      if (!e.sharp && !silhouette) continue;
      const pa: number[] = m.positions.slice(e.a * 3, e.a * 3 + 3);
      const pb: number[] = m.positions.slice(e.b * 3, e.b * 3 + 3);
      const A = projectPoint(pa, basis);
      const B = projectPoint(pb, basis);
      const pxLen = Math.hypot(B.u - A.u, B.v - A.v) * pxPerMm;
      const samples = Math.min(48, Math.max(2, Math.ceil(pxLen / 2)));
      const samplePts: { p: number[]; vis: boolean }[] = [];
      for (let s = 0; s <= samples; s++) {
        const t = s / samples;
        const p3 = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
        const pr = projectPoint(p3, basis);
        samplePts.push({ p: [pr.u, pr.v], vis: depth.visible(pr.u, pr.v, pr.w) });
      }
      // 按可见性切段；换段处边界点两边各带一份，保证实/虚线首尾相接
      let curVis = samplePts[0].vis;
      let pts: number[][] = [samplePts[0].p];
      const push = (run: number[][], vis: boolean) => {
        if (run.length >= 2) (vis ? solid : hidden).push(run);
      };
      for (let i = 1; i < samplePts.length; i++) {
        if (samplePts[i].vis !== curVis) {
          pts.push(samplePts[i].p);
          push(pts, curVis);
          pts = [samplePts[i - 1].p, samplePts[i].p];
          curVis = samplePts[i].vis;
        } else pts.push(samplePts[i].p);
      }
      push(pts, curVis);
    }
  }
  return { label, bbox, solid, hidden };
}

/** 候选 6 个轴向里按轮廓占用面积排序（低清填充像素数），主视图 = 最大面积方向 */
function pickViewDirections(meshes: WeldedMesh[]): THREE.Vector3[] {
  const candidates = [
    new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(-1, 0, 0),
  ];
  const scored = candidates.map((d, i) => {
    const basis = makeBasis(d);
    const bbox = meshBBox(meshes, basis);
    const scale = 96 / Math.max(bbox.maxU - bbox.minU, bbox.maxV - bbox.minV, 1e-6);
    const w = Math.max(2, Math.ceil((bbox.maxU - bbox.minU) * scale) + 2);
    const h = Math.max(2, Math.ceil((bbox.maxV - bbox.minV) * scale) + 2);
    const mask = new Uint8Array(w * h);
    for (const m of meshes)
      for (let t = 0; t < m.tris.length / 3; t++) {
        const pts = [0, 1, 2].map((k) => {
          const j = m.tris[t * 3 + k] * 3;
          const p = projectPoint([m.positions[j], m.positions[j + 1], m.positions[j + 2]], basis);
          return { x: (p.u - bbox.minU) * scale + 1, y: (p.v - bbox.minV) * scale + 1 };
        });
        const x0 = Math.max(0, Math.floor(Math.min(pts[0].x, pts[1].x, pts[2].x)));
        const x1 = Math.min(w - 1, Math.ceil(Math.max(pts[0].x, pts[1].x, pts[2].x)));
        const y0 = Math.max(0, Math.floor(Math.min(pts[0].y, pts[1].y, pts[2].y)));
        const y1 = Math.min(h - 1, Math.ceil(Math.max(pts[0].y, pts[1].y, pts[2].y)));
        const det = (pts[1].x - pts[0].x) * (pts[2].y - pts[0].y) - (pts[1].y - pts[0].y) * (pts[2].x - pts[0].x);
        if (Math.abs(det) < 1e-12) continue;
        for (let py = y0; py <= y1; py++)
          for (let px2 = x0; px2 <= x1; px2++) {
            const gx = px2 + 0.5, gy = py + 0.5;
            const l1 = ((gx - pts[0].x) * (pts[2].y - pts[0].y) - (gy - pts[0].y) * (pts[2].x - pts[0].x)) / det;
            const l2 = -((gx - pts[0].x) * (pts[1].y - pts[0].y) - (gy - pts[0].y) * (pts[1].x - pts[0].x)) / det;
            if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue;
            mask[py * w + px2] = 1;
          }
      }
    let area = 0;
    for (const v of mask) area += v;
    return { d, i, area };
  });
  scored.sort((a, b) => b.area - a.area || a.i - b.i);
  const usedAxis = new Set<number>();
  const picked: THREE.Vector3[] = [];
  for (const s of scored) {
    const axis = s.d.x !== 0 ? 0 : s.d.y !== 0 ? 1 : 2;
    if (usedAxis.has(axis)) continue;
    usedAxis.add(axis);
    picked.push(s.d);
    if (picked.length === 3) break;
  }
  return picked;
}

function viewLabel(d: THREE.Vector3, first: boolean): string {
  if (first) return "主视图";
  if (d.z > 0.5) return "俯视图";
  if (d.z < -0.5) return "仰视图";
  if (d.x > 0.5) return "右视图";
  if (d.x < -0.5) return "左视图";
  return d.y > 0 ? "后视图" : "前视图";
}

// ===== 尺寸标注 =====


/** 线性尺寸（paper 坐标）：offsetDir = 尺寸线相对视图的外偏方向 */
function drawLinearDim(out: OutDriver, p1: number[], p2: number[], offsetDir: number[], offset: number, valueText: string) {
  const n = new THREE.Vector2(offsetDir[0], offsetDir[1]).normalize();
  const g = 1.2;
  const a1 = [p1[0] + n.x * g, p1[1] + n.y * g];
  const a2 = [p2[0] + n.x * g, p2[1] + n.y * g];
  const d1 = [p1[0] + n.x * offset, p1[1] + n.y * offset];
  const d2 = [p2[0] + n.x * offset, p2[1] + n.y * offset];
  const e1 = [p1[0] + n.x * (offset + 2), p1[1] + n.y * (offset + 2)];
  const e2 = [p2[0] + n.x * (offset + 2), p2[1] + n.y * (offset + 2)];
  out.line(a1[0], a1[1], e1[0], e1[1], "t");
  out.line(a2[0], a2[1], e2[0], e2[1], "t");
  out.line(d1[0], d1[1], d2[0], d2[1], "t");
  const angle = (Math.atan2(d2[1] - d1[1], d2[0] - d1[0]) * 180) / Math.PI;
  out.arrow(d1, angle + 180);
  out.arrow(d2, angle);
  const mid = [(d1[0] + d2[0]) / 2, (d1[1] + d2[1]) / 2];
  const vertical = Math.abs(n.x) > 0.5;
  if (vertical) {
    out.text(mid[0] + n.x * 1.4, mid[1], valueText, { size: 3.2, rotateDeg: 90, dim: true });
  } else {
    out.text(mid[0], mid[1] + 1.4, valueText, { size: 3.2, dim: true });
  }
}

// ===== 图框与信息表 =====

function drawFrame(out: OutDriver) {
  out.rect(FRAME, FRAME, PAPER_W - 2 * FRAME, PAPER_H - 2 * FRAME, "o");
}

function drawTitleBlock(out: OutDriver, rows: [string, string][]) {
  const x0 = PAPER_W - FRAME - TITLE_W;
  const y0 = FRAME;
  const labelW = 18;
  const rowH = TITLE_H / rows.length;
  out.rect(x0, y0, TITLE_W, TITLE_H, "o");
  for (let i = 1; i < rows.length; i++) out.line(x0, y0 + i * rowH, x0 + TITLE_W, y0 + i * rowH, "o");
  for (const [i, row] of rows.entries()) {
    const cy = y0 + TITLE_H - (i + 0.5) * rowH;
    if (i > 0) out.line(x0 + labelW, y0 + i * rowH, x0 + labelW, y0 + TITLE_H, "o");
    out.text(x0 + labelW / 2, cy - 1.1, row[0], { size: 3 });
    out.text(x0 + labelW + 2, cy - 1.1, row[1], { size: 3.4, anchor: "start", bold: i === 0 });
  }
}

// ===== 主流程 =====

type Slot = { x0: number; x1: number; y0: number; y1: number };

function gridSlots(): Slot[] {
  const { x0, x1, y0, y1, colSplit, rowSplit } = GRID;
  return [
    { x0, x1: colSplit - 2, y0, y1: rowSplit - 2 },   // BL 主视图
    { x0: colSplit + 2, x1, y0, y1: rowSplit - 2 },   // BR 第二视图
    { x0, x1: colSplit - 2, y0: rowSplit + 2, y1 },   // TL 第三视图
    { x0: colSplit + 2, x1, y0: rowSplit + 2, y1 },   // TR 平板/等轴测
  ];
}

const STANDARD_SCALES = [5, 4, 2.5, 2, 1.5, 1, 1 / 2, 1 / 5, 1 / 10];

function snapScale(raw: number): number {
  for (const s of STANDARD_SCALES) if (raw >= s) return s;
  return 1 / 20;
}

function scaleTextOf(s: number): string {
  return s >= 1 ? `${r2(s)}:1` : `1:${r2(1 / s)}`;
}

function bboxOfPieces(pieces: THREE.Vector2[][]): BBox2 {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const piece of pieces)
    for (const p of piece) {
      minU = Math.min(minU, p.x); maxU = Math.max(maxU, p.x);
      minV = Math.min(minV, p.y); maxV = Math.max(maxV, p.y);
    }
  return { minU, minV, maxU, maxV };
}

/** 在视图局部坐标系画出内容并把视图放进 slot：local→paper = center + s*(p - viewCenter) */
function placeView(out: OutDriver, view: RenderedView, slot: Slot, s: number) {
  const w = view.bbox.maxU - view.bbox.minU;
  const h = view.bbox.maxV - view.bbox.minV;
  const cx = (slot.x0 + slot.x1) / 2;
  const cy = (slot.y0 + slot.y1) / 2 + LABEL_H / 2;
  const vcU = (view.bbox.minU + view.bbox.maxU) / 2;
  const vcV = (view.bbox.minV + view.bbox.maxV) / 2;
  const T = (u: number, v: number): number[] => [cx + s * (u - vcU), cy + s * (v - vcV)];
  for (const run of view.solid) out.polyline(run.map((p) => T(p[0], p[1])), "o");
  for (const run of view.hidden) out.polyline(run.map((p) => T(p[0], p[1])), "h");
  // 折弯内容（平板型式）：piece 轮廓 + 折弯中线 + 折弯标注
  if (view.flat) {
    for (const piece of view.flat.pieces) out.polyline(piece.map((p) => T(p.x, p.y)), "o", true);
    for (const bend of view.flat.bends) {
      const A = T(bend.a.x, bend.a.y);
      const B = T(bend.b.x, bend.b.y);
      out.line(A[0], A[1], B[0], B[1], "c");
      if (view.label === "平板型式") {
        const spec = bend.spec;
        const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
        const dx = B[0] - A[0];
        const dy = B[1] - A[1];
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (angle > 90 || angle < -90) angle += 180;
        out.text(mid[0] + nx * 2.4, mid[1] + ny * 2.4, `折弯${spec.reverse ? "下" : "上"} R${fmtR(spec.radius)}·${Math.round(spec.angleDeg)}°`, { size: 2.8, rotateDeg: angle });
      }
    }
  }
  // 总体尺寸：等轴测不标；正交视图与平板型式都标外接宽高
  if (!view.iso) {
    const uLen = w;
    const vLen = h;
    if (uLen > 0.5 && vLen > 0) {
      const yBottom = cy + s * (view.bbox.minV - vcV);
      drawLinearDim(out, [cx - (s * w) / 2, yBottom], [cx + (s * w) / 2, yBottom], [0, -1], 8, fmtDim(uLen));
    }
    if (vLen > 0.5) {
      const xRight = cx + (s * w) / 2;
      drawLinearDim(out, [xRight, cy - (s * h) / 2], [xRight, cy + (s * h) / 2], [1, 0], 8, fmtDim(vLen));
    }
  }
  out.text(cx, slot.y0 + 2.2, view.label, { size: 3.8, bold: true });
}

export function buildFeudal3dDrawing(input: Feudal3dDrawingInput): Feudal3dDrawingDoc {
  const meshes = input.meshes.map(weldMesh);
  if (!meshes.length) throw new Error("没有可出图的几何");

  const dirs = pickViewDirections(meshes);
  const views: RenderedView[] = dirs.map((d, i) => renderProjection(meshes, d, viewLabel(d, i === 0)));

  // 第四格：钣金 → 平板型式；实体 → 等轴测
  let flatView: RenderedView | null = null;
  let isoView: RenderedView | null = null;
  if (input.sheetPart) {
    const layout = sheetFlatLayout(input.sheetPart);
    const bbox = bboxOfPieces(layout.pieces);
    flatView = {
      label: "平板型式",
      bbox,
      solid: [],
      hidden: [],
      flat: { pieces: layout.pieces, bends: layout.bends },
    };
  } else {
    isoView = renderProjection(meshes, new THREE.Vector3(1, 1, 1), "等轴测");
    isoView.iso = true;
  }

  const slots = gridSlots();
  const scale = snapScale(
    Math.min(
      ...views.map((v, i) => {
        const slot = slots[i];
        const w = v.bbox.maxU - v.bbox.minU;
        const h = v.bbox.maxV - v.bbox.minV;
        return Math.min((slot.x1 - slot.x0 - DIM_MARGIN) / Math.max(w, 1e-6), (slot.y1 - slot.y0 - DIM_MARGIN - LABEL_H) / Math.max(h, 1e-6));
      }),
      ...(flatView
        ? [
            Math.min(
              (slots[3].x1 - slots[3].x0 - DIM_MARGIN) / Math.max(flatView.bbox.maxU - flatView.bbox.minU, 1e-6),
              (slots[3].y1 - slots[3].y0 - DIM_MARGIN - LABEL_H) / Math.max(flatView.bbox.maxV - flatView.bbox.minV, 1e-6),
            ),
          ]
        : []),
      ...(isoView
        ? [
            0.8 * Math.min(
              (slots[3].x1 - slots[3].x0 - DIM_MARGIN) / Math.max(isoView.bbox.maxU - isoView.bbox.minU, 1e-6),
              (slots[3].y1 - slots[3].y0 - DIM_MARGIN - LABEL_H) / Math.max(isoView.bbox.maxV - isoView.bbox.minV, 1e-6),
            ),
          ]
        : []),
    ),
  );
  const sText = scaleTextOf(scale);

  // ===== 第 1 张：A4 四视图 + 信息表 =====
  const svg = new SvgOut();
  const dxf = new DxfOut();
  const titleRows1: [string, string][] = [
    ["名称", input.name || "Feudal3D 零件"],
    ["材质", input.material || "—"],
    ["板厚", input.sheetPart ? `${fmtR(input.sheetPart.thickness)} mm` : "—"],
    ["数量", String(Math.max(1, Math.round(input.quantity || 1)))],
    ["比例", sText],
    ["日期", new Date().toISOString().slice(0, 10)],
  ];
  drawFrame(svg); drawFrame(dxf);
  drawTitleBlock(svg, titleRows1); drawTitleBlock(dxf, titleRows1);
  views.forEach((v, i) => { placeView(svg, v, slots[i], scale); placeView(dxf, v, slots[i], scale); });
  if (flatView) { placeView(svg, flatView, slots[3], scale); placeView(dxf, flatView, slots[3], scale); }
  if (isoView) { placeView(svg, isoView, slots[3], scale); placeView(dxf, isoView, slots[3], scale); }

  const sheets: Feudal3dDrawingSheet[] = [{ name: "四视图", svg: svg.out(), dxf: dxf.out() }];

  // ===== 第 2 张：下料展开（newdrw 图纸外「下料展开」视图的等价物） =====
  if (flatView) {
    const svg2 = new SvgOut();
    const dxf2 = new DxfOut();
    drawFrame(svg2); drawFrame(dxf2);
    const w = flatView.bbox.maxU - flatView.bbox.minU;
    const h = flatView.bbox.maxV - flatView.bbox.minV;
    const s2 = snapScale(Math.min((288 - 9 - DIM_MARGIN) / Math.max(w, 1e-6), (196 - 39 - DIM_MARGIN - LABEL_H) / Math.max(h, 1e-6)));
    const titleRows2: [string, string][] = [
      ["名称", `${input.name || "Feudal3D 零件"} 下料展开`],
      ["材质", input.material || "—"],
      ["板厚", input.sheetPart ? `${fmtR(input.sheetPart.thickness)} mm` : "—"],
      ["数量", String(Math.max(1, Math.round(input.quantity || 1)))],
      ["比例", scaleTextOf(s2)],
      ["日期", new Date().toISOString().slice(0, 10)],
    ];
    drawTitleBlock(svg2, titleRows2); drawTitleBlock(dxf2, titleRows2);
    const blank: RenderedView = { ...flatView, label: "下料展开", iso: false };
    placeView(svg2, blank, { x0: 9, x1: 288, y0: 39, y1: 196 }, s2);
    placeView(dxf2, blank, { x0: 9, x1: 288, y0: 39, y1: 196 }, s2);
    sheets.push({ name: "下料展开", svg: svg2.out(), dxf: dxf2.out() });
  }

  return { scaleText: sText, sheets };
}
