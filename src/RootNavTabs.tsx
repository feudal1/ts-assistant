/**
 * 底部悬浮停靠条：左侧「菜单」按钮进根路径的菜单主页（localhost:5173/ 整页菜单，
 * 替代原来的「菜单」下拉），右侧常驻工具（接口 / git push / 更多），不再收进下拉面板。
 */
import { useCallback, type ReactNode } from "react";
import { DEFAULT_ROOT_TAB, type RootTab } from "./rootTabs";

type RootNavTabsProps = {
  tab: RootTab;
  selectTab: (id: RootTab) => void;
  /** 常驻工具（接口 / git push / 更多），保持挂载不卸载（内部轮询状态不丢） */
  menuTools?: ReactNode;
};

export default function RootNavTabs({ tab, selectTab, menuTools }: RootNavTabsProps) {
  const goHome = useCallback(() => selectTab(DEFAULT_ROOT_TAB), [selectTab]);
  const homeActive = tab === DEFAULT_ROOT_TAB;

  return (
    <div className="root-tabs-wrap">
      <div className="root-tabs">
        <button
          type="button"
          className={homeActive ? "root-tab root-tab--active" : "root-tab"}
          title="菜单主页（localhost:5173/，整页列出全部页面）"
          aria-current={homeActive ? "page" : undefined}
          onClick={goHome}
        >
          菜单
        </button>
        {menuTools ? <div className="root-nav-tools">{menuTools}</div> : null}
      </div>
    </div>
  );
}
