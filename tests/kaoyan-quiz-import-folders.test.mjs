import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  appendImportedKaoyanQuestions,
  createKaoyanFolder,
  deleteKaoyanFolder,
  listKaoyanFolders,
  moveKaoyanQuestion,
  readKaoyanHistory,
  renameKaoyanFolder,
} from "../server/kaoyanQuizStore.mjs";
import { splitKaoyanQuestionsFromMd, splitMdIntoChunks } from "../server/kaoyanQuiz.mjs";

// MD 导入拆题 + 题库文件夹测试：存储全部指到临时目录（KAOYAN_QUIZ_STORE_DIR /
// MODEL_SETTINGS_DIR），AI 调用 mock 全局 fetch 指 KAOYAN_CHAT_URL，不碰真实数据与网络。

let tmpDir = "";
const savedEnv = {};
const ENV_NAMES = [
  "KAOYAN_QUIZ_STORE_DIR",
  "MODEL_SETTINGS_DIR",
  "KAOYAN_CHAT_URL",
  "KAOYAN_BASE_URL",
  "KAOYAN_API_KEY",
  "KAOYAN_MODEL",
];

// 拆题 mock：按调用次序吐预设应答（"ok" = 一道选择题 | 数字 = 状态码）
const calls = [];
let script = ["ok"];

function jsonResponse(content) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function splitPayload(questions) {
  return jsonResponse(JSON.stringify({ questions }));
}

function mockFetch(url, options = {}) {
  const u = String(url);
  calls.push({ url: u, body: options.body ? JSON.parse(options.body) : null });
  // 应答步进只按主链端点调用计数（免费段探测调用不挤占序号）
  const splitCallCount = calls.filter((c) => c.url.includes("mock-split.test")).length;
  const step = script[Math.min(splitCallCount - 1, script.length - 1)];
  if (u.includes("mock-split.test")) {
    if (typeof step === "number") return Promise.resolve(new Response("mock down", { status: step }));
    return Promise.resolve(
      splitPayload([
        {
          stem: `第${calls.length}题：已知函数 \\(f(x)=x^2\\)，求导。`,
          choices: ["A. \\(2x\\)", "B. \\(x\\)", "C. \\(x^3/3\\)", "D. \\(2x^2\\)"],
          answer: "A",
          analysis: "幂函数求导。",
          copyText: "",
        },
        { stem: `第${calls.length}题（填空）：____ 是我出的小题。`, choices: null, answer: "（资料未提供）", analysis: "（资料未提供）", copyText: "" },
      ]),
    );
  }
  return Promise.resolve(new Response("no", { status: 404 }));
}

const savedFetch = globalThis.fetch;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quiz-import-folders-test-"));
  for (const name of ENV_NAMES) {
    savedEnv[name] = process.env[name];
    delete process.env[name];
  }
  process.env.KAOYAN_QUIZ_STORE_DIR = path.join(tmpDir, "quiz");
  process.env.MODEL_SETTINGS_DIR = path.join(tmpDir, "settings");
  process.env.KAOYAN_CHAT_URL = "https://mock-split.test/v1/chat/completions";
  process.env.KAOYAN_API_KEY = "mock-key";
  globalThis.fetch = mockFetch;
});

after(async () => {
  globalThis.fetch = savedFetch;
  for (const name of ENV_NAMES) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("文件夹 CRUD：建/重名/改名/删，名字清理", async () => {
  const created = await createKaoyanFolder("线性代数");
  assert.ok(created.ok);
  assert.match(created.folder.id, /^fd_/);
  assert.equal((await listKaoyanFolders()).folders.length, 1);

  const dup = await createKaoyanFolder("线性代数");
  assert.equal(dup.ok, false);
  const empty = await createKaoyanFolder("  \n ");
  assert.equal(empty.ok, false);

  const renamed = await renameKaoyanFolder(created.folder.id, "  概率论 ");
  assert.ok(renamed.ok);
  assert.equal(renamed.folder.name, "概率论");
  const badId = await renameKaoyanFolder("no-such", "x");
  assert.equal(badId.ok, false);
});

test("导入题落盘：source/origin/folder 字段 + history 文件夹过滤", async () => {
  const folder = (await createKaoyanFolder("高数题库")).folder;
  const saved = await appendImportedKaoyanQuestions({
    subject: "math",
    folder: folder.id,
    origin: "习题.md",
    questions: [
      { subject: "math", difficulty: null, stem: "导入题一", choices: null, answer: "A", analysis: "解析", copyText: "导入题一" },
      { subject: "math", difficulty: null, stem: "导入题二", choices: null, answer: "B", analysis: "解析", copyText: "导入题二" },
      { stem: "   " }, // 空题干被丢弃
    ],
  });
  assert.equal(saved.count, 2);

  // 同一天混一道普通生成的题（无 folder、无 source、无 seq）验证过滤与补算
  const { appendKaoyanQuestion } = await import("../server/kaoyanQuizStore.mjs");
  await appendKaoyanQuestion({ subject: "math", difficulty: "easy", stem: "生成的题", choices: null, answer: "C", analysis: "", copyText: "" });

  const all = await readKaoyanHistory({ subject: "math", days: 1, limit: 50 });
  assert.equal(all.questions.length, 3);

  const inFolder = await readKaoyanHistory({ subject: "math", folder: folder.id, days: 1, limit: 50 });
  assert.deepEqual(
    inFolder.questions.map((q) => q.stem).sort(),
    ["导入题一", "导入题二"],
  );
  for (const q of inFolder.questions) {
    assert.equal(q.source, "import");
    assert.equal(q.origin, "习题.md");
    assert.equal(q.seq, undefined); // 导入题不补算 seq
  }
  const ungrouped = await readKaoyanHistory({ subject: "math", folder: "none", days: 1, limit: 50 });
  assert.deepEqual(ungrouped.questions.map((q) => q.stem), ["生成的题"]);
  assert.equal(ungrouped.questions[0].seq, 1); // 只有生成的题参与 seq 补算
});

test("移动题目：挪进文件夹 / 挪回未分组 / 找不到报错", async () => {
  const folder = (await createKaoyanFolder("挪动测试")).folder;
  const { ids } = await appendImportedKaoyanQuestions({
    subject: "math",
    origin: "x.md",
    questions: [{ subject: "math", difficulty: null, stem: "要挪的题", choices: null, answer: "", analysis: "", copyText: "" }],
  });
  const moved = await moveKaoyanQuestion(ids[0], folder.id);
  assert.ok(moved.ok);
  const inFolder = await readKaoyanHistory({ subject: "math", folder: folder.id, days: 1, limit: 10 });
  assert.equal(inFolder.questions.length, 1);

  const back = await moveKaoyanQuestion(ids[0], "");
  assert.ok(back.ok);
  assert.equal((await readKaoyanHistory({ subject: "math", folder: folder.id, days: 1, limit: 10 })).questions.length, 0);

  const missing = await moveKaoyanQuestion("kq_nope", folder.id);
  assert.equal(missing.ok, false);
});

test("删除文件夹：题目回到未分组，题目本身不删", async () => {
  const folder = (await createKaoyanFolder("会删的")).folder;
  await appendImportedKaoyanQuestions({
    subject: "english",
    folder: folder.id,
    origin: "y.md",
    questions: [{ subject: "english", difficulty: null, stem: "孤儿题", choices: null, answer: "", analysis: "", copyText: "" }],
  });
  const del = await deleteKaoyanFolder(folder.id);
  assert.ok(del.ok);
  assert.equal((await listKaoyanFolders()).folders.some((f) => f.id === folder.id), false);
  const all = await readKaoyanHistory({ subject: "english", days: 1, limit: 10 });
  assert.equal(all.questions.length, 1);
  assert.equal(all.questions[0].folder, undefined);
});

test("splitMdIntoChunks：短文单块 / 空行分块不超限 / 超长段硬切 / 空文", () => {
  assert.deepEqual(splitMdIntoChunks("  "), []);
  assert.deepEqual(splitMdIntoChunks("短内容"), ["短内容"]);

  const paras = Array.from({ length: 8 }, (_, i) => `第${i}段内容。${"字".repeat(150)}`);
  const chunks = splitMdIntoChunks(paras.join("\n\n"), 400);
  assert.ok(chunks.length > 1);
  for (const c of chunks) assert.ok(c.length <= 400, `块超长：${c.length}`);
  // 段不被拦腰截断（除硬切外）
  for (const p of paras) assert.ok(chunks.some((c) => c.includes(p)), "段落丢了");

  const huge = "超".repeat(900);
  const hard = splitMdIntoChunks(huge, 400);
  assert.equal(hard.length, 3);
  assert.deepEqual(hard.join(""), huge);
});

test("splitKaoyanQuestionsFromMd：清洗选项前缀 / copyText 兜底 / difficulty=null", async () => {
  calls.length = 0;
  script = ["ok"];
  const { questions, model, errors } = await splitKaoyanQuestionsFromMd({ content: "一小段资料", subject: "math" });
  // 免费段候选探测（gongyi/op 的 /v1/models 与模型调用）也算调用，只数主链端点
  const splitCalls = () => calls.filter((c) => c.url.includes("mock-split.test"));
  assert.equal(splitCalls().length, 1);
  assert.ok(model);
  assert.deepEqual(errors, []);
  assert.equal(questions.length, 2);
  const q = questions[0];
  assert.equal(q.subject, "math");
  assert.equal(q.difficulty, null);
  assert.deepEqual(
    q.choices.map((c) => `${c.key}.${c.text}`),
    ["A.\\(2x\\)", "B.\\(x\\)", "C.\\(x^3/3\\)", "D.\\(2x^2\\)"],
  );
  assert.ok(q.copyText.includes("已知函数")); // copyText 空 → 服务器用题干加选项补
  assert.equal(questions[1].choices, null);

  // max_tokens 放宽到 8000 传进请求体（extraBody 透传）
  assert.equal(splitCalls()[0].body.max_tokens, 8000);
});

test("splitKaoyanQuestionsFromMd：长文分块逐块调模型，块间并发但每块一次", async () => {
  calls.length = 0;
  script = ["ok"];
  const paras = Array.from({ length: 10 }, (_, i) => `题干${i}。${"内容".repeat(500)}`);
  const content = paras.join("\n\n");
  const { questions } = await splitKaoyanQuestionsFromMd({ content, subject: "math" });
  const splitCalls = calls.filter((c) => c.url.includes("mock-split.test"));
  assert.equal(splitCalls.length, splitMdIntoChunks(content).length);
  assert.equal(questions.length, splitCalls.length * 2);
});

test("splitKaoyanQuestionsFromMd：部分块失败带 errors，全部失败抛错", async () => {
  calls.length = 0;
  script = ["ok", 500];
  const paras = Array.from({ length: 4 }, (_, i) => `题干${i}。${"内容".repeat(500)}`);
  const content = paras.join("\n\n");
  const { questions, errors } = await splitKaoyanQuestionsFromMd({ content, subject: "math" });
  assert.ok(questions.length > 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /拆题失败/);

  calls.length = 0;
  script = [500];
  await assert.rejects(() => splitKaoyanQuestionsFromMd({ content: "一段资料", subject: "math" }), /拆题失败/);
});
