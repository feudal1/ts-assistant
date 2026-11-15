import { getElectronApi } from "./electronApi";

/**
 * 日程表数据：一天一个 JSON 文件 <my_data>/daily_schedule/YYYY-MM-DD.json。
 * ZCode 会话按 AGENTS.md 的格式生成当天文件，页面负责查看、勾选完成、手动增删。
 * 两条读写通道，写同一份文件：
 * - Electron 端：preload 的 fs:readText/writeText 直读磁盘；
 * - Web（浏览器）端：chat-proxy(8787) 的 /api/daily-schedule 接口（经 vite 代理）。
 */

export const DAILY_SCHEDULE_DIR_CANDIDATES = [
  "C:/my_data/daily_schedule",
  "E:/my_data/daily_schedule",
];

export type ScheduleCategory = "study" | "exercise" | "life" | "fun" | "other";

export const SCHEDULE_CATEGORY_LABELS: Record<ScheduleCategory, string> = {
  study: "学习",
  exercise: "运动",
  life: "生活",
  fun: "娱乐",
  other: "其他",
};

export const SCHEDULE_CATEGORY_COLORS: Record<ScheduleCategory, string> = {
  study: "#2563eb",
  exercise: "#16a34a",
  life: "#78716c",
  fun: "#db2777",
  other: "#64748b",
};

export type ScheduleItem = {
  start: string; // "HH:MM"，空字符串表示不限时
  end?: string;
  title: string;
  category: ScheduleCategory;
  note?: string;
  done?: boolean;
};

export type DailySchedule = {
  date: string; // "YYYY-MM-DD"
  summary?: string;
  /** 谁生成的：zcode（ZCode 会话）/ template（默认模板）/ manual（页面手动） */
  generatedBy?: string;
  generatedAt?: string;
  items: ScheduleItem[];
};

export type ScheduleTransport = {
  kind: "electron" | "http";
  /** 数据目录（服务端/本机磁盘上的真实目录） */
  dir: string;
  /** 当天文件完整路径 */
  path?: string;
};

export type ScheduleLoadResult = {
  schedule: DailySchedule;
  exists: boolean;
  transport: ScheduleTransport;
};

export function todayDateStr(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function shiftDateStr(date: string, deltaDays: number): string {
  const [y, m, d] = date.split("-").map((x) => parseInt(x, 10));
  if (!y || !m || !d) return date;
  const dt = new Date(y, m - 1, d + deltaDays);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

export function dateWeekdayLabel(date: string): string {
  const [y, m, d] = date.split("-").map((x) => parseInt(x, 10));
  if (!y || !m || !d) return "";
  return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][new Date(y, m - 1, d).getDay()];
}

export function scheduleFilePath(dir: string, date: string): string {
  return `${dir}/${date}.json`;
}

/** 宽松解析：字段缺失/类型不对都能兜住，坏文件不炸页面 */
export function parseDailySchedule(text: string, date: string): DailySchedule {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text);
  } catch {
    return { date, items: [] };
  }
  return normalizeDailySchedule(raw, date);
}

function normalizeDailySchedule(raw: unknown, date: string): DailySchedule {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Partial<DailySchedule> & { items?: unknown };
  const items: ScheduleItem[] = [];
  if (Array.isArray(obj.items)) {
    for (const it of obj.items) {
      if (!it || typeof it !== "object") continue;
      const o = it as Partial<ScheduleItem>;
      if (typeof o.title !== "string" || !o.title.trim()) continue;
      items.push({
        start: typeof o.start === "string" ? o.start : "",
        end: typeof o.end === "string" ? o.end : undefined,
        title: o.title.trim(),
        category: (o.category && o.category in SCHEDULE_CATEGORY_LABELS ? o.category : "other") as ScheduleCategory,
        note: typeof o.note === "string" ? o.note : undefined,
        done: Boolean(o.done),
      });
    }
  }
  return {
    date: typeof obj.date === "string" ? obj.date : date,
    summary: typeof obj.summary === "string" ? obj.summary : undefined,
    generatedBy: typeof obj.generatedBy === "string" ? obj.generatedBy : undefined,
    generatedAt: typeof obj.generatedAt === "string" ? obj.generatedAt : undefined,
    items,
  };
}

export function serializeDailySchedule(schedule: DailySchedule): string {
  return `${JSON.stringify(schedule, null, 2)}\n`;
}

/** 按开始时间排序（不限定时的排最后），时间相同保持原顺序 */
export function sortScheduleItems(items: ScheduleItem[]): ScheduleItem[] {
  return items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => {
      const sa = a.it.start || "99:99";
      const sb = b.it.start || "99:99";
      return sa === sb ? a.i - b.i : sa < sb ? -1 : 1;
    })
    .map(({ it }) => it);
}

/** 日程表「可选项目」：备选事项模板（非默认模板强制项），可一键加入当天时间轴 */
export type OptionalScheduleItem = {
  title: string;
  /** 建议时长（小时） */
  durationHours: number;
  category: ScheduleCategory;
  note?: string;
};

export const OPTIONAL_SCHEDULE_ITEMS: OptionalScheduleItem[] = [
  {
    title: "数学",
    durationHours: 1.5,
    category: "study",
    note: "数学学习 / 做题",
  },
  {
    title: "机械建模",
    durationHours: 2,
    category: "study",
    note: "Feudal3D / SolidWorks 建模",
  },
  {
    title: "六足机器人",
    durationHours: 2,
    category: "study",
    note: "六足机器人项目推进",
  },
  {
    title: "测试 feudal3",
    durationHours: 1,
    category: "other",
    note: "自测 Feudal3D 相关功能",
  },
];

/** 「HH:MM」加上小数小时，返回「HH:MM」（跨日对 24 取模） */
export function addHoursToHhMm(start: string, hours: number): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(start.trim());
  if (!m) return start;
  const total = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + Math.round(hours * 60);
  const norm = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(norm / 60))}:${pad(norm % 60)}`;
}

/** 把可选项目落到一条日程条目；未给开始时间则不限时，时长写进 note */
export function optionalItemToScheduleItem(
  opt: OptionalScheduleItem,
  start = "",
): ScheduleItem {
  const durationNote = `时长 ${opt.durationHours} 小时`;
  const noteParts = [opt.note?.trim(), start ? undefined : durationNote].filter(Boolean);
  return {
    start,
    end: start ? addHoursToHhMm(start, opt.durationHours) : undefined,
    title: opt.title,
    category: opt.category,
    note: noteParts.length ? noteParts.join(" · ") : undefined,
  };
}

/** 本机用户默认作息模板：学习三科 + 下午散步一小时 + 晚上动漫/约战 galgame */
export function defaultSchedule(date: string): DailySchedule {
  return {
    date,
    summary: "学习为主，下午散步放松，晚上动漫 + 约会大作战",
    generatedBy: "template",
    generatedAt: new Date().toISOString(),
    items: sortScheduleItems([
      { start: "09:00", end: "12:00", title: "学习 · 数学", category: "study", note: "线性代数 + 概率论，公式手推 + 配习题" },
      { start: "12:00", end: "13:30", title: "午餐 + 午休", category: "life" },
      { start: "14:00", end: "15:00", title: "下午散步", category: "exercise", note: "一小时，出门走走晒晒太阳" },
      { start: "15:30", end: "17:00", title: "学习 · 机器学习", category: "study", note: "推公式 + 跑一个小例子" },
      { start: "17:15", end: "18:45", title: "机械建模", category: "study", note: "Feudal3D / SolidWorks 建模练习" },
      { start: "19:00", end: "20:00", title: "看动漫", category: "fun", note: "从本页推荐清单里挑一部" },
      { start: "20:00", end: "22:00", title: "约会大作战 galgame", category: "fun", note: "精灵路线慢慢推" },
      { start: "22:30", title: "洗漱休息", category: "life" },
    ]),
  };
}

// ---------- Electron 直读通道 ----------

function electronAvailable(): boolean {
  const api = getElectronApi();
  if (!api) return false;
  return (
    typeof api.readTextFile === "function" &&
    typeof api.pathExists === "function" &&
    typeof api.writeTextFile === "function"
  );
}

async function electronResolveDir(): Promise<string> {
  const api = getElectronApi();
  for (const dir of DAILY_SCHEDULE_DIR_CANDIDATES) {
    if (await api!.pathExists!(dir)) return dir;
  }
  return DAILY_SCHEDULE_DIR_CANDIDATES[0];
}

async function electronRead(date: string): Promise<ScheduleLoadResult> {
  const api = getElectronApi()!;
  const dir = await electronResolveDir();
  const path = scheduleFilePath(dir, date);
  if (!(await api.pathExists!(path))) {
    return { schedule: { date, items: [] }, exists: false, transport: { kind: "electron", dir, path } };
  }
  const schedule = parseDailySchedule(await api.readTextFile!(path), date);
  return { schedule, exists: true, transport: { kind: "electron", dir, path } };
}

async function electronWrite(schedule: DailySchedule): Promise<ScheduleTransport> {
  const api = getElectronApi()!;
  const dir = await electronResolveDir();
  const path = scheduleFilePath(dir, schedule.date);
  await api.writeTextFile!(path, serializeDailySchedule(schedule));
  return { kind: "electron", dir, path };
}

// ---------- Web（chat-proxy HTTP）通道 ----------

type ScheduleApiGetResponse = {
  success: boolean;
  exists?: boolean;
  dir?: string;
  path?: string;
  schedule?: unknown;
  message?: string;
};

async function httpRead(date: string): Promise<ScheduleLoadResult> {
  const res = await fetch(`/api/daily-schedule?date=${encodeURIComponent(date)}`);
  const data = (await res.json()) as ScheduleApiGetResponse;
  if (!res.ok || !data.success) {
    throw new Error(data.message || `日程接口返回 ${res.status}`);
  }
  const transport: ScheduleTransport = {
    kind: "http",
    dir: data.dir || DAILY_SCHEDULE_DIR_CANDIDATES[0].replace(/\//g, "\\"),
    path: data.path,
  };
  const schedule = data.exists && data.schedule ? normalizeDailySchedule(data.schedule, date) : { date, items: [] };
  return { schedule, exists: Boolean(data.exists), transport };
}

async function httpWrite(schedule: DailySchedule): Promise<ScheduleTransport> {
  const res = await fetch("/api/daily-schedule", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ schedule }),
  });
  const data = (await res.json()) as ScheduleApiGetResponse;
  if (!res.ok || !data.success) {
    throw new Error(data.message || `日程接口返回 ${res.status}`);
  }
  return {
    kind: "http",
    dir: data.dir || DAILY_SCHEDULE_DIR_CANDIDATES[0].replace(/\//g, "\\"),
    path: data.path,
  };
}

// ---------- 对页面暴露的统一入口 ----------

/** 页面当前可用通道：Electron 直读优先，否则走 web 接口 */
export function scheduleTransportKind(): "electron" | "http" {
  return electronAvailable() ? "electron" : "http";
}

export async function loadDailySchedule(date: string): Promise<ScheduleLoadResult> {
  return electronAvailable() ? electronRead(date) : httpRead(date);
}

export async function saveDailySchedule(schedule: DailySchedule): Promise<ScheduleTransport> {
  return electronAvailable() ? electronWrite(schedule) : httpWrite(schedule);
}

// ---------- 当期目标 + 链接直达（daily_schedule/goal.json {"goals":[...],"links":[...]}） ----------

export type ScheduleLink = { title: string; url: string };

export async function loadScheduleMeta(): Promise<{ goals: string[]; links: ScheduleLink[] }> {
  try {
    const res = await fetch("/api/schedule-goal", { cache: "no-store" });
    const data = (await res.json()) as { success?: boolean; goals?: unknown; links?: unknown };
    if (!res.ok || !data.success) return { goals: [], links: [] };
    const goals = Array.isArray(data.goals)
      ? data.goals.map((g) => (typeof g === "string" ? g : "")).filter(Boolean)
      : [];
    const links = (Array.isArray(data.links) ? data.links : [])
      .map((l) =>
        l && typeof l === "object" && typeof (l as ScheduleLink).title === "string" && typeof (l as ScheduleLink).url === "string"
          ? { title: (l as ScheduleLink).title, url: (l as ScheduleLink).url }
          : null,
      )
      .filter((l): l is ScheduleLink => Boolean(l && l.title && l.url));
    return { goals, links };
  } catch {
    return { goals: [], links: [] };
  }
}

export async function saveScheduleGoals(goals: string[]): Promise<boolean> {
  try {
    const res = await fetch("/api/schedule-goal", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goals }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
