/** 机械组合建模的运动/配对回归：齿轮—齿条、齿轮—齿轮传动，固定/多驱动冲突标红，持久化。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.MECH_ASSEMBLY_TEST_ORIGIN || "http://localhost:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => void dialog.accept());

  await page.goto(`${origin}/mech-assembly`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "移动", exact: true }).waitFor({ timeout: 15000 });
  const rows = page.locator(".mech-scene-row");
  const rowNames = async () => (await rows.allInnerTexts()).map((text) => text.split("\n")[0]);
  const inspector = page.locator("aside").last();
  const numberInputs = inspector.locator('input[type="number"]');
  const addPart = async (label) => {
    await page.getByRole("button", { name: label, exact: true }).first().click();
    await page.waitForTimeout(300);
  };
  const readNumber = async (index) => Number(await numberInputs.nth(index).inputValue());

  // 齿轮 + 齿条配对
  await addPart("直齿轮");
  await addPart("齿条");
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "配对（齿轮–齿条）", exact: true }).click();
  await page.waitForTimeout(400);
  assert.match(await inspector.innerText(), /直齿轮 1 ↔ 齿条 1 · 齿轮–齿条/, "应显示齿轮-齿条配对");

  // 先记录初始值，再给齿轮旋转驱动（加驱动后会自动开始运动）
  await rows.nth(1).click();
  await page.waitForTimeout(200);
  const rackXBefore = await readNumber(0);
  await rows.nth(0).click();
  await page.waitForTimeout(200);
  const gearRotBefore = await readNumber(4);
  await page.getByRole("button", { name: "旋转驱动", exact: true }).click();
  await page.waitForTimeout(300);
  assert.match(await inspector.innerText(), /速度 °\/s/, "应出现旋转速度输入");
  assert.equal(
    await page.getByRole("button", { name: "暂停运动", exact: true }).count(),
    1,
    "加驱动后应自动开始运动",
  );
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "暂停运动", exact: true }).click();
  await page.waitForTimeout(400);
  await rows.nth(1).click();
  await page.waitForTimeout(200);
  assert.match(await inspector.innerText(), /实际运动：平移/, "齿条应显示由配对传递来的平移运动");
  const rackXAfter = await readNumber(0);
  assert.ok(rackXAfter > rackXBefore + 2, `齿条应被齿轮带动（${rackXBefore} → ${rackXAfter}）`);
  await rows.nth(0).click();
  await page.waitForTimeout(200);
  const gearRotAfter = await readNumber(4);
  assert.notEqual(gearRotAfter, gearRotBefore, "齿轮应绕中心旋转");
  assert.match(await inspector.innerText(), /实际运动：旋转 \+90 °\/s/, "齿轮应显示旋转速度");

  // 固定被带动的齿条 → 冲突标红
  await rows.nth(1).click();
  await page.waitForTimeout(200);
  await page.getByRole("checkbox", { name: /固定这个零件/ }).check();
  await page.waitForTimeout(300);
  const alertText = await page.getByRole("alert").innerText();
  assert.match(alertText, /运动冲突/, "固定后应显示冲突");
  assert.match(alertText, /齿条 1.*已固定/, "固定零件应出现在冲突详情里");
  assert.match(alertText, /直齿轮 1.*冲突/, "被固定的配对链另一端也应报冲突");
  assert.match(await rows.nth(1).innerText(), /冲突/, "冲突零件的场景列表行应带冲突标记");
  await page.screenshot({ path: ".local/mech-motion-check.png" });

  // 取消固定 → 冲突消失
  await page.getByRole("checkbox", { name: /固定这个零件/ }).uncheck();
  await page.waitForTimeout(300);
  assert.equal(await page.getByRole("alert").count(), 0, "取消固定后冲突应消失");

  // 两个齿轮配对，双方同向驱动 → 冲突；改为反向同速 → 一致
  await page.getByRole("button", { name: "清空", exact: true }).click();
  await page.waitForTimeout(400);
  await addPart("直齿轮");
  await addPart("直齿轮");
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "配对（齿轮–齿轮）", exact: true }).click();
  await page.waitForTimeout(300);
  await rows.nth(0).click();
  await page.getByRole("button", { name: "旋转驱动", exact: true }).click();
  await rows.nth(1).click();
  await page.getByRole("button", { name: "旋转驱动", exact: true }).click();
  await page.waitForTimeout(300);
  assert.match(await page.getByRole("alert").innerText(), /运动冲突/, "两个同向驱动应冲突");
  assert.match(await rows.nth(0).innerText(), /冲突/);
  assert.match(await rows.nth(1).innerText(), /冲突/);

  // 把第二个齿轮改 -90 °/s，与 1:1 反向啮合一致
  const speedInput = numberInputs.last();
  await speedInput.fill("-90");
  await speedInput.press("Enter");
  await page.waitForTimeout(400);
  assert.equal(await page.getByRole("alert").count(), 0, "反向同速后应一致无冲突");

  // 暂停后刷新（自动运行中也要能保存设置）
  await page.getByRole("button", { name: "暂停运动", exact: true }).click();
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  assert.deepEqual(await rowNames(), ["直齿轮 1", "直齿轮 2"], "刷新后应恢复两个齿轮");
  assert.match(await inspector.innerText(), /直齿轮 1 ↔ 直齿轮 2 · 齿轮–齿轮/, "刷新后应恢复配对");
  await rows.nth(1).click();
  await page.waitForTimeout(300);
  assert.match(await inspector.innerText(), /速度 °\/s/, "刷新后应恢复驱动");
  assert.equal(Number(await numberInputs.last().inputValue()), -90, "刷新后应恢复驱动速度");

  // 三齿轮串联，固定末端 → 整条运动链标红（中间齿轮也被传递了冲突动作）
  await addPart("直齿轮");
  await rows.nth(1).click();
  await rows.nth(2).click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "配对（齿轮–齿轮）", exact: true }).click();
  await page.waitForTimeout(300);
  await rows.nth(2).click();
  await page.getByRole("checkbox", { name: /固定这个零件/ }).check();
  await page.waitForTimeout(300);
  assert.match(await page.getByRole("alert").innerText(), /运动冲突/, "固定末端齿轮应冲突");
  for (let index = 0; index < 3; index += 1) {
    assert.match(await rows.nth(index).innerText(), /冲突/, `第 ${index + 1} 个齿轮都应标冲突`);
  }
  assert.match(await inspector.innerText(), /冲突/, "冲突零件的属性面板应显示原因");
  await page.getByRole("checkbox", { name: /固定这个零件/ }).uncheck();
  await page.waitForTimeout(300);
  assert.equal(await page.getByRole("alert").count(), 0, "取消固定后运动链恢复正常");

  // 往复循环：正转 90°、反转 60°、不循环 → 最终停在 +30°
  await page.getByRole("button", { name: "清空", exact: true }).click();
  await page.waitForTimeout(400);
  await addPart("直齿轮");
  await rows.nth(0).click();
  await page.getByRole("button", { name: "旋转驱动", exact: true }).click();
  await page.getByRole("button", { name: "往复循环", exact: true }).click();
  await page.waitForTimeout(200);
  assert.equal(
    await page.getByRole("button", { name: "暂停运动", exact: true }).count(),
    1,
    "切换往复循环应自动开始运动",
  );
  await page.getByRole("button", { name: "暂停运动", exact: true }).click();
  await page.waitForTimeout(200);
  await page.getByLabel("驱动速度").fill("180");
  await page.getByLabel("驱动速度").press("Enter");
  await page.getByLabel("正转角度").fill("90");
  await page.getByLabel("正转角度").press("Enter");
  await page.getByLabel("反转角度").fill("60");
  await page.getByLabel("反转角度").press("Enter");
  await page.getByRole("checkbox", { name: /循环/ }).uncheck();
  await page.waitForTimeout(200);
  // 配置期间自动运行了一小段，先把齿轮转角归零再测整段行程
  await numberInputs.nth(4).fill("0");
  await numberInputs.nth(4).press("Enter");
  await page.waitForTimeout(200);
  await page.getByRole("button", { name: "运行运动", exact: true }).click();
  await page.waitForTimeout(250);
  assert.match(await inspector.innerText(), /运行中，位置\/旋转不再实时显示/, "运行中不实时显示位置/旋转");
  assert.equal(await inspector.getByText("位置（mm）").count(), 0, "运行中应隐藏位置输入");
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "暂停运动", exact: true }).click();
  await page.waitForTimeout(400);
  const finalRot = await readNumber(4);
  assert.ok(Math.abs(finalRot - 30) < 1.5, `正转 90° 再反转 60° 应停在约 +30°（实际 ${finalRot}）`);
  assert.match(await inspector.innerText(), /实际运动：静止/, "不循环时走完一正一反应停下");

  // 循环模式：正反转各 90°，走完一整个周期后仍在回程
  await page.getByRole("checkbox", { name: /循环/ }).check();
  await page.getByLabel("反转角度").fill("90");
  await page.getByLabel("反转角度").press("Enter");
  await numberInputs.nth(4).fill("0");
  await numberInputs.nth(4).press("Enter");
  await page.waitForTimeout(200);
  await page.getByRole("button", { name: "运行运动", exact: true }).click();
  await page.waitForTimeout(1250);
  await page.getByRole("button", { name: "暂停运动", exact: true }).click();
  await page.waitForTimeout(400);
  const loopRot = await readNumber(4);
  assert.ok(loopRot > 1 && loopRot < 85, `循环模式下应已进入回程，而不是停在 +90°（实际 ${loopRot}）`);

  await mkdir(".local", { recursive: true });
  assert.deepEqual(errors, [], "页面不应有运行时异常");
  console.log("mech assembly motion ui ok");
} finally {
  await browser.close();
}
