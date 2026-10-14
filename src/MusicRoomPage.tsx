import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  eventTime,
  fetchMusicRoomState,
  fmtDuration,
  musicRoomBiliSearch,
  musicRoomEnded,
  musicRoomPick,
  musicRoomPlay,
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
  const [, setTick] = useState(0); // 每秒刷新进度条

  const endTimerRef = useRef<number | null>(null);
  const playingRef = useRef<MusicRoomSong | null>(null);
  const autoNextRef = useRef(false);
  const resumedRef = useRef(false);

  const clearEndTimer = useCallback(() => {
    if (endTimerRef.current != null) {
      window.clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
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

  /** 听完一首（或手动切歌）：上报结束；开了自动接播就让 GLM 选下一首 */
  const handleSongEnded = useCallback(
    async (manual = false) => {
      const song = playingRef.current;
      clearEndTimer();
      playingRef.current = null;
      setPlaying(null);
      if (!song) return;
      const playedSec = manual
        ? Math.round((Date.now() - playStartedAtRef.current) / 1000)
        : song.durationSec;
      try {
        const res = await musicRoomEnded(song.bvid, playedSec, autoNextRef.current);
        if (res.next && autoNextRef.current) {
          startPlay(res.next, "ai");
          void refresh();
          return;
        }
        if (!res.ok && res.message) setError(res.message);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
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
      scheduleEnd(song.durationSec, startedAtMs, () => void handleSongEndedRef.current(false));
      void musicRoomPlay(song, chosenBy);
    },
    [clearEndTimer, scheduleEnd],
  );

  // 首次加载：读服务器状态，歌没播完就接上（按剩余时长继续计时）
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
        startPlay(
          {
            bvid: np.bvid,
            title: np.title,
            songName: np.songName,
            author: np.author,
            durationSec: np.durationSec,
            cover: np.cover,
            query: np.query,
            reason: np.reason,
          },
          (np.chosenBy as "ai" | "user" | "manual") || "manual",
          Number.isFinite(startedAtMs) ? startedAtMs : Date.now(),
        );
      }
    })();
  }, [startPlay]);

  // 状态轮询 + 播放进度秒级刷新
  useEffect(() => {
    const poll = window.setInterval(() => void refresh(), 8000);
    const tickTimer = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tickTimer);
      clearEndTimer();
    };
  }, [refresh, clearEndTimer]);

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
  const elapsedSec = playing ? Math.min((Date.now() - playStartedAt) / 1000, playing.durationSec) : 0;

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "20px 16px 48px" }}>
      <h1 style={{ margin: "0 0 6px", fontSize: "1.35rem", color: ACCENT }}>B 站听歌房</h1>
      <p style={{ margin: "0 0 16px", color: "#5c6b7a", fontSize: "0.85rem" }}>
        GLM 当 DJ 帮你选歌，B 站外链播放器播放；听完自动接下一首。做题时想边写边听，把这个页面开在独立窗口：
        <a href="/?initialTab=musicRoom" target="_blank" rel="noreferrer" style={{ color: ACCENT }}>
          新窗口打开听歌房
        </a>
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
            src={`https://player.bilibili.com/player.html?bvid=${playing.bvid}&autoplay=1&high_quality=1&danmaku=0`}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
            allow="autoplay; fullscreen"
            allowFullScreen
            title={playing.title}
          />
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
            onClick={() => {
              clearEndTimer();
              playingRef.current = null;
              setPlaying(null);
              void musicRoomStop();
            }}
            disabled={!playing}
            style={btn(ACCENT, false)}
          >
            停止
          </button>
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
    </div>
  );
}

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
