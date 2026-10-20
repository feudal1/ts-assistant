import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { registerFeudal3dGamepadMenu } from "./feudal3dGamepad";
import { FEUDAL3D_REFERENCE_MODEL_EVENT } from "./feudal3dReference";
import {
  activeSession,
  currentStepElapsedMs,
  dayTotalMs,
  formatDuration,
  loadPracticeDay,
  loadPracticeParts,
  recordPracticeStep,
  startPracticeSession,
  stopPracticeSession,
  todayDateKey,
  type PracticeDayLog,
  type PracticePart,
  type PracticeSession,
} from "./feudal3dDailyPractice";

const WIDTH_KEY = "feudal3d.practice.width";
const PART_KEY = "feudal3d.practice.partId";
const MIN_W = 280;

function clampWidth(w: number): number {
  const max = Math.max(MIN_W, window.innerWidth - 160);
  return Math.round(Math.min(max, Math.max(MIN_W, w)));
}

function initialWidth(): number {
  const saved = Number(window.localStorage.getItem(WIDTH_KEY));
  if (Number.isFinite(saved) && saved > 0) return clampWidth(saved);
  return clampWidth(Math.min(420, window.innerWidth * 0.36));
}

const panelStyle: CSSProperties = {
  position: "relative",
  flexShrink: 0,
  height: "100%",
  display: "flex",
  flexDirection: "column",
  background: "#f8fafc",
  borderLeft: "1px solid #d9dfe8",
  boxShadow: "-4px 0 16px rgba(15,23,42,0.06)",
  zIndex: 20,
  minWidth: 0,
};

const dragHandleStyle: CSSProperties = {
  position: "absolute",
  left: 0,
  top: 0,
  bottom: 0,
  width: 6,
  cursor: "col-resize",
  zIndex: 2,
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "8px 10px 8px 14px",
  borderBottom: "1px solid #e5e7eb",
  background: "#fff",
  flexShrink: 0,
};

const iconBtnStyle: CSSProperties = {
  border: "1px solid #c9d2de",
  background: "#fff",
  borderRadius: 6,
  padding: "4px 8px",
  font: "12px system-ui,sans-serif",
  cursor: "pointer",
  color: "#303133",
};

const primaryBtn: CSSProperties = {
  ...iconBtnStyle,
  background: "#2563eb",
  color: "#fff",
  borderColor: "#2563eb",
  fontWeight: 600,
};

const dangerBtn: CSSProperties = {
  ...iconBtnStyle,
  background: "#dc2626",
  color: "#fff",
  borderColor: "#dc2626",
  fontWeight: 600,
};

const selectStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  border: "1px solid #c9d2de",
  borderRadius: 6,
  padding: "4px 6px",
  font: "12px system-ui,sans-serif",
  background: "#fff",
};

function SessionRow({ session, now }: { session: PracticeSession; now: number }) {
  const running = session.endedAt == null;
  const total = running ? Math.max(0, now - session.startedAt) : session.totalMs || Math.max(0, (session.endedAt || 0) - session.startedAt);
  return (
    <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: "8px 10px", background: running ? "#eff6ff" : "#fff" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, font: "600 12px system-ui,sans-serif" }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{session.partTitle}</span>
        <span style={{ color: running ? "#2563eb" : "#64748b", flexShrink: 0 }}>{formatDuration(total)}{running ? " · 进行中" : ""}</span>
      </div>
      {session.steps.length ? (
        <ul style={{ margin: "6px 0 0", padding: "0 0 0 16px", font: "11px/1.5 system-ui,sans-serif", color: "#4b5563" }}>
          {session.steps.map((st) => (
            <li key={st.id}>
              {st.label} · {formatDuration(st.durationMs)}
              <span style={{ color: "#94a3b8" }}>（{st.source === "auto" ? "自动" : "手动"}）</span>
            </li>
          ))}
        </ul>
      ) : (
        <div style={{ marginTop: 4, font: "11px system-ui,sans-serif", color: "#94a3b8" }}>尚无步骤记录</div>
      )}
    </div>
  );
}

export function Feudal3dDailyPracticePanel({
  onClose,
  /** 特征树版本变化时父组件传入，用于自动记步 */
  featureVersion,
  features,
}: {
  onClose: () => void;
  featureVersion: number;
  features: { id: number; name: string; type: string }[];
}) {
  const [width, setWidth] = useState(initialWidth);
  const [dragging, setDragging] = useState(false);
  const [parts, setParts] = useState<PracticePart[]>([]);
  const [partId, setPartId] = useState(() => {
    try {
      return window.localStorage.getItem(PART_KEY) || "flange-nps2";
    } catch {
      return "flange-nps2";
    }
  });
  const [day, setDay] = useState<PracticeDayLog>(() => ({ date: todayDateKey(), sessions: [], updatedAt: Date.now() }));
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [refImported, setRefImported] = useState(false);
  const [manualLabel, setManualLabel] = useState("");
  const knownFeatureIds = useRef<Set<number>>(new Set());
  const sessionActiveRef = useRef(false);

  const part = parts.find((p) => p.id === partId) || parts[0];
  const running = activeSession(day);
  sessionActiveRef.current = Boolean(running);

  useEffect(() => {
    window.localStorage.setItem(WIDTH_KEY, String(width));
  }, [width]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PART_KEY, partId);
    } catch {
      /* ignore */
    }
  }, [partId]);

  // 换练习件后重置「已导入」标记
  useEffect(() => {
    setRefImported(false);
  }, [part?.id]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [plist, d] = await Promise.all([loadPracticeParts(), loadPracticeDay()]);
      if (!alive) return;
      setParts(plist);
      setDay(d);
      if (!plist.some((p) => p.id === partId) && plist[0]) setPartId(plist[0].id);
      // 同步已有特征，避免一打开就把旧特征当新步
      knownFeatureIds.current = new Set(features.map((f) => f.id));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在挂载时灌一次
  }, []);

  // 1s 刷新计时显示
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // 特征树变化 → 自动记步
  useEffect(() => {
    if (!sessionActiveRef.current) {
      knownFeatureIds.current = new Set(features.map((f) => f.id));
      return;
    }
    const known = knownFeatureIds.current;
    const added = features.filter((f) => !known.has(f.id));
    if (!added.length) {
      // 删除特征时同步集合
      knownFeatureIds.current = new Set(features.map((f) => f.id));
      return;
    }
    void (async () => {
      let next = day;
      for (const f of added) {
        known.add(f.id);
        next = await recordPracticeStep({
          label: f.name || f.type,
          source: "auto",
          featureId: f.id,
        });
      }
      knownFeatureIds.current = new Set(features.map((f) => f.id));
      setDay(next);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 跟 featureVersion 走
  }, [featureVersion]);

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    setDragging(true);
    const move = (ev: PointerEvent) => setWidth(clampWidth(startW + (startX - ev.clientX)));
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onStart = useCallback(async () => {
    if (!part || busy) return;
    setBusy(true);
    try {
      knownFeatureIds.current = new Set(features.map((f) => f.id));
      const next = await startPracticeSession(part);
      setDay(next);
    } finally {
      setBusy(false);
    }
  }, [part, busy, features]);

  const onStop = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await stopPracticeSession();
      setDay(next);
    } finally {
      setBusy(false);
    }
  }, [busy]);

  // 把当前练习件的参考模型推进右上角参考窗口（复用 HarnessReference 的模型事件通道）
  const importRefModel = useCallback(() => {
    if (!part?.model) return;
    window.dispatchEvent(new CustomEvent(FEUDAL3D_REFERENCE_MODEL_EVENT, {
      detail: { name: `${part.title}.stl`, url: part.model },
    }));
    setRefImported(true);
  }, [part]);

  const onRecordStep = useCallback(async () => {
    if (!running || busy) return;
    setBusy(true);
    try {
      const next = await recordPracticeStep({
        label: manualLabel.trim() || `步骤 ${running.steps.length + 1}`,
        source: "manual",
      });
      setDay(next);
      setManualLabel("");
    } finally {
      setBusy(false);
    }
  }, [running, busy, manualLabel]);

  useEffect(() => registerFeudal3dGamepadMenu("practice", [
    { id: "close", label: "关闭每日练习", group: "面板", run: onClose },
    { id: running ? "stop" : "start", label: running ? "结束练习" : "开始练习", group: "面板", disabled: busy || (!running && !part), run: () => { void (running ? onStop() : onStart()); } },
    { id: "preview", label: showPreview ? "尺寸图" : "预览图", group: "面板", disabled: !part?.preview, run: () => setShowPreview((v) => !v) },
    { id: "refmodel", label: refImported ? "已导入参考模型" : "导入参考模型", group: "面板", disabled: !part?.model, run: importRefModel },
    { id: "step", label: "记录这一步", group: "面板", disabled: busy || !running, run: () => { void onRecordStep(); } },
    ...parts.map((item) => ({
      id: `part-${item.id}`,
      label: item.id === part?.id ? `· ${item.title}` : item.title,
      group: "面板" as const,
      disabled: Boolean(running),
      run: () => setPartId(item.id),
    })),
  ], { overlay: true }), [onClose, running, busy, part, showPreview, parts, importRefModel, refImported]);

  const imgSrc = showPreview && part?.preview ? part.preview : part?.image;
  const todayTotal = dayTotalMs(day, now);
  const stepElapsed = currentStepElapsedMs(running, now);
  const sessionElapsed = running ? Math.max(0, now - running.startedAt) : 0;

  return (
    <aside style={{ ...panelStyle, width }} aria-label="每日练习">
      <div style={dragHandleStyle} title="拖动调整宽度" onPointerDown={startDrag} onDoubleClick={() => setWidth(clampWidth(window.innerWidth * 0.36))} />
      <div style={headerStyle}>
        <strong style={{ font: "600 13px system-ui,sans-serif", color: "#111827", flexShrink: 0 }}>每日练习</strong>
        <span style={{ font: "11px system-ui,sans-serif", color: "#64748b", flexShrink: 0 }}>{day.date}</span>
        <span style={{ flex: 1 }} />
        <button type="button" style={iconBtnStyle} title="关闭每日练习" onClick={onClose}>✕</button>
      </div>

      <div style={{ padding: "8px 12px", borderBottom: "1px solid #e5e7eb", background: "#fff", display: "flex", flexDirection: "column", gap: 8, flexShrink: 0 }}>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <select
            aria-label="练习零件"
            style={selectStyle}
            value={part?.id || ""}
            disabled={Boolean(running)}
            onChange={(e) => setPartId(e.target.value)}
          >
            {parts.map((p) => (
              <option key={p.id} value={p.id}>{p.title}</option>
            ))}
          </select>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          {running ? (
            <button type="button" style={dangerBtn} disabled={busy} onClick={() => void onStop()}>结束练习</button>
          ) : (
            <button type="button" style={primaryBtn} disabled={busy || !part} onClick={() => void onStart()}>开始练习</button>
          )}
          <button
            type="button"
            style={iconBtnStyle}
            disabled={!part?.preview}
            title="切换尺寸图 / 效果预览"
            onClick={() => setShowPreview((v) => !v)}
          >
            {showPreview ? "尺寸图" : "预览图"}
          </button>
          <button
            type="button"
            style={refImported ? { ...iconBtnStyle, borderColor: "#2563eb", color: "#2563eb" } : iconBtnStyle}
            disabled={!part?.model}
            title={part?.model ? "把参考模型导入右上角参考窗口（可旋转、测量），再点一次可重新打开" : "该练习件没有参考模型"}
            onClick={importRefModel}
          >
            {refImported ? "已导入 ✓" : "导入参考模型"}
          </button>
          <span style={{ font: "12px system-ui,sans-serif", color: "#334155" }}>
            今日累计 <strong>{formatDuration(todayTotal)}</strong>
          </span>
        </div>
        {running ? (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, font: "12px system-ui,sans-serif" }}>
            <div style={{ background: "#eff6ff", borderRadius: 8, padding: "8px 10px" }}>
              <div style={{ color: "#64748b", fontSize: 11 }}>本场</div>
              <div style={{ fontWeight: 700, color: "#1d4ed8", fontSize: 18 }}>{formatDuration(sessionElapsed)}</div>
            </div>
            <div style={{ background: "#f0fdf4", borderRadius: 8, padding: "8px 10px" }}>
              <div style={{ color: "#64748b", fontSize: 11 }}>当前步</div>
              <div style={{ fontWeight: 700, color: "#15803d", fontSize: 18 }}>{formatDuration(stepElapsed)}</div>
            </div>
          </div>
        ) : null}
        {running ? (
          <div style={{ display: "flex", gap: 6 }}>
            <input
              type="text"
              value={manualLabel}
              onChange={(e) => setManualLabel(e.target.value)}
              placeholder="步骤名（可空）"
              style={{ ...selectStyle, flex: 1 }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void onRecordStep();
              }}
            />
            <button type="button" style={primaryBtn} disabled={busy} title="手动记录当前步耗时并开始下一步" onClick={() => void onRecordStep()}>
              记录这一步
            </button>
          </div>
        ) : null}
        {part?.tip ? <div style={{ font: "11px/1.5 system-ui,sans-serif", color: "#6b7280" }}>{part.tip}</div> : null}
      </div>

      <div style={{ position: "relative", flex: "1 1 45%", minHeight: 160, background: "#0f172a", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
        {imgSrc ? (
          <img
            src={imgSrc}
            alt={part?.title || "练习参考图"}
            style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", display: "block" }}
            draggable={false}
          />
        ) : (
          <div style={{ color: "#94a3b8", font: "13px system-ui,sans-serif" }}>暂无参考图</div>
        )}
        {dragging ? <div style={{ position: "absolute", inset: 0, cursor: "col-resize" }} /> : null}
      </div>

      <div style={{ flex: "1 1 40%", minHeight: 120, overflow: "auto", padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ font: "600 12px system-ui,sans-serif", color: "#111827" }}>今日会话</div>
        {day.sessions.length === 0 ? (
          <div style={{ font: "12px system-ui,sans-serif", color: "#94a3b8" }}>今天还没有练习。点「开始练习」后对照右侧图纸建模，完成拉伸/圆角等特征会自动记一步。</div>
        ) : (
          [...day.sessions].reverse().map((s) => <SessionRow key={s.id} session={s} now={now} />)
        )}
      </div>
      {dragging ? <div style={{ position: "fixed", inset: 0, zIndex: 9999, cursor: "col-resize" }} /> : null}
    </aside>
  );
}

export default Feudal3dDailyPracticePanel;
