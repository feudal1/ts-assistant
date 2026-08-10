import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  fetchBenddimVisualizations,
  getBenddimVisualizationImageUrl,
  getBenddimVisualsApiBase,
  type BenddimVisualImage,
  type BenddimVisualRun,
  type BenddimVisualSource,
} from "./benddimVisualsApi";

const PREVIEW_ZOOM_MIN = 0.25;
const PREVIEW_ZOOM_MAX = 8;
const PREVIEW_ZOOM_STEP = 0.25;

/** 来源筛选选项；"" = 全部。新增来源时在此追加即可，未列出的来源仍会在「全部」里显示。 */
const SOURCE_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "全部" },
  { value: "benddim", label: "折弯标注" },
  { value: "square_tube_slot", label: "方管插槽" },
];

function clampPreviewZoom(z: number): number {
  return Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, Math.round(z / 0.05) * 0.05));
}

function navigationGroupKey(kind: string): string {
  if (kind === "graph") return "graph";
  return "bend_dimension_case";
}

export default function BenddimVisualsPage() {
  const [runs, setRuns] = useState<BenddimVisualRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [draftQuery, setDraftQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<BenddimVisualSource>("");
  const [hint, setHint] = useState("尚未加载");
  const [preview, setPreview] = useState<{
    url: string;
    title: string;
    images: BenddimVisualImage[];
    index: number;
  } | null>(null);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const previewZoomRef = useRef(1);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const inputId = useId();
  const apiBase = getBenddimVisualsApiBase();

  const closePreview = useCallback(() => {
    setPreview(null);
    previewZoomRef.current = 1;
    setPreviewZoom(1);
    setNaturalSize(null);
    dragRef.current = null;
  }, []);

  const openPreview = useCallback((images: BenddimVisualImage[], index: number) => {
    const image = images[index];
    if (!image) return;
    previewZoomRef.current = 1;
    setPreviewZoom(1);
    setNaturalSize(null);
    dragRef.current = null;
    setPreview({
      url: getBenddimVisualizationImageUrl(image.id),
      title: `${image.partName} · ${image.kindLabel} · ${image.createdAt}`,
      images,
      index,
    });
  }, []);

  const movePreview = useCallback((delta: number) => {
    setPreview((current) => {
      if (!current || current.images.length === 0) return current;
      const index = (current.index + delta + current.images.length) % current.images.length;
      const image = current.images[index];
      previewZoomRef.current = 1;
      setPreviewZoom(1);
      setNaturalSize(null);
      dragRef.current = null;
      return {
        url: getBenddimVisualizationImageUrl(image.id),
        title: `${image.partName} · ${image.kindLabel} · ${image.createdAt}`,
        images: current.images,
        index,
      };
    });
  }, []);

  const adjustPreviewZoom = useCallback((next: number, anchor?: { x: number; y: number }) => {
    const viewport = viewportRef.current;
    const prev = previewZoomRef.current;
    const z = clampPreviewZoom(next);
    if (Math.abs(z - prev) < 1e-6) {
      return;
    }
    if (viewport) {
      const rect = viewport.getBoundingClientRect();
      const ax = anchor?.x ?? rect.width / 2;
      const ay = anchor?.y ?? rect.height / 2;
      const contentX = (viewport.scrollLeft + ax) / prev;
      const contentY = (viewport.scrollTop + ay) / prev;
      previewZoomRef.current = z;
      setPreviewZoom(z);
      window.requestAnimationFrame(() => {
        const vp = viewportRef.current;
        if (!vp) return;
        vp.scrollLeft = contentX * z - ax;
        vp.scrollTop = contentY * z - ay;
      });
      return;
    }
    previewZoomRef.current = z;
    setPreviewZoom(z);
  }, []);

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closePreview();
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        movePreview(-1);
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        movePreview(1);
        return;
      }
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        adjustPreviewZoom(previewZoomRef.current + PREVIEW_ZOOM_STEP);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        adjustPreviewZoom(previewZoomRef.current - PREVIEW_ZOOM_STEP);
      } else if (e.key === "0") {
        e.preventDefault();
        adjustPreviewZoom(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, closePreview, adjustPreviewZoom, movePreview]);

  useEffect(() => {
    if (!preview) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 0.9 : 1.1;
      const rect = viewport.getBoundingClientRect();
      adjustPreviewZoom(previewZoomRef.current * factor, {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [preview, adjustPreviewZoom]);

  const hydrate = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchBenddimVisualizations({
        search: appliedQuery,
        limit: 500,
        source: sourceFilter,
      });
      if (!res.success) {
        setRuns([]);
        setHint(res.message || "加载失败");
        return;
      }
      setRuns(res.runs);
      setHint(res.message || `共 ${res.runs.length} 次记录`);
    } catch (e) {
      setRuns([]);
      setHint(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [appliedQuery, sourceFilter]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const applyFilter = useCallback(() => {
    setAppliedQuery(draftQuery.trim());
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [draftQuery]);

  const stats = useMemo(() => {
    const images = runs.reduce((n, r) => n + r.images.length, 0);
    return { runs: runs.length, images };
  }, [runs]);

  return (
    <div className="part-drawing-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">可视化</h1>
          <p className="part-drawing-subtitle">
            各功能（折弯标注 / 方管插槽等）写入本机库的 SVG 可视化记录（旧记录回退 PNG）。经{" "}
            <code>{apiBase}/api/benddim-visualizations</code> 读取{" "}
            <code>SW_DATA_DIR/benddim_visualizations.db</code>。
          </p>
        </div>
        <div className="part-drawing-actions">
          <button type="button" className="part-drawing-btn" onClick={() => void hydrate()} disabled={loading}>
            {loading ? "加载中…" : "刷新"}
          </button>
        </div>
      </header>

      <div className="part-drawing-toolbar">
        <div className="benddim-vis-source-tabs" role="group" aria-label="来源筛选">
          {SOURCE_FILTERS.map((opt) => (
            <button
              key={opt.value || "all"}
              type="button"
              className={
                "part-drawing-btn benddim-vis-source-tab" + (sourceFilter === opt.value ? " is-active" : "")
              }
              onClick={() => setSourceFilter(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <label htmlFor={inputId} className="part-drawing-search-label">
          筛选
        </label>
        <input
          id={inputId}
          ref={inputRef}
          className="part-drawing-search"
          value={draftQuery}
          onChange={(e) => setDraftQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") applyFilter();
          }}
          placeholder="零件名 / 路径 / 视图 / 类型…"
        />
        <button type="button" className="part-drawing-btn" onClick={applyFilter}>
          应用
        </button>
        <span className="part-drawing-hint">
          {hint} · {stats.runs} 次 · {stats.images} 张
        </span>
      </div>

      <div className="benddim-vis-list">
        {runs.length === 0 && !loading ? (
          <p className="part-drawing-empty">暂无记录。请在工程图中执行折弯标注，或运行方管插槽命令。</p>
        ) : (
          runs.map((run) => (
            <section key={run.runId} className="benddim-vis-run">
              <header className="benddim-vis-run-head">
                <strong>{run.partName || "(未命名零件)"}</strong>
                {run.sourceLabel ? <span className="benddim-vis-source-badge">{run.sourceLabel}</span> : null}
                <span>
                  {run.createdAt}
                  {run.viewName ? ` · 视图 ${run.viewName}` : ""}
                  {run.dimensionCount > 0 ? ` · ${run.dimensionCount} 尺寸` : ""}
                </span>
                {run.drwPath ? <code title={run.drwPath}>{run.drwPath}</code> : null}
                {!run.drwPath && run.partPath ? <code title={run.partPath}>{run.partPath}</code> : null}
              </header>
              <div className="benddim-vis-thumbs">
                {run.images.map((img) => {
                  const url = getBenddimVisualizationImageUrl(img.id);
                  return (
                    <button
                      key={img.id}
                      type="button"
                      className="benddim-vis-thumb"
                      title={img.kindLabel}
                      onClick={() => {
                        const group = run.images.filter(
                          (item) => navigationGroupKey(item.kind) === navigationGroupKey(img.kind),
                        );
                        openPreview(group, group.findIndex((item) => item.id === img.id));
                      }}
                    >
                      <img src={url} alt={img.kindLabel} loading="lazy" />
                      <span>{img.kindLabel}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>

      {preview ? (
        <div
          className="benddim-vis-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={preview.title}
          onClick={closePreview}
        >
          <div className="benddim-vis-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <header>
              <span className="benddim-vis-lightbox-title">{preview.title}</span>
              <div className="benddim-vis-zoom-bar" role="group" aria-label="图片缩放与节点切换">
                <button
                  type="button"
                  className="part-drawing-btn"
                  onClick={() => movePreview(-1)}
                  disabled={preview.images.length < 2}
                  title="上一个节点（←）"
                >
                  ←
                </button>
                <span className="benddim-vis-nav-label">
                  {preview.index + 1}/{preview.images.length}
                </span>
                <button
                  type="button"
                  className="part-drawing-btn"
                  onClick={() => movePreview(1)}
                  disabled={preview.images.length < 2}
                  title="下一个节点（→）"
                >
                  →
                </button>
                <button
                  type="button"
                  className="part-drawing-btn"
                  disabled={previewZoom <= PREVIEW_ZOOM_MIN}
                  onClick={() => adjustPreviewZoom(previewZoom - PREVIEW_ZOOM_STEP)}
                >
                  −
                </button>
                <span className="benddim-vis-zoom-label">{Math.round(previewZoom * 100)}%</span>
                <button
                  type="button"
                  className="part-drawing-btn"
                  disabled={previewZoom >= PREVIEW_ZOOM_MAX}
                  onClick={() => adjustPreviewZoom(previewZoom + PREVIEW_ZOOM_STEP)}
                >
                  +
                </button>
                <button
                  type="button"
                  className="part-drawing-btn"
                  onClick={() => adjustPreviewZoom(1)}
                  disabled={Math.abs(previewZoom - 1) < 1e-6}
                >
                  100%
                </button>
                <button type="button" className="part-drawing-btn" onClick={closePreview}>
                  关闭
                </button>
              </div>
            </header>
            <div
              ref={viewportRef}
              className="benddim-vis-viewport"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const vp = e.currentTarget;
                dragRef.current = {
                  pointerId: e.pointerId,
                  startX: e.clientX,
                  startY: e.clientY,
                  scrollLeft: vp.scrollLeft,
                  scrollTop: vp.scrollTop,
                };
                vp.setPointerCapture(e.pointerId);
                vp.classList.add("is-dragging");
              }}
              onPointerMove={(e) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== e.pointerId) return;
                const vp = e.currentTarget;
                vp.scrollLeft = drag.scrollLeft - (e.clientX - drag.startX);
                vp.scrollTop = drag.scrollTop - (e.clientY - drag.startY);
              }}
              onPointerUp={(e) => {
                if (dragRef.current?.pointerId === e.pointerId) {
                  dragRef.current = null;
                  e.currentTarget.classList.remove("is-dragging");
                }
              }}
              onPointerCancel={(e) => {
                if (dragRef.current?.pointerId === e.pointerId) {
                  dragRef.current = null;
                  e.currentTarget.classList.remove("is-dragging");
                }
              }}
            >
              <div
                className="benddim-vis-zoom-stage"
                style={
                  naturalSize
                    ? previewZoom <= 1
                      ? { width: "100%", height: "100%" }
                      : { width: naturalSize.w * previewZoom, height: naturalSize.h * previewZoom }
                    : undefined
                }
              >
                <img
                  src={preview.url}
                  alt={preview.title}
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                    const viewport = viewportRef.current;
                    if (viewport && img.naturalWidth > 0 && img.naturalHeight > 0) {
                      const fit = Math.min(
                        (viewport.clientWidth - 16) / img.naturalWidth,
                        (viewport.clientHeight - 16) / img.naturalHeight,
                        1,
                      );
                      const z = clampPreviewZoom(fit);
                      previewZoomRef.current = z;
                      setPreviewZoom(z);
                    }
                  }}
                  style={
                    naturalSize
                      ? previewZoom <= 1
                        ? { maxWidth: "100%", maxHeight: "100%", width: "auto", height: "auto" }
                        : { width: naturalSize.w * previewZoom, height: naturalSize.h * previewZoom }
                      : undefined
                  }
                />
              </div>
            </div>
            <p className="benddim-vis-zoom-hint">滚轮缩放 · 拖拽或滚动条平移 · +/−/0 快捷键</p>
          </div>
        </div>
      ) : null}

      <style>{`
        .benddim-vis-source-tabs { display: flex; gap: 0.35rem; margin-right: 0.5rem; }
        .benddim-vis-source-tab.is-active {
          background: var(--accent, #1f77b4); color: #fff; border-color: var(--accent, #1f77b4);
        }
        .benddim-vis-source-badge {
          font-size: 0.72rem; padding: 0.1rem 0.5rem; border-radius: 999px;
          background: var(--chip-bg, #eef2f7); color: var(--chip-fg, #445); white-space: nowrap;
        }
        .benddim-vis-list { display: flex; flex-direction: column; gap: 1.25rem; padding: 0 0 2rem; }
        .benddim-vis-run {
          border: 1px solid var(--border, #d8d8d8);
          border-radius: 8px;
          padding: 0.85rem 1rem 1rem;
          background: var(--panel, #fff);
        }
        .benddim-vis-run-head {
          display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: baseline;
          margin-bottom: 0.75rem; font-size: 0.92rem;
        }
        .benddim-vis-run-head code {
          flex: 1 1 100%; font-size: 0.78rem; opacity: 0.75; word-break: break-all;
        }
        .benddim-vis-thumbs { display: flex; flex-wrap: wrap; gap: 0.75rem; }
        .benddim-vis-thumb {
          display: flex; flex-direction: column; gap: 0.35rem; align-items: center;
          width: 220px; padding: 0.4rem; border: 1px solid #ddd; border-radius: 6px;
          background: #fafafa; cursor: pointer;
        }
        .benddim-vis-thumb:hover { border-color: #888; }
        .benddim-vis-thumb img {
          width: 100%; height: 140px; object-fit: contain; background: #fff;
        }
        .benddim-vis-thumb span { font-size: 0.82rem; }
        .benddim-vis-lightbox {
          position: fixed; inset: 0; z-index: 80; background: rgba(0,0,0,0.65);
          display: flex; align-items: center; justify-content: center; padding: 1rem;
        }
        .benddim-vis-lightbox-inner {
          width: min(1400px, 96vw); height: 92vh; background: #111; color: #eee;
          border-radius: 8px; padding: 0.75rem; display: flex; flex-direction: column; gap: 0.45rem;
          min-height: 0;
        }
        .benddim-vis-lightbox-inner header {
          display: flex; justify-content: space-between; align-items: center; gap: 1rem;
          font-size: 0.9rem; flex-shrink: 0;
        }
        .benddim-vis-lightbox-title {
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;
        }
        .benddim-vis-zoom-bar {
          display: flex; align-items: center; gap: 0.4rem; flex-shrink: 0;
        }
        .benddim-vis-zoom-label {
          min-width: 3.2rem; text-align: center; font-variant-numeric: tabular-nums;
        }
        .benddim-vis-nav-label {
          min-width: 3.2rem; text-align: center; font-variant-numeric: tabular-nums; color: #ddd;
        }
        .benddim-vis-viewport {
          flex: 1; min-height: 0; overflow: auto; background: #1a1a1a;
          border-radius: 4px; cursor: grab; overscroll-behavior: contain;
        }
        .benddim-vis-viewport.is-dragging { cursor: grabbing; user-select: none; }
        .benddim-vis-zoom-stage {
          display: inline-block; min-width: 100%; min-height: 100%;
          box-sizing: border-box; padding: 0.5rem;
        }
        .benddim-vis-viewport img {
          display: block; background: #fff; max-width: none; user-select: none;
          pointer-events: none;
        }
        .benddim-vis-zoom-hint {
          margin: 0; font-size: 0.78rem; opacity: 0.7; flex-shrink: 0;
        }
      `}</style>
    </div>
  );
}
