import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  eventTime,
  fetchMusicRoomCmd,
  fetchMusicRoomState,
  fmtDuration,
  musicRoomBiliSearch,
  musicRoomCoverSrc,
  musicRoomEnded,
  musicRoomPick,
  musicRoomPlay,
  musicRoomPlaylist,
  musicRoomRate,
  musicRoomSendMessage,
  musicRoomSetAutoNext,
  musicRoomStop,
  musicRoomStream,
  type MusicRoomCandidate,
  type MusicRoomEvent,
  type MusicRoomSnapshot,
  type MusicRoomSong,
} from "./musicRoomApi";

const ACCENT = "#fb7299"; // B 站粉
const VOLUME_STORAGE_KEY = "musicRoomVolume";
const RECENT_COLLAPSED_COUNT = 5;

/** 歌放完后的右下角弹窗状态机 */
type NextPopup =
  | { phase: "pick-single" }
  | { phase: "pick-candidates" }
  | { phase: "single"; song: MusicRoomSong }
  | { phase: "candidates"; candidates: MusicRoomCandidate[] }
  | { phase: "error"; message: string };

/** 点中候选列表中间一首时，剩余歌按“后面的先接、前面的最后补回”的顺序排队；
 *  这样整组候选都能按列表播完，又不会漏掉排在前面的歌。 */
function candidateQueueOrder(candidates: MusicRoomCandidate[], selectedBvid: string): MusicRoomSong[] {
  const idx = candidates.findIndex((c) => c.song.bvid === selectedBvid);
  const rest = idx < 0
    ? candidates.filter((c) => c.song.bvid !== selectedBvid)
    : [...candidates.slice(idx + 1), ...candidates.slice(0, idx)];
  const seen = new Set([selectedBvid]);
  return rest
    .map((c) => c.song)
    .filter((song) => {
      if (!song?.bvid || seen.has(song.bvid)) return false;
      seen.add(song.bvid);
      return true;
    });
}

function shuffleSongs<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function onlineSong(category: string, artist: string, songName: string, bvid: string, durationSec: number): MusicRoomSong {
  return {
    bvid,
    title: `${artist} - ${songName}`,
    songName,
    author: artist,
    durationSec,
    category,
    query: `${artist} ${songName}`,
  };
}

const ONLINE_LIBRARY: { name: string; count: number; songs: MusicRoomSong[] }[] = [
  {
    name: "英语",
    count: 10,
    songs: [
      onlineSong("英语", "Ella Langley", "Choosin' Texas", "BV1fY1JznEcG", 236),
      onlineSong("英语", "Stella Lefty", "Boston", "BV1xpYT6jEYm", 171),
      onlineSong("英语", "Tame Impala JENNIE", "Dracula", "BV1VHFpzqE3W", 210),
      onlineSong("英语", "Tate McRae", "Housewife", "BV11UHK6JEVC", 213),
      onlineSong("英语", "Olivia Rodrigo", "stupid song", "BV1tKEy6QE1L", 217),
      onlineSong("英语", "ADELA", "Nicole Kidman", "BV1dnpk6MELb", 183),
      onlineSong("英语", "Ashe", "Stop The Wedding", "BV1Wfn46gErR", 200),
      onlineSong("英语", "Taylor Swift", "Patient Zero", "BV15Daq61ExY", 349),
      onlineSong("英语", "Ariana Grande", "hate that i made you love me", "BV1diVf6fEvX", 301),
      onlineSong("英语", "Koe Wetzel Ella Langley", "Jaded", "BV1Nq4h6YELY", 186),
    ],
  },
  {
    name: "国风",
    count: 10,
    songs: [
      onlineSong("国风", "蒲熠星", "月下签", "BV1hgxz6FE3Y", 204),
      onlineSong("国风", "刘宇", "沙痕", "BV1nt1JzREWz", 224),
      onlineSong("国风", "浅影阿", "牡丹亭", "BV12peP6kEJV", 181),
      onlineSong("国风", "唐伯虎Annie", "借雨叙平生", "BV11PsV65ETt", 204),
      onlineSong("国风", "王菲", "主角", "BV1qgRhBEEFs", 300),
      onlineSong("国风", "邹沛沛", "游梦", "BV1i7xK6LEkM", 257),
      onlineSong("国风", "黄龄", "水为媒", "BV1srWA6LEFG", 264),
      onlineSong("国风", "周深", "月亮桥", "BV1Vxeq6SEkp", 256),
      onlineSong("国风", "谭维维", "以我之见", "BV1PKWj62EdJ", 261),
      onlineSong("国风", "张靓颖", "心湖", "BV1uGWf6kE8o", 278),
    ],
  },
  {
    name: "日语",
    count: 10,
    songs: [
      onlineSong("日语", "JO1", "IGNITE", "BV1ZAnd6gEc8", 215),
      onlineSong("日语", "Ayumu Imazu", "結び", "BV1Wap16tEaC", 228),
      onlineSong("日语", "Vaundy", "しわあわせ", "BV1oLNczfEqD", 339),
      onlineSong("日语", "桑田佳祐", "神々の襷", "BV1nc1xzqEwq", 283),
      onlineSong("日语", "M!LK", "ザッツ 超常", "BV1AinZ64EyS", 208),
      onlineSong("日语", "Eve", "AIYOU", "BV1mFam68EWm", 165),
      onlineSong("日语", "米津玄師", "烏 Raven", "BV1A3gV6zEir", 249),
      onlineSong("日语", "YOASOBI", "KILLA", "BV1mGW16NEmb", 185),
      onlineSong("日语", "Ado", "Shinka", "BV19B17zuEkM", 207),
      onlineSong("日语", "僕が見たかった青空", "僕は味方だ", "BV1San86sESy", 230),
    ],
  },
];

/** B 站听歌房：GLM 选歌、直链 <video> 播放、听完自动接下一首，附留言板 */
export default function MusicRoomPage() {
  const [snapshot, setSnapshot] = useState<MusicRoomSnapshot | null>(null);
  const [playing, setPlaying] = useState<MusicRoomSong | null>(null);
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
  // 最近在听默认只放几行，点「更多在听」再展开完整列表
  const [showAllRecent, setShowAllRecent] = useState(false);
  // 在线 30 首分组歌单：整组播放时洗进服务端持久列表，页面关了也能连播
  const [localBusy, setLocalBusy] = useState("");

  async function rate(stars: number) {
    const song = playingRef.current;
    if (!song) return;
    setRated(stars);
    const res = await musicRoomRate(song.bvid, song.songName || song.title, stars).catch(() => null);
    if (res && !res.ok) setError(res.message || "评分没存上");
  }

  const playingRef = useRef<MusicRoomSong | null>(null);
  const autoNextRef = useRef(false);
  const resumedRef = useRef(false);

  /** <video> 直链播放器：音量/暂停/进度/播完判定全部直接控制元素（跨域 iframe 时代控制不了） */
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [stream, setStream] = useState<{ bvid: string; url: string } | null>(null);
  const [streamBusy, setStreamBusy] = useState(false);
  /** 自动播放被浏览器拦下时降级成了静音播放，等用户点一下恢复有声 */
  const [playBlocked, setPlayBlocked] = useState(false);
  const [paused, setPausedUi] = useState(false);
  /** 续播要 seek 到的位置（秒），onLoadedMetadata 时应用 */
  const pendingSeekRef = useRef<number | null>(null);

  // 音量：直接设 video.volume（0~1），localStorage 记忆，浮窗/听歌页共用同一份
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

  function changeVolume(v: number) {
    const clamped = Math.min(1, Math.max(0, v));
    volumeRef.current = clamped;
    setVolumeState(clamped);
    try {
      window.localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      /* 写不进就算了 */
    }
    const el = videoRef.current;
    if (el) {
      // 之前因自动播放被拦降级成静音的话，动音量=想听，顺手解除静音
      if (el.muted) {
        el.muted = false;
        setPlayBlocked(false);
      }
      el.volume = clamped;
    }
  }

  // 歌放完的右下角弹窗（portal 到 body：听歌页隐藏时也能弹）
  const [popup, setPopup] = useState<NextPopup | null>(null);
  const popupRef = useRef<NextPopup | null>(null);
  const pickSessionRef = useRef(0);
  /** 「让 AI 选一首」进行中：挡掉命令通道/连点造成的并发挑歌（会话号只能保最后一个，重复调用纯属浪费 GLM） */
  const pickInFlightRef = useRef(false);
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

  /** 向全页面广播实时播放状态（music-room:state），浮窗/草稿纸音乐条靠它显示进度 */
  const broadcastLive = useCallback(() => {
    const song = playingRef.current;
    const el = videoRef.current;
    const elapsedSec = song ? Math.min(el?.currentTime ?? 0, song.durationSec) : 0;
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
            paused: el?.paused ?? false,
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

  /** 播放失败兜底：自动播放被浏览器拦时降级静音播 + 出「点一下开声音」提示 */
  async function attemptPlay(unmute = false) {
    const el = videoRef.current;
    if (!el || !playingRef.current) return;
    if (unmute) {
      el.muted = false;
      el.volume = volumeRef.current;
    }
    try {
      await el.play();
      setPlayBlocked(false);
    } catch {
      if (!el.muted) {
        el.muted = true;
        try {
          await el.play();
          setPlayBlocked(true);
        } catch {
          /* 彻底播不了：等用户点画面重试 */
        }
      }
    }
  }

  // 直链解析唯一入口：playing 一变就对不上缓存就解析（换歌 / 热更新丢状态后都能自愈）
  useEffect(() => {
    if (!playing) return;
    if (stream && stream.bvid === playing.bvid) return;
    let alive = true;
    setStreamBusy(true);
    void (async () => {
      try {
        const res = await musicRoomStream(playing.bvid);
        if (!alive) return;
        if (!res.ok || !res.url) throw new Error(res.message || "解析直链失败");
        if (res.durationSec && Math.abs(res.durationSec - playing.durationSec) > 3) {
          // 分段视频只播第一段：时长按第一段算，进度和「听完」判定才对得上
          const fixed = { ...playing, durationSec: res.durationSec };
          playingRef.current = fixed;
          setPlaying(fixed);
        }
        setStream({ bvid: playing.bvid, url: res.url });
      } catch (e) {
        if (!alive) return;
        playingRef.current = null;
        setPlaying(null);
        setStream(null);
        setError(`直链解析失败：${e instanceof Error ? e.message : String(e)}`);
        void musicRoomStop();
      } finally {
        if (alive) setStreamBusy(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [playing, stream]);

  /** 听完一首（或手动切歌）：
   *  - 开了自动连播：AI 直接接下一首（右下角弹通知，可换一首/停止）
   *  - 没开：右下角弹窗让 AI 挑几首候选，点一首再播 */
  const handleSongEnded = useCallback(
    async (manual = false) => {
      const song = playingRef.current;
      videoRef.current?.pause();
      playingRef.current = null;
      setPlaying(null);
      setStream(null);
      setPausedUi(false);
      if (!song) return;
      const playedSec = manual
        ? Math.round(videoRef.current?.currentTime || song.durationSec)
        : Math.round(videoRef.current?.duration || song.durationSec);
      const session = ++pickSessionRef.current;
      updatePopup({ phase: autoNextRef.current ? "pick-single" : "pick-candidates" });
      try {
        const endRes = await musicRoomEnded(song.bvid, playedSec, autoNextRef.current);
        if (session !== pickSessionRef.current) return;
        if (endRes.next) {
          // 服务器排的播放列表优先；没有列表时 autoNext 才会返回 GLM 选的歌
          startPlay(endRes.next, "ai");
          updatePopup({ phase: "single", song: endRes.next });
          schedulePopupDismiss();
        } else if (autoNextRef.current) {
          updatePopup({ phase: "error", message: endRes.message || "自动接歌失败" });
        } else {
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
    [refresh],
  );

  const handleSongEndedRef = useRef(handleSongEnded);
  useEffect(() => {
    handleSongEndedRef.current = handleSongEnded;
  }, [handleSongEnded]);

  const startPlay = useCallback(
    (song: MusicRoomSong, chosenBy: "ai" | "user" | "manual", startedAtMs = Date.now()) => {
      playingRef.current = song;
      setPlaying(song);
      setCandidates(null);
      setError("");
      setPausedUi(false);
      setPlayBlocked(false);
      setRated(null);
      // 续播：按服务器记的开始时间 seek 到进度处（<video> 能拖，不用再从头放）；新歌 elapsed≈0 不触发
      const elapsed = Math.max(0, (Date.now() - startedAtMs) / 1000);
      pendingSeekRef.current = elapsed > 3 && elapsed < song.durationSec - 5 ? elapsed : null;
      // 新歌开播，作废进行中的挑歌会话并收起弹窗（autoNext 流程会在 startPlay 之后重新弹通知）
      pickSessionRef.current += 1;
      updatePopup(null);
      if (stream && stream.bvid === song.bvid && videoRef.current) {
        // 重复点同一首（直链还在）：进度归零重播，别卡在 ended 状态
        videoRef.current.currentTime = 0;
        void attemptPlay();
      }
      void musicRoomPlay(song, chosenBy);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stream],
  );

  /** 把无头播放器正在放的歌接管到当前浏览器页面（按服务器开始时间续播） */
  function takeOverServerPlayback() {
    const np = snapshot?.state?.nowPlaying;
    if (!np) return;
    const startedAtMs = Date.parse(np.startedAt);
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
        source: np.source,
        category: np.category,
        fileName: np.fileName,
      },
      (np.chosenBy as "ai" | "user" | "manual") || "manual",
      Number.isFinite(startedAtMs) ? startedAtMs : Date.now(),
    );
  }

  /** 点 AI 候选卡：先开播点中的那首，其余候选追加进持久播放列表。
   *  列表追加完成后再 startPlay，避免 /play 与 /playlist 并发写 state.json 互相覆盖。 */
  async function playCandidateWithList(choice: MusicRoomCandidate, list: MusicRoomCandidate[]) {
    let playlistMessage = "";
    try {
      const fresh = await fetchMusicRoomState().catch(() => null);
      const existing = fresh?.state?.playlist ?? snapshot?.state?.playlist ?? [];
      const seen = new Set(existing.map((s) => s.bvid));
      const nowPlayingBvid = fresh?.state?.nowPlaying?.bvid;
      if (nowPlayingBvid) seen.add(nowPlayingBvid);
      const songs = candidateQueueOrder(list, choice.song.bvid).filter((song) => !seen.has(song.bvid));
      if (songs.length) {
        const res = await musicRoomPlaylist({
          action: "add",
          name: existing.length ? undefined : "GLM 候选歌单",
          songs,
        });
        if (!res.ok) playlistMessage = res.message || "候选歌单进播放列表失败";
      }
    } catch (e) {
      playlistMessage = `候选歌单进播放列表失败：${e instanceof Error ? e.message : String(e)}`;
    }
    if (playlistMessage) setError(playlistMessage);
    startPlay(choice.song, "user");
    void refresh();
  }

  /** 本地曲库整组播放：第一首立即播，剩余按顺序/随机后的顺序写入服务端待播列表。
   *  不依赖 autoNext——服务器看到列表非空就会一直接歌，页面关了无头播放器也接着放。 */
  async function playLocalQueue(songs: MusicRoomSong[], name: string, shuffle = false) {
    if (!songs.length || localBusy) return;
    const key = `${name}${shuffle ? "-shuffle" : ""}`;
    setLocalBusy(key);
    setError("");
    try {
      const ordered = shuffle ? shuffleSongs(songs) : songs;
      const [first, ...rest] = ordered;
      if (!first) throw new Error("这一组没有歌");
      const res = rest.length
        ? await musicRoomPlaylist({ action: "set", name, songs: rest })
        : await musicRoomPlaylist({ action: "clear" });
      if (!res.ok) throw new Error(res.message || "本地歌单进播放列表失败");
      startPlay(first, "user");
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLocalBusy("");
    }
  }

  /** 暂停/继续：直接控制 <video>；真正的暂停状态以元素 pause/play 事件回填 UI */
  const setPaused = useCallback((next: boolean) => {
    const el = videoRef.current;
    if (!el) return;
    if (next) {
      el.pause();
    } else {
      void attemptPlay();
    }
  }, []);

  // 草稿纸等页面发来的暂停/继续
  useEffect(() => {
    const onToggle = () => setPaused(!videoRef.current?.paused);
    window.addEventListener("music-room:toggle-pause", onToggle);
    return () => window.removeEventListener("music-room:toggle-pause", onToggle);
  }, [setPaused]);

  // 任何页面发来的「停止」+ 命令通道的 stop：停播放 + 作废进行中的自动选歌 + 清服务器状态
  const stopPlayback = useCallback(() => {
    pickSessionRef.current += 1;
    videoRef.current?.pause();
    playingRef.current = null;
    setPlaying(null);
    setStream(null);
    setResumeOffer(null);
    updatePopup(null);
    void musicRoomStop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const onStop = () => stopPlayback();
    window.addEventListener("music-room:stop", onStop);
    return () => window.removeEventListener("music-room:stop", onStop);
  }, [stopPlayback]);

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
      // client=player 说明歌在无头后台播放器手里：不进「上次在听」分支，
      // 让页面显示「后台正在放 / 在这页接着播」，也不给「算了」误停后台的入口。
      if (np.client !== "player" && elapsedSec < np.durationSec + 90) {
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
            source: np.source,
            category: np.category,
            fileName: np.fileName,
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
      if (popupDismissTimerRef.current != null) window.clearTimeout(popupDismissTimerRef.current);
    };
  }, [refresh, broadcastLive]);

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

  // 页面外命令通道（game-buddy AI / skill 的切歌、暂停、指定放歌）：
  // POST /api/music-room/cmd 入队，这里约每 1.5s 轮询取走执行（取走即清，防重复执行）
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const phase = popupRef.current?.phase;
        const pageActive = Boolean(
          playingRef.current || phase === "pick-single" || phase === "pick-candidates",
        );
        const res = await fetchMusicRoomCmd(pageActive);
        const cmd = res?.cmd;
        if (!alive || !cmd) return;
        if (cmd.action === "skip") {
          void handleSongEndedRef.current(true);
        } else if (cmd.action === "stop") {
          stopPlayback();
        } else if (cmd.action === "toggle") {
          setPaused(!videoRef.current?.paused);
        } else if (cmd.action === "pause") {
          setPaused(true);
        } else if (cmd.action === "resume") {
          setPaused(false);
        } else if (cmd.action === "pick") {
          runPickGuardedRef.current();
        } else if (cmd.action === "play" && cmd.song) {
          startPlay(cmd.song, "ai");
        }
      } catch {
        /* 听歌服务没起就下一轮再试 */
      }
    };
    const timer = window.setInterval(() => void poll(), 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setPaused, stopPlayback, startPlay]);

  // 直链就位：主动播一次（autoPlay 属性之外的双保险），被浏览器拦时降级静音并出提示
  useEffect(() => {
    if (stream && playing && stream.bvid === playing.bvid) void attemptPlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream]);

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

  /** 命令通道的 pick 入口：进行中再来一条直接丢（会话号保最后一个，重复调用只是浪费一次 GLM） */
  const runPickGuarded = () => {
    if (pickInFlightRef.current) return;
    pickInFlightRef.current = true;
    void directPickAndPlay().finally(() => {
      pickInFlightRef.current = false;
    });
  };
  const runPickGuardedRef = useRef(runPickGuarded);
  useEffect(() => {
    runPickGuardedRef.current = runPickGuarded;
  });

  /** 收起弹窗：同时作废进行中的挑歌会话（不想让 AI 接歌了） */
  function closePopup() {
    pickSessionRef.current += 1;
    updatePopup(null);
  }

  /** 停止播放并收起弹窗 */
  function stopFromPopup() {
    pickSessionRef.current += 1;
    videoRef.current?.pause();
    playingRef.current = null;
    setPlaying(null);
    setStream(null);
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

  async function clearPlaylist() {
    setSnapshot((s) => (s ? { ...s, state: { ...s.state, playlist: [] } } : s));
    const res = await musicRoomPlaylist({ action: "clear" });
    if (!res.ok) setError(res.message || "清空播放列表失败");
    void refresh();
  }

  const events = snapshot?.events ?? [];
  const latestSupervisor = events.find(
    (e) => e.type === "supervisor" && Date.now() - Date.parse(e.ts) < 45 * 60_000,
  );
  const messages = events.filter(
    (e) => e.type === "message-user" || e.type === "message-ai",
  ) as (MusicRoomEvent & { text: string })[];
  const recentSongs = snapshot?.recentSongs ?? [];
  const visibleRecentSongs = showAllRecent ? recentSongs : recentSongs.slice(0, RECENT_COLLAPSED_COUNT);
  const hiddenRecentCount = Math.max(0, recentSongs.length - RECENT_COLLAPSED_COUNT);
  const playlist = snapshot?.state?.playlist ?? [];
  const serverNowPlaying = snapshot?.state?.nowPlaying ?? null;
  const allOnlineSongs = ONLINE_LIBRARY.flatMap((c) => c.songs);
  const onlineSongCount = allOnlineSongs.length;
  // 进度直接来自 <video> 的 currentTime，每秒 tick 重渲染时读取
  const elapsedSec = playing ? Math.min(videoRef.current?.currentTime ?? 0, playing.durationSec) : 0;

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "20px 16px 48px" }}>
      <h1 style={{ margin: "0 0 6px", fontSize: "1.35rem", color: ACCENT }}>听歌房</h1>
      <p style={{ margin: "0 0 16px", color: "#5c6b7a", fontSize: "0.85rem" }}>
        GLM 当 DJ 帮你选 B 站歌，30 首在线新歌按英语/国风/日语分组连播；听完自动接下一首。切到别的页面音乐照常播，做完回来歌还在。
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
          {stream && stream.bvid === playing.bvid ? (
            <video
              ref={videoRef}
              src={stream.url}
              poster={musicRoomCoverSrc(playing.cover)}
              autoPlay
              playsInline
              preload="auto"
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
              onLoadedMetadata={() => {
                const el = videoRef.current;
                if (!el) return;
                el.volume = volumeRef.current;
                if (pendingSeekRef.current != null) {
                  try {
                    el.currentTime = pendingSeekRef.current;
                  } catch {
                    /* seek 失败就从头播 */
                  }
                  pendingSeekRef.current = null;
                }
              }}
              onPlay={() => {
                setPausedUi(false);
                setPlayBlocked(false);
              }}
              onPause={() => setPausedUi(true)}
              onEnded={() => void handleSongEndedRef.current(false)}
              onClick={() => setPaused(!videoRef.current?.paused)}
              title="点一下暂停 / 继续"
            />
          ) : (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#c9a7b5",
                fontSize: "0.95rem",
              }}
            >
              {streamBusy ? (playing.source === "local" ? "正在读取本地音频…" : "正在解析 B 站直链…") : "音频还没就位…"}
            </div>
          )}
          {playBlocked ? (
            <button
              type="button"
              onClick={() => void attemptPlay(true)}
              style={{
                position: "absolute",
                inset: "auto 0 0 0",
                margin: "0 auto 14px",
                width: "fit-content",
                padding: "8px 16px",
                borderRadius: 999,
                border: "none",
                background: "rgba(0,0,0,0.72)",
                color: "#fff",
                font: "inherit",
                fontSize: "0.85rem",
                cursor: "pointer",
              }}
            >
              🔇 浏览器拦了自动播放，点这里开声音
            </button>
          ) : null}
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
          {serverNowPlaying ? (
            <>
              <div style={{ color: "#3c4658", fontWeight: 650 }}>
                后台正在放《{serverNowPlaying.songName || serverNowPlaying.title}》
              </div>
              <div style={{ marginTop: 6, fontSize: "0.85rem" }}>
                浏览器这页只是还没接管，打开/最小化都不会打断后台播放。
              </div>
              <button
                type="button"
                onClick={takeOverServerPlayback}
                style={{ ...btn(ACCENT, true), marginTop: 12 }}
              >
                ▶ 在这页接着播
              </button>
            </>
          ) : (
            "还没在听。让 GLM 选一首？"
          )}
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
            {playing
              ? playing.songName || playing.title
              : serverNowPlaying
                ? `后台在放：${serverNowPlaying.songName || serverNowPlaying.title}`
                : "空闲中"}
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
          {playing && playing.source !== "local" ? (
            <a
              href={`https://www.bilibili.com/video/${playing.bvid}`}
              target="_blank"
              rel="noreferrer"
              style={{ color: ACCENT, fontSize: "0.8rem" }}
            >
              B 站原页 ↗
            </a>
          ) : null}
          {playing?.source === "local" ? (
            <span style={{ color: "#8a94a4", fontSize: "0.8rem" }}>本地 · {playing.category || "U盘"}</span>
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
            onClick={() => setPaused(!videoRef.current?.paused)}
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
              title="播放音量（和浮窗同一份记忆）"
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

      {/* 待播列表：服务端持久保存，页面关着无头播放器也会按这个顺序接歌 */}
      {playlist.length ? (
        <div
          style={{
            background: "#fff",
            border: "1px solid #e8d3dd",
            borderRadius: 14,
            padding: "12px 16px",
            marginTop: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <span style={{ fontWeight: 650, color: "#3c4658" }}>
              接下来播放{snapshot?.state?.playlistName ? ` · ${snapshot.state.playlistName}` : ""}
            </span>
            <span style={{ color: "#8a94a4", fontSize: "0.8rem" }}>{playlist.length} 首</span>
            <span style={{ flex: 1 }} />
            <button type="button" onClick={() => void clearPlaylist()} style={{ ...btn(ACCENT, false), padding: "4px 10px", fontSize: "0.78rem" }}>
              清空列表
            </button>
          </div>
          <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {playlist.slice(0, 12).map((s, i) => (
              <li
                key={`${s.bvid}-${i}`}
                style={{
                  display: "flex",
                  gap: 8,
                  alignItems: "center",
                  padding: "6px 0",
                  borderTop: i ? "1px solid #f4e7ed" : "none",
                  color: "#2f3a4a",
                  fontSize: "0.86rem",
                }}
              >
                <span style={{ color: ACCENT, width: 22, textAlign: "right" }}>{i + 1}.</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {s.songName || s.title}
                </span>
                <span style={{ color: "#8a94a4", fontSize: "0.78rem", flexShrink: 0 }}>
                  {fmtDuration(s.durationSec)}{s.author ? ` · ${s.author}` : ""}
                </span>
              </li>
            ))}
          </ol>
          {playlist.length > 12 ? (
            <div style={{ color: "#8a94a4", fontSize: "0.78rem", marginTop: 4 }}>还有 {playlist.length - 12} 首没展开</div>
          ) : null}
        </div>
      ) : null}

      {/* 在线 30 首：不依赖 U 盘，按种类分组；跨种类随机会洗成一份服务端待播列表 */}
      <div
        style={{
          background: "#fff",
          border: "1px solid #e8d3dd",
          borderRadius: 14,
          padding: "12px 16px",
          marginTop: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <span style={{ fontWeight: 650, color: "#3c4658" }}>30首新歌（在线）</span>
          <span style={{ color: "#8a94a4", fontSize: "0.8rem" }}>
            {onlineSongCount} 首 · {ONLINE_LIBRARY.length} 类 · B站在线播放
          </span>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            onClick={() => void playLocalQueue(allOnlineSongs, "在线跨种类随机", true)}
            disabled={Boolean(localBusy)}
            style={{ ...btn(ACCENT, true), padding: "5px 12px", fontSize: "0.8rem" }}
            title="把英语/国风/日语全部洗在一起随机连播"
          >
            {localBusy === "在线跨种类随机-shuffle" ? "洗牌中…" : "跨种类随机播放"}
          </button>
          <button
            type="button"
            onClick={() => void playLocalQueue(allOnlineSongs, "在线全部歌曲", false)}
            disabled={Boolean(localBusy)}
            style={{ ...btn(ACCENT, false), padding: "5px 12px", fontSize: "0.8rem" }}
          >
            全部顺序播放
          </button>
        </div>
        {ONLINE_LIBRARY.map((cat) => (
          <details
            key={cat.name}
            open
            style={{ borderTop: "1px solid #f4e7ed", padding: "8px 0 4px" }}
          >
            <summary style={{ cursor: "pointer", listStylePosition: "inside", color: "#3c4658", fontWeight: 620 }}>
              {cat.name} <span style={{ color: "#8a94a4", fontWeight: 400, fontSize: "0.78rem" }}>{cat.count} 首</span>
            </summary>
            <div style={{ display: "flex", gap: 8, margin: "8px 0 4px", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => void playLocalQueue(cat.songs, `在线${cat.name}`, false)}
                disabled={Boolean(localBusy)}
                style={{ ...btn(ACCENT, false), padding: "3px 10px", fontSize: "0.76rem" }}
              >
                顺序播放本类
              </button>
              <button
                type="button"
                onClick={() => void playLocalQueue(cat.songs, `在线${cat.name}随机`, true)}
                disabled={Boolean(localBusy)}
                style={{ ...btn(ACCENT, false), padding: "3px 10px", fontSize: "0.76rem" }}
              >
                随机播放本类
              </button>
            </div>
            <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {cat.songs.map((s, i) => (
                <li key={s.bvid} style={{ borderTop: i ? "1px solid #f8edf2" : "none" }}>
                  <button
                    type="button"
                    onClick={() => startPlay(s, "user")}
                    title={`${s.author || ""} ${s.fileName || ""}`.trim() || s.title}
                    style={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "6px 2px",
                      border: "none",
                      background: "transparent",
                      color: playing?.bvid === s.bvid ? ACCENT : "#2f3a4a",
                      font: "inherit",
                      fontSize: "0.84rem",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span style={{ color: "#b2a0aa", width: 22, textAlign: "right", flexShrink: 0 }}>{i + 1}.</span>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {s.songName || s.title}
                    </span>
                    <span style={{ color: "#8a94a4", fontSize: "0.76rem", flexShrink: 0 }}>
                      {fmtDuration(s.durationSec)}{s.author ? ` · ${s.author}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </details>
        ))}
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
            GLM 的候选歌单（点一张卡开始听，其余进列表）
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 10 }}>
            {candidates.map((c) => (
              <button
                key={c.song.bvid}
                type="button"
                onClick={() => void playCandidateWithList(c, candidates)}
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
                    src={musicRoomCoverSrc(c.song.cover)}
                    alt=""
                    style={{ width: 112, height: 63, objectFit: "cover", borderRadius: 8, flexShrink: 0 }}
                    loading="lazy"
                    referrerPolicy="no-referrer"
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
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => void playCandidateWithList(candidates[0], candidates)}
              style={btn(ACCENT, true)}
            >
              按列表从第一首放
            </button>
            <button type="button" onClick={() => setCandidates(null)} style={btn(ACCENT, false)}>
              收起候选
            </button>
          </div>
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
            {visibleRecentSongs.map((s) => (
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
          {hiddenRecentCount ? (
            <button
              type="button"
              onClick={() => setShowAllRecent((v) => !v)}
              style={{ ...btn(ACCENT, false), marginTop: 4, fontSize: "0.82rem", padding: "6px 12px" }}
            >
              {showAllRecent ? "收起在听" : `更多在听（还有 ${hiddenRecentCount} 首）`}
            </button>
          ) : null}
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
                  <p style={{ ...popupMuted, marginBottom: 6 }}>AI 挑了几首，点一首开始；其余会进播放列表：</p>
                  {popup.candidates.map((c) => (
                    <button
                      key={c.song.bvid}
                      type="button"
                      onClick={() => void playCandidateWithList(c, popup.candidates)}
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
