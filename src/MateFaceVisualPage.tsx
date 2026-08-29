import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import type { AssemblyComponentPointCloudRow } from "./mateAnnotationTypes";
import { BACKGROUND_COLOR } from "./mateAnnotationPointCloudVisual";
import PartFacePointCloudViewer from "./PartFacePointCloudViewer";
import MateFaceGlbViewer from "./MateFaceGlbViewer";
import type { PartFaceCloudRow } from "./partFaceAnnotationTypes";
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
  meshVertices?: number[][];
  meshIndices?: number[];
  loops?: Array<{ isOuter?: boolean; points?: number[][] }>;
};

function getField(o: Record<string, unknown>, name: string): unknown {
  if (name in o) return o[name];
  const key = Object.keys(o).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? o[key] : undefined;
}

function parseIndexList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  const walk = (item: unknown) => {
    if (Array.isArray(item)) {
      for (const x of item) walk(x);
      return;
    }
    const n = Number(item);
    if (Number.isFinite(n)) out.push(Math.trunc(n));
  };
  walk(raw);
  return out;
}

function parseLoops(raw: unknown): Array<{ isOuter?: boolean; points: number[][] }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ isOuter?: boolean; points: number[][] }> = [];
  for (const item of raw) {
    const o = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!o) continue;
    const points = parseNumberGrid(getField(o, "points"));
    if (points.length < 2) continue;
    out.push({
      isOuter: getField(o, "isOuter") !== false,
      points,
    });
  }
  return out;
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
    meshVertices: parseNumberGrid(getField(o, "meshVertices")),
    meshIndices: parseIndexList(getField(o, "meshIndices")),
    loops: parseLoops(getField(o, "loops")),
  };
}

function normalizeComponentCloud(raw: unknown): AssemblyComponentPointCloudRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const points = parseNumberGrid(getField(o, "points"));
  const meshVertices = parseNumberGrid(getField(o, "meshVertices"));
  const meshIndices = parseIndexList(getField(o, "meshIndices"));
  const rawGroups = getField(o, "bodyPointGroups");
  const bodyPointGroups = Array.isArray(rawGroups)
    ? rawGroups.map((group) => parseNumberGrid(group)).filter((group) => group.length >= 2)
    : undefined;
  return {
    componentName: typeof getField(o, "componentName") === "string" ? (getField(o, "componentName") as string) : "",
    componentPath: typeof getField(o, "componentPath") === "string" ? (getField(o, "componentPath") as string) : "",
    glbPath: typeof getField(o, "glbPath") === "string" ? (getField(o, "glbPath") as string) : undefined,
    points: points.length > 0 ? points : undefined,
    bodyPointGroups,
    meshVertices: meshVertices.length > 0 ? meshVertices : undefined,
    meshIndices: meshIndices.length >= 3 ? meshIndices : undefined,
    isAnnotated: false,
  };
}

function toPartFaceRows(
  rows: MateFaceVisualRow[],
  backgrounds: AssemblyComponentPointCloudRow[],
): PartFaceCloudRow[] {
  const faces: PartFaceCloudRow[] = [];
  backgrounds.forEach((comp, i) => {
    const rawVertices = comp.meshVertices ?? [];
    const rawIndices = comp.meshIndices ?? [];
    const rawPoints = comp.points ?? [];
    const meshVertices = rawVertices;
    const meshIndices = rawIndices;
    if ((meshVertices.length < 3 || meshIndices.length < 3) && (comp.points?.length ?? 0) === 0) return;
    faces.push({
      partName: comp.componentName,
      partPath: comp.componentPath,
      bodyName: "零件外形",
      faceIndex: -1 - i,
      faceType: "外形",
      areaMm2: 0,
      meshVertices,
      meshIndices,
      loops: (comp.bodyPointGroups ?? []).map((points) => ({ isOuter: true, points })),
      points: rawPoints,
      faceLabel: "",
      colorHex: BACKGROUND_COLOR,
      isBackground: true,
    });
  });
  rows.forEach((row, i) => {
    const meshVertices = row.meshVertices ?? [];
    let meshIndices = row.meshIndices && row.meshIndices.length >= 3 ? row.meshIndices : undefined;
    if (!meshIndices && meshVertices.length >= 3 && meshVertices.length % 3 === 0) {
      meshIndices = meshVertices.map((_, idx) => idx);
    }
    const loops = (row.loops ?? [])
      .map((loop) => ({
        isOuter: loop.isOuter !== false,
        points: loop.points ?? [],
      }))
      .filter((loop) => loop.points.length >= 2);
    if (meshVertices.length === 0 && loops.length === 0 && !(row.points && row.points.length > 0)) {
      return;
    }
    faces.push({
      partName: row.componentName,
      partPath: row.componentPath,
      bodyName: row.mateName || "mate",
      faceIndex: i,
      faceType: row.entityType,
      areaMm2: 0,
      points: row.points,
      pointCount: row.pointCount,
      loops,
      meshVertices: meshVertices.length > 0 ? meshVertices : undefined,
      meshIndices,
      faceLabel: `${row.entityType} · ${row.mateType} ${row.mateName}`.trim(),
      colorHex: row.colorHex || "#2563eb",
      isBackground: false,
    });
  });
  return faces;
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

/** 与 MateFaceGlbViewer.faceKey 同一格式：bodyName\0faceIndex */
function faceKeyOf(face: PartFaceCloudRow): string {
  return `${face.bodyName}\0${face.faceIndex}`;
}

function sourceLabel(source: string): string {
  switch (source) {
    case "visualize_mate_faces":
      return "采样";
    case "copy_mated":
      return "邻格复制";
    case "copy_target":
      return "装配拟用面";
    case "planned_mate":
      return "配合前拟用面";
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
  previews: Array<{ mateName: string; mateType: string; componentNames: string[]; highlightedComponent: string; screenshotDataUrl: string }>;
} {
  const rows = Array.isArray(res.mateFaceVisualRows)
    ? res.mateFaceVisualRows.map((row) => normalizeRow(row)).filter((row): row is MateFaceVisualRow => row != null)
    : [];
  const clouds = Array.isArray(res.assemblyComponentPointClouds)
    ? res.assemblyComponentPointClouds
        .map((row) => normalizeComponentCloud(row))
        .filter((row): row is AssemblyComponentPointCloudRow => row != null)
    : [];
  const previews = Array.isArray(res.mateFaceVisualPreviews)
    ? res.mateFaceVisualPreviews.filter((p) => !!p?.screenshotDataUrl)
    : [];
  return { rows, clouds, previews };
}

function localImageSrc(path: string): string {
  const normalized = path.trim().replace(/\\/g, "/");
  return normalized ? `file:///${encodeURI(normalized)}` : "";
}

export default function MateFaceVisualPage() {
  const [keyword, setKeyword] = useState("11齿26节-22");
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState("输入零件名后点「采样点云」。灰色是零件外形，彩色是配合选中的面/边/点。");
  const [rows, setRows] = useState<MateFaceVisualRow[]>([]);
  const [backgrounds, setBackgrounds] = useState<AssemblyComponentPointCloudRow[]>([]);
  const [history, setHistory] = useState<MateFaceHistoryRow[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState("");
  const [selectedFaceKey, setSelectedFaceKey] = useState<string | null>(null);
  const [nativePreview, setNativePreview] = useState("");
  const [installPreview, setInstallPreview] = useState<{
    planId: string;
    planLines: string[];
    screenshot: string;
    rows: MateFaceVisualRow[];
    clouds: AssemblyComponentPointCloudRow[];
  } | null>(null);
  const [installBusy, setInstallBusy] = useState(false);
  const [installMsg, setInstallMsg] = useState("");

  // 以「配合零件面」为基本单位：每个零件的每个配合面各出一个面片预览。
  const faceRows = useMemo(() => toPartFaceRows(rows, backgrounds), [rows, backgrounds]);
  const matedFaces = useMemo(() => faceRows.filter((face) => !face.isBackground), [faceRows]);
  const glbBackgrounds = useMemo(() => backgrounds.filter((background) => !!background.glbPath), [backgrounds]);
  const viewerRefs = useRef(new Map<string, HTMLDivElement>());

  useEffect(() => {
    setSelectedFaceKey(null);
  }, [activeHistoryId, rows]);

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
      setNativePreview(
        typeof res.screenshotDataUrl === "string"
          ? res.screenshotDataUrl
          : typeof res.screenshotPath === "string"
            ? res.screenshotPath
            : "",
      );
      setActiveHistoryId(typeof res.mateFaceVisualHistoryId === "string" ? res.mateFaceVisualHistoryId : "");
      setHint(res.message || (res.success ? "ok" : "失败"));
      await loadHistory();
    } catch (err) {
      setHint(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [keyword, loadHistory]);

  // 装配预览：先看拟安装面，确认后才真正邻格复制装配。
  const previewFaceRows = useMemo(
    () => (installPreview ? toPartFaceRows(installPreview.rows, installPreview.clouds) : []),
    [installPreview],
  );

  const runInstallPreview = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      setInstallMsg("无 SolidWorks 桥：请启动 SolidWorks 并加载插件");
      return;
    }
    setInstallBusy(true);
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        { action: "copy_mated_component_adjacent", keyword: keyword.trim() },
        { userInitiated: true },
      );
      if (!res.copyPlanId) {
        setInstallPreview(null);
        setInstallMsg(res.message || "未返回装配计划");
        return;
      }
      const parsed = applyVisualResult(res);
      setInstallPreview({
        planId: res.copyPlanId,
        planLines: Array.isArray(res.assemblyPlanLines)
          ? res.assemblyPlanLines.filter((line) => typeof line === "string")
          : [],
        screenshot: typeof res.screenshotDataUrl === "string" ? res.screenshotDataUrl : "",
        rows: parsed.rows,
        clouds: parsed.clouds,
      });
      setInstallMsg(res.message || "已解析装配计划，请核对拟安装面");
    } catch (err) {
      setInstallPreview(null);
      setInstallMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallBusy(false);
    }
  }, [keyword]);

  const confirmInstall = useCallback(async () => {
    if (!installPreview) return;
    setInstallBusy(true);
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        { action: "copy_mated_component_adjacent", keyword: keyword.trim(), copyPlanId: installPreview.planId },
        { userInitiated: true },
      );
      setInstallMsg(res.message || (res.success ? "装配完成" : "装配失败"));
      setInstallPreview(null);
      if (res.success) {
        const next = applyVisualResult(res);
        if (next.rows.length > 0 || next.clouds.length > 0) {
          setRows(next.rows);
          setBackgrounds(next.clouds);
        }
        await loadHistory();
      }
    } catch (err) {
      setInstallMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallBusy(false);
    }
  }, [installPreview, keyword, loadHistory]);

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
        setNativePreview(
          typeof res.screenshotDataUrl === "string"
            ? res.screenshotDataUrl
            : typeof res.screenshotPath === "string"
              ? res.screenshotPath
              : "",
        );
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
            以配合零件面为单位：每个零件的每个配合面各出一个面片预览。灰色是零件完整外形，琥珀色是当前核对的面，其余配合面按颜色浮于其上。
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

      <section className="mate-annotation-preview" style={{ marginBottom: 12 }}>
        <h2 className="mate-annotation-preview-title">
          装配预览 · 邻格复制
          <span className="mate-annotation-preview-meta">
            {installPreview ? "待确认：请核对拟安装面" : "先预览拟安装面，确认后才装配"}
          </span>
        </h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <button type="button" className="part-drawing-btn" disabled={installBusy} onClick={() => void runInstallPreview()}>
            {installBusy ? "解析中…" : "预览安装面"}
          </button>
          <button
            type="button"
            className="part-drawing-btn"
            disabled={installBusy || !installPreview}
            onClick={() => void confirmInstall()}
          >
            确认装配
          </button>
          <button
            type="button"
            className="part-drawing-btn"
            disabled={installBusy || !installPreview}
            onClick={() => {
              setInstallPreview(null);
              setInstallMsg("已取消，未装配");
            }}
          >
            取消
          </button>
        </div>
        {installMsg ? <p className="part-drawing-bridge-hint" style={{ margin: "0 0 8px" }}>{installMsg}</p> : null}
        {installPreview ? (
          <div style={{ display: "grid", gap: 10, alignContent: "start", flex: 1, minHeight: 0, maxHeight: "45dvh", overflowY: "auto" }}>
            <ul className="mate-face-legend">
              {installPreview.planLines.map((line, i) => (
                <li key={`${line}-${i}`}><span>{line}</span></li>
              ))}
            </ul>
            {installPreview.screenshot ? (
              <img
                src={installPreview.screenshot}
                alt="SolidWorks 拟安装面高亮截图"
                style={{ display: "block", width: "100%", maxHeight: 360, objectFit: "contain", background: "#f8fafc" }}
              />
            ) : null}
            {installPreview.clouds
              .filter((background) => !!background.glbPath)
              .map((background) => (
                <MateFaceGlbViewer
                  key={`${background.componentName}\0${background.componentPath}`}
                  title={`${background.componentName} · 拟安装面`}
                  glbPath={background.glbPath!}
                  faces={previewFaceRows.filter(
                    (face) => !face.isBackground && face.partName === background.componentName,
                  )}
                  selectedKey={null}
                  onSelect={() => {}}
                />
              ))}
          </div>
        ) : null}
      </section>

      <div className="mate-annotation-work">
        <div className="mate-annotation-preview-grid">
          <section className="mate-annotation-preview">
            <h2 className="mate-annotation-preview-title">
              面片预览
              <span className="mate-annotation-preview-meta">
                {glbBackgrounds.length} 个零件 · {matedFaces.length} 个配合面
              </span>
            </h2>
            {glbBackgrounds.length > 0 ? (
              <div style={{ display: "grid", gap: 12, alignContent: "start", flex: 1, minHeight: 0, overflowY: "auto" }}>
                {glbBackgrounds.flatMap((background) =>
                  matedFaces
                    .filter((face) => face.partName === background.componentName)
                    .map((face) => {
                      const key = faceKeyOf(face);
                      return (
                        <div
                          key={key}
                          ref={(el) => {
                            if (el) viewerRefs.current.set(key, el);
                            else viewerRefs.current.delete(key);
                          }}
                        >
                          <MateFaceGlbViewer
                            title={`${background.componentName} · ${face.faceLabel || face.faceType || "配合面"}`}
                            glbPath={background.glbPath!}
                            faces={[face]}
                            primaryKey={key}
                            selectedKey={selectedFaceKey}
                            onSelect={setSelectedFaceKey}
                          />
                        </div>
                      );
                    }),
                )}
              </div>
            ) : faceRows.length > 0 ? (
              <PartFacePointCloudViewer
                faces={faceRows}
                selectedKey={selectedFaceKey}
                onSelect={setSelectedFaceKey}
              />
            ) : nativePreview ? (
              <img
                src={nativePreview.startsWith("data:image/") ? nativePreview : localImageSrc(nativePreview)}
                alt="SolidWorks 原生配合面高亮截图"
                style={{ display: "block", width: "100%", maxHeight: 560, objectFit: "contain", background: "#f8fafc" }}
              />
            ) : (
              <p className="mate-annotation-preview-empty">尚未采样。点「采样点云」。</p>
            )}
          </section>
          <section className="mate-annotation-preview">
            <h2 className="mate-annotation-preview-title">
              配合面
              <span className="mate-annotation-preview-meta">{matedFaces.length} 个</span>
            </h2>
            {matedFaces.length === 0 ? (
              <p className="mate-annotation-preview-empty">无</p>
            ) : (
              <ul className="mate-face-part-list">
                {matedFaces.map((face) => {
                  const key = faceKeyOf(face);
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        className={`mate-face-history-item${key === selectedFaceKey ? " is-active" : ""}`}
                        disabled={loading}
                        onClick={() => {
                          setSelectedFaceKey(key);
                          viewerRefs.current.get(key)?.scrollIntoView({ behavior: "smooth", block: "start" });
                        }}
                      >
                        <strong>{face.partName} · {face.faceType || "面"}</strong>
                        <span>{face.faceLabel || face.bodyName}</span>
                      </button>
                    </li>
                  );
                })}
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
