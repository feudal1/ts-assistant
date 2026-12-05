import { useCallback, useEffect, useState } from "react";
import { devinDashboardServicesIframeUrl, ensureDevinDashboard } from "./devinDashboardWeb";

type State =
  | { kind: "loading"; message: string }
  | { kind: "ready"; url: string }
  | { kind: "error"; message: string };

export default function ServiceMonitorPage() {
  const [state, setState] = useState<State>({ kind: "loading", message: "正在检查服务监控…" });
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async () => {
    setState({ kind: "loading", message: "正在启动服务监控…" });
    const result = await ensureDevinDashboard();
    if (!result.ok) {
      setState({ kind: "error", message: result.message });
      return;
    }
    setState({ kind: "ready", url: devinDashboardServicesIframeUrl() });
  }, []);

  useEffect(() => {
    void load();
  }, [load, attempt]);

  const toolbar = (
    <div className="service-monitor-toolbar">
      <a className="service-monitor-home" href="/" title="回到工作助手菜单主页">
        ← 菜单主页
      </a>
      <a
        className="service-monitor-home service-monitor-home--external"
        href="https://feudal.ifree.page/"
        target="_blank"
        rel="noreferrer"
        title="打开我的主页"
      >
        我的主页 ↗
      </a>
    </div>
  );

  if (state.kind !== "ready") {
    return (
      <div className="devin-dashboard-page">
        {toolbar}
        <div className={state.kind === "error" ? "devin-dashboard-status devin-dashboard-status--error" : "devin-dashboard-status"}>
          <div>{state.message}</div>
          {state.kind === "error" ? (
            <button type="button" onClick={() => setAttempt((v) => v + 1)}>
              重试
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="devin-dashboard-page">
      {toolbar}
      <iframe
        key={`${state.url}-${attempt}`}
        className="devin-dashboard-frame"
        src={state.url}
        title="服务监控"
      />
    </div>
  );
}
