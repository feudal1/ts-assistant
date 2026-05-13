import { useCallback, useEffect, useMemo, useState } from "react";
import { SW_PART_DRAWING_ROWS_MARK_DRAWN, SW_PART_DRAWING_STATUS_CACHE_UPDATED } from "./aiChatShared";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi, isElectron } from "./electronApi";
import {
  BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST,
  PART_DRAWING_STATUS_RELATIVE_TO_APPDATA,
  resolvePartDrawingStatusLatestJsonPath,
} from "./partDrawingStatusPaths";
import type { PartDrawingRow, PartDrawingStatusSnapshot } from "./partDrawingStatusTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

function parsePartDrawingSnapshotJson(text: string): PartDrawingStatusSnapshot | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const o = parsed as Record<string, unknown>;
    const parts = Array.isArray(o.parts) ? (o.parts as PartDrawingRow[]) : [];
    return {
      assemblyPath: typeof o.assemblyPath === "string" ? o.assemblyPath : "",
      updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
      parts,
    };
  } catch {
    return null;
  }
}

function statusBadgeClass(isDrawn: string): string {
  const t = isDrawn.trim();
  if (t === "已出图") return "part-drawn-badge part-drawn-badge--done";
  return "part-drawn-badge part-drawn-badge--todo";
}

type DiskReadApi = {
  readTextFile: (path: string) => Promise<string>;
  getPath: (name: "appData") => Promise<string>;
};

async function readSnapshotFromDisk(
  api: DiskReadApi,
): Promise<PartDrawingStatusSnapshot | null> {
  try {
    const p = await resolvePartDrawingStatusLatestJsonPath(api);
    if (!p) return null;
    const text = await api.readTextFile(p);
    return parsePartDrawingSnapshotJson(text);
  } catch {
    return null;
  }
}

async function readSnapshotFromBridge(): Promise<PartDrawingStatusSnapshot | null> {
  if (!isSwBridgeAvailable()) return null;
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST },
      {},
    );
    if (!res.success || !Array.isArray(res.partDrawingRows)) {
      return null;
    }
    return {
      assemblyPath: res.assemblyPath ?? "",
      updatedAt:
        typeof res.partDrawingSnapshotUpdatedAt === "number"
          ? res.partDrawingSnapshotUpdatedAt
          : Date.now(),
      parts: res.partDrawingRows,
    };
  } catch {
    return null;
  }
}

function normalizePartNameLoose(name: string): string {
  return name.replace(/\s+/g, "").replace(/-/g, "").replace(/_/g, "");
}

function applyMarkDrawnHintsToRows(rows: PartDrawingRow[], hints: string[]): PartDrawingRow[] {
  const exact = new Set(hints.map((h) => h.trim().toLowerCase()).filter(Boolean));
  const loose = new Set(hints.map((h) => normalizePartNameLoose(h)).filter((x) => x.length > 0));
  return rows.map((r) => {
    const n = r.partName?.trim() ?? "";
    if (!n) return r;
    const match =
      exact.has(n.toLowerCase()) ||
      (loose.has(normalizePartNameLoose(n)) && normalizePartNameLoose(n).length > 0);
    if (!match) return r;
    if (r.isDrawn?.trim() === "已出图") return r;
    return { ...r, isDrawn: "已出图" };
  });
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

  /** 首次进入：读插件落盘 JSON；若无 Electron 读盘则尝试命令桥 read_part_drawing_status_latest（与插件路径同源）。 */
  const hydrateFromPersistentSources = useCallback(async () => {
    const api = getElectronApi();
    let fromDisk: PartDrawingStatusSnapshot | null = null;
    if (api?.readTextFile != null && api.getPath != null) {
      fromDisk = await readSnapshotFromDisk(api as DiskReadApi);
    }
    if (fromDisk && (fromDisk.parts?.length ?? 0) > 0) {
      setAssemblyPath(fromDisk.assemblyPath ?? "");
      setUpdatedAt(typeof fromDisk.updatedAt === "number" ? fromDisk.updatedAt : null);
      setRows(fromDisk.parts);
      setBridgeHint(
        `已从插件落盘 ${PART_DRAWING_STATUS_RELATIVE_TO_APPDATA} 加载（无界面快照缓存）`,
      );
      return;
    }

    const fromBridge = await readSnapshotFromBridge();
    if (fromBridge && (fromBridge.parts?.length ?? 0) > 0) {
      setAssemblyPath(fromBridge.assemblyPath ?? "");
      setUpdatedAt(typeof fromBridge.updatedAt === "number" ? fromBridge.updatedAt : null);
      setRows(fromBridge.parts);
      setBridgeHint(
        `已通过命令桥 ${BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST} 加载（与 %AppData%\\${PART_DRAWING_STATUS_RELATIVE_TO_APPDATA} 同源）`,
      );
      return;
    }

    if (!isSwBridgeAvailable() && api?.readTextFile == null) {
      setBridgeHint("无法读本地文件且无插件桥，请连接插件后点「刷新模型」");
    } else {
      setBridgeHint(
        "尚无出图状态缓存：请在 SolidWorks 中打开已保存装配体后点「刷新模型」",
      );
    }
  }, []);

  const loadFromDisk = useCallback(async () => {
    const api = getElectronApi();
    if (api?.readTextFile != null && api.getPath != null) {
      try {
        const parsed = await readSnapshotFromDisk(api as DiskReadApi);
        if (parsed) {
          setAssemblyPath(parsed.assemblyPath ?? "");
          setUpdatedAt(typeof parsed.updatedAt === "number" ? parsed.updatedAt : null);
          setRows(parsed.parts ?? []);
          setBridgeHint("已从插件落盘 JSON 加载");
          showToast("已从插件 JSON 加载");
          return;
        }
      } catch {
        showToast("读取失败或尚无插件缓存文件");
      }
    }

    const fromBridge = await readSnapshotFromBridge();
    if (fromBridge) {
      setAssemblyPath(fromBridge.assemblyPath ?? "");
      setUpdatedAt(typeof fromBridge.updatedAt === "number" ? fromBridge.updatedAt : null);
      setRows(fromBridge.parts ?? []);
      setBridgeHint(
        `已通过命令桥 ${BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST} 加载`,
      );
      showToast("已从插件桥加载");
      return;
    }

    showToast(
      "读取失败：请用 Electron 打开、或连接插件后重试（桥 action: read_part_drawing_status_latest）",
    );
  }, [showToast]);

  /** drw2dwg 等成功后：直接从插件 JSON 刷新表格（静默）；读不到再走桥或 hydrate */
  const reloadSnapshotFromPluginJson = useCallback(async () => {
    const api = getElectronApi();
    if (api?.readTextFile != null && api.getPath != null) {
      try {
        const p = await resolvePartDrawingStatusLatestJsonPath(api.getPath);
        if (!p) {
          const b = await readSnapshotFromBridge();
          if (b && (b.parts?.length ?? 0) > 0) {
            setAssemblyPath(b.assemblyPath ?? "");
            setUpdatedAt(typeof b.updatedAt === "number" ? b.updatedAt : null);
            setRows(b.parts);
            setBridgeHint(
              `已通过命令桥 ${BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST} 刷新出图状态`,
            );
          } else {
            await hydrateFromPersistentSources();
          }
          return;
        }
        const text = await api.readTextFile(p);
        const parsed = parsePartDrawingSnapshotJson(text);
        if (parsed) {
          setAssemblyPath(parsed.assemblyPath ?? "");
          setUpdatedAt(typeof parsed.updatedAt === "number" ? parsed.updatedAt : null);
          setRows(parsed.parts ?? []);
          setBridgeHint("已从插件 JSON 刷新出图状态");
          return;
        }
      } catch {
        /* noop */
      }
    }

    const b = await readSnapshotFromBridge();
    if (b && (b.parts?.length ?? 0) > 0) {
      setAssemblyPath(b.assemblyPath ?? "");
      setUpdatedAt(typeof b.updatedAt === "number" ? b.updatedAt : null);
      setRows(b.parts);
      setBridgeHint(
        `已通过命令桥 ${BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST} 刷新出图状态`,
      );
      return;
    }

    await hydrateFromPersistentSources();
  }, [hydrateFromPersistentSources]);

  useEffect(() => {
    void hydrateFromPersistentSources();
  }, [hydrateFromPersistentSources]);

  useEffect(() => {
    const onCache = (): void => {
      void reloadSnapshotFromPluginJson();
    };
    window.addEventListener(SW_PART_DRAWING_STATUS_CACHE_UPDATED, onCache);
    return (): void =>
      window.removeEventListener(SW_PART_DRAWING_STATUS_CACHE_UPDATED, onCache);
  }, [reloadSnapshotFromPluginJson]);

  /** drw2dwg 桥接响应带 partDrawingMarkDrawnHints：直接按名称匹配改表格，不读插件 JSON */
  useEffect(() => {
    const onMarkDrawn = (ev: Event): void => {
      const hints = (ev as CustomEvent<string[]>).detail;
      if (!Array.isArray(hints) || hints.length === 0) return;
      setRows((prev) => {
        const next = applyMarkDrawnHintsToRows(prev, hints);
        let changed = false;
        for (let i = 0; i < next.length; i++) {
          if (next[i]!.isDrawn !== prev[i]!.isDrawn) {
            changed = true;
            break;
          }
        }
        if (!changed) return prev;
        return next;
      });
      setUpdatedAt(Date.now());
      setBridgeHint("已按工程图名称匹配将对应行标为已出图（界面直连）");
    };
    window.addEventListener(SW_PART_DRAWING_ROWS_MARK_DRAWN, onMarkDrawn);
    return (): void => window.removeEventListener(SW_PART_DRAWING_ROWS_MARK_DRAWN, onMarkDrawn);
  }, []);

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
      const snap: PartDrawingStatusSnapshot = {
        assemblyPath: res.assemblyPath ?? "",
        updatedAt: Date.now(),
        parts: res.partDrawingRows ?? [],
      };
      setAssemblyPath(snap.assemblyPath);
      setUpdatedAt(snap.updatedAt);
      setRows(snap.parts);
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
            采集出图状态；钣金工程图 DWG 默认落在主装配体目录下「钣金\工程图」等（与插件
            DwgOutputPaths 一致）。名称含「方管」的管件按同目录下 STEP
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
            重读插件 JSON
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
            已通过本机 HTTP 代理连接 SolidWorks 插件。零件表可点「重读插件 JSON」：优先读 Electron 本地
            %AppData%\{PART_DRAWING_STATUS_RELATIVE_TO_APPDATA}
            ；若无读盘能力则向命令桥 POST{" "}
            <code>action: &quot;{BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST}&quot;</code>
            （与插件 PartDrawingStatusPublisher 落盘路径同源）。「刷新模型」仍走{" "}
            <code>refresh_model_and_workflow</code>。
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
