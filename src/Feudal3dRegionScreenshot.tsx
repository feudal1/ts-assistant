import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { registerFeudal3dGamepadMenu } from "./feudal3dGamepad";
import { capturePageScreenshot } from "./agentPageApi";
import { pickScreenshotRegionNames } from "./feudal3dScreenshotPicker";
import { miniBtnStyle, miniPrimaryBtnStyle } from "./feudal3dPanelStyles";

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };

function sortedRect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

function drawFeudal3dWatermark(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const label = "Feudal3D";
  ctx.save();
  ctx.font = "bold 13px Segoe UI, sans-serif";
  const paddingX = 10;
  const boxWidth = ctx.measureText(label).width + paddingX * 2;
  const boxHeight = 24;
  if (width >= boxWidth + 16 && height >= boxHeight + 16) {
    const x = width - boxWidth - 10;
    const y = height - boxHeight - 10;
    ctx.fillStyle = "#172033d9";
    ctx.beginPath();
    ctx.roundRect(x, y, boxWidth, boxHeight, 6);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + paddingX, y + boxHeight / 2);
  }
  ctx.restore();
}

export default function Feudal3dRegionScreenshot({ partName, buttonStyle, autoStart = false, onClosed }: { partName?: string; buttonStyle?: CSSProperties; autoStart?: boolean; onClosed?: () => void } = {}) {
  const [phase, setPhase] = useState<"idle" | "select" | "edit">("idle");
  const [start, setStart] = useState<Point | null>(null);
  const [end, setEnd] = useState<Point | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [markedNames, setMarkedNames] = useState<string[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseImageRef = useRef<HTMLImageElement | null>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const mappingRef = useRef<{ rect: Rect; width: number; height: number; headerHeight: number } | null>(null);
  const lastMarkPointRef = useRef<Point | null>(null);
  const markedNamesRef = useRef<string[]>([]);

  const autoStartRef = useRef(autoStart);
  useEffect(() => {
    if (!autoStartRef.current) return;
    autoStartRef.current = false;
    setMessage("");
    setPhase("select");
  }, []);

  function drawNameBanner(ctx: CanvasRenderingContext2D, width: number, headerHeight: number, names: string[]) {
    ctx.save();
    ctx.fillStyle = "#172033";
    ctx.fillRect(0, 0, width, headerHeight);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 13px Segoe UI, Microsoft YaHei, sans-serif";
    ctx.textBaseline = "top";
    ctx.fillText(names.length ? `标记经过零件（${names.length}）：` : "标记经过零件：在零件上画红线后自动显示", 10, 7);
    const visibleNames = names.slice(0, 8);
    if (names.length > visibleNames.length) visibleNames.push(`等 ${names.length - visibleNames.length} 件`);
    const label = visibleNames.join("、");
    const maxWidth = Math.max(20, width - 20);
    let line = "";
    let row = 1;
    for (const char of label) {
      const candidate = line + char;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        if (row >= 4) { line = `${line.slice(0, Math.max(0, line.length - 1))}…`; break; }
        ctx.fillText(line, 10, 7 + row * 16);
        row++;
        line = char;
      } else line = candidate;
    }
    if (line && row < 5) ctx.fillText(line, 10, 7 + row * 16);
    ctx.restore();
  }

  function registerMarkedPoint(point: Point) {
    const mapping = mappingRef.current;
    const canvas = sourceCanvasRef.current;
    if (!mapping || !canvas || point.y < mapping.headerHeight) return;
    const pagePoint = {
      x: mapping.rect.x + point.x / mapping.width * mapping.rect.width,
      y: mapping.rect.y + (point.y - mapping.headerHeight) / mapping.height * mapping.rect.height,
    };
    const hits = partName ? [partName] : pickScreenshotRegionNames(canvas, { ...pagePoint, width: 1, height: 1 });
    if (!hits.length) return;
    let changed = false;
    for (const name of hits) if (!markedNamesRef.current.includes(name)) {
      markedNamesRef.current = [...markedNamesRef.current, name];
      changed = true;
    }
    if (changed) {
      setMarkedNames(markedNamesRef.current);
      setMessage(`已识别标记经过的 ${markedNamesRef.current.length} 个零件`);
      const markCanvas = canvasRef.current;
      const ctx = markCanvas?.getContext("2d");
      if (markCanvas && ctx) drawNameBanner(ctx, markCanvas.width, mapping.headerHeight, markedNamesRef.current);
    }
  }

  useEffect(() => {
    if (phase !== "edit" || !imageUrl) return;
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      baseImageRef.current = img;
      ctx.drawImage(img, 0, 0);
    };
    img.src = imageUrl;
  }, [imageUrl, phase]);

  function pointFromEvent(event: ReactPointerEvent<HTMLDivElement>): Point {
    return { x: Math.max(0, Math.min(window.innerWidth, event.clientX)), y: Math.max(0, Math.min(window.innerHeight, event.clientY)) };
  }

  async function finishSelection(rect: Rect) {
    if (rect.width < 12 || rect.height < 12) {
      setStart(null);
      setEnd(null);
      return;
    }
    setBusy(true);
    setMessage("正在生成截图…");
    try {
      const screenshotUrl = await capturePageScreenshot({ canvas: sourceCanvasRef.current ?? undefined });
      const img = new Image();
      img.src = screenshotUrl;
      await img.decode();
      const scaleX = img.naturalWidth / Math.max(1, window.innerWidth);
      const scaleY = img.naturalHeight / Math.max(1, window.innerHeight);
      const sx = Math.round(rect.x * scaleX);
      const sy = Math.round(rect.y * scaleY);
      const sw = Math.max(1, Math.round(rect.width * scaleX));
      const sh = Math.max(1, Math.round(rect.height * scaleY));
      const crop = document.createElement("canvas");
      crop.width = sw;
      const ctx = crop.getContext("2d");
      if (!ctx) throw new Error("无法创建截图画布");
      const headerHeight = 78;
      crop.height = sh + headerHeight;
      drawNameBanner(ctx, sw, headerHeight, []);
      ctx.drawImage(img, sx, sy, sw, sh, 0, headerHeight, sw, sh);
      drawFeudal3dWatermark(ctx, sw, crop.height);
      mappingRef.current = { rect, width: sw, height: sh, headerHeight };
      markedNamesRef.current = [];
      setMarkedNames([]);
      setImageUrl(crop.toDataURL("image/png"));
      setPhase("edit");
      setMessage("在模型上画红色标记，名称会按笔迹经过的零件显示");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "截图失败");
    } finally {
      setBusy(false);
      setStart(null);
      setEnd(null);
    }
  }

  function onSelectDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointFromEvent(event);
    const canvasAt = (x: number, y: number) => document.elementsFromPoint(x, y)
      .find((element): element is HTMLCanvasElement => element instanceof HTMLCanvasElement) ?? null;
    sourceCanvasRef.current = canvasAt(event.clientX, event.clientY) ?? canvasAt(window.innerWidth / 2, window.innerHeight / 2);
    setStart(point);
    setEnd(point);
  }

  function onSelectMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!start) return;
    event.preventDefault();
    setEnd(pointFromEvent(event));
  }

  function onSelectUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!start) return;
    event.preventDefault();
    void finishSelection(sortedRect(start, pointFromEvent(event)));
  }

  function onSelectCancel() {
    setStart(null);
    setEnd(null);
  }

  function canvasPoint(event: ReactPointerEvent<HTMLCanvasElement>): Point {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height };
  }

  function onMarkDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drawingRef.current = true;
    const p = canvasPoint(event);
    lastMarkPointRef.current = p;
    const ctx = event.currentTarget.getContext("2d");
    if (!ctx) return;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.strokeStyle = "#ef233c";
    ctx.lineWidth = Math.max(3, event.currentTarget.width / Math.max(1, event.currentTarget.clientWidth) * 4);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    registerMarkedPoint(p);
  }

  function onMarkMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const ctx = event.currentTarget.getContext("2d");
    if (!ctx) return;
    const p = canvasPoint(event);
    const previous = lastMarkPointRef.current;
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    if (previous) {
      const distance = Math.hypot(p.x - previous.x, p.y - previous.y);
      const steps = Math.min(20, Math.max(1, Math.ceil(distance / 12)));
      for (let index = 1; index <= steps; index++) {
        const t = index / steps;
        registerMarkedPoint({ x: previous.x + (p.x - previous.x) * t, y: previous.y + (p.y - previous.y) * t });
      }
    }
    lastMarkPointRef.current = p;
  }

  function onMarkUp() {
    drawingRef.current = false;
    lastMarkPointRef.current = null;
  }

  function clearMarks() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const img = baseImageRef.current;
    if (canvas && ctx && img) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
    }
    markedNamesRef.current = [];
    setMarkedNames([]);
    const mapping = mappingRef.current;
    if (canvas && ctx && mapping) drawNameBanner(ctx, canvas.width, mapping.headerHeight, []);
    setMessage("已清除标记和零件名称");
  }

  async function copyImage() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBusy(true);
    setMessage("");
    try {
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("PNG 编码失败")), "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      closeEditor();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "复制失败，请检查剪贴板权限");
    } finally {
      setBusy(false);
    }
  }

  function closeEditor() {
    setPhase("idle");
    setImageUrl("");
    setMarkedNames([]);
    setMessage("");
    baseImageRef.current = null;
    mappingRef.current = null;
    markedNamesRef.current = [];
    onClosed?.();
  }

  useEffect(() => {
    const actions = phase === "edit"
      ? [
          { id: "clear", label: "清除标记", group: "面板", run: clearMarks },
          { id: "copy", label: busy ? "处理中…" : "复制到剪贴板", group: "面板", disabled: busy, run: () => { void copyImage(); } },
          { id: "close", label: "关闭", group: "面板", run: closeEditor },
        ]
      : phase === "select"
        ? [{ id: "cancel", label: "取消截图", group: "面板", run: () => { setPhase("idle"); setStart(null); setEnd(null); onClosed?.(); } }]
        : autoStart
          ? []
          : [{ id: "start", label: partName ? "截图+标记" : "框选截图", group: "面板", run: () => { setMessage(""); setPhase("select"); } }];
    if (!actions.length) return;
    return registerFeudal3dGamepadMenu(autoStart ? "shot-live" : "shot-entry", actions, { overlay: true });
  }, [phase, busy, autoStart, partName, onClosed]);

  return <>
    {!autoStart ? <button type="button" style={{ ...miniBtnStyle, ...buttonStyle }} onClick={() => { setMessage(""); setPhase("select"); }}>{partName ? "截图+标记" : "框选截图"}</button> : null}
    {phase === "select" ? <div
      role="presentation"
      onPointerDown={onSelectDown}
      onPointerMove={onSelectMove}
      onPointerUp={onSelectUp}
      onPointerCancel={onSelectCancel}
      style={{ position: "fixed", inset: 0, zIndex: 200, cursor: "crosshair", touchAction: "none", background: "#0f172a0a" }}
    >
      <div style={{ position: "absolute", left: 14, top: 14, padding: "9px 12px", borderRadius: 9, background: "#0f172ae8", color: "white", fontSize: 13, boxShadow: "0 2px 10px #0003", pointerEvents: "none" }}>
        {message || "拖动框选模型区域 · 截图会自动标出区域内可见的零件名称"}
        <button type="button" style={{ ...miniBtnStyle, marginLeft: 10, minHeight: 32 }} onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); setPhase("idle"); setStart(null); setEnd(null); onClosed?.(); }}>取消</button>
      </div>
      {start && end ? (() => {
        const rect = sortedRect(start, end);
        return <div style={{ position: "absolute", left: rect.x, top: rect.y, width: rect.width, height: rect.height, border: "2px solid #2563eb", background: "#60a5fa22", boxSizing: "border-box", pointerEvents: "none" }} />;
      })() : null}
    </div> : null}
    {phase === "edit" ? <div style={{ position: "fixed", inset: 0, zIndex: 210, display: "flex", flexDirection: "column", background: "#f1f5f9" }}>
      <div style={{ width: "100%", height: "100%", minHeight: 0, boxSizing: "border-box", display: "flex", flexDirection: "column", background: "white", padding: "max(8px, env(safe-area-inset-top)) 10px max(8px, env(safe-area-inset-bottom))" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0, paddingBottom: 8 }}>
          <b style={{ fontSize: 14 }}>框选截图 · 标记识别零件</b>
          <span style={{ flex: 1 }} />
          <button type="button" style={miniBtnStyle} onClick={clearMarks}>清除标记</button>
          <button type="button" style={miniBtnStyle} onClick={closeEditor}>关闭</button>
        </div>
        <div style={{ flex: 1, minHeight: 0, display: "grid", placeItems: "center", overflow: "auto", background: "#e2e8f0", borderRadius: 8, padding: 6 }}>
          <canvas ref={canvasRef} onPointerDown={onMarkDown} onPointerMove={onMarkMove} onPointerUp={onMarkUp} onPointerCancel={onMarkUp} style={{ display: "block", maxWidth: "100%", maxHeight: "100%", height: "auto", touchAction: "none", cursor: "crosshair" }} />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0, paddingTop: 8 }}>
          <span style={{ flex: 1, color: message.startsWith("已复制") ? "#15803d" : "#64748b", fontSize: 12 }}>{message || (markedNames.length ? `标记经过：${markedNames.join("、")}` : "在截图中的模型上拖动，自动识别笔迹经过的零件")}</span>
          <button type="button" style={miniPrimaryBtnStyle} disabled={busy} onClick={() => void copyImage()}>{busy ? "处理中…" : "复制到剪贴板"}</button>
        </div>
      </div>
    </div> : null}
    {busy && phase === "select" ? <div style={{ position: "fixed", left: "50%", top: "50%", zIndex: 220, transform: "translate(-50%, -50%)", padding: "8px 12px", borderRadius: 8, color: "white", background: "#0f172aeb" }}>{message}</div> : null}
  </>;
}
