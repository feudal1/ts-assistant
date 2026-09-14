import { useCallback, useEffect, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { GitBehindStatus } from "./electronApiTypes";

// 定时复检：应用长时间开着时也能发现远程新提交；失败（离线等）静默保留上次结果
const REFRESH_INTERVAL_MS = 10 * 60 * 1000;

/** 状态变化时广播（HeaderMoreMenu 收听：面板收起时在「更多」按钮上亮橙点） */
export const GIT_BEHIND_CHANGED_EVENT = "git-behind-badge:changed";

/** 头部「代码落后远程」提示徽标：打开应用时检测，pull/push 完成后由主进程广播刷新，点击直接 git pull。 */
export default function GitBehindBadge() {
  const [status, setStatus] = useState<GitBehindStatus | null>(null);
  const [pulling, setPulling] = useState(false);

  // 每次状态落定都广播一次，供「更多」按钮橙点等外部指示使用
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(GIT_BEHIND_CHANGED_EVENT, {
        detail: { behind: status?.ok ? status.behind : 0 },
      }),
    );
  }, [status]);

  useEffect(() => {
    if (!isElectron()) return;
    const api = getElectronApi();
    if (!api?.getGitBehindStatus) return;
    let alive = true;
    const refresh = () => {
      void api
        .getGitBehindStatus?.()
        .then((next) => {
          if (alive && next) setStatus(next);
        })
        .catch(() => {
          // 离线等失败场景不弹错，徽标保持现状
        });
    };
    refresh();
    const off = api.onGitBehindChanged?.((next) => setStatus(next));
    const timer = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => {
      alive = false;
      off?.();
      clearInterval(timer);
    };
  }, []);

  const pullNow = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.triggerGitPullNow || pulling) return;
    setPulling(true);
    try {
      await api.triggerGitPullNow();
    } catch {
      // 失败详情由 pull 按钮 toast / 主进程历史记录呈现
    } finally {
      setPulling(false);
    }
  }, [pulling]);

  if (!status?.ok || status.behind <= 0) return null;

  const branch = status.branch || "当前分支";
  const aheadNote =
    status.ahead > 0 ? `；本地另有 ${status.ahead} 个提交未推送` : "";
  const title = `分支 ${branch} 落后 origin/${branch} ${status.behind} 个提交${aheadNote}。点击立即 git pull 同步。`;

  return (
    <button
      type="button"
      className={
        "git-behind-badge" + (pulling ? " git-behind-badge--pulling" : "")
      }
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        void pullNow();
      }}
    >
      <span className="git-behind-badge-dot" aria-hidden />
      <span>
        {pulling ? "正在同步远程代码…" : `代码落后远程 ${status.behind} 个提交，点击拉取`}
      </span>
    </button>
  );
}
