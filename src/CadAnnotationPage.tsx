import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readAppCache, writeAppCache, removeAppCache } from "./appLocalCache";
import {
  describeCadBridgeTarget,
  isCadBridgeAvailable,
  cadBridgeRequest,
} from "./cadMcpClient";
import type { CadCommandBridgeResult } from "./electronApiTypes";
import CadGeometryVisualizer from "./CadGeometryVisualizer";

export type GeometryItem = {
  id: string;
  type: "line" | "arc" | string;
  length: number;
  annotation?: string;
  annotations?: {
    id: string;
    text: string;
    measurement: number;
    hasTolerance?: boolean;
    toleranceText?: string;
  }[];
  radius?: number;
  start?: number[];
  end?: number[];
  center?: number[];
  startAngle?: number;
  endAngle?: number;
};

/** 标注为主：一个标注对应 0..n 个线条/圆弧 */
export type AnnotationGroup = {
  id: string;
  text: string;
  measurement: number;
  geometryIds: string[];
  source: "dimension" | "derived" | "recalled";
  hasTolerance?: boolean;
  toleranceText?: string;
  toleranceUpper?: number;
  toleranceLower?: number;
  /** 尺寸类型（几何推导专用）：length/radius/diameter/distance/span/angle/sum */
  kind?: string;
  /** 尺寸定义点（AutoCAD 捕捉点，WCS），用于可视化时把尺寸线画在真实测量位置 */
  defPoints?: number[][];
  /** 尺寸线位置点（WCS）：前端把尺寸线画在 AutoCAD 实际位置 */
  dimLinePoint?: number[];
  /** 旋转线性尺寸的测量方向（弧度，WCS）；无则按 defPoints 两点方向 */
  dimRotation?: number;
  /** AutoCAD 尺寸实体类型（DiametricDimension/RotatedDimension/AlignedDimension/…） */
  entityType?: string;
  /** 相对锚点描述（与图纸坐标无关）：定义点相对所属图元的位置，应用时按当前图元重算 */
  anchorSpecs?: { nodeId: string; kind: "line" | "arc" | "center"; param: number }[];
  /** 尺寸线位置点相对测量段的编码（沿向/法向，按段长归一） */
  dimLineSpec?: { along: number; normal: number };
  /** 旋转角相对测量段方向（应用时按当前段方向重算） */
  rotationDelta?: number;
};

/** 尺寸类型中文名（表格徽标显示用）。 */
const KIND_LABEL: Record<string, string> = {
  length: "长度",
  radius: "半径",
  diameter: "直径",
  distance: "间距",
  span: "跨度",
  angle: "角度",
  sum: "总长",
};

type PatternNode = {
  id: string;
  type: string;
  length: number;
  degree: number;
  wlColor: string;
};

type PatternInfo = {
  signature: string;
  nodes: PatternNode[];
  /** 只含参与标注的线条的子图签名/节点（记录时用这个，避免冗余线条污染图案） */
  annotatedSignature?: string | null;
  annotatedNodes?: PatternNode[] | null;
};

type StoredGroup = {
  text: string;
  measurement?: number;
  geometryIds: string[];
  hasTolerance?: boolean;
  toleranceText?: string;
  toleranceUpper?: number;
  toleranceLower?: number;
  /** 尺寸类型（几何推导）：应用时按 kind 从当前几何重算数值（记录只存拓扑+文字+公差） */
  kind?: string;
  /** 尺寸方向信息（逆标注需要）：定义点（捕捉点）/尺寸线位置点/旋转角/实体类型 */
  defPoints?: number[][];
  dimLinePoint?: number[];
  dimRotation?: number;
  entityType?: string;
  /** 相对锚点描述（与图纸坐标无关），应用时按当前图元重算 */
  anchorSpecs?: { nodeId: string; kind: "line" | "arc" | "center"; param: number }[];
  dimLineSpec?: { along: number; normal: number };
  rotationDelta?: number;
};

/** 记录图案时各图元的几何锚点（原图坐标），用于把记录定义点变换到当前图形 */
type PatternGeometryPoint = {
  start?: number[];
  end?: number[];
  center?: number[];
  radius?: number;
};

type StoredPattern = {
  signature: string;
  nodes: PatternNode[];
  groups: StoredGroup[];
  geometryPoints?: Record<string, PatternGeometryPoint>;
  updatedAt: number;
};

type LegacyAnnotation = {
  text: string;
  measurement: number;
  geometryIds: string[];
  updatedAt: number;
};

const CACHE_KEY = "cad-geometry-patterns-v1";
const LEGACY_CACHE_KEY = "cad-geometry-annotations-v1";
const GEOMETRY_ACTION = "read_selected_geometry";

// ---------- 解析 ----------

function parsePayload(raw: string | undefined): {
  items: GeometryItem[];
  annotations: AnnotationGroup[];
  pattern: PatternInfo | null;
} {
  if (!raw) return { items: [], annotations: [], pattern: null };
  const marker = "GEOMETRY_JSON:";
  const start = raw.indexOf(marker);
  if (start < 0) return { items: [], annotations: [], pattern: null };
  try {
    const parsed = JSON.parse(raw.slice(start + marker.length).trim()) as {
      items?: unknown[];
      annotations?: unknown[];
      pattern?: unknown;
    };
    return {
      items: normalizeItems(parsed.items),
      annotations: normalizeAnnotations(parsed.annotations),
      pattern: normalizePattern(parsed.pattern),
    };
  } catch {
    return { items: [], annotations: [], pattern: null };
  }
}

function normalizeItems(raw: unknown): GeometryItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const o = item as Record<string, unknown>;
    const length = Number(o.length);
    if (typeof o.id !== "string" || !Number.isFinite(length)) return [];
    return [{
      id: o.id,
      type: typeof o.type === "string" ? o.type : "unknown",
      length,
      annotation: typeof o.annotation === "string" ? o.annotation : undefined,
      annotations: Array.isArray(o.annotations)
        ? o.annotations.flatMap((a) => {
            if (!a || typeof a !== "object") return [];
            const ao = a as Record<string, unknown>;
            const aid = typeof ao.id === "string" ? ao.id : "";
            const atext = typeof ao.text === "string" ? ao.text : "";
            const am = Number(ao.measurement);
            if (!aid || !atext || !Number.isFinite(am)) return [];
            return [{
              id: aid,
              text: atext,
              measurement: am,
              hasTolerance:
                ao.hasTolerance === true ||
                typeof ao.toleranceText === "string" && ao.toleranceText.trim().length > 0,
              toleranceText: typeof ao.toleranceText === "string" ? ao.toleranceText : "",
            }];
          })
        : undefined,
      radius: typeof o.radius === "number" ? o.radius : undefined,
      start: Array.isArray(o.start) ? o.start.map(Number) : undefined,
      end: Array.isArray(o.end) ? o.end.map(Number) : undefined,
      center: Array.isArray(o.center) ? o.center.map(Number) : undefined,
      startAngle: typeof o.startAngle === "number" ? o.startAngle : undefined,
      endAngle: typeof o.endAngle === "number" ? o.endAngle : undefined,
    } satisfies GeometryItem];
  });
}

function normalizeAnnotations(raw: unknown): AnnotationGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const o = item as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id : "";
    const measurement = Number(o.measurement);
    if (!id || !Number.isFinite(measurement)) return [];
    const upper = Number(o.toleranceUpper);
    const lower = Number(o.toleranceLower);
    return [{
      id,
      text: typeof o.text === "string" ? o.text : "",
      measurement,
      geometryIds: Array.isArray(o.geometryIds)
        ? o.geometryIds.filter((v): v is string => typeof v === "string")
        : [],
      source: o.source === "derived" ? "derived" : "dimension",
      kind: typeof o.kind === "string" && o.kind.length > 0 ? o.kind : undefined,
      hasTolerance:
        o.hasTolerance === true ||
        typeof o.toleranceText === "string" && o.toleranceText.trim().length > 0,
      toleranceText: typeof o.toleranceText === "string" ? o.toleranceText : "",
      toleranceUpper: Number.isFinite(upper) ? upper : undefined,
      toleranceLower: Number.isFinite(lower) ? lower : undefined,
      defPoints: Array.isArray(o.dimDefPoints)
        ? o.dimDefPoints.filter(
            (v): v is number[] => Array.isArray(v) && v.length >= 2 && v.every((n) => Number.isFinite(Number(n))),
          )
        : Array.isArray(o.defPoints)
          ? o.defPoints.filter(
              (v): v is number[] => Array.isArray(v) && v.length >= 2 && v.every((n) => Number.isFinite(Number(n))),
            )
          : undefined,
      dimLinePoint:
        Array.isArray(o.dimLinePoint) && o.dimLinePoint.length >= 2
          ? o.dimLinePoint.slice(0, 3)
          : undefined,
      dimRotation: typeof o.dimRotation === "number" && Number.isFinite(o.dimRotation) ? o.dimRotation : undefined,
      entityType: typeof o.dimEntityType === "string" ? o.dimEntityType : undefined,
      anchorSpecs: Array.isArray(o.anchorSpecs)
        ? o.anchorSpecs.filter(
            (v): v is { nodeId: string; kind: "line" | "arc" | "center"; param: number } =>
              !!v && typeof v === "object" &&
              typeof (v as { nodeId?: unknown }).nodeId === "string" &&
              ((v as { kind?: unknown }).kind === "line" ||
                (v as { kind?: unknown }).kind === "arc" ||
                (v as { kind?: unknown }).kind === "center") &&
              typeof (v as { param?: unknown }).param === "number",
          )
        : undefined,
      dimLineSpec:
        o.dimLineSpec && typeof o.dimLineSpec === "object"
          ? {
              along: Number((o.dimLineSpec as { along?: unknown }).along) || 0,
              normal: Number((o.dimLineSpec as { normal?: unknown }).normal) || 0,
            }
          : undefined,
      rotationDelta:
        typeof o.rotationDelta === "number" && Number.isFinite(o.rotationDelta) ? o.rotationDelta : undefined,
    } satisfies AnnotationGroup];
  });
}

function normalizePattern(raw: unknown): PatternInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const signature = typeof o.signature === "string" ? o.signature : "";
  if (!signature) return null;
  const normalizeNodes = (value: unknown): PatternNode[] =>
    Array.isArray(value)
      ? value.flatMap((n) => {
          if (!n || typeof n !== "object") return [];
          const no = n as Record<string, unknown>;
          const id = typeof no.id === "string" ? no.id : "";
          const length = Number(no.length);
          if (!id || !Number.isFinite(length)) return [];
          return [{
            id,
            length,
            type: typeof no.type === "string" ? no.type : "unknown",
            degree: typeof no.degree === "number" ? no.degree : 0,
            wlColor: typeof no.wlColor === "string" ? no.wlColor : "",
          } satisfies PatternNode];
        })
      : [];
  return {
    signature,
    nodes: normalizeNodes(o.nodes),
    annotatedSignature: typeof o.annotatedSignature === "string" ? o.annotatedSignature : null,
    annotatedNodes: normalizeNodes(o.annotatedNodes),
  };
}

function normalizeStoredPatterns(raw: unknown): StoredPattern[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p) => {
    if (!p || typeof p !== "object") return [];
    const o = p as Record<string, unknown>;
    const pat = normalizePattern(o);
    if (!pat) return [];
    const groups = Array.isArray(o.groups)
      ? o.groups.flatMap((g) => {
          if (!g || typeof g !== "object") return [];
          const go = g as Record<string, unknown>;
          const text = typeof go.text === "string" ? go.text.trim() : "";
          // 新记录只存拓扑+文字+公差，不存尺寸值；旧记录仍带 measurement（兼容）
          const measurement = Number(go.measurement);
          if (!text) return [];
          const upper = Number(go.toleranceUpper);
          const lower = Number(go.toleranceLower);
          return [{
            text,
            measurement: Number.isFinite(measurement) ? measurement : undefined,
            geometryIds: Array.isArray(go.geometryIds)
              ? go.geometryIds.filter((v): v is string => typeof v === "string")
              : [],
            kind: typeof go.kind === "string" && go.kind.length > 0 ? go.kind : undefined,
            hasTolerance:
              go.hasTolerance === true ||
              typeof go.toleranceText === "string" && go.toleranceText.trim().length > 0,
            toleranceText: typeof go.toleranceText === "string" ? go.toleranceText : "",
            toleranceUpper: Number.isFinite(upper) ? upper : undefined,
            toleranceLower: Number.isFinite(lower) ? lower : undefined,
            defPoints: Array.isArray(go.defPoints)
              ? go.defPoints.filter(
                  (v): v is number[] => Array.isArray(v) && v.length >= 2 && v.every((n) => Number.isFinite(Number(n))),
                )
              : undefined,
            dimLinePoint:
              Array.isArray(go.dimLinePoint) && go.dimLinePoint.length >= 2
                ? go.dimLinePoint.slice(0, 3)
                : undefined,
            dimRotation:
              typeof go.dimRotation === "number" && Number.isFinite(go.dimRotation) ? go.dimRotation : undefined,
            entityType: typeof go.entityType === "string" ? go.entityType : undefined,
            anchorSpecs: Array.isArray(go.anchorSpecs)
              ? go.anchorSpecs.filter(
                  (v): v is { nodeId: string; kind: "line" | "arc" | "center"; param: number } =>
                    !!v && typeof v === "object" &&
                    typeof (v as { nodeId?: unknown }).nodeId === "string" &&
                    ((v as { kind?: unknown }).kind === "line" ||
                      (v as { kind?: unknown }).kind === "arc" ||
                      (v as { kind?: unknown }).kind === "center") &&
                    typeof (v as { param?: unknown }).param === "number",
                )
              : undefined,
            dimLineSpec:
              go.dimLineSpec && typeof go.dimLineSpec === "object"
                ? {
                    along: Number((go.dimLineSpec as { along?: unknown }).along) || 0,
                    normal: Number((go.dimLineSpec as { normal?: unknown }).normal) || 0,
                  }
                : undefined,
            rotationDelta:
              typeof go.rotationDelta === "number" && Number.isFinite(go.rotationDelta) ? go.rotationDelta : undefined,
          } satisfies StoredGroup];
        })
      : [];
    const geometryPoints: Record<string, PatternGeometryPoint> = {};
    if (o.geometryPoints && typeof o.geometryPoints === "object") {
      for (const [key, value] of Object.entries(o.geometryPoints as Record<string, unknown>)) {
        if (!value || typeof value !== "object") continue;
        const gp = value as Record<string, unknown>;
        geometryPoints[key] = {
          start: Array.isArray(gp.start) ? gp.start.map(Number) : undefined,
          end: Array.isArray(gp.end) ? gp.end.map(Number) : undefined,
          center: Array.isArray(gp.center) ? gp.center.map(Number) : undefined,
          radius: typeof gp.radius === "number" ? gp.radius : undefined,
        };
      }
    }

    return [{
      signature: pat.signature,
      nodes: pat.nodes,
      groups,
      geometryPoints,
      updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
    } satisfies StoredPattern];
  });
}

function migrateLegacyRows(raw: unknown): LegacyAnnotation[] {
  if (!Array.isArray(raw)) return [];
  const map = new Map<string, LegacyAnnotation>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const text = typeof o.annotation === "string" ? o.annotation.trim() : "";
    const id = typeof o.id === "string" ? o.id : "";
    const length = Number(o.length);
    if (!text || !id || !Number.isFinite(length)) continue;
    const key = `${text}|${length.toFixed(6)}`;
    const existing = map.get(key) ?? {
      text,
      measurement: length,
      geometryIds: [],
      updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
    };
    if (!existing.geometryIds.includes(id)) existing.geometryIds.push(id);
    map.set(key, existing);
  }
  return [...map.values()];
}

function shortSignature(signature: string): string {
  const head = signature.length > 56 ? `${signature.slice(0, 56)}…` : signature;
  return head;
}

function typeLabel(type: string): string {
  return type === "line" ? "线段" : type === "arc" ? "圆弧" : type === "circle" ? "圆" : type;
}

/**
 * 估算当前图相对记录图案的缩放比 s：两组长度降序配对后取比值中位数（稳健，
 * 容忍少量无关线条）。同一拓扑不同尺寸时用于长度映射与标注数值缩放。
 */
function estimateLengthScale(recLens: number[], curLens: number[]): number {
  const r = [...recLens].sort((a, b) => b - a).filter((x) => x > 1e-9);
  const c = [...curLens].sort((a, b) => b - a).filter((x) => x > 1e-9);
  if (r.length === 0 || c.length === 0) return 1;
  const ratios: number[] = [];
  const n = Math.min(r.length, c.length);
  for (let k = 0; k < n; k++) ratios.push(c[k] / r[k]);
  ratios.sort((a, b) => a - b);
  const med = ratios[Math.floor(ratios.length / 2)] ?? 1;
  if (med <= 0) return 1;
  const within = ratios.filter((x) => Math.abs(x - med) / med < 0.02);
  if (within.length === 0) return med;
  return within.reduce((sum, x) => sum + x, 0) / within.length;
}

/**
 * 按长度把记录图案节点映射到当前图元（尺度自适应：按估计缩放比匹配）。
 * 同一逻辑供变换/锚点重算/回忆共用。
 */
function computeLengthIdMap(
  pattern: StoredPattern,
  items: GeometryItem[],
  tolerance: number,
): Map<string, string> {
  const scale = estimateLengthScale(
    pattern.nodes.map((n) => n.length),
    items.map((it) => it.length),
  );
  const idMap = new Map<string, string>();
  const usedNew = new Set<string>();
  for (const node of pattern.nodes) {
    if (!node.id) continue;
    let best: GeometryItem | null = null;
    for (const it of items) {
      if (usedNew.has(it.id)) continue;
      const delta = Math.abs(it.length - node.length * scale);
      if (delta > tolerance) continue;
      if (!best || delta < Math.abs(best.length - node.length * scale)) best = it;
    }
    if (best) {
      idMap.set(node.id, best.id);
      usedNew.add(best.id);
    }
  }
  return idMap;
}

/**
 * 由记录图案几何锚点 → 当前图元，推算相似变换（平移+旋转+缩放）：
 * 按长度把记录节点映射到当前图元，取两对锚点（基线取最远对）求解。
 * 用于把记录里的绝对定义点变换到当前坐标系（旧记录/显示回退用）。
 */
function computeSimilarityTransform(
  pattern: StoredPattern,
  items: GeometryItem[],
  tolerance: number,
): { apply: (p: number[]) => number[]; theta: number; idMap: Map<string, string> } | null {
  const idMap = computeLengthIdMap(pattern, items, tolerance);

  const pairs: { a: [number, number]; b: [number, number] }[] = [];
  for (const node of pattern.nodes) {
    const curId = idMap.get(node.id);
    if (!curId) continue;
    const gp = pattern.geometryPoints?.[node.id];
    const cur = items.find((it) => it.id === curId);
    if (!gp || !cur) continue;
    const aPt = gp.start ?? gp.center;
    const bPt = cur.start ?? cur.center;
    if (!aPt || aPt.length < 2 || !bPt || bPt.length < 2) continue;
    pairs.push({ a: [aPt[0], aPt[1]], b: [bPt[0], bPt[1]] });
  }
  if (pairs.length === 0) return null;

  const p0 = pairs[0];
  let far = p0;
  let farDist = -1;
  for (const pk of pairs) {
    const d = Math.hypot(pk.b[0] - p0.b[0], pk.b[1] - p0.b[1]);
    if (d > farDist) {
      farDist = d;
      far = pk;
    }
  }
  const v0x = far.a[0] - p0.a[0];
  const v0y = far.a[1] - p0.a[1];
  const v1x = far.b[0] - p0.b[0];
  const v1y = far.b[1] - p0.b[1];
  const len0 = Math.hypot(v0x, v0y);
  const len1 = Math.hypot(v1x, v1y);
  if (len0 < 1e-12 || len1 < 1e-12) return null;
  const s = len1 / len0;
  const theta = Math.atan2(v1y, v1x) - Math.atan2(v0y, v0x);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const tx = p0.b[0] - s * (cos * p0.a[0] - sin * p0.a[1]);
  const ty = p0.b[1] - s * (sin * p0.a[0] + cos * p0.a[1]);
  const apply = (p: number[]): number[] => [
    s * (cos * p[0] - sin * p[1]) + tx,
    s * (sin * p[0] + cos * p[1]) + ty,
    p.length > 2 ? p[2] : 0,
  ];
  return { apply, theta, idMap };
}

/**
 * 按"相对锚点描述"在当前图元上重算定义点坐标（与记录时的图纸坐标无关）：
 * line → 线段 start + t·(end-start)；arc → 圆心 + r·(cos θ, sin θ)；center → 圆心。
 */
function resolveAnchorsFromSpecs(
  specs: { nodeId: string; kind: "line" | "arc" | "center"; param: number }[] | undefined,
  idMap: Map<string, string>,
  items: GeometryItem[],
): number[][] | null {
  if (!specs || specs.length < 2) return null;
  const pts: number[][] = [];
  for (const spec of specs) {
    const curId = idMap.get(spec.nodeId);
    const it = curId ? items.find((x) => x.id === curId) : undefined;
    if (!it) return null;
    if (spec.kind === "line" && Array.isArray(it.start) && Array.isArray(it.end)) {
      const t = spec.param;
      pts.push([
        it.start[0] + t * (it.end[0] - it.start[0]),
        it.start[1] + t * (it.end[1] - it.start[1]),
        0,
      ]);
    } else if (spec.kind === "center" && Array.isArray(it.center)) {
      pts.push([it.center[0], it.center[1], 0]);
    } else if (spec.kind === "arc" && Array.isArray(it.center) && typeof it.radius === "number") {
      pts.push([
        it.center[0] + it.radius * Math.cos(spec.param),
        it.center[1] + it.radius * Math.sin(spec.param),
        0,
      ]);
    } else {
      return null;
    }
  }
  return pts.length >= 2 ? pts : null;
}

/** 按"尺寸线相对编码"在当前测量段上重算尺寸线位置点（随段长缩放、随方向旋转）。 */
function resolveDimLineFromSpecs(
  pts: number[][],
  spec: { along: number; normal: number } | undefined,
): number[] | null {
  if (!spec) return null;
  const p0 = pts[0];
  const p1 = pts[1];
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const len = Math.hypot(dx, dy) || 1e-9;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  return [
    p0[0] + ux * spec.along * len + nx * spec.normal * len,
    p0[1] + uy * spec.along * len + ny * spec.normal * len,
    0,
  ];
}

// ---------- 按几何重算数值（记录只存拓扑+文字+公差，尺寸值每次按当前几何算） ----------

/** 尺寸数值显示格式：最多 3 位小数，去尾零。 */
function formatDim(value: number): string {
  const r = Math.round(value * 1e3) / 1e3;
  return String(r);
}

/**
 * 重算标注文字：kind 前缀/后缀 + 当前数值；文字含多数字（如 "2×φ8"、"100±0.05"）
 * 视为自定义内容，保留原样。
 */
function recomputeText(kind: string | undefined, value: number, oldText?: string): string {
  const base = formatDim(value);
  const plain =
    kind === "radius" ? `R${base}` : kind === "diameter" ? `φ${base}` : kind === "angle" ? `${base}°` : base;
  if (!oldText) return plain;
  const m = /^([^\d]*)(\d+(?:\.\d+)?)(\D*)$/.exec(oldText.trim());
  if (!m) return oldText;
  return `${m[1]}${base}${m[3]}`;
}

function endpointsOf(item: GeometryItem): number[][] {
  const pts: number[][] = [];
  if (Array.isArray(item.start)) pts.push(item.start);
  if (Array.isArray(item.end)) pts.push(item.end);
  return pts;
}

/** 线段单位方向；非线段返回 null。 */
function lineDirection(item: GeometryItem): [number, number] | null {
  if (!Array.isArray(item.start) || !Array.isArray(item.end)) return null;
  const dx = item.end[0] - item.start[0];
  const dy = item.end[1] - item.start[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return null;
  return [dx / len, dy / len];
}

/** 两条平行线段的垂直间距；不平行返回 null。 */
function parallelLineDistance(a: GeometryItem, b: GeometryItem): number | null {
  const da = lineDirection(a);
  const db = lineDirection(b);
  if (!da || !db || !Array.isArray(a.start) || !Array.isArray(b.start)) return null;
  const dot = da[0] * db[0] + da[1] * db[1];
  if (Math.abs(dot) < 0.999) return null;
  const cross = (b.start[0] - a.start[0]) * da[1] - (b.start[1] - a.start[1]) * da[0];
  return Math.abs(cross);
}

/** 两条线段/圆弧端点之间的最远距离（距离类标注的兜底）。 */
function farthestEndpointDistance(a: GeometryItem, b: GeometryItem): number {
  const ptsA = endpointsOf(a);
  const ptsB = endpointsOf(b);
  let max = 0;
  for (const pa of ptsA) {
    for (const pb of ptsB) {
      const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      if (d > max) max = d;
    }
  }
  return max;
}

/** 两条线段的夹角（度，0..180）；非线段或零长返回 null。 */
function angleBetweenLines(a: GeometryItem, b: GeometryItem): number | null {
  const da = lineDirection(a);
  const db = lineDirection(b);
  if (!da || !db) return null;
  const dot = Math.max(-1, Math.min(1, da[0] * db[0] + da[1] * db[1]));
  return (Math.acos(dot) * 180) / Math.PI;
}

/**
 * 按 kind 从当前几何重算一组线条的尺寸数值：
 *  length → 单线长度；radius → 圆弧半径；diameter → 2×半径；
 *  distance → 两平行线间距（兜底端点最远距）；span → 共线组沿共同方向跨度；
 *  angle → 两线夹角；sum / 未知 → 长度求和（单线=自身长度）。
 */
function computeGroupMeasurement(items: GeometryItem[], ids: string[], kind?: string): number {
  const geos = ids
    .map((id) => items.find((it) => it.id === id))
    .filter((x): x is GeometryItem => Boolean(x));
  if (geos.length === 0) return 0;
  switch (kind) {
    case "radius":
      return typeof geos[0].radius === "number" ? geos[0].radius : geos[0].length;
    case "diameter":
      return typeof geos[0].radius === "number" ? 2 * geos[0].radius : geos[0].length;
    case "distance": {
      const [a, b] = geos;
      if (a && b) {
        const d = parallelLineDistance(a, b);
        if (d != null) return d;
        return farthestEndpointDistance(a, b);
      }
      return geos.reduce((s, g) => s + g.length, 0);
    }
    case "span": {
      const lines = geos.filter((g) => g.type === "line");
      const dir = lines.length > 0 ? lineDirection(lines[0]) : null;
      if (lines.length >= 2 && dir) {
        const [ux, uy] = dir;
        let minT = Infinity;
        let maxT = -Infinity;
        for (const g of lines) {
          for (const p of endpointsOf(g)) {
            const t = p[0] * ux + p[1] * uy;
            if (t < minT) minT = t;
            if (t > maxT) maxT = t;
          }
        }
        if (Number.isFinite(minT)) return maxT - minT;
      }
      return geos.reduce((s, g) => s + g.length, 0);
    }
    case "angle": {
      const [a, b] = geos;
      const ang = a && b ? angleBetweenLines(a, b) : null;
      return ang ?? 0;
    }
    default:
      // length / sum / 旧记录（无 kind）：长度求和
      return geos.reduce((s, g) => s + g.length, 0);
  }
}

/** 解析公差输入：±x → 对称（upper=x, lower=-x）；+上/-下（或 ^ 分隔）→ 双边；其他按原文。 */
function parseToleranceText(input: string): {
  hasTolerance: boolean;
  toleranceText: string;
  upper?: number;
  lower?: number;
} {
  const s = input.trim();
  if (!s) return { hasTolerance: false, toleranceText: "" };
  const sym = /^±([+-]?\d+(?:\.\d+)?)$/.exec(s);
  if (sym) {
    const v = Number(sym[1]);
    return { hasTolerance: true, toleranceText: s, upper: v, lower: -v };
  }
  const asym = /^([+-]?\d+(?:\.\d+)?)\s*[/^]\s*([+-]?\d+(?:\.\d+)?)$/.exec(s);
  if (asym) {
    const up = Number(asym[1]);
    const lo = Number(asym[2]);
    return { hasTolerance: true, toleranceText: s, upper: up, lower: lo };
  }
  return { hasTolerance: true, toleranceText: s };
}

/**
 * 一组标注的数值：新记录按 kind 从当前几何重算；旧记录（无 kind、带存库值）沿用
 * 存库测量值 × 缩放比（v4 行为），保证老图案应用结果不变。
 */
function groupTargetValue(
  items: GeometryItem[],
  g: { kind?: string; measurement?: number },
  geometryIds: string[],
  scale: number,
): number {
  if (g.kind) return computeGroupMeasurement(items, geometryIds, g.kind);
  if (typeof g.measurement === "number") return g.measurement * scale;
  return computeGroupMeasurement(items, geometryIds, undefined);
}

export default function CadAnnotationPage() {
  const [patterns, setPatterns] = useState<StoredPattern[]>([]);
  const [legacy, setLegacy] = useState<LegacyAnnotation[]>([]);
  const [currentItems, setCurrentItems] = useState<GeometryItem[]>([]);
  const [currentAnnotations, setCurrentAnnotations] = useState<AnnotationGroup[]>([]);
  const [currentPattern, setCurrentPattern] = useState<PatternInfo | null>(null);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [matchedPattern, setMatchedPattern] = useState<StoredPattern | null>(null);
  const [query, setQuery] = useState("");
  const [tolerance, setTolerance] = useState("0.2");
  const [hint, setHint] = useState("尚未读取 AutoCAD 当前选集");
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<CadCommandBridgeResult | null>(null);

  const patternsRef = useRef<StoredPattern[]>([]);
  useEffect(() => {
    patternsRef.current = patterns;
  }, [patterns]);

  // 镜像当前读取状态，供"记录"在自动读取后同步取到最新数据
  const currentPatternRef = useRef<PatternInfo | null>(null);
  useEffect(() => {
    currentPatternRef.current = currentPattern;
  }, [currentPattern]);
  const currentItemsRef = useRef<GeometryItem[]>([]);
  useEffect(() => {
    currentItemsRef.current = currentItems;
  }, [currentItems]);
  const currentAnnotationsRef = useRef<AnnotationGroup[]>([]);
  useEffect(() => {
    currentAnnotationsRef.current = currentAnnotations;
  }, [currentAnnotations]);

  // 载入缓存 + 迁移旧版（cad-geometry-annotations-v1）
  useEffect(() => {
    void (async () => {
      const raw = await readAppCache(CACHE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { patterns?: unknown; legacy?: unknown };
          setPatterns(normalizeStoredPatterns(parsed.patterns));
          const legacyParsed = Array.isArray(parsed.legacy)
            ? parsed.legacy.flatMap((l) => {
                if (!l || typeof l !== "object") return [];
                const o = l as Record<string, unknown>;
                const text = typeof o.text === "string" ? o.text.trim() : "";
                const measurement = Number(o.measurement);
                if (!text || !Number.isFinite(measurement)) return [];
                return [{
                  text,
                  measurement,
                  geometryIds: Array.isArray(o.geometryIds)
                    ? o.geometryIds.filter((v): v is string => typeof v === "string")
                    : [],
                  updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
                } satisfies LegacyAnnotation];
              })
            : [];
          setLegacy(legacyParsed);
        } catch {
          /* 缓存损坏则忽略 */
        }
      }

      const old = await readAppCache(LEGACY_CACHE_KEY);
      if (old) {
        try {
          const migrated = migrateLegacyRows(JSON.parse(old));
          if (migrated.length > 0) {
            setLegacy((prev) => {
              const merged = [...prev];
              for (const m of migrated) {
                const idx = merged.findIndex(
                  (l) => l.text === m.text && l.measurement === m.measurement,
                );
                if (idx >= 0) {
                  merged[idx] = {
                    ...merged[idx],
                    geometryIds: Array.from(new Set([...merged[idx].geometryIds, ...m.geometryIds])),
                  };
                } else {
                  merged.push(m);
                }
              }
              return merged;
            });
          }
        } catch {
          /* 忽略 */
        }
        await removeAppCache(LEGACY_CACHE_KEY);
      }
    })();
  }, []);

  useEffect(() => {
    void writeAppCache(CACHE_KEY, JSON.stringify({ patterns, legacy }));
  }, [patterns, legacy]);

  const matchTolerance = useMemo(() => Math.max(0, Number(tolerance) || 0.2), [tolerance]);

  /**
   * 把已记录图案的标注套用到当前读取结果：
   * 按长度把存库线条 handle 映射到当前图元，然后按记录复原每个标注的
   * 文字、公差与对应线条；当前没有对应尺寸的组以"图案回忆"形式补出。
   */
  const applyRecordedPattern = useCallback((
    found: StoredPattern,
    items: GeometryItem[],
    annotations: AnnotationGroup[],
    matchTol: number,
  ): { groups: AnnotationGroup[]; recalledCount: number } => {
    const idMap = computeLengthIdMap(found, items, matchTol);
    // 旧记录（无 kind）数值沿用存库值×缩放比，新记录按 kind 重算
    const scale = estimateLengthScale(
      found.nodes.map((n) => n.length),
      items.map((it) => it.length),
    );

    const groups: AnnotationGroup[] = annotations.map((a) => ({ ...a }));
    const usedDims = new Set<string>();
    let recalledCount = 0;
    for (const g of found.groups) {
      const newIds = g.geometryIds
        .map((id) => idMap.get(id))
        .filter((x): x is string => Boolean(x));
      if (newIds.length === 0) continue;
      // 记录不存尺寸值：按 kind 从当前几何重算（长度/间距/半径/角度/总长…）
      const target = groupTargetValue(items, g, newIds, scale);
      const dim = groups.find(
        (a) => !usedDims.has(a.id) && Math.abs(a.measurement - target) <= matchTol,
      );
      if (dim) {
        usedDims.add(dim.id);
        // 识别只为应用铺路：只套对应线条，不覆盖当前尺寸的文字/公差
        dim.geometryIds = newIds;
      } else {
        groups.push({
          id: `recall:${g.text}:${groups.length}`,
          text: recomputeText(g.kind, target, g.text),
          measurement: target,
          geometryIds: newIds,
          source: "recalled",
          kind: g.kind,
          hasTolerance: g.hasTolerance,
          toleranceText: g.toleranceText,
          toleranceUpper: g.toleranceUpper,
          toleranceLower: g.toleranceLower,
          defPoints: g.defPoints,
          dimLinePoint: g.dimLinePoint,
          dimRotation: g.dimRotation,
          entityType: g.entityType,
          anchorSpecs: g.anchorSpecs,
          dimLineSpec: g.dimLineSpec,
          rotationDelta: g.rotationDelta,
        });
        recalledCount += 1;
      }
    }
    return { groups, recalledCount };
  }, []);

  /**
   * 由记录图案几何锚点 → 当前图元，推算相似变换（平移+旋转+缩放），
   * 把记录里的定义点/尺寸线位置点变换到当前坐标系，用于在 CAD 里创建标注。
   */
  const applyToCad = useCallback(async () => {
    if (!currentPattern || currentItems.length === 0) {
      setHint("请先读取当前选中几何（识别当前选择）");
      return;
    }
    const found =
      matchedPattern ??
      patternsRef.current.find((p) => p.signature === currentPattern.signature) ??
      null;
    if (!found) {
      setHint("没有与当前拓扑匹配的已记录图案");
      return;
    }

    const idMap = computeLengthIdMap(found, currentItems, matchTolerance);
    // 记录只存拓扑+文字+公差：数值按 kind 从当前几何重算，不再用记录里的尺寸值乘缩放比；
    // 旧记录（无 kind、带存库值）仍按 v4 行为（存库值×缩放比）兜底
    const scale = estimateLengthScale(
      found.nodes.map((n) => n.length),
      currentItems.map((it) => it.length),
    );
    // 相似变换仅在旧记录（无相对锚点）回退时使用
    const tfRes = computeSimilarityTransform(found, currentItems, matchTolerance);

    // 需要创建的组：记录里"当前没有对应尺寸"的组（回忆组）——
    // 按长度映射后，若当前存在测量值≈重算值的尺寸则视为已存在，跳过创建
    const toCreate: {
      text: string;
      measurement: number;
      hasTolerance: boolean;
      toleranceText?: string;
      toleranceUpper?: number;
      toleranceLower?: number;
      entityType: string;
      defPoints: number[][];
      dimLinePoint: number[] | null;
      dimRotation: number | null;
    }[] = [];
    for (const g of found.groups) {
      const newIds = g.geometryIds
        .map((id) => idMap.get(id))
        .filter((x): x is string => Boolean(x));
      if (newIds.length === 0) continue;
      const target = groupTargetValue(currentItems, g, newIds, scale);
      // 仅当当前图面已有真实尺寸（本次尺寸，含折叠了已有标注的推导组）时才跳过创建；
      // 几何推导候选不在图面上，应用时应创建为真实标注
      const existing = currentAnnotations.some(
        (a) => a.source === "dimension" && Math.abs(a.measurement - target) <= matchTolerance,
      );
      if (existing) continue;

      // 优先按相对锚点在当前图元上重算坐标（与记录坐标无关，随平移/旋转/缩放自适应）；
      // 旧记录（无 anchorSpecs）回退为绝对坐标 + 相似变换
      let defPoints: number[][] | null = null;
      let dimLinePoint: number[] | null = null;
      let dimRotation: number | null = null;
      const resolved = resolveAnchorsFromSpecs(g.anchorSpecs, idMap, currentItems);
      if (resolved) {
        defPoints = resolved;
        dimLinePoint = resolveDimLineFromSpecs(resolved, g.dimLineSpec);
        if (typeof g.rotationDelta === "number") {
          const spanAng = Math.atan2(resolved[1][1] - resolved[0][1], resolved[1][0] - resolved[0][0]);
          dimRotation = g.rotationDelta + spanAng;
        }
      } else if (g.defPoints && g.defPoints.length >= 2 && tfRes) {
        defPoints = g.defPoints.map((p) => tfRes.apply(p));
        dimLinePoint = g.dimLinePoint ? tfRes.apply(g.dimLinePoint) : null;
        dimRotation = typeof g.dimRotation === "number" ? g.dimRotation + tfRes.theta : null;
      }
      if (!defPoints) continue;

      toCreate.push({
        text: recomputeText(g.kind, target, g.text),
        measurement: target,
        hasTolerance: g.hasTolerance === true,
        toleranceText: g.toleranceText,
        toleranceUpper: g.toleranceUpper,
        toleranceLower: g.toleranceLower,
        entityType: g.entityType ?? "",
        defPoints,
        dimLinePoint,
        dimRotation,
      });
    }
    if (toCreate.length === 0) {
      setHint("没有需要创建的标注（当前尺寸都已存在，或记录缺定义点）");
      return;
    }

    setBusy(true);
    try {
      const result = await cadBridgeRequest(
        {
          action: "execute_command",
          commandName: "apply_pattern_annotations",
          // 参数经 documentPath 携带（当前 loader 未重建时也能用）
          documentPath: JSON.stringify({ groups: toCreate }),
        },
        { userInitiated: true },
      );
      setLastResult(result);
      setHint(result.success ? result.message : `创建失败：${result.message}`);
    } catch (error) {
      setHint(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [currentPattern, currentItems, currentAnnotations, matchedPattern, matchTolerance]);

  const readCurrent = useCallback(async () => {
    if (!isCadBridgeAvailable()) {
      setHint("未连接 AutoCAD 桥，请启动 AutoCAD 并加载 cad_plugin");
      return;
    }

    setBusy(true);
    try {
      const result = await cadBridgeRequest({ action: GEOMETRY_ACTION }, { userInitiated: true });
      setLastResult(result);
      const { items, annotations, pattern } = parsePayload(result.output ?? result.message);
      // 记录按钮可能会在本次读取结束后立即继续执行；React state/effect 此时
      // 还未必已经完成提交，所以同步更新 refs，避免记录流程读到旧快照。
      currentItemsRef.current = items;
      currentAnnotationsRef.current = annotations;
      currentPatternRef.current = pattern;
      setCurrentItems(items);
      setCurrentAnnotations(annotations);
      setCurrentPattern(pattern);
      setSelectedAnnotationId(null);

      if (!result.success) {
        setMatchedPattern(null);
        setHint(result.message);
        return;
      }

      if (!pattern || items.length === 0) {
        setMatchedPattern(null);
        setHint(`已读取 ${items.length} 个几何、${annotations.length} 个标注（没有可拓扑的线条图案）`);
        return;
      }

      // 先按全图签名匹配，再按"有标注子图"签名匹配（记录只存有标注线条集合）
      let found =
        patternsRef.current.find((p) => p.signature === pattern.signature) ??
        (pattern.annotatedSignature
          ? patternsRef.current.find((p) => p.signature === pattern.annotatedSignature) ?? null
          : null) ??
        null;
      let matchedByLength = false;
      if (!found && annotations.length === 0 && patternsRef.current.length > 0) {
        // 无标注（多半是为"应用"而识别）：按"有标注线条"长度子集兜底匹配——
        // 记录里标注组引用的线条必须在场（可多选无关线），其余线条缺失不影响命中
        let best: StoredPattern | null = null;
        let bestCount = 0;
        for (const p of patternsRef.current) {
          if (p.nodes.length === 0) continue;
          // 有标注的线条 = 各标注组引用的图元；纯几何记录则用全部节点
          const essentialIds = new Set<string>();
          for (const g of p.groups) {
            for (const id of g.geometryIds) essentialIds.add(id);
          }
          const essentialNodes =
            p.groups.length > 0
              ? p.nodes.filter((n) => essentialIds.has(n.id))
              : p.nodes;
          if (essentialNodes.length === 0) continue;
          const used = new Set<string>();
          let hits = 0;
          for (const node of essentialNodes) {
            let ok = false;
            for (const it of items) {
              if (used.has(it.id)) continue;
              if (Math.abs(it.length - node.length) <= matchTolerance) {
                used.add(it.id);
                ok = true;
                break;
              }
            }
            if (ok) hits++;
          }
          if (hits === essentialNodes.length && hits > bestCount) {
            best = p;
            bestCount = hits;
          }
        }
        if (best) {
          found = best;
          matchedByLength = true;
        }
      }
      if (found) {
        // 识别到已记录图案：套用记录（配对线条；无当前尺寸时补"回忆组"供应用创建）
        const { groups, recalledCount } = applyRecordedPattern(found, items, annotations, matchTolerance);
        // 显示变换：把回忆组的定义点从记录坐标变换到当前坐标系，
        // 否则锚点/尺寸线会画在记录时的原位置
        let displayTf: ((p: number[]) => number[]) | null = null;
        let displayTheta = 0;
        if (found.geometryPoints) {
          const tfRes = computeSimilarityTransform(found, items, matchTolerance);
          if (tfRes) {
            displayTf = tfRes.apply;
            displayTheta = tfRes.theta;
          }
        }
        // 回忆组数值按 kind 从当前几何重算（记录不存尺寸值；公差不重算）
        const recallScale = estimateLengthScale(
          found.nodes.map((n) => n.length),
          items.map((it) => it.length),
        );
        const displayGroups = groups.map((g) => {
          const base = { ...g };
          if (g.source === "recalled") {
            const value = groupTargetValue(items, g, g.geometryIds, recallScale);
            base.measurement = value;
            base.text = recomputeText(g.kind, value, g.text);
          }
          if (!displayTf || !g.defPoints) {
            // 无变换可用：清掉原坐标，可视化回退到按当前图元画
            return { ...base, defPoints: undefined, dimLinePoint: undefined, dimRotation: undefined };
          }
          return {
            ...base,
            defPoints: g.defPoints.map((p) => displayTf(p)),
            dimLinePoint: g.dimLinePoint ? displayTf(g.dimLinePoint) : undefined,
            dimRotation: typeof g.dimRotation === "number" ? g.dimRotation + displayTheta : undefined,
          };
        });
        currentAnnotationsRef.current = displayGroups;
        setCurrentAnnotations(displayGroups);
        setMatchedPattern(found);
        const pairing = groups
          .map((g) => `${g.text}→${g.geometryIds.length > 0 ? g.geometryIds.join("+") : "（未关联）"}`)
          .join("；");
        setHint(
          matchedByLength
            ? `按线条长度识别到已记录图案（当前选择含记录的 ${found.nodes.length} 个线条，可能多选了无关线条）。配对：${pairing}。点“应用识别图案”可在 CAD 创建标注`
            : `识别到已记录图案（${found.groups.length} 组标注配对；本次 ${annotations.length} 个标注、回忆 ${recalledCount} 个）。配对：${pairing}。点“应用识别图案”可在 CAD 创建回忆组标注`,
        );
      } else {
        setMatchedPattern(null);
        const annCount = pattern.annotatedNodes?.length ?? items.length;
        const annSig = pattern.annotatedSignature ?? pattern.signature;
        if (annotations.length === 0) {
          setHint(
            `已读取 ${items.length} 个几何、0 个标注，未匹配到已记录图案。若要“应用识别图案”：请选中与已记录一致的线条（记录的有标注子集线条数见下方“已保存拓扑图案”，可多选但不能少选），再点识别；若要“记录”新图案：请同时选中线条和对应尺寸标注`,
          );
        } else {
          setHint(
            `新图案（${items.length} 个线条，其中 ${annCount} 个有标注，签名 ${shortSignature(annSig)}）：请核对标注↔线条配对后点击“记录当前图案”`,
          );
        }
      }
    } catch (error) {
      setHint(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [matchTolerance, applyRecordedPattern]);

  const updateGroupGeometry = useCallback((id: string, value: string) => {
    const ids = value
      .split(/[,，;；\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    setCurrentAnnotations((prev) =>
      prev.map((a) => (a.id === id ? { ...a, geometryIds: ids } : a)),
    );
  }, []);

  /** 编辑标注文字（自定义文字/含公差文字时保留原样，纯数值会在应用/回忆时按几何重算）。 */
  const updateGroupText = useCallback((id: string, value: string) => {
    setCurrentAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, text: value } : a)));
  }, []);

  /** 编辑公差：±x → 对称；+上/-下 → 双边；其他按原文记录（应用时经 COM 写入 CAD）。 */
  const updateGroupTolerance = useCallback((id: string, raw: string) => {
    const tol = parseToleranceText(raw);
    setCurrentAnnotations((prev) =>
      prev.map((a) =>
        a.id === id
          ? {
              ...a,
              hasTolerance: tol.hasTolerance,
              toleranceText: tol.toleranceText,
              toleranceUpper: tol.upper,
              toleranceLower: tol.lower,
            }
          : a,
      ),
    );
  }, []);

  /** 移除当前读取结果里的一行（几何推导组可修剪后再记录）。 */
  const removeGroup = useCallback((id: string) => {
    setCurrentAnnotations((prev) => prev.filter((a) => a.id !== id));
  }, []);

  /** 删除一条已保存图案记录（按签名）。 */
  const removePattern = useCallback((signature: string) => {
    setPatterns((prev) => prev.filter((p) => p.signature !== signature));
    setHint(`已删除图案记录（签名 ${shortSignature(signature)}）`);
  }, []);

  /** 删除一条旧版（未拓扑）记录。 */
  const removeLegacy = useCallback((index: number) => {
    setLegacy((prev) => prev.filter((_, i) => i !== index));
    setHint("已删除旧记录");
  }, []);

  const recordCurrent = useCallback(async () => {
    console.info("[cad-geometry] recordCurrent clicked", {
      hasPattern: Boolean(currentPatternRef.current),
      itemCount: currentItemsRef.current.length,
      annotationCount: currentAnnotationsRef.current.length,
    });
    if (!currentPatternRef.current || currentItemsRef.current.length === 0) {
      // 尚无读取数据：先自动读取当前选中（同时刷新表格）
      await readCurrent();
    }
    const pattern = currentPatternRef.current;
    const items = currentItemsRef.current;
    const annotations = currentAnnotationsRef.current;
    if (!pattern || items.length === 0) {
      console.warn("[cad-geometry] recordCurrent aborted: no topology", {
        hasPattern: Boolean(pattern),
        itemCount: items.length,
        annotationCount: annotations.length,
      });
      setHint(
        "未能读取到拓扑图案：请先在 AutoCAD 中选中线条/圆弧（和尺寸标注），再点一次“记录当前图案”或先点“识别当前选择”",
      );
      return;
    }

    // 没标的不用记录：只保留图纸真实标注对应的组（本次尺寸 / 继承了标注的推导组），
    // 纯几何推导候选一律不记录（即使手动编辑过）
    const derivedSkipped = annotations.filter((a) => a.source === "derived").length;
    const groups: StoredGroup[] = annotations
      .filter(
        (a) =>
          a.source === "dimension" &&
          a.text.trim().length > 0 &&
          a.geometryIds.length > 0,
      )
      .map((a) => ({
        text: a.text.trim(),
        // 记录拓扑+文字+公差，不存尺寸值：应用时按 kind 从当前几何重算
        geometryIds: [...a.geometryIds],
        kind: a.kind,
        hasTolerance: a.hasTolerance,
        toleranceText: a.toleranceText,
        toleranceUpper: a.toleranceUpper,
        toleranceLower: a.toleranceLower,
        defPoints: a.defPoints ? a.defPoints.map((dp) => [...dp]) : undefined,
        dimLinePoint: a.dimLinePoint ? [...a.dimLinePoint] : undefined,
        dimRotation: a.dimRotation,
        entityType: a.entityType,
        anchorSpecs: a.anchorSpecs ? a.anchorSpecs.map((s) => ({ ...s })) : undefined,
        dimLineSpec: a.dimLineSpec ? { ...a.dimLineSpec } : undefined,
        rotationDelta: a.rotationDelta,
      }));

    if (groups.length === 0) {
      console.warn("[cad-geometry] recordCurrent aborted: no real dimensions", {
        annotationCount: annotations.length,
        derivedSkipped,
      });
      setHint(
        derivedSkipped > 0
          ? `本次选择没有真实标注（${derivedSkipped} 个几何推导候选不记录）：请选中带尺寸标注的线条后再记录`
          : "本次选择没有尺寸标注，无需记录：请先选中带尺寸标注的线条/圆弧",
      );
      return;
    }

    // 记录各图元的几何锚点（原图坐标），供"应用识别图案"把记录定义点变换到当前图形
    const geometryPoints: Record<string, PatternGeometryPoint> = {};
    for (const it of items) {
      const gp: PatternGeometryPoint = {};
      if (Array.isArray(it.start)) gp.start = [...it.start];
      if (Array.isArray(it.end)) gp.end = [...it.end];
      if (Array.isArray(it.center)) gp.center = [...it.center];
      if (typeof it.radius === "number") gp.radius = it.radius;
      geometryPoints[it.id] = gp;
    }

    // 记录"有标注的线条集合"：用子图签名/节点，冗余未标注线条不进图案
    const recordSignature = pattern.annotatedSignature || pattern.signature;
    const recordNodes =
      pattern.annotatedNodes && pattern.annotatedNodes.length > 0
        ? pattern.annotatedNodes
        : pattern.nodes;

    const now = Date.now();
    setPatterns((prev) => {
      const rest = prev.filter((p) => p.signature !== recordSignature);
      return [
        ...rest,
        {
          signature: recordSignature,
          nodes: recordNodes,
          groups,
          geometryPoints,
          updatedAt: now,
        },
      ];
    });
    setMatchedPattern({
      signature: recordSignature,
      nodes: recordNodes,
      groups,
      geometryPoints,
      updatedAt: now,
    });
    const skipNote = derivedSkipped > 0 ? `，跳过 ${derivedSkipped} 个几何推导候选` : "";
    setHint(
      `已记录图案（${groups.length} 组标注配对、${recordNodes.length} 个有标注线条${skipNote}，签名 ${shortSignature(recordSignature)}）`,
    );
    console.info("[cad-geometry] pattern recorded", {
      signature: recordSignature,
      groupCount: groups.length,
      nodeCount: recordNodes.length,
    });
  }, [readCurrent]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return patterns.filter((p) => {
      if (!q) return true;
      return p.groups.some(
        (g) => g.text.toLowerCase().includes(q) || p.signature.toLowerCase().includes(q),
      );
    });
  }, [query, patterns]);

  return (
    <div className="workflow-shell">
      <h2>CAD 几何标注</h2>
      <p className="toolbar-muted" style={{ fontSize: 12 }}>
        界面版本 v5：靠几何推导尺寸识别、记录只存拓扑+文字+公差、数值按当前几何重算、公差可编辑并随标注创建
      </p>
      <p className="toolbar-muted">
        在 AutoCAD 中预选线条、圆弧和<b>对应尺寸标注</b>，再点击读取。<b>靠几何自身识别</b>：
        读取时自动从几何推导候选尺寸（线长 / 半径 / 直径 / 平行间距 / 跨度 / 夹角 / 折线总长）供预览，
        图纸真实标注的文字与公差自动继承到对应推导组。一个标注可对应一个或多个线条；
        整组线条按<b>拓扑签名</b>记录为图案（记录只存拓扑+文字+公差，不存尺寸值；<b>没标的不用记录</b>——
        只有图纸真实标注对应的组才写入记录，几何推导候选不记录），
        下次遇到相同拓扑自动识别并按当前几何重算数值，可在 CAD 创建带公差的真实标注。
      </p>
      <p className="toolbar-muted" style={{ fontSize: 12 }}>
        当前请求目标：<code>{describeCadBridgeTarget()}</code>
      </p>
      <div className="toolbar-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={recordCurrent}
          title="记录当前图案：只记录图纸真实标注对应的组（没标的不用记录，几何推导候选自动剔除）"
        >
          记录当前图案
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void readCurrent()}
          title="读取并识别当前选中：命中已记录图案时显示标注↔线条配对并复原"
        >
          识别当前选择
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy || !currentPattern || currentAnnotations.length === 0}
          onClick={() => void applyToCad()}
          title="把识别出的图案回忆组在 CAD 里创建为真实尺寸标注（文字+公差）"
        >
          应用识别图案（CAD创建标注）
        </button>
        <label className="toolbar-muted">
          匹配容差
          <input
            className="workflow-input"
            style={{ width: 70, marginLeft: 6 }}
            type="number"
            min="0"
            step="0.05"
            value={tolerance}
            onChange={(e) => setTolerance(e.target.value)}
          />
        </label>
      </div>
      <p className="toolbar-muted" style={{ margin: "10px 0" }}>{hint}</p>

      {matchedPattern ? (
        <p className="toolbar-muted" style={{ margin: "4px 0 10px" }}>
          <span className="btn btn--primary" style={{ padding: "2px 8px", fontSize: 12 }}>
            已识别图案
          </span>{" "}
          {matchedPattern.groups.length} 组存库标注配对，签名{" "}
          <code>{shortSignature(matchedPattern.signature)}</code>
        </p>
      ) : null}

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div className="workflow-table-wrap" style={{ maxHeight: 360, overflow: "auto", flex: "1 1 430px", minWidth: 340 }}>
          <table className="workflow-table">
            <thead>
              <tr>
                <th>状态</th>
                <th>标注（可编辑）</th>
                <th>测量值</th>
                <th>公差（可编辑）</th>
                <th>对应线条（1..n，可编辑）</th>
                <th>来源</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {currentAnnotations.map((a) => {
                const selected = a.id === selectedAnnotationId;
                return (
                  <tr
                    key={a.id}
                    onClick={() => setSelectedAnnotationId(selected ? null : a.id)}
                    style={{
                      cursor: a.geometryIds.length > 0 ? "pointer" : "default",
                      background: selected ? "rgba(31,111,181,0.10)" : undefined,
                    }}
                  >
                    <td>
                      {matchedPattern
                        ? "已识别"
                        : a.geometryIds.length > 0
                          ? "已关联"
                          : "未关联"}
                      {a.kind ? (
                        <span
                          className="toolbar-muted"
                          style={{ marginLeft: 4, fontSize: 11 }}
                          title={`按几何推导：${a.kind}（应用时按当前几何重算数值）`}
                        >
                          {KIND_LABEL[a.kind] ?? a.kind}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <input
                        className="workflow-input"
                        style={{ width: 90 }}
                        value={a.text}
                        onChange={(e) => updateGroupText(a.id, e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </td>
                    <td>{a.measurement.toFixed(3)}</td>
                    <td>
                      <input
                        className="workflow-input"
                        style={{ width: 110 }}
                        value={a.hasTolerance ? a.toleranceText || "±" : ""}
                        placeholder="如 ±0.05 / +0.1/-0.2"
                        onChange={(e) => updateGroupTolerance(a.id, e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </td>
                    <td>
                      <input
                        className="workflow-input"
                        style={{ width: 220 }}
                        value={a.geometryIds.join(", ")}
                        placeholder="线条 handle，逗号分隔"
                        onChange={(e) => updateGroupGeometry(a.id, e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </td>
                    <td>
                      {a.source === "recalled"
                        ? "图案回忆"
                        : a.source === "derived"
                          ? "几何推导（不记录）"
                          : "本次尺寸"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeGroup(a.id);
                        }}
                        title="从本次读取结果移除（不影响 AutoCAD，修剪推导组后再记录）"
                      >
                        移除
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {currentAnnotations.length === 0 ? (
            <p className="toolbar-muted" style={{ padding: 12 }}>
              请在 AutoCAD 中预选线条/圆弧和尺寸标注后点击"识别当前选择"。
            </p>
          ) : null}
        </div>

        <CadGeometryVisualizer
          items={currentItems}
          annotations={currentAnnotations}
          selectedId={selectedAnnotationId}
          onSelect={setSelectedAnnotationId}
        />
      </div>

      {currentItems.length > 0 ? (
        <details style={{ marginTop: 12 }}>
          <summary>本次线条明细（{currentItems.length}）</summary>
          <div className="workflow-table-wrap" style={{ maxHeight: 200, overflow: "auto", marginTop: 8 }}>
            <table className="workflow-table">
              <thead>
                <tr><th>图元</th><th>长度</th><th>端点连接度</th><th>关联标注</th></tr>
              </thead>
              <tbody>
                {currentItems.map((it) => (
                  <tr key={it.id}>
                    <td>{typeLabel(it.type)} <code>{it.id}</code></td>
                    <td>{it.length.toFixed(3)} mm</td>
                    <td>{currentPattern?.nodes.find((n) => n.id === it.id)?.degree ?? "—"}</td>
                    <td>
                      {it.annotations && it.annotations.length > 0
                        ? it.annotations.map((a) =>
                            `${a.text}${a.hasTolerance ? `（${a.toleranceText || "±"}）` : ""}`,
                          ).join("；")
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}

      {lastResult ? (
        <details style={{ marginTop: 12 }}>
          <summary>查看最近一次 CAD 桥返回</summary>
          <pre style={{ maxHeight: 220, overflow: "auto", whiteSpace: "pre-wrap" }}>{JSON.stringify(lastResult, null, 2)}</pre>
        </details>
      ) : null}

      <div style={{ marginTop: 16 }}>
        <div className="toolbar-row" style={{ justifyContent: "space-between" }}>
          <strong>已保存拓扑图案（{patterns.length}）</strong>
          <input
            className="workflow-input"
            style={{ width: 230 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="筛选标注/签名…"
          />
        </div>
        <div className="workflow-table-wrap" style={{ maxHeight: 260, overflow: "auto", marginTop: 8 }}>
          <table className="workflow-table">
            <thead>
              <tr><th>图案（线条数）</th><th>标注配对</th><th>更新时间</th><th>操作</th></tr>
            </thead>
            <tbody>
              {matches.map((p) => (
                <tr key={p.signature}>
                  <td>
                    <code>{shortSignature(p.signature)}</code>
                    <span className="toolbar-muted">（{p.nodes.length} 线条）</span>
                  </td>
                  <td>
                    {p.groups.map((g) =>
                      `${g.text}${g.hasTolerance ? `（${g.toleranceText || "±"}）` : ""}→${g.geometryIds.length}线`,
                    ).join("；") || "—"}
                  </td>
                  <td>{new Date(p.updatedAt).toLocaleString()}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => removePattern(p.signature)}
                      title="删除这条图案记录"
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
              {legacy.map((l, i) => (
                <tr key={`legacy-${i}`}>
                  <td><span className="toolbar-muted">旧记录（未拓扑）</span></td>
                  <td>{l.text} → {l.geometryIds.join(", ")}</td>
                  <td>{new Date(l.updatedAt).toLocaleString()}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => removeLegacy(i)}
                      title="删除这条旧记录"
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
              {matches.length === 0 && legacy.length === 0 ? (
                <tr>
                  <td colSpan={4} className="toolbar-muted">
                    还没有记录：读取选集后点击“记录当前图案”
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
