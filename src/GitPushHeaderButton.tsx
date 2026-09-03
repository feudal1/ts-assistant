import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type {
  GitPushScheduleConfig,
  GitPushScheduleStatus,
} from "./electronApiTypes";

type EmptyStatus = GitPushScheduleStatus;

const EMPTY_STATUS: EmptyStatus = {
  config: { enabled: true, hour: 5, minute: 30 },
  running: false,
  history: [],
  nextRunAt: null,
  repoRoot: "",
};

const SCHEDULE_EVENT = "git-push-header:toast";

type ToastDetail = {
  id: number;
  tone: "success" | "error";
  text: string;
};

let toastSeq = 0;
function emitToast(tone: "success" | "error", text: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ToastDetail>(SCHEDULE_EVENT, {
      detail: { id: ++toastSeq, tone, text },
    }),
  );
}

function pad2(n: number): string {
  return n.toString().padStart(2, "0");
}

function formatClockTime(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString("zh-CN", { hour12: false });
}

function formatShortTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("zh-CN", { hour12: false });
}

function formatRelative(ms: number): string {
  const diff = ms - Date.now();
  const abs = Math.abs(diff);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (abs < minute) return diff >= 0 ? "不到 1 分钟" : "刚刚";
  if (abs < hour) {
    const m = Math.round(abs / minute);
    return diff >= 0 ? `${m} 分钟后` : `${m} 分钟前`;
  }
  if (abs < day) {
    const h = Math.floor(abs / hour);
    const m = Math.round((abs % hour) / minute);
    return diff >= 0
      ? `${h} 小时${m > 0 ? ` ${m} 分` : ""}后`
      : `${h} 小时${m > 0 ? ` ${m} 分` : ""}前`;
  }
  const d = Math.floor(abs / day);
  return diff >= 0 ? `${d} 天后` : `${d} 天前`;
}

async function copyText(payload: string): Promise<boolean> {
  if (!payload) return false;
  try {
    await navigator.clipboard.writeText(payload);
    return true;
  } catch {
    try {
      window.prompt("复制以下内容（Ctrl+C）：", payload);
      return true;
    } catch {
      return false;
    }
  }
}

function mainButtonLabel(s: EmptyStatus): string {
  if (s.running) return "push 中…";
  return "git push";
}

function mainButtonTitle(s: EmptyStatus, commitMessage: string): string {
  if (s.running) return "正在执行 git push…";
  const msg = commitMessage.trim() || "a";
  return `git push（单击立刻执行：git add / commit -m "${msg}" / push）`;
}

export default function GitPushHeaderButton() {
  const [status, setStatus] = useState<EmptyStatus>(EMPTY_STATUS);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState<number>(Date.now());
  const [toast, setToast] = useState<ToastDetail | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [shutdownArmed, setShutdownArmed] = useState(false);
  const [copiedHistoryKey, setCopiedHistoryKey] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const mainBtnRef = useRef<HTMLButtonElement | null>(null);
  const arrowBtnRef = useRef<HTMLButtonElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runningWatchRef = useRef<boolean>(false);
  // push 后关机：完成 toast 由点击回调直接负责，状态事件在时间窗内不再重复弹
  const pendingPushToastUntilRef = useRef<number>(0);

  // 拉取状态 + 订阅变化
  useEffect(() => {
    if (!isElectron()) return;
    const api = getElectronApi();
    if (!api) return;
    void api.getGitPushScheduleStatus().then((s) => {
      if (s) setStatus(s);
    });
    const off = api.onGitPushScheduleChanged?.((next) => {
      setStatus(next);
    });
    return () => {
      off?.();
    };
  }, []);

  // 监听 push 结果，弹 toast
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
    window.addEventListener(SCHEDULE_EVENT, onMsg);
    return () => {
      window.removeEventListener(SCHEDULE_EVENT, onMsg);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // 跑过一次完整的 push 后（running: true → false），根据状态推一条 toast
  useEffect(() => {
    const wasRunning = runningWatchRef.current;
    const nowRunning = status.running;
    runningWatchRef.current = nowRunning;
    if (wasRunning && !nowRunning) {
      const last = status.history[0];
      if (!last || last.scheduled || last.operation === "pull") return;
      if (Date.now() < pendingPushToastUntilRef.current) return;
      if (last.success) {
        emitToast("success", `git push 已完成 · ${last.message}`);
      } else {
        emitToast(
          "error",
          `git push 失败：${last.message}`,
        );
      }
    }
  }, [status]);

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (popoverRef.current?.contains(t)) return;
      if (mainBtnRef.current?.contains(t)) return;
      if (arrowBtnRef.current?.contains(t)) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const triggerPush = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.triggerGitPushNow) return;
    if (status.running || busy) return;
    setBusy(true);
    const msg = commitMessage.trim() || "a";
    emitToast("success", `正在执行 git push（commit: ${msg}）…`);
    try {
      const result = await api.triggerGitPushNow(commitMessage);
      if (!result.success) {
        emitToast("error", `git push 失败：${result.message || "未知错误"}`);
      }
    } catch (e) {
      emitToast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [status.running, busy, commitMessage]);

  // push 后关机：确认 → push，成功后主进程计划 60 秒关机；期间可取消
  const triggerPushThenShutdown = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.triggerGitPushNow) return;
    if (status.running || busy) return;
    const msg = commitMessage.trim() || "a";
    const confirmed = window.confirm(
      `执行 git add / commit -m "${msg}" / push，成功后 60 秒关闭电脑（push 失败则不关机）。\n确认继续？`,
    );
    if (!confirmed) return;
    setBusy(true);
    emitToast("success", `正在执行 git push（commit: ${msg}），成功后将关机…`);
    try {
      const result = await api.triggerGitPushNow(msg, { shutdownAfter: true });
      pendingPushToastUntilRef.current = Date.now() + 3000;
      if (result.success) {
        setShutdownArmed(true);
        emitToast("success", `git push 已完成 · ${result.message}`);
      } else {
        emitToast("error", `git push 失败，未关机：${result.message || "未知错误"}`);
      }
    } catch (e) {
      pendingPushToastUntilRef.current = Date.now() + 3000;
      emitToast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [status.running, busy, commitMessage]);

  const cancelShutdown = useCallback(async () => {
    const api = getElectronApi();
    setShutdownArmed(false);
    try {
      const result = await api?.cancelSystemShutdown?.();
      emitToast(
        result?.success ? "success" : "error",
        result?.success ? "已取消关机" : `取消关机失败：${result?.message || "未知错误"}`,
      );
    } catch (e) {
      emitToast("error", e instanceof Error ? e.message : String(e));
    }
  }, []);

  // 计划关机 60 秒：超时（机器未关成 / 已手动 shutdown /a）后自动收起提示条
  useEffect(() => {
    if (!shutdownArmed) return;
    const t = setTimeout(() => setShutdownArmed(false), 75_000);
    return () => clearTimeout(t);
  }, [shutdownArmed]);


  const setConfig = useCallback(
    async (patch: Partial<GitPushScheduleConfig>) => {
      const api = getElectronApi();
      if (!api?.setGitPushScheduleConfig) return;
      try {
        const next = await api.setGitPushScheduleConfig(patch);
        if (next) setStatus(next);
      } catch {
        // 失败由 popover 内的反馈呈现
      }
    },
    [],
  );

  const copyHistoryEntry = useCallback(async (entry: EmptyStatus["history"][number], key: string) => {
    const payload = entry.output?.trim() || `${entry.message}\n`;
    const ok = await copyText(payload);
    setCopiedHistoryKey(ok ? key : null);
    window.setTimeout(() => setCopiedHistoryKey((current) => current === key ? null : current), 1600);
  }, []);

  const cfg = status.config;
  const lastRun = status.history[0] ?? null;
  const upcoming = useMemo(() => {
    if (!status.nextRunAt) return null;
    return {
      at: status.nextRunAt,
      label: `${formatDateTime(status.nextRunAt)}（${formatRelative(status.nextRunAt)}）`,
    };
  }, [status.nextRunAt]);

  const disabled = busy || status.running;
  const titleMain = mainButtonTitle(status, commitMessage);
  const titleArrow = open ? "收起 Git push 状态" : "查看 Git push 状态 / 填写 commit / 调整定时";

  return (
    <div className="git-push-header">
      <div
        className={
          "git-push-header-split" +
          (status.running ? " git-push-header-split--running" : "") +
          (!status.running && cfg.enabled ? " git-push-header-split--active" : "") +
          (disabled ? " git-push-header-split--disabled" : "")
        }
        title={titleMain}
        role="group"
        aria-label="git push"
      >
        <button
          ref={mainBtnRef}
          type="button"
          className="git-push-header-main"
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            void triggerPush();
          }}
        >
          <span className="git-push-header-dot" aria-hidden />
          <span>{mainButtonLabel(status)}</span>
        </button>
        <button
          type="button"
          className="git-push-header-shutdown"
          disabled={disabled}
          title="push 后关机：git add / commit / push，成功后 60 秒关闭电脑（push 失败则不关机，关机前可取消）"
          onClick={(e) => {
            e.stopPropagation();
            void triggerPushThenShutdown();
          }}
        >
          <svg
            viewBox="0 0 12 12"
            width="9"
            height="9"
            aria-hidden
            focusable="false"
          >
            <path
              d="M6 1.1 V4.6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M3.6 3.1 A3.9 3.9 0 1 0 8.4 3.1"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <span>push关机</span>
        </button>
        <button
          ref={arrowBtnRef}
          type="button"
          className="git-push-header-arrow"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={titleArrow}
          title={titleArrow}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
        >
          <svg
            viewBox="0 0 12 12"
            width="10"
            height="10"
            aria-hidden
            focusable="false"
          >
            <path
              d="M2.5 4.25 L6 8 L9.5 4.25"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      {open ? (
        <div
          ref={popoverRef}
          className="git-push-header-popover"
          role="dialog"
          aria-label="Git push 状态 / 定时设置"
        >
          <header className="git-push-header-popover-head">
            <strong>git push</strong>
            <span className="git-push-header-popover-sub">
              工作区根目录：
              <code title={status.repoRoot}>{status.repoRoot || "—"}</code>
            </span>
          </header>

          <section className="git-push-header-section">
            <div className="git-push-header-row">
              <span className="git-push-header-label">上次运行</span>
              <span className="git-push-header-value">
                {lastRun ? (
                  <>
                    <span
                      className={
                        "git-push-dot " +
                        (lastRun.success
                          ? "git-push-dot--ok"
                          : "git-push-dot--err")
                      }
                      aria-hidden
                    />
                    {formatDateTime(lastRun.timestamp)}
                    <span className="git-push-header-tag">
                      {lastRun.operation === "pull" ? "git pull" : "git push"} ·{" "}
                      {lastRun.scheduled ? "定时" : "手动"}
                    </span>
                  </>
                ) : (
                  "—（尚未运行）"
                )}
              </span>
            </div>
            <div className="git-push-header-row">
              <span className="git-push-header-label">下次定时</span>
              <span className="git-push-header-value">
                {cfg.enabled
                  ? upcoming
                    ? upcoming.label
                    : "计算中…"
                  : "（定时未启用）"}
              </span>
            </div>
          </section>

          <section className="git-push-header-section">
            <label className="git-push-header-commit">
              <span className="git-push-header-label">commit 信息</span>
              <input
                type="text"
                value={commitMessage}
                placeholder="默认 a"
                aria-label="commit 信息，留空则用 a"
                disabled={disabled}
                onChange={(e) => setCommitMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (!disabled) void triggerPush();
                }}
              />
            </label>
            <div className="git-push-header-hint">
              手动 push 时使用；留空则 commit -m a。Enter 也可立刻执行。
            </div>
          </section>

          <section className="git-push-header-section">
            <div className="git-push-header-row git-push-header-row--inline">
              <label className="git-push-header-toggle">
                <input
                  type="checkbox"
                  checked={cfg.enabled}
                  onChange={(e) =>
                    void setConfig({ enabled: e.target.checked })
                  }
                />
                <span>启用每日定时</span>
              </label>
              <div className="git-push-header-time-fields">
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={cfg.hour}
                  aria-label="时"
                  onChange={(e) =>
                    void setConfig({ hour: Number(e.target.value) })
                  }
                />
                <span>:</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={cfg.minute}
                  aria-label="分"
                  onChange={(e) =>
                    void setConfig({ minute: Number(e.target.value) })
                  }
                />
              </div>
              <button
                type="button"
                className="git-push-header-quick"
                disabled={cfg.minute === 30 && cfg.hour === 5}
                title="恢复默认 05:30"
                onClick={() => void setConfig({ hour: 5, minute: 30 })}
              >
                5:30
              </button>
            </div>
            <div className="git-push-header-hint">
              {cfg.enabled
                ? `当前计划：每天 ${formatClockTime(cfg.hour, cfg.minute)}（本地时区）`
                : "未启用；点击「启用每日定时」开启。"}
            </div>
          </section>

          {status.history.length > 0 ? (
            <section className="git-push-header-section">
              <div className="git-push-header-label">最近运行</div>
              <ol className="git-push-header-history">
                {status.history.slice(0, 6).map((entry, idx) => (
                  <li
                    key={`${entry.timestamp}-${idx}`}
                    className={
                      "git-push-header-history-row " +
                      (entry.success ? "" : "git-push-header-history-row--err")
                    }
                    title={entry.output ?? entry.message}
                  >
                    <span className="git-push-header-history-time">
                      {formatShortTime(entry.timestamp)}
                    </span>
                    <span
                      className={
                        "git-push-dot " +
                        (entry.success
                          ? "git-push-dot--ok"
                          : "git-push-dot--err")
                      }
                      aria-hidden
                    />
                    <span className="git-push-header-history-msg">
                      {entry.operation === "pull" ? "git pull" : "git push"} ·{" "}
                      {entry.scheduled ? "定时" : "手动"} · {entry.message}
                    </span>
                    <button
                      type="button"
                      className="git-push-header-history-copy"
                      title={`复制本次 ${entry.operation === "pull" ? "git pull" : "git push"} 日志`}
                      aria-label={`复制本次 ${entry.operation === "pull" ? "git pull" : "git push"} 日志`}
                      onClick={() => void copyHistoryEntry(entry, `${entry.timestamp}-${idx}`)}
                    >
                      {copiedHistoryKey === `${entry.timestamp}-${idx}` ? "已复制" : "复制"}
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          <footer className="git-push-header-foot">
            <span className="git-push-header-foot-hint">
              上次刷新 {formatRelative(now)}（{formatShortTime(now)}）
            </span>
          </footer>
        </div>
      ) : null}

      {shutdownArmed ? (
        <div
          className="git-push-header-toast git-push-header-toast--warn"
          role="alert"
        >
          <span>git push 已完成，电脑将在 1 分钟内关机</span>
          <button
            type="button"
            className="git-push-header-toast-action"
            onClick={() => void cancelShutdown()}
          >
            取消关机
          </button>
        </div>
      ) : toast ? (
        <div
          className={
            "git-push-header-toast " +
            (toast.tone === "success"
              ? "git-push-header-toast--ok"
              : "git-push-header-toast--err")
          }
          role="status"
        >
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}
