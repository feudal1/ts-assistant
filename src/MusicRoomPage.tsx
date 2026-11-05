import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  eventTime,
  fetchMusicRoomState,
  fmtDuration,
  musicRoomBiliSearch,
  musicRoomEnded,
  musicRoomPick,
  musicRoomPlay,
  musicRoomRate,
  musicRoomSendMessage,
  musicRoomSetAutoNext,
  musicRoomStop,
  type MusicRoomCandidate,
  type MusicRoomEvent,
  type MusicRoomSnapshot,
  type MusicRoomSong,
} from "./musicRoomApi";

const ACCENT = "#fb7299"; // B 站粉
const END_MARGIN_MS = 2500; // 提前判定「听完」，避免 iframe 播完还挂着
const VOLUME_STORAGE_KEY = "musicRoomVolume";

/** 歌放完后的右下角弹窗状态机 */
type NextPopup =
  | { phase: "pick-single" }
  | { phase: "pick-candidates" }
  | { phase: "single"; song: MusicRoomSong }
  | { phase: "candidates"; candidates: MusicRoomCandidate[] }
  | { phase: "error"; message: string };

/** B 站听歌房：GLM 选歌、外链播放器播放、听完自动接下一首，附留言板 */
export default function MusicRoomPage() {
  const [snapshot, setSnapshot] = useState<MusicRoomSnapshot | null>(null);
  const [playing, setPlaying] = useState<MusicRoomSong | null>(null);
  const [playStartedAt, setPlayStartedAt] = useState(0);
  const [busy, setBusy] = useState<"" | "pick" | "candidates" | "message">("");
  const [error, setError] = useState("");
  const [candidates, setCandidates] = useState<MusicRoomCandidate[] | null>(null);
  const [manualQuery, setManualQuery] = useState("");
  const [manualBusy, setManualBusy] = useState(false);
  const [manualResults, setManualResults] = useState<MusicRoomSong[] | null>(null);
  const [messageText, setMessageText] = useState("");
  const [, setTick] = useState(0); // 每秒刷新进度
  const [resumeOffer, setResumeOffer] = useState<{
    song: MusicRoomSong;
    startedAtMs: number;
    chosenBy: "ai" | "user" | "manual";
  } | null>(null);
  // 当前歌的用户星级（1~5，进 GLM 选歌上下文），换歌重置
  const [rated, setRated] = useState<number | null>(null);

  async function rate(stars: number) {
    const song = playingRef.current;
    if (!song) return;
    setRated(stars);
    const res = await musicRoomRate(song.bvid, song.songName || song.title, stars).catch(() => null);
    if (res && !res.ok) setError(res.message || "评分没存上");
  }

  const endTimerRef = useRef<number | null>(null);
  const playingRef = useRef<MusicRoomSong | null>(null);
  const autoNextRef = useRef(false);
  const resumedRef = useRef(false);

  // 暂停：postMessage 控制 B 站外链播放器（听歌页/草稿纸都能触发）
  const playerFrameRef = useRef<HTMLIFrameElement | null>(null);
  const pausedRef = useRef(false);
  const pausedAtRef = useRef(0);
  const [paused, setPausedUi] = useState(false);

  // 音量：postMessage 控制 B 站外链播放器（0~1），默认 40%，localStorage 记忆
  const [volume, setVolumeState] = useState(() => {
    try {
      const n = Number(window.localStorage.getItem(VOLUME_STORAGE_KEY));
      if (Number.isFinite(n) && n >= 0 && n <= 1) return n;
    } catch {
      /* 隐私模式读不到就用默认 */
    }
    return 0.4;
  });
  const volumeRef = useRef(volume);
  volumeRef.current = volume;

  function postVolume(v: number) {
    const win = playerFrameRef.current?.contentWindow;
    if (!win) return;
    // B 站未公开音量命令名，两种流传格式都发一遍（不认会被忽略，无副作用）
    for (const command of ["setVideoVolume", "setVolume"]) {
      try {
        win.postMessage(JSON.stringify({ command, progress: v }), "*");
      } catch {
        /* 播放器不认就算了 */
      }
    }
  }

  /** 播放器加载完应用音量；初始化慢，1.5s/4s 后各补发一次防早发被丢 */
  function applyVolume() {
    const v = volumeRef.current;
    postVolume(v);
    window.setTimeout(() => postVolume(v), 1500);
    window.setTimeout(() => postVolume(v), 4000);
  }

  function changeVolume(v: number) {
    const clamped = Math.min(1, Math.max(0, v));
    volumeRef.current = clamped;
    setVolumeState(clamped);
    try {
      window.localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      /* 写不进就算了 */
    }
    postVolume(clamped);
  }

  // 歌放完的右下角弹窗（portal 到 body：听歌页隐藏时也能弹）
  const [popup, setPopup] = useState<NextPopup | null>(null);
  const popupRef = useRef<NextPopup | null>(null);
  const pickSessionRef = useRef(0);
  const popupDismissTimerRef = useRef<number | null>(null);

  function updatePopup(next: NextPopup | null) {
    popupRef.current = next;
    setPopup(next);
    if (popupDismissTimerRef.current != null) {
      window.clearTimeout(popupDismissTimerRef.current);
      popupDismissTimerRef.current = null;
    }
  }

  /** 「已接歌」通知弹窗 10 秒后自动收起（歌继续播） */
  function schedulePopupDismiss() {
    if (popupDismissTimerRef.current != null) window.clearTimeout(popupDismissTimerRef.current);
    popupDismissTimerRef.current = window.setTimeout(() => {
      if (popupRef.current?.phase === "single") updatePopup(null);
    }, 10_000);
  }

  const clearEndTimer = useCallback(() => {
    if (endTimerRef.current != null) {
      window.clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
    }
  }, []);

  /** 向全页面广播实时播放状态（music-room:state），浮窗/草稿纸音乐条靠它显示进度 */
  const broadcastLive = useCallback(() => {
    const song = playingRef.current;
    const elapsedSec = song
      ? Math.min(
          ((pausedRef.current ? pausedAtRef.current : Date.now()) - playStartedAtRef.current) / 1000,
          song.durationSec,
        )
      : 0;
    try {
      window.dispatchEvent(
        new CustomEvent("music-room:state", {
          detail: {
            song: song
              ? {
                  bvid: song.bvid,
                  title: song.title,
                  songName: song.songName,
                  author: song.author,
                  durationSec: song.durationSec,
                  cover: song.cover,
                }
              : null,
            elapsedSec,
            paused: pausedRef.current,
            autoNext: autoNextRef.current,
          },
        }),
      );
    } catch {
      /* 广播失败不影响播放 */
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const snap = await fetchMusicRoomState();
      if (snap.ok) {
        setSnapshot(snap);
        autoNextRef.current = Boolean(snap.state?.autoNext);
      }
    } catch {
      /* 轮询失败忽略，下一轮再试 */
    }
  }, []);

  const scheduleEnd = useCallback(
    (durationSec: number, startedAtMs: number, onEnd: () => void) => {
      clearEndTimer();
      const remaining = durationSec * 1000 - (Date.now() - startedAtMs) - END_MARGIN_MS;
      if (remaining <= 0) {
        onEnd();
        return;
      }
      endTimerRef.current = window.setTimeout(onEnd, remaining);
    },
    [clearEndTimer],
  );

  /** 听完一首（或手动切歌）：
   *  - 开了自动连播：AI 直接接下一首（右下角弹通知，可换一首/停止）
   *  - 没开：右下角弹窗让 AI 挑几首候选，点一首再播 */
  const handleSongEnded = useCallback(
    async (manual = false) => {
      const song = playingRef.current;
      clearEndTimer();
      playingRef.current = null;
      setPlaying(null);
      pausedRef.current = false;
      setPausedUi(false);
      if (!song) return;
      const playedSec = manual
        ? Math.round((Date.now() - playStartedAtRef.current) / 1000)
        : song.durationSec;
      const session = ++pickSessionRef.current;
      updatePopup({ phase: autoNextRef.current ? "pick-single" : "pick-candidates" });
      try {
        if (autoNextRef.current) {
          const res = await musicRoomEnded(song.bvid, playedSec, true);
          if (session !== pickSessionRef.current) return;
          if (res.next) {
            startPlay(res.next, "ai");
            updatePopup({ phase: "single", song: res.next });
            schedulePopupDismiss();
          } else {
            updatePopup({ phase: "error", message: res.message || "自动接歌失败" });
          }
        } else {
          void musicRoomEnded(song.bvid, playedSec, false);
          const res = await musicRoomPick("candidates");
          if (session !== pickSessionRef.current) return;
          if (res.ok && res.candidates?.length) {
            updatePopup({ phase: "candidates", candidates: res.candidates });
          } else {
            updatePopup({ phase: "error", message: res.message || "AI 挑歌失败" });
          }
        }
      } catch (e) {
        if (session !== pickSessionRef.current) return;
        updatePopup({ phase: "error", message: e instanceof Error ? e.message : String(e) });
      }
      void refresh();
    },
    [clearEndTimer, refresh],
  );

  const handleSongEndedRef = useRef(handleSongEnded);
  useEffect(() => {
    handleSongEndedRef.current = handleSongEnded;
  }, [handleSongEnded]);

  const playStartedAtRef = useRef(0);

  const startPlay = useCallback(
    (song: MusicRoomSong, chosenBy: "ai" | "user" | "manual", startedAtMs = Date.now()) => {
      clearEndTimer();
      playingRef.current = song;
      playStartedAtRef.current = startedAtMs;
      setPlaying(song);
      setPlayStartedAt(startedAtMs);
      setCandidates(null);
      pausedRef.current = false;
      pausedAtRef.current = 0;
      setPausedUi(false);
      setRated(null);
      // 新歌开播，作废进行中的挑歌会话并收起弹窗（autoNext 流程会在 startPlay 之后重新弹通知）
      pickSessionRef.current += 1;
      updatePopup(null);
      scheduleEnd(song.durationSec, startedAtMs, () => void handleSongEndedRef.current(false));
      void musicRoomPlay(song, chosenBy);
    },
    [clearEndTimer, scheduleEnd],
  );

  /** 暂停/继续：postMessage 通知 B 站播放器，暂停期间冻结「听完」计时和进度 */
  const setPaused = useCallback(
    (next: boolean) => {
      const song = playingRef.current;
      if (!song || next === pausedRef.current) return;
      pausedRef.current = next;
      setPausedUi(next);
      window.dispatchEvent(new CustomEvent("music-room:pause-state", { detail: next }));
      try {
        playerFrameRef.current?.contentWindow?.postMessage(
          JSON.stringify({ command: next ? "pause" : "play" }),
          "*",
        );
      } catch {
        /* 个别播放器不认 postMessage 也不影响计时暂停 */
      }
      if (next) {
        pausedAtRef.current = Date.now();
        clearEndTimer();
      } else {
        playStartedAtRef.current += Date.now() - pausedAtRef.current;
        setPlayStartedAt(playStartedAtRef.current);
        scheduleEnd(song.durationSec, playStartedAtRef.current, () =>
          void handleSongEndedRef.current(false),
        );
      }
    },
    [clearEndTimer, scheduleEnd],
  );

  // 草稿纸等页面发来的暂停/继续
  useEffect(() => {
    const onToggle = () => setPaused(!pausedRef.current);
    window.addEventListener("music-room:toggle-pause", onToggle);
    return () => window.removeEventListener("music-room:toggle-pause", onToggle);
  }, [setPaused]);

  // 任何页面发来的「停止」：停播放 + 作废进行中的自动选歌 + 清服务器状态
  useEffect(() => {
    const onStop = () => {
      pickSessionRef.current += 1;
      clearEndTimer();
      playingRef.current = null;
      setPlaying(null);
      setResumeOffer(null);
      updatePopup(null);
      void musicRoomStop();
    };
    window.addEventListener("music-room:stop", onStop);
    return () => window.removeEventListener("music-room:stop", onStop);
  }, [clearEndTimer]);

  // 首次加载：歌在服务器还在播时**不自动出声**（重开页面自己响很烦），
  // 只弹一条「接着播」；点了才续，点「算了」就停掉服务器状态
  useEffect(() => {
    if (resumedRef.current) return;
    resumedRef.current = true;
    void (async () => {
      const snap = await fetchMusicRoomState().catch(() => null);
      if (!snap?.ok) return;
      setSnapshot(snap);
      autoNextRef.current = Boolean(snap.state?.autoNext);
      const np = snap.state?.nowPlaying;
      if (!np) return;
      const startedAtMs = Date.parse(np.startedAt);
      const elapsedSec = (Date.now() - startedAtMs) / 1000;
      if (elapsedSec < np.durationSec + 90) {
        setResumeOffer({
          song: {
            bvid: np.bvid,
            title: np.title,
            songName: np.songName,
            author: np.author,
            durationSec: np.durationSec,
            cover: np.cover,
            query: np.query,
            reason: np.reason,
          },
          startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : Date.now(),
          chosenBy: (np.chosenBy as "ai" | "user" | "manual") || "manual",
        });
      }
    })();
  }, []);

  // 状态轮询 + 播放进度秒级刷新（顺带广播实时状态给浮窗/草稿纸）
  useEffect(() => {
    const poll = window.setInterval(() => void refresh(), 8000);
    const tickTimer = window.setInterval(() => {
      setTick((t) => t + 1);
      broadcastLive();
    }, 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tickTimer);
      clearEndTimer();
      if (popupDismissTimerRef.current != null) window.clearTimeout(popupDismissTimerRef.current);
    };
  }, [refresh, clearEndTimer, broadcastLive]);

  // 浮窗/草稿纸发来的「切歌」：当作听完进下一首
  useEffect(() => {
    const onSkip = () => void handleSongEndedRef.current(true);
    window.addEventListener("music-room:skip", onSkip);
    return () => window.removeEventListener("music-room:skip", onSkip);
  }, []);

  // 浮窗发来的音量调节（0~1）
  useEffect(() => {
    const onVolume = (e: Event) => {
      const v = Number((e as CustomEvent).detail);
      if (Number.isFinite(v)) changeVolume(Math.min(1, Math.max(0, v)));
    };
    window.addEventListener("music-room:volume", onVolume);
    return () => window.removeEventListener("music-room:volume", onVolume);
  }, []);

  /** 「让 AI 直接选」/「换一首」/「重试」：GLM 选一首直接播 */
  async function directPickAndPlay() {
    const session = ++pickSessionRef.current;
    updatePopup({ phase: "pick-single" });
    try {
      const res = await musicRoomPick("single");
      if (session !== pickSessionRef.current) return;
      if (res.ok && res.song) {
        startPlay(res.song, "ai");
        updatePopup(null);
      } else {
        updatePopup({ phase: "error", message: res.message || "选歌失败" });
      }
    } catch (e) {
      if (session === pickSessionRef.current) {
        updatePopup({ phase: "error", message: e instanceof Error ? e.message : String(e) });
      }
    }
    void refresh();
  }

  /** 收起弹窗：同时作废进行中的挑歌会话（不想让 AI 接歌了） */
  function closePopup() {
    pickSessionRef.current += 1;
    updatePopup(null);
  }

  /** 停止播放并收起弹窗 */
  function stopFromPopup() {
    pickSessionRef.current += 1;
    clearEndTimer();
    playingRef.current = null;
    setPlaying(null);
    setResumeOffer(null);
    void musicRoomStop();
    updatePopup(null);
  }

  async function aiPick(mode: "single" | "candidates") {
    setBusy(mode === "single" ? "pick" : "candidates");
    setError("");
    try {
      const res = await musicRoomPick(mode);
      if (!res.ok) throw new Error(res.message || "选歌失败");
      if (mode === "single" && res.song) {
        startPlay(res.song, "ai");
      } else if (res.candidates?.length) {
        setCandidates(res.candidates);
      }
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  async function manualSearch() {
    const q = manualQuery.trim();
    if (!q || manualBusy) return;
    setManualBusy(true);
    setError("");
    try {
      const res = await musicRoomBiliSearch(q);
      if (!res.ok || !res.list?.length) throw new Error(res.message || "B 站没搜到东西");
      setManualResults(res.list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setManualBusy(false);
    }
  }

  async function sendMessage() {
    const text = messageText.trim();
    if (!text || busy === "message") return;
    setBusy("message");
    setError("");
    try {
      const res = await musicRoomSendMessage(text);
      if (!res.ok) throw new Error(res.message || "留言失败");
      setMessageText("");
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  async function toggleAutoNext(enabled: boolean) {
    autoNextRef.current = enabled;
    setSnapshot((s) => (s ? { ...s, state: { ...s.state, autoNext: enabled } } : s));
    await musicRoomSetAutoNext(enabled);
  }

  const events = snapshot?.events ?? [];
  const latestSupervisor = events.find(
    (e) => e.type === "supervisor" && Date.now() - Date.parse(e.ts) < 45 * 60_000,
  );
  const messages = events.filter(
    (e) => e.type === "message-user" || e.type === "message-ai",
  ) as (MusicRoomEvent & { text: string })[];
  const recentSongs = snapshot?.recentSongs ?? [];
  const elapsedSec = playing
    ? Math.min(
        ((pausedRef.current ? pausedAtRef.current : Date.now()) - playStartedAt) / 1000,
        playing.durationSec,
      )
    : 0;

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "20px 16px 48px" }}>
      <h1 style={{ margin: "0 0 6px", fontSize: "1.35rem", color: ACCENT }}>B 站听歌房</h1>
      <p style={{ margin: "0 0 16px", color: "#5c6b7a", fontSize: "0.85rem" }}>
        GLM 当 DJ 帮你选歌，B 站外链播放器播放；听完自动接下一首。切到别的页面（比如去做题）音乐照常播、自动连播不断，做完回来歌还在。
      </p>

      {/* 播放器 */}
      {playing ? (
        <div
          style={{
            position: "relative",
            paddingTop: "56.25%",
            borderRadius: 14,
            overflow: "hidden",
            border: "1px solid #eec5d2",
            background: "#000",
          }}
        >
          <iframe
            key={playing.bvid}
            ref={playerFrameRef}
            onLoad={applyVolume}
            src={`https://player.bilibili.com/player.html?bvid=${playing.bvid}&autoplay=1&high_quality=1&danmaku=0`}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
            allow="autoplay; fullscreen"
            allowFullScreen
            title={playing.title}
          />
        </div>
      ) : resumeOffer ? (
        <div
          style={{
            padding: "26px 16px",
            textAlign: "center",
            background: "#fff",
            border: "1px solid #e8d3dd",
            borderRadius: 14,
          }}
        >
          <div style={{ marginBottom: 10, color: "#3c4658" }}>
            上次在听《{resumeOffer.song.songName || resumeOffer.song.title}》，要接着播吗？
          </div>
          <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
            <button
              type="button"
              style={btn(ACCENT, true)}
              onClick={() => {
                const offer = resumeOffer;
                setResumeOffer(null);
                startPlay(offer.song, offer.chosenBy, offer.startedAtMs);
              }}
            >
              ▶ 接着播
            </button>
            <button
              type="button"
              style={btn(ACCENT, false)}
              onClick={() => {
                setResumeOffer(null);
                void musicRoomStop();
              }}
            >
              算了
            </button>
          </div>
        </div>
      ) : (
        <div
          style={{
            padding: "44px 16px",
            textAlign: "center",
            color: "#a08a94",
            background: "#fff",
            border: "1px dashed #e5c3cf",
            borderRadius: 14,
          }}
        >
          还没在听。让 GLM 选一首？
        </div>
      )}

      {/* 正在听 + 控制 */}
      <div
        style={{
          background: "#fff",
          border: "1px solid #e8d3dd",
          borderRadius: 14,
          padding: "14px 16px",
          marginTop: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 650, color: "#3c4658" }}>
            {playing ? playing.songName || playing.title : "空闲中"}
          </span>
          {playing?.author ? (
            <span style={{ color: "#8a94a4", fontSize: "0.85rem" }}>UP：{playing.author}</span>
          ) : null}
          {playing ? (
            <span style={{ color: "#8a94a4", fontSize: "0.85rem" }}>
              {fmtDuration(elapsedSec)} / {fmtDuration(playing.durationSec)}
            </span>
          ) : null}
          <span style={{ flex: 1 }} />
          {playing ? (
            <span style={{ display: "flex", gap: 1, alignItems: "center" }} title="给这首歌打星，AI 选歌参考：4~5星多来同类，1~2星避开">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => void rate(n)}
                  style={starBtn((rated ?? 0) >= n)}
                  title={`${n} 星`}
                >
                  {(rated ?? 0) >= n ? "★" : "☆"}
                </button>
              ))}
            </span>
          ) : null}
          {playing ? (
            <a
              href={`https://www.bilibili.com/video/${playing.bvid}`}
              target="_blank"
              rel="noreferrer"
              style={{ color: ACCENT, fontSize: "0.8rem" }}
            >
              B 站原页 ↗
            </a>
          ) : null}
        </div>
        {playing ? (
          <div style={{ height: 4, background: "#f3e2e9", borderRadius: 2, marginTop: 8, overflow: "hidden" }}>
            <div
              style={{
                width: `${Math.min(100, (elapsedSec / playing.durationSec) * 100)}%`,
                height: "100%",
                background: ACCENT,
                transition: "width 1s linear",
              }}
            />
          </div>
        ) : null}
        {playing?.reason ? (
          <div style={{ marginTop: 8, color: "#7a5a68", fontSize: "0.85rem" }}>GLM：{playing.reason}</div>
        ) : null}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}>
          <button type="button" onClick={() => void aiPick("single")} disabled={busy !== ""} style={btn(ACCENT, true)}>
            {busy === "pick" ? "GLM 正在选歌…" : "AI 选一首"}
          </button>
          <button
            type="button"
            onClick={() => void aiPick("candidates")}
            disabled={busy !== ""}
            style={btn(ACCENT, false)}
          >
            {busy === "candidates" ? "GLM 挑歌中…" : "AI 挑几首让我选"}
          </button>
          <button
            type="button"
            onClick={() => void handleSongEndedRef.current(true)}
            disabled={!playing}
            style={btn(ACCENT, false)}
            title="当作听完，直接进下一首"
          >
            切歌
          </button>
          <button
            type="button"
            onClick={() => setPaused(!pausedRef.current)}
            disabled={!playing}
            style={btn(ACCENT, false)}
          >
            {paused ? "继续" : "暂停"}
          </button>
          <button
            type="button"
            onClick={stopFromPopup}
            disabled={!playing}
            style={btn(ACCENT, false)}
            title="停止播放，并作废进行中的自动选歌"
          >
            停止
          </button>
          <label style={{ fontSize: "0.85rem", color: "#3c4658", display: "flex", alignItems: "center", gap: 6 }}>
            🔈
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(volume * 100)}
              onChange={(e) => changeVolume(Number(e.target.value) / 100)}
              style={{ width: 90 }}
              title="B 站播放器音量（换歌自动重设）"
            />
            {Math.round(volume * 100)}%
          </label>
          <label style={{ fontSize: "0.85rem", color: "#3c4658", display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={Boolean(snapshot?.state?.autoNext)}
              onChange={(e) => void toggleAutoNext(e.target.checked)}
            />
            听完自动让 AI 接着选
          </label>
        </div>
      </div>

      {error ? <p style={{ color: "#9b2c2c", marginTop: 12 }}>{error}</p> : null}

      {/* 监督官最新点评 */}
      {latestSupervisor ? (
        <div
          style={{
            background: "#fdf6ec",
            border: "1px solid #ecd9b8",
            borderRadius: 14,
            padding: "12px 16px",
            marginTop: 12,
          }}
        >
          <div style={{ fontSize: "0.75rem", color: "#a07840", marginBottom: 4 }}>
            监督官 · {eventTime(latestSupervisor.ts)}
          </div>
          <div style={{ color: "#6a5230", fontSize: "0.9rem", whiteSpace: "pre-wrap" }}>
            {String(latestSupervisor.text ?? "")}
          </div>
        </div>
      ) : null}

      {/* AI 候选歌单 */}
      {candidates?.length ? (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>
            GLM 的候选歌单（点一张卡开始听）
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 10 }}>
            {candidates.map((c) => (
              <button
                key={c.song.bvid}
                type="button"
                onClick={() => startPlay(c.song, "user")}
                style={{
                  textAlign: "left",
                  cursor: "pointer",
                  background: "#fff",
                  border: "1px solid #e8d3dd",
                  borderRadius: 12,
                  padding: 10,
                  display: "flex",
                  gap: 10,
                }}
              >
                {c.song.cover ? (
                  <img
                    src={c.song.cover}
                    alt=""
                    style={{ width: 112, height: 63, objectFit: "cover", borderRadius: 8, flexShrink: 0 }}
                    loading="lazy"
                  />
                ) : null}
                <span style={{ minWidth: 0 }}>
                  <span
                    style={{
                      display: "block",
                      fontWeight: 600,
                      fontSize: "0.9rem",
                      color: "#2f3a4a",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {c.title || c.song.songName}
                  </span>
                  <span style={{ display: "block", color: "#8a94a4", fontSize: "0.75rem", marginTop: 2 }}>
                    {fmtDuration(c.song.durationSec)} · {c.song.author || "未知UP"}
                  </span>
                  <span style={{ display: "block", color: "#7a5a68", fontSize: "0.8rem", marginTop: 4 }}>
                    {c.reason}
                  </span>
                </span>
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setCandidates(null)} style={{ ...btn(ACCENT, false), marginTop: 8 }}>
            收起候选
          </button>
        </div>
      ) : null}

      {/* 自己搜歌直接听 */}
      <div style={{ marginTop: 20 }}>
        <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>自己搜一首（B 站视频直接播）</div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={manualQuery}
            onChange={(e) => setManualQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void manualSearch();
            }}
            placeholder="歌名 / 歌手 / BV号关键词"
            style={{
              flex: 1,
              font: "inherit",
              borderRadius: 10,
              border: "1px solid #d5c0ca",
              padding: "9px 12px",
            }}
          />
          <button type="button" onClick={() => void manualSearch()} disabled={manualBusy} style={btn(ACCENT, false)}>
            {manualBusy ? "搜索中…" : "搜索"}
          </button>
        </div>
        {manualResults?.length ? (
          <ol style={{ listStyle: "none", padding: 0, margin: "10px 0 0" }}>
            {manualResults.map((s) => (
              <li key={s.bvid} style={{ marginBottom: 6 }}>
                <button
                  type="button"
                  onClick={() => startPlay(s, "manual")}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    font: "0.85rem/1.5 system-ui,sans-serif",
                    color: "#2f3a4a",
                    background: "#fff",
                    border: "1px solid #e8d3dd",
                    borderRadius: 8,
                    padding: "8px 10px",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ color: "#8a94a4", marginRight: 8 }}>{fmtDuration(s.durationSec)}</span>
                  {s.title.slice(0, 70)}
                  {s.title.length > 70 ? "…" : ""}
                </button>
              </li>
            ))}
          </ol>
        ) : null}
      </div>

      {/* 留言板（完整版在「AI 监控室」） */}
      <div style={{ marginTop: 20 }}>
        <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>给 AI 留言</div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void sendMessage();
            }}
            placeholder="想听什么 / 跟监督官说句话…"
            style={{
              flex: 1,
              font: "inherit",
              borderRadius: 10,
              border: "1px solid #d5c0ca",
              padding: "9px 12px",
            }}
          />
          <button type="button" onClick={() => void sendMessage()} disabled={busy === "message"} style={btn(ACCENT, true)}>
            {busy === "message" ? "AI 回复中…" : "留言"}
          </button>
        </div>
        <div style={{ marginTop: 10 }}>
          {messages.slice(-4).map((m) => (
            <div key={m.id} style={{ marginBottom: 6, fontSize: "0.85rem" }}>
              <span style={{ color: m.type === "message-user" ? ACCENT : "#3a7a5c", fontWeight: 650 }}>
                {m.type === "message-user" ? "我" : "AI"} · {eventTime(m.ts)}：
              </span>
              <span style={{ color: "#3c4658" }}>{m.text}</span>
            </div>
          ))}
        </div>
      </div>

      {/* 最近在听 */}
      {recentSongs.length ? (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>最近在听</div>
          <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {recentSongs.slice(0, 10).map((s) => (
              <li key={`${s.bvid}-${s.ts}`} style={{ marginBottom: 6 }}>
                <button
                  type="button"
                  onClick={() =>
                    startPlay(
                      {
                        bvid: s.bvid,
                        title: s.title,
                        songName: s.songName,
                        author: s.author,
                        durationSec: s.durationSec,
                        cover: s.cover,
                      },
                      "manual",
                    )
                  }
                  style={{
                    width: "100%",
                    textAlign: "left",
                    font: "0.85rem/1.5 system-ui,sans-serif",
                    color: "#2f3a4a",
                    background: "#fff",
                    border: "1px solid #e8d3dd",
                    borderRadius: 8,
                    padding: "8px 10px",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ color: "#8a94a4", marginRight: 8 }}>{eventTime(s.ts)}</span>
                  {(s.songName || s.title).slice(0, 60)}
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {/* 歌放完的右下角弹窗：portal 到 body，听歌页被切走（隐藏）时照样弹 */}
      {popup
        ? createPortal(
            <div style={popupBoxStyle}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={{ fontWeight: 650, color: ACCENT, flex: 1 }}>
                  {popup.phase === "single" ? "♪ AI 已接下一首" : "♪ 这首放完啦"}
                </span>
                <button
                  type="button"
                  onClick={closePopup}
                  title="收起弹窗（进行中的挑歌作废）"
                  style={{
                    border: "none",
                    background: "none",
                    cursor: "pointer",
                    color: "#a08a94",
                    font: "inherit",
                    padding: "2px 6px",
                  }}
                >
                  ✕
                </button>
              </div>
              {popup.phase === "pick-single" ? (
                <p style={popupMuted}>AI 正在选下一首…（几十秒）</p>
              ) : null}
              {popup.phase === "pick-candidates" ? (
                <p style={popupMuted}>AI 正在挑几首候选（B 站搜索限速，约一分钟）…</p>
              ) : null}
              {popup.phase === "single" ? (
                <>
                  <div style={{ fontWeight: 650, color: "#2f3a4a" }}>
                    《{popup.song.songName || popup.song.title}》
                  </div>
                  {popup.song.reason ? (
                    <div style={{ color: "#7a5a68", fontSize: "0.82rem", margin: "4px 0 10px" }}>
                      GLM：{popup.song.reason}
                    </div>
                  ) : null}
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" onClick={() => void directPickAndPlay()} style={btn(ACCENT, false)}>
                      换一首
                    </button>
                    <button type="button" onClick={stopFromPopup} style={btn(ACCENT, false)}>
                      停止
                    </button>
                  </div>
                  <div style={{ color: "#a8a0a6", fontSize: "0.72rem", marginTop: 6 }}>
                    歌已在播 · 弹窗 10 秒后自动收起
                  </div>
                </>
              ) : null}
              {popup.phase === "candidates" ? (
                <>
                  <p style={{ ...popupMuted, marginBottom: 6 }}>AI 挑了几首，点一首开始：</p>
                  {popup.candidates.map((c) => (
                    <button
                      key={c.song.bvid}
                      type="button"
                      onClick={() => startPlay(c.song, "user")}
                      style={popupSongBtn}
                      title={c.reason}
                    >
                      <span style={{ color: "#8a94a4", marginRight: 6 }}>{fmtDuration(c.song.durationSec)}</span>
                      {c.title || c.song.songName}
                      {c.reason ? (
                        <span style={{ color: "#a08a94", fontSize: "0.75rem" }}> · {c.reason.slice(0, 22)}</span>
                      ) : null}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void directPickAndPlay()}
                    style={{ ...btn(ACCENT, true), marginTop: 6, fontSize: "0.85rem", padding: "7px 14px" }}
                  >
                    让 AI 直接选一首
                  </button>
                </>
              ) : null}
              {popup.phase === "error" ? (
                <>
                  <p style={{ color: "#9b2c2c", fontSize: "0.85rem", margin: "0 0 8px" }}>{popup.message}</p>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" onClick={() => void directPickAndPlay()} style={btn(ACCENT, false)}>
                      重试
                    </button>
                    <button type="button" onClick={closePopup} style={btn(ACCENT, false)}>
                      关闭
                    </button>
                  </div>
                </>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

const popupBoxStyle: CSSProperties = {
  position: "fixed",
  right: 16,
  bottom: 16,
  zIndex: 9999,
  width: 330,
  maxWidth: "calc(100vw - 32px)",
  background: "#fff",
  border: "1px solid #e8d3dd",
  borderRadius: 14,
  padding: "14px 16px",
  boxShadow: "0 10px 32px rgba(51,20,35,0.22)",
  font: "0.9rem/1.5 system-ui,sans-serif",
  color: "#3c4658",
};

const popupMuted: CSSProperties = { color: "#8a94a4", fontSize: "0.85rem", margin: 0 };

const popupSongBtn: CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  cursor: "pointer",
  background: "#fdf7f9",
  border: "1px solid #eed9e2",
  borderRadius: 8,
  padding: "7px 10px",
  marginBottom: 6,
  font: "0.85rem/1.4 system-ui,sans-serif",
  color: "#2f3a4a",
};

function btn(accent: string, primary: boolean): CSSProperties {
  return {
    font: "inherit",
    fontSize: "0.95rem",
    borderRadius: 10,
    padding: "10px 16px",
    cursor: "pointer",
    border: primary ? "none" : `1px solid ${accent}`,
    background: primary ? accent : "#fff",
    color: primary ? "#fff" : accent,
  };
}

/** 星级评分小按钮：亮星金色 */
function starBtn(active: boolean): CSSProperties {
  return {
    border: "none",
    background: "none",
    cursor: "pointer",
    padding: "2px 2px",
    fontSize: "1.15rem",
    lineHeight: 1.2,
    color: active ? "#f5a623" : "#d8cdd4",
  };
}
