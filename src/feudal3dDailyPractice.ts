/**
 * Feudal3D 每日练习：会话 / 分步计时，落盘 my_data/feudal3d_practice/YYYY-MM-DD.json，
 * 浏览器端同时写 localStorage（writeAppCache）。
 */
import { readAppCache, writeAppCache } from "./appLocalCache";
import { getElectronApi } from "./electronApi";
import { getChatProxyDefaultOrigin } from "./chatProxyUrl";

export type PracticeStep = {
  id: string;
  label: string;
  /** 本步耗时毫秒 */
  durationMs: number;
  /** 本步开始时间 */
  startedAt: number;
  /** 本步结束时间 */
  endedAt: number;
  /** auto = 特征树变化自动记；manual = 点「记录这一步」 */
  source: "auto" | "manual";
  /** 关联特征 id（自动步） */
  featureId?: number;
};

export type PracticeSession = {
  id: string;
  startedAt: number;
  endedAt: number | null;
  partId: string;
  partTitle: string;
  steps: PracticeStep[];
  /** 会话总时长（结束时写死；进行中用 now - startedAt） */
  totalMs: number;
};

export type PracticeDayLog = {
  date: string;
  sessions: PracticeSession[];
  updatedAt: number;
};

export type PracticePart = {
  id: string;
  title: string;
  image: string;
  preview?: string;
  /** 参考模型（STL 等浏览器可直接拉的文件），「导入参考模型」按钮用 */
  model?: string;
  tip?: string;
};

const CACHE_KEY = "feudal3d-daily-practice-v1";
const PROJECT_DIRS = [
  "/workspace/my_data/feudal3d_practice",
  "C:\\my_data\\feudal3d_practice",
  "E:\\my_data\\feudal3d_practice",
];

export const DEFAULT_PRACTICE_PARTS: PracticePart[] = [
  {
    id: "flange-nps2",
    title: "ASME B16.5 Class150 NPS2 滑套法兰",
    image: "/feudal3d-practice/flange-dims.png",
    preview: "/feudal3d-practice/flange-preview.png",
    model: "/feudal3d-practice/flange-nps2.stl",
    tip: "按尺寸图画法兰：外径、螺栓孔、内孔、轮毂",
  },
  {
    id: "bench-vise",
    title: "台虎钳（尺寸参考）",
    image: "/feudal3d-practice/vise-dims.png",
    preview: "/feudal3d-practice/vise-preview.png",
    model: "/feudal3d-practice/bench-vise.stl",
    tip: "按尺寸参考画钳体或活动钳口",
  },
];

export function todayDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

function emptyDay(date: string): PracticeDayLog {
  return { date, sessions: [], updatedAt: Date.now() };
}

type StoreShape = { days: Record<string, PracticeDayLog> };

function parseStore(raw: string | null): StoreShape {
  if (!raw) return { days: {} };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return { days: {} };
    const days = (parsed as { days?: unknown }).days;
    if (!days || typeof days !== "object") return { days: {} };
    return { days: days as Record<string, PracticeDayLog> };
  } catch {
    return { days: {} };
  }
}

async function loadStore(): Promise<StoreShape> {
  return parseStore(await readAppCache(CACHE_KEY));
}

async function saveStore(store: StoreShape, day: PracticeDayLog): Promise<void> {
  store.days[day.date] = day;
  const text = JSON.stringify(store);
  await writeAppCache(CACHE_KEY, text);
  await persistDayFile(day);
}

async function persistDayFile(day: PracticeDayLog): Promise<void> {
  const body = JSON.stringify(day, null, 2);
  const api = getElectronApi();
  if (api?.writeTextFile) {
    for (const dir of PROJECT_DIRS) {
      if (dir.startsWith("/")) continue; // Electron 一般在 Windows
      try {
        const filePath = `${dir}\\${day.date}.json`;
        await api.writeTextFile(filePath, body);
        return;
      } catch {
        /* try next */
      }
    }
  }
  // Web / 盒子：Vite 中间件或 chat-proxy
  try {
    await fetch("/api/feudal3d-practice", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(day),
    });
  } catch {
    try {
      await fetch(`${getChatProxyDefaultOrigin()}/api/feudal3d-practice`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(day),
      });
    } catch {
      /* 仅浏览器缓存也够用 */
    }
  }
}

export async function loadPracticeDay(date = todayDateKey()): Promise<PracticeDayLog> {
  const store = await loadStore();
  if (store.days[date]) return store.days[date];
  // 尝试从服务端补一份
  try {
    const res = await fetch(`/api/feudal3d-practice?date=${encodeURIComponent(date)}`);
    if (res.ok) {
      const j = (await res.json()) as { success?: boolean; day?: PracticeDayLog };
      if (j?.success && j.day?.date === date) {
        store.days[date] = j.day;
        await writeAppCache(CACHE_KEY, JSON.stringify(store));
        return j.day;
      }
    }
  } catch {
    /* ignore */
  }
  return emptyDay(date);
}

export async function loadPracticeParts(): Promise<PracticePart[]> {
  try {
    const res = await fetch("/feudal3d-practice/catalog.json", { cache: "no-store" });
    if (res.ok) {
      const list = (await res.json()) as PracticePart[];
      if (Array.isArray(list) && list.length) return list;
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_PRACTICE_PARTS;
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function dayTotalMs(day: PracticeDayLog, now = Date.now()): number {
  let total = 0;
  for (const s of day.sessions) {
    if (s.endedAt == null) total += Math.max(0, now - s.startedAt);
    else total += Math.max(0, s.totalMs || s.endedAt - s.startedAt);
  }
  return total;
}

export function activeSession(day: PracticeDayLog): PracticeSession | null {
  for (let i = day.sessions.length - 1; i >= 0; i--) {
    if (day.sessions[i].endedAt == null) return day.sessions[i];
  }
  return null;
}

export async function startPracticeSession(part: PracticePart, date = todayDateKey()): Promise<PracticeDayLog> {
  const store = await loadStore();
  const day = store.days[date] ?? emptyDay(date);
  const running = activeSession(day);
  if (running) {
    // 先结束旧会话
    const now = Date.now();
    running.endedAt = now;
    running.totalMs = Math.max(0, now - running.startedAt);
  }
  const session: PracticeSession = {
    id: newId("sess"),
    startedAt: Date.now(),
    endedAt: null,
    partId: part.id,
    partTitle: part.title,
    steps: [],
    totalMs: 0,
  };
  day.sessions.push(session);
  day.updatedAt = Date.now();
  await saveStore(store, day);
  return day;
}

export async function stopPracticeSession(date = todayDateKey()): Promise<PracticeDayLog> {
  const store = await loadStore();
  const day = store.days[date] ?? emptyDay(date);
  const running = activeSession(day);
  if (running) {
    const now = Date.now();
    // 收尾未关闭的当前步
    const last = running.steps[running.steps.length - 1];
    if (last && last.endedAt <= last.startedAt) {
      last.endedAt = now;
      last.durationMs = Math.max(0, now - last.startedAt);
    }
    running.endedAt = now;
    running.totalMs = Math.max(0, now - running.startedAt);
  }
  day.updatedAt = Date.now();
  await saveStore(store, day);
  return day;
}

/**
 * 记录一步。若当前会话有未结束步，先结算它。
 * label 来自特征名或手动输入。
 */
export async function recordPracticeStep(opts: {
  label: string;
  source: "auto" | "manual";
  featureId?: number;
  date?: string;
}): Promise<PracticeDayLog> {
  const date = opts.date ?? todayDateKey();
  const store = await loadStore();
  const day = store.days[date] ?? emptyDay(date);
  let running = activeSession(day);
  if (!running) {
    // 没有会话就不记（避免误触）；调用方应先 start
    return day;
  }
  const now = Date.now();
  const prev = running.steps[running.steps.length - 1];
  const stepStart = prev ? prev.endedAt : running.startedAt;
  // 自动步：同一特征只记一次
  if (opts.source === "auto" && opts.featureId != null) {
    if (running.steps.some((s) => s.featureId === opts.featureId)) return day;
  }
  const step: PracticeStep = {
    id: newId("step"),
    label: opts.label.trim() || (opts.source === "manual" ? "手动步骤" : "建模步骤"),
    durationMs: Math.max(0, now - stepStart),
    startedAt: stepStart,
    endedAt: now,
    source: opts.source,
    featureId: opts.featureId,
  };
  running.steps.push(step);
  running.totalMs = Math.max(0, now - running.startedAt);
  day.updatedAt = now;
  await saveStore(store, day);
  return day;
}

/** 当前步已经过的时间（未结算） */
export function currentStepElapsedMs(session: PracticeSession | null, now = Date.now()): number {
  if (!session || session.endedAt != null) return 0;
  const last = session.steps[session.steps.length - 1];
  const start = last ? last.endedAt : session.startedAt;
  return Math.max(0, now - start);
}
