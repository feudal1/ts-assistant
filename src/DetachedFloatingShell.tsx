import { useCallback, useEffect, useRef, type ReactNode } from "react";
import {
  formatCodeVersionShort,
  joinWindowTitle,
  type GitCodeVersion,
} from "./aboutAccessInfo";
import { getElectronApi } from "./electronApi";
import {
  isRootTabOpenAsPopup,
  ROOT_TAB_LABELS,
  rootTabOrbChar,
  type RootTab,
} from "./rootTabs";

const ORB_DRAG_THRESHOLD_PX = 5;

type Props = {
  tab: RootTab;
  codeVersion?: GitCodeVersion | null;
  children: ReactNode;
};

type WindowDragSession = {
  pointerId: number;
  startScreenX: number;
  startScreenY: number;
  lastScreenX: number;
  lastScreenY: number;
  moved: boolean;
};

/**
 * 读 URL windowMode。缺省按 popup（带标题栏内容窗），避免旧链接只有 detached=1
 * 时误进浮游球。显式 windowMode=float 才显示圆球。
 * ROOT_TAB_OPEN_AS_POPUP 页永远不当浮游球。
 */
function readDetachedWindowMode(tab: RootTab): "float" | "popup" {
  if (isRootTabOpenAsPopup(tab)) {
    return "popup";
  }
  try {
    const raw = new URLSearchParams(window.location.search).get("windowMode");
    if (raw === "float") return "float";
    return "popup";
  } catch {
    return "popup";
  }
}

export default function DetachedFloatingShell({ tab, codeVersion, children }: Props) {
  const windowMode = readDetachedWindowMode(tab);
  const dragRef = useRef<WindowDragSession | null>(null);
  const label = ROOT_TAB_LABELS[tab];
  const orbChar = rootTabOrbChar(tab);
  const isFloat = windowMode === "float";
  const codeVersionShort = formatCodeVersionShort(codeVersion);

  useEffect(() => {
    const withVersion = (name: string) => joinWindowTitle(name, codeVersionShort);
    try {
      const p = new URLSearchParams(window.location.search);
      const hallTab = p.get("hallTab");
      if (hallTab === "material") {
        document.title = withVersion("备料汇总");
      } else if (hallTab === "catalog") {
        document.title = withVersion("整机目录BOM");
      } else if (hallTab === "partBom") {
        const order = (p.get("orderFolderName") ?? "").trim();
        document.title = withVersion(order ? `零件 BOM · ${order}` : "零件 BOM");
      } else {
        const prepMachine = (p.get("prepMachineName") ?? "").trim();
        if (prepMachine) {
          const order = (p.get("prepOrderFolderName") ?? "").trim();
          document.title = withVersion(order ? `${prepMachine} · ${order}` : prepMachine);
        } else {
          document.title = withVersion(label);
        }
      }
    } catch {
      document.title = withVersion(label);
    }
  }, [label, codeVersionShort]);

  useEffect(() => {
    document.documentElement.classList.add("detached-window");
    document.documentElement.classList.add(
      isFloat ? "detached-window--float" : "detached-window--popup",
    );
    if (isFloat) {
      document.documentElement.classList.add("detached-window-orb");
    }
    return () => {
      document.documentElement.classList.remove("detached-window");
      document.documentElement.classList.remove("detached-window--float");
      document.documentElement.classList.remove("detached-window--popup");
      document.documentElement.classList.remove("detached-window-orb");
    };
  }, [isFloat]);

  const openPopup = useCallback(() => {
    void getElectronApi()?.openDetachedPopup?.(tab);
  }, [tab]);

  const onDragPointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      lastScreenX: event.screenX,
      lastScreenY: event.screenY,
      moved: false,
    };
  }, []);

  const onDragPointerMove = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    const totalDx = event.screenX - session.startScreenX;
    const totalDy = event.screenY - session.startScreenY;
    if (!session.moved && Math.hypot(totalDx, totalDy) >= ORB_DRAG_THRESHOLD_PX) {
      session.moved = true;
    }

    if (!session.moved) {
      return;
    }

    const deltaX = event.screenX - session.lastScreenX;
    const deltaY = event.screenY - session.lastScreenY;
    session.lastScreenX = event.screenX;
    session.lastScreenY = event.screenY;
    void getElectronApi()?.moveDetachedWindowBy?.(deltaX, deltaY);
  }, []);

  const onDragPointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>, onClick?: () => void) => {
      const session = dragRef.current;
      if (!session || session.pointerId !== event.pointerId) {
        return;
      }
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (!session.moved) {
        onClick?.();
      }
      dragRef.current = null;
    },
    [],
  );

  const onDragPointerCancel = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  }, []);

  if (isFloat) {
    return (
      <button
        type="button"
        className="detached-orb-ball"
        title={`${label}（点击打开窗口，拖动可移动）`}
        aria-label={`${label}，点击打开窗口`}
        onPointerDown={onDragPointerDown}
        onPointerMove={onDragPointerMove}
        onPointerUp={(event) => onDragPointerUp(event, openPopup)}
        onPointerCancel={onDragPointerCancel}
      >
        {orbChar}
      </button>
    );
  }

  return <div className="app-shell app-shell--detached-popup">{children}</div>;
}
