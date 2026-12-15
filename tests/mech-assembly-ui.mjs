/** 机械组合建模页回归：添加基础零件、数值变换、复制删除、打组解组、JSON 往返、STL 导出、自动保存。 */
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
  assert.equal(await page.locator(".mech-part-button").count(), 17, "零件库应有 17 种机械基础零件");
  for (const label of ["六角螺栓", "六角螺母", "深沟球轴承", "直齿轮", "联轴器", "直线导轨", "滑块", "压缩弹簧", "电机"]) {
    assert.ok(await page.getByRole("button", { name: label, exact: true }).count(), `零件库缺少机械零件「${label}」`);
  }
  await page.waitForFunction(
    () => {
      const images = [...document.querySelectorAll(".mech-part-button img")];
      return images.length === 17 && images.every((image) => image.complete && image.naturalWidth > 0);
    },
    null,
    { timeout: 20000 },
  );

  const addPart = async (label) => {
    await page.getByRole("button", { name: label, exact: true }).first().click();
    await page.waitForTimeout(300);
  };
  const rows = page.locator(".mech-scene-row");
  const inspectorInputs = page.locator("aside").last().locator('input[type="number"]');

  await addPart("六角螺栓");
  await addPart("六角螺母");
  await addPart("直齿轮");
  assert.deepEqual(
    await rows.allInnerTexts(),
    ["六角螺栓 1", "六角螺母 1", "直齿轮 1"],
    "添加的机械零件应出现在场景列表",
  );

  // 选中齿轮，数值改位置
  await rows.nth(2).click();
  await page.waitForTimeout(400);
  assert.equal(await inspectorInputs.count(), 9, "属性面板应显示 3 组 xyz 输入");
  await inspectorInputs.nth(0).fill("60");
  await inspectorInputs.nth(0).press("Enter");
  await page.waitForTimeout(500);
  assert.equal(await inspectorInputs.nth(0).inputValue(), "60");
  await page.screenshot({ path: ".local/mech-assembly-check.png" });

  // 自动保存后刷新仍在
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  assert.deepEqual(
    await rows.allInnerTexts(),
    ["六角螺栓 1", "六角螺母 1", "直齿轮 1"],
    "刷新后场景应自动恢复",
  );
  await rows.nth(2).click();
  await page.waitForTimeout(300);
  assert.equal(await inspectorInputs.nth(0).inputValue(), "60", "修改过的位置应自动保存");

  // Ctrl+D 复制，Delete 删除选中副本
  await page.keyboard.press("Control+d");
  await page.waitForTimeout(400);
  assert.deepEqual(
    await rows.allInnerTexts(),
    ["六角螺栓 1", "六角螺母 1", "直齿轮 1", "直齿轮 2"],
    "Ctrl+D 应复制选中零件",
  );
  await page.keyboard.press("Delete");
  await page.waitForTimeout(400);
  assert.deepEqual(
    await rows.allInnerTexts(),
    ["六角螺栓 1", "六角螺母 1", "直齿轮 1"],
    "Delete 应删除选中零件",
  );

  // 多选打组、解组
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "打组", exact: true }).click();
  await page.waitForTimeout(500);
  const grouped = await rows.allInnerTexts();
  assert.ok(grouped.includes("装配组 1"), "多选后应能打组");
  assert.ok(
    grouped.includes("六角螺栓 1") && grouped.includes("六角螺母 1"),
    "组内零件仍应显示在树里",
  );
  await page.getByRole("button", { name: "解组", exact: true }).click();
  await page.waitForTimeout(500);
  assert.ok(!(await rows.allInnerTexts()).includes("装配组 1"), "解组后装配组行应消失");

  // 空点取消选择
  const canvasBox = await page.locator("canvas").boundingBox();
  assert.ok(canvasBox, "3D 视口应已渲染");
  await rows.nth(2).click();
  await page.waitForTimeout(200);
  await page.mouse.click(canvasBox.x + 30, canvasBox.y + 30);
  await page.waitForTimeout(300);
  assert.match(await page.locator("aside").last().innerText(), /在场景或左侧列表中点选一个零件/, "点空白处应取消选择");

  // 导出 JSON
  const [jsonDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出 JSON", exact: true }).click(),
  ]);
  const jsonPath = await jsonDownload.path();
  assert.ok(jsonPath, "应下载 JSON 场景文件");
  const exported = JSON.parse(await (await import("node:fs/promises")).readFile(jsonPath, "utf8"));
  assert.equal(exported.kind, "mech-assembly.scene");
  assert.equal(exported.nodes.length, 3, "导出的场景应包含 3 个零件");

  // 清空后导入 JSON 恢复
  await page.getByRole("button", { name: "清空", exact: true }).click();
  await page.waitForTimeout(400);
  assert.equal(await rows.count(), 0, "清空后场景应为空");
  await page.locator('input[type="file"]').setInputFiles(jsonPath);
  await page.waitForTimeout(600);
  assert.deepEqual(
    await rows.allInnerTexts(),
    ["六角螺栓 1", "六角螺母 1", "直齿轮 1"],
    "导入 JSON 应恢复场景",
  );

  // 导出 STL
  const [stlDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出 STL", exact: true }).click(),
  ]);
  const stlPath = await stlDownload.path();
  assert.ok(stlPath, "应下载 STL 文件");
  const { readFile } = await import("node:fs/promises");
  const stl = await readFile(stlPath);
  const triangles = stl.readUInt32LE(80);
  assert.ok(stl.length > 84 && triangles > 0, `STL 应包含三角面（实际 ${triangles}）`);

  await mkdir(".local", { recursive: true });
  await page.screenshot({ path: ".local/mech-assembly-check.png" });
  assert.deepEqual(errors, [], "页面不应有运行时异常");
  console.log(`mech assembly ui ok: parts=17, triangles=${triangles}`);
} finally {
  await browser.close();
}
