import { useCallback, useEffect, useRef, useState } from "react";
import { emptyProjectItem, type WorkProjectItem } from "./types";
import { isElectron } from "./electronApi";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import { loadState, saveState } from "./storage";
import { parseWorkProjectsXml, serializeWorkProjectsXml } from "./xmlCodec";
import {
  defaultWorkflowMarkdown,
  mergeSwProjectIntoPayload,
  parseWorkflowMarkdownOrJson,
  serializeWorkflowMarkdown,
  type WorkflowMdPayload,
} from "./workflowMdCodec";

const WORKFLOW_API_URL = import.meta.env.VITE_WORKFLOW_API_URL?.trim() ?? "";

function getWorkflowApiUrl() {
  if (WORKFLOW_API_URL) return WORKFLOW_API_URL;
  const chatApiUrl = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (!chatApiUrl) return "";
  return chatApiUrl.replace(/\/api\/chat$/i, "/api/workflow");
}

function clampProjectIndex(index: number, length: number): number {
  if (length <= 0) return -1;
  return Math.max(0, Math.min(index, length - 1));
}

function buildProjectFromSwResponse(
  xmlText: string,
  assemblyPathFromRes: string | undefined,
): WorkProjectItem {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    const ap = typeof assemblyPathFromRes === "string" ? assemblyPathFromRes.trim() : "";
    return { ...emptyProjectItem("未命名项目"), ProjectAssemblyPath: ap };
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
  if (ap) base.ProjectAssemblyPath = ap;
  return base;
}

function projectsForSwSync(payload: WorkflowMdPayload): WorkProjectItem[] {
  const oi = clampProjectIndex(payload.selectedOrderIndex, payload.orders.length);
  const order = oi >= 0 ? payload.orders[oi] : null;
  return order?.projects?.length ? order.projects : [emptyProjectItem("当前装配体")];
}

export default function WorkflowPage() {
  const remoteInitDoneRef = useRef(false);
  const localPersistReadyRef = useRef(false);
  const mdTextRef = useRef("");
  const skipRemoteSaveRef = useRef(false);

  const [mdText, setMdText] = useState(() => defaultWorkflowMarkdown());
  const [parseError, setParseError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [remoteSyncStatus, setRemoteSyncStatus] = useState("未同步");
  const [swBridgeStatus, setSwBridgeStatus] = useState("SolidWorks 插件：未检测");
  const [swBridgeReady, setSwBridgeReady] = useState(false);

  const workflowApiUrl = getWorkflowApiUrl();
  mdTextRef.current = mdText;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const parseCurrentMd = useCallback((): WorkflowMdPayload | null => {
    const payload = parseWorkflowMarkdownOrJson(mdTextRef.current);
    if (!payload?.orders?.length) {
      setParseError("Markdown 格式无法解析，请检查标题与表格结构");
      return null;
    }
    setParseError(null);
    return payload;
  }, []);

  const applyMdText = useCallback((next: string, options?: { skipRemote?: boolean }) => {
    if (options?.skipRemote) skipRemoteSaveRef.current = true;
    setMdText(next);
    mdTextRef.current = next;
    const payload = parseWorkflowMarkdownOrJson(next);
    setParseError(payload?.orders?.length ? null : "Markdown 格式无法解析");
  }, []);

  const saveToProjectFile = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (!workflowApiUrl) {
        if (!silent) setRemoteSyncStatus("未配置流程接口");
        return;
      }
      try {
        const res = await fetch(workflowApiUrl, {
          method: "PUT",
          headers: { "Content-Type": "text/markdown; charset=utf-8" },
          body: mdTextRef.current,
        });
        const text = await res.text();
        if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
        setRemoteSyncStatus(
          silent
            ? `已同步 ${new Date().toLocaleTimeString()}`
            : `已保存 ${new Date().toLocaleTimeString()}`,
        );
      } catch (err) {
        if (!silent) {
          setRemoteSyncStatus(
            `保存失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    },
    [workflowApiUrl],
  );

  const loadFromProjectFile = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (!workflowApiUrl) {
        if (!silent) setRemoteSyncStatus("未配置流程接口");
        return false;
      }
      try {
        const res = await fetch(workflowApiUrl);
        const text = await res.text();
        if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
        if (!text.trim()) return false;
        skipRemoteSaveRef.current = true;
        applyMdText(text, { skipRemote: true });
        setRemoteSyncStatus(
          silent
            ? `已加载 ${new Date().toLocaleTimeString()}`
            : `已从项目文件加载 ${new Date().toLocaleTimeString()}`,
        );
        return true;
      } catch (err) {
        if (!silent) {
          setRemoteSyncStatus(
            `加载失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
        return false;
      }
    },
    [applyMdText, workflowApiUrl],
  );

  const syncToSolidWorks = useCallback(async () => {
    if (!isSwBridgeAvailable()) return;
    const payload = parseWorkflowMarkdownOrJson(mdTextRef.current);
    if (!payload?.orders?.length) return;
    const list = projectsForSwSync(payload);
    const cur = clampProjectIndex(payload.selectedProjectIndex, list.length);
    const asm = (list[cur]?.ProjectAssemblyPath ?? "").trim();
    try {
      const ar = await swBridgeRequest({
        action: "set_bound_assembly",
        boundAssemblyPath: asm,
      });
      if (!ar.success) {
        setSwBridgeStatus(`同步绑定失败：${ar.message}`);
        return;
      }
      const wr = await swBridgeRequest({
        action: "set_work_projects_xml",
        workProjectsXml: serializeWorkProjectsXml(list),
      });
      if (!wr.success) {
        setSwBridgeStatus(`同步插件失败：${wr.message}`);
        return;
      }
      setSwBridgeStatus("SolidWorks：已同步");
    } catch (err) {
      setSwBridgeStatus(`同步失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const refreshModelAndWorkflowFromSw = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法刷新");
      return;
    }
    setSwBridgeStatus("正在刷新…");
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
        const base =
          parseWorkflowMarkdownOrJson(mdTextRef.current) ??
          parseWorkflowMarkdownOrJson(defaultWorkflowMarkdown());
        if (base) {
          const nextPayload = mergeSwProjectIntoPayload(base, merged);
          skipRemoteSaveRef.current = true;
          applyMdText(serializeWorkflowMarkdown(nextPayload), { skipRemote: true });
        }
      }
      showToast(res.message || "已刷新");
      setSwBridgeStatus("SolidWorks：已刷新");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg);
      setSwBridgeStatus(msg);
    }
  }, [applyMdText, showToast]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const loaded = await loadState();
      if (cancelled) return;
      let initial = loaded?.workflowMarkdown?.trim() || defaultWorkflowMarkdown();
      if (workflowApiUrl) {
        const fromRemote = await loadFromProjectFile({ silent: true });
        if (fromRemote && !cancelled) {
          initial = mdTextRef.current;
        }
      }
      skipRemoteSaveRef.current = true;
      applyMdText(initial, { skipRemote: true });

      if (isSwBridgeAvailable()) {
        try {
          const ping = await swBridgeRequest({ action: "ping" });
          if (ping.success) {
            setSwBridgeStatus(
              isElectron()
                ? "SolidWorks：已连接（本机 HTTP）"
                : "SolidWorks：已连接（经代理）",
            );
            const xmlRes = await swBridgeRequest({ action: "get_work_projects_xml" });
            const xmlText =
              xmlRes.success && typeof xmlRes.workProjectsXml === "string"
                ? xmlRes.workProjectsXml.trim()
                : "";
            if (xmlText.length > 0 && !cancelled) {
              const boundRes = await swBridgeRequest({ action: "get_bound_assembly" });
              const bound =
                typeof boundRes.boundAssemblyPath === "string"
                  ? boundRes.boundAssemblyPath.trim()
                  : "";
              const merged = buildProjectFromSwResponse(xmlText, bound || undefined);
              const base = parseWorkflowMarkdownOrJson(mdTextRef.current);
              if (base) {
                skipRemoteSaveRef.current = true;
                applyMdText(
                  serializeWorkflowMarkdown(mergeSwProjectIntoPayload(base, merged)),
                  { skipRemote: true },
                );
              }
            }
          } else {
            setSwBridgeStatus(ping.message || "ping 未成功");
          }
        } catch (err) {
          setSwBridgeStatus(err instanceof Error ? err.message : String(err));
        }
      } else if (isElectron()) {
        setSwBridgeStatus("未检测到 SolidWorks 桥");
      } else {
        setSwBridgeStatus("浏览器模式：需 dev:api 或配置 VITE_CHAT_API_URL");
      }

      if (!cancelled) {
        remoteInitDoneRef.current = true;
        localPersistReadyRef.current = true;
        setSwBridgeReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅启动时引导一次
  }, []);

  useEffect(() => {
    if (!localPersistReadyRef.current) return;
    void saveState({ schemaVersion: 2, workflowMarkdown: mdText });
  }, [mdText]);

  useEffect(() => {
    if (!workflowApiUrl || !remoteInitDoneRef.current) return;
    if (skipRemoteSaveRef.current) {
      skipRemoteSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void saveToProjectFile({ silent: true });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [mdText, workflowApiUrl, saveToProjectFile]);

  useEffect(() => {
    if (!localPersistReadyRef.current || !swBridgeReady) return;
    if (!isSwBridgeAvailable()) return;
    const timer = window.setTimeout(() => {
      void syncToSolidWorks();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [mdText, swBridgeReady, syncToSolidWorks]);

  return (
    <div className="workflow-shell workflow-shell--md-only">
      <header className="header-panel workflow-toolbar">
        {isSwBridgeAvailable() ? (
          <button type="button" onClick={() => void refreshModelAndWorkflowFromSw()}>
            刷新模型
          </button>
        ) : null}
        <span className="toolbar-muted">{remoteSyncStatus}</span>
        <span className="toolbar-muted">{swBridgeStatus}</span>
        {parseError ? (
          <span className="toolbar-muted" style={{ color: "var(--warn, #e6a23c)" }}>
            {parseError}
          </span>
        ) : null}
      </header>

      <section className="workflow-md-panel" aria-label="流程 Markdown">
        <textarea
          className="workflow-md-editor"
          spellCheck={false}
          value={mdText}
          onChange={(e) => {
            setMdText(e.target.value);
            mdTextRef.current = e.target.value;
            const payload = parseWorkflowMarkdownOrJson(e.target.value);
            setParseError(payload?.orders?.length ? null : "Markdown 格式无法解析");
          }}
          onBlur={() => void parseCurrentMd()}
          placeholder="在此编辑流程 Markdown…"
        />
      </section>

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
