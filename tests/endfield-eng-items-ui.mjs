/** Run against npm run dev + API: node tests/endfield-eng-items-ui.mjs [screenshot-dir]
 * 物品栏「工程物品」分类：木梯/斜坡板 → 拿出 → 放下 → 角色沿坡面走上去。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shots = join(process.argv[2] || tmpdir(), "endfield-eng-items");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）" };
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

  // 1. 物品栏 → 工程物品 分类：木梯 + 斜坡板，缩略图为本地 data URL
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "工程物品" }).click();
  const cells = page.locator(".endfield-inv-cell:not(.endfield-inv-cell--empty)");
  assert.equal(await cells.count(), 3, "工程物品应有 3 件");
  const names = await cells.locator(".endfield-inv-name").allInnerTexts();
  assert.deepEqual(names.sort(), ["斜坡板", "木平台", "木梯"]);
  const thumbs = await cells.locator("img.endfield-inv-thumb").evaluateAll((imgs) => imgs.map((i) => i.src));
  assert.equal(thumbs.length, 3);
  assert.ok(thumbs.every((src) => src.startsWith("data:image/")), `缩略图应是 data URL: ${thumbs}`);
  console.log("工程物品分类：木梯 + 斜坡板 + 缩略图 OK");

  const pos = () => page.evaluate(() => window.__endfieldMesh.position.toArray());
  const yaw = () => page.evaluate(() => window.__endfieldMesh.rotation.y);
  const watchY = async (ms) => { // 采样走坡期间的最高点
    let peak = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      peak = Math.max(peak, (await pos())[1]);
      await page.waitForTimeout(40);
    }
    return peak;
  };
  /** 放下工程物品后瞬移到坡脚外（朝上坡方向），按住 W 走并采样最高点。 */
  const climbTest = async (back, walkMs) => {
    const [px, , pz] = await pos();
    const yw = await yaw();
    const dir = [Math.sin(yw), Math.cos(yw)];
    const cx = px + dir[0] * 4.5;
    const cz = pz + dir[1] * 4.5;
    await page.evaluate(([x, z]) => window.__endfieldMesh.position.set(x, 0, z), [cx - dir[0] * back, cz - dir[1] * back]);
    await page.waitForTimeout(200);
    await page.keyboard.down("KeyW");
    const peak = await watchY(walkMs);
    await page.keyboard.up("KeyW");
    return peak;
  };

  // 2. 斜坡板：拿出 → 放下 → 走到顶（rise 14，walk 高度应 > 10）
  // 工程物品即时装载；放下后经 __endfieldPlaced 调试口确认（手持在常态下无 DOM 状态条）
  await page.getByRole("button", { name: /斜坡板/ }).click();
  await page.waitForTimeout(600);
  const beforeRamp = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((n) => (window.__endfieldPlaced ?? []).length === n + 1, beforeRamp, { timeout: 5000 });
  const rampItem = await page.evaluate(() => window.__endfieldPlaced.filter((i) => i.source === "eng").at(-1));
  assert.equal(rampItem.name, "斜坡板");
  assert.ok(rampItem.ramp, "放下的斜坡板必须带可行走坡面");
  const peakRamp = await climbTest(26, 4000);
  await page.screenshot({ path: join(shots, "eng-ramp.png") });
  assert.ok(peakRamp > 10, `沿斜坡板应走到高 10 以上，峰值 ${peakRamp}`);
  console.log(`斜坡板爬坡 OK，峰值高度 ${peakRamp.toFixed(1)}`);

  // 3. 木梯：拿出 → 放下 → 登上（rise 32.4，峰值应 > 25）
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "工程物品" }).click();
  await page.getByRole("button", { name: /木梯/ }).click();
  await page.waitForTimeout(600);
  const beforeLadder = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((n) => (window.__endfieldPlaced ?? []).length === n + 1, beforeLadder, { timeout: 5000 });
  const ladderItem = await page.evaluate(() => window.__endfieldPlaced.filter((i) => i.source === "eng").at(-1));
  assert.equal(ladderItem.name, "木梯");
  assert.ok(ladderItem.ramp, "放下的木梯必须带可行走坡面");
  const peakLadder = await climbTest(12, 2500);
  await page.screenshot({ path: join(shots, "eng-ladder.png") });
  assert.ok(peakLadder > 25, `沿木梯应爬到高 25 以上，峰值 ${peakLadder}`);
  console.log(`木梯攀爬 OK，峰值高度 ${peakLadder.toFixed(1)}`);

  // 4. 走下/落地回平地
  await page.waitForFunction(() => window.__endfieldMesh.position.y < 0.5, null, { timeout: 8000 });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ peakRamp, peakLadder, shots }, null, 2));
} finally {
  await browser.close();
}
