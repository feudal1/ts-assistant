/**
 * 老滚5随从页的浏览器端接口：全走 chat-proxy 的 /api/skyrim/*（经 Vite 代理）。
 * 截图与对话记录读取都在 chat-proxy 所在机器上完成，页面只负责触发与展示。
 */

export type SkyrimProcessStatus = {
  skyrim: boolean;
  skyrimSE: boolean;
  mantella: boolean;
};

export type SkyrimStatus = {
  platform: string;
  ffmpeg: { path: string; found: boolean };
  processes: SkyrimProcessStatus;
  bridge: { port: number; up: boolean };
  mantellaHttp: { port: number; up: boolean; status: number; ms: number; error?: string };
  shots: { dir: string; count: number };
  conversations: { root: string; exists: boolean; characterCount: number };
  autoCapture: { enabled: boolean; intervalSec: number; nextCaptureAt: number };
  busy: boolean;
  captureCount: number;
  lastCapture: { name: string; ts: number; size: number; mode: string; note: string } | null;
  lastCaptureAt: number;
  lastError: string;
  dataDir: string;
};

export type SkyrimShot = { name: string; ts: number; size: number };

export type SkyrimLiveEvent = {
  ts: number;
  type: "player" | "npc";
  speaker?: string;
  text: string;
  narration?: boolean;
};

/** 实时对话（4999 镜像代理截取的流量，对话进行中即有） */
export async function skyrimLive(): Promise<{ success: boolean; events: SkyrimLiveEvent[] }> {
  const res = await fetch(`/api/skyrim/live`, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as { success: boolean; events: SkyrimLiveEvent[] };
}

/** 把文字送进游戏内对话（聚焦天际 → H 菜单 → 粘贴 → 回车） */
export async function skyrimSend(text: string): Promise<{ success: boolean; message: string }> {
  const res = await fetch(`/api/skyrim/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  return (await res.json()) as { success: boolean; message: string };
}

/** 结束当前对话（切 NPC 前干净收尾） */
export async function skyrimEnd(): Promise<{ success: boolean; message: string }> {
  const res = await fetch(`/api/skyrim/end`, { method: "POST" });
  return (await res.json()) as { success: boolean; message: string };
}

/** Mantella 运行日志尾部（logging.log） */
export async function skyrimMantellaLog(): Promise<{ success: boolean; lines: string[]; message?: string }> {
  const res = await fetch(`/api/skyrim/mantella-log`, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as { success: boolean; lines: string[]; message?: string };
}

export type SkyrimShotUrlOptions = { maxAgeMs?: number };

/** 截图回看地址（chat-proxy 直接回 JPEG） */
export function skyrimShotUrl(name: string): string {
  return `/api/skyrim/shot?name=${encodeURIComponent(name)}`;
}

export type SkyrimCharacter = {
  key: string;
  name: string;
  worldId: string;
  file: string;
  segments: number;
  msgCount: number;
  lastTs: number;
};

export type SkyrimConversationList = {
  root: string;
  exists: boolean;
  characters: SkyrimCharacter[];
};

/** 一条消息：Mantella 存的是 OpenAI 格式 {role, content}；旁白带 *星号*，多 NPC 行首带「名字:」 */
export type SkyrimMessage = { role: "user" | "assistant"; content: string };

export type SkyrimConversationRead = {
  key: string;
  worldId: string;
  name: string;
  segments: SkyrimMessage[][];
  total: number;
  lastTs: number;
};

export type SkyrimCaptureResult = {
  success: boolean;
  message: string;
  shot?: { name: string; ts: number; size: number; mode: string; note: string };
};

async function skyrimPost<T>(route: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`/api/skyrim/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
}

export async function skyrimStatus(): Promise<SkyrimStatus> {
  const res = await fetch("/api/skyrim/status", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as SkyrimStatus;
}

export async function skyrimCapture(): Promise<SkyrimCaptureResult> {
  return skyrimPost("capture");
}

export async function skyrimSetAuto(next: {
  enabled?: boolean;
  intervalSec?: number;
}): Promise<{ success: boolean; message?: string; autoCapture?: { enabled: boolean; intervalSec: number; nextCaptureAt: number } }> {
  return skyrimPost("auto", next);
}

export async function skyrimShots(limit = 200): Promise<{ dir: string; shots: SkyrimShot[] }> {
  const res = await fetch(`/api/skyrim/shots?limit=${limit}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as { dir: string; shots: SkyrimShot[] };
}

export async function skyrimDeleteShot(name: string): Promise<{ success: boolean; message?: string }> {
  return skyrimPost("shot-delete", { name });
}

export async function skyrimConversations(): Promise<SkyrimConversationList> {
  const res = await fetch("/api/skyrim/conversations", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as SkyrimConversationList;
}

export async function skyrimReadConversation(key: string): Promise<SkyrimConversationRead> {
  const res = await fetch(`/api/skyrim/conversations/read?key=${encodeURIComponent(key)}`, { cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as SkyrimConversationRead;
}
