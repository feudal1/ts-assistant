import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  persistMediumShortLabel,
  readAppCache,
  writeAppCache,
} from "./appLocalCache";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import {
  getElectronApi,
  isDetachedRenderer,
  isElectron,
} from "./electronApi";

const DESKTOP_ONLY_POPOUT_HINT =
  "「SW 命令」独立窗口仅在 Electron 桌面版可用。\n\n" +
  "若你在浏览器里打开了 localhost：请关掉该标签，改用自动弹出的桌面窗口。\n\n" +
  "若使用 npm run dev：不要用「--mode web」模式（例如 dev:web+sw 只有浏览器）；可改用 npm run dev:all 或默认 vite（会启动 Electron）。";

const SW_COMMANDS_MRU_CACHE_KEY = "sw-commands-mru-v1";
const SW_COMMANDS_FAVORITES_CACHE_KEY = "sw-commands-favorites-v1";

/** 单次执行一条记录，从早到晚追加（最多保留 EXEC_LOG_CAP 条） */
const EXEC_LOG_CAP = 500;

type SwCommandsCacheV2 = {
  version: 2;
  /** 与列表匹配用的小写键名（与执行成功后 state 一致） */
  localizedNames: string[];
  /** 按时间顺序的成功执行 commandName（插件 LocalizedName），最早的在索引 0 */
  executionLog: string[];
};

function parseSwCommandsCache(raw: string | null): {
  localizedNames: string[];
  executionLog: string[];
} {
  if (!raw?.trim()) return { localizedNames: [], executionLog: [] };
  try {
    const j = JSON.parse(raw) as unknown;
    if (!j || typeof j !== "object") return { localizedNames: [], executionLog: [] };
    const o = j as Record<string, unknown>;
    if (o.version === 2) {
      const names = o.localizedNames;
      const log = o.executionLog;
      return {
        localizedNames: Array.isArray(names)
          ? names.filter((x): x is string => typeof x === "string")
          : [],
        executionLog: Array.isArray(log)
          ? log.filter((x): x is string => typeof x === "string")
          : [],
      };
    }
    if (o.version === 1) {
      const arr = o.localizedNames;
      return {
        localizedNames: Array.isArray(arr)
          ? arr.filter((x): x is string => typeof x === "string")
          : [],
        executionLog: [],
      };
    }
    return { localizedNames: [], executionLog: [] };
  } catch {
    return { localizedNames: [], executionLog: [] };
  }
}

type BridgeCommandRow = {
  id: number;
  name: string;
  localizedName: string;
  tooltip: string;
};

function parseBridgeCommands(raw: unknown): BridgeCommandRow[] {
  if (!Array.isArray(raw)) return [];
  const out: BridgeCommandRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const idRaw = o.id;
    const id =
      typeof idRaw === "number"
        ? idRaw
        : typeof idRaw === "string"
          ? Number.parseInt(idRaw, 10)
          : NaN;
    if (!Number.isFinite(id)) continue;
    out.push({
      id,
      name: typeof o.name === "string" ? o.name : "",
      localizedName:
        typeof o.localizedName === "string" ? o.localizedName : "",
      tooltip: typeof o.tooltip === "string" ? o.tooltip : "",
    });
  }
  return out;
}

type SwCommandFavoriteFolder = {
  id: string;
  name: string;
  /** 与 MRU 一致：小写 LocalizedName，顺序即该收藏夹内置顶顺序 */
  keys: string[];
};

type SwCommandsFavoritesCacheV2 = {
  version: 2;
  activeFolderId: string;
  folders: SwCommandFavoriteFolder[];
};

function newFavoriteFolderId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `f-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function normalizeCommandKeys(keys: unknown): string[] {
  if (!Array.isArray(keys)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of keys) {
    if (typeof x !== "string") continue;
    const k = x.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

function parseSwCommandsFavoritesState(raw: string | null): {
  activeFolderId: string;
  folders: SwCommandFavoriteFolder[];
} {
  const emptyDefault = (): {
    activeFolderId: string;
    folders: SwCommandFavoriteFolder[];
  } => {
    const id = newFavoriteFolderId();
    return {
      activeFolderId: id,
      folders: [{ id, name: "默认", keys: [] }],
    };
  };

  if (!raw?.trim()) return emptyDefault();
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    if (j.version === 2 && Array.isArray(j.folders)) {
      const usedIds = new Set<string>();
      const folders: SwCommandFavoriteFolder[] = [];
      for (const item of j.folders) {
        if (!item || typeof item !== "object") continue;
        const o = item as Record<string, unknown>;
        let id = typeof o.id === "string" && o.id.trim() ? o.id.trim() : "";
        if (!id || usedIds.has(id)) id = newFavoriteFolderId();
        usedIds.add(id);
        const nameRaw = typeof o.name === "string" ? o.name.trim() : "";
        folders.push({
          id,
          name: nameRaw || "未命名",
          keys: normalizeCommandKeys(o.keys),
        });
      }
      if (folders.length === 0) return emptyDefault();
      let activeFolderId =
        typeof j.activeFolderId === "string" ? j.activeFolderId.trim() : "";
      if (!folders.some((f) => f.id === activeFolderId)) {
        activeFolderId = folders[0].id;
      }
      return { activeFolderId, folders };
    }
    if (j.version === 1 && Array.isArray(j.keys)) {
      const keys = normalizeCommandKeys(j.keys);
      const id = newFavoriteFolderId();
      return {
        activeFolderId: id,
        folders: [{ id, name: "默认", keys }],
      };
    }
  } catch {
    /* fallthrough */
  }
  return emptyDefault();
}

export default function SolidWorksCommandsPage() {
  const [filter, setFilter] = useState("");
  const [syncHint, setSyncHint] = useState("");
  const [lastResult, setLastResult] = useState<SwCommandBridgeResult | null>(
    null,
  );
  const [bridgeCommands, setBridgeCommands] = useState<BridgeCommandRow[]>(
    [],
  );
  /** 最近执行的命令 LocalizedName（越靠前越新）；用于把常用命令排到列表最前 */
  const [mruLocalizedNames, setMruLocalizedNames] = useState<string[]>([]);
  /** 成功执行时间线，用于「前 20 次调用」分割线 */
  const [executionLog, setExecutionLog] = useState<string[]>([]);
  const [favoriteState, setFavoriteState] = useState<{
    activeFolderId: string;
    folders: SwCommandFavoriteFolder[];
  }>(() => {
    const id = newFavoriteFolderId();
    return { activeFolderId: id, folders: [{ id, name: "默认", keys: [] }] };
  });
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [mcpToolCount, setMcpToolCount] = useState<number | null>(null);
  const [runningKey, setRunningKey] = useState<string | null>(null);

  /** Electron 下 window.prompt 不可靠；用页内输入代替 */
  const [folderNameDialog, setFolderNameDialog] = useState<
    null | "create" | "rename"
  >(null);
  const [folderNameDraft, setFolderNameDraft] = useState("");

  const favoriteStateRef = useRef(favoriteState);
  favoriteStateRef.current = favoriteState;

  const favoriteKeys = useMemo(() => {
    const f = favoriteState.folders.find(
      (x) => x.id === favoriteState.activeFolderId,
    );
    return f?.keys ?? [];
  }, [favoriteState.activeFolderId, favoriteState.folders]);

  const favoriteKeySet = useMemo(
    () => new Set(favoriteKeys),
    [favoriteKeys],
  );

  const orderedBridgeCommands = useMemo(() => {
    const byKey = new Map(
      bridgeCommands.map((c) => [c.localizedName.trim().toLowerCase(), c]),
    );
    const seen = new Set<string>();
    const out: BridgeCommandRow[] = [];
    const pushIfPresent = (rawKey: string) => {
      const k = rawKey.trim().toLowerCase();
      if (!k || seen.has(k)) return;
      const c = byKey.get(k);
      if (c) {
        out.push(c);
        seen.add(k);
      }
    };
    for (const k of favoriteKeys) pushIfPresent(k);
    for (const raw of mruLocalizedNames) pushIfPresent(raw);
    for (const c of bridgeCommands) {
      const k = c.localizedName.trim().toLowerCase();
      if (!seen.has(k)) {
        out.push(c);
        seen.add(k);
      }
    }
    return out;
  }, [bridgeCommands, mruLocalizedNames, favoriteKeys]);

  const filteredBridgeCommands = useMemo(() => {
    let rows = orderedBridgeCommands;
    if (favoritesOnly) {
      rows = rows.filter((c) =>
        favoriteKeySet.has(c.localizedName.trim().toLowerCase()),
      );
    }
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((c) => {
      return (
        String(c.id).includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.localizedName.toLowerCase().includes(q) ||
        c.tooltip.toLowerCase().includes(q)
      );
    });
  }, [filter, orderedBridgeCommands, favoritesOnly, favoriteKeySet]);

  /** 前 20 次调用涉及的 command：在当前表格顺序下，在最后出现的那一行下画分割线 */
  const firstTwentyCallsDividerRowKey = useMemo(() => {
    if (executionLog.length < 20) return null;
    const involved = new Set(
      executionLog
        .slice(0, 20)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
    );
    if (involved.size === 0) return null;
    for (let i = filteredBridgeCommands.length - 1; i >= 0; i--) {
      const c = filteredBridgeCommands[i];
      const k = c.localizedName.trim().toLowerCase();
      if (involved.has(k)) {
        return `${c.id}-${c.localizedName}`;
      }
    }
    return null;
  }, [executionLog, filteredBridgeCommands]);

  const refreshPluginSide = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      setSyncHint("当前无法连接 SolidWorks 桥。");
      setBridgeCommands([]);
      setMcpToolCount(null);
      return;
    }
    setSyncHint("正在向插件查询 list_commands / list_tools…");
    try {
      const [cmdRes, toolsRes] = await Promise.all([
        swBridgeRequest({ action: "list_commands" }, { userInitiated: true }),
        swBridgeRequest({ action: "list_tools" }, { userInitiated: true }),
      ]);
      if (!cmdRes.success) {
        setBridgeCommands([]);
        setMcpToolCount(null);
        setSyncHint(cmdRes.message || "list_commands 失败");
        return;
      }
      const cmds = parseBridgeCommands(cmdRes.commands);
      setBridgeCommands(cmds);
      setMcpToolCount(
        toolsRes.success ? (toolsRes.tools?.length ?? 0) : null,
      );
      const extra =
        toolsRes.success === false
          ? `；list_tools：${toolsRes.message || "失败"}`
          : "";
      setSyncHint(
        `插件命令 ${cmds.length} 条；MCP 工具 ${toolsRes.success ? toolsRes.tools?.length ?? 0 : "?"} 个${extra}`,
      );
    } catch (e) {
      setBridgeCommands([]);
      setMcpToolCount(null);
      setSyncHint(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refreshPluginSide();
  }, [refreshPluginSide]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [mruRaw, favRaw] = await Promise.all([
        readAppCache(SW_COMMANDS_MRU_CACHE_KEY),
        readAppCache(SW_COMMANDS_FAVORITES_CACHE_KEY),
      ]);
      if (cancelled) return;
      const { localizedNames, executionLog: log } = parseSwCommandsCache(mruRaw);
      if (localizedNames.length > 0) {
        setMruLocalizedNames(localizedNames);
      }
      if (log.length > 0) {
        setExecutionLog(log.slice(-EXEC_LOG_CAP));
      }
      const favState = parseSwCommandsFavoritesState(favRaw);
      setFavoriteState(favState);
      setPrefsHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!prefsHydrated) return;
    const payload: SwCommandsCacheV2 = {
      version: 2,
      localizedNames: mruLocalizedNames,
      executionLog,
    };
    void writeAppCache(SW_COMMANDS_MRU_CACHE_KEY, JSON.stringify(payload));
  }, [mruLocalizedNames, executionLog, prefsHydrated]);

  useEffect(() => {
    if (!prefsHydrated) return;
    const payload: SwCommandsFavoritesCacheV2 = {
      version: 2,
      activeFolderId: favoriteState.activeFolderId,
      folders: favoriteState.folders,
    };
    void writeAppCache(
      SW_COMMANDS_FAVORITES_CACHE_KEY,
      JSON.stringify(payload),
    );
  }, [favoriteState, prefsHydrated]);

  const toggleFavorite = useCallback((localizedName: string) => {
    const k = localizedName.trim().toLowerCase();
    if (!k) return;
    setFavoriteState((prev) => {
      const aid = prev.activeFolderId;
      const folders = prev.folders.map((f) => {
        if (f.id !== aid) return f;
        const has = f.keys.includes(k);
        const keys = has
          ? f.keys.filter((x) => x !== k)
          : [...f.keys, k];
        return { ...f, keys };
      });
      return { ...prev, folders };
    });
  }, []);

  const openCreateFolder = useCallback(() => {
    setFolderNameDraft("新收藏夹");
    setFolderNameDialog("create");
  }, []);

  const openRenameFolder = useCallback(() => {
    const prev = favoriteStateRef.current;
    const cur = prev.folders.find((f) => f.id === prev.activeFolderId);
    setFolderNameDraft(cur?.name ?? "");
    setFolderNameDialog("rename");
  }, []);

  const cancelFolderNameDialog = useCallback(() => {
    setFolderNameDialog(null);
  }, []);

  const commitFolderNameDialog = useCallback(() => {
    const name = folderNameDraft.trim();
    if (!name) return;
    const mode = folderNameDialog;
    if (!mode) return;
    if (mode === "create") {
      const id = newFavoriteFolderId();
      setFavoriteState((prev) => ({
        activeFolderId: id,
        folders: [...prev.folders, { id, name, keys: [] }],
      }));
    } else {
      setFavoriteState((prev) => ({
        ...prev,
        folders: prev.folders.map((f) =>
          f.id === prev.activeFolderId ? { ...f, name } : f,
        ),
      }));
    }
    setFolderNameDialog(null);
  }, [folderNameDraft, folderNameDialog]);

  const deleteActiveFavoriteFolder = useCallback(() => {
    const prev = favoriteStateRef.current;
    if (prev.folders.length <= 1) return;
    const cur = prev.folders.find((f) => f.id === prev.activeFolderId);
    if (
      !window.confirm(
        `删除收藏夹「${cur?.name ?? ""}」？其中的命令收藏将一并删除。`,
      )
    ) {
      return;
    }
    const remaining = prev.folders.filter(
      (f) => f.id !== prev.activeFolderId,
    );
    const activeFolderId = remaining[0]!.id;
    setFavoriteState({ activeFolderId, folders: remaining });
  }, []);

  const openDetachedSwCommands = useCallback(() => {
    if (isElectron()) {
      void getElectronApi()?.openDetachedWindow("swCommands");
      return;
    }
    window.alert(DESKTOP_ONLY_POPOUT_HINT);
  }, []);

  const runExecuteCommand = useCallback(async (localizedName: string) => {
    const key = `exec:${localizedName}`;
    setRunningKey(key);
    try {
      const res = await swBridgeRequest(
        { action: "execute_command", commandName: localizedName },
        { userInitiated: true },
      );
      setLastResult(res);
      if (res.success && localizedName.trim()) {
        const key = localizedName.trim().toLowerCase();
        setMruLocalizedNames((prev) => [
          key,
          ...prev.filter((x) => x.toLowerCase() !== key),
        ]);
        setExecutionLog((prev) =>
          [...prev, localizedName.trim()].slice(-EXEC_LOG_CAP),
        );
      }
    } catch (e) {
      setLastResult(null);
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningKey(null);
    }
  }, []);

  if (!isSwBridgeAvailable()) {
    return (
      <div className="workflow-shell">
        <p className="toolbar-muted">
          需要 Electron 暴露 <code>swCommandBridge</code>，或配置{" "}
          <code>VITE_SW_BRIDGE_URL</code> / <code>VITE_CHAT_API_URL</code>{" "}
          以连接本机 SolidWorks 插件 HTTP（默认 <code>127.0.0.1:8789</code>
          ）。
        </p>
      </div>
    );
  }

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>SolidWorks 命令注册表</h2>
          <p className="toolbar-muted" style={{ margin: "4px 0 0", fontSize: 12 }}>
            列表来自插件 <code>list_commands</code>（与已加载 DLL 一致）；执行走桥接{" "}
            <code>execute_command</code>（<code>commandName</code> 为下表「键名」）。当前收藏夹内的命令会置顶；数据写入{" "}
            {persistMediumShortLabel()}。
          </p>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <input
            type="search"
            placeholder="筛选 ID / 名称 / 键名 / 说明…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={{
              minWidth: 220,
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #e5e6eb",
            }}
          />
          <span
            className="toolbar-muted"
            style={{ fontSize: 13, marginRight: 4 }}
          >
            收藏夹
          </span>
          <select
            aria-label="当前收藏夹"
            value={favoriteState.activeFolderId}
            onChange={(e) =>
              setFavoriteState((prev) => ({
                ...prev,
                activeFolderId: e.target.value,
              }))
            }
            style={{
              minWidth: 140,
              maxWidth: 220,
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #e5e6eb",
              font: "inherit",
              fontSize: 13,
            }}
          >
            {favoriteState.folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}（{f.keys.length}）
              </option>
            ))}
          </select>
          <button
            type="button"
            title="新建空收藏夹并切换到该夹"
            onClick={openCreateFolder}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #e5e6eb",
              background: "#fff",
              cursor: "pointer",
              font: "inherit",
              fontSize: 13,
            }}
          >
            新建
          </button>
          <button
            type="button"
            title="重命名当前收藏夹"
            onClick={openRenameFolder}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #e5e6eb",
              background: "#fff",
              cursor: "pointer",
              font: "inherit",
              fontSize: 13,
            }}
          >
            重命名
          </button>
          <button
            type="button"
            title={
              favoriteState.folders.length <= 1
                ? "至少保留一个收藏夹"
                : "删除当前收藏夹"
            }
            disabled={favoriteState.folders.length <= 1}
            onClick={deleteActiveFavoriteFolder}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #e5e6eb",
              background:
                favoriteState.folders.length <= 1 ? "#f5f5f5" : "#fff",
              color: favoriteState.folders.length <= 1 ? "#c0c4cc" : "#1d2129",
              cursor:
                favoriteState.folders.length <= 1 ? "not-allowed" : "pointer",
              font: "inherit",
              fontSize: 13,
            }}
          >
            删除
          </button>
          {folderNameDialog ? (
            <>
              <span className="toolbar-muted" style={{ fontSize: 13 }}>
                {folderNameDialog === "create" ? "新建名称" : "重命名"}
              </span>
              <input
                type="text"
                aria-label={
                  folderNameDialog === "create" ? "新建收藏夹名称" : "收藏夹名称"
                }
                value={folderNameDraft}
                onChange={(e) => setFolderNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitFolderNameDialog();
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelFolderNameDialog();
                  }
                }}
                autoFocus
                style={{
                  minWidth: 160,
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #e5e6eb",
                  font: "inherit",
                  fontSize: 13,
                }}
              />
              <button
                type="button"
                className="primary"
                onClick={() => commitFolderNameDialog()}
                style={{ fontSize: 13 }}
              >
                确定
              </button>
              <button
                type="button"
                onClick={cancelFolderNameDialog}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #e5e6eb",
                  background: "#fff",
                  cursor: "pointer",
                  font: "inherit",
                  fontSize: 13,
                }}
              >
                取消
              </button>
            </>
          ) : null}
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 13,
              cursor: "pointer",
              userSelect: "none",
            }}
          >
            <input
              type="checkbox"
              checked={favoritesOnly}
              onChange={(e) => setFavoritesOnly(e.target.checked)}
            />
            仅当前夹
          </label>
          <button
            type="button"
            className="primary"
            onClick={() => void refreshPluginSide()}
          >
            同步插件侧列表
          </button>
          {!isDetachedRenderer() ? (
            <button
              type="button"
              style={
                isElectron()
                  ? {
                      padding: "6px 12px",
                      borderRadius: 6,
                      border: "1px solid #1664ff",
                      background: "#fff",
                      color: "#1664ff",
                      cursor: "pointer",
                      font: "inherit",
                    }
                  : {
                      padding: "6px 12px",
                      borderRadius: 6,
                      border: "1px dashed #c9cdd4",
                      background: "#fafafa",
                      color: "#86909c",
                      cursor: "pointer",
                      font: "inherit",
                    }
              }
              title={
                isElectron()
                  ? "在新窗口只打开本页（与顶栏「新窗口」相同）"
                  : "仅在 Electron 桌面窗口可用"
              }
              onClick={openDetachedSwCommands}
            >
              {isElectron() ? "独立窗口" : "独立窗口（桌面版）"}
            </button>
          ) : null}
          <span className="toolbar-muted" style={{ fontSize: 12 }}>
            {syncHint}
          </span>
        </div>
      </header>

      <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <h3 style={{ margin: "12px 0 8px", fontSize: 14 }}>
          插件 list_commands · execute_command
        </h3>
        <table className="part-status-table" style={{ width: "100%" }}>
          <thead>
            <tr>
              <th style={{ width: 72 }}>ID</th>
              <th>名称</th>
              <th style={{ width: 140 }}>commandName</th>
              <th style={{ width: 72 }}>收藏</th>
              <th style={{ width: 120 }}>执行</th>
            </tr>
          </thead>
          <tbody>
            {filteredBridgeCommands.length === 0 ? (
              <tr>
                <td colSpan={5} className="toolbar-muted" style={{ padding: 16 }}>
                  {bridgeCommands.length === 0
                    ? "暂无数据。请点击「同步插件侧列表」或确认 SolidWorks 已加载插件。"
                    : favoritesOnly && favoriteKeys.length === 0
                      ? "当前收藏夹暂无命令。切换上方收藏夹或点击「☆」加入（顺序由添加先后决定置顶）。"
                      : favoritesOnly
                        ? "当前筛选下没有匹配的收藏命令。"
                        : "没有匹配筛选条件的命令。"}
                </td>
              </tr>
            ) : (
              filteredBridgeCommands.map((c) => {
                const key = `exec:${c.localizedName}`;
                const busy = runningKey === key;
                const rowKey = `${c.id}-${c.localizedName}`;
                const lk = c.localizedName.trim().toLowerCase();
                const isFav = lk ? favoriteKeySet.has(lk) : false;
                const dividerBelow =
                  firstTwentyCallsDividerRowKey !== null &&
                  firstTwentyCallsDividerRowKey === rowKey;
                const cellDividerStyle = dividerBelow
                  ? { borderBottom: "2px solid #c9cdd4" as const }
                  : undefined;
                return (
                  <tr key={rowKey}>
                    <td style={cellDividerStyle}>{c.id}</td>
                    <td style={cellDividerStyle} title={c.tooltip}>
                      {c.name}
                    </td>
                    <td style={cellDividerStyle}>
                      <code style={{ fontSize: 12 }}>{c.localizedName}</code>
                    </td>
                    <td style={cellDividerStyle}>
                      <button
                        type="button"
                        title={isFav ? "从当前收藏夹移除" : "加入当前收藏夹"}
                        aria-label={isFav ? "从当前收藏夹移除" : "加入当前收藏夹"}
                        disabled={!c.localizedName.trim()}
                        onClick={() => toggleFavorite(c.localizedName)}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 6,
                          border: "1px solid #e5e6eb",
                          background: isFav ? "#fff7e8" : "#fff",
                          cursor: c.localizedName.trim()
                            ? "pointer"
                            : "not-allowed",
                          font: "inherit",
                          fontSize: 16,
                          lineHeight: 1,
                        }}
                      >
                        {isFav ? "★" : "☆"}
                      </button>
                    </td>
                    <td style={cellDividerStyle}>
                      <button
                        type="button"
                        className="primary"
                        disabled={busy || !c.localizedName.trim()}
                        onClick={() =>
                          void runExecuteCommand(c.localizedName.trim())
                        }
                      >
                        {busy ? "执行中…" : "执行"}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {mcpToolCount !== null ? (
          <p className="toolbar-muted" style={{ marginTop: 12, fontSize: 12 }}>
            插件 <code>list_tools</code> 返回 {mcpToolCount} 个 MCP 工具（例如{" "}
            <code>sw_cmd_&lt;ID&gt;</code>，供对话 / <code>call_tool</code> 使用）。
          </p>
        ) : null}

        {lastResult ? (
          <>
            <h3 style={{ margin: "16px 0 8px", fontSize: 14 }}>上次桥接响应</h3>
            <pre
              style={{
                fontSize: 12,
                overflow: "auto",
                maxHeight: 280,
                background: "#f0f8ff",
                padding: 10,
                borderRadius: 6,
                margin: 0,
              }}
            >
              {JSON.stringify(lastResult, null, 2)}
            </pre>
          </>
        ) : null}
      </div>
    </div>
  );
}
