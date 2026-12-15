/** 机械组合建模触屏回归：不用 Ctrl，点「多选」后依次点两个零件再配对。 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.MECH_ASSEMBLY_TEST_ORIGIN || "http://localhost:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => void dialog.accept());

  await page.goto(`${origin}/mech-assembly`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "移动", exact: true }).waitFor({ timeout: 15000 });
  const rows = page.locator(".mech-scene-row");
  const inspector = page.locator("aside").last();

  // 齿轮 + 齿条：触屏点「多选」后依次点选两个零件，再点配对
  await page.getByRole("button", { name: "直齿轮", exact: true }).first().tap();
  await page.getByRole("button", { name: "齿条", exact: true }).first().tap();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "多选", exact: true }).tap();
  await page.waitForTimeout(200);
  assert.match(await page.locator("aside").first().innerText(), /多选中：/, "进入多选后应显示提示");
  await rows.nth(0).tap();
  await rows.nth(1).tap();
  await page.waitForTimeout(200);
  const pairButton = page.getByRole("button", { name: "配对（齿轮–齿条）", exact: true });
  await pairButton.waitFor({ timeout: 5000 });
  await pairButton.tap();
  await page.waitForTimeout(400);
  assert.match(await inspector.innerText(), /直齿轮 1 ↔ 齿条 1 · 齿轮–齿条/, "触屏多选应生成齿轮-齿条配对");
  assert.equal(
    await page.getByRole("button", { name: "多选", exact: true }).count(),
    1,
    "配对成功后应自动退出多选",
  );

  // 两个齿轮：同样触屏多选配对
  await page.getByRole("button", { name: "清空", exact: true }).tap();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "直齿轮", exact: true }).first().tap();
  await page.getByRole("button", { name: "直齿轮", exact: true }).first().tap();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "多选", exact: true }).tap();
  await page.locator(".mech-scene-row").nth(0).tap();
  await page.locator(".mech-scene-row").nth(1).tap();
  const gearPairButton = page.getByRole("button", { name: "配对（齿轮–齿轮）", exact: true });
  await gearPairButton.waitFor({ timeout: 5000 });
  await gearPairButton.tap();
  await page.waitForTimeout(400);
  assert.match(await inspector.innerText(), /直齿轮 1 ↔ 直齿轮 2 · 齿轮–齿轮/, "触屏应能配对两个齿轮");

  assert.deepEqual(errors, [], "页面不应有运行时异常");
  console.log("mech assembly touch ui ok");
} finally {
  await browser.close();
}
