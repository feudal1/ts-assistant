import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isValidQuizDate, resolveStoreDir } from "./kaoyanQuizStore.mjs";

/**
 * 出题记录 git 备份：把 <my_data>/kaoyan_quiz/YYYY-MM-DD.json 镜像进仓库
 * data/kaoyan_quiz/ 并 commit + push。出题接口每落一题触发一次（后台串行、
 * 尽力而为，失败只打日志不影响出题）；POST /api/kaoyan/sync-git 可手动全量补同步。
 * 只同步题目日文件：草稿/批改含图片 data URL 大数据，刻意不入库。
 * KAOYAN_QUIZ_GIT_SYNC=0 整体关闭。
 */

const execFileP = promisify(execFile);

/** 仓库根与镜像目录：KAOYAN_QUIZ_GIT_REPO_DIR 覆盖（测试用，指到临时 git 仓库） */
function repoRoot() {
  return process.env.KAOYAN_QUIZ_GIT_REPO_DIR || fileURLToPath(new URL("..", import.meta.url));
}

function mirrorDir() {
  return path.join(repoRoot(), "data", "kaoyan_quiz");
}

const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const GIT_TIMEOUT_MS = 120_000;

const SUBJECT_LABELS = { math: "数学", english: "英语", mechanical: "机械" };

/* git add/commit/push 串行化：并发出题时避免互相踩 */
let syncChain = Promise.resolve();
function runExclusive(fn) {
  const run = syncChain.then(fn, fn);
  syncChain = run.then(
    () => {},
    () => {},
  );
  return run;
}

async function git(args) {
  try {
    const { stdout } = await execFileP("git", ["-C", repoRoot(), ...args], {
      timeout: GIT_TIMEOUT_MS,
    });
    return { ok: true, stdout: stdout.trim() };
  } catch (err) {
    return { ok: false, error: err, stdout: String(err?.stdout || "").trim() };
  }
}

function errText(err) {
  return err instanceof Error ? err.message : String(err);
}

async function writeMirrorFile(date, text) {
  const dir = mirrorDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const dest = path.join(dir, `${date}.json`);
  let current = null;
  try {
    current = await fs.promises.readFile(dest, "utf8");
  } catch {
    // 镜像还没有这份文件
  }
  if (current !== text) await fs.promises.writeFile(dest, text, "utf8");
}

function summarizeDay(text) {
  try {
    const parsed = JSON.parse(text);
    const questions = Array.isArray(parsed?.questions) ? parsed.questions : [];
    const bySubject = new Map();
    for (const q of questions) {
      const label = SUBJECT_LABELS[q?.subject] || String(q?.subject || "未知");
      bySubject.set(label, (bySubject.get(label) || 0) + 1);
    }
    const detail = [...bySubject].map(([label, n]) => `${label}${n}题`).join(" ");
    return { total: questions.length, detail };
  } catch {
    return { total: 0, detail: "" };
  }
}

/** 只提交镜像目录（commit 带 pathspec），不碰工作区里用户暂存的其他改动 */
async function commitAndPush(message) {
  const dir = mirrorDir();
  const relMirror = path.relative(repoRoot(), dir).split(path.sep).join("/");
  const added = await git(["add", relMirror]);
  if (!added.ok) return { committed: false, pushed: false, error: `git add 失败: ${errText(added.error)}` };

  const status = await git(["status", "--porcelain", "--", relMirror]);
  if (!status.ok) return { committed: false, pushed: false, error: `git status 失败: ${errText(status.error)}` };
  let committed = false;
  if (status.stdout) {
    const done = await git(["commit", "-m", message, "--", relMirror]);
    if (!done.ok) return { committed: false, pushed: false, error: `git commit 失败: ${errText(done.error)}` };
    committed = true;
  }

  const remote = await git(["remote", "get-url", "origin"]);
  if (!remote.ok) return { committed, pushed: false };
  // 本地超前先 rebase（autostash 保住工作区）；冲突时退回 rebase 保住本地提交，下次再试
  const pull = await git(["pull", "--rebase", "--autostash"]);
  if (!pull.ok) {
    await git(["rebase", "--abort"]);
    return { committed, pushed: false, error: `git pull --rebase 失败: ${errText(pull.error)}` };
  }
  const push = await git(["push"]);
  if (!push.ok) return { committed, pushed: false, error: `git push 失败: ${errText(push.error)}` };
  return { committed, pushed: true };
}

async function doSyncDay(date) {
  try {
    const storeDir = await resolveStoreDir();
    const text = await fs.promises.readFile(path.join(storeDir, `${date}.json`), "utf8");
    await writeMirrorFile(date, text);
    const { detail } = summarizeDay(text);
    const result = await commitAndPush(`chore(kaoyan-quiz): 同步 ${date} 出题记录（${detail || "空"}）`);
    return { ok: !result.error, date, ...result };
  } catch (err) {
    return { ok: false, date, error: errText(err) };
  }
}

/** 单天同步：日期不合法或被 KAOYAN_QUIZ_GIT_SYNC=0 关闭时直接跳过，不碰 git */
export async function syncKaoyanQuizDay(date) {
  if (!isValidQuizDate(date)) return { ok: false, skipped: true, reason: `日期不合法: ${date}` };
  if (process.env.KAOYAN_QUIZ_GIT_SYNC === "0") {
    return { ok: false, skipped: true, reason: "KAOYAN_QUIZ_GIT_SYNC=0" };
  }
  return runExclusive(() => doSyncDay(date));
}

async function doSyncAll() {
  try {
    const storeDir = await resolveStoreDir();
    const names = (await fs.promises.readdir(storeDir)).filter((n) => DAY_FILE_RE.test(n)).sort();
    if (!names.length) return { ok: true, dates: [], committed: false, pushed: false };
    let total = 0;
    for (const name of names) {
      const text = await fs.promises.readFile(path.join(storeDir, name), "utf8");
      await writeMirrorFile(DAY_FILE_RE.exec(name)[1], text);
      total += summarizeDay(text).total;
    }
    const message = `chore(kaoyan-quiz): 同步出题记录 ${names.length} 天共 ${total} 题`;
    const result = await commitAndPush(message);
    return { ok: !result.error, dates: names.map((n) => n.slice(0, 10)), total, ...result };
  } catch (err) {
    return { ok: false, error: errText(err) };
  }
}

/** 全量补同步：镜像存储目录里所有日文件后一次 commit + push（手动接口用，直接 await） */
export async function syncKaoyanQuizAll() {
  if (process.env.KAOYAN_QUIZ_GIT_SYNC === "0") {
    return { ok: false, skipped: true, reason: "KAOYAN_QUIZ_GIT_SYNC=0" };
  }
  return runExclusive(doSyncAll);
}
