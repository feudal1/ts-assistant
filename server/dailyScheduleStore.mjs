import fs from "node:fs";
import path from "node:path";

/**
 * 日程表存储：Electron「日程表」页与浏览器 web 版共用的读写下层。
 * 一天一个 JSON：<my_data>/daily_schedule/YYYY-MM-DD.json，
 * ZCode 会话（AGENTS.md 约定）与页面写同一份文件。
 * my_data 根每台电脑可能挂 C 盘或 E 盘（与 SW_DATA_DIR、feudal3d 目录同一套约定），
 * 这里按候选顺序取第一个真实存在的目录。
 */

const SCHEDULE_DIR_CANDIDATES = ["C:\\my_data\\daily_schedule", "E:\\my_data\\daily_schedule"];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidScheduleDate(date) {
  return typeof date === "string" && DATE_RE.test(date);
}

/** 当天文件所在目录：取第一个已存在的候选目录；都不存在时返回第一个（写入时补建） */
export async function resolveScheduleDir() {
  for (const dir of SCHEDULE_DIR_CANDIDATES) {
    try {
      if ((await fs.promises.stat(dir)).isDirectory()) return dir;
    } catch {
      // 不存在，试下一个
    }
  }
  return SCHEDULE_DIR_CANDIDATES[0];
}

export function scheduleFilePath(dir, date) {
  return path.join(dir, `${date}.json`);
}

export async function readDailySchedule(date) {
  if (!isValidScheduleDate(date)) return { ok: false, reason: "日期格式应为 YYYY-MM-DD" };
  const dir = await resolveScheduleDir();
  const filePath = scheduleFilePath(dir, date);
  try {
    const text = await fs.promises.readFile(filePath, "utf8");
    return { ok: true, exists: true, dir, path: filePath, schedule: JSON.parse(text) };
  } catch (err) {
    if (err && err.code === "ENOENT") return { ok: true, exists: false, dir, path: filePath };
    return { ok: false, reason: err instanceof Error ? err.message : String(err), dir, path: filePath };
  }
}

export async function writeDailySchedule(schedule) {
  const date = schedule?.date;
  if (!isValidScheduleDate(date)) return { ok: false, reason: "schedule.date 缺失或格式应为 YYYY-MM-DD" };
  if (!Array.isArray(schedule.items)) return { ok: false, reason: "schedule.items 必须是数组" };
  const dir = await resolveScheduleDir();
  const filePath = scheduleFilePath(dir, date);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(filePath, `${JSON.stringify(schedule, null, 2)}\n`, "utf8");
  return { ok: true, dir, path: filePath };
}

const GOAL_FILE = "goal.json";

/** 「当期目标」列表：<my_data>/daily_schedule/goal.json（{"goals":[...]}），
 *  日程弹窗头部逐条徽章展示；旧格式 {"goal":"..."} 读出时按单条兼容。 */
export async function readScheduleGoals() {
  const dir = await resolveScheduleDir();
  const filePath = path.join(dir, GOAL_FILE);
  try {
    const raw = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
    return { ok: true, dir, path: filePath, ...parseScheduleMeta(raw) };
  } catch (err) {
    if (err && err.code === "ENOENT") return { ok: true, dir, path: filePath, goals: [], links: [] };
    return { ok: false, reason: err instanceof Error ? err.message : String(err), dir, path: filePath };
  }
}

function parseScheduleMeta(raw) {
  let goals = [];
  if (Array.isArray(raw?.goals)) {
    goals = raw.goals.map((g) => (typeof g === "string" ? g.trim() : "")).filter(Boolean);
  } else if (typeof raw?.goal === "string" && raw.goal.trim()) {
    goals = [raw.goal.trim()];
  }
  const links = (Array.isArray(raw?.links) ? raw.links : [])
    .map((l) =>
      l && typeof l === "object" && typeof l.title === "string" && typeof l.url === "string"
        ? { title: l.title.trim(), url: l.url.trim() }
        : null,
    )
    .filter((l) => l && l.title && l.url)
    .slice(0, 10);
  return { goals, links };
}

/** goals/links 任一参数省略时保留文件里的现值（PUT 只传一边不丢另一边） */
export async function writeScheduleGoals(goals, links) {
  const cur = await readScheduleGoals();
  const nextGoals =
    goals === undefined
      ? cur.goals ?? []
      : (Array.isArray(goals) ? goals : [])
          .map((g) => String(g ?? "").trim())
          .filter(Boolean)
          .slice(0, 10);
  const nextLinks =
    links === undefined
      ? cur.links ?? []
      : (Array.isArray(links) ? links : [])
          .map((l) =>
            l && typeof l === "object" && typeof l.title === "string" && typeof l.url === "string"
              ? { title: l.title.trim(), url: l.url.trim() }
              : null,
          )
          .filter((l) => l && l.title && l.url)
          .slice(0, 10);
  const dir = await resolveScheduleDir();
  const filePath = path.join(dir, GOAL_FILE);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(
    filePath,
    `${JSON.stringify({ goals: nextGoals, links: nextLinks }, null, 2)}\n`,
    "utf8",
  );
  return { ok: true, dir, path: filePath };
}
