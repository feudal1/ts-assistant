import { useCallback, useEffect, useRef, useState } from "react";
import { isElectron } from "./electronApi";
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
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const navRef = useRef<HTMLDivElement | null>(null);

  const goToTab = useCallback(
    (id: RootTab) => {
      const group = findRootNavGroup(id);
      if (group) rememberGroupTab(group.id, id);
      selectTab(id);
      setOpenGroupId(null);
    },
    [selectTab],
  );

  useEffect(() => {
    const group = findRootNavGroup(tab);
    if (group) rememberGroupTab(group.id, tab);
  }, [tab]);

  useEffect(() => {
    if (!openGroupId) return;
    const onDocDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target || navRef.current?.contains(target)) return;
      setOpenGroupId(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenGroupId(null);
    };
    window.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openGroupId]);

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

  return (
    <div
      ref={navRef}
      className={detachReady ? "root-tabs root-tabs--detach-ready" : "root-tabs"}
    >
      {ROOT_NAV_ITEMS.map((item) => {
        if (item.kind === "tab") {
          return renderTabButton(item.id);
        }

        const activeTab = item.tabs.includes(tab) ? tab : null;
        const open = openGroupId === item.id;

        return (
          <div
            key={item.id}
            className={
              activeTab
                ? "root-tab-group root-tab-group--active"
                : "root-tab-group"
            }
          >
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
                  setOpenGroupId(open ? null : item.id);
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
              onClick={() => setOpenGroupId(open ? null : item.id)}
            >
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
            </button>
            {open ? (
              <div
                className={
                  item.id === "commands" || item.id === "settings"
                    ? "root-tab-group-menu root-tab-group-menu--end"
                    : "root-tab-group-menu"
                }
                role="menu"
                aria-label={item.label}
              >
                <div className="root-tab-group-menu-head">{item.label}</div>
                {item.tabs.map((id) => (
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
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
