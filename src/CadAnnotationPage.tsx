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
  source: "dimension" | "recalled";
  hasTolerance?: boolean;
  toleranceText?: string;
  toleranceUpper?: number;
  toleranceLower?: number;
  /** 尺寸定义点（AutoCAD 捕捉点，WCS），用于可视化时把尺寸线画在真实测量位置 */
  defPoints?: number[][];
  /** 尺寸线位置点（WCS）：前端把尺寸线画在 AutoCAD 实际位置 */
  dimLinePoint?: number[];
  /** 旋转线性尺寸的测量方向（弧度，WCS）；无则按 defPoints 两点方向 */
  dimRotation?: number;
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
};

type StoredGroup = {
  text: string;
  measurement: number;
  geometryIds: string[];
  hasTolerance?: boolean;
  toleranceText?: string;
  toleranceUpper?: number;
  toleranceLower?: number;
  /** 尺寸方向信息（逆标注需要）：定义点（捕捉点）/尺寸线位置点/旋转角 */
  defPoints?: number[][];
  dimLinePoint?: number[];
  dimRotation?: number;
};

type StoredPattern = {
  signature: string;
  nodes: PatternNode[];
  groups: StoredGroup[];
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
      source: "dimension",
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
    } satisfies AnnotationGroup];
  });
}

function normalizePattern(raw: unknown): PatternInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const signature = typeof o.signature === "string" ? o.signature : "";
  if (!signature) return null;
  const nodes = Array.isArray(o.nodes)
    ? o.nodes.flatMap((n) => {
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
  return { signature, nodes };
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
          const measurement = Number(go.measurement);
          if (!text || !Number.isFinite(measurement)) return [];
          const upper = Number(go.toleranceUpper);
          const lower = Number(go.toleranceLower);
          return [{
            text,
            measurement,
            geometryIds: Array.isArray(go.geometryIds)
              ? go.geometryIds.filter((v): v is string => typeof v === "string")
              : [],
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
          } satisfies StoredGroup];
        })
      : [];
    return [{
      signature: pat.signature,
      nodes: pat.nodes,
      groups,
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

      const found = patternsRef.current.find((p) => p.signature === pattern.signature) ?? null;
      if (found) {
        // 识别到已记录图案：按长度映射线条，套用存库的标注↔线条配对
        const idMap = new Map<string, string>();
        const usedNew = new Set<string>();
        for (const node of found.nodes) {
          if (!node.id) continue;
          let best: GeometryItem | null = null;
          for (const it of items) {
            if (usedNew.has(it.id)) continue;
            const delta = Math.abs(it.length - node.length);
            if (delta > matchTolerance) continue;
            if (!best || delta < Math.abs(best.length - node.length)) best = it;
          }
          if (best) {
            idMap.set(node.id, best.id);
            usedNew.add(best.id);
          }
        }

        const groups: AnnotationGroup[] = annotations.map((a) => ({ ...a }));
        const usedDims = new Set<string>();
        let recalledCount = 0;
        for (const g of found.groups) {
          const newIds = g.geometryIds
            .map((id) => idMap.get(id))
            .filter((x): x is string => Boolean(x));
          if (newIds.length === 0) continue;
          const total = newIds.reduce(
            (sum, id) => sum + (items.find((it) => it.id === id)?.length ?? 0),
            0,
          );
          const dim = groups.find(
            (a) => !usedDims.has(a.id) && Math.abs(a.measurement - total) <= matchTolerance,
          );
          if (dim) {
            usedDims.add(dim.id);
            dim.geometryIds = newIds;
          } else {
            groups.push({
              id: `recall:${g.text}:${groups.length}`,
              text: g.text,
              measurement: g.measurement,
              geometryIds: newIds,
              source: "recalled",
              hasTolerance: g.hasTolerance,
              toleranceText: g.toleranceText,
              toleranceUpper: g.toleranceUpper,
              toleranceLower: g.toleranceLower,
              defPoints: g.defPoints,
              dimLinePoint: g.dimLinePoint,
              dimRotation: g.dimRotation,
            });
            recalledCount += 1;
          }
        }

        setCurrentAnnotations(groups);
        setMatchedPattern(found);
        setHint(
          `识别到已记录图案（${found.groups.length} 组标注配对；本次 ${annotations.length} 个标注、回忆 ${recalledCount} 个），请核对后记录`,
        );
      } else {
        setMatchedPattern(null);
        setHint(
          `新图案（${items.length} 个线条，签名 ${shortSignature(pattern.signature)}）：请核对标注↔线条配对后点击“记录当前图案”`,
        );
      }
    } catch (error) {
      setHint(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [matchTolerance]);

  const updateGroupGeometry = useCallback((id: string, value: string) => {
    const ids = value
      .split(/[,，;；\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    setCurrentAnnotations((prev) =>
      prev.map((a) => (a.id === id ? { ...a, geometryIds: ids } : a)),
    );
  }, []);

  const recordCurrent = useCallback(() => {
    if (!currentPattern) {
      setHint("当前读取没有拓扑图案；请先在 AutoCAD 中选中线条/圆弧（以及尺寸标注）后点击读取");
      return;
    }

    const groups: StoredGroup[] = currentAnnotations
      .filter((a) => a.text.trim().length > 0)
      .map((a) => ({
        text: a.text.trim(),
        measurement: a.measurement,
        geometryIds: [...a.geometryIds],
        hasTolerance: a.hasTolerance,
        toleranceText: a.toleranceText,
        toleranceUpper: a.toleranceUpper,
        toleranceLower: a.toleranceLower,
        defPoints: a.defPoints ? a.defPoints.map((dp) => [...dp]) : undefined,
        dimLinePoint: a.dimLinePoint ? [...a.dimLinePoint] : undefined,
        dimRotation: a.dimRotation,
      }));
    if (groups.length === 0) {
      setHint("当前结果没有标注文字；请在图面同时选中尺寸标注后再记录");
      return;
    }

    const now = Date.now();
    setPatterns((prev) => {
      const rest = prev.filter((p) => p.signature !== currentPattern.signature);
      return [
        ...rest,
        {
          signature: currentPattern.signature,
          nodes: currentPattern.nodes,
          groups,
          updatedAt: now,
        },
      ];
    });
    setMatchedPattern({
      signature: currentPattern.signature,
      nodes: currentPattern.nodes,
      groups,
      updatedAt: now,
    });
    setHint(`已记录图案（${groups.length} 组标注配对，签名 ${shortSignature(currentPattern.signature)}）`);
  }, [currentPattern, currentAnnotations]);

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
      <p className="toolbar-muted">
        在 AutoCAD 中预选线条、圆弧和对应尺寸标注，再点击读取。以<b>标注为主</b>记录：一个标注可对应一个或多个线条；
        整组线条按<b>拓扑签名</b>记录为图案，下次遇到相同拓扑自动识别并套用标注配对。
      </p>
      <p className="toolbar-muted" style={{ fontSize: 12 }}>
        当前请求目标：<code>{describeCadBridgeTarget()}</code>
      </p>
      <div className="toolbar-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" disabled={busy} onClick={() => void readCurrent()}>
          {busy ? "读取中…" : "读取当前选中线条和标注"}
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || !currentPattern || currentAnnotations.length === 0}
          onClick={recordCurrent}
        >
          记录当前图案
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
                <th>标注</th>
                <th>测量值</th>
                <th>公差</th>
                <th>对应线条（1..n，可编辑）</th>
                <th>来源</th>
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
                    </td>
                    <td>{a.text}</td>
                    <td>{a.measurement.toFixed(3)}</td>
                    <td>{a.hasTolerance ? a.toleranceText || "±" : "—"}</td>
                    <td>
                      <input
                        className="workflow-input"
                        style={{ width: 240 }}
                        value={a.geometryIds.join(", ")}
                        placeholder="线条 handle，逗号分隔"
                        onChange={(e) => updateGroupGeometry(a.id, e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </td>
                    <td>{a.source === "recalled" ? "图案回忆" : "本次尺寸"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {currentAnnotations.length === 0 ? (
            <p className="toolbar-muted" style={{ padding: 12 }}>
              请在 AutoCAD 中预选线条/圆弧和尺寸标注后点击读取。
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
              <tr><th>图案（线条数）</th><th>标注配对</th><th>更新时间</th></tr>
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
                </tr>
              ))}
              {legacy.map((l, i) => (
                <tr key={`legacy-${i}`}>
                  <td><span className="toolbar-muted">旧记录（未拓扑）</span></td>
                  <td>{l.text} → {l.geometryIds.join(", ")}</td>
                  <td>{new Date(l.updatedAt).toLocaleString()}</td>
                </tr>
              ))}
              {matches.length === 0 && legacy.length === 0 ? (
                <tr>
                  <td colSpan={3} className="toolbar-muted">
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
