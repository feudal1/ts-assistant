/**
 * 监督代理的浏览器端接口：全走 chat-proxy 的 /api/supervisor/*（经 Vite 代理）。
 * 定时器与截图都在 chat-proxy 所在机器上跑，页面只负责启停与展示。
 */

export type SupervisorEvent = { ts: number; level: "info" | "error"; msg: string };

/** 分析结论播报开关（桌面字幕 / 语音朗读） */
export type SupervisorAnnounce = { subtitle: boolean; voice: boolean };

export type SupervisorHistoryEntry = {
  ts: number;
  durationMs: number;
  manual: boolean;
  model: string;
  imageFile: string;
  analysis: string;
  error?: string;
};

export type SupervisorStatus = {
  running: boolean;
  busy: boolean;
  startedAt: number;
  nextCaptureAt: number;
  captureCount: number;
  intervalMs: number;
  defaultModel: string;
  activeModel: string;
  activeSource: string;
  candidates: { model: string; source: string; baseUrl: string }[];
  lastError: string;
  lastEntry: SupervisorHistoryEntry | null;
  announce: SupervisorAnnounce;
  events: SupervisorEvent[];
  history: SupervisorHistoryEntry[];
  dataDir: string;
  historyFile: string;
  platform: string;
};

export type SupervisorSnapshotUrlOptions = { maxAgeMs?: number };

/** 截图回看地址（chat-proxy 直接回 JPEG） */
export function supervisorSnapshotUrl(ts: number): string {
  return `/api/supervisor/snapshot?ts=${encodeURIComponent(String(ts))}`;
}

async function supervisorPost<T>(route: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`/api/supervisor/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
}

export async function supervisorStatus(): Promise<SupervisorStatus> {
  const res = await fetch("/api/supervisor/status", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as SupervisorStatus;
}

export async function supervisorStart(): Promise<{ success: boolean; message: string }> {
  return supervisorPost("start");
}

export async function supervisorStop(): Promise<{ success: boolean; message: string }> {
  return supervisorPost("stop");
}

export async function supervisorCaptureNow(): Promise<{
  success: boolean;
  message: string;
  entry?: SupervisorHistoryEntry;
}> {
  return supervisorPost("capture-now");
}

export async function supervisorSetAnnounce(
  next: Partial<SupervisorAnnounce>,
): Promise<{ success: boolean; announce: SupervisorAnnounce }> {
  return supervisorPost("announce", next);
}
