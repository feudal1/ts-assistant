import fs from "node:fs";
import path from "node:path";
import { resolveStoreDir, readKaoyanHistory, todayKey } from "./kaoyanQuizStore.mjs";

/**
 * 「每日两题」开机互动视频：每天从题库抽 2 道中等题（difficulty = 综合题/medium），
 * 页面以分段视频形式出题（intro 片段 → 暂停做题 → 对答案 → 自评对/错 → 分支片段）。
 * 状态文件：<store>/daily/YYYY-MM-DD.json（当天抽到的题+对错结果），
 * 两题都答完写 <store>/daily/YYYY-MM-DD.done（开机脚本靠它决定弹不弹页）。
 * 已出过的题记 <store>/daily/used.json，不重复抽。
 */

const COUNT = 2;
// 兜底池：导入题库里只有「基础/课后题」档题带答案；「综合题」档全是未附答案的裸题
const BANK_FALLBACK_DIFFICULTIES = new Set(["基础", "课后题", "medium", "easy"]);

function hasRealAnswer(q) {
  const a = String(q?.answer || "").trim();
  return Boolean(a) && !a.includes("未附") && !a.includes("暂无") && !a.includes("未提供");
}

async function dailyDir() {
  const dir = path.join(await resolveStoreDir(), "daily");
  await fs.promises.mkdir(dir, { recursive: true });
  return dir;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.promises.readFile(file, "utf-8"));
  } catch {
    return fallback;
  }
}

async function usedIds(dir) {
  const list = await readJson(path.join(dir, "used.json"), []);
  return new Set(Array.isArray(list) ? list : []);
}

async function markUsed(dir, ids) {
  const file = path.join(dir, "used.json");
  const list = await readJson(file, []);
  const set = new Set(Array.isArray(list) ? list : []);
  for (const id of ids) set.add(id);
  await fs.promises.writeFile(file, JSON.stringify([...set]), "utf-8");
}

function pickRandom(pool, n) {
  const arr = [...pool];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, n);
}

/** 抽两题：先 AI 现场出 medium（真中等难度、自带答案解析）；
 * 出题失败或不够再抽题库里带答案的题兜底（基础/课后题档）。 */
async function pickQuestions(dir, date) {
  const picked = [];
  for (let i = 0; picked.length < COUNT && i < COUNT; i++) {
    try {
      const { generateKaoyanQuestion } = await import("./kaoyanQuiz.mjs");
      const q = await generateKaoyanQuestion("math", null, "medium", "");
      if (!q?.stem) break;
      picked.push({
        id: `daily_${date}_${picked.length}`,
        stem: q.stem,
        answer: q.answer || "",
        analysis: q.analysis || "",
        choices: Array.isArray(q.choices) ? q.choices : null,
        origin: "AI现场出题",
        difficulty: "中等",
        result: null,
      });
    } catch {
      break; // 出题链路失败不再重试，走题库兜底
    }
  }
  if (picked.length < COUNT) {
    const { questions } = await readKaoyanHistory({ days: 9999, limit: 9999 });
    const used = await usedIds(dir);
    const pool = questions.filter(
      (q) => q?.id && q.stem && !used.has(q.id) &&
        BANK_FALLBACK_DIFFICULTIES.has(q.difficulty) && hasRealAnswer(q),
    );
    for (const q of pickRandom(pool, COUNT - picked.length)) {
      picked.push({
        id: q.id,
        stem: q.stem,
        answer: q.answer || "",
        analysis: q.analysis || "",
        choices: Array.isArray(q.choices) ? q.choices : null,
        origin: q.origin || "",
        difficulty: q.difficulty || "",
        result: null,
      });
    }
  }
  return picked;
}

/** AI 现场出的题顺手进题库「每日两题」文件夹（考研数学页面可见可复习）；
 * 题库兜底抽的题本来就在库�?，不重复推。*/
async function pushDailyToBank(date, questions) {
  const ai = questions.filter((q) => q.origin === "AI现场出题" && q.stem);
  if (!ai.length) return;
  const { createKaoyanFolder, appendImportedKaoyanQuestions, listKaoyanFolders } =
    await import("./kaoyanQuizStore.mjs");
  const folders = (await listKaoyanFolders()).folders;
  let folder = folders.find((f) => f?.name === "每日两题" && !f.parent);
  if (!folder) folder = (await createKaoyanFolder("每日两题")).folder;
  if (!folder) return;
  await appendImportedKaoyanQuestions({
    subject: "math",
    folder: folder.id,
    origin: `每日两题 ${date}`,
    questions: ai.map((q) => ({
      subject: "math",
      stem: q.stem,
      answer: q.answer,
      analysis: q.analysis,
      copyText: q.stem,
      ...(Array.isArray(q.choices) ? { choices: q.choices } : {}),
      difficulty: "中等",
      model: "",
      req: "",
    })),
  });
  // 与 push_questions 同款：异�? git 同步题库目录
  try {
    const { syncKaoyanQuizDay } = await import("./kaoyanQuizGit.mjs");
    syncKaoyanQuizDay(date).catch(() => {});
  } catch { /* git 同步失败不入库失败 */ }
}

// AI 现场出题要几十秒到几分钟，不能让 GET 干等：首访后台生成、返回 pending，前端轮询
let genPromise = null;

async function generateDay(dir, date) {
  const file = path.join(dir, `${date}.json`);
  const questions = await pickQuestions(dir, date);
  const day = {
    date,
    done: false,
    questions,
    pickedAt: new Date().toISOString(),
    ...(questions.length ? {} : { error: "出题失败：AI 出题和题库兜底都没拿到题" }),
  };
  await fs.promises.writeFile(file, JSON.stringify(day, null, 1), "utf-8");
  await markUsed(dir, questions.map((q) => q.id));
  await pushDailyToBank(date, questions).catch((err) =>
    console.warn("[daily-quiz] 题库入库失败:", err instanceof Error ? err.message : String(err)),
  );
  return day;
}

/** GET /api/daily-quiz：今天没抽过就后台抽两题落盘，先回 pending；已抽直接返回当天任务 */
export async function getDailyQuiz() {
  const dir = await dailyDir();
  const date = todayKey();
  const file = path.join(dir, `${date}.json`);
  const day = await readJson(file, null);
  if (day && day.date === date && (day.questions?.length || !day.error)) return day;
  // 之前生成失败留了 error 空壳：删掉重新抽
  if (!genPromise) {
    genPromise = generateDay(dir, date)
      .catch((err) => {
        console.warn("[daily-quiz] 生成失败:", err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        genPromise = null;
      });
  }
  return { date, done: false, pending: true, questions: [] };
}

/** POST /api/daily-quiz/narrate {index, date?}：给当天第 index 题写中文口播讲解稿
 * （B站视频答案分P用）。结果缓存进 day.questions[i].narration，重复调用直接返回缓存。
 * 不传 date 时默认今天；传了读指定日期（补发/重做旧视频用）。 */
export async function narrateDailyQuiz(index, date = null) {
  const dir = await dailyDir();
  const day_key = date || todayKey();
  const file = path.join(dir, `${day_key}.json`);
  const day = await readJson(file, null);
  const q = day?.questions?.[index];
  if (!q) return { ok: false, message: `${day_key} 没有第 ${index} 题` };
  if (q.narration) return { ok: true, narration: q.narration, cached: true };
  const { chatWithFallback } = await import("./kaoyanQuiz.mjs");
  const user = [
    "把下面这道考研数学题写成一段「对答案」语音讲解稿：",
    "",
    `题目：${q.stem}`,
    `正确答案：${q.answer}`,
    `解析：${q.analysis || "（无）"}`,
    "",
    "要求：中文、老师口吻（「来看这道题」），先报答案再讲思路；",
    "可以提关键步骤但不要逐字念公式符号（公式画面里都有），80~150 字一口气讲完；",
    "不要标题、不要列表、不要 LaTeX、不要 markdown，直接给可朗读的连续文本。",
  ].join("\n");
  const { content } = await chatWithFallback({
    system: "你是考研数学老师，给视频写配音口播稿，口语、简练。",
    user,
  });
  const narration = String(content || "").trim().replace(/\s+/g, " ");
  if (!narration) return { ok: false, message: "口播稿生成为空" };
  q.narration = narration;
  await fs.promises.writeFile(file, JSON.stringify(day, null, 1), "utf-8");
  return { ok: true, narration };
}

/** POST /api/daily-quiz/result {id, correct}：记自评对错；两题都答完写 done + .done 标记 */
export async function recordDailyQuizResult(id, correct) {
  const dir = await dailyDir();
  const date = todayKey();
  const file = path.join(dir, `${date}.json`);
  const day = await readJson(file, null);
  if (!day || day.date !== date) return { ok: false, message: "今天还没抽题" };
  const q = day.questions.find((x) => x.id === id);
  if (!q) return { ok: false, message: "题目不在今日任务里" };
  q.result = correct === true;
  day.done = day.questions.every((x) => x.result !== null && x.result !== undefined);
  await fs.promises.writeFile(file, JSON.stringify(day, null, 1), "utf-8");
  const marker = path.join(dir, `${date}.done`);
  if (day.done) await fs.promises.writeFile(marker, new Date().toISOString(), "utf-8");
  else await fs.promises.rm(marker, { force: true }).catch(() => {});
  return { ok: true, done: day.done };
}
