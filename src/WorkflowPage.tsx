import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEventHandler,
} from "react";
import {
  CATEGORIES,
  emptyProjectItem,
  type WorkProjectItem,
} from "./types";
import { getElectronApi, isElectron } from "./electronApi";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import { loadState, saveState } from "./storage";
import { parseWorkProjectsXml, serializeWorkProjectsXml } from "./xmlCodec";

const LOG_FOLDER = "日志";
const DEFAULT_XML_FILENAME = "work_projects.xml";
const WORKFLOW_API_URL = import.meta.env.VITE_WORKFLOW_API_URL?.trim() ?? "";

type WorkflowRemotePayload = {
  version: 1;
  updatedAt: number;
  selectedIndex: number;
  addressReadMode: boolean;
  projects: WorkProjectItem[];
};

function getWorkflowApiUrl() {
  if (WORKFLOW_API_URL) {
    return WORKFLOW_API_URL;
  }
  const chatApiUrl = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (!chatApiUrl) {
    return "";
  }
  return chatApiUrl.replace(/\/api\/chat$/i, "/api/workflow");
}

function clampProjectIndex(index: number, length: number): number {
  if (length <= 0) return -1;
  return Math.max(0, Math.min(index, length - 1));
}

/** SW 合并 workflow 时保留用户已填的项目名（与装配体文件名无关） */
function withProjectNamePreserved(
  merged: WorkProjectItem,
  previous: WorkProjectItem | undefined,
): WorkProjectItem {
  const prevName = (previous?.ProjectName ?? "").trim();
  if (prevName) {
    return { ...merged, ProjectName: prevName };
  }
  return merged;
}

/** 从插件返回的 XML + 刷新结果合并出一条项目记录（用于写入当前选中行） */
function buildProjectFromSwResponse(
  xmlText: string,
  assemblyPathFromRes: string | undefined,
): WorkProjectItem {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    const ap = typeof assemblyPathFromRes === "string" ? assemblyPathFromRes.trim() : "";
    return {
      ...emptyProjectItem("未命名项目"),
      ProjectAssemblyPath: ap,
    };
  }
  const list = parseWorkProjectsXml(trimmed);
  const base =
    list.length > 0
      ? {
          ...list[0]!,
          ProjectAssemblyPath:
            (list[0]!.ProjectAssemblyPath ?? "").trim() ||
            (typeof assemblyPathFromRes === "string" ? assemblyPathFromRes.trim() : ""),
        }
      : emptyProjectItem("未命名项目");
  const ap =
    (base.ProjectAssemblyPath ?? "").trim() ||
    (typeof assemblyPathFromRes === "string" ? assemblyPathFromRes.trim() : "");
  if (ap) {
    base.ProjectAssemblyPath = ap;
  }
  return base;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      void window.prompt("复制以下路径（Ctrl+C）：", text);
      return true;
    } catch {
      return false;
    }
  }
}

export default function WorkflowPage() {
  const remoteInitDoneRef = useRef(false);
  const localPersistReadyRef = useRef(false);
  const [projects, setProjects] = useState<WorkProjectItem[]>(() => [
    emptyProjectItem("当前装配体"),
  ]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [addressReadMode, setAddressReadMode] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [remoteSyncStatus, setRemoteSyncStatus] = useState("未同步到项目文件");
  const [swBridgeStatus, setSwBridgeStatus] = useState(
    "SolidWorks 插件 HTTP：未检测",
  );
  const [swBridgeReady, setSwBridgeReady] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const workflowApiUrl = getWorkflowApiUrl();

  const safeIdx = clampProjectIndex(selectedIndex, projects.length);
  const current = safeIdx >= 0 ? projects[safeIdx]! : null;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    if (!localPersistReadyRef.current) return;
    void saveState({
      projects,
      selectedIndex: projects.length ? clampProjectIndex(selectedIndex, projects.length) : -1,
      addressReadMode,
    });
  }, [projects, selectedIndex, addressReadMode]);

  const patchCurrent = useCallback((patch: Partial<WorkProjectItem>) => {
    setProjects((prev) => {
      const idx = clampProjectIndex(selectedIndex, prev.length);
      if (idx < 0) return prev;
      const next = [...prev];
      next[idx] = { ...next[idx]!, ...patch };
      return next;
    });
  }, [selectedIndex]);

  const onImportXml: ChangeEventHandler<HTMLInputElement> = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const text = await f.text();
      const list = parseWorkProjectsXml(text);
      if (!list.length) {
        showToast("XML 中未解析到项目");
        return;
      }
      const normalized = list.map((one, i) => ({
        ...one,
        ProjectName: (one.ProjectName || "").trim() || `项目 ${i + 1}`,
      }));
      setProjects(normalized);
      setSelectedIndex(0);
      showToast(`已导入 XML（${normalized.length} 个项目）`);
    } catch (err) {
      showToast(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const exportXml = () => {
    try {
      const xml = serializeWorkProjectsXml(
        projects.length ? projects : [emptyProjectItem("当前装配体")],
      );
      const blob = new Blob([xml], { type: "application/xml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = DEFAULT_XML_FILENAME;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`已下载 ${DEFAULT_XML_FILENAME}`);
    } catch (err) {
      showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const refreshModelAndWorkflowFromSw = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法刷新。请启动插件或配置 VITE_SW_BRIDGE_URL。");
      return;
    }
    setSwBridgeStatus("正在刷新 BOM 与流程…");
    try {
      const res = await swBridgeRequest(
        { action: "refresh_model_and_workflow" },
        { userInitiated: true },
      );
      if (!res.success) {
        showToast(res.message || "刷新失败");
        setSwBridgeStatus(res.message || "刷新失败");
        return;
      }
      const xmlRes = await swBridgeRequest({ action: "get_work_projects_xml" });
      const xmlText =
        xmlRes.success && typeof xmlRes.workProjectsXml === "string"
          ? xmlRes.workProjectsXml.trim()
          : "";
      if (xmlText.length > 0) {
        const merged = buildProjectFromSwResponse(
          xmlText,
          typeof res.assemblyPath === "string" ? res.assemblyPath : undefined,
        );
        setProjects((prev) => {
          const idx = clampProjectIndex(selectedIndex, prev.length);
          const next = [...prev];
          if (next.length === 0) return [merged];
          next[idx] = withProjectNamePreserved(merged, prev[idx]);
          return next;
        });
      }
      showToast(res.message || "已刷新模型并更新流程");
      setSwBridgeStatus("SolidWorks 插件：已刷新出图与流程");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg);
      setSwBridgeStatus(msg);
    }
  }, [selectedIndex, showToast]);

  const pullActiveAssemblyFromSw = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast(
        "无 SolidWorks 桥：请启动 SolidWorks 插件（HTTP 8789）或运行 npm run dev:api / dev:web+sw。",
      );
      return;
    }
    try {
      const res = await swBridgeRequest({ action: "get_active_assembly_path" });
      if (!res.success) {
        showToast(res.message || "读取失败");
        return;
      }
      const p =
        typeof res.assemblyPath === "string" ? res.assemblyPath.trim() : "";
      if (!p) {
        showToast(res.message || "未获取到装配体路径");
        return;
      }
      patchCurrent({ ProjectAssemblyPath: p });
      setSwBridgeStatus("SolidWorks 插件：已连接并已读取当前装配体路径");
      showToast("已从 SolidWorks 填入当前装配体路径");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  }, [patchCurrent, showToast]);

  const addProject = useCallback(() => {
    setProjects((prev) => {
      const next = [...prev, emptyProjectItem(`新项目 ${prev.length + 1}`)];
      setSelectedIndex(next.length - 1);
      return next;
    });
  }, []);

  const removeCurrentProject = useCallback(() => {
    if (projects.length <= 1) {
      showToast("至少保留一个项目");
      return;
    }
    setProjects((prev) => {
      if (prev.length <= 1) return prev;
      const idx = clampProjectIndex(selectedIndex, prev.length);
      const next = prev.filter((_, i) => i !== idx);
      setSelectedIndex(Math.max(0, Math.min(idx, next.length - 1)));
      return next;
    });
  }, [projects.length, selectedIndex, showToast]);

  const handlePathActivate = useCallback(
    async (field: keyof WorkProjectItem, pathKind: "file" | "folder") => {
      const raw = current?.[field];
      const path = typeof raw === "string" ? raw.trim() : "";
      if (addressReadMode) {
        if (!path) {
          showToast("请先填写路径");
          return;
        }
        const api = getElectronApi();
        if (isElectron() && api) {
          try {
            if (pathKind === "file") {
              api.showItemInFolder(path);
              showToast("已在资源管理器中定位");
            } else {
              const err = await api.openPath(path);
              showToast(err ? `打开失败：${err}` : "已打开文件夹");
            }
          } catch (err) {
            showToast(
              `打开失败：${err instanceof Error ? err.message : String(err)}`,
            );
          }
          return;
        }
        void copyText(path).then((ok) =>
          showToast(
            ok ? "已复制路径到剪贴板，可在资源管理器地址栏粘贴打开" : "复制失败",
          ),
        );
        return;
      }
      const api = getElectronApi();
      if (isElectron() && api) {
        try {
          if (pathKind === "file") {
            const picked = await api.openFile({
              title: "选择文件",
              filters: [{ name: "所有文件", extensions: ["*"] }],
            });
            if (picked) {
              patchCurrent({ [field]: picked } as Partial<WorkProjectItem>);
            }
          } else {
            const picked = await api.openDirectory({ title: "选择文件夹" });
            if (picked) {
              patchCurrent({ [field]: picked } as Partial<WorkProjectItem>);
            }
          }
        } catch (err) {
          showToast(
            `选择路径失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
        return;
      }
      const suggestion =
        pathKind === "file"
          ? "请输入文件完整路径（浏览器无法像插件那样弹出系统文件框）。可从资源管理器地址栏复制。"
          : "请输入文件夹完整路径，可从资源管理器地址栏复制。";
      showToast(suggestion);
    },
    [addressReadMode, current, patchCurrent, showToast],
  );

  const statusRight = !current
    ? "请先在 SolidWorks 打开已保存的装配体并同步绑定路径"
    : addressReadMode
      ? "地址模式: 读取（点击地址框可复制路径）"
      : "地址模式: 写入（点击地址框查看填写说明）";

  function buildRemotePayload(): WorkflowRemotePayload {
    return {
      version: 1,
      updatedAt: Date.now(),
      selectedIndex: projects.length
        ? clampProjectIndex(selectedIndex, projects.length)
        : -1,
      addressReadMode,
      projects,
    };
  }

  async function saveToProjectFile(options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;
    if (!workflowApiUrl) {
      if (!silent) {
        setRemoteSyncStatus("未配置流程接口地址");
      }
      return;
    }
    try {
      const payload = buildRemotePayload();
      const res = await fetch(workflowApiUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || `HTTP ${res.status}`);
      }
      setRemoteSyncStatus(
        silent
          ? `已自动同步（${new Date().toLocaleTimeString()}）`
          : `已保存到项目文件（${new Date().toLocaleTimeString()}）`,
      );
    } catch (error) {
      if (!silent) {
        setRemoteSyncStatus(`保存失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  async function loadFromProjectFile(options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;
    if (!workflowApiUrl) {
      if (!silent) {
        setRemoteSyncStatus("未配置流程接口地址");
      }
      return;
    }
    try {
      const res = await fetch(workflowApiUrl);
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || `HTTP ${res.status}`);
      }
      const payload = JSON.parse(text) as WorkflowRemotePayload;
      const list = Array.isArray(payload.projects) ? payload.projects : [];
      if (list.length) {
        const idx = clampProjectIndex(payload.selectedIndex ?? 0, list.length);
        setProjects(list);
        setSelectedIndex(idx);
      } else {
        setProjects([emptyProjectItem("当前装配体")]);
        setSelectedIndex(0);
      }
      setAddressReadMode(Boolean(payload.addressReadMode));
      setRemoteSyncStatus(
        silent
          ? `已自动加载项目文件（${new Date().toLocaleTimeString()}）`
          : `已从项目文件加载（${new Date().toLocaleTimeString()}）`,
      );
    } catch (error) {
      if (!silent) {
        setRemoteSyncStatus(`加载失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      const loaded = await loadState();
      if (cancelled) return;
      let restoredSelected = 0;
      if (loaded?.projects?.length) {
        restoredSelected = clampProjectIndex(
          loaded.selectedIndex ?? 0,
          loaded.projects.length,
        );
        setProjects(loaded.projects);
        setSelectedIndex(restoredSelected);
        setAddressReadMode(!!loaded.addressReadMode);
      }

      let loadedFromSw = false;
      if (isSwBridgeAvailable()) {
        try {
          const ping = await swBridgeRequest({ action: "ping" });
          if (ping.success) {
            setSwBridgeStatus(
              isElectron()
                ? "SolidWorks 插件：已连接（本机 HTTP）"
                : "SolidWorks 插件：已连接（经 chat-proxy → 插件 HTTP）",
            );
            const boundRes = await swBridgeRequest({
              action: "get_bound_assembly",
            });
            const bound =
              typeof boundRes.boundAssemblyPath === "string"
                ? boundRes.boundAssemblyPath.trim()
                : "";

            const xmlRes = await swBridgeRequest({
              action: "get_work_projects_xml",
            });
            const xmlText =
              xmlRes.success && typeof xmlRes.workProjectsXml === "string"
                ? xmlRes.workProjectsXml.trim()
                : "";

            if (xmlText.length > 0) {
              const merged = buildProjectFromSwResponse(xmlText, bound || undefined);
              setProjects((prev) => {
                const base = prev.length ? prev : [emptyProjectItem("当前装配体")];
                const idx = clampProjectIndex(restoredSelected, base.length);
                const next = [...base];
                next[idx] = withProjectNamePreserved(merged, prev[idx]);
                return next;
              });
              loadedFromSw = true;
            } else if (bound) {
              const item = {
                ...emptyProjectItem("未命名项目"),
                ProjectAssemblyPath: bound,
              };
              setProjects((prev) => {
                const base = prev.length ? prev : [emptyProjectItem("当前装配体")];
                const idx = clampProjectIndex(restoredSelected, base.length);
                const next = [...base];
                next[idx] = withProjectNamePreserved(item, prev[idx]);
                return next;
              });
              loadedFromSw = true;
            }
          } else {
            setSwBridgeStatus(
              `SolidWorks 插件：${ping.message || "ping 未成功"}`,
            );
          }
        } catch (err) {
          setSwBridgeStatus(
            `SolidWorks：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } else if (isElectron()) {
        setSwBridgeStatus(
          "Electron 未暴露 swCommandBridge，且未配置可用的本机 HTTP 代理（VITE_SW_BRIDGE_URL）",
        );
      } else {
        setSwBridgeStatus(
          "浏览器模式：请运行 npm run dev:api 或设置 VITE_CHAT_API_URL / VITE_SW_BRIDGE_URL；亦可手动导出/导入 XML",
        );
      }

      if (!loadedFromSw && workflowApiUrl) {
        await loadFromProjectFile({ silent: true });
      }
      if (!cancelled) {
        remoteInitDoneRef.current = true;
        localPersistReadyRef.current = true;
        setSwBridgeReady(true);
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [workflowApiUrl]);

  useEffect(() => {
    if (!workflowApiUrl || !remoteInitDoneRef.current) {
      return;
    }
    void saveToProjectFile({ silent: true });
  }, [projects, selectedIndex, addressReadMode, workflowApiUrl]);

  useEffect(() => {
    if (!localPersistReadyRef.current || !swBridgeReady) return;
    if (!isSwBridgeAvailable()) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const list = projects.length ? projects : [emptyProjectItem("当前装配体")];
          const cur = clampProjectIndex(selectedIndex, list.length);
          const asm = (list[cur]?.ProjectAssemblyPath ?? "").trim();
          const ar = await swBridgeRequest({
            action: "set_bound_assembly",
            boundAssemblyPath: asm,
          });
          if (!ar.success) {
            setSwBridgeStatus(`同步绑定装配体失败：${ar.message}`);
            return;
          }
          const xml = serializeWorkProjectsXml(list);
          const wr = await swBridgeRequest({
            action: "set_work_projects_xml",
            workProjectsXml: xml,
          });
          if (!wr.success) {
            setSwBridgeStatus(`同步插件失败：${wr.message}`);
            return;
          }
          setSwBridgeStatus("SolidWorks 插件：已连接并已同步当前数据");
        } catch (err) {
          setSwBridgeStatus(
            `同步失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [projects, selectedIndex, swBridgeReady]);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <button type="button" onClick={() => fileRef.current?.click()}>
          导入 XML
        </button>
        <button type="button" onClick={exportXml}>
          导出 {DEFAULT_XML_FILENAME}
        </button>
        {isSwBridgeAvailable() ? (
          <button
            type="button"
            onClick={() => void refreshModelAndWorkflowFromSw()}
          >
            刷新模型
          </button>
        ) : null}
        <span className="toolbar-muted">{statusRight}</span>
        <span className="toolbar-muted">{remoteSyncStatus}</span>
        <span className="toolbar-muted">{swBridgeStatus}</span>
        <input
          ref={fileRef}
          className="hidden-input"
          type="file"
          accept=".xml,application/xml,text/xml"
          onChange={onImportXml}
        />
      </header>

      <div className="main-split workflow-single-column">
        <section className="detail-panel" style={{ gridColumn: "1 / -1" }}>
          <div
            className="asm-toolbar"
            style={{ flexWrap: "wrap", gap: 8, alignItems: "center" }}
          >
            <label
              className="caption"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                margin: 0,
              }}
            >
              项目名称
              <input
                type="text"
                disabled={!current}
                placeholder="自定义名称（与装配体无关）"
                value={current?.ProjectName ?? ""}
                onChange={(e) =>
                  current &&
                  patchCurrent({
                    ProjectName: e.target.value,
                  } as Partial<WorkProjectItem>)
                }
                style={{ minWidth: 160 }}
              />
            </label>
            <label
              className="caption"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                margin: 0,
              }}
            >
              切换项目
              <select
                value={safeIdx >= 0 ? safeIdx : 0}
                onChange={(e) => setSelectedIndex(Number(e.target.value))}
              >
                {projects.map((p, i) => (
                  <option key={i} value={i}>
                    {(p.ProjectName || "").trim() || `项目 ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={addProject}>
              新建项目
            </button>
            <button
              type="button"
              disabled={projects.length <= 1}
              onClick={() => void removeCurrentProject()}
            >
              删除当前项目
            </button>
            <button
              type="button"
              onClick={() => {
                setAddressReadMode((v) => !v);
              }}
            >
              {addressReadMode ? "模式: 读取" : "模式: 写入"}
            </button>
          </div>

          <div className="detail-scroll">
            <div className="category-block">
              <h3>当前项目的装配体（各项目流程独立保存）</h3>
              <div className="field-grid">
                <label className="caption">装配体路径</label>
                <input
                  type="text"
                  disabled={!current}
                  value={current?.ProjectAssemblyPath ?? ""}
                  onChange={(e) =>
                    current &&
                    patchCurrent({
                      ProjectAssemblyPath: e.target.value,
                    } as Partial<WorkProjectItem>)
                  }
                  onClick={() =>
                    void handlePathActivate("ProjectAssemblyPath", "file")
                  }
                  onDoubleClick={() =>
                    void handlePathActivate("ProjectAssemblyPath", "file")
                  }
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter") {
                      ev.preventDefault();
                      void handlePathActivate("ProjectAssemblyPath", "file");
                    }
                  }}
                />
                {current ? (
                  <span
                    style={{
                      gridColumn: "1 / -1",
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 8,
                      alignItems: "center",
                    }}
                  >
                    {isElectron() ? (
                      <button
                        type="button"
                        onClick={() =>
                          void handlePathActivate("ProjectAssemblyPath", "file")
                        }
                      >
                        选择 .sldasm
                      </button>
                    ) : null}
                    {isSwBridgeAvailable() ? (
                      <button
                        type="button"
                        onClick={() => void pullActiveAssemblyFromSw()}
                      >
                        从 SW 读取当前装配体
                      </button>
                    ) : null}
                    {isElectron() ? (
                      <button
                        type="button"
                        onClick={() => {
                          const p = (current.ProjectAssemblyPath ?? "").trim();
                          if (!p) {
                            showToast("请先填写装配体路径");
                            return;
                          }
                          void getElectronApi()?.showItemInFolder(p);
                        }}
                      >
                        在资源管理器中显示
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </div>
            </div>

            <p className="toolbar-muted" style={{ marginTop: 0 }}>
              可新建多个项目；切换「当前项目」后分别填写装配体与各分类出图地址、跟进说明。流程数据保存在装配体所在文件夹下的「
              {LOG_FOLDER}」子目录中的 <code>{DEFAULT_XML_FILENAME}</code>
              （SolidWorks 已加载插件时，经本机 HTTP 命令桥同步整份多项目 XML；浏览器可走
              chat-proxy）。插件绑定的装配体路径与「刷新模型」同步的是当前选中项目。旧版{" "}
              <code>%LOCALAPPDATA%\SolidWorksAddinStudy\work_projects.xml</code>{" "}
              仍会被读取作为迁移。若配置了流程接口，亦会同步到远程。
            </p>
            {CATEGORIES.map((cat) => {
              const pathKey = cat.pathFields.path;
              const followKey = cat.pathFields.followUp;
              const pathVal = current?.[pathKey];
              const followVal = current?.[followKey];
              const pathStr = typeof pathVal === "string" ? pathVal : "";
              const followStr = typeof followVal === "string" ? followVal : "";
              const kind = cat.pathIsFile ? "file" : "folder";

              return (
                <div key={cat.key} className="category-block">
                  <h3>{cat.title}</h3>
                  <div className="field-grid">
                    <label className="caption">地址</label>
                    <input
                      type="text"
                      disabled={!current}
                      value={pathStr}
                      onChange={(e) =>
                        current &&
                        patchCurrent({ [pathKey]: e.target.value } as Partial<WorkProjectItem>)
                      }
                      onClick={() => void handlePathActivate(pathKey, kind)}
                      onDoubleClick={() => void handlePathActivate(pathKey, kind)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter") {
                          ev.preventDefault();
                          void handlePathActivate(pathKey, kind);
                        }
                      }}
                    />
                    <label className="caption">跟进</label>
                    <textarea
                      disabled={!current}
                      value={followStr}
                      onChange={(e) =>
                        current &&
                        patchCurrent({ [followKey]: e.target.value } as Partial<WorkProjectItem>)
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
