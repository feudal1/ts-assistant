/** Run against npm run dev + API: node tests/endfield-object-menu-ui.mjs [screenshot-dir]
 * 对象菜单：
 * 1) 多件在拾取范围内时 F/Y 开「就近物品」列表，换行选取要操作的那件
 * 2) feudal3d 装配体（project）有「零件」入口，逐子件可选
 * 3) 选中子件有 透明/隐藏/编辑 操作，partVis 落进 item 并序列化进 view.json
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shots = join(process.argv[2] || tmpdir(), "endfield-object-menu");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）", placed: [] };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_viewer_test__", (route) => route.fulfill({ contentType: "text/html", body: `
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
  await page.goto(`${origin}/__feudalworld_viewer_test__`);
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });

  // --- 放一件装配体（feudal3d最近项目 → 异世界，10 个组件） ---
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: /feudal3d最近项目/ }).click();
  await page.waitForTimeout(600);
  const projBtn = page.locator(".endfield-inventory-panel button", { hasText: "异世界" }).first();
  await projBtn.click();
  await page.waitForTimeout(2500);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.keyboard.press("KeyF");
  await page.waitForFunction(() => (window.__endfieldPlaced ?? []).some((i) => i.subParts?.length > 1), null, { timeout: 10000 });
  const proj = await page.evaluate(() => {
    const item = window.__endfieldPlaced.find((i) => i.subParts?.length > 1);
    return { name: item.name, parts: item.subParts.map((p) => p.name), verts: item.geometry.getAttribute("position").count };
  });
  console.log("assembly placed:", JSON.stringify(proj));
  assert.ok(proj.parts.length >= 2, `装配体应有多个子件，实际 ${proj.parts.length}`);

  // --- 再放一件普通零件在旁边（劲松），让拾取范围内有两件 ---
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "零件和武器" }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForTimeout(1200);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const n0 = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n0, { timeout: 5000 });

  // --- 多件 → F 开「就近物品」列表 ---
  await page.keyboard.press("KeyF");
  await page.waitForTimeout(400);
  const itemsTitle = await page.locator(".endfield-inventory-head strong").last().textContent();
  const itemRows = await page.locator(".endfield-object-panel .endfield-char-row").allTextContents();
  console.log("items stage:", itemsTitle, JSON.stringify(itemRows));
  assert.equal(itemsTitle.trim(), "就近物品");
  assert.ok(itemRows.length >= 2, `就近物品应有多行，实际 ${itemRows.length}`);
  await page.screenshot({ path: join(shots, "items.png") });

  // 选第一行（最近的装配体）→ 物体操作
  await page.locator(".endfield-object-panel .endfield-char-row").first().click();
  await page.waitForTimeout(300);
  const actionRows = await page.locator(".endfield-object-panel .endfield-char-row").allTextContents();
  console.log("actions stage:", JSON.stringify(actionRows));
  assert.ok(actionRows.some((r) => r.includes("拿起")), "应有拿起操作");
  assert.ok(actionRows.some((r) => r.includes("零件")), "装配体应有零件入口");

  // --- 零件列表 ---
  await page.getByRole("button", { name: /零件（/ }).click();
  await page.waitForTimeout(300);
  const partRows = await page.locator(".endfield-object-panel .endfield-char-row").allTextContents();
  console.log("parts stage:", JSON.stringify(partRows.slice(0, 6)), "…");
  assert.ok(partRows.length >= 2, `零件列表应有多行，实际 ${partRows.length}`);
  await page.screenshot({ path: join(shots, "parts.png") });

  // 选第一个子件 → 子件操作
  await page.locator(".endfield-object-panel .endfield-char-row").first().click();
  await page.waitForTimeout(300);
  const partActionRows = await page.locator(".endfield-object-panel .endfield-char-row").allTextContents();
  console.log("part actions:", JSON.stringify(partActionRows));
  assert.ok(partActionRows.some((r) => r.includes("透明")), "子件应有透明操作");
  assert.ok(partActionRows.some((r) => r.includes("隐藏")), "子件应有隐藏操作");

  // 透明切换 → partVis 落 item + 序列化进 view.placed
  await page.getByRole("button", { name: /^透明$/ }).click();
  await page.waitForTimeout(1200);
  let vis = await page.evaluate(() => {
    const item = window.__endfieldPlaced.find((i) => i.subParts?.length > 1);
    return item?.partVis ?? null;
  });
  console.log("partVis after transparent:", JSON.stringify(vis));
  assert.equal(vis?.["0"]?.t, true, "透明后 partVis[0].t 应为 true");
  await page.waitForTimeout(1200); // 800ms 去抖写 view
  const saved = view.placed.find((i) => i.partVis);
  assert.ok(saved?.partVis?.["0"]?.t, "partVis 应持久化进 view.json placed");

  // 隐藏切换 → 场景里该子件网格 visible=false
  await page.getByRole("button", { name: /^隐藏$/ }).click();
  await page.waitForTimeout(400);
  const hiddenInfo = await page.evaluate(() => {
    const item = window.__endfieldPlaced.find((i) => i.subParts?.length > 1);
    const targetGeom = item.subParts[0].geometry;
    let meshVisible = true;
    window.__endfieldStage?.parent?.traverse?.((o) => { if (o.geometry === targetGeom) meshVisible = o.visible; });
    return { partVis: item.partVis, meshVisible };
  });
  console.log("after hide:", JSON.stringify({ partVis: hiddenInfo.partVis }));
  assert.equal(hiddenInfo.partVis?.["0"]?.h, true, "隐藏后 partVis[0].h 应为 true");
  assert.equal(hiddenInfo.meshVisible, false, "隐藏后子件网格应不可见");
  await page.screenshot({ path: join(shots, "part-hidden.png") });

  // B/返回逐级回退
  await page.getByRole("button", { name: "返回" }).click();
  await page.waitForTimeout(200);
  const backTitle = await page.locator(".endfield-inventory-head strong").last().textContent();
  assert.equal(backTitle.trim(), "零件", "从子件操作返回应回到零件列表");

  assert.deepEqual(errors, []);
  console.log("OK: 多件列表 / 装配体子件 / 透明隐藏 / 持久化 全部通过");
} finally {
  await browser.close();
}
