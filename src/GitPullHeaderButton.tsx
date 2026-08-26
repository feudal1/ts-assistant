import { useCallback, useEffect, useRef, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import { getGitPullApiUrl } from "./chatProxyUrl";

const PULL_TOAST_EVENT = "git-pull-header:toast";

type ToastDetail = {
  id: number;
  tone: "success" | "error";
  text: string;
};

let toastSeq = 0;
function emitToast(tone: "success" | "error", text: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ToastDetail>(PULL_TOAST_EVENT, {
      detail: { id: ++toastSeq, tone, text },
    }),
  );
}

export default function GitPullHeaderButton() {
  const [running, setRunning] = useState(false);
  const [pushRunning, setPushRunning] = useState(false);
  const [toast, setToast] = useState<ToastDetail | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 订阅 push 状态：pull 与 push 共用工作区 git，避免并发操作
  useEffect(() => {
    if (!isElectron()) return;
    const api = getElectronApi();
    if (!api) return;
    const off = api.onGitPushScheduleChanged?.((status) => {
      setPushRunning(status.running);
    });
    return () => {
      off?.();
    };
  }, []);

  // 监听 pull 结果，弹 toast
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onMsg = (e: Event) => {
      const detail = (e as CustomEvent<ToastDetail>).detail;
      if (!detail) return;
      setToast(detail);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => {
        setToast((cur) => (cur?.id === detail.id ? null : cur));
      }, 4500);
    };
    window.addEventListener(PULL_TOAST_EVENT, onMsg);
    return () => {
      window.removeEventListener(PULL_TOAST_EVENT, onMsg);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const triggerPull = useCallback(async () => {
    if (running || pushRunning) return;
    setRunning(true);
    emitToast("success", "正在执行 git pull…");
    try {
      const api = getElectronApi();
      let result: { success?: boolean; message?: string };
      if (api?.triggerGitPullNow) {
        result = await api.triggerGitPullNow();
      } else {
        const res = await fetch(getGitPullApiUrl(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const data = (await res.json()) as { ok?: boolean; success?: boolean; message?: string };
        result = {
          success: Boolean(data.success ?? data.ok),
          message: data.message || (res.ok ? "git pull 已完成" : `HTTP ${res.status}`),
        };
      }
      if (result.success) {
        emitToast("success", `git pull 已完成 · ${result.message}`);
      } else {
        emitToast("error", `git pull 失败：${result.message || "未知错误"}`);
      }
    } catch (e) {
      emitToast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }, [running, pushRunning]);

  const disabled = running || pushRunning;

  return (
    <div className="git-pull-header">
      <button
        type="button"
        className={
          "git-pull-header-btn" +
          (running ? " git-pull-header-btn--running" : "")
        }
        disabled={disabled}
        title={
          pushRunning
            ? "git push 正在执行，请稍候再 pull"
            : "git pull（拉取 origin 当前分支最新代码）"
        }
        onClick={(e) => {
          e.stopPropagation();
          void triggerPull();
        }}
      >
        <span className="git-pull-header-dot" aria-hidden />
        <span>{running ? "pull 中…" : "git pull"}</span>
      </button>

      {toast ? (
        <div
          className={
            "git-pull-header-toast " +
            (toast.tone === "success"
              ? "git-pull-header-toast--ok"
              : "git-pull-header-toast--err")
          }
          role="status"
        >
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}
