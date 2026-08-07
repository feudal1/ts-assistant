import { useCallback, useEffect, useMemo, useState } from "react";
import { readAppCache, writeAppCache } from "./appLocalCache";
import { caxaBridgeRequest, isCaxaBridgeAvailable } from "./caxaMcpClient";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

type GeometryItem = {
  id: string;
  type: "line" | "arc" | string;
  length: number;
  annotation?: string;
  radius?: number;
  start?: number[];
  end?: number[];
  center?: number[];
  startAngle?: number;
  endAngle?: number;
};

type CaxaAnnotation = GeometryItem & {
  key: string;
  /** 用户在 CAXA 中看到的对应标注文字；mateName 保留用于已有配合记录兼容。 */
  annotation: string;
  mateName: string;
  mateType: string;
  templateId: string;
  tolerance: number;
  generated: boolean;
  updatedAt: number;
};

const CACHE_KEY = "caxa-geometry-annotations-v1";
const GEOMETRY_ACTION = "read_selected_geometry";

function parseGeometryResult(raw: string | undefined): GeometryItem[] {
  if (!raw) return [];
  const marker = "GEOMETRY_JSON:";
  const start = raw.indexOf(marker);
  if (start < 0) return [];
  const text = raw.slice(start + marker.length).trim();
  try {
    const parsed = JSON.parse(text) as { items?: unknown[] };
    if (!Array.isArray(parsed.items)) return [];
    return parsed.items.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const o = item as Record<string, unknown>;
      const length = Number(o.length);
      if (typeof o.id !== "string" || !Number.isFinite(length)) return [];
      return [{
        id: o.id,
        type: typeof o.type === "string" ? o.type : "unknown",
        length,
        radius: typeof o.radius === "number" ? o.radius : undefined,
        annotation: typeof o.annotation === "string" ? o.annotation : undefined,
        start: Array.isArray(o.start) ? o.start.map(Number) : undefined,
        end: Array.isArray(o.end) ? o.end.map(Number) : undefined,
        center: Array.isArray(o.center) ? o.center.map(Number) : undefined,
        startAngle: typeof o.startAngle === "number" ? o.startAngle : undefined,
        endAngle: typeof o.endAngle === "number" ? o.endAngle : undefined,
      } satisfies GeometryItem];
    });
  } catch {
    return [];
  }
}

function typeLabel(type: string): string {
  return type === "line" ? "线段" : type === "arc" ? "圆弧" : type;
}

function annotationLabel(row: Pick<CaxaAnnotation, "annotation" | "mateName">): string {
  return row.annotation?.trim() || row.mateName?.trim() || "未填写";
}

export default function CaxaAnnotationPage() {
  const [rows, setRows] = useState<CaxaAnnotation[]>([]);
  const [current, setCurrent] = useState<GeometryItem[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [tolerance, setTolerance] = useState("0.2");
  const [query, setQuery] = useState("");
  const [hint, setHint] = useState("尚未读取 CAXA 当前选集");
  const [busy, setBusy] = useState(false);
  const [selectedKey, setSelectedKey] = useState("");

  useEffect(() => {
    void readAppCache(CACHE_KEY).then((raw) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          setRows(parsed.flatMap((item) => {
            if (!item || typeof item !== "object") return [];
            const row = item as Partial<CaxaAnnotation>;
            const annotation = typeof row.annotation === "string" ? row.annotation : row.mateName ?? "";
            return [{ ...row, annotation, mateName: row.mateName ?? annotation } as CaxaAnnotation];
          }));
        }
      } catch { /* ignore malformed cache */ }
    });
  }, []);

  useEffect(() => {
    void writeAppCache(CACHE_KEY, JSON.stringify(rows));
  }, [rows]);

  const saveItemsWithAnnotations = useCallback((items: GeometryItem[]) => {
    const annotatedItems = items.filter((item) => item.annotation?.trim());
    if (annotatedItems.length === 0) return 0;
    const parsedTolerance = Math.max(0, Number(tolerance) || 0.2);
    const now = Date.now();
    setRows((previous) => {
      const next = [...previous];
      for (const item of annotatedItems) {
        const annotation = item.annotation!.trim();
        const row: CaxaAnnotation = {
          ...item,
          key: `${item.id}:${annotation}`,
          annotation,
          mateName: annotation,
          mateType: "尺寸标注",
          templateId: templateId.trim(),
          tolerance: parsedTolerance,
          generated: false,
          updatedAt: now,
        };
        const index = next.findIndex((existing) => existing.key === row.key);
        if (index >= 0) next[index] = row;
        else next.push(row);
      }
      return next;
    });
    return annotatedItems.length;
  }, [templateId, tolerance]);

  const readCurrent = useCallback(async () => {
    if (!isCaxaBridgeAvailable()) {
      setHint("未连接 CAXA 桥，请启动 CAXA 并加载 mycaxa.crx");
      return;
    }
    setBusy(true);
    try {
      const result = await caxaBridgeRequest({ action: GEOMETRY_ACTION }, { userInitiated: true });
      const itemsFromOutput = parseGeometryResult(result.output);
      const items = itemsFromOutput.length > 0 ? itemsFromOutput : parseGeometryResult(result.message);
      setCurrent(items);
      setHint(result.success
        ? `已读取 ${items.length} 个线条和对应标注，请点击“记录当前选集”保存`
        : result.message);
    } catch (error) {
      setHint(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, []);

  const recordCurrent = useCallback(() => {
    const savedCount = saveItemsWithAnnotations(current);
    setHint(savedCount > 0
      ? `已记录 ${savedCount} 个线条与对应标注`
      : "当前读取结果中没有可记录的对应标注，请确认线条和尺寸标注都已选中");
  }, [current, saveItemsWithAnnotations]);

  const generateMate = useCallback(async (row: CaxaAnnotation) => {
    if (!row.templateId || !isSwBridgeAvailable()) {
      setRows((previous) => previous.map((item) => item.key === row.key ? { ...item, generated: true } : item));
      setHint(`已标记「${row.mateName}」为待生成；填写 SW 配合模板 ID 后可自动重建`);
      return;
    }
    setBusy(true);
    try {
      const result = await swBridgeRequest({ action: "restore_mate_annotations", templateId: row.templateId }, { userInitiated: true });
      if (result.success) {
        setRows((previous) => previous.map((item) => item.key === row.key ? { ...item, generated: true } : item));
      }
      setHint(result.message || (result.success ? "配合已生成" : "配合生成失败"));
    } catch (error) {
      setHint(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => !q || [row.mateName, row.mateType, row.type, row.id].join(" ").toLowerCase().includes(q));
  }, [query, rows]);

  const currentMatched = useMemo(() => current.map((item) => {
    const candidates = rows.filter((row) => row.type === item.type && Math.abs(row.length - item.length) <= row.tolerance);
    return { item, candidates };
  }), [current, rows]);

  return (
    <div className="workflow-shell">
      <h2>CAXA 几何标注与配合</h2>
      <p className="toolbar-muted">先在 CAXA 中选中线条，读取后填写对应标注文字，再点击按钮保存线条与标注的对应关系。</p>
      <div className="toolbar-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" disabled={busy} onClick={() => void readCurrent()}>{busy ? "读取中…" : "读取当前选中线条和标注"}</button>
        <button type="button" className="btn btn--primary" disabled={busy || current.length === 0} onClick={recordCurrent}>记录当前选集</button>
        <input className="workflow-input" style={{ width: 150 }} value={templateId} onChange={(e) => setTemplateId(e.target.value)} placeholder="SW 模板 ID（可选）" />
        <label className="toolbar-muted">匹配容差 <input className="workflow-input" style={{ width: 70 }} type="number" min="0" step="0.05" value={tolerance} onChange={(e) => setTolerance(e.target.value)} /></label>
      </div>
      <p className="toolbar-muted" style={{ margin: "10px 0" }}>{hint}</p>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.3fr) minmax(280px, .7fr)", gap: 12, minHeight: 180 }}>
        <div className="workflow-table-wrap" style={{ maxHeight: 300, overflow: "auto" }}>
          <table className="workflow-table">
            <thead><tr><th>状态</th><th>图元</th><th>长度</th><th>识别结果</th><th /></tr></thead>
            <tbody>
              {currentMatched.map(({ item, candidates }) => {
                const match = candidates[0];
                return <tr key={`${item.id}-${item.length}`} onClick={() => setSelectedKey(match?.key ?? "")} style={{ cursor: "pointer", background: match ? "#f0f9eb" : undefined }}>
                  <td>{match ? "已标注" : "未标注"}</td><td>{typeLabel(item.type)} <code>{item.id}</code></td><td>{item.length.toFixed(3)} mm</td><td>{match ? `${annotationLabel(match)} · ${match.mateType}` : "—"}</td><td>{match ? <button type="button" className="btn btn--small" disabled={busy} onClick={(e) => { e.stopPropagation(); void generateMate(match); }}>{match.generated ? "已生成" : "生成配合"}</button> : null}</td>
                </tr>;
              })}
            </tbody>
          </table>
          {current.length === 0 ? <p className="toolbar-muted" style={{ padding: 12 }}>请在 CAXA 中同时预选线条和对应尺寸标注后点击读取。</p> : null}
        </div>
        <div style={{ border: "1px solid #e5e6eb", borderRadius: 8, padding: 12, background: "#fbfcfe" }}>
          <strong>当前识别概览</strong>
          <div style={{ height: 150, display: "flex", alignItems: "end", gap: 10, padding: "16px 8px 8px" }}>
            {current.map((item) => { const found = currentMatched.find((row) => row.item === item)?.candidates.length; const height = Math.max(12, Math.min(120, item.length / Math.max(...current.map((x) => x.length), 1) * 120)); return <div key={`${item.id}-bar`} title={`${typeLabel(item.type)} ${item.length.toFixed(3)} mm`} style={{ flex: 1, height, minWidth: 18, borderRadius: "4px 4px 0 0", background: found ? "#00b42a" : "#86909c" }} />; })}
          </div>
          <div className="toolbar-muted">绿色 = 已找到配合记录，灰色 = 尚未标注</div>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <div className="toolbar-row" style={{ justifyContent: "space-between" }}><strong>已保存标注（{matches.length}）</strong><input className="workflow-input" style={{ width: 230 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="筛选配合/图元…" /></div>
        <div className="workflow-table-wrap" style={{ maxHeight: 260, overflow: "auto", marginTop: 8 }}><table className="workflow-table"><thead><tr><th>图元组合</th><th>长度</th><th>对应标注</th><th>模板</th><th>更新时间</th></tr></thead><tbody>{matches.map((row) => <tr key={row.key} style={{ background: selectedKey === row.key ? "#e8f3ff" : undefined }} onClick={() => setSelectedKey(row.key)}><td>{typeLabel(row.type)} <code>{row.id}</code></td><td>{row.length.toFixed(3)} mm</td><td>{annotationLabel(row)} · {row.mateType}</td><td>{row.templateId || "—"}</td><td>{new Date(row.updatedAt).toLocaleString()}</td></tr>)}</tbody></table></div>
      </div>
    </div>
  );
}
