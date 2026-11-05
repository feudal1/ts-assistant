import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  fetchMusicRoomDaily,
  fetchMusicRoomState,
  fmtDuration,
  readLiveState,
  type MusicRoomDailyDay,
  type MusicRoomLiveState,
} from "./musicRoomApi";
import { requestRootTab } from "./rootTabs";

const ACCENT = "#fb7299"; // B 站粉
const POS_STORAGE_KEY = "musicFloatWidgetPos";
const VOLUME_STORAGE_KEY = "musicRoomVolume"; // 与听歌页共用一份音量记忆
/** 拖动判定阈值（px）：没超过就当点击，展开/收起 */
const DRAG_THRESHOLD_PX = 6;
/** 层级：盖过出题页内容，但让位给草稿纸（100）和听歌房弹窗（9999） */
const WIDGET_Z = 95;

function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function loadPos(): { x: number; y: number } {
  try {
    const raw = window.localStorage.getItem(POS_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as { x: number; y: number };
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y };
    }
  } catch {
    /* 坏数据用默认位置 */
  }
  return { x: 14, y: 12 };
}

function savePos(p: { x: number; y: number }) {
  try {
    window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* 写不进就算了 */
  }
}

/**
 * B 站听歌浮窗：挂在出题页左上角（可拖动、记忆位置）。
 * 实时进度来自常驻听歌页的每秒广播（music-room:state），控制（暂停/切歌/停止/音量）
 * 通过 window 事件发回听歌页处理，所以本地听歌房没开过时只能提示「去听歌房」。
 * 展开后顺带显示「今天已听」（歌名 ×遍数 ×累计时长，来自 /api/music-room/daily），
 * 这些记录同时进了 GLM 选歌上下文，当口味参考。
 */
export default function MusicFloatWidget() {
  const [live, setLive] = useState<MusicRoomLiveState | null>(null);
  const lastLiveAtRef = useRef(0);
  /** 服务器侧还在播（本地听歌房没接上时用） */
  const [serverNp, setServerNp] = useState<{ title: string } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [pos, setPos] = useState(loadPos);
  const [volume, setVolume] = useState(() => {
    try {
      const n = Number(window.localStorage.getItem(VOLUME_STORAGE_KEY));
      if (Number.isFinite(n) && n >= 0 && n <= 1) return n;
    } catch {
      /* 读不到用默认 */
    }
    return 0.4;
  });
  const [today, setToday] = useState<MusicRoomDailyDay | null>(null);
  const [yesterdayMin, setYesterdayMin] = useState<number | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  // 听歌页每秒广播实时状态；本地播放器是否活着看最近 3 秒内有没有广播
  useEffect(() => {
    const onState = (e: Event) => {
      const st = readLiveState(e);
      if (!st) return;
      lastLiveAtRef.current = Date.now();
      setLive(st);
    };
    window.addEventListener("music-room:state", onState);
    return () => window.removeEventListener("music-room:state", onState);
  }, []);

  const loadDaily = useCallback(async () => {
    try {
      const res = await fetchMusicRoomDaily(7);
      if (!res.ok || !res.days) return;
      setToday(res.days.find((d) => d.date === localDayKey(new Date())) ?? null);
      setYesterdayMin(
        res.days.find((d) => d.date === localDayKey(new Date(Date.now() - 86_400_000)))?.totalSec ?? null,
      );
    } catch {
      /* 听歌服务没起就算了 */
    }
  }, []);

  // 服务器状态兜底轮询：歌在服务器还在播但本地听歌房没开时，提示去接上
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const snap = await fetchMusicRoomState();
        if (!alive || !snap.ok) return;
        const np = snap.state?.nowPlaying;
        setServerNp(np ? { title: np.songName || np.title } : null);
      } catch {
        /* 服务没起就算了 */
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 12_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  // 展开时拉今日听歌记录，并在展开期间每分钟刷新（边听边涨）
  useEffect(() => {
    if (!expanded) return;
    void loadDaily();
    const timer = window.setInterval(() => void loadDaily(), 60_000);
    return () => window.clearInterval(timer);
  }, [expanded, loadDaily]);

  // 本地听歌页每秒都广播（闲时也发），5 秒内收到过 = 本地页面活着、控件可用
  const localAlive = Date.now() - lastLiveAtRef.current < 5_000;
  const song = localAlive && live?.song ? live.song : null;
  const elapsedSec = song ? live!.elapsedSec : 0;
  const paused = song ? live!.paused : false;
  const pickingNext = Boolean(localAlive && !song && live?.autoNext);
  /** 歌在服务器还在播，但本地听歌房没接上（没广播也没在播） */
  const orphan = !localAlive && serverNp != null;

  function clampPos(p: { x: number; y: number }): { x: number; y: number } {
    const el = rootRef.current;
    const w = el?.offsetWidth ?? 260;
    const h = el?.offsetHeight ?? 40;
    return {
      x: Math.min(Math.max(6, p.x), Math.max(6, window.innerWidth - w - 6)),
      y: Math.min(Math.max(6, p.y), Math.max(6, window.innerHeight - h - 6)),
    };
  }

  /** 头部按下=开始可能的拖动；没拖动松手=展开/收起。只绑在头部，卡片里的按钮不受影响 */
  function onHeaderPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onHeaderPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    d.moved = true;
    setPos(clampPos({ x: d.origX + dx, y: d.origY + dy }));
  }

  function onHeaderPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    dragRef.current = null;
    if (d.moved) {
      setPos((p) => {
        savePos(p);
        return p;
      });
    } else {
      setExpanded((v) => !v);
    }
  }

  function changeVolume(v: number) {
    const clamped = Math.min(1, Math.max(0, v));
    setVolume(clamped);
    try {
      window.localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      /* 写不进就算了 */
    }
    window.dispatchEvent(new CustomEvent("music-room:volume", { detail: clamped }));
  }

  const headerTitle = song
    ? `${song.songName || song.title}${paused ? "（已暂停）" : ""}`
    : pickingNext
      ? "这首放完了，AI 正在接下一首…"
      : orphan
        ? `歌在服务器还在播：《${serverNp?.title ?? ""}》，点开接上`
        : "没在放歌 · 点开看控制";

  return createPortal(
    <div ref={rootRef} style={{ position: "fixed", left: pos.x, top: pos.y, zIndex: WIDGET_Z }}>
      <div style={cardStyle}>
        {/* 头部：拖动 / 点击展开收起 */}
        <div
          style={headerStyle}
          title={`${headerTitle}（拖动挪位置，点击展开/收起）`}
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={onHeaderPointerUp}
        >
          <span style={{ color: ACCENT, flexShrink: 0 }}>♪</span>
          <span style={titleStyle}>{headerTitle}</span>
          {song ? (
            <span style={{ color: "#8a94a4", fontSize: "0.72rem", flexShrink: 0 }}>
              {fmtDuration(elapsedSec)}
            </span>
          ) : (
            <span style={{ color: "#a8a0a6", fontSize: "0.72rem", flexShrink: 0 }}>{expanded ? "▾" : "▸"}</span>
          )}
        </div>

        {expanded ? (
          <div style={bodyStyle}>
            {song ? (
              <>
                <div style={{ fontWeight: 650, color: "#2f3a4a", fontSize: "0.88rem" }}>
                  {song.songName || song.title}
                </div>
                {song.author ? (
                  <div style={{ color: "#8a94a4", fontSize: "0.75rem", marginTop: 2 }}>UP：{song.author}</div>
                ) : null}
                <div style={{ height: 4, background: "#f3e2e9", borderRadius: 2, marginTop: 8, overflow: "hidden" }}>
                  <div
                    style={{
                      width: `${Math.min(100, (elapsedSec / Math.max(song.durationSec, 1)) * 100)}%`,
                      height: "100%",
                      background: ACCENT,
                      transition: "width 1s linear",
                    }}
                  />
                </div>
                <div style={{ color: "#8a94a4", fontSize: "0.72rem", marginTop: 4 }}>
                  {fmtDuration(elapsedSec)} / {fmtDuration(song.durationSec)}
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                  <button
                    type="button"
                    style={ctrlBtn(paused)}
                    onClick={() => window.dispatchEvent(new CustomEvent("music-room:toggle-pause"))}
                    title={paused ? "继续播放" : "暂停"}
                  >
                    {paused ? "▶ 继续" : "⏸ 暂停"}
                  </button>
                  <button
                    type="button"
                    style={ctrlBtn(false)}
                    onClick={() => window.dispatchEvent(new CustomEvent("music-room:skip"))}
                    title="当作这首听完，按连播设置接下一首"
                  >
                    ⏭ 切歌
                  </button>
                  <button
                    type="button"
                    style={ctrlBtn(false)}
                    onClick={() => window.dispatchEvent(new CustomEvent("music-room:stop"))}
                    title="停止播放"
                  >
                    ⏹ 停止
                  </button>
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 10, fontSize: "0.78rem", color: "#3c4658" }}>
                  🔈
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(volume * 100)}
                    onChange={(e) => changeVolume(Number(e.target.value) / 100)}
                    style={{ flex: 1, minWidth: 90 }}
                    title="音量（和听歌页同一份记忆）"
                  />
                  {Math.round(volume * 100)}%
                </label>
              </>
            ) : (
              <div style={{ color: "#8a94a4", fontSize: "0.82rem" }}>
                {orphan ? (
                  <>
                    歌在服务器还在播，但这边没接播放器（不出声）。
                    <button
                      type="button"
                      style={{ ...ctrlBtn(true), marginTop: 8, width: "100%" }}
                      onClick={() => requestRootTab("musicRoom")}
                    >
                      去听歌房接上
                    </button>
                  </>
                ) : pickingNext ? (
                  <>这首放完了，AI 正在选下一首，选好自动接上。</>
                ) : (
                  <>没在放歌。去听歌房让 GLM 选一首吧。</>
                )}
              </div>
            )}

            {/* 今天已听：歌名 ×遍数 ×累计时长；这份记录同时是 GLM 选歌参考 */}
            <div style={{ borderTop: "1px solid #f0e3e9", marginTop: 12, paddingTop: 10 }}>
              <div style={{ fontWeight: 650, color: "#3c4658", fontSize: "0.8rem", marginBottom: 6 }}>
                今天已听
                {today ? `（${today.songs.length} 首 · ${Math.max(1, Math.round(today.totalSec / 60))} 分钟）` : "（暂无记录）"}
                {yesterdayMin != null && !today ? ` · 昨天 ${Math.max(1, Math.round(yesterdayMin / 60))} 分钟` : ""}
              </div>
              {today?.songs.length ? (
                <ol style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: 150, overflowY: "auto" }}>
                  {today.songs.map((s) => (
                    <li
                      key={s.bvid || s.title}
                      style={{ display: "flex", gap: 6, alignItems: "baseline", fontSize: "0.78rem", marginBottom: 4 }}
                    >
                      <span style={{ color: "#2f3a4a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.songName || s.title}>
                        {s.songName || s.title}
                      </span>
                      <span style={{ color: "#a8a0a6", fontSize: "0.72rem", flexShrink: 0 }}>
                        {s.plays}遍 {fmtDuration(s.totalSec)}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <div style={{ color: "#a8a0a6", fontSize: "0.75rem" }}>
                  {yesterdayMin != null && yesterdayMin > 0 ? `昨天听了 ${Math.max(1, Math.round(yesterdayMin / 60))} 分钟` : "今天还没听过"}
                </div>
              )}
              <button
                type="button"
                style={{ ...ctrlBtn(false), marginTop: 8, width: "100%" }}
                onClick={() => requestRootTab("musicRoom")}
                title="打开 B 站听歌房页签"
              >
                去听歌房 ↗
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

const cardStyle: CSSProperties = {
  width: 260,
  background: "rgba(255,255,255,0.96)",
  border: "1px solid #e8d3dd",
  borderRadius: 12,
  boxShadow: "0 4px 18px rgba(51,20,35,0.16)",
  font: "0.85rem/1.45 system-ui,sans-serif",
  color: "#3c4658",
  overflow: "hidden",
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "7px 10px",
  cursor: "grab",
  userSelect: "none",
  touchAction: "none",
};

const titleStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "0.8rem",
};

const bodyStyle: CSSProperties = { padding: "2px 12px 12px" };

function ctrlBtn(primary: boolean): CSSProperties {
  return {
    flex: 1,
    font: "inherit",
    fontSize: "0.78rem",
    borderRadius: 8,
    padding: "6px 8px",
    cursor: "pointer",
    whiteSpace: "nowrap",
    border: primary ? "none" : "1px solid #e5c3cf",
    background: primary ? ACCENT : "#fff",
    color: primary ? "#fff" : ACCENT,
  };
}
