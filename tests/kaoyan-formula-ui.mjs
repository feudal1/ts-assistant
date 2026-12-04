/** 考研公式大全页面回归：默认数学、机械切换、全展开数量、搜索过滤。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.KAOYAN_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${origin}/kaoyan-formula`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "考研公式大全" }).waitFor({ timeout: 15000 });
  await page.getByText("高等数学 · 极限与连续", { exact: true }).waitFor();
  assert.ok(await page.getByText("常用等价无穷小", { exact: true }).count(), "默认应显示数学公式");

  await page.getByRole("button", { name: /考研机械设计基础/ }).click();
  await page.getByText("机械设计 · 齿轮传动", { exact: true }).waitFor();
  await page.getByRole("button", { name: "全部展开" }).click();
  const mechanicalCount = await page.locator("article").count();
  assert.equal(mechanicalCount, 110, "机械公式全展开数量");

  await page.getByPlaceholder(/搜索公式/).fill("轴承 寿命");
  await page.getByText("滚动轴承寿命", { exact: true }).waitFor();
  const hitCount = await page.locator("article").count();
  assert.ok(hitCount >= 1 && hitCount < 10, `轴承寿命搜索命中数异常：${hitCount}`);

  await mkdir(".local", { recursive: true });
  await page.screenshot({ path: ".local/kaoyan-formula-check.png", fullPage: false });
  assert.deepEqual(errors, [], "页面不应有运行时异常");
  console.log(`kaoyan formula ui ok: mechanical=${mechanicalCount}, search=${hitCount}`);
} finally {
  await browser.close();
}
