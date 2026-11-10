import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { chatWithFallback } from "../server/kaoyanQuiz.mjs";
import { getSnapshot, saveSettings, writeQuizProviderKey } from "../server/modelSettings.mjs";

// 出题回退链测试：mock 全局 fetch，验证
// GLM 主链成功不碰备用 → 全挂后按 Wawazz → 招财猫回退 → 全挂汇总错误；
// Key 只回掩码；钉死模型 / 钉选 Ollama 不触发云端回退。
// 2026-11-10 起文本链含免费段（gongyi 公益 / OpenRouter :free）：mock 里
// rabbitapi.online 默认 404、gongyi 回落 personalModelIds 三个模型、op 无候选。
// 存储与 Key 都用 MODEL_SETTINGS_DIR / QUIZ_PROVIDER_KEY_DIR 指到临时目录，
// GLM 主链用 KAOYAN_CHAT_URL/KEY 指到 mock 端点，全程不碰真实配置。

let tmpDir = "";
const savedEnv = {};
const ENV_NAMES = ["KAOYAN_CHAT_URL", "KAOYAN_BASE_URL", "KAOYAN_API_KEY", "KAOYAN_MODEL", "MODEL_SETTINGS_DIR", "QUIZ_PROVIDER_KEY_DIR"];

// 每个用例自己 arm()：各端的应答（"ok" | 数字状态码）+ 调用记录
const calls = [];
let scenario = { glm: "ok", wawazz: 500, zhaocaimao: 500 };

function jsonResponse(content) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function mockFetch(url, options = {}) {
  const u = String(url);
  calls.push({ url: u, headers: options.headers || {} });
  const pick = (v) => (v === "ok" ? jsonResponse('{"stem":"x"}') : new Response("mock down", { status: v }));
  if (u.includes("mock-glm.test")) return Promise.resolve(pick(scenario.glm));
  if (u.includes("wawazz.xyz")) return Promise.resolve(pick(scenario.wawazz));
  if (u.includes("zhaocaimaoai.top")) return Promise.resolve(pick(scenario.zhaocaimao));
  if (u.includes("rabbitapi.online")) return Promise.resolve(pick(scenario.rabbit ?? 404));
  // Ollama 探测 / 调用一律当离线/失败处理
  return Promise.resolve(new Response("no", { status: 404 }));
}

async function arm(next) {
  scenario = { glm: "ok", wawazz: 500, zhaocaimao: 500, ...next };
  calls.length = 0;
}

const hostCalls = (host) => calls.filter((c) => c.url.includes(host));
const PROVIDER_HOSTS = ["wawazz.xyz", "zhaocaimaoai.top"];

const savedFetch = globalThis.fetch;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quiz-failover-test-"));
  for (const name of ENV_NAMES) {
    savedEnv[name] = process.env[name];
    delete process.env[name];
  }
  process.env.MODEL_SETTINGS_DIR = tmpDir;
  process.env.QUIZ_PROVIDER_KEY_DIR = path.join(tmpDir, "keys");
  // GLM 主链指到 mock 端点（loadRabbit 的 env 直连分支，不依赖真实 provider_config）
  process.env.KAOYAN_CHAT_URL = "https://mock-glm.test/v1/chat/completions";
  process.env.KAOYAN_API_KEY = "glm-key";
  globalThis.fetch = mockFetch;
});

after(async () => {
  for (const name of ENV_NAMES) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  globalThis.fetch = savedFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("GLM 主链成功时不请求备用服务", async () => {
  await arm({ glm: "ok" });
  const { content, model } = await chatWithFallback({ system: "s", user: "u" });
  assert.match(content, /stem/);
  assert.match(model, /glm-5\.2/);
  for (const host of PROVIDER_HOSTS) assert.equal(hostCalls(host).length, 0, host);
});

test("GLM 全挂后回退 Wawazz，成功则不再试招财猫", async () => {
  await arm({ glm: 500, wawazz: "ok", zhaocaimao: "ok" });
  await writeQuizProviderKey("wawazz", "sk-wawazz-1234");
  await writeQuizProviderKey("zhaocaimao", "sk-zcm-5678");
  const { model } = await chatWithFallback({ system: "s", user: "u" });
  assert.equal(model, "wawazz:gpt-6.1-sol");
  assert.equal(hostCalls("mock-glm.test").length, 4, "主链 4 个模型都试过");
  assert.equal(hostCalls("wawazz.xyz").length, 1);
  assert.equal(hostCalls("zhaocaimaoai.top").length, 0, "Wawazz 成功就不碰招财猫");
  assert.equal(
    hostCalls("wawazz.xyz")[0].headers.Authorization,
    "Bearer sk-wawazz-1234",
    "备用服务要带上本机存的 Key",
  );
});

test("Wawazz 也挂才按顺序试招财猫", async () => {
  await arm({ glm: 500, wawazz: 502, zhaocaimao: "ok" });
  const { model } = await chatWithFallback({ system: "s", user: "u" });
  assert.equal(model, "zhaocaimao:gpt-6.1-sol");
  const firstWawazz = calls.findIndex((c) => c.url.includes("wawazz.xyz"));
  const firstZcm = calls.findIndex((c) => c.url.includes("zhaocaimaoai.top"));
  assert.ok(firstWawazz >= 0 && firstZcm > firstWawazz, "先 Wawazz 后招财猫");
});

test("主链与备用全挂时汇总各段错误", async () => {
  await arm({ glm: 500, wawazz: 500, zhaocaimao: 500 });
  await assert.rejects(
    () => chatWithFallback({ system: "s", user: "u" }),
    (err) => {
      assert.match(err.message, /出题云端链与备用服务都不可用/);
      assert.match(err.message, /mock-glm\.test:glm-5\.2：出题接口 glm-5\.2 500/);
      assert.match(err.message, /wawazz:gpt-6\.1-sol：出题接口 gpt-6\.1-sol 500/);
      assert.match(err.message, /zhaocaimao:gpt-6\.1-sol：出题接口 gpt-6\.1-sol 500/);
      return true;
    },
  );
});

test("没配 Key 的备用服务跳过并注明原因", async () => {
  await arm({ glm: 500, wawazz: "ok" });
  await writeQuizProviderKey("wawazz", "");
  await writeQuizProviderKey("zhaocaimao", "");
  await assert.rejects(
    () => chatWithFallback({ system: "s", user: "u" }),
    /wawazz：未配 API Key，跳过；zhaocaimao：未配 API Key，跳过/,
  );
  assert.equal(hostCalls("wawazz.xyz").length, 0);
});

test("Key 只以掩码出现在快照与设置文件里", async () => {
  await arm({});
  const raw = "sk-secret-abc999";
  const saved = await writeQuizProviderKey("wawazz", raw);
  assert.equal(saved.configured, true);
  assert.equal(saved.masked, "********c999");
  const snap = await getSnapshot();
  assert.equal(snap.quizProviderKeys.wawazz.configured, true);
  assert.equal(snap.quizProviderKeys.wawazz.masked, "********c999");
  const snapText = JSON.stringify(snap);
  assert.ok(!snapText.includes(raw), "快照绝不能带原文 Key");
  // 先保存一次设置，验证落盘的 model-settings.json 也不含 Key
  await saveSettings({});
  const storeText = fs.readFileSync(path.join(tmpDir, "model-settings.json"), "utf8");
  assert.ok(!storeText.includes(raw), "模型设置文件里不能有 Key");
  const keyFile = fs.readFileSync(path.join(tmpDir, "keys", "wawazz.json"), "utf8");
  assert.ok(keyFile.includes(raw), "Key 原文只落独立 Key 文件");
});

test("钉死云模型仍是首选，失败后照样回退 Wawazz", async () => {
  await arm({ glm: 500, wawazz: "ok" });
  await writeQuizProviderKey("wawazz", "sk-wawazz-1234");
  const { model } = await chatWithFallback({
    system: "s",
    user: "u",
    modelSel: { provider: "default", model: "glm-5.2" },
  });
  assert.equal(model, "wawazz:gpt-6.1-sol");
  assert.equal(hostCalls("mock-glm.test").length, 1, "钉选只试钉的那个模型，不进降级链");
});

test("钉选云模型与备用全挂时错误逐候选列出", async () => {
  await arm({ glm: 500, wawazz: 500, zhaocaimao: 500 });
  await assert.rejects(
    () =>
      chatWithFallback({
        system: "s",
        user: "u",
        modelSel: { provider: "default", model: "glm-5.2" },
      }),
    /mock-glm\.test:glm-5\.2：出题接口 glm-5\.2 500/,
  );
});

test("钉选本地 Ollama 失败不悄悄切云端", async () => {
  await arm({ glm: "ok", wawazz: "ok" });
  await writeQuizProviderKey("wawazz", "sk-wawazz-1234");
  await assert.rejects(
    () => chatWithFallback({ system: "s", user: "u", modelSel: { provider: "ollama", model: "qwen3:4b" } }),
    /Ollama 模型 qwen3:4b 调用失败/,
  );
  for (const host of PROVIDER_HOSTS) assert.equal(hostCalls(host).length, 0, host);
});

test("未知备用供应商写 Key 直接拒绝", async () => {
  await arm({});
  await assert.rejects(() => writeQuizProviderKey("nope", "sk-x"), /未知出题备用供应商/);
});

// 注意：本用例会写 quizLastGoodFree（模块级），必须放最后——
// 之后的用例若再调 chatWithFallback 会看到它排在链首。
test("上次成功的免费模型下次提链首", async () => {
  await arm({ glm: 500, rabbit: "ok", wawazz: "ok" });
  const first = await chatWithFallback({
    system: "s",
    user: "u",
    modelSel: { provider: "default", model: "glm-5.2" },
  });
  assert.match(first.model, /^gongyi:/);
  calls.length = 0;
  await chatWithFallback({
    system: "s",
    user: "u",
    modelSel: { provider: "default", model: "glm-5.2" },
  });
  const firstCompletion = calls.find((c) => c.url.endsWith("/chat/completions"));
  assert.ok(
    firstCompletion?.url.includes("rabbitapi.online"),
    "赢家提首后首个 chat 请求就是免费模型",
  );
});
