/** B 站听歌房 + AI 监控室的共享 API 客户端（后端 server/musicRoom.mjs） */

export type MusicRoomSong = {
  bvid: string;
  title: string;
  songName?: string;
  author?: string;
  durationSec: number;
  cover?: string;
  query?: string;
  reason?: string;
  /** local = 本地曲库（U 盘 W:\music）；缺省 = B 站在线视频 */
  source?: "local";
  /** 本地曲库种类：英语 / 国风 / 日语 等 */
  category?: string;
  fileName?: string;
};

export type MusicRoomCandidate = {
  query: string;
  title: string;
  reason: string;
  song: MusicRoomSong;
};

export type MusicRoomEvent = {
  id: string;
  ts: string;
  type:
    | "pick"
    | "song-start"
    | "song-end"
    | "quiz-check"
    | "supervisor"
    | "message-user"
    | "message-ai"
    | "playlist-set"
    | "playlist-add"
    | "playlist-clear";
  [key: string]: unknown;
};

export type MusicRoomState = {
  nowPlaying?: (MusicRoomSong & { chosenBy: string; startedAt: string; client?: "page" | "player" }) | null;
  autoNext?: boolean;
  candidates?: MusicRoomCandidate[] | null;
  playlist?: MusicRoomSong[];
  playlistName?: string;
  updatedAt?: string;
};

export type MusicRoomSnapshot = {
  ok?: boolean;
  message?: string;
  state?: MusicRoomState;
  events?: MusicRoomEvent[];
  recentSongs?: (MusicRoomSong & { ts: string; chosenBy: string })[];
};

/** B 站封面走 chat-proxy 的 /api/proxy 代取：hdslb 会按 Referer 防盗链，localhost 直引返回 403。 */
export function musicRoomCoverSrc(cover?: string): string | undefined {
  const u = String(cover || "").trim();
  if (!u) return undefined;
  if (!/^https?:\/\//i.test(u)) return u;
  return `/api/proxy?u=${encodeURIComponent(u)}`;
}

/** 按天汇总的一首歌：plays=听了几遍，totalSec=累计听了多少秒（中途停止的遍次只计次数） */
export type MusicRoomDailySong = {
  bvid: string;
  title: string;
  songName?: string;
  plays: number;
  totalSec: number;
};

/** 按天汇总的听歌记录（/api/music-room/daily） */
export type MusicRoomDailyDay = {
  date: string; // YYYY-MM-DD（本地时区）
  totalSec: number;
  songs: MusicRoomDailySong[];
};

/** 听歌页每秒广播的实时播放状态（window 事件 music-room:state），浮窗/草稿纸条用 */
export type MusicRoomLiveState = {
  song: Pick<MusicRoomSong, "bvid" | "title" | "songName" | "author" | "durationSec" | "cover"> | null;
  elapsedSec: number;
  paused: boolean;
  autoNext: boolean;
};

/** 从 music-room:state 事件里取实时状态，格式不对返回 null */
export function readLiveState(e: Event): MusicRoomLiveState | null {
  const d = (e as CustomEvent).detail as MusicRoomLiveState | undefined;
  if (!d || typeof d !== "object" || !("song" in d)) return null;
  return d;
}

export async function fetchMusicRoomDaily(days = 14): Promise<{
  ok?: boolean;
  message?: string;
  days?: MusicRoomDailyDay[];
}> {
  const res = await fetch(`/api/music-room/daily?days=${days}`);
  return (await res.json()) as { ok?: boolean; message?: string; days?: MusicRoomDailyDay[] };
}

export async function fetchMusicRoomState(): Promise<MusicRoomSnapshot> {
  const res = await fetch("/api/music-room/state");
  return (await res.json()) as MusicRoomSnapshot;
}

/** POST + 解析 JSON；代理/网络抖动返回空响应时给个能看懂的报错 */
async function postAndParse(url: string, body?: unknown): Promise<Record<string, unknown>> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!text.trim()) return { ok: false, message: "服务没回内容（可能刚重启或网络抖了），稍等重试" };
    return JSON.parse(text) as Record<string, unknown>;
  } catch (e) {
    return { ok: false, message: `请求没走完：${e instanceof Error ? e.message.slice(0, 80) : String(e)}` };
  }
}

export async function musicRoomPick(mode: "single" | "candidates"): Promise<{
  ok?: boolean;
  message?: string;
  mode?: string;
  song?: MusicRoomSong;
  candidates?: MusicRoomCandidate[];
}> {
  return (await postAndParse("/api/music-room/pick", { mode })) as {
    ok?: boolean;
    message?: string;
    mode?: string;
    song?: MusicRoomSong;
    candidates?: MusicRoomCandidate[];
  };
}

export async function musicRoomPlay(song: MusicRoomSong, chosenBy: "ai" | "user" | "manual"): Promise<void> {
  await fetch("/api/music-room/play", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ song, chosenBy, client: "page" }),
  }).catch(() => {});
}

export async function musicRoomEnded(
  bvid: string,
  playedSec: number,
  autoNext: boolean,
): Promise<{ ok?: boolean; message?: string; next?: MusicRoomSong | null }> {
  return (await postAndParse("/api/music-room/ended", { bvid, playedSec, autoNext })) as {
    ok?: boolean;
    message?: string;
    next?: MusicRoomSong | null;
  };
}

export async function musicRoomStop(): Promise<void> {
  await fetch("/api/music-room/stop", { method: "POST" }).catch(() => {});
}

export async function musicRoomSetAutoNext(enabled: boolean): Promise<void> {
  await fetch("/api/music-room/auto-next", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  }).catch(() => {});
}

export async function musicRoomPlaylist(body: {
  action: "set" | "add" | "clear";
  name?: string;
  songs?: MusicRoomSong[];
  play?: boolean;
}): Promise<{ ok?: boolean; message?: string; playlist?: MusicRoomSong[]; playing?: MusicRoomSong | null }> {
  return (await postAndParse("/api/music-room/playlist", body)) as {
    ok?: boolean;
    message?: string;
    playlist?: MusicRoomSong[];
    playing?: MusicRoomSong | null;
  };
}

export async function musicRoomSendMessage(text: string): Promise<{ ok?: boolean; message?: string; reply?: string; model?: string }> {
  const res = await fetch("/api/music-room/message", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  return (await res.json()) as { ok?: boolean; message?: string; reply?: string; model?: string };
}

export async function musicRoomRate(
  bvid: string,
  title: string,
  rating: number,
): Promise<{ ok?: boolean; message?: string }> {
  const res = await fetch("/api/music-room/rate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bvid, title, songName: title, rating }),
  });
  return (await res.json().catch(() => ({ ok: false, message: "评分没送达" }))) as {
    ok?: boolean;
    message?: string;
  };
}

export async function musicRoomSupervisorSay(): Promise<{ ok?: boolean; message?: string; comment?: string; model?: string }> {
  const res = await fetch("/api/music-room/supervisor-say", { method: "POST" });
  return (await res.json()) as { ok?: boolean; message?: string; comment?: string; model?: string };
}

export async function musicRoomBiliSearch(q: string): Promise<{ ok?: boolean; message?: string; list?: MusicRoomSong[] }> {
  const res = await fetch(`/api/music-room/bili-search?q=${encodeURIComponent(q)}`);
  return (await res.json()) as { ok?: boolean; message?: string; list?: MusicRoomSong[] };
}

export type MusicRoomLocalCategory = {
  name: string;
  count: number;
  songs: MusicRoomSong[];
};

export async function fetchMusicRoomLocalLibrary(refresh = false): Promise<{
  ok?: boolean;
  message?: string;
  root?: string;
  count?: number;
  categories?: MusicRoomLocalCategory[];
}> {
  const res = await fetch(`/api/music-room/local-library${refresh ? "?refresh=1" : ""}`);
  return (await res.json()) as {
    ok?: boolean;
    message?: string;
    root?: string;
    count?: number;
    categories?: MusicRoomLocalCategory[];
  };
}

/** 页面外发起的播放命令：POST /api/music-room/cmd 入队（单槽、60s 有效），
 *  MusicRoomPage 约每 1.5s 轮询 GET /api/music-room/cmd 取走执行（取走即清）。
 *  game-buddy AI / skill 的切歌、暂停、指定歌曲播放都走这条道。 */
export type MusicRoomCmdAction = "skip" | "pause" | "resume" | "toggle" | "stop" | "pick" | "play";

export type MusicRoomCmd = {
  action: MusicRoomCmdAction;
  ts: number;
  by?: string;
  song?: MusicRoomSong;
};

export async function postMusicRoomCmd(
  action: MusicRoomCmdAction,
  extra: { song?: MusicRoomSong; by?: string } = {},
): Promise<{ ok?: boolean; message?: string; action?: string }> {
  return (await postAndParse("/api/music-room/cmd", { action, ...extra })) as {
    ok?: boolean;
    message?: string;
    action?: string;
  };
}

/** 取走一条待执行命令（取走即清，防重复执行）；没有返回 cmd:null。
 *  active=false 表示页面只是开着但本地没在播，不参与 consumer 仲裁。 */
export async function fetchMusicRoomCmd(active = true): Promise<{ ok?: boolean; cmd?: MusicRoomCmd | null }> {
  const res = await fetch(`/api/music-room/cmd?active=${active ? "1" : "0"}`);
  return (await res.json()) as { ok?: boolean; cmd?: MusicRoomCmd | null };
}

/** B 站视频的 <video> 直链（服务端解析，跨域 iframe 播不了才走这条路） */
export async function musicRoomStream(bvid: string): Promise<{
  ok?: boolean;
  message?: string;
  url?: string;
  durationSec?: number;
  quality?: string;
}> {
  const res = await fetch(`/api/music-room/stream?bvid=${encodeURIComponent(bvid)}`);
  return (await res.json()) as {
    ok?: boolean;
    message?: string;
    url?: string;
    durationSec?: number;
    quality?: string;
  };
}

/** mm:ss 显示 */
export function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** 事件时间的 HH:MM */
export function eventTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 事件日期标签（今天 / 昨天 / MM-DD） */
export function eventDay(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  const key = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  if (key(d) === key(today)) return "今天";
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (key(d) === key(yesterday)) return "昨天";
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
