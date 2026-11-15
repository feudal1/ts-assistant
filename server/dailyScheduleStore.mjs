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

/** 「当期目标」：<my_data>/daily_schedule/goal.json（{"goal":"..."}），日程弹窗头部展示 */
export async function readScheduleGoal() {
  const dir = await resolveScheduleDir();
  const filePath = path.join(dir, GOAL_FILE);
  try {
    const raw = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
    return { ok: true, dir, path: filePath, goal: typeof raw?.goal === "string" ? raw.goal : "" };
  } catch (err) {
    if (err && err.code === "ENOENT") return { ok: true, dir, path: filePath, goal: "" };
    return { ok: false, reason: err instanceof Error ? err.message : String(err), dir, path: filePath };
  }
}

export async function writeScheduleGoal(goal) {
  const dir = await resolveScheduleDir();
  const filePath = path.join(dir, GOAL_FILE);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(filePath, `${JSON.stringify({ goal: String(goal ?? "") }, null, 2)}\n`, "utf8");
  return { ok: true, dir, path: filePath };
}
