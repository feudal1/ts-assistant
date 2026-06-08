import { useCallback, useEffect, useMemo, useState } from "react";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi } from "./electronApi";
import {
  BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA,
  BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST,
  resolveBomExportHistoryLatestJsonPath,
} from "./bomExportHistoryPaths";
import {
  bomExportTypeLabel,
  normalizeBomExportHistoryEntry,
  parseBomExportHistoryFileJson,
  type BomExportHistoryEntry,
  type BomExportHistorySnapshot,
} from "./bomExportHistoryTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

type DiskReadApi = {
  readTextFile: (path: string) => Promise<string>;
  getPath: (name: "appData") => Promise<string>;
};

async function readSnapshotFromAppDataDisk(
  api: DiskReadApi,
): Promise<BomExportHistorySnapshot | null> {
  try {
    const p = await resolveBomExportHistoryLatestJsonPath(api);
    if (!p) return null;
    const text = await api.readTextFile(p);
    return parseBomExportHistoryFileJson(text);
  } catch {
    return null;
  }
}

async function readSnapshotFromBridge(): Promise<BomExportHistorySnapshot | null> {
  if (!isSwBridgeAvailable()) return null;
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST },
      {},
    );
    if (!res.success) return null;
    const rawEntries = Array.isArray(res.bomExportHistoryEntries)
      ? res.bomExportHistoryEntries
      : [];
    const entries = rawEntries
      .map((e) => normalizeBomExportHistoryEntry(e))
      .filter((e): e is BomExportHistoryEntry => e != null);
    return {
      updatedAt:
        typeof res.bomExportHistoryUpdatedAt === "number"
          ? res.bomExportHistoryUpdatedAt
          : 0,
      entries,
    };
  } catch {
    return null;
  }
}

function formatTime(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("zh-CN", { hour12: false });
}

function assemblyFileName(path: string): string {
  const p = (path ?? "").trim().replace(/[/\\]+$/, "");
  if (!p) return "—";
  const parts = p.split(/[/\\]/);
  return parts[parts.length - 1] || p;
}

export default function WorkflowHallPage() {
  const [entries, setEntries] = useState<BomExportHistoryEntry[]>([]);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [bridgeHint, setBridgeHint] = useState("尚未加载 BOM 导出历史");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const hydrate = useCallback(async () => {
    const api = getElectronApi();
    if (api?.readTextFile != null && api.getPath != null) {
      const fromDisk = await readSnapshotFromAppDataDisk(api as DiskReadApi);
      if (fromDisk) {
        setEntries(fromDisk.entries);
        setUpdatedAt(fromDisk.updatedAt || null);
        setBridgeHint(
          fromDisk.entries.length > 0
            ? `已从 AppData\\${BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA} 加载`
            : `AppData 中尚无记录（${BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA}）`,
        );
        return;
      }
    }

    const fromBridge = await readSnapshotFromBridge();
    if (fromBridge) {
      setEntries(fromBridge.entries);
      setUpdatedAt(fromBridge.updatedAt || null);
      setBridgeHint(
        fromBridge.entries.length > 0
          ? `已通过命令桥 ${BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST} 加载`
          : "插件 AppData 中尚无 BOM 导出记录",
      );
      return;
    }

    setEntries([]);
    setUpdatedAt(null);
    setBridgeHint(
      "无法读取 BOM 导出历史：请在 SolidWorks 中执行导出 BOM，数据将写入 AppData\\SolidWorksAddinStudy\\bom_export_history_latest.json",
    );
  }, []);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await hydrate();
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  const openExcel = useCallback(
    async (excelPath: string) => {
      const api = getElectronApi();
      if (!api?.openPath) {
        showToast("当前环境无法打开文件，请手动在资源管理器中打开");
        return;
      }
      const err = await api.openPath(excelPath);
      if (err) {
        showToast(`打开失败：${err}`);
      }
    },
    [showToast],
  );

  const revealInFolder = useCallback(
    async (excelPath: string) => {
      const api = getElectronApi();
      if (!api?.showItemInFolder) {
        showToast("当前环境无法在文件夹中显示");
        return;
      }
      await api.showItemInFolder(excelPath);
    },
    [showToast],
  );

  const updatedLabel = useMemo(
    () => (updatedAt != null ? formatTime(updatedAt) : "—"),
    [updatedAt],
  );

  const countLabel = useMemo(() => `${entries.length} 条记录`, [entries.length]);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>流程大厅</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            记录 SolidWorks 插件导出 BOM 的时间与 Excel 保存路径。数据由插件写入{" "}
            <code>{BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA}</code>
            ，本页仅从 AppData 读取，不在应用内另存副本。
          </div>
        </div>
        <div className="workflow-toolbar-actions">
          <span className="toolbar-muted">{countLabel}</span>
          <span className="toolbar-muted">最近更新：{updatedLabel}</span>
          <button type="button" className="btn-secondary" disabled={loading} onClick={() => void refresh()}>
            {loading ? "刷新中…" : "刷新"}
          </button>
        </div>
      </header>

      <div className="toolbar-muted" style={{ padding: "0 12px 8px", fontSize: 13 }}>
        {bridgeHint}
      </div>

      {entries.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          暂无 BOM 导出记录。在 SolidWorks 中执行「导出BOM（方管/机加/钣金工程图/喷漆）」等命令后，将自动写入 AppData。
        </div>
      ) : (
        <div className="workflow-table-wrap" style={{ padding: "0 12px 16px" }}>
          <table className="workflow-table" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th>导出时间</th>
                <th>BOM 类型</th>
                <th>装配体</th>
                <th>保存路径</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((row) => (
                <tr key={row.id || `${row.exportedAt}-${row.excelPath}`}>
                  <td>{formatTime(row.exportedAt)}</td>
                  <td>{bomExportTypeLabel(row.exportType)}</td>
                  <td title={row.assemblyPath}>{assemblyFileName(row.assemblyPath)}</td>
                  <td>
                    <code style={{ fontSize: 12, wordBreak: "break-all" }}>{row.excelPath}</code>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ marginRight: 6 }}
                      onClick={() => void openExcel(row.excelPath)}
                    >
                      打开
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void revealInFolder(row.excelPath)}
                    >
                      定位
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="toast-banner">{toast}</div> : null}
    </div>
  );
}
