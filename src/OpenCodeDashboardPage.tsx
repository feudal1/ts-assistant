import { useCallback, useEffect, useRef, useState } from "react";
import { opencodeDashboardIframeUrl, ensureOpenCodeDashboard } from "./opencodeDashboardWeb";

const OPENCODE_PROXY_PREFIX = "/opencode-dashboard-proxy";

type State =
  | { kind: "loading"; message: string }
  | { kind: "ready"; url: string }
  | { kind: "error"; message: string };

export default function OpenCodeDashboardPage() {
  const [state, setState] = useState<State>({ kind: "loading", message: "正在检查 OpenCode 会话总览…" });
  const [attempt, setAttempt] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const nestResetsRef = useRef(0);
  const loadCyclesRef = useRef(0);
  const maxLoadCycles = 3;

  const bumpIframe = useCallback(() => {
    if (loadCyclesRef.current >= maxLoadCycles) {
      setState({
        kind: "error",
        message:
          "OpenCode 会话总览 iframe 反复落到工作助手整站（/opencode-dashboard-proxy 未代理到 opencode-dashboard）。请重启 Vite（任务计划「工作项目助手-vite」或 npm run dev:web）后点重试。",
      });
      return;
    }
    if (nestResetsRef.current >= 2) {
      setState({
        kind: "error",
        message:
          "OpenCode 会话总览加载异常：代理路径丢失。请确认 chat-proxy(8787) 与 opencode-dashboard(8819) 在跑，并重启 Vite 后再试。",
      });
      return;
    }
    nestResetsRef.current += 1;
    setAttempt((v) => v + 1);
  }, []);

  /** 代理丢失时 iframe 内会落成工作助手 SPA；同源可读 path，postMessage 作兜底。 */
  const onFrameLoad = useCallback(() => {
    try {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      const path = win.location.pathname || "";
      if (path === OPENCODE_PROXY_PREFIX || path.startsWith(`${OPENCODE_PROXY_PREFIX}/`)) return;
      console.warn("[OpenCodeDashboardPage] nested feudal SPA at", path, "— resetting proxy iframe");
      bumpIframe();
    } catch {
      /* cross-origin */
    }
  }, [bumpIframe]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (!ev.data || ev.data.type !== "feudal-proxy-nest") return;
      bumpIframe();
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [bumpIframe]);

  const load = useCallback(async () => {
    loadCyclesRef.current += 1;
    if (loadCyclesRef.current > maxLoadCycles) {
      setState({
        kind: "error",
        message:
          "OpenCode 会话总览多次启动失败。请重启工作助手 Vite（5173）后重试；直连自检：http://127.0.0.1:5173/opencode-dashboard-proxy/api/health 应返回 JSON。",
      });
      return;
    }
    setState({ kind: "loading", message: "正在启动 OpenCode 会话总览…" });
    const result = await ensureOpenCodeDashboard();
    if (!result.ok) {
      setState({ kind: "error", message: result.message });
      return;
    }
    setState({ kind: "ready", url: opencodeDashboardIframeUrl() });
  }, []);

  useEffect(() => {
    void load();
  }, [load, attempt]);

  if (state.kind !== "ready") {
    return (
      <div className="devin-dashboard-page">
        <div className={state.kind === "error" ? "devin-dashboard-status devin-dashboard-status--error" : "devin-dashboard-status"}>
          <div>{state.message}</div>
          {state.kind === "error" ? (
            <button
              type="button"
              onClick={() => {
                loadCyclesRef.current = 0;
                nestResetsRef.current = 0;
                setAttempt((v) => v + 1);
              }}
            >
              重试
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="devin-dashboard-page">
      <iframe
        ref={iframeRef}
        key={`${state.url}-${attempt}`}
        className="devin-dashboard-frame"
        src={state.url}
        title="OpenCode 会话总览"
        onLoad={onFrameLoad}
      />
    </div>
  );
}
