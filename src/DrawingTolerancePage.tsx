import { useCallback, useEffect, useMemo, useState } from "react";
import type { DrawingToleranceRow, SwCommandBridgeResult } from "./electronApiTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

/**
 * 工程图尺寸公差记录页：读取插件独立库 drawing_tolerances.db（E:\my_data\drawing_tolerances.db）。
 * newdrw 出图时自动记录；也可「扫描当前工程图」手动补扫旧图（整图替换）。
 * 仅记录带公差的尺寸（对称/双边/极限/配合等），无公差尺寸不落库。
 */
function normalizeToleranceRow(raw: unknown): DrawingToleranceRow {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    id: typeof o.id === "number" ? o.id : 0,
    partName: typeof o.partName === "string" ? o.partName : "",
    partPath: typeof o.partPath === "string" ? o.partPath : undefined,
    drwPath: typeof o.drwPath === "string" ? o.drwPath : undefined,
    assemblyPath: typeof o.assemblyPath === "string" ? o.assemblyPath : undefined,
    dimensionFullName:
      typeof o.dimensionFullName === "string" ? o.dimensionFullName : "",
    dimensionValue:
      typeof o.dimensionValue === "number" ? o.dimensionValue : undefined,
    isAngular: o.isAngular === true,
    toleranceType: typeof o.toleranceType === "string" ? o.toleranceType : "",
    upperDev: typeof o.upperDev === "number" ? o.upperDev : undefined,
    lowerDev: typeof o.lowerDev === "number" ? o.lowerDev : undefined,
    limitText: typeof o.limitText === "string" ? o.limitText : "",
    fitText: typeof o.fitText === "string" ? o.fitText : "",
    toleranceText: typeof o.toleranceText === "string" ? o.toleranceText : "",
    source: typeof o.source === "string" ? o.source : "",
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
  };
}

function formatDev(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${Number(v.toFixed(4))}`;
}

export default function DrawingTolerancePage() {
  const [rows, setRows] = useState<DrawingToleranceRow[]>([]);
  const [bridgeHint, setBridgeHint] = useState("尚未连接 SolidWorks 插件");
  const [toast, setToast] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const showToast = useCallback((msg: string, kind?: "info" | "success" | "error") => {
    setToast(kind ? `[${kind}] ${msg}` : msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const applyResult = useCallback((res: SwCommandBridgeResult) => {
    if (Array.isArray(res.drawingToleranceRows)) {
      setRows((res.drawingToleranceRows ?? []).map((item) => normalizeToleranceRow(item)));
    }
    setBridgeHint(res.message || "完成");
  }, []);

  /** 读取公差记录（search 交给插件模糊匹配；客户端再按当前输入即时过滤）。 */
  const loadList = useCallback(
    async (keyword: string, showBusy = true) => {
      if (!isSwBridgeAvailable()) {
        setBridgeHint(
          "无 SolidWorks 桥：请启动 SolidWorks 并加载插件（本机 HTTP 8789），或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
        );
        return;
      }
      if (showBusy) setBusy(true);
      try {
        const res: SwCommandBridgeResult = await swBridgeRequest(
          {
            action: "list_drawing_tolerances",
            ...(keyword.trim() ? { search: keyword.trim() } : {}),
            limit: 2000,
          },
          { userInitiated: true },
        );
        if (!res.success) {
          setBridgeHint(res.message || "读取公差记录失败");
          return;
        }
        applyResult(res);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setBridgeHint(msg);
        showToast(msg, "error");
      } finally {
        if (showBusy) setBusy(false);
      }
    },
    [applyResult, showToast],
  );

  useEffect(() => {
    void loadList("", true);
  }, [loadList]);

  /** 扫描 SolidWorks 当前打开的工程图（或指定路径）并整图替换公差记录。 */
  const scanCurrentDrawing = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥：请启动 SolidWorks 并加载插件（本机 HTTP 8789）。");
      return;
    }
    setBusy(true);
    setBridgeHint("正在扫描当前工程图尺寸公差…");
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        { action: "scan_drawing_tolerances" },
        { userInitiated: true },
      );
      if (!res.success) {
        setBridgeHint(res.message || "扫描失败");
        showToast(res.message || "扫描失败", "error");
        return;
      }
      applyResult(res);
      const count = Array.isArray(res.drawingToleranceRows)
        ? res.drawingToleranceRows.length
        : 0;
      showToast(
        res.message || `已扫描；当前库中该工程图 ${count} 条`,
        count > 0 ? "success" : "info",
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg, "error");
    } finally {
      setBusy(false);
    }
  }, [applyResult, showToast]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.partName ?? "").toLowerCase().includes(q) ||
        (r.toleranceText ?? "").toLowerCase().includes(q) ||
        (r.dimensionFullName ?? "").toLowerCase().includes(q) ||
        (r.fitText ?? "").toLowerCase().includes(q),
    );
  }, [rows, search]);

  const toleranceCount = rows.length;

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>工程图公差记录</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            记录 SolidWorks 工程图尺寸标注的公差（独立库{" "}
            <code>E:\my_data\drawing_tolerances.db</code>，仅记录带公差的尺寸）。{" "}
            <code>newdrw</code> 出图时自动记录；对旧图可先打开工程图再点「扫描当前工程图」
            （按工程图整图替换，与图纸现状保持一致）。公差类型含对称 / 双边 / 极限 / 基础 /
            配合（H7、g6 等）标注；数值为上/下偏差（线性 mm、角度 °），展示文本以图纸原始标注为准。
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void scanCurrentDrawing()}
            title="扫描 SolidWorks 当前打开的工程图（.slddrw）的尺寸公差并整图替换记录"
          >
            {busy ? "扫描中…" : "扫描当前工程图"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void loadList(search, true)}
            title="重新从插件公差库读取列表"
          >
            刷新列表
          </button>
          <input
            type="text"
            className="form-input"
            placeholder="搜索零件名 / 公差 / 尺寸名…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 200, maxWidth: 300, padding: "4px 8px" }}
          />
        </div>
      </header>

      <section className="detail-panel" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <div className="asm-toolbar" style={{ flexShrink: 0, gap: 12, flexWrap: "wrap" }}>
          <span className="toolbar-muted">
            共 <strong>{toleranceCount}</strong> 条公差记录
            {filteredRows.length !== toleranceCount ? ` · 显示 ${filteredRows.length}` : ""}
          </span>
          <span className="toolbar-muted">{bridgeHint}</span>
        </div>
        <div className="detail-scroll" style={{ flex: 1, minHeight: 0 }}>
          <div style={{ overflow: "auto", borderRadius: 8, border: "1px solid #e5e6eb" }}>
            <table className="part-status-table">
              <thead>
                <tr>
                  <th>零件名称</th>
                  <th>尺寸全名</th>
                  <th>标称值</th>
                  <th>公差类型</th>
                  <th>公差</th>
                  <th>上偏差</th>
                  <th>下偏差</th>
                  <th>配合</th>
                  <th>极限</th>
                  <th>工程图</th>
                  <th>来源</th>
                  <th>更新时间</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="toolbar-muted" style={{ padding: "16px 12px" }}>
                      {rows.length === 0
                        ? "暂无公差记录：newdrw 出图会自动记录带公差的尺寸；也可打开旧工程图后点「扫描当前工程图」。"
                        : "当前搜索无匹配。"}
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((r, i) => (
                    <tr key={`${r.id || r.dimensionFullName}-${i}`}>
                      <td title={r.partPath ?? undefined}>{r.partName}</td>
                      <td className="toolbar-muted" title={r.dimensionFullName} style={{ fontSize: 12 }}>
                        {r.dimensionFullName}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {r.dimensionValue !== undefined
                          ? `${Number(r.dimensionValue.toFixed(4))}${r.isAngular ? "°" : ""}`
                          : "—"}
                      </td>
                      <td>{r.toleranceType}</td>
                      <td>
                        <span
                          className={
                            r.toleranceText && r.toleranceText !== "无公差"
                              ? "part-drawn-badge part-drawn-badge--done"
                              : "part-drawn-badge part-drawn-badge--todo"
                          }
                        >
                          {r.toleranceText || "—"}
                        </span>
                      </td>
                      <td style={{ textAlign: "right" }}>{formatDev(r.upperDev)}</td>
                      <td style={{ textAlign: "right" }}>{formatDev(r.lowerDev)}</td>
                      <td>{r.fitText || "—"}</td>
                      <td>{r.limitText || "—"}</td>
                      <td className="toolbar-muted" title={r.drwPath ?? undefined} style={{ fontSize: 12 }}>
                        {r.drwPath ? r.drwPath.split(/[\\/]/).pop() : "—"}
                      </td>
                      <td className="toolbar-muted" style={{ fontSize: 12 }}>{r.source || "—"}</td>
                      <td className="toolbar-muted" style={{ fontSize: 12 }}>{r.updatedAt || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
