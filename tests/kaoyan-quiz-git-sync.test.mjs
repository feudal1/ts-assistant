import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { after, before, test } from "node:test";
import { syncKaoyanQuizAll, syncKaoyanQuizDay } from "../server/kaoyanQuizGit.mjs";

// 出题 git 备份测试：store 目录与仓库根都用 KAOYAN_QUIZ_STORE_DIR / KAOYAN_QUIZ_GIT_REPO_DIR
// 指到临时目录，真 git init 后验证镜像落盘 + commit + 不重复提交；
// 全程不碰真实 my_data 与 ts-assistant 仓库，也不联网（临时仓库无 remote，pushed 恒为 false）。

const execFileP = promisify(execFile);

let tmpRoot = "";
let storeDir = "";
let repoDir = "";
let fakeGitConfig = "";
const savedEnv = {};

function setEnv(name, value) {
  savedEnv[name] = process.env[name];
  process.env[name] = value;
}

async function gitInRepo(args) {
  const { stdout } = await execFileP("git", ["-C", repoDir, ...args]);
  return stdout.trim();
}

async function commitCount() {
  return Number(await gitInRepo(["rev-list", "--count", "HEAD"]));
}

function writeDayFile(date, questions) {
  fs.writeFileSync(
    path.join(storeDir, `${date}.json`),
    `${JSON.stringify({ date, questions }, null, 2)}\n`,
    "utf8",
  );
}

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kaoyan-quiz-git-"));
  storeDir = path.join(tmpRoot, "store");
  repoDir = path.join(tmpRoot, "repo");
  fs.mkdirSync(storeDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fakeGitConfig = path.join(tmpRoot, "gitconfig");
  fs.writeFileSync(fakeGitConfig, "", "utf8");
  setEnv("GIT_CONFIG_GLOBAL", fakeGitConfig);
  setEnv("GIT_CONFIG_SYSTEM", fakeGitConfig);
  setEnv("KAOYAN_QUIZ_STORE_DIR", storeDir);
  setEnv("KAOYAN_QUIZ_GIT_REPO_DIR", repoDir);
  await execFileP("git", ["-C", repoDir, "init"]);
  await execFileP("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
  await execFileP("git", ["-C", repoDir, "config", "user.name", "test"]);
});

after(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("非法日期直接跳过，不碰 git", async () => {
  const r = await syncKaoyanQuizDay("not-a-date");
  assert.equal(r.ok, false);
  assert.equal(r.skipped, true);
  assert.match(r.reason, /日期不合法/);
});

test("KAOYAN_QUIZ_GIT_SYNC=0 时整体跳过", async () => {
  setEnv("KAOYAN_QUIZ_GIT_SYNC", "0");
  try {
    const r = await syncKaoyanQuizDay("2026-11-03");
    assert.equal(r.skipped, true);
    assert.match(r.reason, /KAOYAN_QUIZ_GIT_SYNC/);
    const all = await syncKaoyanQuizAll();
    assert.equal(all.skipped, true);
  } finally {
    delete process.env.KAOYAN_QUIZ_GIT_SYNC;
  }
});

test("单天同步：镜像落盘 + 提交一次（无 remote 只本地提交）", async () => {
  writeDayFile("2026-11-03", [
    { subject: "math", stem: "题干甲" },
    { subject: "math", stem: "题干乙" },
    { subject: "english", stem: "题干丙" },
  ]);
  const r = await syncKaoyanQuizDay("2026-11-03");
  assert.equal(r.ok, true);
  assert.equal(r.committed, true);
  assert.equal(r.pushed, false);
  const mirror = fs.readFileSync(path.join(repoDir, "data", "kaoyan_quiz", "2026-11-03.json"), "utf8");
  assert.equal(mirror, fs.readFileSync(path.join(storeDir, "2026-11-03.json"), "utf8"));
  assert.equal(
    await gitInRepo(["log", "-1", "--format=%s"]),
    "chore(kaoyan-quiz): 同步 2026-11-03 出题记录（数学2题 英语1题）",
  );
  assert.equal(await commitCount(), 1);
});

test("内容没变不重复提交", async () => {
  const r = await syncKaoyanQuizDay("2026-11-03");
  assert.equal(r.ok, true);
  assert.equal(r.committed, false);
  assert.equal(await commitCount(), 1);
});

test("题目追加后再同步产生新提交", async () => {
  writeDayFile("2026-11-03", [
    { subject: "math", stem: "题干甲" },
    { subject: "math", stem: "题干乙" },
    { subject: "english", stem: "题干丙" },
    { subject: "mechanical", stem: "题干丁" },
  ]);
  const r = await syncKaoyanQuizDay("2026-11-03");
  assert.equal(r.ok, true);
  assert.equal(r.committed, true);
  assert.equal(await commitCount(), 2);
  assert.match(await gitInRepo(["log", "-1", "--format=%s"]), /机械1题/);
});

test("全量补同步：镜像所有日文件，一次提交", async () => {
  writeDayFile("2026-11-02", [{ subject: "math", stem: "前一天" }]);
  const r = await syncKaoyanQuizAll();
  assert.equal(r.ok, true);
  assert.deepEqual(r.dates, ["2026-11-02", "2026-11-03"]);
  assert.equal(r.total, 5);
  assert.equal(r.committed, true);
  assert.equal(await commitCount(), 3);
  assert.match(await gitInRepo(["log", "-1", "--format=%s"]), /2 天共 5 题/);
  assert.equal(fs.existsSync(path.join(repoDir, "data", "kaoyan_quiz", "2026-11-02.json")), true);
});
