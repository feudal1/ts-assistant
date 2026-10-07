import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/** 手绘页右侧的参考图（只看不画：不会画进画布、也不进笔画撤销栈）。 */
export type SketchRef = {
  id: string;
  name: string;
  src: string;
};

type View = { z: number; x: number; y: number };

const FIT_VIEW: View = { z: 1, x: 0, y: 0 };
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 12;
export const REF_PANEL_MIN_WIDTH = 180;

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

/** 以视口内点 (sx, sy) 为不动点缩放；图片 transform-origin 在视口中心。 */
function zoomAround(view: View, nextZ: number, sx: number, sy: number, w: number, h: number): View {
  const z = clampZoom(nextZ);
  const cx = w / 2;
  const cy = h / 2;
  const k = z / view.z;
  return {
    z,
    x: sx - cx - k * (sx - cx - view.x),
    y: sy - cy - k * (sy - cy - view.y),
  };
}

type Props = {
  refs: SketchRef[];
  activeId: string | null;
  width: number;
  onWidthChange: (width: number) => void;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onPaste: () => void;
  onOpenFiles: (files: File[]) => void;
  onCollapse: () => void;
};

export default function SketchReferencePanel({
  refs,
  activeId,
  width,
  onWidthChange,
  onSelect,
  onRemove,
  onClear,
  onPaste,
  onOpenFiles,
  onCollapse,
}: Props) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [view, setView] = useState<View>(FIT_VIEW);
  const viewRef = useRef<View>(FIT_VIEW);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<{ dist: number; mx: number; my: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startW: number } | null>(null);

  const active = refs.find((item) => item.id === activeId) ?? refs[refs.length - 1] ?? null;
  const activeIndex = active ? refs.indexOf(active) : -1;

  const applyView = (next: View) => {
    viewRef.current = next;
    setView(next);
  };

  useEffect(() => {
    applyView(FIT_VIEW);
    setNatural(null);
  }, [active?.id]);

  // 滚轮缩放要 preventDefault，React 的 onWheel 是 passive，只能手动挂监听
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = viewer.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.0015);
      applyView(
        zoomAround(viewRef.current, viewRef.current.z * factor, event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height),
      );
    };
    viewer.addEventListener("wheel", onWheel, { passive: false });
    return () => viewer.removeEventListener("wheel", onWheel);
  }, [active?.id]);

  const zoomBy = (factor: number) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const rect = viewer.getBoundingClientRect();
    applyView(zoomAround(viewRef.current, viewRef.current.z * factor, rect.width / 2, rect.height / 2, rect.width, rect.height));
  };

  const gestureInfo = () => {
    const pts = [...pointersRef.current.values()];
    if (pts.length < 2) return null;
    const [a, b] = pts;
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };

  const onViewerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 忽略 */
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gestureRef.current = gestureInfo();
  };

  const onViewerPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointersRef.current.get(event.pointerId);
    if (!prev) return;
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (pointersRef.current.size === 1) {
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const v = viewRef.current;
      applyView({ ...v, x: v.x + event.clientX - prev.x, y: v.y + event.clientY - prev.y });
      return;
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const before = gestureRef.current;
    const now = gestureInfo();
    if (!before || !now || before.dist <= 0) {
      gestureRef.current = now;
      return;
    }
    const rect = viewer.getBoundingClientRect();
    const v = viewRef.current;
    const panned = { ...v, x: v.x + now.mx - before.mx, y: v.y + now.my - before.my };
    applyView(zoomAround(panned, v.z * (now.dist / before.dist), now.mx - rect.left, now.my - rect.top, rect.width, rect.height));
    gestureRef.current = now;
  };

  const onViewerPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    gestureRef.current = gestureInfo();
  };

  const onResizeDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 忽略 */
    }
    resizeRef.current = { startX: event.clientX, startW: panelRef.current?.getBoundingClientRect().width ?? width };
  };

  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeRef.current;
    if (!drag) return;
    const boardWidth = panelRef.current?.parentElement?.getBoundingClientRect().width ?? 1200;
    const max = Math.max(REF_PANEL_MIN_WIDTH, boardWidth * 0.7);
    const next = Math.round(Math.max(REF_PANEL_MIN_WIDTH, Math.min(max, drag.startW + drag.startX - event.clientX)));
    onWidthChange(next);
  };

  const onResizeUp = () => {
    resizeRef.current = null;
  };

  const zoomPercent = Math.round(view.z * 100);

  return (
    <div className="sketch-ref-panel" ref={panelRef} style={{ width }}>
      <div
        className="sketch-ref-resize"
        title="拖动调整参考图宽度"
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
        onPointerCancel={onResizeUp}
      />
      <div className="sketch-ref-head">
        <span className="sketch-ref-title">
          参考图{refs.length > 1 ? ` ${activeIndex + 1}/${refs.length}` : ""}
          {natural ? <small>{`${natural.w}×${natural.h}`}</small> : null}
        </span>
        <div className="sketch-ref-actions">
          <button type="button" onClick={onPaste} title="从剪贴板粘贴图片（也可以直接按 Ctrl+V）">
            粘贴
          </button>
          <button type="button" onClick={() => fileInputRef.current?.click()} title="从文件选择图片">
            打开
          </button>
          <button type="button" onClick={() => zoomBy(1 / 1.25)} title="缩小">
            −
          </button>
          <button type="button" onClick={() => applyView(FIT_VIEW)} title="适应面板（双击图片也可以）">
            {zoomPercent === 100 && view.x === 0 && view.y === 0 ? "适应" : `${zoomPercent}%`}
          </button>
          <button type="button" onClick={() => zoomBy(1.25)} title="放大">
            +
          </button>
          <button type="button" onClick={() => active && onRemove(active.id)} disabled={!active} title="删除当前参考图">
            删除
          </button>
          {refs.length > 1 ? (
            <button type="button" onClick={onClear} title="删除全部参考图">
              清空
            </button>
          ) : null}
          <button type="button" onClick={onCollapse} title="收起参考图面板">
            收起
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length > 0) onOpenFiles(files);
          }}
        />
      </div>
      <div
        className="sketch-ref-viewer"
        ref={viewerRef}
        onPointerDown={onViewerPointerDown}
        onPointerMove={onViewerPointerMove}
        onPointerUp={onViewerPointerUp}
        onPointerCancel={onViewerPointerUp}
        onDoubleClick={() => applyView(FIT_VIEW)}
      >
        {active ? (
          <img
            key={active.id}
            src={active.src}
            alt={active.name}
            draggable={false}
            onLoad={(event) => setNatural({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })}
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}
          />
        ) : (
          <div className="sketch-ref-empty">复制一张图片后按 Ctrl+V，或把图片拖到这里</div>
        )}
      </div>
      {refs.length > 1 ? (
        <div className="sketch-ref-thumbs">
          {refs.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={item.id === active?.id ? "sketch-ref-thumb sketch-ref-thumb--active" : "sketch-ref-thumb"}
              onClick={() => onSelect(item.id)}
              title={`${index + 1}. ${item.name}`}
            >
              <img src={item.src} alt="" draggable={false} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
