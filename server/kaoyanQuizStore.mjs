import fs from "node:fs";
import path from "node:path";

/**
 * 考研习题缓存：出题接口每生成一题落盘留档。
 * 一天一个 JSON：<my_data>/kaoyan_quiz/YYYY-MM-DD.json，
 * my_data 根与 daily_schedule、feudal3d_practice 同一套候选约定。
 */

const STORE_DIR_CANDIDATES = ["C:\\my_data\\kaoyan_quiz", "E:\\my_data\\kaoyan_quiz"];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidQuizDate(date) {
  return typeof date === "string" && DATE_RE.test(date);
}

export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 缓存目录：KAOYAN_QUIZ_STORE_DIR 覆盖（测试用，不碰真实数据）；否则取第一个已存在的候选目录，都不存在时返回第一个（写入时补建） */
export async function resolveStoreDir() {
  if (process.env.KAOYAN_QUIZ_STORE_DIR) return process.env.KAOYAN_QUIZ_STORE_DIR;
  for (const dir of STORE_DIR_CANDIDATES) {
    try {
      if ((await fs.promises.stat(dir)).isDirectory()) return dir;
    } catch {
      // 不存在，试下一个
    }
  }
  return STORE_DIR_CANDIDATES[0];
}

function storeFilePath(dir, date) {
  return path.join(dir, `${date}.json`);
}

async function readDayQuestions(dir, date) {
  try {
    const text = await fs.promises.readFile(storeFilePath(dir, date), "utf8");
    const parsed = JSON.parse(text);
    return Array.isArray(parsed?.questions) ? parsed.questions : [];
  } catch (err) {
    if (err && err.code === "ENOENT") return [];
    throw err;
  }
}

/** 生成后调用：追加到当天文件，返回落盘信息。seq = 当天同科目的第几题（1 起）；
 * 多路并发出题时 read-modify-write 会互相覆盖丢题，这里串行化。 */
let appendChain = Promise.resolve();

export function appendKaoyanQuestion(question) {
  const run = appendChain.then(() => doAppendKaoyanQuestion(question));
  appendChain = run.catch(() => {});
  return run;
}

async function doAppendKaoyanQuestion(question) {
  const date = todayKey();
  const dir = await resolveStoreDir();
  const questions = await readDayQuestions(dir, date);
  const seq = questions.filter((q) => q?.subject === question.subject).length + 1;
  const record = {
    id: `kq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    date,
    generatedAt: new Date().toISOString(),
    seq,
    ...question,
  };
  questions.push(record);
  const filePath = storeFilePath(dir, date);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(
    filePath,
    `${JSON.stringify({ date, questions }, null, 2)}\n`,
    "utf8",
  );
  return { dir, path: filePath, date, id: record.id, seq };
}

/**
 * 读最近 days 天（含今天）的缓存题，可选按科目过滤，新题在前。
 */
export async function readKaoyanHistory({ subject, days = 7, limit = 100 } = {}) {
  const dir = await resolveStoreDir();
  const dates = [];
  for (let i = 0; i < days; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    dates.push(todayKey(d));
  }
  const perDay = await Promise.all(
    dates.map(async (date) => {
      try {
        const dayQs = await readDayQuestions(dir, date);
        // seq 分配（2026-11-03）之前落的老题没有 seq：按当天文件顺序（即生成顺序）按科目补算
        const counters = new Map();
        return dayQs.map((q) => {
          if (!q || q.seq != null) return q;
          const key = String(q.subject || "");
          const next = (counters.get(key) || 0) + 1;
          counters.set(key, next);
          return { ...q, seq: next };
        });
      } catch {
        return [];
      }
    }),
  );
  let all = perDay.flat();
  if (subject) all = all.filter((q) => q.subject === subject);
  all.sort((a, b) => String(b.generatedAt || "").localeCompare(String(a.generatedAt || "")));
  return { dir, questions: all.slice(0, limit) };
}

/* ---------- 草稿纸：每道题一张，<my_data>/kaoyan_quiz/drafts/<题目id>.json ---------- */
/* ---------- AI 检查作业缓存：每题留最后一次批改，<my_data>/kaoyan_quiz/reviews/<题目id>.json ---------- */

const DRAFT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const VALID_SUBJECTS = new Set(["math", "english", "mechanical"]);

async function draftPath(id) {
  return path.join(await resolveStoreDir(), "drafts", `${id}.json`);
}

export async function readKaoyanDraft(id) {
  if (!DRAFT_ID_RE.test(String(id || ""))) {
    return { ok: false, reason: "草稿 id 不合法" };
  }
  try {
    const text = await fs.promises.readFile(await draftPath(id), "utf8");
    return { ok: true, draft: JSON.parse(text) };
  } catch (err) {
    if (err && err.code === "ENOENT") return { ok: true, draft: null };
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

export async function writeKaoyanDraft(draft) {
  const id = String(draft?.id || "");
  if (!DRAFT_ID_RE.test(id)) return { ok: false, reason: "草稿 id 不合法" };
  if (!Array.isArray(draft?.blocks)) return { ok: false, reason: "draft.blocks 必须是数组" };
  const clean = {
    id,
    subject: VALID_SUBJECTS.has(draft.subject) ? draft.subject : null,
    blocks: draft.blocks
      .filter((b) => b && typeof b === "object")
      .map((b, i) => ({ id: String(b.id ?? `b${i}`), text: String(b.text ?? "") }))
      .filter((b) => DRAFT_ID_RE.test(b.id))
      .slice(0, 500),
    strokes: Array.isArray(draft.strokes)
      ? draft.strokes
          .filter((s) => s && Array.isArray(s.pts))
          .map((s, i) => ({
            id: String(s.id ?? `s${i}`),
            w: Number(s.w) > 0 ? Math.min(64, Number(s.w)) : 2.5,
            pts: s.pts
              .filter((p) => Array.isArray(p) && Number.isFinite(Number(p?.[0])) && Number.isFinite(Number(p?.[1])))
              .slice(0, 4000)
              .map((p) => [Math.round(Number(p[0])), Math.round(Number(p[1]))]),
          }))
          .filter((s) => s.pts.length > 1)
          .slice(0, 2000)
      : [],
    images: Array.isArray(draft.images)
      ? draft.images
          .filter(
            (im) =>
              im &&
              typeof im === "object" &&
              typeof im.src === "string" &&
              /^data:image\//.test(im.src) &&
              im.src.length < 4_000_000 &&
              Number(im.w) > 10 &&
              Number(im.h) > 10,
          )
          .slice(0, 20)
          .map((im, i) => {
            const row = {
              id: String(im.id || `img${i}`).slice(0, 80),
              src: im.src,
              x: Number.isFinite(Number(im.x)) ? Number(im.x) : 0,
              y: Number.isFinite(Number(im.y)) ? Number(im.y) : 0,
              w: Number(im.w),
              h: Number(im.h),
            };
            // kind=question 标记「当前题目」那张图，重新打开时不再重复贴
            if (im.kind === "question") row.kind = "question";
            return row;
          })
      : [],
    updatedAt: new Date().toISOString(),
  };
  const filePath = await draftPath(id);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, `${JSON.stringify(clean, null, 2)}\n`, "utf8");
  return { ok: true, updatedAt: clean.updatedAt };
}

async function reviewPath(id) {
  return path.join(await resolveStoreDir(), "reviews", `${id}.json`);
}

export async function readKaoyanReview(id) {
  if (!DRAFT_ID_RE.test(String(id || ""))) {
    return { ok: false, reason: "批改缓存 id 不合法" };
  }
  try {
    const text = await fs.promises.readFile(await reviewPath(id), "utf8");
    return { ok: true, record: JSON.parse(text) };
  } catch (err) {
    if (err && err.code === "ENOENT") return { ok: true, record: null };
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/** 批改完成后调用：同一题只留最新一次（与草稿纸「重开找回上次批改」的用法对应） */
export async function writeKaoyanReview({ id, subject, model, review }) {
  const cleanId = String(id || "");
  if (!DRAFT_ID_RE.test(cleanId)) return { ok: false, reason: "批改缓存 id 不合法" };
  const reviewText = String(review || "").slice(0, 200_000);
  if (!reviewText.trim()) return { ok: false, reason: "批改内容为空" };
  const clean = {
    id: cleanId,
    subject: VALID_SUBJECTS.has(subject) ? subject : null,
    model: String(model || "").slice(0, 120),
    review: reviewText,
    checkedAt: new Date().toISOString(),
  };
  const filePath = await reviewPath(cleanId);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, `${JSON.stringify(clean, null, 2)}\n`, "utf8");
  await fs.promises.appendFile(path.join(await resolveStoreDir(), "review-events.jsonl"), `${JSON.stringify({ id: cleanId, subject: clean.subject, checkedAt: clean.checkedAt, passed: /\[验收[:：]\s*通过\s*\]/.test(reviewText) && /\[评分[:：]\s*(?:[89](?:\.\d+)?|10)\s*\/\s*10\]/.test(reviewText) })}\n`, "utf8");
  return { ok: true, checkedAt: clean.checkedAt };
}
