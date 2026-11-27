/** Run against npm run dev + API: node tests/endfield-assembly-motor-ui.mjs [screenshot-dir]
 * 装配体导入小镇后的电机链路冒烟测试：
 * 1) 最近项目放入 double_crank 装配，落地拆成同 assemblyId 的子件
 * 2) 子件物体栏有直接「启动动作」和「选中父级」
 * 3) 直接动作与父级动作都能驱动场景网格矩阵逐帧变化
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const projectPath = process.env.FEUDALWORLD_TEST_PROJECT || "E:\\code\\mech_course_3d\\models\\double_crank.f3d.json";
const shots = join(process.argv[2] || tmpdir(), "endfield-assembly-motor");
await mkdir(shots, { recursive: true });
const noMotorPath = join(shots, "no_motor.f3d.json");
const noMotorProject = JSON.parse(await readFile(projectPath, "utf8"));
noMotorProject.name = "no_motor";
noMotorProject.motors = [];
await writeFile(noMotorPath, JSON.stringify(noMotorProject), "utf8");
const browser = await chromium.launch({ headless: true, channel: "msedge" });

async function matrixSig(page, id) {
  return page.evaluate((itemId) => {
    const group = window.__endfieldMeshMap?.get(itemId);
    const mesh = group?.children?.find((row) => row.isMesh);
    return mesh ? mesh.matrix.elements.map((v) => Number(v.toFixed(5))) : null;
  }, id);
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  await page.addInitScript((paths) => {
    localStorage.setItem("feudal3d-recent-projects", JSON.stringify(paths.map((path, i) => ({ path, openedAt: Date.now() + i }))));
  }, [projectPath, noMotorPath]);

  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇" };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_assembly_motor_test__", (route) => route.fulfill({ contentType: "text/html", body: `
    <style>html,body,#root{height:100%;margin:0}#root{display:flex}</style><div id="root"></div>
    <script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      const [{default:React},{default:ReactDOM},{default:Page}] = await Promise.all([
        import('/node_modules/.vite/deps/react.js'), import('/node_modules/.vite/deps/react-dom_client.js'),
        import('/src/EndfieldPage.tsx')]);
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Page));
    </script>` }));
  await page.goto(`${origin}/__feudalworld_assembly_motor_test__`);
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });

  // 物品栏 → feudal3d最近项目 → double_crank，拿到手上后 F 放下。
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "feudal3d最近项目" }).click();
  await page.getByRole("button", { name: /double_crank/ }).click();
  await page.waitForFunction(() => Boolean(window.__endfieldHeld), null, { timeout: 20000 });
  await page.waitForTimeout(200);
  const beforeDrop = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((count) => (window.__endfieldPlaced ?? []).length >= count + 3, beforeDrop, { timeout: 10000 });

  const placed = await page.evaluate(() => (window.__endfieldPlaced ?? [])
    .filter((it) => it.source === "project" && it.partIndex != null)
    .map((it) => ({
      id: it.id,
      name: it.name,
      position: it.position,
      assemblyId: it.assemblyId,
      componentId: it.componentId,
      motorComponentId: it.assembly?.motors?.[0]?.componentId,
      motorName: it.assembly?.motors?.[0]?.name,
      motors: it.assembly?.motors?.length ?? 0,
    })));
  assert.ok(placed.length >= 3, `装配应该拆成多个子件，实际 ${placed.length}`);
  assert.ok(placed.every((it) => it.assemblyId && it.assemblyId === placed[0].assemblyId), "同次放下的子件应共享 assemblyId");
  assert.ok(placed.every((it) => it.componentId), "子件应携带 componentId");
  assert.ok(placed[0].motors >= 1, "装配元数据应包含电机");
  const target = placed.find((it) => it.componentId === it.motorComponentId) ?? placed[0];
  const driven = placed.find((it) => it.id !== target.id && it.name.includes("连杆")) ?? placed.find((it) => it.id !== target.id && it.componentId !== "机架-1") ?? placed[0];
  console.log("placed parts:", JSON.stringify(placed));

  // 走近曲柄子件并打开物体栏。多件近距时先在世界浮标里点目标件。
  await page.evaluate((row) => {
    const mesh = window.__endfieldMesh;
    if (mesh) mesh.position.set(row.position[0] + 1.2, mesh.position.y, row.position[1]);
  }, target);
  await page.waitForTimeout(250);
  await page.keyboard.press("KeyF");
  await page.waitForTimeout(350);
  const chip = page.getByRole("button", { name: target.name }).first();
  if (await chip.count()) await chip.click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(shots, "part-actions.png") });

  const directButton = page.getByRole("button", { name: /启动动作|停止动作/ }).first();
  assert.ok(await directButton.count(), "子件物体栏应有直接动作按钮");
  const parentButton = page.getByRole("button", { name: /选中父级/ }).first();
  assert.ok(await parentButton.count(), "子件物体栏应有选中父级按钮");

  // 先验证零件自己的电机动作：启动后网格局部矩阵应随时间变化，再停止。
  const beforeDirect = await matrixSig(page, target.id);
  const drivenBeforeDirect = await matrixSig(page, driven.id);
  await directButton.click();
  await page.waitForTimeout(900);
  const afterDirect = await matrixSig(page, target.id);
  const drivenAfterDirect = await matrixSig(page, driven.id);
  assert.notDeepEqual(afterDirect, beforeDirect, "直接启动电机后子件网格矩阵应变化");
  assert.notDeepEqual(drivenAfterDirect, drivenBeforeDirect, "电机应通过铰链配合带动连杆/摇杆");
  const stopDirect = page.getByRole("button", { name: /停止动作/ }).first();
  assert.ok(await stopDirect.count(), "启动后直接动作按钮应变成停止");
  await stopDirect.click();
  await page.waitForTimeout(250);

  // 再进入父级，启动父级动作：同一装配组仍应继续被电机驱动。
  await page.getByRole("button", { name: /选中父级/ }).first().click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(shots, "parent-actions.png") });
  const startParent = page.getByRole("button", { name: /启动父级动作/ }).first();
  assert.ok(await startParent.count(), "父级菜单应有启动父级动作");
  const beforeParent = await matrixSig(page, target.id);
  const drivenBeforeParent = await matrixSig(page, driven.id);
  await startParent.click();
  await page.waitForTimeout(900);
  const afterParent = await matrixSig(page, target.id);
  const drivenAfterParent = await matrixSig(page, driven.id);
  assert.notDeepEqual(afterParent, beforeParent, "父级启动电机后子件网格矩阵应变化");
  assert.notDeepEqual(drivenAfterParent, drivenBeforeParent, "父级动作也应带动装配内随动件");
  assert.ok(await page.getByRole("button", { name: /停止父级动作/ }).count(), "父级启动后应显示停止父级动作");

  // 父级也是整组操作入口：删除父级应移除这套装配的全部子件。
  const deleteParent = page.getByRole("button", { name: /删除父级/ }).first();
  assert.ok(await deleteParent.count(), "父级菜单应有删除父级");
  const assemblyIds = placed.map((it) => it.id);
  await deleteParent.click();
  await page.waitForFunction((ids) => {
    const rows = window.__endfieldPlaced ?? [];
    return ids.every((id) => !rows.some((it) => it.id === id));
  }, assemblyIds, { timeout: 5000 });

  // 没有电机的装配也必须有「选中父级」；父级菜单不提供动作，但仍可整组删除。
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "feudal3d最近项目" }).click();
  await page.getByRole("button", { name: /no_motor/ }).click();
  await page.waitForFunction(() => Boolean(window.__endfieldHeld), null, { timeout: 20000 });
  await page.waitForTimeout(200);
  const beforeNoMotorDrop = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((count) => (window.__endfieldPlaced ?? []).length >= count + 3, beforeNoMotorDrop, { timeout: 10000 });
  const noMotorPlaced = await page.evaluate(() => (window.__endfieldPlaced ?? [])
    .filter((it) => it.source === "project" && it.partIndex != null)
    .map((it) => ({
      id: it.id,
      name: it.name,
      position: it.position,
      motors: it.assembly?.motors?.length ?? 0,
    })));
  assert.ok(noMotorPlaced.length >= 3, `无电机装配应该拆成多个子件，实际 ${noMotorPlaced.length}`);
  assert.ok(noMotorPlaced.every((it) => it.motors === 0), "无电机副本不应携带电机");
  const noMotorTarget = noMotorPlaced[0];
  await page.evaluate((row) => {
    const mesh = window.__endfieldMesh;
    if (mesh) mesh.position.set(row.position[0] + 1.2, mesh.position.y, row.position[1]);
  }, noMotorTarget);
  await page.waitForTimeout(250);
  await page.keyboard.press("KeyF");
  await page.waitForTimeout(350);
  const noMotorChip = page.getByRole("button", { name: noMotorTarget.name }).first();
  if (await noMotorChip.count()) await noMotorChip.click();
  await page.waitForTimeout(250);
  const noMotorParent = page.getByRole("button", { name: /选中父级/ }).first();
  assert.ok(await noMotorParent.count(), "无电机装配子件也应有选中父级");
  await noMotorParent.click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(shots, "parent-no-motor.png") });
  assert.equal(await page.getByRole("button", { name: /启动父级动作/ }).count(), 0, "无电机父级不应显示启动动作");
  const deleteNoMotorParent = page.getByRole("button", { name: /删除父级/ }).first();
  assert.ok(await deleteNoMotorParent.count(), "无电机父级也应有删除父级");
  const noMotorIds = noMotorPlaced.map((it) => it.id);
  await deleteNoMotorParent.click();
  await page.waitForFunction((ids) => {
    const rows = window.__endfieldPlaced ?? [];
    return ids.every((id) => !rows.some((it) => it.id === id));
  }, noMotorIds, { timeout: 5000 });

  assert.deepEqual(errors, []);
  console.log("FeudalWorld 装配电机联动与父级删除 OK, screenshots:", shots);
} finally {
  await browser.close();
}
