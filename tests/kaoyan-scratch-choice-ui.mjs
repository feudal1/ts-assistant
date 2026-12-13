/** 草稿纸选择题 A/B/C/D 按钮回归：点选项就地显示答案并判对错（不调 AI）。
 *  需要 5173/8787 在跑且有带 choices 的数学题（题库里 2026-12 前后的 AI 题即可）。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.KAOYAN_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(`${origin}/kaoyan-math`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "考研数学一" }).waitFor({ timeout: 20000 });

  await page.getByRole("button", { name: "草稿纸", exact: true }).click();
  await page.getByText("草稿纸（共用）", { exact: false }).first().waitFor({ timeout: 10000 });

  // 打开「选题」从题库挑一道确定带 4 个选项的题
  await page.getByRole("button", { name: /^选题（/ }).click();
  await page.getByPlaceholder(/搜索题干关键词/).fill("极小值");
  const hit = page.getByRole("button", { name: /极小值/ }).first();
  await hit.waitFor({ timeout: 10000 });
  // 顶栏/画布层偶尔挡住 hit-test，和 IAB 里一样直接 DOM click
  await hit.evaluate((el) => el.click());

  const group = page.locator('[aria-label="选择题答案"]');
  await group.waitFor({ timeout: 10000 });
  const keys = await group.locator("button").allTextContents();
  assert.deepEqual(keys, ["A", "B", "C", "D"], `应显示 A/B/C/D 四个按钮，实际 ${keys.join(",")}`);

  // 正确答案是 C：先点对，再点错
  await group.locator("button", { hasText: /^C$/ }).click();
  await page.getByText(/选对了（C）/).waitFor({ timeout: 5000 });
  await page.getByText(/^参考答案$/).waitFor({ timeout: 5000 });

  await group.locator("button", { hasText: /^A$/ }).click();
  await page.getByText(/选错了，正确答案是 C/).first().waitFor({ timeout: 5000 });

  await mkdir(".local", { recursive: true });
  await page.screenshot({ path: ".local/kaoyan-scratch-choice-check.png", fullPage: false });
  assert.deepEqual(errors, [], "页面不应有运行时异常");
  console.log("kaoyan scratch choice ui ok");
} finally {
  await browser.close();
}
