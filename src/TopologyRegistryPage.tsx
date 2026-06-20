import { useCallback, useEffect, useMemo, useState } from "react";
import { BRIDGE_ACTION_LIST_TOPOLOGY_REGISTERED_PARTS } from "./mateAnnotationPaths";
import type { TopologyRegisteredPartRow } from "./mateAnnotationTypes";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { listTopologyRegisteredParts } from "./topologyRegistryApi";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

const REGISTER_TOPOLOGY_PART_COMMAND = "register_topology_part_menu";

export default function TopologyRegistryPage() {
  const [rows, setRows] = useState<TopologyRegisteredPartRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [bridgeHint, setBridgeHint] = useState("尚未加载拓扑库");
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  /** 与 filteredRows 下标对应，点行在 SolidWorks 中选中该零件 */
  const [activeRowIndex, setActiveRowIndex] = useState<number | null>(null);
  const [rowActionBusy, setRowActionBusy] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const hydrate = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      setRows([]);
      setBridgeHint("无 SolidWorks 桥：请启动 SolidWorks 并加载插件");
      return;
    }
    setLoading(true);
    try {
      const res = await listTopologyRegisteredParts();
      if (!res.success) {
        setRows([]);
        setBridgeHint(res.message || "读取拓扑库失败");
        return;
      }
      setRows(res.parts);
      setBridgeHint(`数据来源：topology_labels.db`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    setActiveRowIndex(null);
  }, [query, rows]);

  const stats = useMemo(() => {
    const withFunctional = rows.filter((r) => r.functionalComponentType).length;
    const withBaseProfile = rows.filter((r) => r.baseProfileType).length;
    return { total: rows.length, withFunctional, withBaseProfile };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const hay = [
        row.partName,
        row.functionalComponentType,
        row.baseProfileType,
        row.filePath,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [query, rows]);

  const selectPartInSw = useCallback(
    async (r: TopologyRegisteredPartRow, rowIndex: number) => {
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
    [showToast],
  );

  const runRegisterTopologyPart = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法执行注册拓扑");
      return;
    }
    setLoading(true);
    try {
      const res = await executeSolidWorksRegisteredCommand(REGISTER_TOPOLOGY_PART_COMMAND, {
        userInitiated: true,
      });
      showToast(res.message || (res.success ? "注册拓扑完成" : "注册拓扑失败"));
      if (res.success) {
        await hydrate();
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [hydrate, showToast]);

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">拓扑零件库</h1>
          <p className="part-drawing-subtitle">
            读取 topology_labels.db 中已注册零件及功能构件类型（与右键「拓扑库 → 注册拓扑零件」同一数据源；注册时同步写入喷漆件向量库）。点击表格行可在装配体中选中对应零件。
          </p>
        </div>
        <div className="part-drawing-actions">
          <button
            type="button"
            className="part-drawing-btn"
            disabled={loading}
            onClick={() => void hydrate()}
          >
            {loading ? "刷新中…" : "刷新列表"}
          </button>
          <button
            type="button"
            className="part-drawing-btn part-drawing-btn--primary"
            disabled={loading || !isSwBridgeAvailable()}
            title="在 SolidWorks 中选中零件后点击，弹出注册拓扑对话框"
            onClick={() => void runRegisterTopologyPart()}
          >
            注册拓扑（SW）
          </button>
        </div>
      </header>

      <div className="topology-registry-stats" aria-label="拓扑库统计">
        <span className="topology-registry-stat">
          <strong>{stats.total}</strong> 个零件
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.withFunctional}</strong> 个已绑定功能构件
        </span>
        <span className="topology-registry-stat">
          <strong>{stats.withBaseProfile}</strong> 个已绑定基础型材
        </span>
      </div>

      <div className="topology-registry-toolbar">
        <label className="topology-registry-search-wrap">
          <span className="topology-registry-search-label">筛选</span>
          <input
            type="search"
            className="topology-registry-search"
            placeholder="零件名 / 功能构件 / 基础型材 / 路径"
            value={query}
            disabled={loading}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <span className="topology-registry-count">
          显示 {filteredRows.length} / {rows.length}
        </span>
      </div>

      <p className="part-drawing-bridge-hint">{bridgeHint}</p>

      {rows.length === 0 && !loading ? (
        <div className="part-drawing-empty">
          <p>拓扑库中尚无零件记录。</p>
          <p>在 SolidWorks 中选中零件后点「注册拓扑（SW）」，或右键「注册拓扑零件」。</p>
        </div>
      ) : (
        <div className="topology-registry-table-wrap">
          <table className="part-status-table topology-registry-table">
            <thead>
              <tr>
                <th>零件名称</th>
                <th>功能构件类型</th>
                <th>基础型材</th>
                <th>文件路径</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row, i) => (
                <tr
                  key={`${row.partName}\0${row.filePath}`}
                  className={
                    isSwBridgeAvailable()
                      ? activeRowIndex === i
                        ? "part-row--selectable part-row--active"
                        : "part-row--selectable"
                      : undefined
                  }
                  onClick={() => {
                    if (!isSwBridgeAvailable() || rowActionBusy) return;
                    void selectPartInSw(row, i);
                  }}
                >
                  <td className="topology-registry-part-name">{row.partName}</td>
                  <td>
                    {row.functionalComponentType ? (
                      row.functionalComponentType
                    ) : (
                      <span className="topology-registry-empty-cell">未绑定</span>
                    )}
                  </td>
                  <td>
                    {row.baseProfileType ? (
                      row.baseProfileType
                    ) : (
                      <span className="topology-registry-empty-cell">—</span>
                    )}
                  </td>
                  <td className="part-drawing-meta-path" title={row.filePath}>
                    {row.filePath || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="part-drawing-toast">{toast}</div> : null}

      <p className="part-drawing-footnote">
        命令桥 <code>action: &quot;{BRIDGE_ACTION_LIST_TOPOLOGY_REGISTERED_PARTS}&quot;</code>
      </p>
    </div>
  );
}
