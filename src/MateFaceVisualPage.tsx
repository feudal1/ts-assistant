import { useCallback, useEffect, useMemo, useState } from "react";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import type { AssemblyComponentPointCloudRow, RegisteredMateRow } from "./mateAnnotationTypes";
import {
  BACKGROUND_COLOR,
  parsePoints,
  type MatePointCloudLayer,
  type Point3,
} from "./mateAnnotationPointCloudVisual";
import MatePointCloudViewer from "./MatePointCloudViewer";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

export type MateFaceVisualRow = {
  mateName: string;
  mateType: string;
  componentName: string;
  componentPath: string;
  entityType: string;
  colorHex: string;
  pointCount: number;
  points?: number[][];
};

function getField(o: Record<string, unknown>, name: string): unknown {
  if (name in o) return o[name];
  const key = Object.keys(o).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? o[key] : undefined;
}

function parseNumberGrid(raw: unknown): number[][] {
  if (!Array.isArray(raw)) return [];
  const out: number[][] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 3) continue;
    const x = Number(item[0]);
    const y = Number(item[1]);
    const z = Number(item[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    out.push([x, y, z]);
  }
  return out;
}

function normalizeRow(raw: unknown): MateFaceVisualRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const mateName = typeof getField(o, "mateName") === "string" ? (getField(o, "mateName") as string) : "";
  const componentName =
    typeof getField(o, "componentName") === "string" ? (getField(o, "componentName") as string) : "";
  if (!mateName.trim() && !componentName.trim()) return null;
  return {
    mateName,
    mateType: typeof getField(o, "mateType") === "string" ? (getField(o, "mateType") as string) : "",
    componentName,
    componentPath: typeof getField(o, "componentPath") === "string" ? (getField(o, "componentPath") as string) : "",
    entityType: typeof getField(o, "entityType") === "string" ? (getField(o, "entityType") as string) : "",
    colorHex: typeof getField(o, "colorHex") === "string" ? (getField(o, "colorHex") as string) : "#2563eb",
    pointCount: typeof getField(o, "pointCount") === "number" ? (getField(o, "pointCount") as number) : 0,
    points: parseNumberGrid(getField(o, "points")),
  };
}

function normalizeComponentCloud(raw: unknown): AssemblyComponentPointCloudRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const points = parseNumberGrid(getField(o, "points"));
  return {
    componentName: typeof getField(o, "componentName") === "string" ? (getField(o, "componentName") as string) : "",
    componentPath: typeof getField(o, "componentPath") === "string" ? (getField(o, "componentPath") as string) : "",
    points: points.length > 0 ? points : undefined,
    isAnnotated: false,
  };
}

function rowsToMates(rows: MateFaceVisualRow[]): RegisteredMateRow[] {
  const map = new Map<string, RegisteredMateRow>();
  for (const row of rows) {
    const key = row.mateName.trim() || `mate-${map.size}`;
    let mate = map.get(key);
    if (!mate) {
      mate = {
        mateName: row.mateName,
        mateType: row.mateType,
        alignment: "",
        mateValueUnit: "",
        registeredAt: "",
        entities: [],
      };
      map.set(key, mate);
    }
    mate.entities.push({
      componentName: row.componentName,
      componentPath: row.componentPath,
      entityType: row.entityType,
      recordMode: "pointcloud",
      bodyName: "",
      faceIndex: mate.entities.length,
      faceType: row.entityType,
      wlLabel: "",
      area: 0,
      pointCount: row.pointCount,
      points: row.points,
      partCategoryType: `${row.mateName} · ${row.componentName} ${row.entityType}`.trim(),
    });
  }
  return [...map.values()];
}

function buildLayers(
  rows: MateFaceVisualRow[],
  backgrounds: AssemblyComponentPointCloudRow[],
): MatePointCloudLayer[] {
  const layers: MatePointCloudLayer[] = [];
  const bgPts: Point3[][] = [];
  const allBg: Point3[] = [];
  for (const comp of backgrounds) {
    const pts = parsePoints(comp.points);
    if (pts.length === 0) continue;
    bgPts.push(pts);
    allBg.push(...pts);
  }
  if (allBg.length > 0) {
    layers.push({
      label: "零件外形",
      points: allBg,
      color: BACKGROUND_COLOR,
      muted: true,
      componentPoints: bgPts,
    });
  }

  for (const row of rows) {
    const points = parsePoints(row.points);
    if (points.length === 0) continue;
    layers.push({
      label: `${row.mateName} · ${row.componentName} ${row.entityType}`.trim(),
      points,
      color: row.colorHex || "#2563eb",
      componentPoints: [points],
    });
  }
  return layers;
}

type MateFaceHistoryRow = {
  id: string;
  createdAt: string;
  source: string;
  keyword: string;
  assemblyPath: string;
  previewPng: string;
  entityCount: number;
  summary: string;
};

function sourceLabel(source: string): string {
  switch (source) {
    case "visualize_mate_faces":
      return "采样";
    case "copy_mated":
      return "邻格复制";
    case "stagger_target":
      return "错层拟用面";
    case "stagger_after":
      return "错层后";
    case "restore_mate":
      return "恢复配合";
    default:
      return source || "其它";
  }
}

function normalizeHistory(raw: unknown): MateFaceHistoryRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const id = typeof getField(o, "id") === "string" ? (getField(o, "id") as string) : "";
  if (!id.trim()) return null;
  return {
    id,
    createdAt: typeof getField(o, "createdAt") === "string" ? (getField(o, "createdAt") as string) : "",
    source: typeof getField(o, "source") === "string" ? (getField(o, "source") as string) : "",
    keyword: typeof getField(o, "keyword") === "string" ? (getField(o, "keyword") as string) : "",
    assemblyPath: typeof getField(o, "assemblyPath") === "string" ? (getField(o, "assemblyPath") as string) : "",
    previewPng: typeof getField(o, "previewPng") === "string" ? (getField(o, "previewPng") as string) : "",
    entityCount: typeof getField(o, "entityCount") === "number" ? (getField(o, "entityCount") as number) : 0,
    summary: typeof getField(o, "summary") === "string" ? (getField(o, "summary") as string) : "",
  };
}

function applyVisualResult(res: SwCommandBridgeResult): {
  rows: MateFaceVisualRow[];
  clouds: AssemblyComponentPointCloudRow[];
} {
  const rows = Array.isArray(res.mateFaceVisualRows)
    ? res.mateFaceVisualRows.map((row) => normalizeRow(row)).filter((row): row is MateFaceVisualRow => row != null)
    : [];
  const clouds = Array.isArray(res.assemblyComponentPointClouds)
    ? res.assemblyComponentPointClouds
        .map((row) => normalizeComponentCloud(row))
        .filter((row): row is AssemblyComponentPointCloudRow => row != null)
    : [];
  return { rows, clouds };
}

export default function MateFaceVisualPage() {
  const [keyword, setKeyword] = useState("11齿26节-22");
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState("输入零件名后点「采样点云」。灰色是零件外形，彩色是配合选中的面/边/点。");
  const [rows, setRows] = useState<MateFaceVisualRow[]>([]);
  const [backgrounds, setBackgrounds] = useState<AssemblyComponentPointCloudRow[]>([]);
  const [history, setHistory] = useState<MateFaceHistoryRow[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState("");

  const mates = useMemo(() => rowsToMates(rows), [rows]);
  const layers = useMemo(() => buildLayers(rows, backgrounds), [rows, backgrounds]);

  const loadHistory = useCallback(async () => {
    if (!isSwBridgeAvailable()) return;
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        { action: "list_mate_face_visuals", limit: 40 },
        { userInitiated: false },
      );
      const next = Array.isArray(res.mateFaceVisualHistoryRows)
        ? res.mateFaceVisualHistoryRows
            .map((row) => normalizeHistory(row))
            .filter((row): row is MateFaceHistoryRow => row != null)
        : [];
      setHistory(next);
    } catch {
      // 列表失败不影响当前预览
    }
  }, []);

  const runVisualize = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      setHint("无 SolidWorks 桥：请启动 SolidWorks 并加载插件");
      return;
    }
    setLoading(true);
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        {
          action: "visualize_mate_faces",
          keyword: keyword.trim(),
        },
        { userInitiated: true },
      );
      const next = applyVisualResult(res);
      setRows(next.rows);
      setBackgrounds(next.clouds);
      setActiveHistoryId(typeof res.mateFaceVisualHistoryId === "string" ? res.mateFaceVisualHistoryId : "");
      setHint(res.message || (res.success ? "ok" : "失败"));
      await loadHistory();
    } catch (err) {
      setHint(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [keyword, loadHistory]);

  const openHistory = useCallback(
    async (id: string) => {
      if (!isSwBridgeAvailable() || !id.trim()) return;
      setLoading(true);
      try {
        const res: SwCommandBridgeResult = await swBridgeRequest(
          { action: "read_mate_face_visual", argument: id.trim() },
          { userInitiated: true },
        );
        const next = applyVisualResult(res);
        setRows(next.rows);
        setBackgrounds(next.clouds);
        setActiveHistoryId(id.trim());
        setHint(res.message || (res.success ? "ok" : "失败"));
      } catch (err) {
        setHint(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!isSwBridgeAvailable()) return;
    void loadHistory();
    void runVisualize();
    // 仅进入页面时采一次；改关键字后需手动点采样
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="part-drawing-page mate-annotation-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">配合面核对</h1>
          <p className="part-drawing-subtitle">
            灰色为零件外形，彩色为配合选中的面。加配合会自动存一条历史，点右侧即可回看。不改 SolidWorks 里的零件颜色。
          </p>
        </div>
        <div className="part-drawing-actions">
          <input
            className="part-drawing-search"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="零件名关键字，如 11齿26节-22"
            onKeyDown={(e) => {
              if (e.key === "Enter") void runVisualize();
            }}
          />
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading}
            onClick={() => void runVisualize()}
          >
            {loading ? "采样中…" : "采样点云"}
          </button>
        </div>
      </header>

      <p className="part-drawing-bridge-hint">{hint}</p>

      <div className="mate-annotation-work">
        <div className="mate-annotation-preview-grid">
          <section className="mate-annotation-preview">
            <h2 className="mate-annotation-preview-title">
              点云预览
              <span className="mate-annotation-preview-meta">
                {backgrounds.length} 零件 · {rows.length} 个配合实体
              </span>
            </h2>
            {layers.length > 0 ? (
              <MatePointCloudViewer mates={mates} layersOverride={layers} />
            ) : (
              <p className="mate-annotation-preview-empty">尚未采样。点「采样点云」。</p>
            )}
          </section>
          <section className="mate-annotation-preview">
            <h2 className="mate-annotation-preview-title">图例</h2>
            {rows.length === 0 ? (
              <p className="mate-annotation-preview-empty">无</p>
            ) : (
              <ul className="mate-face-legend">
                <li>
                  <span className="mate-face-swatch" style={{ background: BACKGROUND_COLOR }} />
                  <span>零件外形</span>
                </li>
                {rows.map((row, i) => (
                  <li key={`${row.mateName}-${row.componentName}-${i}`}>
                    <span className="mate-face-swatch" style={{ background: row.colorHex }} />
                    <span>
                      <strong>{row.mateName}</strong> {row.mateType} · {row.componentName} · {row.entityType} ·{" "}
                      {row.pointCount} 点
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="mate-annotation-preview">
            <h2 className="mate-annotation-preview-title">
              历史记录
              <span className="mate-annotation-preview-meta">{history.length} 条</span>
            </h2>
            {history.length === 0 ? (
              <p className="mate-annotation-preview-empty">还没有历史。采样或加配合后会出现。</p>
            ) : (
              <ul className="mate-face-history">
                {history.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`mate-face-history-item${item.id === activeHistoryId ? " is-active" : ""}`}
                      disabled={loading}
                      onClick={() => void openHistory(item.id)}
                    >
                      <strong>
                        {sourceLabel(item.source)} · {item.keyword || "全部"}
                      </strong>
                      <span>
                        {item.createdAt} · {item.entityCount} 实体
                      </span>
                      <span>{item.summary}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
