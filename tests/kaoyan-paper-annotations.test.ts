import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// AI 草稿纸红笔批注：先让 AI 对着带 0~100 网格的手写截图报位置，再换算成纸面坐标画在纸上；
// 「针对手写部分进一步讲解」把批改意见 + 纸上批注再交给 AI 细讲。
// 测试全 mock fetch，不联网。

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kaoyan-paper-"));
process.env.MODEL_SETTINGS_DIR = tmpDir;
process.env.KAOYAN_QUIZ_STORE_DIR = path.join(tmpDir, "store");
process.env.OPENCODE_GO_API_KEY = "test-opencode-go-key";

const server = await import("../server/kaoyanQuiz.mjs");
const helpers = await import("../src/kaoyanPaperAnnotations");

type Call = { url: string; init: RequestInit };
const calls: Call[] = [];
const realFetch = globalThis.fetch;

before(() => {
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const body = JSON.parse(String(init.body || "{}"));
    const system = String(
      (body.messages as { role?: string; content?: unknown }[] | undefined)?.find((m) => m.role === "system")
        ?.content ?? "",
    );
    const content = system.includes("百分比坐标网格")
      ? '{"annotations":[{"type":"circle","x":40,"y":30,"r":8},{"type":"text","x":55,"y":45,"text":"这里漏了方差"}]}'
      : "进一步讲解：先算 E(X)，再把方差展开……";
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
});

after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const modelSel = { provider: "opencode-go", model: "deepseek-v4.1-flash" };
const draftImage = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

test("批注坐标归一化：百分比 / 小数 / 0~1000 / 轻微超界截断 / 别名 / 上限", () => {
  const pct = server.normalizePaperAnnotations({
    annotations: [
      { type: "circle", x: 40, y: 30, r: 8 },
      { type: "text", x: 55, y: 45, text: "这里漏了方差" },
      { kind: "tick", x: 70, y: 20 },
      { type: "√", x: 12, y: 8 },
      { type: "underline", x1: 20, y1: 35, x2: 60, y2: 35 },
    ],
  });
  assert.equal(pct.length, 5);
  assert.deepEqual(pct[0], { type: "circle", x: 40, y: 30, r: 8 });
  assert.equal(pct[2].type, "check");
  assert.equal(pct[3].type, "check");

  const frac = server.normalizePaperAnnotations([{ type: "circle", x: 0.4, y: 0.3, r: 0.08 }]);
  assert.equal(frac[0].x, 40);
  assert.equal(frac[0].r, 8);

  const permille = server.normalizePaperAnnotations([{ type: "text", x: 550, y: 450, text: "x" }]);
  assert.equal(permille[0].x, 55);
  assert.equal(permille[0].y, 45);

  const clamp = server.normalizePaperAnnotations([{ type: "cross", x: 105, y: -5 }]);
  assert.equal(clamp[0].x, 100);
  assert.equal(clamp[0].y, 0);
});

test("批注总数上限 12，坏项丢弃", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ type: "cross", x: i * 4, y: 10 }));
  assert.equal(server.normalizePaperAnnotations(many).length, 12);
  assert.deepEqual(server.normalizePaperAnnotations([{ type: "circle", x: "a" }, { type: "?" }]), []);
});

test("parsePaperAnnotations 能吃代码块 / 前后带解释的 JSON", () => {
  const fenced = server.parsePaperAnnotations(
    '好的，批注如下：\n```json\n{"annotations":[{"type":"check","x":70,"y":20}]}\n```\n',
  );
  assert.equal(fenced.length, 1);
  assert.equal(fenced[0].type, "check");
  assert.deepEqual(server.parsePaperAnnotations("这里没有 JSON"), []);
});

test("annotateKaoyanPaper：带图请求 + 提示词要求坐标网格，返回换算前批注", async () => {
  calls.length = 0;
  const out = await server.annotateKaoyanPaper({
    subject: "math",
    stem: "设 X~N(0,1)，求 E(X^2+2X+1)。",
    answer: "B. 2",
    analysis: "",
    draft: "",
    draftImage,
    review: "手写转写：送分。得分 2/10。",
    modelSel,
  });
  assert.equal(out.annotations.length, 2);
  assert.equal(out.annotations[0].type, "circle");
  assert.equal(out.annotations[1].text, "这里漏了方差");
  assert.equal(out.model, "opencode-go:deepseek-v4.1-flash");
  assert.equal(calls.length, 1);
  const body = JSON.parse(String(calls[0].init.body));
  const system = String(body.messages.find((m: { role: string }) => m.role === "system")?.content ?? "");
  const user = JSON.stringify(body.messages.find((m: { role: string }) => m.role === "user")?.content ?? "");
  assert.match(system, /百分比坐标网格/);
  assert.match(system, /circle/);
  assert.match(system, /0~100/);
  assert.ok(JSON.stringify(body.messages).includes("image_url"), "带网格的手写截图应发给视觉模型");
  assert.match(user, /批改意见/);
});

test("explainKaoyanWork：针对手写部分 + 纸上批注进一步讲解，零基础标准", async () => {
  calls.length = 0;
  const out = await server.explainKaoyanWork({
    subject: "math",
    stem: "设 X~N(0,1)，求 E(X^2+2X+1)。",
    answer: "B. 2",
    analysis: "",
    draft: "",
    draftImage,
    review: "手写转写：送分。得分 2/10。",
    annotations: [
      { type: "circle", x: 40, y: 30, r: 8, note: "这里没写完" },
      { type: "text", x: 55, y: 45, text: "这里漏了方差" },
    ],
    modelSel,
  });
  assert.match(out.explanation, /进一步讲解/);
  assert.equal(calls.length, 1);
  const body = JSON.parse(String(calls[0].init.body));
  const system = String(body.messages.find((m: { role: string }) => m.role === "system")?.content ?? "");
  const user = JSON.stringify(body.messages.find((m: { role: string }) => m.role === "user")?.content ?? "");
  assert.match(system, /手写部分做进一步讲解/);
  assert.match(system, /红笔批注/);
  assert.match(system, /零基础|基础薄弱/);
  assert.match(user, /红圈：这里没写完/);
  assert.match(user, /红字「这里漏了方差」/);
  assert.ok(JSON.stringify(body.messages).includes("image_url"), "讲解也带手写截图");
});

test("客户端换算：百分比 → 纸面像素，可存可读回", () => {
  const ai = helpers.parsePaperAnnotations(
    '```json\n{"annotations":[{"type":"circle","x":50,"y":25,"r":10},{"type":"text","x":10,"y":20,"text":"检查这里"}]}\n```',
  );
  const mapped = helpers.mapAnnotationsToPaper(ai, { x: 100, y: 50, w: 400, h: 200 });
  assert.equal(mapped.length, 2);
  const circle = mapped[0];
  assert.equal(circle.kind, "circle");
  if (circle.kind === "circle") {
    assert.equal(circle.x, 300);
    assert.equal(circle.y, 100);
    assert.equal(circle.r, 40);
  }
  const text = mapped[1];
  if (text.kind === "text") {
    assert.equal(text.x, 140);
    assert.equal(text.y, 90);
  }
  const restored = helpers.sanitizeStoredPaperAnnotations(JSON.parse(JSON.stringify(mapped)));
  assert.equal(restored.length, mapped.length);
  assert.equal(restored[0].id, mapped[0].id);
  assert.deepEqual(helpers.sanitizeStoredPaperAnnotations([{ kind: "circle" }, null, "bad"]), []);
});

test("批改缓存保存纸上批注与进一步讲解，且不重复追加批改事件", async () => {
  const store = await import("../server/kaoyanQuizStore.mjs");
  const id = "paper-test-1";
  const w = await store.writeKaoyanReview({ id, subject: "math", model: "m", review: "批改正文" });
  assert.equal(w.ok, true);
  const a = await store.updateKaoyanReviewExtras(id, {
    annotations: [{ type: "circle", x: 40, y: 30, r: 8 }],
    annotationMeta: { x: 10, y: 20, w: 300, h: 200 },
  });
  assert.equal(a.ok, true);
  const e = await store.updateKaoyanReviewExtras(id, {
    explanation: "再讲一遍",
    explanationModel: "m2",
  });
  assert.equal(e.ok, true);
  const read = await store.readKaoyanReview(id);
  assert.equal(read.record.review, "批改正文");
  assert.equal(read.record.annotations.length, 1);
  assert.equal(read.record.annotationMeta.w, 300);
  assert.equal(read.record.explanation.text, "再讲一遍");
  const events = fs.readFileSync(path.join(tmpDir, "store", "review-events.jsonl"), "utf8").trim().split("\n");
  assert.equal(events.length, 1, "补写批注/讲解不应重复追加批改事件");
});
