import fs from "node:fs";
import path from "node:path";
import { repairMathDelims } from "./mathRepair.mjs";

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

/** 旧数据救援：2026-11-05 前 parseLoose 曾把裸 LaTeX 的 \b \f 吃成退格/换页控制字符
 * 落盘（\bigg→退格+igg、\frac{1}{2}→换页+rac）。repairMathDelims 读时会还原，
 * 在读取漏斗处过一遍，历史页展示、复制按钮、查重比对拿到的都是干净文本。 */
function rescueStoredQuestion(q) {
  if (!q || typeof q !== "object") return q;
  const fix = (v) => (typeof v === "string" ? repairMathDelims(v) : v);
  const out = {
    ...q,
    stem: fix(q.stem),
    answer: fix(q.answer),
    analysis: fix(q.analysis),
    copyText: fix(q.copyText),
  };
  if (Array.isArray(q.choices)) {
    out.choices = q.choices.map((c) => (c && typeof c === "object" ? { ...c, text: fix(c.text) } : c));
  }
  return out;
}

async function readDayQuestions(dir, date) {
  try {
    const text = await fs.promises.readFile(storeFilePath(dir, date), "utf8");
    const parsed = JSON.parse(text);
    return Array.isArray(parsed?.questions) ? parsed.questions.map(rescueStoredQuestion) : [];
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
  // seq 只数 AI 生成的题（MD 导入题没有「当天第几题」的概念，不占号）
  const seq = questions.filter((q) => q?.subject === question.subject && q?.source !== "import").length + 1;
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
 * 读最近 days 天（含今天）的缓存题，可选按科目 / 文件夹过滤，新题在前。
 * folder：文件夹 id = 只回该文件夹的题；"none" = 只回未分组的题；缺省不过滤。
 */
export async function readKaoyanHistory({ subject, folder, days = 7, limit = 100 } = {}) {
  const dir = await resolveStoreDir();
  const from = new Date();
  from.setDate(from.getDate() - (Math.max(1, days) - 1));
  const cutoff = todayKey(from);
  let names = [];
  try {
    // 目录列一次再按日期过滤，比逐日 stat 快得多（days 拉满时也就几百个条目）
    names = (await fs.promises.readdir(dir))
      .map((n) => (/^(\d{4}-\d{2}-\d{2})\.json$/.exec(n)?.[1] ?? ""))
      .filter((d) => d && d >= cutoff)
      .sort()
      .reverse();
  } catch {
    names = [];
  }
  const perDay = await Promise.all(
    names.map(async (date) => {
      try {
        const dayQs = await readDayQuestions(dir, date);
        // seq 分配（2026-11-03）之前落的老题没有 seq：按当天文件顺序（即生成顺序）按科目补算。
        // MD 导入的题（source:"import"）没有「当天第几题」的概念，不参与补算
        const counters = new Map();
        return dayQs.map((q) => {
          if (!q || q.seq != null || q.source === "import") return q;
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
  if (folder === "none") all = all.filter((q) => !q?.folder);
  else if (folder) all = all.filter((q) => q?.folder === folder);
  all.sort((a, b) => String(b.generatedAt || "").localeCompare(String(a.generatedAt || "")));
  return { dir, questions: all.slice(0, limit) };
}

/* ---------- 题库文件夹：<my_data>/kaoyan_quiz/folders.json ----------
 * 题本身还在日文件里，靠记录上的 folder 字段归属；没这个字段 = 「未分组」。 */

function foldersFilePath(dir) {
  return path.join(dir, "folders.json");
}

async function readFoldersFile(dir) {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(foldersFilePath(dir), "utf8"));
    return Array.isArray(parsed?.folders) ? parsed.folders : [];
  } catch (err) {
    if (err && err.code === "ENOENT") return [];
    throw err;
  }
}

async function writeFoldersFile(dir, folders) {
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(foldersFilePath(dir), `${JSON.stringify({ folders }, null, 2)}\n`, "utf8");
}

function cleanFolderName(name) {
  return String(name || "").replace(/[\r\n]+/g, " ").trim().slice(0, 60);
}

export async function listKaoyanFolders() {
  const dir = await resolveStoreDir();
  return { dir, folders: await readFoldersFile(dir) };
}

/** 收集某文件夹的全部子孙 id（不含自己），无 parent 字段的是顶层文件夹 */
function folderDescendants(folders, id) {
  const out = [];
  const walk = (pid) => {
    for (const f of folders) {
      if (f?.parent === pid && !out.includes(f.id)) {
        out.push(f.id);
        walk(f.id);
      }
    }
  };
  walk(id);
  return out;
}

export async function createKaoyanFolder(name, parent) {
  const clean = cleanFolderName(name);
  if (!clean) return { ok: false, reason: "文件夹名不能为空" };
  const dir = await resolveStoreDir();
  const folders = await readFoldersFile(dir);
  const pid = String(parent || "");
  if (pid) {
    if (!DRAFT_ID_RE.test(pid)) return { ok: false, reason: "父文件夹 id 不合法" };
    if (!folders.some((f) => f?.id === pid)) return { ok: false, reason: "父文件夹不存在" };
  }
  // 同一父级下不重名即可（不同父级允许同名，如多本书的「基础题」）
  if (folders.some((f) => f?.name === clean && String(f?.parent || "") === pid)) {
    return { ok: false, reason: `文件夹「${clean}」已存在` };
  }
  const folder = {
    id: `fd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: clean,
    ...(pid ? { parent: pid } : {}),
    createdAt: new Date().toISOString(),
  };
  folders.push(folder);
  await writeFoldersFile(dir, folders);
  return { ok: true, folder };
}

export async function renameKaoyanFolder(id, name) {
  if (!DRAFT_ID_RE.test(String(id || ""))) return { ok: false, reason: "文件夹 id 不合法" };
  const clean = cleanFolderName(name);
  if (!clean) return { ok: false, reason: "文件夹名不能为空" };
  const dir = await resolveStoreDir();
  const folders = await readFoldersFile(dir);
  const folder = folders.find((f) => f?.id === id);
  if (!folder) return { ok: false, reason: "文件夹不存在" };
  const pid = String(folder.parent || "");
  if (folders.some((f) => f?.id !== id && f?.name === clean && String(f?.parent || "") === pid)) {
    return { ok: false, reason: `文件夹「${clean}」已存在` };
  }
  folder.name = clean;
  await writeFoldersFile(dir, folders);
  return { ok: true, folder };
}

/** 删除文件夹（连同全部子文件夹）：题目不删，归属这些文件夹的记录 folder 字段清掉回到「未分组」（尽力而为） */
export async function deleteKaoyanFolder(id) {
  if (!DRAFT_ID_RE.test(String(id || ""))) return { ok: false, reason: "文件夹 id 不合法" };
  const dir = await resolveStoreDir();
  const folders = await readFoldersFile(dir);
  const idx = folders.findIndex((f) => f?.id === id);
  if (idx < 0) return { ok: false, reason: "文件夹不存在" };
  const doomed = new Set([id, ...folderDescendants(folders, id)]);
  const kept = folders.filter((f) => !doomed.has(f?.id));
  await writeFoldersFile(dir, kept);
  try {
    const names = (await fs.promises.readdir(dir)).filter((n) => /^(\d{4}-\d{2}-\d{2})\.json$/.test(n));
    for (const name of names) {
      const filePath = path.join(dir, name);
      let parsed;
      try {
        parsed = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
      } catch {
        continue;
      }
      const qs = Array.isArray(parsed?.questions) ? parsed.questions : null;
      if (!qs) continue;
      let changed = false;
      for (const q of qs) {
        if (q && q.folder && doomed.has(q.folder)) {
          delete q.folder;
          changed = true;
        }
      }
      if (changed) await fs.promises.writeFile(filePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
    }
  } catch {
    // 清归属失败不挡删除：文件夹已经没了，前端按未分组兜底
  }
  return { ok: true, id };
}

/* ---------- MD 导入的题目批量落盘 / 移动题目 ---------- */

/** 一次导入的题批量 append 到当天文件：source:"import"、origin=来源文件名、folder=归属文件夹。
 * 与出题 appendKaoyanQuestion 共用同一条串行链，避免并发写互相覆盖丢题。 */
export function appendImportedKaoyanQuestions({ subject, folder = "", origin = "", questions }) {
  const run = appendChain.then(() => doAppendImportedKaoyanQuestions({ subject, folder, origin, questions }));
  appendChain = run.catch(() => {});
  return run;
}

async function doAppendImportedKaoyanQuestions({ subject, folder, origin, questions }) {
  const list = (Array.isArray(questions) ? questions : []).filter((q) => q && String(q?.stem || "").trim());
  const date = todayKey();
  if (!list.length) return { date, count: 0, ids: [] };
  const dir = await resolveStoreDir();
  const dayQs = await readDayQuestions(dir, date);
  const importedAt = new Date().toISOString();
  const records = list.map((q) => ({
    id: `kq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}_${Math.random().toString(36).slice(2, 6)}`,
    date,
    generatedAt: importedAt,
    source: "import",
    ...(origin ? { origin: String(origin).slice(0, 200) } : {}),
    ...(folder ? { folder: String(folder) } : {}),
    ...q,
  }));
  const filePath = storeFilePath(dir, date);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(
    filePath,
    `${JSON.stringify({ date, questions: [...dayQs, ...records] }, null, 2)}\n`,
    "utf8",
  );
  return { date, count: records.length, ids: records.map((r) => r.id) };
}

/** 移动题目到文件夹（folder="" = 移回未分组）：扫日文件找到 id 改 folder 字段 */
export async function moveKaoyanQuestion(id, folder) {
  const cleanId = String(id || "");
  if (!DRAFT_ID_RE.test(cleanId)) return { ok: false, reason: "题目 id 不合法" };
  const folderId = String(folder || "");
  if (folderId && !DRAFT_ID_RE.test(folderId)) return { ok: false, reason: "文件夹 id 不合法" };
  const dir = await resolveStoreDir();
  if (folderId && !(await readFoldersFile(dir)).some((f) => f?.id === folderId)) {
    return { ok: false, reason: "目标文件夹不存在" };
  }
  let names = [];
  try {
    names = (await fs.promises.readdir(dir)).filter((n) => /^(\d{4}-\d{2}-\d{2})\.json$/.test(n)).sort().reverse();
  } catch {
    return { ok: false, reason: "题目目录不可读" };
  }
  for (const name of names) {
    const filePath = path.join(dir, name);
    let parsed;
    try {
      parsed = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
    } catch {
      continue;
    }
    const qs = Array.isArray(parsed?.questions) ? parsed.questions : null;
    if (!qs) continue;
    const target = qs.find((q) => q?.id === cleanId);
    if (!target) continue;
    if (folderId) target.folder = folderId;
    else delete target.folder;
    await fs.promises.writeFile(filePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
    return { ok: true, id: cleanId, folder: folderId, date: name.slice(0, 10) };
  }
  return { ok: false, reason: "找不到这道题" };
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

/** 批改完成后补写纸上红笔批注 / 进一步讲解：不动 review 正文、不重复记 review-events。
 *  annotations 存模型给的 0~100 百分比批注 + 截图对应的纸面矩形 meta，重开时按 meta 换算回纸面。 */
export async function updateKaoyanReviewExtras(id, patch = {}) {
  const cleanId = String(id || "");
  if (!DRAFT_ID_RE.test(cleanId)) return { ok: false, reason: "批改缓存 id 不合法" };
  const read = await readKaoyanReview(cleanId);
  if (!read.ok) return read;
  if (!read.record) return { ok: false, reason: "还没有批改结果" };
  const next = { ...read.record };
  const now = new Date().toISOString();
  if (patch.annotations !== undefined) {
    next.annotations = Array.isArray(patch.annotations) ? patch.annotations.slice(0, 60) : [];
    const m = patch.annotationMeta;
    next.annotationMeta =
      m && typeof m === "object"
        ? {
            x: Number.isFinite(Number(m.x)) ? Number(m.x) : 0,
            y: Number.isFinite(Number(m.y)) ? Number(m.y) : 0,
            w: Number.isFinite(Number(m.w)) && Number(m.w) > 0 ? Number(m.w) : 1,
            h: Number.isFinite(Number(m.h)) && Number(m.h) > 0 ? Number(m.h) : 1,
          }
        : null;
    next.annotatedAt = now;
  }
  if (patch.explanation !== undefined) {
    const text = String(patch.explanation || "").slice(0, 200_000);
    if (text.trim()) {
      next.explanation = {
        text,
        model: String(patch.explanationModel || "").slice(0, 120),
        at: now,
      };
    } else {
      delete next.explanation;
    }
  }
  const filePath = await reviewPath(cleanId);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return { ok: true, updatedAt: now };
}

/* ---------- 教学视频任务：草稿纸按钮下发，<my_data>/kaoyan_quiz/video-tasks/<题目id>-<时间戳>.json ---------- */

/** 草稿纸「AI 出教学视频」落底：每次下发一条，留任务单供排查；题面快照跟批改缓存同一套 id 校验 */
export async function recordKaoyanVideoTask({ id, subject, stem, choices, answer, analysis }) {
  const cleanId = String(id || "");
  if (!DRAFT_ID_RE.test(cleanId)) return { ok: false, reason: "视频任务 id 不合法" };
  const stemText = String(stem || "").slice(0, 20_000);
  if (!stemText.trim()) return { ok: false, reason: "题面为空" };
  const createdAt = new Date().toISOString();
  const clean = {
    id: cleanId,
    subject: VALID_SUBJECTS.has(subject) ? subject : null,
    stem: stemText,
    choices: Array.isArray(choices) ? choices.slice(0, 12) : null,
    answer: String(answer || "").slice(0, 20_000),
    analysis: String(analysis || "").slice(0, 40_000),
    status: "dispatched",
    createdAt,
  };
  const dir = path.join(await resolveStoreDir(), "video-tasks");
  const fileName = `${cleanId}-${createdAt.replace(/[:.]/g, "-")}.json`;
  const filePath = path.join(dir, fileName);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(filePath, `${JSON.stringify(clean, null, 2)}\n`, "utf8");
  return { ok: true, taskId: fileName.replace(/\.json$/, ""), createdAt, path: filePath };
}
