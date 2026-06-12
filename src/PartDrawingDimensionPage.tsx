import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import { queryPartDrawingDimensions } from "./partDrawingDimensionApi";
import { PART_DRAWING_DIMENSION_DB_PATH } from "./partDrawingDimensionPaths";
import type { PartDrawingDimensionRow } from "./partDrawingDimensionTypes";

export default function PartDrawingDimensionPage() {
  const [rows, setRows] = useState<PartDrawingDimensionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [dbPath, setDbPath] = useState(PART_DRAWING_DIMENSION_DB_PATH);
  const [hint, setHint] = useState("尚未加载");
  const [query, setQuery] = useState("");

  const hydrate = useCallback(async () => {
    setLoading(true);
    try {
      const res = await queryPartDrawingDimensions({ limit: 2000 });
      setRows(res.rows);
      setDbPath(res.dbPath || PART_DRAWING_DIMENSION_DB_PATH);
      setHint(res.message || (res.success ? "ok" : "读取失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const hay = [
        row.partName,
        row.filePath,
        row.drwPath,
        row.category,
        row.specDimension,
        row.unfoldedDimension,
        row.source,
        row.createdAt,
        row.surfaceArea != null ? String(row.surfaceArea) : "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [query, rows]);

  const stats = useMemo(() => {
    const sheetMetal = filteredRows.filter((r) => r.category.includes("钣金")).length;
    const withArea = filteredRows.filter((r) => r.surfaceArea != null).length;
    return { total: filteredRows.length, sheetMetal, withArea };
  }, [filteredRows]);

  const openPath = useCallback(async (target: string) => {
    const p = target.trim();
    if (!p) return;
    const api = getElectronApi();
    if (api?.showItemInFolder) {
      await api.showItemInFolder(p);
      return;
    }
    if (api?.openPath) {
      await api.openPath(p);
    }
  }, []);

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">出图尺寸记录</h1>
          <p className="part-drawing-subtitle">
            每次生成工程图（new_drw / new_drw_cnc）写入 SQLite：规格尺寸、展开尺寸、表面积与出图时间。
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn part-drawing-btn--primary"
            disabled={loading}
            onClick={() => void hydrate()}
          >
            {loading ? "刷新中…" : "刷新列表"}
          </button>
        </div>
      </header>

      <div className="topology-registry-stats" aria-label="出图尺寸统计">
        <span className="topology-registry-stat">
          <strong>{stats.total}</strong> 条记录
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.sheetMetal}</strong> 钣金相关
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.withArea}</strong> 含表面积
        </span>
      </div>

      <div className="topology-registry-toolbar">
        <label className="topology-registry-search-wrap">
          <span className="topology-registry-search-label">筛选</span>
          <input
            type="search"
            className="topology-registry-search"
            placeholder="零件名 / 类别 / 尺寸 / 来源 / 时间"
            value={query}
            disabled={loading}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <span className="topology-registry-count">
          显示 {filteredRows.length} / {rows.length}
        </span>
      </div>

      <p className="part-drawing-bridge-hint" title={dbPath}>
        {hint} · 库：{dbPath}
        {!isElectron() ? " · 浏览器模式需 SolidWorks 命令桥" : ""}
      </p>

      {rows.length === 0 && !loading ? (
        <div className="part-drawing-empty">
          <p>尚无出图尺寸记录。</p>
          <p>在 SolidWorks 中对零件执行「新建工程图」后会自动写入。</p>
        </div>
      ) : (
        <div className="topology-registry-table-wrap">
          <table className="part-status-table topology-registry-table">
            <thead>
              <tr>
                <th>出图时间</th>
                <th>零件名</th>
                <th>类别</th>
                <th>规格尺寸</th>
                <th>展开尺寸</th>
                <th>表面积</th>
                <th>来源</th>
                <th>零件路径</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="topology-registry-empty-cell">
                    {loading ? "加载中…" : "无匹配记录"}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.createdAt || "—"}</td>
                    <td className="topology-registry-part-name">{row.partName || "—"}</td>
                    <td>{row.category || "—"}</td>
                    <td>{row.specDimension || "—"}</td>
                    <td>{row.unfoldedDimension || "—"}</td>
                    <td>{row.surfaceArea != null ? row.surfaceArea : "—"}</td>
                    <td>{row.source || "—"}</td>
                    <td>
                      {row.filePath ? (
                        <button
                          type="button"
                          className="part-drawing-btn part-drawing-btn--link"
                          title={row.filePath}
                          onClick={() => void openPath(row.filePath)}
                        >
                          {row.filePath}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
