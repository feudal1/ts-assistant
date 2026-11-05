import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useChili3dProjectPath } from "./chili3dSettings";
import RootTabLabel from "./RootTabLabel";
import {
  ROOT_NAV_ITEMS,
  ROOT_TAB_LABELS,
  findRootNavGroup,
  groupAllTabs,
  isRootTabOpenAsPopup,
  type RootNavGroup,
  type RootTab,
} from "./rootTabs";
import { openRootTabAsPopup } from "./openRootTabAsPopup";
import type { useRootTabDragPopout } from "./useRootTabDragPopout";
import { useClickVsDrag } from "./useClickVsDrag";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";
import { openDshWeb } from "./dshWeb";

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
  /** 菜单顶部的工具（接口 / git push / 更多），不占页面顶栏 */
  menuTools?: ReactNode;
};

function readGroupLastMap(): Record<string, string> {
  try {
    const raw = readScopedLocal(GROUP_LAST_STORAGE_KEY);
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
    writeScopedLocal(GROUP_LAST_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* 隐私模式等写失败时忽略 */
  }
}

function tabButtonClass(active: boolean, canDragPopout: boolean): string {
  const parts = ["root-tab"];
  if (active) parts.push("root-tab--active");
  if (canDragPopout) parts.push("root-tab--draggable");
  return parts.join(" ");
}

function tabTitle(id: RootTab, canDragPopout: boolean): string {
  const label = ROOT_TAB_LABELS[id];
  return canDragPopout ? `${label}（按住拖出可放桌面浮游球）` : label;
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
  const spaceBelow = vh - rect.bottom - gap;
  const spaceAbove = rect.top - gap;
  const openAbove = spaceBelow < menuH && spaceAbove > spaceBelow;
  let top = openAbove ? rect.top - gap - menuH : rect.bottom + gap;
  top = Math.max(8, Math.min(top, vh - menuH - 8));
  menu.style.top = `${Math.round(top)}px`;
  menu.style.left = `${Math.round(left)}px`;
}

/** 页签行横向滚动的两端渐隐状态 */
type TabsFadeState = { left: boolean; right: boolean };

function readTabsFade(el: HTMLElement): TabsFadeState {
  const max = el.scrollWidth - el.clientWidth;
  return {
    left: el.scrollLeft > 4 && max > 4,
    right: el.scrollLeft < max - 4 && max > 4,
  };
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

export default function RootNavTabs({ tab, selectTab, drag, menuTools }: RootNavTabsProps) {
  const {
    canDragPopout,
    detachReady,
    shouldSuppressClick,
    onTabAuxClick,
    onTabPointerCancel,
    onTabPointerDown,
    onTabPointerMove,
    onTabPointerUp,
  } = drag;
  const { bind: bindClickVsDrag } = useClickVsDrag();
  const compact = useCompactNav();
  const chili3dProjectPath = useChili3dProjectPath();
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [menuSearch, setMenuSearch] = useState("");
  const [dshBusy, setDshBusy] = useState(false);
  const [dshError, setDshError] = useState("");
  const [dshUrl, setDshUrl] = useState("");
  const [closeArmed, setCloseArmed] = useState(false);
  const [fades, setFades] = useState<TabsFadeState>({ left: false, right: false });
  const navRef = useRef<HTMLDivElement | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const groupEls = useRef<Record<string, HTMLDivElement | null>>({});

  // 页签行单行横向滚动：激活页签变化时滚入视野
  useEffect(() => {
    const container = tabsScrollRef.current;
    if (!container) return;
    const active = container.querySelector(".root-tab--active") as HTMLElement | null;
    if (!active) return;
    const cRect = container.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    if (aRect.left < cRect.left) {
      container.scrollLeft += aRect.left - cRect.left - 8;
    } else if (aRect.right > cRect.right) {
      container.scrollLeft += aRect.right - cRect.right + 8;
    }
  }, [tab, chili3dProjectPath]);

  // 端点渐隐 + 滚轮纵滚转横滚 + 滚动时收起打开的分组菜单
  useEffect(() => {
    const container = tabsScrollRef.current;
    if (!container) return;
    const updateFades = () => {
      const next = readTabsFade(container);
      setFades((cur) =>
        cur.left === next.left && cur.right === next.right ? cur : next,
      );
    };
    const onScroll = () => {
      setOpenGroupId(null);
      updateFades();
    };
    const onWheel = (event: WheelEvent) => {
      if (container.scrollWidth <= container.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const before = container.scrollLeft;
      container.scrollLeft = before + event.deltaY;
      if (container.scrollLeft !== before) event.preventDefault();
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    container.addEventListener("wheel", onWheel, { passive: false });
    const observer = new ResizeObserver(updateFades);
    observer.observe(container);
    updateFades();
    return () => {
      container.removeEventListener("scroll", onScroll);
      container.removeEventListener("wheel", onWheel);
      observer.disconnect();
    };
  }, []);

  const goToTab = useCallback(
    (id: RootTab) => {
      // 少数页（如神楽大戦）以独立弹窗打开，不切换主窗口页签
      if (isRootTabOpenAsPopup(id)) {
        openRootTabAsPopup(id);
        setOpenGroupId(null);
        return;
      }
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

  const openDshFromMenu = useCallback(async () => {
    if (dshBusy) return;
    setDshBusy(true);
    setDshError("");
    setDshUrl("");
    try {
      const result = await openDshWeb();
      if (!result.ok) {
        setDshError(result.message);
        return;
      }
      if (result.opened === false) {
        setDshError(result.message || "浏览器拦截了自动打开，请点下面的链接：");
        setDshUrl(result.url || "");
        return;
      }
      setOpenGroupId(null);
    } finally {
      setDshBusy(false);
    }
  }, [dshBusy]);

  useEffect(() => {
    const group = findRootNavGroup(tab);
    if (group) rememberGroupTab(group.id, tab);
  }, [tab]);

  useEffect(() => {
    if (!openGroupId) {
      setCloseArmed(false);
      setMenuSearch(""); // 菜单关掉就清搜索，下次打开是全量列表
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
    placeFixedMenu(trigger, menu, false);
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
      placeFixedMenu(trigger, menu, false);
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

  // 未配置 Chili3D 本地项目地址时不显示对应页（配置入口在通用设置）
  const chili3dVisible = chili3dProjectPath !== "";
  const isTabVisible = (id: RootTab) => chili3dVisible || id !== "chili3d";
  const visibleSectionTabs = (tabs: readonly RootTab[]): readonly RootTab[] =>
    tabs.filter(isTabVisible);
  const navItems = ROOT_NAV_ITEMS;

  const renderTabButton = (id: RootTab) => (
    <button
      key={id}
      type="button"
      className={tabButtonClass(tab === id, canDragPopout)}
      title={tabTitle(id, canDragPopout)}
      onPointerDown={onTabPointerDown(id)}
      onPointerMove={onTabPointerMove}
      onClick={(event) => {
        // pointer 路径已在 Up 里处理；拖动后补发的 click 必须吞掉
        if (shouldSuppressClick()) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        goToTab(id);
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
            {(() => {
              const kw = menuSearch.trim().toLowerCase();
              const tabHit = (id: RootTab) => ROOT_TAB_LABELS[id].toLowerCase().includes(kw);
              const sections = openGroup.sections?.length
                ? openGroup.sections
                    .map((sec) => ({
                      label: sec.label,
                      // 分节名命中 → 整节保留；否则只留页面名命中的项
                      tabs: sec.label.toLowerCase().includes(kw)
                        ? visibleSectionTabs(sec.tabs)
                        : visibleSectionTabs(sec.tabs).filter(tabHit),
                      links: (sec.links ?? []).filter((link) =>
                        link.label.toLowerCase().includes(kw),
                      ),
                    }))
                    .filter((sec) => sec.tabs.length > 0 || sec.links.length > 0)
                : null;
              const renderMenuItem = (id: RootTab) => {
                const clickVsDrag = bindClickVsDrag(() => goToTab(id));
                return (
                  <button
                    key={id}
                    type="button"
                    role="menuitem"
                    className={
                      tab === id
                        ? "root-tab-group-item root-tab-group-item--active"
                        : "root-tab-group-item"
                    }
                    title={ROOT_TAB_LABELS[id]}
                    onPointerDown={clickVsDrag.onPointerDown}
                    onPointerMove={clickVsDrag.onPointerMove}
                    onPointerUp={(event) => {
                      clickVsDrag.onPointerUp();
                      event.currentTarget.blur();
                    }}
                    onPointerCancel={clickVsDrag.onPointerCancel}
                    onClick={clickVsDrag.onClick}
                  >
                    <RootTabLabel tab={id} />
                  </button>
                );
              };
              const sectionsClass = sections ? " root-tab-group-menu--sections" : "";
              return (
                <div
                  ref={menuRef}
                  className={
                    compact
                      ? "root-tab-group-menu root-tab-group-menu--sheet" + sectionsClass
                      : "root-tab-group-menu root-tab-group-menu--fixed" + sectionsClass
                  }
                  role="menu"
                  aria-label={openGroup.label}
                >
                  {menuTools ? <div className="root-tab-menu-tools">{menuTools}</div> : null}
                  <input
                    type="search"
                    className="root-tab-menu-search"
                    placeholder="搜索页面…"
                    value={menuSearch}
                    onChange={(event) => setMenuSearch(event.target.value)}
                    autoFocus={!compact}
                  />
                  {sections ? (
                    sections.length === 0 ? (
                      <div className="root-tab-menu-empty">没有匹配的页面</div>
                    ) : (
                    <div className="root-tab-group-sections">
                      {sections.map((sec) => (
                        <div className="root-tab-group-section" key={sec.label}>
                          <div className="root-tab-group-menu-head">{sec.label}</div>
                          {sec.tabs.map(renderMenuItem)}
                          {sec.links.map((link) =>
                            link.url ? (
                              <a
                                key={link.id}
                                role="menuitem"
                                className="root-tab-group-item"
                                title={link.title}
                                href={link.url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {link.label}
                              </a>
                            ) : link.id === "dsh-web" ? (
                              <button
                                key={link.id}
                                type="button"
                                role="menuitem"
                                className="root-tab-group-item"
                                title={dshError || link.title}
                                disabled={dshBusy}
                                onClick={() => void openDshFromMenu()}
                              >
                                {dshBusy ? "正在启动…" : link.label}
                              </button>
                            ) : null,
                          )}
                          {sec.links.some((link) => link.id === "dsh-web") && dshError ? (
                            <div className="root-tab-group-link-error">
                              {dshError}
                              {dshUrl ? (
                                <a href={dshUrl} target="dsh_web" rel="noreferrer">
                                  打开 DeepSeek Harness
                                </a>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                    )
                  ) : (
                    <>
                      <div className="root-tab-group-menu-head">{openGroup.label}</div>
                      {(openGroup.label.toLowerCase().includes(kw)
                        ? openGroup.tabs
                        : openGroup.tabs.filter(tabHit)
                      ).map(renderMenuItem)}
                      {kw !== "" &&
                      !openGroup.label.toLowerCase().includes(kw) &&
                      openGroup.tabs.filter(tabHit).length === 0 ? (
                        <div className="root-tab-menu-empty">没有匹配的页面</div>
                      ) : null}
                    </>
                  )}
                </div>
              );
            })()}
          </>,
          document.body,
        )
      : null;

  return (
    <div className="root-tabs-wrap">
      <span
        className={"root-tabs-fade root-tabs-fade--left" + (fades.left ? " root-tabs-fade--on" : "")}
        aria-hidden
      />
      <span
        className={"root-tabs-fade root-tabs-fade--right" + (fades.right ? " root-tabs-fade--on" : "")}
        aria-hidden
      />
      <div
        ref={(el) => {
          tabsScrollRef.current = el;
          navRef.current = el;
        }}
        className={detachReady ? "root-tabs root-tabs--detach-ready" : "root-tabs"}
      >
      {navItems.map((item) => {
        if (item.kind === "tab") {
          return renderTabButton(item.id);
        }

        const open = openGroupId === item.id;
        const pageCount = groupAllTabs(item).length;

        return (
          <div
            key={item.id}
            ref={(el) => {
              groupEls.current[item.id] = el;
            }}
            className="root-tab-group"
          >
            <button
              type="button"
              className="root-tab root-tab-group-toggle"
              title={`${item.label}（${pageCount} 页）`}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => toggleGroup(item.id)}
            >
              <span>{item.label}</span>
              <span className="root-tab-group-toggle-chevron" aria-hidden="true">
                <GroupChevron />
              </span>
            </button>
          </div>
        );
      })}
      {menuPortal}
      </div>
    </div>
  );
}
