import { useCallback, useEffect, useMemo, useState } from "react";
import { isElectron } from "./electronApi";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import { getAssemblyBomItemThumbnailUrl } from "./assemblyBomApi";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { pathLeafName } from "./orderFolderUtils";

type RegisteredMachine = {
  /** 右键「标注为整机」时的整机名（bom_exports.assembly_display_name） */
  machineName: string;
  /** 整机自身完整路径（bom_exports.assembly_path），插入用 */
  assemblyPath: string;
  exportedAt: string;
};

function sldasmLeafName(path: string): string {
  return pathLeafName(path).replace(/\.(sldasm|sldprt)$/i, "");
}

function machineFolder(path: string): string {
  const dir = path.replace(/[\\/]+$/, "").split(/[\\/]/).slice(0, -1).join("\\");
  return pathLeafName(dir) || dir;
}

/** 右键「标注为整机」登记清单（bom_workflow.db，经 chat-proxy） */
async function fetchRegisteredMachines(): Promise<{
  rows: RegisteredMachine[];
  message: string;
}> {
  try {
    const res = await fetch(
      `${getChatProxyOrigin()}/api/whole-machine-registry`,
    );
    const data = (await res.json()) as {
      success?: boolean;
      message?: string;
      rows?: RegisteredMachine[];
    };
    return {
      rows: Array.isArray(data.rows) ? data.rows : [],
      message: data.message || "",
    };
  } catch (e) {
    return {
      rows: [],
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

/** 整机卡片缩略图：与整机目录页同源，按名称读 BOM 缩略图库（刷新过 BOM 的整机才有图） */
function MachineCardThumb({
  machineName,
  onPreview,
}: {
  machineName: string;
  onPreview: (url: string, title: string) => void;
}) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSrc(getAssemblyBomItemThumbnailUrl(machineName));
    setFailed(false);
  }, [machineName]);
  if (!src || failed) {
    return (
      <div
        aria-hidden
        style={{
          width: "100%",
          height: 132,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#94a3b8",
          fontSize: 12,
          background: "#f8fafc",
          borderRadius: 4,
        }}
      >
        暂无缩略图
      </div>
    );
  }
  return (
    <button
      type="button"
      title="点击查看大图"
      onClick={() => onPreview(src, machineName)}
      style={{
        width: "100%",
        padding: 0,
        border: "none",
        background: "transparent",
        cursor: "zoom-in",
        lineHeight: 0,
      }}
    >
      <img
        src={src}
        alt={`${machineName} 缩略图`}
        loading="lazy"
        onError={() => setFailed(true)}
        style={{
          width: "100%",
          height: 132,
          objectFit: "contain",
          background: "#f8fafc",
          borderRadius: 4,
          display: "block",
        }}
      />
    </button>
  );
}

/**
 * 插入整机：列表 = SolidWorks 里右键「标注为整机」登记过的整机
 *（bom_workflow.db 喷漆单位零件BOM 记录，含整机自身完整路径），
 * 带缩略图，一键插进 SolidWorks 当前装配体（insert_assembly_component，插入到原点）。
 */
export default function InsertMachinePage() {
  const [machines, setMachines] = useState<RegisteredMachine[]>([]);
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState("");
  const [keyword, setKeyword] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [insertingPath, setInsertingPath] = useState("");
  const [activeAssembly, setActiveAssembly] = useState("");
  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(
    null,
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setHint("");
    try {
      const res = await fetchRegisteredMachines();
      setMachines(res.rows);
      if (res.message) setHint(res.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** 当前活动装配体（插入目标），无桥时留空 */
  useEffect(() => {
    if (!isSwBridgeAvailable()) return;
    swBridgeRequest({ action: "get_active_assembly_path" })
      .then((res) => {
        if (res.success && res.assemblyPath) setActiveAssembly(res.assemblyPath);
      })
      .catch(() => {});
  }, []);

  const insertMachine = useCallback(
    async (machine: RegisteredMachine) => {
      if (!isSwBridgeAvailable()) {
        showToast("无 SolidWorks 桥：请确认 SW 已打开且插件已加载");
        return;
      }
      setInsertingPath(machine.assemblyPath);
      try {
        const res = await swBridgeRequest(
          {
            action: "insert_assembly_component",
            componentPath: machine.assemblyPath,
          },
          { userInitiated: true },
        );
        if (res.success) {
          const target = res.assemblyPath
            ? ` → ${sldasmLeafName(res.assemblyPath)}`
            : "";
          showToast(`已插入「${machine.machineName}」${target}`);
          if (res.assemblyPath) setActiveAssembly(res.assemblyPath);
        } else {
          showToast(`插入失败：${res.message || "unknown"}`);
        }
      } catch (err) {
        showToast(`插入失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setInsertingPath("");
      }
    },
    [showToast],
  );

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return machines;
    return machines.filter(
      (m) =>
        m.machineName.toLowerCase().includes(kw) ||
        m.assemblyPath.toLowerCase().includes(kw),
    );
  }, [machines, keyword]);

  if (!isElectron()) {
    return (
      <div className="empty-hint" style={{ padding: 24 }}>
        插入整机页面需要桌面版（Electron）环境：通过 SolidWorks 插件桥插入装配体。
      </div>
    );
  }

  return (
    <div className="material-prep-embedded">
      <div className="toolbar-muted material-prep-hint">
        {hint ||
          (activeAssembly
            ? `插入目标（当前装配体）：${activeAssembly}`
            : "打开 SolidWorks 装配体后，点整机卡片上的「插入」即可把该整机插到装配体原点。列表来自右键「标注为整机」的登记记录。")}
      </div>

      <div className="material-prep-toolbar">
        <span className="toolbar-muted">登记整机 {machines.length} 台</span>
        <input
          className="workflow-input"
          style={{ minWidth: 160, flex: "0 1 240px" }}
          placeholder="按名称/路径过滤…"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={loading}
          onClick={() => void reload()}
        >
          {loading ? "刷新中…" : "刷新"}
        </button>
        {!isSwBridgeAvailable() ? (
          <span className="toolbar-muted" style={{ color: "#b45309" }}>
            （SolidWorks 桥未连接：只看不插）
          </span>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          {loading
            ? "正在读取整机登记…"
            : hint ||
              "还没有登记整机。在 SolidWorks 装配体/零件上右键「标注为整机」后，点「刷新」即可出现在这里。"}
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))",
            gap: 12,
            padding: "4px 2px 24px",
          }}
        >
          {filtered.map((machine) => {
            const inserting = insertingPath === machine.assemblyPath;
            return (
              <div
                key={machine.assemblyPath}
                style={{
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                  padding: 10,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  background: "#fff",
                }}
              >
                <MachineCardThumb
                  machineName={machine.machineName}
                  onPreview={(url, title) => setThumbPreview({ url, title })}
                />
                <div
                  title={machine.assemblyPath}
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    lineHeight: 1.3,
                    wordBreak: "break-all",
                  }}
                >
                  {machine.machineName}
                </div>
                <div
                  className="toolbar-muted"
                  title={machine.assemblyPath}
                  style={{
                    fontSize: 11,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {machineFolder(machine.assemblyPath)}
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={inserting || insertingPath !== ""}
                  title={`把 ${machine.assemblyPath} 插入当前装配体（原点）`}
                  onClick={() => void insertMachine(machine)}
                >
                  {inserting ? "插入中…" : "插入当前装配体"}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {toast ? <div className="toast-banner">{toast}</div> : null}

      {thumbPreview ? (
        <div
          className="graph-image-modal"
          onClick={() => setThumbPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label="缩略图大图"
        >
          <div
            className="graph-image-modal-inner"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="graph-image-close"
              onClick={() => setThumbPreview(null)}
            >
              关闭
            </button>
            <img src={thumbPreview.url} alt={thumbPreview.title} />
            <div className="toolbar-muted">{thumbPreview.title}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
