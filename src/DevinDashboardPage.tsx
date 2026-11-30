import { useCallback, useEffect, useState } from "react";
import { devinDashboardIframeUrl, ensureDevinDashboard } from "./devinDashboardWeb";

type State =
  | { kind: "loading"; message: string }
  | { kind: "ready"; url: string }
  | { kind: "error"; message: string };

export default function DevinDashboardPage() {
  const [state, setState] = useState<State>({ kind: "loading", message: "正在检查 Devin 会话总览…" });
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async () => {
    setState({ kind: "loading", message: "正在启动 Devin 会话总览…" });
    const result = await ensureDevinDashboard();
    if (!result.ok) {
      setState({ kind: "error", message: result.message });
      return;
    }
    setState({ kind: "ready", url: devinDashboardIframeUrl() });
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
      <iframe
        key={`${state.url}-${attempt}`}
        className="devin-dashboard-frame"
        src={state.url}
        title="Devin 会话总览"
      />
    </div>
  );
}
