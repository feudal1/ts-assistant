/** 草稿纸 AI 红笔批注 + 针对手写部分进一步讲解的 UI 回归（AI 接口全部 mock，不花钱不联网）。
 *  需要 5173 在跑（Vite 代理 /api 到 8787）。草稿读写也 mock 掉，不动真实草稿。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.KAOYAN_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const json = (body) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  // 草稿读写一律走假数据，避免污染真实题库草稿
  await page.route("**/api/kaoyan/draft*", (route) =>
    route.request().method() === "PUT" ? route.fulfill(json({ ok: true })) : route.fulfill(json({ ok: true, draft: null })),
  );
  await page.route("**/api/kaoyan/review*", (route) => route.fulfill(json({ ok: true, review: null })));
  await page.route("**/api/kaoyan/check", (route) =>
    route.fulfill(
      json({
        ok: true,
        model: "mock-vision",
        review: "手写转写：送分。\n总分：4/10\n这里漏了方差。",
      }),
    ),
  );
  await page.route("**/api/kaoyan/annotate", (route) =>
    route.fulfill(
      json({
        ok: true,
        model: "mock-vision",
        annotations: [
          { type: "circle", x: 50, y: 50, r: 10 },
          { type: "text", x: 22, y: 22, text: "这里漏了方差" },
          { type: "check", x: 70, y: 30 },
        ],
      }),
    ),
  );
  await page.route("**/api/kaoyan/explain", (route) =>
    route.fulfill(
      json({
        ok: true,
        model: "mock-vision",
        explanation: "进一步讲解：D(X)=E(X²)-[E(X)]² 从定义展开……",
      }),
    ),
  );
  await page.route("**/api/music-room/quiz-event", (route) => route.fulfill(json({ ok: true })));

  await page.goto(`${origin}/kaoyan-math`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "考研数学一" }).waitFor({ timeout: 20000 });

  await page.getByRole("button", { name: "草稿纸", exact: true }).click();
  await page.getByText("草稿纸（共用）", { exact: false }).first().waitFor({ timeout: 10000 });

  // 选一道题，才有「AI 检查作业」
  await page.getByRole("button", { name: /^选题（/ }).click();
  await page.getByPlaceholder(/搜索题干关键词/).fill("极小值");
  const hit = page.getByRole("button", { name: /极小值/ }).first();
  await hit.waitFor({ timeout: 10000 });
  await hit.evaluate((el) => el.click());
  await page.getByRole("button", { name: "AI 检查作业" }).waitFor({ timeout: 10000 });

  // 手写模式：在画布上画一笔（AI 要有手写笔迹才能标位置）
  const svg = page.locator('svg[style*="touch-action"]').first();
  await svg.waitFor({ timeout: 10000 });
  const box = await svg.boundingBox();
  assert.ok(box && box.width > 100, "手写画布应可见");
  const x0 = box.x + 80;
  const y0 = box.y + 90;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + 60, y0 + 20, { steps: 6 });
  await page.mouse.move(x0 + 120, y0 + 10, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);

  // 批改：mock 返回批改文本后会自动再调批注接口，红笔批注应画进纸面 SVG
  await page.getByRole("button", { name: "AI 检查作业" }).click();
  await page.getByText("手写转写：送分。").waitFor({ timeout: 10000 });
  await page.getByText("这里漏了方差", { exact: true }).first().waitFor({ timeout: 10000 });
  const redMarks = await page.locator('svg [stroke="#c0392b"]').count();
  assert.ok(redMarks >= 2, `纸上应有红笔批注（红圈+红勾），实际 ${redMarks} 处`);
  const redTexts = await page.locator('svg text[fill="#c0392b"]').allTextContents();
  assert.ok(redTexts.some((t) => t.includes("这里漏了方差")), "红字批注应画在纸上");
  await page.getByRole("button", { name: "隐藏 AI 批注" }).waitFor({ timeout: 5000 });

  // 隐藏 / 显示
  await page.getByRole("button", { name: "隐藏 AI 批注" }).click();
  await page.getByRole("button", { name: "显示 AI 批注" }).waitFor({ timeout: 5000 });
  assert.equal(await page.locator('svg [stroke="#c0392b"]').count(), 0, "隐藏后纸上不应有红笔批注");
  await page.getByRole("button", { name: "显示 AI 批注" }).click();
  await page.locator('svg [stroke="#c0392b"]').first().waitFor({ timeout: 5000 });

  // 进一步讲解按钮
  await page.getByRole("button", { name: "针对手写部分进一步讲解" }).click();
  await page.getByText(/进一步讲解：D\(X\)=E\(X²\)/).waitFor({ timeout: 10000 });

  // 清除批注：纸上红笔消失，按钮回到「让 AI 在纸上写批注」
  await page.getByRole("button", { name: "清除批注" }).click();
  assert.equal(await page.locator('svg [stroke="#c0392b"]').count(), 0, "清除后纸上不应有红笔批注");
  await page.getByRole("button", { name: "让 AI 在纸上写批注" }).waitFor({ timeout: 5000 });

  await mkdir(".local", { recursive: true });
  await page.screenshot({ path: ".local/kaoyan-scratch-annotation-check.png", fullPage: false });
  assert.deepEqual(errors, [], "页面不应有运行时异常");
  console.log("kaoyan scratch annotation ui ok");
} finally {
  await browser.close();
}
