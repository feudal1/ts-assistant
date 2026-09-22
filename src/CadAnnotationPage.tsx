import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readAppCache, writeAppCache, removeAppCache } from "./appLocalCache";
import { onDocChanged } from "./docBus";
import { mergeWriteIdList, setListBaseline } from "./sharedListWrite";
import {
  describeCadBridgeTarget,
  isCadBridgeAvailable,
  cadBridgeRequest,
} from "./cadMcpClient";
import type { CadCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi } from "./electronApi";
import CadGeometryVisualizer from "./CadGeometryVisualizer";

export type GeometryItem = {
  id: string;
  type: "line" | "arc" | string;
  length: number;
  /** 当前拓扑节点特征；用于尺寸变化后仍稳定地映射记录节点。 */
  degree?: number;
  wlColor?: string;
  /** continuous / dashed / center。攻牙剖视虚线与中心线。 */
  lineStyle?: string;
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
  /** 尺寸类型（几何推导专用）：length/radius/diameter/distance/span/angle/sum/thread/threadDepth */
  kind?: string;
  /** 尺寸定义点（AutoCAD 捕捉点，WCS），用于可视化时把尺寸线画在真实测量位置 */
  defPoints?: number[][];
  /** 尺寸线位置点（WCS）：前端把尺寸线画在 AutoCAD 实际位置 */
  dimLinePoint?: number[];
  /** 旋转线性尺寸的测量方向（弧度，WCS）；无则按 defPoints 两点方向 */
  dimRotation?: number;
  /** AutoCAD 尺寸实体类型（DiametricDimension/RotatedDimension/AlignedDimension/…） */
  entityType?: string;
  /** 原生尺寸的真实测量语义；ArcDimension 的 Measurement 是弧长。 */
  measurementKind?: "arcLength" | string;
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
  thread: "螺纹规格",
  threadDepth: "攻牙深度",
};

function isTapHoleKind(kind?: string): boolean {
  return kind === "thread" || kind === "threadDepth";
}

type PatternNode = {
  id: string;
  type: string;
  length: number;
  degree: number;
  wlColor: string;
  lineStyle?: string;
};

type PatternEdge = {
  a: string;
  b: string;
  aEnd: -1 | 0 | 1;
  bEnd: -1 | 0 | 1;
  relation: "coincident" | "parallel" | "collinear" | string;
};

type PatternInfo = {
  signature: string;
  nodes: PatternNode[];
  edges: PatternEdge[];
  /** 只含参与标注的线条的子图签名/节点（记录时用这个，避免冗余线条污染图案） */
  annotatedSignature?: string | null;
  annotatedNodes?: PatternNode[] | null;
  annotatedEdges?: PatternEdge[] | null;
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
  measurementKind?: "arcLength" | string;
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
  startAngle?: number;
  endAngle?: number;
};

type StoredPattern = {
  signature: string;
  nodes: PatternNode[];
  edges: PatternEdge[];
  groups: StoredGroup[];
  geometryPoints?: Record<string, PatternGeometryPoint>;
  updatedAt: number;
};

/** 将已保存的图案转换为绘图组件使用的几何数据。
 * 记录图案时保存的是拓扑和几何锚点，不要求当前仍连接 AutoCAD。
 */
function patternPreviewData(pattern: StoredPattern): {
  items: GeometryItem[];
  annotations: AnnotationGroup[];
} {
  const points = pattern.geometryPoints ?? {};
  const items: GeometryItem[] = pattern.nodes.flatMap((node) => {
    const gp = points[node.id] ?? {};
    const item: GeometryItem = {
      id: node.id,
      type: node.type,
      length: node.length,
      lineStyle: node.lineStyle,
      start: gp.start,
      end: gp.end,
      center: gp.center,
      radius: gp.radius,
      startAngle: gp.startAngle,
      endAngle: gp.endAngle,
    };
    if (/arc|圆弧/i.test(node.type) && gp.center && gp.radius && gp.radius > 0 && gp.start) {
      const startAngle = Math.atan2(gp.start[1] - gp.center[1], gp.start[0] - gp.center[0]);
      const endAngle = gp.end
        ? Math.atan2(gp.end[1] - gp.center[1], gp.end[0] - gp.center[0])
        : startAngle + node.length / gp.radius;
      return [{ ...item, startAngle, endAngle }];
    }
    return [item];
  });
  const annotations: AnnotationGroup[] = pattern.groups.map((group, index) => ({
    id: `stored-pattern-group-${index}`,
    text: group.text,
    measurement: group.measurement ?? (Number.parseFloat(group.text) || 0),
    geometryIds: group.geometryIds,
    source: "dimension",
    hasTolerance: group.hasTolerance,
    toleranceText: group.toleranceText,
    toleranceUpper: group.toleranceUpper,
    toleranceLower: group.toleranceLower,
    kind: group.kind,
    measurementKind: group.measurementKind,
    defPoints: group.defPoints,
    dimLinePoint: group.dimLinePoint,
    dimRotation: group.dimRotation,
    entityType: group.entityType,
    anchorSpecs: group.anchorSpecs,
    dimLineSpec: group.dimLineSpec,
    rotationDelta: group.rotationDelta,
  }));

  // 旧记录的圆弧可能只保存圆心/半径。优先用关联尺寸的定义点作为起点，
  // 再按记录弧长恢复扫过角度，这样即使没有 AutoCAD 当前选集也能画出原始弧形。
  const previewItems = items.map((item) => {
    if (!/arc|圆弧/i.test(item.type) || !item.center || !item.radius || item.radius <= 0) return item;
    if (typeof item.startAngle === "number" && typeof item.endAngle === "number") {
      const start = item.start ?? [item.center[0] + item.radius, item.center[1]];
      const end = item.end ?? [item.center[0] + item.radius * Math.cos(item.endAngle), item.center[1] + item.radius * Math.sin(item.endAngle)];
      return { ...item, start, end };
    }
    if (item.start && item.end) return item;
    const group = annotations.find((a) =>
      a.geometryIds.includes(item.id) && Array.isArray(a.defPoints) && a.defPoints.length >= 1,
    );
    const anchor = group?.defPoints?.[0];
    const start = anchor && anchor.length >= 2
      ? [anchor[0], anchor[1]]
      : [item.center[0] + item.radius, item.center[1]];
    const startAngle = Math.atan2(start[1] - item.center[1], start[0] - item.center[0]);
    const sweep = Math.min(Math.PI * 2 - 0.01, Math.max(0.08, item.length / item.radius));
    return {
      ...item,
      start,
      end: [item.center[0] + item.radius * Math.cos(startAngle + sweep), item.center[1] + item.radius * Math.sin(startAngle + sweep)],
      startAngle,
      endAngle: startAngle + sweep,
    };
  });
  return { items: previewItems, annotations };
}

function PatternThumbButton({
  pattern,
  onOpen,
}: {
  pattern: StoredPattern;
  onOpen: () => void;
}) {
  const preview = useMemo(() => patternPreviewData(pattern), [pattern]);
  return (
    <button
      type="button"
      onClick={onOpen}
      title="点击放大查看"
      style={{
        padding: 0,
        border: "1px solid #e2e8f0",
        borderRadius: 6,
        background: "#fbfcfe",
        cursor: "zoom-in",
        overflow: "hidden",
        lineHeight: 0,
        flex: "0 0 auto",
      }}
    >
      <CadGeometryVisualizer
        items={preview.items}
        annotations={preview.annotations}
        selectedId={null}
        onSelect={() => {}}
        variant="thumb"
      />
    </button>
  );
}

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
    const items = normalizeItems(parsed.items);
    const pattern = normalizePattern(parsed.pattern);
    // CAD 返回的 pattern.nodes 带有当前节点的 WL/度数特征，补回到 items，
    // 让记录节点在长度变化时仍按拓扑身份配对，而不是按句柄或任意同类型线段配对。
    if (pattern) {
      const byId = new Map(pattern.nodes.map((node) => [node.id, node]));
      for (const item of items) {
        const node = byId.get(item.id);
        if (node) {
          item.degree = node.degree;
          item.wlColor = node.wlColor;
          if (node.lineStyle) item.lineStyle = node.lineStyle;
        }
      }
    }
    return { items, annotations: normalizeAnnotations(parsed.annotations), pattern };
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
      degree: Number.isFinite(Number(o.degree)) ? Number(o.degree) : undefined,
      wlColor: typeof o.wlColor === "string" ? o.wlColor : undefined,
      lineStyle: typeof o.lineStyle === "string" ? o.lineStyle : undefined,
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
      measurementKind: typeof o.measurementKind === "string" && o.measurementKind.length > 0
        ? o.measurementKind
        : undefined,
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
            lineStyle: typeof no.lineStyle === "string" ? no.lineStyle : undefined,
          } satisfies PatternNode];
        })
      : [];
  const normalizeEdges = (value: unknown): PatternEdge[] =>
    Array.isArray(value)
      ? value.flatMap((e) => {
          if (!e || typeof e !== "object") return [];
          const eo = e as Record<string, unknown>;
          const aEnd = eo.aEnd === 1 ? 1 : eo.aEnd === 0 ? 0 : -1;
          const bEnd = eo.bEnd === 1 ? 1 : eo.bEnd === 0 ? 0 : -1;
          if (typeof eo.a !== "string" || typeof eo.b !== "string") return [];
          return [{
            a: eo.a, b: eo.b, aEnd, bEnd,
            relation: typeof eo.relation === "string" ? eo.relation : "coincident",
          } satisfies PatternEdge];
        })
      : [];
  return {
    signature,
    nodes: normalizeNodes(o.nodes),
    edges: normalizeEdges(o.edges),
    annotatedSignature: typeof o.annotatedSignature === "string" ? o.annotatedSignature : null,
    annotatedNodes: normalizeNodes(o.annotatedNodes),
    annotatedEdges: normalizeEdges(o.annotatedEdges),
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
            // 早期记录没有写入 measurement；对纯数字/带前缀的尺寸文字做兼容恢复，
            // 避免把圆弧长度或多条线长度误当成原尺寸值。
            measurement: Number.isFinite(measurement)
              ? measurement
              : (() => {
                  const match = text.match(/[+-]?(?:\d+\.?\d*|\.\d+)/);
                  const parsed = match ? Number(match[0]) : NaN;
                  return Number.isFinite(parsed) ? parsed : undefined;
                })(),
            geometryIds: Array.isArray(go.geometryIds)
              ? go.geometryIds.filter((v): v is string => typeof v === "string")
              : [],
            kind: typeof go.kind === "string" && go.kind.length > 0 ? go.kind : undefined,
            measurementKind: typeof go.measurementKind === "string" && go.measurementKind.length > 0
              ? go.measurementKind
              : undefined,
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
          startAngle: typeof gp.startAngle === "number" ? gp.startAngle : undefined,
          endAngle: typeof gp.endAngle === "number" ? gp.endAngle : undefined,
        };
      }
    }

    return [{
      signature: pat.signature,
      nodes: pat.nodes,
      edges: pat.edges,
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
  // 当前选择可能包含额外线条，不能按降序位置硬配。
  const candidates = [1];
  for (const rv of r) for (const cv of c) {
    const ratio = cv / rv;
    if (Number.isFinite(ratio) && ratio > 1e-9) candidates.push(ratio);
  }
  let best = 1;
  let bestHits = -1;
  for (const scale of candidates) {
    const used = new Set<number>();
    let hits = 0;
    for (const rv of r) {
      let hit = -1;
      let delta = Number.POSITIVE_INFINITY;
      for (let i = 0; i < c.length; i++) {
        if (used.has(i)) continue;
        const d = Math.abs(c[i] - rv * scale) / Math.max(rv * scale, 1e-9);
        if (d < 0.02 && d < delta) { hit = i; delta = d; }
      }
      if (hit >= 0) { used.add(hit); hits++; }
    }
    if (hits > bestHits || (hits === bestHits && Math.abs(scale - 1) < Math.abs(best - 1))) {
      best = scale;
      bestHits = hits;
    }
  }
  return best > 0 ? best : 1;
}

/** 当前选择可比记录图案多出无关线条时，寻找长度/类型匹配的子集。 */
function findPatternBySubset(
  patterns: StoredPattern[],
  items: GeometryItem[],
  tolerance: number,
): StoredPattern | null {
  let best: { pattern: StoredPattern; hits: number; error: number } | null = null;
  for (const pattern of patterns) {
    const essentialIds = new Set(pattern.groups.flatMap((group) => group.geometryIds));
    const nodes = pattern.groups.length > 0
      ? pattern.nodes.filter((node) => essentialIds.has(node.id))
      : pattern.nodes;
    if (nodes.length === 0 || nodes.length > items.length) continue;
    const maxNode = Math.max(...nodes.map((n) => n.length), 1e-9);
    const pool = items.filter((it) => it.lineStyle !== "center" && it.length <= maxNode * 3);
    if (nodes.length > pool.length) continue;
    const scales = [1];
    for (const node of nodes) for (const item of pool) {
      if (node.type !== item.type) continue;
      const scale = item.length / node.length;
      if (Number.isFinite(scale) && scale > 1e-9) scales.push(scale);
    }
    for (const scale of scales) {
      const used = new Set<string>();
      let hits = 0;
      let error = 0;
      for (const node of nodes) {
        let bestItem: GeometryItem | null = null;
        let bestDelta = Number.POSITIVE_INFINITY;
        for (const item of pool) {
          if (used.has(item.id) || item.type !== node.type) continue;
          const delta = Math.abs(item.length - node.length * scale);
          if (delta <= tolerance && delta < bestDelta) {
            bestItem = item;
            bestDelta = delta;
          }
        }
        if (bestItem) {
          used.add(bestItem.id);
          hits++;
          error += bestDelta;
        }
      }
      if (hits !== nodes.length) continue;
      const idMap = computeLengthIdMap(pattern, items, tolerance);
      if (!patternEdgesPreserved(pattern, items, idMap, tolerance)) continue;
      if (!best || hits > best.hits || (hits === best.hits && error < best.error)) {
        best = { pattern, hits, error };
      }
    }
  }
  return best?.pattern ?? null;
}

function geometryEndpointsTouch(a: GeometryItem, b: GeometryItem, tolerance: number): boolean {
  const ap = endpointsOf(a);
  const bp = endpointsOf(b);
  return ap.some((p) => bp.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= Math.max(tolerance, 0.05)));
}

function geometryRelationMatches(
  a: GeometryItem,
  b: GeometryItem,
  relation: string,
  tolerance: number,
): boolean {
  if (relation === "coincident") return geometryEndpointsTouch(a, b, tolerance);
  if (relation !== "parallel" && relation !== "collinear") return false;
  const da = lineDirection(a);
  const db = lineDirection(b);
  if (!da || !db) return false;
  if (Math.abs(da[0] * db[0] + da[1] * db[1]) < 0.999) return false;
  const distance = parallelLineDistance(a, b);
  if (distance == null) return false;
  return relation === "collinear"
    ? distance <= Math.max(tolerance, 0.05)
    : distance > Math.max(tolerance, 0.05);
}

/** 长度改变或保存记录没有可靠长度时，按图元类型和端点拓扑寻找子图。 */
function findPatternByTopologySubset(
  patterns: StoredPattern[],
  items: GeometryItem[],
  tolerance: number,
): StoredPattern | null {
  for (const pattern of patterns) {
    const essentialIds = new Set(pattern.groups.flatMap((group) => group.geometryIds));
    const nodes = pattern.groups.length > 0
      ? pattern.nodes.filter((node) => essentialIds.has(node.id))
      : pattern.nodes;
    if (nodes.length === 0 || nodes.length > items.length) continue;

    // 当前案例是 n2：保存的是两条相连线段，当前选择可以包含额外的圆弧/线段。
    if (nodes.length === 2) {
      const nodeIds = new Set(nodes.map((node) => node.id));
      const subsetEdges = pattern.edges.filter((edge) => nodeIds.has(edge.a) && nodeIds.has(edge.b));
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const pair = [items[i], items[j]];
          const types = pair.map((item) => item.type).sort().join("|");
          const expected = nodes.map((node) => node.type).sort().join("|");
          if (types !== expected) continue;
          const edge = subsetEdges.length === 1 ? subsetEdges[0] : undefined;
          if (edge
            ? geometryRelationMatches(pair[0], pair[1], edge.relation, tolerance)
            : geometryEndpointsTouch(pair[0], pair[1], tolerance)) {
            return pattern;
          }
        }
      }
      continue;
    }

    const idMap = computeLengthIdMap(pattern, items, tolerance);
    if (patternEdgesPreserved(pattern, items, idMap, tolerance)) return pattern;
  }
  return null;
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
  const maxPattern = Math.max(...pattern.nodes.map((n) => n.length), 1e-9);
  const pool = items.filter((it) =>
    it.lineStyle !== "center" && it.length <= maxPattern * 3,
  );
  const scale = estimateLengthScale(
    pattern.nodes.map((n) => n.length),
    (pool.length > 0 ? pool : items).map((it) => it.length),
  );
  const idMap = new Map<string, string>();
  const usedNew = new Set<string>();
  const preservesMappedTopology = (nodeId: string, itemId: string): boolean => {
    if (pattern.edges.length === 0) return true;
    const candidate = items.find((item) => item.id === itemId);
    if (!candidate) return false;
    return pattern.edges.every((edge) => {
      let otherId: string | undefined;
      if (edge.a === nodeId) otherId = idMap.get(edge.b);
      else if (edge.b === nodeId) otherId = idMap.get(edge.a);
      else return true;
      if (!otherId) return true;
      const other = items.find((item) => item.id === otherId);
      return Boolean(other && geometryRelationMatches(candidate, other, edge.relation, tolerance));
    });
  };
  const closestByScaledLength = (candidates: GeometryItem[], nodeLength: number): GeometryItem => {
    const target = nodeLength * scale;
    return candidates.reduce((a, b) =>
      Math.abs(a.length - target) <= Math.abs(b.length - target) ? a : b,
    );
  };
  // 优先使用拓扑节点特征映射。旧逻辑仅按长度并在最后按类型补配，
  // 当同一图案的尺寸发生变化时会把相邻线段互换，进而导致标注落点/测量值偏移。
  // 存库若只保留了有标注子图，孤立节点 degree 会变成 0、WL 颜色也会随整图变化，
  // 这两项只能当软约束：筛空时回退到类型+拓扑，再按缩放后的长度取最近。
  for (const node of pattern.nodes) {
    if (!node.id) continue;
    const typeTopo = pool.filter((it) =>
      !usedNew.has(it.id) &&
      it.type === node.type &&
      it.lineStyle !== "center" &&
      lineStyleCompatible(node.lineStyle, it.lineStyle) &&
      preservesMappedTopology(node.id, it.id),
    );
    const sameStyle = typeTopo.filter((it) =>
      !node.lineStyle || !it.lineStyle || node.lineStyle === it.lineStyle,
    );
    const featuredPool = sameStyle.length > 0 ? sameStyle : typeTopo;
    const withFeatures = featuredPool.filter((it) =>
      (typeof it.degree !== "number" || node.degree <= 0 || it.degree === node.degree) &&
      (!node.wlColor || !it.wlColor || it.wlColor === node.wlColor),
    );
    const candidates = withFeatures.length > 0 ? withFeatures : featuredPool;
    if (candidates.length === 0) continue;
    const best = closestByScaledLength(candidates, node.length);
    idMap.set(node.id, best.id);
    usedNew.add(best.id);
  }
  for (const node of pattern.nodes) {
    if (idMap.has(node.id)) continue;
    if (!node.id) continue;
    let best: GeometryItem | null = null;
    for (const it of pool) {
      if (usedNew.has(it.id) || it.lineStyle === "center") continue;
      if (!lineStyleCompatible(node.lineStyle, it.lineStyle)) continue;
      if (!preservesMappedTopology(node.id, it.id)) continue;
      const delta = Math.abs(it.length - node.length * scale);
      if (delta > tolerance) continue;
      if (!best || delta < Math.abs(best.length - node.length * scale)) best = it;
    }
    if (best) {
      idMap.set(node.id, best.id);
      usedNew.add(best.id);
    }
  }
  // 旧记录没有边信息时保留类型兜底；新记录必须有完整拓扑映射，
  // 禁止把任意同类型线条补进来造成尺寸错配。兜底也按缩放长度取最近，
  // 避免 items 顺序把竖槽 8 错配成相邻短横边 3.343。
  for (const node of pattern.nodes) {
    if (idMap.has(node.id)) continue;
    if (pattern.edges.length > 0) continue;
    const fallbacks = pool.filter((it) => !usedNew.has(it.id) && it.type === node.type);
    if (fallbacks.length === 0) continue;
    const fallback = closestByScaledLength(fallbacks, node.length);
    idMap.set(node.id, fallback.id);
    usedNew.add(fallback.id);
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
 * 图案从记录姿态转到当前图纸的转角。圆/弧锚点的 param 是记录时的 WCS 方位角，
 * 必须叠这个转角，否则图形转 90° 后仍会钉在原来的右侧象限。
 */
function patternRotationTheta(
  pattern: StoredPattern,
  items: GeometryItem[],
  tolerance: number,
): number {
  const tf = computeSimilarityTransform(pattern, items, tolerance);
  if (tf) return tf.theta;
  const idMap = computeLengthIdMap(pattern, items, tolerance);
  for (const node of pattern.nodes) {
    const gp = pattern.geometryPoints?.[node.id];
    const curId = idMap.get(node.id);
    const cur = curId ? items.find((it) => it.id === curId) : undefined;
    if (!gp?.start || !gp?.end || !cur?.start || !cur?.end) continue;
    const a0x = gp.end[0] - gp.start[0];
    const a0y = gp.end[1] - gp.start[1];
    const a1x = cur.end[0] - cur.start[0];
    const a1y = cur.end[1] - cur.start[1];
    if (Math.hypot(a0x, a0y) < 1e-12 || Math.hypot(a1x, a1y) < 1e-12) continue;
    return Math.atan2(a1y, a1x) - Math.atan2(a0y, a0x);
  }
  return 0;
}

/**
 * 按"相对锚点描述"在当前图元上重算定义点坐标（与记录时的图纸坐标无关）：
 * line → 线段 start + t·(end-start)；arc → 圆心 + r·(cos(θ+转角), sin(θ+转角))；center → 圆心。
 * arc.param 是记录时的绝对方位角，须传入图案转角 theta，随图形旋转。
 */
function resolveAnchorsFromSpecs(
  specs: { nodeId: string; kind: "line" | "arc" | "center"; param: number }[] | undefined,
  idMap: Map<string, string>,
  items: GeometryItem[],
  theta = 0,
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
      const ang = spec.param + theta;
      pts.push([
        it.center[0] + it.radius * Math.cos(ang),
        it.center[1] + it.radius * Math.sin(ang),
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
function lineStyleCompatible(recorded?: string, current?: string): boolean {
  if (current === "center") return recorded === "center";
  if (recorded === "center") return current === "center";
  return true;
}

function patternEdgesPreserved(
  pattern: StoredPattern,
  items: GeometryItem[],
  idMap: Map<string, string>,
  tolerance: number,
): boolean {
  const essential = new Set(pattern.groups.flatMap((group) => group.geometryIds));
  const needed = essential.size > 0 ? essential : new Set(pattern.nodes.map((node) => node.id));
  for (const id of needed) {
    if (!idMap.has(id)) return false;
  }
  for (const edge of pattern.edges) {
    if (!needed.has(edge.a) || !needed.has(edge.b)) continue;
    const a = items.find((it) => it.id === idMap.get(edge.a));
    const b = items.find((it) => it.id === idMap.get(edge.b));
    if (!a || !b || !geometryRelationMatches(a, b, edge.relation, tolerance)) return false;
  }
  return true;
}

function isThreadCallout(text: string): boolean {
  return /^\s*\d*\s*-?\s*M\d/i.test(text.trim());
}

function recomputeText(kind: string | undefined, value: number, oldText?: string): string {
  const base = formatDim(value);
  const roundedMajor = Math.abs(value - Math.round(value)) < 0.05 ? String(Math.round(value)) : base;
  const plain =
    kind === "radius" ? `R${base}`
      : kind === "diameter" ? `φ${base}`
        : kind === "angle" ? `${base}°`
          : kind === "thread" ? `M${roundedMajor}`
            : base;
  if (!oldText) return plain;
  if (isThreadCallout(oldText)) {
    return oldText.replace(/M\d+(?:\.\d+)?/i, `M${roundedMajor}`);
  }
  if (kind === "thread") return plain;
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

function definitionPointsMatch(a: number[][] | undefined, b: number[][] | undefined, tolerance: number): boolean {
  if (!a || !b || a.length < 2 || b.length < 2 || a.length !== b.length) return false;
  const tol = Math.max(0.05, tolerance * 3);
  return a.every((pa, i) => {
    const pb = b[i];
    return Array.isArray(pb) && Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) <= tol;
  });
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
    case "arcLength":
      return geos[0].length;
    case "radius":
      return typeof geos[0].radius === "number" ? geos[0].radius : geos[0].length;
    case "diameter":
      return typeof geos[0].radius === "number" ? 2 * geos[0].radius : geos[0].length;
    case "thread":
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

/** 长度回忆标注使用原图线段的对向侧；避免斜线长度标注总跑到左上/右上。 */
function resolveGroupDimLine(
  pts: number[][],
  group: { kind?: string; dimLineSpec?: { along: number; normal: number } },
): number[] | null {
  if (!group.dimLineSpec) return null;
  const spec = group.kind === "length"
    ? { along: group.dimLineSpec.along, normal: -group.dimLineSpec.normal }
    : group.dimLineSpec;
  return resolveDimLineFromSpecs(pts, spec);
}

/** 原生尺寸类型的语义映射；避免旧记录按当前几何形状重新猜测。 */
function measurementKindForEntityType(entityType?: string): string | undefined {
  switch (entityType) {
    case "ArcDimension": return "arcLength";
    case "DiametricDimension": return "diameter";
    case "RadialDimension": return "radius";
    default: return undefined;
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
  g: { kind?: string; measurementKind?: string; entityType?: string; measurement?: number },
  geometryIds: string[],
  scale: number,
): number {
  // 兼容旧记录：以前没有 measurementKind，但已经保存了实体类型。
  const nativeKind = g.measurementKind ?? measurementKindForEntityType(g.entityType);
  if (nativeKind) {
    return computeGroupMeasurement(items, geometryIds, nativeKind);
  }
  if (g.kind) return computeGroupMeasurement(items, geometryIds, g.kind);
  if (typeof g.measurement === "number") return g.measurement * scale;
  return computeGroupMeasurement(items, geometryIds, undefined);
}

/** 旧记录没有 kind 时，从记录时的几何关系推断尺寸类型，再按当前几何重算。 */
function legacyGroupTargetValue(
  items: GeometryItem[],
  g: StoredGroup,
  geometryIds: string[],
  scale: number,
  found: StoredPattern,
  theta = 0,
): number {
  const nativeKind = g.measurementKind ?? measurementKindForEntityType(g.entityType);
  if (nativeKind) {
    return computeGroupMeasurement(items, geometryIds, nativeKind);
  }
  // 对齐/旋转尺寸的定义点就是原标注实际测量的两端。
  // 线—点、线—线以及跨图元尺寸不能用圆弧 length 或多条线长度代替。
  if ((g.entityType === "AlignedDimension" || g.entityType === "RotatedDimension")
      && g.anchorSpecs && g.anchorSpecs.length >= 2) {
    const points = resolveAnchorsFromSpecs(
      g.anchorSpecs,
      computeLengthIdMap(found, items, scale),
      items,
      theta,
    );
    if (points && points.length >= 2) {
      // RotatedDimension 的 Measurement 不是两定义点的欧氏距离，而是
      // 两点在 Dimension.Rotation 轴上的投影。用斜边长度会把例如 18.5
      // 误报成 18.7，创建回 CAD 后 AutoCAD 又会按投影重算成另一个值。
      if (g.entityType === "RotatedDimension" && typeof g.dimRotation === "number") {
        const dx = points[1][0] - points[0][0];
        const dy = points[1][1] - points[0][1];
        const rot = g.dimRotation + theta;
        return Math.abs(dx * Math.cos(rot) + dy * Math.sin(rot));
      }
      return Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
    }
  }
  if (g.kind || typeof g.measurement !== "number") {
    return groupTargetValue(items, g, geometryIds, scale);
  }
  const recorded = patternPreviewData(found).items;
  const recordedIds = new Set(g.geometryIds);
  const sourceIds = recorded.filter((it) => recordedIds.has(it.id)).map((it) => it.id);
  const candidates = [undefined, "distance", "span", "angle", "sum", "radius", "diameter"];
  let bestKind: string | undefined;
  let bestError = Number.POSITIVE_INFINITY;
  for (const kind of candidates) {
    const value = computeGroupMeasurement(recorded, sourceIds, kind);
    const error = Math.abs(value - g.measurement);
    if (error < bestError) {
      bestError = error;
      bestKind = kind;
    }
  }
  return computeGroupMeasurement(items, geometryIds, bestKind);
}

export default function CadAnnotationPage() {
  const [patterns, setPatterns] = useState<StoredPattern[]>([]);
  const [legacy, setLegacy] = useState<LegacyAnnotation[]>([]);
  const [currentItems, setCurrentItems] = useState<GeometryItem[]>([]);
  const [currentAnnotations, setCurrentAnnotations] = useState<AnnotationGroup[]>([]);
  const [currentPattern, setCurrentPattern] = useState<PatternInfo | null>(null);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [matchedPattern, setMatchedPattern] = useState<StoredPattern | null>(null);
  const [viewedPattern, setViewedPattern] = useState<StoredPattern | null>(null);
  const [query, setQuery] = useState("");
  const [tolerance, setTolerance] = useState("0.2");
  const [hint, setHint] = useState("尚未读取 AutoCAD 当前选集");
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<CadCommandBridgeResult | null>(null);

  const patternsRef = useRef<StoredPattern[]>([]);
  const skipCadWrite = useRef(false);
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
      let cachedPatterns: StoredPattern[] = [];
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { patterns?: unknown; legacy?: unknown };
          cachedPatterns = normalizeStoredPatterns(parsed.patterns);
          setPatterns(cachedPatterns);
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

      const api = getElectronApi();
      if (api) {
        try {
          const dbResult = await api.listCadGeometryPatterns();
          const dbPatterns = dbResult.patterns.flatMap((payload) => {
            try {
              return normalizeStoredPatterns([JSON.parse(payload)]);
            } catch {
              return [];
            }
          });
          if (dbPatterns.length > 0 || cachedPatterns.length === 0) setPatterns(dbPatterns);
        } catch {
          /* 数据库不可用时继续使用缓存 */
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
    return onDocChanged((id) => {
      if (id !== CACHE_KEY) return;
      void readAppCache(CACHE_KEY).then((raw) => {
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw) as { patterns?: unknown };
          const next = normalizeStoredPatterns(parsed.patterns);
          setListBaseline(CACHE_KEY, next.map((p) => ({ ...p, id: p.signature })));
          skipCadWrite.current = true;
          setPatterns(next);
        } catch {
          /* 忽略 */
        }
      });
    });
  }, []);

  useEffect(() => {
    if (skipCadWrite.current) {
      skipCadWrite.current = false;
      return;
    }
    void mergeWriteIdList({
      docId: CACHE_KEY,
      local: patterns.map((p) => ({ ...p, id: p.signature })),
      read: async () => {
        const raw = await readAppCache(CACHE_KEY);
        if (!raw) return [];
        try {
          const parsed = JSON.parse(raw) as { patterns?: { signature?: string }[] };
          return (parsed.patterns ?? [])
            .filter((p) => typeof p.signature === "string" && p.signature)
            .map((p) => ({ ...p, id: p.signature as string }));
        } catch {
          return [];
        }
      },
      write: async (merged) => {
        const cleaned = merged.map(({ id: _id, ...rest }) => rest);
        await writeAppCache(CACHE_KEY, JSON.stringify({ patterns: cleaned, legacy }));
      },
    }).then((merged) => {
      const cleaned = merged.map(({ id: _id, ...rest }) => rest);
      if (JSON.stringify(cleaned) !== JSON.stringify(patterns)) {
        skipCadWrite.current = true;
        setPatterns(cleaned as StoredPattern[]);
      }
    });
  }, [patterns, legacy]);

  const matchTolerance = useMemo(() => Math.max(0, Number(tolerance) || 0.2), [tolerance]);
  const viewedPreview = useMemo(
    () => {
      if (!viewedPattern) return null;
      const saved = patternPreviewData(viewedPattern);
      // 如果当前页面刚从 AutoCAD 读过同一图案，优先使用实时几何，
      // 其中包含 AutoCAD 返回的真实圆弧起止点，避免旧记录缺字段导致变形。
      if (currentPattern?.signature === viewedPattern.signature) {
        const nodeIds = new Set(viewedPattern.nodes.map((node) => node.id));
        const liveItems = currentItems.filter((item) => nodeIds.has(item.id));
        if (liveItems.length === nodeIds.size) return { ...saved, items: liveItems };
      }
      return saved;
    },
    [viewedPattern, currentPattern, currentItems],
  );
  // 几何推导尺寸默认不展示；攻牙规格/深度是要标的语义尺寸，必须可见可记录。
  const visibleAnnotations = useMemo(
    () => currentAnnotations.filter((a) => a.source !== "derived" || isTapHoleKind(a.kind)),
    [currentAnnotations],
  );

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
    const theta = patternRotationTheta(found, items, matchTol);
    for (const g of found.groups) {
      const newIds = g.geometryIds
        .map((id) => idMap.get(id))
        .filter((x): x is string => Boolean(x));
      if (newIds.length === 0) continue;
      // 记录不存尺寸值：按 kind 从当前几何重算（长度/间距/半径/角度/总长…）
      const target = legacyGroupTargetValue(items, g, newIds, scale, found, theta);
      const newIdSet = new Set(newIds);
      const currentDefPoints = resolveAnchorsFromSpecs(g.anchorSpecs, idMap, items, theta);
      // 当前 CAD 标注的测量值才是事实来源。先按当前读取到的几何关联配对，
      // 再用数值做兼容回退；否则历史 15.5/20 等值会把当前拓扑标注错配。
      const dim = groups.find((a) =>
        (a.source === "dimension" || isTapHoleKind(a.kind)) &&
        !usedDims.has(a.id) &&
        a.geometryIds.length > 0 &&
        a.geometryIds.length === newIds.length &&
        a.geometryIds.every((id) => newIdSet.has(id)),
      ) ?? groups.find((a) =>
        (a.source === "dimension" || isTapHoleKind(a.kind)) &&
        !usedDims.has(a.id) &&
        definitionPointsMatch(a.defPoints, currentDefPoints ?? undefined, matchTol),
      ) ?? groups.find(
        (a) => (a.source === "dimension" || isTapHoleKind(a.kind)) && !usedDims.has(a.id) && Math.abs(a.measurement - target) <= matchTol,
      );
      if (dim) {
        usedDims.add(dim.id);
        // 识别只为应用铺路：只套对应线条，不覆盖当前尺寸的文字/公差
        dim.geometryIds = newIds;
      } else {
        const hasTapLive = groups.some((a) => isTapHoleKind(a.kind));
        if (hasTapLive && !isTapHoleKind(g.kind)) {
          continue;
        }
        groups.push({
          id: `recall:${g.text}:${groups.length}`,
          text: recomputeText(g.kind, target, g.text),
          measurement: target,
          geometryIds: newIds,
          source: "recalled",
          kind: g.kind,
          measurementKind: g.measurementKind,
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
    const tapDerived = currentAnnotations.filter(
      (a) => isTapHoleKind(a.kind) && a.source === "derived" && (a.defPoints?.length ?? 0) >= 2,
    );
    const found =
      matchedPattern ??
      patternsRef.current.find((p) => p.signature === currentPattern.signature) ??
      null;
    if (!found && tapDerived.length === 0) {
      setHint("没有与当前拓扑匹配的已记录图案");
      return;
    }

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

    if (tapDerived.length > 0) {
      for (const a of tapDerived) {
        toCreate.push({
          text: a.text,
          measurement: a.measurement,
          hasTolerance: a.hasTolerance === true,
          toleranceText: a.toleranceText,
          toleranceUpper: a.toleranceUpper,
          toleranceLower: a.toleranceLower,
          entityType: a.entityType || "AlignedDimension",
          defPoints: a.defPoints!,
          dimLinePoint: a.dimLinePoint ?? null,
          dimRotation: a.dimRotation ?? null,
        });
      }
    } else if (found) {
    const idMap = computeLengthIdMap(found, currentItems, matchTolerance);
    // 记录只存拓扑+文字+公差：数值按 kind 从当前几何重算，不再用记录里的尺寸值乘缩放比；
    // 旧记录（无 kind、带存库值）仍按 v4 行为（存库值×缩放比）兜底
    const scale = estimateLengthScale(
      found.nodes.map((n) => n.length),
      currentItems.map((it) => it.length),
    );
    // 相似变换仅在旧记录（无相对锚点）回退时使用；转角同时用于圆/弧象限锚点
    const tfRes = computeSimilarityTransform(found, currentItems, matchTolerance);
    const theta = tfRes?.theta ?? patternRotationTheta(found, currentItems, matchTolerance);
    for (const g of found.groups) {
      const newIds = g.geometryIds
        .map((id) => idMap.get(id))
        .filter((x): x is string => Boolean(x));
      if (newIds.length === 0) continue;
      const target = legacyGroupTargetValue(currentItems, g, newIds, scale, found, theta);
      // 仅当当前图面已有真实尺寸（本次尺寸，含折叠了已有标注的推导组）时才跳过创建；
      // 几何推导候选不在图面上，应用时应创建为真实标注
      const newIdSet = new Set(newIds);
      const existing = currentAnnotations.some(
        (a) => a.source === "dimension" &&
          ((a.geometryIds.length === newIds.length && a.geometryIds.every((id) => newIdSet.has(id))) ||
            Math.abs(a.measurement - target) <= matchTolerance),
      );
      if (existing) continue;

      // 优先按相对锚点在当前图元上重算坐标（与记录坐标无关，随平移/旋转/缩放自适应）；
      // 旧记录（无 anchorSpecs）回退为绝对坐标 + 相似变换
      let defPoints: number[][] | null = null;
      let dimLinePoint: number[] | null = null;
      let dimRotation: number | null = null;
      const resolved = resolveAnchorsFromSpecs(g.anchorSpecs, idMap, currentItems, theta);
      const mappedGeometry = newIds.length === 1
        ? currentItems.find((item) => item.id === newIds[0])
        : undefined;
      const singleLineLength = newIds.length === 1 && mappedGeometry?.type === "line"
        && (g.kind === "length" || !g.measurementKind);
      if (resolved) {
        defPoints = resolved;
        dimLinePoint = resolveGroupDimLine(resolved, g);
        if (singleLineLength && mappedGeometry && Array.isArray(mappedGeometry.start) && Array.isArray(mappedGeometry.end)) {
          // 这类组的语义就是“这条线的长度”：不能继承旧 RotatedDimension
          // 的固定轴，否则图形旋转后会继续横着/竖着标。
          defPoints = [mappedGeometry.start.slice(0, 3), mappedGeometry.end.slice(0, 3)];
          dimLinePoint = resolveGroupDimLine(defPoints, g);
          dimRotation = null;
        } else if (g.entityType === "RotatedDimension" && typeof g.dimRotation === "number") {
          // RotatedDimension 的方向是固定测量轴，不能按定义线方向套
          // rotationDelta，否则会把它错误变成“沿斜线测量”。图案整体
          // 发生旋转时，仅随相似变换旋转该轴。
          dimRotation = g.dimRotation + theta;
        } else if (typeof g.rotationDelta === "number") {
          const spanAng = Math.atan2(resolved[1][1] - resolved[0][1], resolved[1][0] - resolved[0][0]);
          dimRotation = g.rotationDelta + spanAng;
        }
      } else if (
        newIds.length === 1 &&
        (g.entityType === "AlignedDimension" || !g.entityType)
      ) {
        // 旧记录的 AlignedDimension 可能引用了未进入保存拓扑的邻接节点，
        // 例如 6 这个尺寸的 anchorSpecs 指向 143/145。此时不能用整体相似变换，
        // 直接用当前映射到的线段端点，保证实际测量值仍等于线长。
        const source = currentItems.find((item) => item.id === newIds[0]);
        if (source && Array.isArray(source.start) && Array.isArray(source.end)) {
          defPoints = [source.start.slice(0, 3), source.end.slice(0, 3)];
          dimLinePoint = resolveGroupDimLine(defPoints, g);
          if (g.entityType === "RotatedDimension" && typeof g.dimRotation === "number") {
            dimRotation = g.dimRotation + theta;
          } else if (typeof g.rotationDelta === "number") {
            dimRotation = g.rotationDelta + Math.atan2(
              defPoints[1][1] - defPoints[0][1],
              defPoints[1][0] - defPoints[0][0],
            );
          }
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
        entityType: singleLineLength ? "AlignedDimension" : (g.entityType ?? ""),
        defPoints,
        dimLinePoint,
        dimRotation,
      });
    }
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
      const rawGeometryResult = result.output ?? result.message;
      const { items, annotations, pattern } = parsePayload(rawGeometryResult);
      const dimensionAnnotations = annotations.filter((a) => a.source === "dimension");
      console.groupCollapsed("[cad-geometry] readCurrent 识别诊断");
      console.info("桥响应", {
        success: result.success,
        message: result.message,
        outputLength: rawGeometryResult?.length ?? 0,
        outputPreview: rawGeometryResult?.slice(0, 2000),
      });
      console.info("解析结果", {
        itemCount: items.length,
        dimensionAnnotationCount: dimensionAnnotations.length,
        derivedAnnotationCount: annotations.length - dimensionAnnotations.length,
        annotations: annotations.map((a) => ({
          id: a.id, source: a.source, text: a.text, measurement: a.measurement,
          geometryIds: a.geometryIds, defPointCount: a.defPoints?.length ?? 0,
        })),
        items: items.map((it) => ({
          id: it.id, type: it.type, length: it.length,
          start: it.start, end: it.end, center: it.center, radius: it.radius,
        })),
        pattern: pattern
          ? {
              signature: pattern.signature,
              nodeCount: pattern.nodes.length,
              nodes: pattern.nodes.map((n) => ({ id: n.id, type: n.type, length: n.length, degree: n.degree })),
              annotatedSignature: pattern.annotatedSignature,
              annotatedNodeCount: pattern.annotatedNodes?.length ?? 0,
            }
          : null,
      });
      console.info("已保存图案候选", patternsRef.current.map((p) => ({
        signature: p.signature,
        nodeCount: p.nodes.length,
        groupCount: p.groups.length,
        groups: p.groups.map((g) => ({ text: g.text, geometryIds: g.geometryIds })),
      })));
      console.groupEnd();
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
        setHint(`已读取 ${items.length} 个几何、${annotations.filter((a) => a.source === "dimension").length} 个尺寸标注（没有可拓扑的线条图案）`);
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
      if (!found && patternsRef.current.length > 0) {
        // 当前选择可同时包含真实尺寸标注和额外线条，按有标注图元寻找子集。
        const best =
          findPatternBySubset(patternsRef.current, items, matchTolerance) ??
          findPatternByTopologySubset(patternsRef.current, items, matchTolerance);
        if (best) {
          found = best;
          matchedByLength = true;
          console.info("[cad-geometry] 子集长度匹配", {
            signature: best.signature,
            currentItems: items.map((it) => ({ id: it.id, type: it.type, length: it.length })),
            tolerance: matchTolerance,
          });
        } else {
          console.info("[cad-geometry] 子图匹配失败", {
            saved: patternsRef.current.map((p) => ({
              signature: p.signature,
              nodes: p.nodes.map((n) => ({ id: n.id, type: n.type, length: n.length })),
              groups: p.groups.map((g) => ({ text: g.text, geometryIds: g.geometryIds })),
            })),
            current: items.map((it) => ({ id: it.id, type: it.type, length: it.length })),
            tolerance: matchTolerance,
          });
        }
      }
      console.info("[cad-geometry] 匹配结论", {
        exactSignature: pattern.signature,
        annotatedSignature: pattern.annotatedSignature,
        foundSignature: found?.signature ?? null,
        matchedByLength,
        dimensionAnnotationCount: dimensionAnnotations.length,
      });
      if (found) {
        const hasTapLive = annotations.some((a) => isTapHoleKind(a.kind));
        if (hasTapLive) {
          // 攻牙现场推导已经是当前图纸坐标。旧记录的相似变换会把定义点拧到别的位置。
          currentAnnotationsRef.current = annotations;
          setCurrentAnnotations(annotations);
          setMatchedPattern(found);
          const pairing = annotations
            .filter((a) => isTapHoleKind(a.kind) || a.source === "dimension")
            .map((a) => `${a.text}→${a.geometryIds.join("+") || "（未关联）"}`)
            .join("；");
          setHint(`攻牙已按当前几何推导（${pairing}）。点“应用识别图案”在图形旁创建；不会套用旧记录坐标。`);
          return;
        }
        // 识别到已记录图案：套用记录（配对线条；无当前尺寸时补"回忆组"供应用创建）
        const { groups, recalledCount } = applyRecordedPattern(found, items, annotations, matchTolerance);
        // 显示变换：把回忆组的定义点从记录坐标变换到当前坐标系，
        // 否则锚点/尺寸线会画在记录时的原位置
        let displayTf: ((p: number[]) => number[]) | null = null;
        let displayTheta = patternRotationTheta(found, items, matchTolerance);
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
        const displayIdMap = computeLengthIdMap(found, items, matchTolerance);
        const displayGroups = groups.map((g) => {
          const base = { ...g };
          if (g.source === "recalled") {
            const value = legacyGroupTargetValue(items, g, g.geometryIds, recallScale, found, displayTheta);
            base.measurement = value;
            base.text = recomputeText(g.kind, value, g.text);
          }
          // 识别回忆组优先按当前几何的相对锚点重算；旧记录的 6 尺寸可能引用
          // 未保存进拓扑的邻接节点，单线 AlignedDimension 直接取当前线段端点。
          let visualDefPoints: number[][] | undefined;
          let visualDimLinePoint: number[] | undefined;
          let visualRotation: number | undefined;
          if (g.source === "recalled") {
            const resolved = resolveAnchorsFromSpecs(g.anchorSpecs, displayIdMap, items, displayTheta);
            const mappedGeometry = g.geometryIds.length === 1
              ? items.find((item) => item.id === g.geometryIds[0])
              : undefined;
            const singleLineLength = g.geometryIds.length === 1 && mappedGeometry?.type === "line"
              && (g.kind === "length" || !g.measurementKind);
            if (resolved) {
              visualDefPoints = resolved;
              visualDimLinePoint = resolveGroupDimLine(resolved, g) ?? undefined;
              if (singleLineLength && mappedGeometry && Array.isArray(mappedGeometry.start) && Array.isArray(mappedGeometry.end)) {
                visualDefPoints = [mappedGeometry.start.slice(0, 3), mappedGeometry.end.slice(0, 3)];
                visualDimLinePoint = resolveGroupDimLine(visualDefPoints, g) ?? undefined;
                visualRotation = undefined;
              } else if (g.entityType === "RotatedDimension" && typeof g.dimRotation === "number") {
                visualRotation = g.dimRotation + displayTheta;
              } else if (typeof g.rotationDelta === "number") {
                visualRotation = g.rotationDelta + Math.atan2(
                  resolved[1][1] - resolved[0][1],
                  resolved[1][0] - resolved[0][0],
                );
              }
            } else if (
              g.geometryIds.length === 1 &&
              (g.entityType === "AlignedDimension" || !g.entityType)
            ) {
              const source = items.find((item) => item.id === g.geometryIds[0]);
              if (source && Array.isArray(source.start) && Array.isArray(source.end)) {
                visualDefPoints = [source.start.slice(0, 3), source.end.slice(0, 3)];
                visualDimLinePoint = resolveGroupDimLine(visualDefPoints, g) ?? undefined;
                if (singleLineLength && mappedGeometry && Array.isArray(mappedGeometry.start) && Array.isArray(mappedGeometry.end)) {
                  visualDefPoints = [mappedGeometry.start.slice(0, 3), mappedGeometry.end.slice(0, 3)];
                  visualDimLinePoint = resolveGroupDimLine(visualDefPoints, g) ?? undefined;
                  visualRotation = undefined;
                } else if (g.entityType === "RotatedDimension" && typeof g.dimRotation === "number") {
                  visualRotation = g.dimRotation + displayTheta;
                } else if (typeof g.rotationDelta === "number") {
                  visualRotation = g.rotationDelta + Math.atan2(
                    visualDefPoints[1][1] - visualDefPoints[0][1],
                    visualDefPoints[1][0] - visualDefPoints[0][0],
                  );
                }
              }
            }
          }
          if (g.source !== "recalled") {
            // 本次尺寸/现场推导已是当前 WCS，不能再用记录图的相似变换
            return base;
          }
          if (visualDefPoints) {
            return {
              ...base,
              defPoints: visualDefPoints,
              dimLinePoint: visualDimLinePoint,
              dimRotation: visualRotation,
            };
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
            : `识别到已记录图案（${found.groups.length} 组标注配对；本次 ${annotations.filter((a) => a.source === "dimension").length} 个尺寸标注、回忆 ${recalledCount} 个）。配对：${pairing}。点“应用识别图案”可在 CAD 创建回忆组标注`,
        );
      } else {
        setMatchedPattern(null);
        const annCount = pattern.annotatedNodes?.length ?? items.length;
        const annSig = pattern.annotatedSignature ?? pattern.signature;
        if (dimensionAnnotations.length === 0) {
          setHint(
            `已读取 ${items.length} 个几何、0 个真实标注，未匹配到已记录图案。控制台日志已打印匹配详情；请确认选中的线条长度/拓扑与已保存图案一致`,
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
    const api = getElectronApi();
    if (api) void api.removeCadGeometryPattern(signature).catch(() => undefined);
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

    // 图纸真实尺寸 + 攻牙规格/深度（现场推导，即使图上还没标）
    const groups: StoredGroup[] = annotations
      .filter(
        (a) =>
          (a.source === "dimension" || isTapHoleKind(a.kind)) &&
          a.text.trim().length > 0 &&
          a.geometryIds.length > 0,
      )
      .map((a) => ({
        text: a.text.trim(),
        // 真实尺寸也保存测量值：没有 kind 的 AutoCAD 原生标注不能靠线条长度反推，
        // 例如直径 20 不能被误算成圆弧长度 56.738。
        measurement: a.measurement,
        geometryIds: [...a.geometryIds],
        kind: a.kind,
        measurementKind: a.measurementKind,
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
      });
      setHint(
        "本次选择没有尺寸标注，无需记录：请先选中带尺寸标注的线条/圆弧",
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
      if (typeof it.startAngle === "number") gp.startAngle = it.startAngle;
      if (typeof it.endAngle === "number") gp.endAngle = it.endAngle;
      geometryPoints[it.id] = gp;
    }

    // 记录"有标注的线条集合"：用子图签名/节点，冗余未标注线条不进图案
    const recordSignature = pattern.annotatedSignature || pattern.signature;
    const recordNodes =
      pattern.annotatedNodes && pattern.annotatedNodes.length > 0
        ? pattern.annotatedNodes
        : pattern.nodes;
    const recordNodeIds = new Set(recordNodes.map((node) => node.id));
    const recordEdges =
      pattern.annotatedNodes && pattern.annotatedNodes.length > 0
        ? (pattern.annotatedEdges ?? []).filter((edge) => recordNodeIds.has(edge.a) && recordNodeIds.has(edge.b))
        : pattern.edges;

    const now = Date.now();
    const storedPattern: StoredPattern = {
      signature: recordSignature,
      nodes: recordNodes,
      edges: recordEdges,
      groups,
      geometryPoints,
      updatedAt: now,
    };
    setPatterns((prev) => {
      const rest = prev.filter((p) => p.signature !== recordSignature);
      return [...rest, storedPattern];
    });
    setMatchedPattern(storedPattern);
    const api = getElectronApi();
    let databaseSaveError = "";
    if (api) {
      try {
        const dbResult = await api.saveCadGeometryPattern(JSON.stringify(storedPattern));
        if (!dbResult.success) databaseSaveError = dbResult.message || "未知错误";
      } catch (e) {
        databaseSaveError = e instanceof Error ? e.message : String(e);
      }
    }
    setHint(
      databaseSaveError
        ? `图案已记录，但数据库保存失败：${databaseSaveError}`
        : `已记录图案（${groups.length} 组标注配对、${recordNodes.length} 个有标注线条，签名 ${shortSignature(recordSignature)}）`,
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
        界面版本 v8：攻牙尺寸贴在当前图形旁，不再被旧记录坐标拧飞
      </p>
      <p className="toolbar-muted">
        在 AutoCAD 中预选线条、圆弧和<b>对应尺寸标注</b>，再点击读取。<b>靠几何自身识别</b>：
        读取本次真实尺寸标注的文字与公差。一个标注可对应一个或多个线条；
        整组线条按<b>拓扑签名</b>记录为图案（记录只存拓扑+文字+公差，不存尺寸值；<b>没标的不用记录</b>——
        只有本次真实尺寸标注对应的组才写入记录），
        下次遇到相同拓扑自动识别并按当前几何重算数值，可在 CAD 创建带公差的真实标注。
        攻牙剖视请把螺纹虚线、底孔和钻尖选上（中心线、外轮廓等多出来的线会自动从拓扑里剔除）。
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
          title="记录当前图案：只记录本次真实尺寸标注对应的组"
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
          disabled={busy || !currentPattern || visibleAnnotations.length === 0}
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
              {visibleAnnotations.map((a) => {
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
          {visibleAnnotations.length === 0 ? (
            <p className="toolbar-muted" style={{ padding: 12 }}>
              请在 AutoCAD 中预选线条/圆弧和真实尺寸标注后点击“识别当前选择”。
            </p>
          ) : null}
        </div>

        <CadGeometryVisualizer
          items={currentItems}
          annotations={visibleAnnotations}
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
          <strong>
            已保存拓扑图案（{patterns.length}）
            <span className="toolbar-muted" style={{ marginLeft: 8, fontWeight: 400, fontSize: 12 }}>
              点击缩略图放大查看
            </span>
          </strong>
          <input
            className="workflow-input"
            style={{ width: 230 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="筛选标注/签名…"
          />
        </div>
        <div className="workflow-table-wrap" style={{ maxHeight: 360, overflow: "auto", marginTop: 8 }}>
          <table className="workflow-table">
            <thead>
              <tr><th>图案（线条数）</th><th>标注配对</th><th>更新时间</th><th>操作</th></tr>
            </thead>
            <tbody>
              {matches.map((p) => (
                <tr key={p.signature}>
                  <td>
                    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <PatternThumbButton pattern={p} onOpen={() => setViewedPattern(p)} />
                      <div>
                        <code>{shortSignature(p.signature)}</code>
                        <div className="toolbar-muted">（{p.nodes.length} 线条）</div>
                      </div>
                    </div>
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
        {viewedPattern ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="图案绘制窗口"
            style={{
              position: "fixed", inset: 0, zIndex: 30, background: "rgba(15, 23, 42, .35)",
              display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
            }}
            onMouseDown={(e) => { if (e.target === e.currentTarget) setViewedPattern(null); }}
          >
            <div style={{ width: "min(1080px, 96vw)", maxHeight: "92vh", overflow: "auto", background: "#fff", borderRadius: 10, boxShadow: "0 18px 60px rgba(15,23,42,.25)", padding: 18 }}>
              <div className="toolbar-row" style={{ justifyContent: "space-between" }}>
                <div>
                  <strong>图案绘制窗口</strong>{" "}<code>{shortSignature(viewedPattern.signature)}</code>
                  <div className="toolbar-muted" style={{ marginTop: 4 }}>
                    {viewedPattern.nodes.length} 个线条节点 · {viewedPattern.groups.length} 组标注配对 · 更新于 {new Date(viewedPattern.updatedAt).toLocaleString()}
                  </div>
                </div>
                <button type="button" className="btn btn--small" onClick={() => setViewedPattern(null)}>关闭</button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(560px, 1fr) minmax(280px, .7fr)", gap: 18, marginTop: 14, alignItems: "start" }}>
                <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 10, background: "#fbfcfe", overflowX: "auto" }}>
                  <CadGeometryVisualizer
                    items={viewedPreview?.items ?? []}
                    annotations={viewedPreview?.annotations ?? []}
                    selectedId={selectedAnnotationId}
                    onSelect={setSelectedAnnotationId}
                  />
                </div>
                <div>
                  <strong>节点明细</strong>
                  <div className="workflow-table-wrap" style={{ maxHeight: 240, overflow: "auto", marginTop: 8 }}>
                    <table className="workflow-table">
                      <thead><tr><th>节点</th><th>类型</th><th>长度</th><th>连接度</th></tr></thead>
                      <tbody>{viewedPattern.nodes.map((n) => <tr key={n.id}><td><code>{n.id}</code></td><td>{typeLabel(n.type)}</td><td>{n.length.toFixed(3)} mm</td><td>{n.degree}</td></tr>)}</tbody>
                    </table>
                  </div>
                  <strong style={{ display: "block", marginTop: 16 }}>标注配对</strong>
                  <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
                    {viewedPattern.groups.map((g, i) => (
                      <div key={`${g.text}-${i}`} style={{ padding: "7px 9px", border: "1px solid #e2e8f0", borderRadius: 6 }}>
                        <strong>{g.text}</strong>{g.hasTolerance ? <span className="toolbar-muted"> {g.toleranceText || "±"}</span> : null}
                        <div className="toolbar-muted">→ {g.geometryIds.join(", ")}</div>
                      </div>
                    ))}
                    {viewedPattern.groups.length === 0 ? <span className="toolbar-muted">暂无标注配对</span> : null}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
