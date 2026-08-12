import { useCallback, useEffect, useMemo, useState } from "react";
import { readAppCache, writeAppCache } from "./appLocalCache";
import {
  describeCadBridgeTarget,
  isCadBridgeAvailable,
  cadBridgeRequest,
} from "./cadMcpClient";
import type { CadCommandBridgeResult } from "./electronApiTypes";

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

type CadAnnotation = GeometryItem & {
  key: string;
  annotation: string;
  tolerance: number;
  updatedAt: number;
};

const CACHE_KEY = "cad-geometry-annotations-v1";
const GEOMETRY_ACTION = "read_selected_geometry";

function parseGeometryResult(raw: string | undefined): GeometryItem[] {
  if (!raw) return [];
  const marker = "GEOMETRY_JSON:";
  const start = raw.indexOf(marker);
  if (start < 0) return [];

  try {
    const parsed = JSON.parse(raw.slice(start + marker.length).trim()) as {
      items?: unknown[];
    };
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
        annotation: typeof o.annotation === "string" ? o.annotation : undefined,
        radius: typeof o.radius === "number" ? o.radius : undefined,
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

export default function CadAnnotationPage() {
  const [rows, setRows] = useState<CadAnnotation[]>([]);
  const [current, setCurrent] = useState<GeometryItem[]>([]);
  const [query, setQuery] = useState("");
  const [tolerance, setTolerance] = useState("0.2");
  const [hint, setHint] = useState("尚未读取 AutoCAD 当前选集");
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<CadCommandBridgeResult | null>(null);

  useEffect(() => {
    void readAppCache(CACHE_KEY).then((raw) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          setRows(parsed.flatMap((item) => {
            if (!item || typeof item !== "object") return [];
            const row = item as Partial<CadAnnotation>;
            if (typeof row.id !== "string" || typeof row.annotation !== "string") return [];
            return [{
              ...row,
              annotation: row.annotation,
              tolerance: typeof row.tolerance === "number" ? row.tolerance : 0.2,
              updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : Date.now(),
            } as CadAnnotation];
          }));
        }
      } catch {
      }
    });
  }, []);

  useEffect(() => {
    void writeAppCache(CACHE_KEY, JSON.stringify(rows));
  }, [rows]);

  const readCurrent = useCallback(async () => {
    if (!isCadBridgeAvailable()) {
      setHint("未连接 AutoCAD 桥，请启动 AutoCAD 并加载 cad_plugin");
      return;
    }

    setBusy(true);
    try {
      const result = await cadBridgeRequest({ action: GEOMETRY_ACTION }, { userInitiated: true });
      setLastResult(result);
      const outputItems = parseGeometryResult(result.output);
      const items = outputItems.length > 0 ? outputItems : parseGeometryResult(result.message);
      setCurrent(items);
      setHint(result.success
        ? `已读取 ${items.length} 个几何，请检查或补充对应标注后点击“记录当前选集”`
        : result.message);
    } catch (error) {
      setHint(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, []);

  const updateAnnotation = useCallback((id: string, annotation: string) => {
    setCurrent((previous) => previous.map((item) => item.id === id ? { ...item, annotation } : item));
  }, []);

  const recordCurrent = useCallback(() => {
    const parsedTolerance = Math.max(0, Number(tolerance) || 0.2);
    const annotatedItems = current.filter((item) => item.annotation?.trim());
    if (annotatedItems.length === 0) {
      setHint("当前结果没有对应标注；请在 AutoCAD 同时选中尺寸标注，或在表格中填写标注文字");
      return;
    }

    const now = Date.now();
    setRows((previous) => {
      const next = [...previous];
      for (const item of annotatedItems) {
        const annotation = item.annotation!.trim();
        const row: CadAnnotation = {
          ...item,
          annotation,
          key: `${item.id}:${annotation}`,
          tolerance: parsedTolerance,
          updatedAt: now,
        };
        const index = next.findIndex((existing) => existing.key === row.key);
        if (index >= 0) next[index] = row;
        else next.push(row);
      }
      return next;
    });
    setHint(`已记录 ${annotatedItems.length} 个 CAD 几何与标注对应关系`);
  }, [current, tolerance]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => !q || [row.annotation, row.type, row.id].join(" ").toLowerCase().includes(q));
  }, [query, rows]);

  const currentMatched = useMemo(() => current.map((item) => {
    const candidates = rows.filter((row) => row.type === item.type && Math.abs(row.length - item.length) <= row.tolerance);
    return { item, candidates };
  }), [current, rows]);

  return (
    <div className="workflow-shell">
      <h2>CAD 几何标注</h2>
      <p className="toolbar-muted">
        在 AutoCAD 中预选线条、圆弧和对应尺寸标注，再点击读取。CAD 使用正式的
        <code>UsePickSet + SelectImplied</code> 命令上下文；没有预选集时会提示你在图面中选取。
      </p>
      <p className="toolbar-muted" style={{ fontSize: 12 }}>
        当前请求目标：<code>{describeCadBridgeTarget()}</code>
      </p>
      <div className="toolbar-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" disabled={busy} onClick={() => void readCurrent()}>
          {busy ? "读取中…" : "读取当前选中线条和标注"}
        </button>
        <button type="button" className="btn btn--primary" disabled={busy || current.length === 0} onClick={recordCurrent}>
          记录当前选集
        </button>
        <label className="toolbar-muted">
          匹配容差
          <input className="workflow-input" style={{ width: 70, marginLeft: 6 }} type="number" min="0" step="0.05" value={tolerance} onChange={(e) => setTolerance(e.target.value)} />
        </label>
      </div>
      <p className="toolbar-muted" style={{ margin: "10px 0" }}>{hint}</p>

      <div className="workflow-table-wrap" style={{ maxHeight: 360, overflow: "auto" }}>
        <table className="workflow-table">
          <thead><tr><th>状态</th><th>图元</th><th>长度</th><th>对应标注</th><th>已有记录</th></tr></thead>
          <tbody>
            {currentMatched.map(({ item, candidates }) => (
              <tr key={`${item.id}-${item.length}`}>
                <td>{candidates.length > 0 ? "已匹配" : "未匹配"}</td>
                <td>{typeLabel(item.type)} <code>{item.id}</code></td>
                <td>{item.length.toFixed(3)} mm</td>
                <td>
                  <input
                    className="workflow-input"
                    value={item.annotation ?? ""}
                    onChange={(e) => updateAnnotation(item.id, e.target.value)}
                    placeholder="尺寸标注文字"
                  />
                </td>
                <td>{candidates[0]?.annotation ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {current.length === 0 ? <p className="toolbar-muted" style={{ padding: 12 }}>请在 AutoCAD 中预选对象后点击读取。</p> : null}
      </div>

      {lastResult ? (
        <details style={{ marginTop: 12 }}>
          <summary>查看最近一次 CAD 桥返回</summary>
          <pre style={{ maxHeight: 220, overflow: "auto", whiteSpace: "pre-wrap" }}>{JSON.stringify(lastResult, null, 2)}</pre>
        </details>
      ) : null}

      <div style={{ marginTop: 16 }}>
        <div className="toolbar-row" style={{ justifyContent: "space-between" }}>
          <strong>已保存 CAD 标注（{matches.length}）</strong>
          <input className="workflow-input" style={{ width: 230 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="筛选标注/图元…" />
        </div>
        <div className="workflow-table-wrap" style={{ maxHeight: 260, overflow: "auto", marginTop: 8 }}>
          <table className="workflow-table">
            <thead><tr><th>图元</th><th>长度</th><th>对应标注</th><th>更新时间</th></tr></thead>
            <tbody>{matches.map((row) => (
              <tr key={row.key}>
                <td>{typeLabel(row.type)} <code>{row.id}</code></td>
                <td>{row.length.toFixed(3)} mm</td>
                <td>{row.annotation}</td>
                <td>{new Date(row.updatedAt).toLocaleString()}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
