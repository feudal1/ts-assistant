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
  type: "pick" | "song-start" | "song-end" | "quiz-check" | "supervisor" | "message-user" | "message-ai";
  [key: string]: unknown;
};

export type MusicRoomState = {
  nowPlaying?: (MusicRoomSong & { chosenBy: string; startedAt: string }) | null;
  autoNext?: boolean;
  candidates?: MusicRoomCandidate[] | null;
  updatedAt?: string;
};

export type MusicRoomSnapshot = {
  ok?: boolean;
  message?: string;
  state?: MusicRoomState;
  events?: MusicRoomEvent[];
  recentSongs?: (MusicRoomSong & { ts: string; chosenBy: string })[];
};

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
    body: JSON.stringify({ song, chosenBy }),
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
  rating: "up" | "down",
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
