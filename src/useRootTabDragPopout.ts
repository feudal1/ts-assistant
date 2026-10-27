import { useCallback, useRef, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import { isRootTabOpenAsPopup, type RootTab } from "./rootTabs";
import { openRootTabAsPopup } from "./openRootTabAsPopup";

const DRAG_START_PX = 6;
/** 拖出标签栏一定距离后松手即打开独立窗口（类似浏览器标签） */
const DETACH_RELEASE_PX = 28;
/** 拖动结束后抑制浏览器补发 click 的时长 */
const SUPPRESS_CLICK_MS = 500;

type DragSession = {
  tab: RootTab;
  startX: number;
  startY: number;
  dragging: boolean;
  detachReady: boolean;
  pointerId: number;
  captureTarget: HTMLButtonElement | null;
};

export type RootTabDragGhost = {
  tab: RootTab;
  x: number;
  y: number;
};

export function useRootTabDragPopout() {
  const sessionRef = useRef<DragSession | null>(null);
  const suppressClickUntilRef = useRef(0);
  const [ghost, setGhost] = useState<RootTabDragGhost | null>(null);
  const [detachReady, setDetachReady] = useState(false);

  const clearSession = useCallback(() => {
    sessionRef.current = null;
    setGhost(null);
    setDetachReady(false);
  }, []);

  const markSuppressClick = useCallback(() => {
    suppressClickUntilRef.current = Date.now() + SUPPRESS_CLICK_MS;
  }, []);

  const shouldSuppressClick = useCallback(() => {
    return Date.now() < suppressClickUntilRef.current;
  }, []);

  const releaseTabPointerCapture = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      const session = sessionRef.current;
      const target = session?.captureTarget ?? event.currentTarget;
      const pointerId = session?.pointerId ?? event.pointerId;
      if (target?.hasPointerCapture(pointerId)) {
        target.releasePointerCapture(pointerId);
      }
    },
    [],
  );

  const openDetached = useCallback((tab: RootTab) => {
    // 配置了 OPEN_AS_POPUP 的页：拖出走独立弹窗，不落浮游球
    if (isRootTabOpenAsPopup(tab)) {
      openRootTabAsPopup(tab);
      return;
    }
    void getElectronApi()?.openDetachedWindow(tab);
  }, []);

  const onTabPointerDown = useCallback(
    (tab: RootTab) => (event: React.PointerEvent<HTMLButtonElement>) => {
      // 非 Electron 也建 session，用于位移抑制「拖着滑却当点击」；仅 Electron 才 detach
      if (event.button !== 0) {
        return;
      }
      sessionRef.current = {
        tab,
        startX: event.clientX,
        startY: event.clientY,
        dragging: false,
        detachReady: false,
        pointerId: event.pointerId,
        captureTarget: event.currentTarget,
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
    const electron = isElectron();

    if (!session.dragging && distance >= DRAG_START_PX) {
      session.dragging = true;
      // 仅 Electron 需要捕获指针做拖出；web 只跟踪位移
      if (
        electron &&
        session.captureTarget &&
        !session.captureTarget.hasPointerCapture(event.pointerId)
      ) {
        session.captureTarget.setPointerCapture(event.pointerId);
      }
    }
    if (!session.dragging) {
      return;
    }

    // 非 Electron：已标记 dragging，不再做 detach UI
    if (!electron) {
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
      x: event.clientX,
      y: event.clientY,
    });
  }, []);

  const onTabPointerUp = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>, selectTab: () => void) => {
      releaseTabPointerCapture(event);
      const session = sessionRef.current;
      if (!session) {
        selectTab();
        markSuppressClick();
        return;
      }

      // 拖动中绝不选页（无论是否达到 detach 阈值）
      if (session.dragging) {
        event.preventDefault();
        event.stopPropagation();
        markSuppressClick();
        if (session.detachReady && isElectron()) {
          openDetached(session.tab);
        }
        clearSession();
        return;
      }

      clearSession();
      markSuppressClick();
      selectTab();
    },
    [clearSession, markSuppressClick, openDetached, releaseTabPointerCapture],
  );

  const onTabPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      releaseTabPointerCapture(event);
      markSuppressClick();
      clearSession();
    },
    [clearSession, markSuppressClick, releaseTabPointerCapture],
  );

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
    shouldSuppressClick,
    onTabAuxClick,
    onTabPointerCancel,
    onTabPointerDown,
    onTabPointerMove,
    onTabPointerUp,
  };
}
