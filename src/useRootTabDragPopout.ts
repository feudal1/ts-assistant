import { useCallback, useRef, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { RootTab } from "./rootTabs";
import { ROOT_TAB_LABELS } from "./rootTabs";

const DRAG_START_PX = 6;
/** 拖出标签栏一定距离后松手即打开独立窗口（类似浏览器标签） */
const DETACH_RELEASE_PX = 28;

type DragSession = {
  tab: RootTab;
  startX: number;
  startY: number;
  dragging: boolean;
  detachReady: boolean;
};

export type RootTabDragGhost = {
  tab: RootTab;
  label: string;
  x: number;
  y: number;
};

export function useRootTabDragPopout() {
  const sessionRef = useRef<DragSession | null>(null);
  const [ghost, setGhost] = useState<RootTabDragGhost | null>(null);
  const [detachReady, setDetachReady] = useState(false);

  const clearSession = useCallback(() => {
    sessionRef.current = null;
    setGhost(null);
    setDetachReady(false);
  }, []);

  const openDetached = useCallback((tab: RootTab) => {
    void getElectronApi()?.openDetachedWindow(tab);
  }, []);

  const onTabPointerDown = useCallback(
    (tab: RootTab) => (event: React.PointerEvent<HTMLButtonElement>) => {
      if (!isElectron() || event.button !== 0) {
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      sessionRef.current = {
        tab,
        startX: event.clientX,
        startY: event.clientY,
        dragging: false,
        detachReady: false,
      };
    },
    [],
  );

  const onTabPointerMove = useCallback((event: React.PointerEvent<HTMLButtonElement>) => {
    const session = sessionRef.current;
    if (!session) {
      return;
    }
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    const distance = Math.hypot(dx, dy);

    if (!session.dragging && distance >= DRAG_START_PX) {
      session.dragging = true;
    }
    if (!session.dragging) {
      return;
    }

    const ready =
      Math.abs(dy) >= DETACH_RELEASE_PX || Math.abs(dx) >= DETACH_RELEASE_PX;
    if (ready !== session.detachReady) {
      session.detachReady = ready;
      setDetachReady(ready);
    }

    setGhost({
      tab: session.tab,
      label: ROOT_TAB_LABELS[session.tab],
      x: event.clientX,
      y: event.clientY,
    });
  }, []);

  const onTabPointerUp = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>, selectTab: () => void) => {
      const session = sessionRef.current;
      if (!session) {
        selectTab();
        return;
      }

      if (session.dragging) {
        event.preventDefault();
        event.stopPropagation();
        if (session.detachReady) {
          openDetached(session.tab);
        }
        clearSession();
        return;
      }

      clearSession();
      selectTab();
    },
    [clearSession, openDetached],
  );

  const onTabPointerCancel = useCallback(() => {
    clearSession();
  }, [clearSession]);

  const onTabAuxClick = useCallback(
    (tab: RootTab) => (event: React.MouseEvent<HTMLButtonElement>) => {
      if (!isElectron() || event.button !== 1) {
        return;
      }
      event.preventDefault();
      openDetached(tab);
    },
    [openDetached],
  );

  return {
    canDragPopout: isElectron(),
    detachReady,
    ghost,
    onTabAuxClick,
    onTabPointerCancel,
    onTabPointerDown,
    onTabPointerMove,
    onTabPointerUp,
  };
}
