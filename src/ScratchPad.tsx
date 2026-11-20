import { useCallback, useEffect, useRef, useState } from "react";

/** 一笔：颜色/宽/是否橡皮/归一化坐标点列（0..1，换尺寸重放不变形） */
type Stroke = { c: string; w: number; e: boolean; pts: [number, number][] };

const PENS = ["#1a1a1a", "#c0392b", "#2050a0"];

/**
 * 草稿纸：笔/橡皮/撤销/清空，笔迹存 localStorage[storageKey]。
 * 坐标按纸面比例存，窗口 resize / 手机横竖屏切换后重放不重样。
 */
export default function ScratchPad({ storageKey }: { storageKey: string }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const cvRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const curRef = useRef<Stroke | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [color, setColor] = useState(PENS[0]);
  const [penW, setPenW] = useState(3);
  const [erasing, setErasing] = useState(false);
  const [dirty, setDirty] = useState(0); // 只用于让撤销按钮态刷新

  const drawStroke = useCallback((ctx: CanvasRenderingContext2D, cv: HTMLCanvasElement, s: Stroke, dpr: number) => {
    if (!s.pts.length) return;
    ctx.globalCompositeOperation = s.e ? "destination-out" : "source-over";
    ctx.strokeStyle = s.c;
    ctx.fillStyle = s.c;
    ctx.lineWidth = s.w * dpr;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const X = (p: [number, number]) => p[0] * cv.width;
    const Y = (p: [number, number]) => p[1] * cv.height;
    if (s.pts.length === 1) {
      ctx.beginPath();
      ctx.arc(X(s.pts[0]), Y(s.pts[0]), (s.w * dpr) / 2, 0, 7);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(X(s.pts[0]), Y(s.pts[0]));
    for (let i = 1; i < s.pts.length; i++) ctx.lineTo(X(s.pts[i]), Y(s.pts[i]));
    ctx.stroke();
  }, []);

  const redraw = useCallback(() => {
    const cv = cvRef.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const s of strokesRef.current) drawStroke(ctx, cv, s, dpr);
  }, [drawStroke]);

  const save = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(strokesRef.current));
      } catch {
        /* 写不进就算了 */
      }
    }, 200);
  }, [storageKey]);

  // 装载已存笔迹 + 监听尺寸
  useEffect(() => {
    try {
      const arr = JSON.parse(localStorage.getItem(storageKey) || "[]");
      strokesRef.current = Array.isArray(arr) ? arr : [];
    } catch {
      strokesRef.current = [];
    }
    const wrap = wrapRef.current;
    const cv = cvRef.current;
    if (!wrap || !cv) return;
    const fit = () => {
      const r = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round(r.height * dpr);
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [storageKey, redraw]);

  const pos = (e: React.PointerEvent): [number, number] => {
    const r = cvRef.current!.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    ];
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    cvRef.current?.setPointerCapture(e.pointerId);
    curRef.current = { c: color, w: erasing ? 26 : penW, e: erasing, pts: [pos(e)] };
    const cv = cvRef.current;
    const ctx = cv?.getContext("2d");
    if (cv && ctx) drawStroke(ctx, cv, curRef.current, Math.min(window.devicePixelRatio || 1, 3));
    e.preventDefault();
  };
  const onMove = (e: React.PointerEvent) => {
    const cur = curRef.current;
    const cv = cvRef.current;
    const ctx = cv?.getContext("2d");
    if (!cur || !cv || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ev of evs) {
      const r = cv.getBoundingClientRect();
      const p: [number, number] = [
        Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)),
        Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)),
      ];
      const last = cur.pts[cur.pts.length - 1];
      if (Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) < 0.0015) continue;
      cur.pts.push(p);
      drawStroke(ctx, cv, { ...cur, pts: [last, p] }, dpr); // 增量画
    }
    e.preventDefault();
  };
  const lift = () => {
    if (!curRef.current) return;
    strokesRef.current.push(curRef.current);
    curRef.current = null;
    setDirty((d) => d + 1);
    save();
  };

  const undo = () => {
    strokesRef.current.pop();
    setDirty((d) => d + 1);
    redraw();
    save();
  };
  const clear = () => {
    if (strokesRef.current.length && window.confirm("清空这张草稿纸？")) {
      strokesRef.current = [];
      setDirty((d) => d + 1);
      redraw();
      save();
    }
  };

  const toolBtn = (on: boolean): React.CSSProperties => ({
    padding: "4px 10px",
    fontSize: 13,
    borderRadius: 7,
    border: `1px solid ${on ? "#e3b97e" : "#3a4258"}`,
    background: on ? "#e3b97e" : "#1e2536",
    color: on ? "#20180c" : "#f6f1e8",
    cursor: "pointer",
  });

  void dirty;
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, gap: 6, alignSelf: "stretch" }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        {PENS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => {
              setColor(c);
              setErasing(false);
            }}
            style={{
              width: 26,
              height: 26,
              borderRadius: "50%",
              background: c,
              border: "none",
              cursor: "pointer",
              outline: !erasing && color === c ? "2px solid #e3b97e" : "none",
              outlineOffset: 2,
            }}
          />
        ))}
        <button type="button" onClick={() => setPenW((w) => (w === 3 ? 6 : 3))} style={toolBtn(penW === 6)}>
          {penW === 6 ? "粗" : "细"}
        </button>
        <button type="button" onClick={() => setErasing((v) => !v)} style={toolBtn(erasing)}>
          橡皮
        </button>
        <button type="button" onClick={undo} style={toolBtn(false)}>
          撤销
        </button>
        <button type="button" onClick={clear} style={toolBtn(false)}>
          清空
        </button>
      </div>
      <div
        ref={wrapRef}
        style={{
          position: "relative",
          flex: 1,
          minHeight: 0,
          borderRadius: 10,
          overflow: "hidden",
          background:
            "linear-gradient(rgba(70,90,140,.10) 1px, transparent 1px) 0 0/100% 28px," +
            "linear-gradient(90deg, rgba(70,90,140,.10) 1px, transparent 1px) 0 0/28px 100%," +
            "#f8f6ef",
        }}
      >
        <canvas
          ref={cvRef}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={lift}
          onPointerCancel={lift}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", cursor: "crosshair" }}
        />
      </div>
    </div>
  );
}
