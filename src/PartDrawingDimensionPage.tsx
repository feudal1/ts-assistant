import { useCallback, useEffect, useMemo, useState } from "react";
import { getPartDrawingDimensionFileUrl, getPartDrawingDimensionThumbnailUrl } from "./chatProxyUrl";
import { getElectronApi, isElectron } from "./electronApi";
import {
  exportPartDrawingDimensionsBomExcel,
  formatPartDrawingPaintDisplay,
  queryPartDrawingDimensions,
  updatePartDrawingDimensionIsCut,
} from "./partDrawingDimensionApi";
import { PART_DRAWING_DIMENSION_DB_PATH } from "./partDrawingDimensionPaths";
import { PART_DRAWING_DIMENSIONS_LAN_URL } from "./partDrawingDimensionsRoute";
import { isSanjianScopedAbsolutePath, pathLeafName } from "./orderFolderUtils";
import type { PartDrawingDimensionRow } from "./partDrawingDimensionTypes";

function PartDrawingThumbnailCell({ row }: { row: PartDrawingDimensionRow }) {
  const [src, setSrc] = useState("");
  const previewUrl = row.hasThumbnail ? getPartDrawingDimensionThumbnailUrl(row.id) : "";

  useEffect(() => {
    if (!row.hasThumbnail) {
      setSrc("");
      return;
    }
    setSrc(previewUrl);
  }, [previewUrl, row.hasThumbnail]);

  const handleImgError = useCallback(() => {
    if (!isElectron() || !row.hasThumbnail) {
      return;
    }
    const api = getElectronApi();
    if (!api?.getPartDrawingDimensionThumbnail) {
      return;
    }
    void api
      .getPartDrawingDimensionThumbnail({ id: row.id, dbPath: PART_DRAWING_DIMENSION_DB_PATH })
      .then((res) => {
        if (res.success && res.base64) {
          setSrc(`data:image/png;base64,${res.base64}`);
        }
      })
      .catch(() => {
        // ignore
      });
  }, [row.hasThumbnail, row.id]);

  if (!row.hasThumbnail) {
    return "—";
  }

  return (
    <div className="part-drawing-thumb-cell">
      {src ? (
        <a href={previewUrl || src} target="_blank" rel="noreferrer" title={previewUrl || "缩略图"}>
          <img
            src={src}
            alt={`${row.partName || "零件"} 缩略图`}
            className="part-drawing-thumb-img"
            loading="lazy"
            onError={handleImgError}
          />
        </a>
      ) : (
        <span className="part-drawing-thumb-placeholder">加载中…</span>
      )}
    </div>
  );
}

function buildDefaultExportFileName(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `出图尺寸BOM_${stamp}.xlsx`;
}

export default function PartDrawingDimensionPage({ standalone = false }: { standalone?: boolean }) {
  const [rows, setRows] = useState<PartDrawingDimensionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dbPath, setDbPath] = useState(PART_DRAWING_DIMENSION_DB_PATH);
  const [hint, setHint] = useState("尚未加载");
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [savingIsCutId, setSavingIsCutId] = useState<number | null>(null);
  const [downloadingDwgId, setDownloadingDwgId] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);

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
          const sanjianCount = res.rows.filter((row) => isSanjianScopedAbsolutePath(row.filePath)).length;
          showToast(res.message || `散件 ${sanjianCount} 条 / 全部 ${res.rows.length} 条`);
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

  const sanjianRows = useMemo(
    () => rows.filter((row) => isSanjianScopedAbsolutePath(row.filePath || row.partPath || "")),
    [rows],
  );

  const scopeRows = useMemo(() => (showAll ? rows : sanjianRows), [rows, sanjianRows, showAll]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scopeRows;
    return scopeRows.filter((row) => {
      const hay = [
        row.partName,
        row.filePath,
        row.partPath,
        row.drwPath,
        row.category,
        row.materialDisplay,
        row.paintColor,
        row.isPainted ? "喷漆" : "",
        row.unfoldedDimension,
        row.massKg,
        row.assemblyPath,
        row.source,
        row.createdAt,
        row.surfaceArea != null ? String(row.surfaceArea) : "",
        row.isCut ? "已切割" : "未切割",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [query, scopeRows]);

  const stats = useMemo(() => {
    const sheetMetal = filteredRows.filter((r) => r.category.includes("钣金")).length;
    const withArea = filteredRows.filter((r) => r.surfaceArea != null).length;
    const cutDone = filteredRows.filter((r) => r.isCut).length;
    const totalQty = filteredRows.reduce((sum, r) => sum + (r.quantity > 0 ? r.quantity : 1), 0);
    const totalMassKg = filteredRows.reduce((sum, r) => {
      const n = Number(r.massKg);
      return Number.isFinite(n) && n > 0 ? sum + n : sum;
    }, 0);
    return { total: filteredRows.length, sheetMetal, withArea, cutDone, totalQty, totalMassKg };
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

  const canDownloadFile = useCallback((row: PartDrawingDimensionRow): boolean => {
    if (isElectron()) {
      return false;
    }
    return Boolean(row.filePath.trim()) && Boolean(getPartDrawingDimensionFileUrl(row.id));
  }, []);

  const downloadFile = useCallback(
    async (row: PartDrawingDimensionRow) => {
      if (!canDownloadFile(row)) {
        return;
      }
      setDownloadingDwgId(row.id);
      try {
        const url = getPartDrawingDimensionFileUrl(row.id);
        const fileName = pathLeafName(row.filePath);
        const res = await fetch(url);
        if (!res.ok) {
          const text = await res.text().catch(() => `HTTP ${res.status}`);
          showToast(`下载失败：${text}`);
          return;
        }
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = fileName || "download";
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(blobUrl);
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setDownloadingDwgId(null);
      }
    },
    [canDownloadFile, showToast],
  );

  const runExportExcel = useCallback(async () => {
    if (rows.length === 0) {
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

  const toggleIsCut = useCallback(
    async (row: PartDrawingDimensionRow, nextIsCut: boolean) => {
      if (nextIsCut === row.isCut) {
        return;
      }

      setSavingIsCutId(row.id);
      setRows((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, isCut: nextIsCut } : r)),
      );
      try {
        const res = await updatePartDrawingDimensionIsCut({ id: row.id, isCut: nextIsCut });
        if (!res.success) {
          setRows((prev) =>
            prev.map((r) => (r.id === row.id ? { ...r, isCut: row.isCut } : r)),
          );
          showToast(res.message || "保存失败");
        }
      } catch (e) {
        setRows((prev) =>
          prev.map((r) => (r.id === row.id ? { ...r, isCut: row.isCut } : r)),
        );
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setSavingIsCutId(null);
      }
    },
    [showToast],
  );

  return (
    <div className="part-drawing-page part-drawing-dimension-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">出图尺寸记录</h1>
          <p className="part-drawing-subtitle">
            每次生成工程图（new_drw / new_drw_cnc）写入 SQLite：展开尺寸、表面积、板厚、质量与出图时间。默认仅显示「散件」文件夹内记录；勾选「显示全部」可查看订单/打包机等全部记录。缩略图点击预览；网页端 DWG 可下载（经 chat-proxy）；Electron 点击路径定位文件。
            局域网独立页：
            <a href={PART_DRAWING_DIMENSIONS_LAN_URL} target="_blank" rel="noreferrer">
              {PART_DRAWING_DIMENSIONS_LAN_URL}
            </a>
            （需 chat-proxy）。
            {standalone ? " 本页为独立入口，不含主导航。" : ""}
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading || exporting || rows.length === 0}
            title="导出全部文件夹记录为带缩略图列的 BOM Excel（.xlsx）"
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
          <strong>{stats.total}</strong> 条{showAll ? "记录" : "散件"}
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.cutDone}</strong> 已切割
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
            placeholder="零件名 / 类别 / 尺寸 / 喷漆颜色 / 切割状态 / 时间"
            value={query}
            disabled={loading}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label className="part-drawing-show-all-wrap">
          <input
            type="checkbox"
            checked={showAll}
            disabled={loading}
            onChange={(e) => setShowAll(e.target.checked)}
          />
          显示全部
        </label>
        <span className="topology-registry-count">
          显示 {filteredRows.length} / {scopeRows.length}（全部 {rows.length} 条）
        </span>
      </div>

      <p className="part-drawing-bridge-hint" title={isElectron() ? dbPath : ""}>
        {hint}
        {isElectron() ? ` · 库：${dbPath}` : ""}
        {!isElectron()
          ? standalone
            ? " · 经 chat-proxy 读库（需 npm run dev:api 或 dev:web+sw）"
            : " · 浏览器模式需 SolidWorks 命令桥或 chat-proxy"
          : ""}
      </p>

      {scopeRows.length === 0 && !loading ? (
        <div className="part-drawing-empty">
          <p>{showAll ? "尚无出图尺寸记录。" : "散件文件夹内尚无出图尺寸记录。"}</p>
          <p>在 SolidWorks 中对散件目录下零件执行「新建工程图」后会自动写入。</p>
        </div>
      ) : (
        <div className="topology-registry-table-wrap">
          <table className="part-status-table topology-registry-table part-drawing-dimension-table">
            <thead>
              <tr>
                <th>出图时间</th>
                <th className="part-drawing-thumb-col">缩略图</th>
                <th>零件名</th>
                <th className="part-drawing-cut-col">是否已切割</th>
                <th>类别</th>
                <th>材质</th>
                <th>喷漆颜色</th>
                <th>质量(kg)</th>
                <th>展开尺寸</th>
                <th>表面积</th>
                <th className="part-drawing-path-col">DWG 路径</th>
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
                  <tr key={row.id} className={row.isCut ? "part-drawing-row--cut" : undefined}>
                    <td>{row.createdAt || "—"}</td>
                    <td className="part-drawing-thumb-col">
                      <PartDrawingThumbnailCell row={row} />
                    </td>
                    <td className="topology-registry-part-name">{row.partName || "—"}</td>
                    <td className="part-drawing-cut-col">
                      <input
                        type="checkbox"
                        className="part-drawing-cut-checkbox"
                        checked={row.isCut}
                        disabled={loading || savingIsCutId === row.id}
                        title="人工勾选：是否已完成切割"
                        onChange={(e) => void toggleIsCut(row, e.target.checked)}
                      />
                    </td>
                    <td>{row.category || "—"}</td>
                    <td>{row.materialDisplay || (row.isStainless ? "不锈钢" : "—")}</td>
                    <td>{formatPartDrawingPaintDisplay(row) || "—"}</td>
                    <td>{row.massKg || "—"}</td>
                    <td>{row.unfoldedDimension || "—"}</td>
                    <td>{row.surfaceArea != null ? row.surfaceArea : "—"}</td>
                    <td className="part-drawing-path-col">
                      {row.filePath ? (
                        <div className="part-drawing-path-cell">
                          {isElectron() ? (
                            <button
                              type="button"
                              className="part-drawing-btn part-drawing-btn--link"
                              title={row.filePath}
                              onClick={() => void openPath(row.filePath)}
                            >
                              {row.filePath}
                            </button>
                          ) : (
                            <>
                              <span className="part-drawing-path-text">
                                {pathLeafName(row.filePath)}
                              </span>
                              {canDownloadFile(row) ? (
                                <button
                                  type="button"
                                  className="part-drawing-btn part-drawing-btn--link part-drawing-path-download"
                                  disabled={downloadingDwgId === row.id}
                                  title="下载"
                                  onClick={() => void downloadFile(row)}
                                >
                                  {downloadingDwgId === row.id ? "下载中…" : "下载"}
                                </button>
                              ) : null}
                            </>
                          )}
                        </div>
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
