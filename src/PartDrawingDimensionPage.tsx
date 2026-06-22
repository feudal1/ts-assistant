import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import {
  exportPartDrawingDimensionsBomExcel,
  formatPartDrawingMassKg,
  queryPartDrawingDimensions,
  updatePartDrawingDimensionQuantity,
} from "./partDrawingDimensionApi";
import { PART_DRAWING_DIMENSION_DB_PATH } from "./partDrawingDimensionPaths";
import type { PartDrawingDimensionRow } from "./partDrawingDimensionTypes";

function buildDefaultExportFileName(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `出图尺寸BOM_${stamp}.xlsx`;
}

export default function PartDrawingDimensionPage() {
  const [rows, setRows] = useState<PartDrawingDimensionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dbPath, setDbPath] = useState(PART_DRAWING_DIMENSION_DB_PATH);
  const [hint, setHint] = useState("尚未加载");
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [savingQuantityId, setSavingQuantityId] = useState<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const loadRows = useCallback(async (options?: { notify?: boolean }) => {
    setLoading(true);
    try {
      const res = await queryPartDrawingDimensions({ limit: 2000 });
      setRows(res.rows);
      setDbPath(res.dbPath || PART_DRAWING_DIMENSION_DB_PATH);
      setHint(res.message || (res.success ? "ok" : "读取失败"));
      if (options?.notify) {
        if (!res.success) {
          showToast(res.message || "读取出图尺寸记录失败");
        } else {
          showToast(res.message || `共 ${res.rows.length} 条`);
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setHint(msg);
      if (options?.notify) {
        showToast(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const hay = [
        row.partName,
        row.filePath,
        row.drwPath,
        row.category,
        row.materialDisplay,
        row.unfoldedDimension,
        row.massKg,
        row.assemblyPath,
        row.source,
        row.createdAt,
        row.surfaceArea != null ? String(row.surfaceArea) : "",
        String(row.quantity),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [query, rows]);

  const stats = useMemo(() => {
    const sheetMetal = filteredRows.filter((r) => r.category.includes("钣金")).length;
    const withArea = filteredRows.filter((r) => r.surfaceArea != null).length;
    const totalQty = filteredRows.reduce((sum, r) => sum + (r.quantity > 0 ? r.quantity : 1), 0);
    const totalMassKg = filteredRows.reduce((sum, r) => {
      const n = Number(r.massKg);
      return Number.isFinite(n) && n > 0 ? sum + n : sum;
    }, 0);
    return { total: filteredRows.length, sheetMetal, withArea, totalQty, totalMassKg };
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

  const runExportExcel = useCallback(async () => {
    if (filteredRows.length === 0 && rows.length === 0) {
      showToast("没有可导出的记录");
      return;
    }

    const api = getElectronApi();
    let excelPath: string | null = null;
    if (api?.saveFile) {
      excelPath = await api.saveFile({
        title: "导出出图尺寸 BOM Excel",
        defaultPath: `E:\\my_data\\${buildDefaultExportFileName()}`,
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
        defaultFilename: buildDefaultExportFileName(),
      });
    }

    if (!excelPath) {
      if (!isElectron()) {
        showToast("浏览器模式请配置 SolidWorks 桥；导出路径默认 E:\\my_data\\出图尺寸BOM.xlsx");
        excelPath = `E:\\my_data\\${buildDefaultExportFileName()}`;
      } else {
        return;
      }
    }

    setExporting(true);
    try {
      const res = await exportPartDrawingDimensionsBomExcel({
        excelPath,
        search: query.trim(),
        limit: 5000,
      });
      showToast(res.message || (res.success ? "已导出" : "导出失败"));
      if (res.success && res.excelPath && api?.showItemInFolder) {
        await api.showItemInFolder(res.excelPath);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  }, [query, rows.length, showToast]);

  const commitQuantity = useCallback(
    async (row: PartDrawingDimensionRow, rawValue: string) => {
      const nextQty = Math.max(1, Math.floor(Number(rawValue) || 1));
      if (nextQty === row.quantity) {
        return;
      }

      setSavingQuantityId(row.id);
      try {
        const res = await updatePartDrawingDimensionQuantity({ id: row.id, quantity: nextQty });
        if (res.success) {
          setRows((prev) =>
            prev.map((r) =>
              r.id === row.id
                ? {
                    ...r,
                    quantity: nextQty,
                    massKg: formatPartDrawingMassKg({
                      quantity: nextQty,
                      thicknessMm: r.thicknessMm,
                      surfaceArea: r.surfaceArea,
                      isStainless: r.isStainless,
                    }),
                  }
                : r,
            ),
          );
        } else {
          showToast(res.message || "数量保存失败");
        }
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setSavingQuantityId(null);
      }
    },
    [showToast],
  );

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">出图尺寸记录</h1>
          <p className="part-drawing-subtitle">
            每次生成工程图（new_drw / new_drw_cnc）写入 SQLite：展开尺寸、表面积、板厚、质量（表面积×板厚×密度）与出图时间。仅记录路径含「散件」「订单」或「打包机」的零件。数量来自 BOM「数量」属性，缺省为 1，可在下表直接修改。
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading || exporting || rows.length === 0}
            title="导出当前筛选结果为带缩略图列的 BOM Excel（.xlsx）"
            onClick={() => void runExportExcel()}
          >
            {exporting ? "导出中…" : "导出 Excel BOM"}
          </button>
          <button
            type="button"
            className="part-drawing-btn part-drawing-btn--primary"
            disabled={loading}
            onClick={() => void loadRows({ notify: true })}
          >
            {loading ? "刷新中…" : "刷新列表"}
          </button>
        </div>
      </header>

      {toast ? <div className="part-drawing-toast">{toast}</div> : null}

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
        <span className="topology-registry-stat">
          <strong>{stats.totalQty}</strong> 件合计
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.totalMassKg > 0 ? stats.totalMassKg.toFixed(2) : "—"}</strong> kg 合计
        </span>
      </div>

      <div className="topology-registry-toolbar">
        <label className="topology-registry-search-wrap">
          <span className="topology-registry-search-label">筛选</span>
          <input
            type="search"
            className="topology-registry-search"
            placeholder="零件名 / 类别 / 尺寸 / 数量 / 来源 / 时间"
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
                <th>数量</th>
                <th>类别</th>
                <th>材质</th>
                <th>质量(kg)</th>
                <th>展开尺寸</th>
                <th>表面积</th>
                <th>来源</th>
                <th>装配体</th>
                <th>零件路径</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="topology-registry-empty-cell">
                    {loading ? "加载中…" : "无匹配记录"}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.createdAt || "—"}</td>
                    <td className="topology-registry-part-name">{row.partName || "—"}</td>
                    <td>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        className="topology-registry-search part-drawing-qty-input"
                        style={{ width: 72 }}
                        value={row.quantity}
                        disabled={loading || savingQuantityId === row.id}
                        title="修改后失焦自动保存"
                        onChange={(e) => {
                          const parsed = Number(e.target.value);
                          const nextQty = Number.isFinite(parsed)
                            ? Math.max(1, Math.floor(parsed))
                            : 1;
                          setRows((prev) =>
                            prev.map((r) =>
                              r.id === row.id
                                ? {
                                    ...r,
                                    quantity: nextQty,
                                    massKg: formatPartDrawingMassKg({
                                      quantity: nextQty,
                                      thicknessMm: r.thicknessMm,
                                      surfaceArea: r.surfaceArea,
                                      isStainless: r.isStainless,
                                    }),
                                  }
                                : r,
                            ),
                          );
                        }}
                        onBlur={(e) => void commitQuantity(row, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          }
                        }}
                      />
                    </td>
                    <td>{row.category || "—"}</td>
                    <td>{row.materialDisplay || (row.isStainless ? "不锈钢" : "—")}</td>
                    <td>{row.massKg || "—"}</td>
                    <td>{row.unfoldedDimension || "—"}</td>
                    <td>{row.surfaceArea != null ? row.surfaceArea : "—"}</td>
                    <td>{row.source || "—"}</td>
                    <td>
                      {row.assemblyPath ? (
                        <button
                          type="button"
                          className="part-drawing-btn part-drawing-btn--link"
                          title={row.assemblyPath}
                          onClick={() => void openPath(row.assemblyPath)}
                        >
                          {row.assemblyPath}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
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
