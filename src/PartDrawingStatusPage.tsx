import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { PartDrawingRow, PartDrawingStatusSnapshot } from "./partDrawingStatusTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

function statusBadgeClass(isDrawn: string): string {
  const t = isDrawn.trim();
  if (t === "已出图") return "part-drawn-badge part-drawn-badge--done";
  return "part-drawn-badge part-drawn-badge--todo";
}

async function resolveLatestJsonPath(): Promise<string | null> {
  const api = getElectronApi();
  if (!api?.getPath) return null;
  const appData = await api.getPath("appData");
  return `${appData}\\SolidWorksAddinStudy\\part_drawing_status_latest.json`;
}

export default function PartDrawingStatusPage() {
  const [rows, setRows] = useState<PartDrawingRow[]>([]);
  const [assemblyPath, setAssemblyPath] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [bridgeHint, setBridgeHint] = useState("尚未连接 SolidWorks 插件");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState("");
  /** 与 filteredRows 下标对应，点行在 SolidWorks 中选中该 BOM 零件 */
  const [activeRowIndex, setActiveRowIndex] = useState<number | null>(null);
  const [rowActionBusy, setRowActionBusy] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const loadFromDisk = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.readTextFile || !api.getPath) return;
    try {
      const p = await resolveLatestJsonPath();
      if (!p) return;
      const text = await api.readTextFile(p);
      const parsed = JSON.parse(text) as PartDrawingStatusSnapshot;
      if (!parsed || typeof parsed !== "object") return;
      setAssemblyPath(parsed.assemblyPath ?? "");
      setUpdatedAt(typeof parsed.updatedAt === "number" ? parsed.updatedAt : null);
      setRows(Array.isArray(parsed.parts) ? parsed.parts : []);
      setBridgeHint("已从本机缓存加载上次插件写入的状态");
    } catch {
      /* 首次无文件 */
    }
  }, []);

  useEffect(() => {
    void loadFromDisk();
  }, [loadFromDisk]);

  useEffect(() => {
    setActiveRowIndex(null);
  }, [typeFilter, rows]);

  const typeOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      const t = (r.partType ?? "").trim();
      if (t) set.add(t);
    }
    return ["", ...Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }, [rows]);

  const filteredRows = useMemo(() => {
    const f = typeFilter.trim();
    if (!f) return rows;
    return rows.filter((r) => (r.partType ?? "").trim() === f);
  }, [rows, typeFilter]);

  const selectPartInSw = useCallback(
    async (r: PartDrawingRow, rowIndex: number) => {
      if (!isSwBridgeAvailable()) {
        showToast("无 SolidWorks 桥，无法选中零件。请开插件 8789 或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。");
        return;
      }
      setRowActionBusy(true);
      setActiveRowIndex(rowIndex);
      try {
        const res = await swBridgeRequest(
          {
            action: "select_part_drawing_row",
            partName: r.partName,
            ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
          },
          { userInitiated: true },
        );
        if (!res.success) {
          showToast(res.message || "选中失败");
          return;
        }
        showToast(res.message || "已在装配体中选中该零件");
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        showToast(msg);
      } finally {
        setRowActionBusy(false);
      }
    },
    [assemblyPath, showToast],
  );

  const refreshFromSw = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast(
        "无 SolidWorks 桥：请启动 SolidWorks 并加载插件（本机 HTTP 8789），或运行 npm run dev:api / dev:web+sw，或设置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
      );
      return;
    }
    setLoading(true);
    setBridgeHint("正在通过插件刷新 BOM 与流程…");
    try {
      const res = await swBridgeRequest(
        { action: "refresh_model_and_workflow" },
        { userInitiated: true },
      );
      if (!res.success) {
        setBridgeHint(res.message || "刷新失败");
        showToast(res.message || "刷新失败");
        return;
      }
      setBridgeHint(res.message || "已刷新");
      setAssemblyPath(res.assemblyPath ?? "");
      setUpdatedAt(Date.now());
      setRows(res.partDrawingRows ?? []);
      showToast(res.message || "已同步");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const updatedLabel =
    updatedAt != null
      ? new Date(updatedAt).toLocaleString("zh-CN", { hour12: false })
      : "—";

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>零件出图状态</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            与插件同源：从装配体 BOM
            采集出图状态；名称含「方管」的管件按同目录下 STEP
            是否生成判断已出图。点击表格行可在装配体中选中零件。「刷新模型」会同步装配体「日志」下的流程
            XML（钣金/管件进度）。
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            类型筛选
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              style={{ minWidth: 120 }}
            >
              {typeOptions.map((opt) => (
                <option key={opt || "__all"} value={opt}>
                  {opt === "" ? "全部" : opt}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="primary" disabled={loading} onClick={() => void refreshFromSw()}>
            {loading ? "刷新中…" : "刷新模型"}
          </button>
          <button type="button" onClick={() => void loadFromDisk()} disabled={loading}>
            重读缓存文件
          </button>
        </div>
      </header>

      <section className="detail-panel" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <div className="asm-toolbar" style={{ flexShrink: 0 }}>
          <span className="toolbar-muted">
            装配体：<strong>{assemblyPath ? assemblyPath : "—"}</strong>
          </span>
          <span className="toolbar-muted">更新时间：{updatedLabel}</span>
          <span className="toolbar-muted">{bridgeHint}</span>
        </div>
        {!isSwBridgeAvailable() ? (
          <p className="toolbar-muted" style={{ padding: "12px 16px" }}>
            当前无法连接插件：请启动 SolidWorks 与插件（监听{" "}
            <code>127.0.0.1:8789</code>），并运行 <code>npm run dev:api</code> 或{" "}
            <code>npm run dev:web+sw</code>（经 8787 转发）。生产环境可设置{" "}
            <code>VITE_SW_BRIDGE_URL</code> 或 <code>VITE_CHAT_API_URL</code>。
          </p>
        ) : !isElectron() ? (
          <p className="toolbar-muted" style={{ padding: "12px 16px" }}>
            已通过本机 HTTP 代理连接 SolidWorks 插件。「重读缓存文件」依赖 Electron
            读取 AppData 下的插件落盘文件；纯浏览器请用「从 SolidWorks 刷新」获取数据。
          </p>
        ) : null}
        <div className="detail-scroll" style={{ flex: 1, minHeight: 0 }}>
          <div style={{ overflow: "auto", borderRadius: 8, border: "1px solid #e5e6eb" }}>
            <table className="part-status-table">
              <thead>
                <tr>
                  <th>零件名称</th>
                  <th>零件类型</th>
                  <th>规格尺寸</th>
                  <th>是否出图</th>
                  <th>数量</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="toolbar-muted" style={{ padding: "16px 12px" }}>
                      暂无数据。请在 SolidWorks 中打开已保存的装配体后，点击「刷新模型」。
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((r, i) => (
                    <tr
                      key={`${r.partName}-${i}`}
                      className={
                        isSwBridgeAvailable()
                          ? activeRowIndex === i
                            ? "part-row--selectable part-row--active"
                            : "part-row--selectable"
                          : undefined
                      }
                      onClick={() => {
                        if (!isSwBridgeAvailable() || rowActionBusy) return;
                        void selectPartInSw(r, i);
                      }}
                    >
                      <td>{r.partName}</td>
                      <td>{r.partType}</td>
                      <td>{r.dimension}</td>
                      <td>
                        <span className={statusBadgeClass(r.isDrawn)}>{r.isDrawn}</span>
                      </td>
                      <td>{r.quantity}</td>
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
