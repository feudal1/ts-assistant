import type { RootTab } from "./rootTabs";
import { useDetachedWindowControl } from "./useDetachedWindowControl";

type Props = {
  tab: RootTab;
  className?: string;
};

/** 主窗口：为当前页打开/关闭桌面浮游球（点击球才开带标题栏弹窗） */
export default function DetachedWindowToggle({ tab, className }: Props) {
  const { enabled, status, toggle, label } = useDetachedWindowControl(tab);

  if (!enabled) {
    return null;
  }

  const open = status.open;
  const title = open
    ? `关闭「${label}」桌面浮游球`
    : `打开「${label}」桌面浮游球（点击球打开窗口；亦可拖出标签栏）`;

  return (
    <button
      type="button"
      className={className ?? "detached-window-toggle"}
      title={title}
      aria-pressed={open}
      onClick={() => {
        void toggle();
      }}
    >
      {open ? "关闭浮球" : "浮游球"}
    </button>
  );
}
