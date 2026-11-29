/** Run against npm run dev + API: node tests/endfield-parent-move-ui.mjs [screenshot-dir]
 * 父级界面整组移动冒烟测试：
 * 1) 最近项目放入 double_crank 装配，子件物体栏进「选中父级」
 * 2) 父级界面（标题应为「父级界面」）有「移动父级」行
 * 3) 移动父级 → 前移/升高，整组零件同步平移/抬高，相对位置不变
 * 4) 键盘方向键按住连移也生效；B/Esc 退回父级界面
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const projectPath = process.env.FEUDALWORLD_TEST_PROJECT || "E:\\code\\mech_course_3d\\models\\double_crank.f3d.json";
const shots = join(process.argv[2] || tmpdir(), "endfield-parent-move");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: "msedge" });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  await page.addInitScript((paths) => {
    localStorage.setItem("feudal3d-recent-projects", JSON.stringify(paths.map((path, i) => ({ path, openedAt: Date.now() + i }))));
  }, [projectPath]);

  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇" };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_parent_move_test__", (route) => route.fulfill({ contentType: "text/html", body: `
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
  await page.goto(`${origin}/__feudalworld_parent_move_test__`);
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
    .map((it) => ({ id: it.id, name: it.name, position: [...it.position], posY: it.posY ?? 0 })));
  assert.ok(placed.length >= 3, `装配应该拆成多个子件，实际 ${placed.length}`);
  const target = placed[0];
  console.log("placed parts:", JSON.stringify(placed));

  const readPositions = () => page.evaluate((ids) => (window.__endfieldPlaced ?? [])
    .filter((it) => ids.includes(it.id))
    .map((it) => ({ id: it.id, position: [...it.position], posY: it.posY ?? 0 })), placed.map((it) => it.id));

  // 走近子件并打开物体栏，进父级界面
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
  await page.getByRole("button", { name: /选中父级/ }).first().click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(shots, "parent-menu.png") });

  // 标题应为「父级界面」，且有「移动父级」
  const panelText = await page.locator(".endfield-object-panel").innerText();
  assert.ok(panelText.includes("父级界面"), `面板标题应为「父级界面」，实际：${panelText.slice(0, 60)}`);
  const moveRow = page.getByRole("button", { name: /移动父级/ }).first();
  assert.ok(await moveRow.count(), "父级界面应有「移动父级」行");
  await moveRow.click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(shots, "move-menu.png") });
  assert.ok(await page.getByRole("button", { name: /前移/ }).count(), "移动界面应有前移行");
  assert.ok(await page.getByRole("button", { name: /升高/ }).count(), "移动界面应有升高行");

  // 点前移一次：整组按同一向量平移，步长 1
  const before = await readPositions();
  await page.getByRole("button", { name: /前移/ }).first().click();
  await page.waitForTimeout(300);
  const afterFwd = await readPositions();
  const deltas = afterFwd.map((row) => {
    const b = before.find((x) => x.id === row.id);
    return [row.position[0] - b.position[0], row.position[1] - b.position[1]];
  });
  const mag = Math.hypot(deltas[0][0], deltas[0][1]);
  assert.ok(Math.abs(mag - 1) < 0.01, `前移步长应为 1，实际 ${mag}`);
  for (const d of deltas) {
    assert.ok(Math.abs(d[0] - deltas[0][0]) < 1e-6 && Math.abs(d[1] - deltas[0][1]) < 1e-6, `整组应同步平移：${JSON.stringify(deltas)}`);
  }
  console.log("前移 delta:", JSON.stringify(deltas[0]));

  // 键盘方向键按住连移（右移）：方向应与前移垂直，整组同步
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(600);
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(200);
  const afterRight = await readPositions();
  const deltas2 = afterRight.map((row) => {
    const b = afterFwd.find((x) => x.id === row.id);
    return [row.position[0] - b.position[0], row.position[1] - b.position[1]];
  });
  const mag2 = Math.hypot(deltas2[0][0], deltas2[0][1]);
  assert.ok(mag2 >= 1, `按住右移 600ms 至少移 1 格，实际 ${mag2}`);
  const dot = deltas2[0][0] * deltas[0][0] + deltas2[0][1] * deltas[0][1];
  assert.ok(Math.abs(dot) < 0.01, `右移应与前移（镜头前向）垂直，点积 ${dot}`);
  for (const d of deltas2) {
    assert.ok(Math.abs(d[0] - deltas2[0][0]) < 1e-6 && Math.abs(d[1] - deltas2[0][1]) < 1e-6, `整组应同步平移：${JSON.stringify(deltas2)}`);
  }
  console.log("右移 delta:", JSON.stringify(deltas2[0]), "格数:", mag2);

  // 升高：posY 整组 +1
  await page.getByRole("button", { name: /升高/ }).first().click();
  await page.waitForTimeout(300);
  const afterUp = await readPositions();
  for (const row of afterUp) {
    const b = afterRight.find((x) => x.id === row.id);
    assert.ok(Math.abs(row.posY - b.posY - 1) < 1e-6, `升高应 posY+1：${b.posY} → ${row.posY}`);
    assert.ok(Math.abs(row.position[0] - b.position[0]) < 1e-6, "升高不应动 xz");
  }

  // Esc 退回父级界面，标题还在；再退到零件
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  const backText = await page.locator(".endfield-object-panel").innerText();
  assert.ok(backText.includes("父级界面"), "Esc 应退回父级界面");
  assert.ok(await page.getByRole("button", { name: /删除父级/ }).count(), "退回后应看到删除父级");

  assert.deepEqual(errors, []);
  console.log("FeudalWorld 父级界面整组移动 OK, screenshots:", shots);
} finally {
  await browser.close();
}
