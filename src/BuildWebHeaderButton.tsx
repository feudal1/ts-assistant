import { useCallback, useEffect, useRef, useState } from "react";
import { getBuildWebApiUrl } from "./chatProxyUrl";

type ToastState = { tone: "success" | "error"; text: string } | null;

function formatBuiltAt(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString("zh-CN", { hour12: false });
}

export default function BuildWebHeaderButton() {
  const [running, setRunning] = useState(false);
  const [builtAt, setBuiltAt] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((tone: "success" | "error", text: string) => {
    setToast({ tone, text });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(getBuildWebApiUrl());
        const data = (await res.json()) as { builtAt?: number | null };
        if (!cancelled && typeof data.builtAt === "number") setBuiltAt(data.builtAt);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const triggerBuild = useCallback(async () => {
    if (running) return;
    setRunning(true);
    showToast("success", "正在打包网页（约十几秒）…");
    try {
      const res = await fetch(getBuildWebApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        builtAt?: number | null;
      };
      if (typeof data.builtAt === "number") setBuiltAt(data.builtAt);
      if (data.success) {
        showToast("success", data.message || "网页已更新，公网/iPad 刷新即可");
      } else {
        showToast("error", data.message || `HTTP ${res.status}`);
      }
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }, [running, showToast]);

  const builtLabel = formatBuiltAt(builtAt);

  return (
    <div className="git-pull-header">
      <button
        type="button"
        className={"git-pull-header-btn" + (running ? " git-pull-header-btn--running" : "")}
        disabled={running}
        title={
          builtLabel
            ? `重新打包 dist-web 给公网/iPad。当前打包：${builtLabel}`
            : "重新打包 dist-web，公网/iPad 刷新后生效"
        }
        onClick={(e) => {
          e.stopPropagation();
          void triggerBuild();
        }}
      >
        <span className="git-pull-header-dot" aria-hidden />
        <span>{running ? "部署中…" : "更新网页"}</span>
      </button>
      {toast ? (
        <div
          className={
            "git-pull-header-toast " +
            (toast.tone === "success" ? "git-pull-header-toast--ok" : "git-pull-header-toast--err")
          }
          role="status"
        >
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}
