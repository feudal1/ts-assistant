import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// 草稿纸批改模型（2026-12-13 用户要求）：默认 OpenCode Go 的 deepseek-v4.1-flash，
// 走 Go 的 OpenAI 兼容端点、带 x-opencode-session，带图批改也走这条而不是视觉兜底链。

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kaoyan-check-"));
process.env.MODEL_SETTINGS_DIR = tmpDir;
process.env.OPENCODE_GO_API_KEY = "test-opencode-go-key";

const { loadSettings, saveSettings, resolveSelection } = await import("../server/modelSettings.mjs");
const { chatWithFallback } = await import("../server/kaoyanQuiz.mjs");

const calls = [];
const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "批改结果：8/10" } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
});
after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("没设置过文件时批改默认 opencode-go:deepseek-v4.1-flash", async () => {
  const s = await loadSettings();
  assert.deepEqual(s.check, { provider: "opencode-go", model: "deepseek-v4.1-flash" });
  assert.deepEqual(await resolveSelection("check"), { provider: "opencode-go", model: "deepseek-v4.1-flash" });
});

test("批改选择能存能读，且不影响出题选择", async () => {
  await saveSettings({ check: { provider: "opencode-go", model: "deepseek-v4.1-flash" }, quiz: { provider: "default", model: "" } });
  const s = await loadSettings();
  assert.deepEqual(s.check, { provider: "opencode-go", model: "deepseek-v4.1-flash" });
  assert.deepEqual(s.quiz, { provider: "default", model: "" });
});

test("带图批改直接走 OpenCode Go 端点（不落视觉链），请求头与模型正确", async () => {
  calls.length = 0;
  const img = "data:image/png;base64,iVBORw0KGgo=";
  const out = await chatWithFallback({
    system: "批改",
    user: "看草稿",
    images: [img],
    modelSel: { provider: "opencode-go", model: "deepseek-v4.1-flash" },
  });
  assert.equal(out.model, "opencode-go:deepseek-v4.1-flash");
  assert.equal(out.content, "批改结果：8/10");
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, "https://opencode.ai/inference/go/openai/v1/chat/completions");
  assert.equal(init.headers["x-opencode-session"], "ts-assistant-kaoyan-check");
  assert.match(String(init.headers["User-Agent"]), /ts-assistant/);
  const body = JSON.parse(init.body);
  assert.equal(body.model, "deepseek-v4.1-flash");
  assert.equal(body.reasoning_effort, "low");
  assert.ok(body.max_tokens >= 8000, "思考型模型要留足 token");
  assert.ok(JSON.stringify(body.messages).includes("image_url"), "手写截图应一起发过去");
});
