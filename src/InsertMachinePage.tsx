import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import { getAssemblyBomItemThumbnailUrl } from "./assemblyBomApi";
import { pathLeafName } from "./orderFolderUtils";

/** 整机库默认根目录（完整流水线） */
const INSERT_MACHINE_DEFAULT_LIB_DIR = "E:\\cqh-图纸\\完整流水线";

const INSERT_MACHINE_LIB_DIR_CACHE_KEY = "insert-machine-lib-dir-v1";

/** 递归扫描深度上限（相对根目录） */
const INSERT_MACHINE_MAX_DEPTH = 3;

/** 一次最多列出的整机数，避免整库扫描失控 */
const INSERT_MACHINE_MAX_ITEMS = 400;

type MachineEntry = {
  /** SLDASM 完整路径（插入用） */
  fullPath: string;
  /** 文件名（去扩展名），与 BOM 缩略图库按名称对齐 */
  name: string;
  /** 相对库根目录的子路径（空 = 根目录下） */
  relDir: string;
};

function readCachedLibDir(): string {
  try {
    const v = window.localStorage.getItem(INSERT_MACHINE_LIB_DIR_CACHE_KEY);
    return v && v.trim() ? v.trim() : INSERT_MACHINE_DEFAULT_LIB_DIR;
  } catch {
    return INSERT_MACHINE_DEFAULT_LIB_DIR;
  }
}

function sldasmLeafName(path: string): string {
  return pathLeafName(path).replace(/\.sldasm$/i, "");
}

/** 拼接子路径（Windows 反斜杠风格，与库目录一致） */
function joinLibPath(root: string, relDir: string, name: string): string {
  const sep = root.includes("/") && !root.includes("\\") ? "/" : "\\";
  const base = root.replace(/[\\/]+$/, "");
  return relDir ? `${base}${sep}${relDir}${sep}${name}` : `${base}${sep}${name}`;
}

/** 广扫库目录：BFS 限深收集 .sldasm（跳过 ~$ 临时文件） */
async function scanMachineDir(rootDir: string): Promise<{
  entries: MachineEntry[];
  message: string;
}> {
  const api = getElectronApi();
  if (!api?.readdir) {
    return { entries: [], message: "需要 Electron 环境（无本地目录读取接口）" };
  }
  const entries: MachineEntry[] = [];
  let lastError = "";
  let visited = 0;
  let capped = false;
  const queue: Array<{ abs: string; rel: string; depth: number }> = [
    { abs: rootDir, rel: "", depth: 0 },
  ];
  while (queue.length > 0) {
    const { abs, rel, depth } = queue.shift()!;
    visited += 1;
    const res = await api.readdir(abs, { withFileTypes: true });
    if (!res.success) {
      lastError = res.message || lastError;
      continue;
    }
    for (const ent of res.entries ?? []) {
      if (ent.name.startsWith("~$")) continue;
      const childAbs = joinLibPath(abs, "", ent.name);
      if (ent.isDirectory) {
        if (depth < INSERT_MACHINE_MAX_DEPTH) {
          queue.push({
            abs: childAbs,
            rel: rel ? `${rel}\\${ent.name}` : ent.name,
            depth: depth + 1,
          });
        }
        continue;
      }
      if (!ent.name.toLowerCase().endsWith(".sldasm")) continue;
      if (entries.length >= INSERT_MACHINE_MAX_ITEMS) {
        capped = true;
        continue;
      }
      entries.push({
        fullPath: childAbs,
        name: sldasmLeafName(ent.name),
        relDir: rel,
      });
    }
  }
  if (entries.length === 0) {
    return {
      entries,
      message: lastError
        ? `扫描失败：${lastError}`
        : `该目录${visited > 1 ? "及其子目录" : ""}下没有找到 .sldasm 装配体`,
    };
  }
  return {
    entries,
    message: capped ? `已达 ${INSERT_MACHINE_MAX_ITEMS} 台上限，请更换到更具体的子目录` : "",
  };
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
 * 插入整机：从整机库（默认 E:\cqh-图纸\完整流水线，可更换）选整机（SLDASM），
 * 缩略图沿用 BOM 缩略图库（assembly-bom-item-thumbnail，按整机名查），
 * 一键插进 SolidWorks 当前装配体（insert_assembly_component，插入到原点）。
 */
export default function InsertMachinePage() {
  const [libDir, setLibDir] = useState<string>(readCachedLibDir);
  const [entries, setEntries] = useState<MachineEntry[]>([]);
  const [scanning, setScanning] = useState(false);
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

  const scan = useCallback(async (dir: string) => {
    setScanning(true);
    setHint("");
    try {
      const res = await scanMachineDir(dir);
      setEntries(res.entries);
      if (res.message) setHint(res.message);
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan(libDir);
    // 仅首次进入页面扫描一次；目录变更由「更换目录」按钮显式触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 当前活动装配体（插入目标），无桥时留空 */
  useEffect(() => {
    if (!isSwBridgeAvailable()) return;
    swBridgeRequest({ action: "get_active_assembly_path" })
      .then((res) => {
        if (res.success && res.assemblyPath) setActiveAssembly(res.assemblyPath);
      })
      .catch(() => {});
  }, []);

  const changeLibDir = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.openDirectory) {
      showToast("需要 Electron 环境才能选择目录");
      return;
    }
    const picked = await api.openDirectory({
      title: "选择整机库目录（递归列出其中 SLDASM）",
      defaultPath: libDir,
    });
    if (!picked) return;
    const next = picked.trim();
    setLibDir(next);
    try {
      window.localStorage.setItem(INSERT_MACHINE_LIB_DIR_CACHE_KEY, next);
    } catch {
      // 忽略
    }
    void scan(next);
  }, [libDir, scan, showToast]);

  const insertMachine = useCallback(
    async (entry: MachineEntry) => {
      if (!isSwBridgeAvailable()) {
        showToast("无 SolidWorks 桥：请确认 SW 已打开且插件已加载");
        return;
      }
      setInsertingPath(entry.fullPath);
      try {
        const res = await swBridgeRequest(
          { action: "insert_assembly_component", componentPath: entry.fullPath },
          { userInitiated: true },
        );
        if (res.success) {
          const target = res.assemblyPath ? ` → ${sldasmLeafName(res.assemblyPath)}` : "";
          showToast(`已插入「${entry.name}」${target}`);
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
    if (!kw) return entries;
    return entries.filter(
      (e) =>
        e.name.toLowerCase().includes(kw) || e.relDir.toLowerCase().includes(kw),
    );
  }, [entries, keyword]);

  if (!isElectron()) {
    return (
      <div className="empty-hint" style={{ padding: 24 }}>
        插入整机页面需要桌面版（Electron）环境：读取本机整机库目录并通过 SolidWorks
        插件桥插入装配体。
      </div>
    );
  }

  return (
    <div className="material-prep-embedded">
      <div className="toolbar-muted material-prep-hint">
        {hint ||
          (activeAssembly
            ? `插入目标（当前装配体）：${activeAssembly}`
            : "打开 SolidWorks 装配体后，点整机卡片上的「插入」即可把该整机插到装配体原点")}
      </div>

      <div className="material-prep-toolbar">
        <span
          className="toolbar-muted"
          title={libDir}
          style={{ maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis" }}
        >
          整机库：{libDir}
        </span>
        <button
          type="button"
          className="btn-secondary"
          disabled={scanning}
          onClick={() => void changeLibDir()}
        >
          更换目录
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={scanning}
          onClick={() => void scan(libDir)}
        >
          {scanning ? "扫描中…" : "重新扫描"}
        </button>
        <input
          className="workflow-input"
          style={{ minWidth: 160, flex: "0 1 240px" }}
          placeholder="按名称/目录过滤…"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
        <span className="toolbar-muted">共 {filtered.length} 台</span>
        {!isSwBridgeAvailable() ? (
          <span className="toolbar-muted" style={{ color: "#b45309" }}>
            （SolidWorks 桥未连接：只看不插）
          </span>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          {scanning
            ? "正在扫描整机库…"
            : hint || "没有整机。点「更换目录」选择包含整机装配体（SLDASM）的文件夹。"}
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fill, minmax(190px, 1fr))",
            gap: 12,
            padding: "4px 2px 24px",
          }}
        >
          {filtered.map((entry) => {
            const inserting = insertingPath === entry.fullPath;
            return (
              <div
                key={entry.fullPath}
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
                  machineName={entry.name}
                  onPreview={(url, title) => setThumbPreview({ url, title })}
                />
                <div
                  title={entry.fullPath}
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    lineHeight: 1.3,
                    wordBreak: "break-all",
                  }}
                >
                  {entry.name}
                </div>
                <div
                  className="toolbar-muted"
                  title={entry.relDir}
                  style={{
                    fontSize: 11,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {entry.relDir || "库根目录"}
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={inserting || insertingPath !== ""}
                  title={`把 ${entry.fullPath} 插入当前装配体（原点）`}
                  onClick={() => void insertMachine(entry)}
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
