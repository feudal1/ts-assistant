/**
 * 顶栏「更多」面板：低频工具按钮（插件日志 / git pull / 代码下载 / 更新网页 / 打包分发 /
 * 窗口置顶 / 浮游球）收进一个下拉面板，顶栏一行只留 接口 + 菜单 + git push + 更多。
 * 面板内的组件始终保持挂载（只靠 display:none 隐藏），内部状态与轮询行为不变。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { isElectron } from "./electronApi";
import CodeSyncHeaderButton from "./CodeSyncHeaderButton";
import BuildWebHeaderButton from "./BuildWebHeaderButton";
import DistributionBuildButton from "./DistributionBuildButton";
import DetachedWindowToggle from "./DetachedWindowToggle";
import GitBehindBadge, { GIT_BEHIND_CHANGED_EVENT } from "./GitBehindBadge";
import GitPullHeaderButton from "./GitPullHeaderButton";
import type { RootTab } from "./rootTabs";
import { rootTabAddressUrl } from "./rootTabs";

/** Electron 的 file:// 下 navigator.clipboard 可能不可用，回退 execCommand */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 回退
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** 页面独立地址只在浏览器 http(s) 源下有意义（Electron 打包版走 file:// 没有地址） */
function isHttpOrigin(): boolean {
  try {
    return window.location.protocol === "http:" || window.location.protocol === "https:";
  } catch {
    return false;
  }
}

type Props = {
  tab: RootTab;
  showLogPanel: boolean;
  onToggleLogPanel: () => void;
  alwaysOnTop: boolean;
  onToggleAlwaysOnTop: () => void;
};

export default function HeaderMoreMenu({
  tab,
  showLogPanel,
  onToggleLogPanel,
  alwaysOnTop,
  onToggleAlwaysOnTop,
}: Props) {
  const [open, setOpen] = useState(false);
  const [behindCount, setBehindCount] = useState(0);
  const [addressCopied, setAddressCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const closeArmedRef = useRef(false);

  useEffect(() => {
    const onBehindChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ behind?: number }>).detail;
      setBehindCount(detail?.behind ?? 0);
    };
    window.addEventListener(GIT_BEHIND_CHANGED_EVENT, onBehindChanged);
    return () => window.removeEventListener(GIT_BEHIND_CHANGED_EVENT, onBehindChanged);
  }, []);

  useEffect(() => {
    if (!open) return;
    // 稍作武装，避免打开面板的那次 pointerdown 立刻把它关掉
    const timer = window.setTimeout(() => {
      closeArmedRef.current = true;
    }, 120);
    const onDocPointerDown = (event: PointerEvent) => {
      if (!closeArmedRef.current) return;
      if (rootRef.current && event.target instanceof Node && rootRef.current.contains(event.target)) {
        return;
      }
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDocPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      closeArmedRef.current = false;
      document.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const togglePanel = useCallback(() => setOpen((v) => !v), []);

  return (
    <div className="nav-more" ref={rootRef}>
      <button
        type="button"
        className="app-log-header-toggle nav-more-trigger"
        title="更多工具：插件日志 / git pull / 代码下载 / 更新网页 / 打包分发 / 窗口置顶 / 浮游球"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={togglePanel}
      >
        更多
        <span className="nav-more-chevron" aria-hidden>
          <svg viewBox="0 0 10 6">
            <path
              d="M1 1.2 5 5l4-3.8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        {behindCount > 0 ? <span className="nav-more-dot" aria-hidden /> : null}
      </button>
      {/* 面板常驻挂载，仅用 display:none 隐藏，保证内部组件状态不丢 */}
      <div className={open ? "nav-more-panel" : "nav-more-panel nav-more-panel--hidden"}>
        <button
          type="button"
          className="nav-more-item"
          title={showLogPanel ? "收起右侧插件日志面板" : "显示右侧插件日志面板"}
          onClick={onToggleLogPanel}
        >
          <span className={"nav-more-check" + (showLogPanel ? " nav-more-check--on" : "")} aria-hidden>
            ✓
          </span>
          插件日志面板
        </button>
        {isElectron() ? (
          <button
            type="button"
            className="nav-more-item"
            title={
              alwaysOnTop
                ? "取消置顶：恢复窗口常规层级"
                : "窗口置顶：工作项目助手始终显示在其他窗口之上"
            }
            onClick={onToggleAlwaysOnTop}
          >
            <span className={"nav-more-check" + (alwaysOnTop ? " nav-more-check--on" : "")} aria-hidden>
              ✓
            </span>
            窗口置顶
          </button>
        ) : null}

        <div className="nav-more-section">代码同步</div>
        <div className="nav-more-row">
          <GitBehindBadge />
        </div>
        <div className="nav-more-row">
          <GitPullHeaderButton />
        </div>
        <div className="nav-more-row">
          <CodeSyncHeaderButton />
        </div>
        <div className="nav-more-row">
          <BuildWebHeaderButton />
        </div>
        <div className="nav-more-row">
          <DistributionBuildButton />
        </div>

        <div className="nav-more-section">窗口</div>
        <div className="nav-more-row">
          <DetachedWindowToggle tab={tab} />
        </div>

        {isHttpOrigin() ? (
          <>
            <div className="nav-more-section">地址</div>
            <div className="nav-more-row">
              <button
                type="button"
                className="nav-more-item"
                title={`复制当前页面的独立入口地址：${rootTabAddressUrl(tab)}`}
                onClick={() => {
                  void copyText(rootTabAddressUrl(tab)).then((ok) => {
                    if (!ok) return;
                    setAddressCopied(true);
                    window.setTimeout(() => setAddressCopied(false), 1500);
                  });
                }}
              >
                <span className={"nav-more-check" + (addressCopied ? " nav-more-check--on" : "")} aria-hidden>
                  ✓
                </span>
                {addressCopied ? "已复制页面地址" : "复制本页地址"}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
