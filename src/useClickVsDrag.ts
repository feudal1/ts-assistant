import { useCallback, useRef } from "react";

/** 位移超过此像素视为拖动，不再当作点击 */
export const CLICK_MOVE_PX = 8;

type ClickVsDragSession = {
  startX: number;
  startY: number;
  dragging: boolean;
};

/**
 * 区分「真点击」与「拖动/滑动」：位移超过阈值则不触发激活，并抑制随后的 click。
 * 用于菜单项等不应拖出窗口、但要避免滑一下就进页的按钮。
 */
export function useClickVsDrag() {
  const sessionRef = useRef<ClickVsDragSession | null>(null);
  const suppressClickRef = useRef(false);

  const bind = useCallback((onActivate: () => void) => {
    const onPointerDown = (event: React.PointerEvent) => {
      if (event.button !== 0) return;
      suppressClickRef.current = false;
      sessionRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        dragging: false,
      };
    };

    const onPointerMove = (event: React.PointerEvent) => {
      const session = sessionRef.current;
      if (!session || session.dragging) return;
      const dist = Math.hypot(
        event.clientX - session.startX,
        event.clientY - session.startY,
      );
      if (dist > CLICK_MOVE_PX) {
        session.dragging = true;
        suppressClickRef.current = true;
      }
    };

    const finish = (activate: boolean) => {
      sessionRef.current = null;
      if (activate) {
        // 抑制浏览器在 pointerup 后补发的 click，避免二次激活
        suppressClickRef.current = true;
        onActivate();
        return;
      }
      suppressClickRef.current = true;
    };

    const onPointerUp = () => {
      const session = sessionRef.current;
      if (!session) return;
      finish(!session.dragging);
    };

    const onPointerCancel = () => {
      sessionRef.current = null;
      suppressClickRef.current = true;
    };

    const onClick = (event: React.MouseEvent) => {
      if (suppressClickRef.current) {
        event.preventDefault();
        event.stopPropagation();
        suppressClickRef.current = false;
        return;
      }
      // 键盘激活等无 pointer 会话的路径
      onActivate();
    };

    return {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onClick,
    };
  }, []);

  return { bind };
}
