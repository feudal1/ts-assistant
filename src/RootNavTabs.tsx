import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isElectron } from "./electronApi";
import { useKiraProjectPath } from "./kiraSettings";
import RootTabLabel from "./RootTabLabel";
import {
  ROOT_NAV_ITEMS,
  ROOT_TAB_LABELS,
  findRootNavGroup,
  type RootNavGroup,
  type RootTab,
} from "./rootTabs";
import type { useRootTabDragPopout } from "./useRootTabDragPopout";

const GROUP_LAST_STORAGE_KEY = "root-nav-group-last";
/** 真机触摸：窄屏，或无 hover 的触摸设备（含横屏手机，宽度可能 >767）。 */
const COMPACT_NAV_MQ = "(max-width: 767px), ((pointer: coarse) and (hover: none))";
/** 避开 iOS 合成 click / 滚动，避免菜单刚打开就被立刻关掉。 */
const CLOSE_ARM_MS = 450;

type DragPopout = ReturnType<typeof useRootTabDragPopout>;

type RootNavTabsProps = {
  tab: RootTab;
  selectTab: (id: RootTab) => void;
  drag: DragPopout;
};

function readGroupLastMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(GROUP_LAST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

function rememberGroupTab(groupId: string, tab: RootTab) {
  try {
    const map = readGroupLastMap();
    if (map[groupId] === tab) return;
    map[groupId] = tab;
    localStorage.setItem(GROUP_LAST_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* 隐私模式等写失败时忽略 */
  }
}

function resolveGroupTarget(group: RootNavGroup): RootTab {
  const last = readGroupLastMap()[group.id];
  if (last && group.tabs.includes(last as RootTab)) {
    return last as RootTab;
  }
  return group.tabs[0];
}

function tabButtonClass(active: boolean, canDragPopout: boolean): string {
  const parts = ["root-tab"];
  if (active) parts.push("root-tab--active");
  if (canDragPopout) parts.push("root-tab--draggable");
  return parts.join(" ");
}

function tabTitle(id: RootTab, canDragPopout: boolean): string {
  return canDragPopout
    ? `${ROOT_TAB_LABELS[id]}（按住并拖出标签栏可放置桌面浮游球，中键亦可）`
    : ROOT_TAB_LABELS[id];
}

function useCompactNav() {
  const [compact, setCompact] = useState(() => {
    try {
      return window.matchMedia(COMPACT_NAV_MQ).matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const mq = window.matchMedia(COMPACT_NAV_MQ);
    const onChange = () => setCompact(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return compact;
}

function placeFixedMenu(trigger: HTMLElement, menu: HTMLElement, alignEnd: boolean) {
  const rect = trigger.getBoundingClientRect();
  const menuW = menu.offsetWidth;
  const menuH = menu.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 6;
  let left = alignEnd ? rect.right - menuW : rect.left;
  left = Math.max(8, Math.min(left, vw - menuW - 8));
  let top = rect.bottom + gap;
  if (top + menuH > vh - 8 && rect.top - gap - menuH >= 8) {
    top = rect.top - gap - menuH;
  }
  menu.style.top = `${Math.round(top)}px`;
  menu.style.left = `${Math.round(left)}px`;
}

function GroupChevron() {
  return (
    <svg viewBox="0 0 10 6" aria-hidden="true">
      <path
        d="M1 1.2 5 5l4-3.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function RootNavTabs({ tab, selectTab, drag }: RootNavTabsProps) {
  const {
    canDragPopout,
    detachReady,
    onTabAuxClick,
    onTabPointerCancel,
    onTabPointerDown,
    onTabPointerMove,
    onTabPointerUp,
  } = drag;
  const compact = useCompactNav();
  const kiraProjectPath = useKiraProjectPath();
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [closeArmed, setCloseArmed] = useState(false);
  const navRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const groupEls = useRef<Record<string, HTMLDivElement | null>>({});

  const goToTab = useCallback(
    (id: RootTab) => {
      const group = findRootNavGroup(id);
      if (group) rememberGroupTab(group.id, id);
      selectTab(id);
      setOpenGroupId(null);
    },
    [selectTab],
  );

  const toggleGroup = useCallback((id: string) => {
    setOpenGroupId((prev) => (prev === id ? null : id));
  }, []);

  useEffect(() => {
    const group = findRootNavGroup(tab);
    if (group) rememberGroupTab(group.id, tab);
  }, [tab]);

  useEffect(() => {
    if (!openGroupId) {
      setCloseArmed(false);
      return;
    }
    const timer = window.setTimeout(() => setCloseArmed(true), CLOSE_ARM_MS);
    return () => window.clearTimeout(timer);
  }, [openGroupId]);

  useLayoutEffect(() => {
    if (!openGroupId || compact) return;
    const trigger = groupEls.current[openGroupId];
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const alignEnd = openGroupId === "commands" || openGroupId === "settings";
    placeFixedMenu(trigger, menu, alignEnd);
  }, [openGroupId, tab, compact]);

  useEffect(() => {
    if (!openGroupId) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenGroupId(null);
    };
    const onResize = () => {
      if (compact) return;
      const trigger = groupEls.current[openGroupId];
      const menu = menuRef.current;
      if (!trigger || !menu) return;
      const alignEnd = openGroupId === "commands" || openGroupId === "settings";
      placeFixedMenu(trigger, menu, alignEnd);
    };
    const isOutside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return true;
      if (navRef.current?.contains(target)) return false;
      if (menuRef.current?.contains(target)) return false;
      return true;
    };
    const onDocPointerDown = (event: PointerEvent) => {
      if (!closeArmed) return;
      if (!isOutside(event.target)) return;
      setOpenGroupId(null);
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    window.addEventListener("pointerdown", onDocPointerDown);

    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointerdown", onDocPointerDown);
    };
  }, [openGroupId, closeArmed, compact]);

  const openGroup = openGroupId
    ? ROOT_NAV_ITEMS.find(
        (item): item is RootNavGroup => item.kind === "group" && item.id === openGroupId,
      ) ?? null
    : null;

  // 未配置 KiraAI 本地项目地址时不显示 KiraAI 页（配置入口在通用设置）
  const kiraVisible = kiraProjectPath !== "";
  const navItems = kiraVisible
    ? ROOT_NAV_ITEMS
    : ROOT_NAV_ITEMS.filter(
        (item) => !(item.kind === "tab" && item.id === "kiraConsole"),
      );

  const renderTabButton = (id: RootTab) => (
    <button
      key={id}
      type="button"
      className={tabButtonClass(tab === id, canDragPopout)}
      title={tabTitle(id, canDragPopout)}
      onPointerDown={onTabPointerDown(id)}
      onPointerMove={onTabPointerMove}
      onClick={() => {
        if (!isElectron()) goToTab(id);
      }}
      onPointerUp={(event) => {
        onTabPointerUp(event, () => goToTab(id));
        event.currentTarget.blur();
      }}
      onPointerCancel={onTabPointerCancel}
      onAuxClick={onTabAuxClick(id)}
    >
      <RootTabLabel tab={id} />
    </button>
  );

  const menuPortal =
    openGroup && typeof document !== "undefined"
      ? createPortal(
          <>
            {compact ? (
              <button
                type="button"
                className={
                  closeArmed
                    ? "root-tab-group-backdrop root-tab-group-backdrop--armed"
                    : "root-tab-group-backdrop"
                }
                aria-label="关闭导航菜单"
                tabIndex={closeArmed ? 0 : -1}
                onClick={() => {
                  if (closeArmed) setOpenGroupId(null);
                }}
              />
            ) : null}
            <div
              ref={menuRef}
              className={
                compact
                  ? "root-tab-group-menu root-tab-group-menu--sheet"
                  : "root-tab-group-menu root-tab-group-menu--fixed"
              }
              role="menu"
              aria-label={openGroup.label}
            >
              <div className="root-tab-group-menu-head">{openGroup.label}</div>
              {openGroup.tabs.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  className={
                    tab === id
                      ? "root-tab-group-item root-tab-group-item--active"
                      : canDragPopout
                        ? "root-tab-group-item root-tab-group-item--draggable"
                        : "root-tab-group-item"
                  }
                  title={tabTitle(id, canDragPopout)}
                  onPointerDown={onTabPointerDown(id)}
                  onPointerMove={onTabPointerMove}
                  onClick={() => {
                    if (!isElectron()) goToTab(id);
                  }}
                  onPointerUp={(event) => {
                    onTabPointerUp(event, () => goToTab(id));
                    event.currentTarget.blur();
                  }}
                  onPointerCancel={onTabPointerCancel}
                  onAuxClick={onTabAuxClick(id)}
                >
                  <RootTabLabel tab={id} />
                </button>
              ))}
            </div>
          </>,
          document.body,
        )
      : null;

  return (
    <div
      ref={navRef}
      className={detachReady ? "root-tabs root-tabs--detach-ready" : "root-tabs"}
    >
      {navItems.map((item) => {
        if (item.kind === "tab") {
          return renderTabButton(item.id);
        }

        const activeTab = item.tabs.includes(tab) ? tab : null;
        const open = openGroupId === item.id;

        return (
          <div
            key={item.id}
            ref={(el) => {
              groupEls.current[item.id] = el;
            }}
            className={
              activeTab
                ? "root-tab-group root-tab-group--active"
                : "root-tab-group"
            }
          >
            {compact ? (
              <button
                type="button"
                className={
                  activeTab
                    ? "root-tab root-tab-group-toggle root-tab--active"
                    : "root-tab root-tab-group-toggle"
                }
                title={`${item.label}（${item.tabs.length} 页）`}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => toggleGroup(item.id)}
              >
                <span>{item.label}</span>
                <span className="root-tab-group-toggle-chevron" aria-hidden="true">
                  <GroupChevron />
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={
                    activeTab
                      ? "root-tab root-tab-group-main root-tab--active"
                      : "root-tab root-tab-group-main"
                  }
                  title={
                    activeTab
                      ? `${item.label} · ${ROOT_TAB_LABELS[activeTab]}`
                      : `打开最近使用的「${item.label}」页面`
                  }
                  aria-haspopup="menu"
                  aria-expanded={open}
                  onClick={() => {
                    if (activeTab) {
                      toggleGroup(item.id);
                      return;
                    }
                    goToTab(resolveGroupTarget(item));
                  }}
                >
                  {activeTab ? <RootTabLabel tab={activeTab} /> : item.label}
                </button>
                <button
                  type="button"
                  className={
                    activeTab
                      ? "root-tab-group-arrow root-tab-group-arrow--active"
                      : "root-tab-group-arrow"
                  }
                  title={`${item.label}（${item.tabs.length} 页）`}
                  aria-label={`展开${item.label}`}
                  aria-haspopup="menu"
                  aria-expanded={open}
                  onClick={() => toggleGroup(item.id)}
                >
                  <GroupChevron />
                </button>
              </>
            )}
          </div>
        );
      })}
      {menuPortal}
    </div>
  );
}
