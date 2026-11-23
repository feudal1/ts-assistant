/** Run against npm run dev + API: node tests/endfield-eng-platform-ui.mjs [screenshot-dir]
 * 工程物品「木平台」：悬空平台 + 高度控制。
 * 流程：木梯爬到顶 → 在顶上取木平台（posY 自动 = 脚高-板厚）→ 放下 → 走上平台。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shots = join(process.argv[2] || tmpdir(), "endfield-eng-platform");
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

  const pos = () => page.evaluate(() => window.__endfieldMesh.position.toArray());
  const yaw = () => page.evaluate(() => window.__endfieldMesh.rotation.y);
  const placedEng = () => page.evaluate(() => window.__endfieldPlaced.filter((i) => i.source === "eng").at(-1));
  const takeEngItem = async (name) => {
    await page.keyboard.press("KeyI");
    await page.getByRole("menuitem", { name: "物品栏" }).click();
    await page.getByRole("tab", { name: "工程物品" }).click();
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  };
  const drop = async () => {
    const n = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
    await page.keyboard.press("KeyF");
    await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n, { timeout: 5000 });
    return placedEng();
  };

  // 1. 工程物品三件：木梯/斜坡板/木平台
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "工程物品" }).click();
  const cells = page.locator(".endfield-inv-cell:not(.endfield-inv-cell--empty)");
  assert.equal(await cells.count(), 3, "工程物品应有 3 件");
  const names = await cells.locator(".endfield-inv-name").allInnerTexts();
  assert.deepEqual(names.sort(), ["斜坡板", "木平台", "木梯"]);
  await page.getByRole("button", { name: /木梯/ }).click();
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  console.log("工程物品分类：木梯 + 斜坡板 + 木平台 OK");

  // 2. 放木梯并爬到顶
  const ladder = await drop();
  assert.equal(ladder.name, "木梯");
  // 瞬移到坡脚外，朝上坡方向走
  {
    const [px, , pz] = await pos();
    const yw = await yaw();
    const dir = [Math.sin(yw), Math.cos(yw)];
    const cx = px + dir[0] * 4.5;
    const cz = pz + dir[1] * 4.5;
    await page.evaluate(([x, z]) => window.__endfieldMesh.position.set(x, 0, z), [cx - dir[0] * 12, cz - dir[1] * 12]);
    await page.waitForTimeout(200);
    await page.keyboard.down("KeyW");
    await page.waitForFunction(() => window.__endfieldMesh.position.y > 30, null, { timeout: 6000 });
    await page.keyboard.up("KeyW");
  }
  const topY = (await pos())[1];
  assert.ok(topY > 30, `应爬到梯顶 >30，实测 ${topY}`);
  console.log(`木梯登顶 OK，高度 ${topY.toFixed(1)}`);

  // 3. 在梯顶取木平台：posY 应自动 = 脚高 − 台面高（32.4 - 4 ≈ 28）
  await takeEngItem("木平台");
  console.log(`取物时 y=${(await pos())[1].toFixed(1)}`);
  const platform = await drop();
  console.log(`放下后 y=${(await pos())[1].toFixed(1)}，平台 posY=${platform.posY}`);
  assert.equal(platform.name, "木平台");
  assert.ok(platform.posY > 20, `平台应在空中放置，posY=${platform.posY}`);
  const deckTop = platform.posY + platform.ramp.h0;
  assert.ok(Math.abs(deckTop - topY) < 4, `台面 ${deckTop} 应与梯顶 ${topY} 齐平`);
  console.log(`木平台放下：posY=${platform.posY}，台面高 ${deckTop}`);

  // 4a. 直接传到平台中心：验证悬空台面本身能支撑（排除墙体推挤干扰）
  await page.evaluate(([x, z]) => window.__endfieldMesh.position.set(x, 40, z), platform.position);
  await page.waitForTimeout(800);
  const midY = (await pos())[1];
  assert.ok(midY > 28, `传到平台中心应站上台面 >28，实测 ${midY}`);
  console.log(`平台中心站立 OK，y=${midY.toFixed(1)}`);

  // 4b. 从梯顶方向走上平台：沿面向走 0.9s，站住后高度应保持
  {
    const yw = await yaw();
    const dir = [Math.sin(yw), Math.cos(yw)];
    await page.evaluate(([x, z, y]) => window.__endfieldMesh.position.set(x, y, z),
      [platform.position[0] - dir[0] * 22, platform.position[1] - dir[1] * 22, 31]);
    await page.waitForTimeout(200);
    await page.keyboard.down("KeyW");
    let maxY = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < 500) {
      maxY = Math.max(maxY, (await pos())[1]);
      await page.waitForTimeout(40);
    }
    await page.keyboard.up("KeyW");
    await page.waitForTimeout(1000);
    const [fx, fy, fz] = await pos();
    console.log(`走位轨迹: 平台中心=(${platform.position[0].toFixed(0)},${platform.position[1].toFixed(0)}) 停于=(${fx.toFixed(0)},${fz.toFixed(0)}) y=${fy.toFixed(1)} 峰值=${maxY.toFixed(1)}`);
    await page.screenshot({ path: join(shots, "eng-platform.png") });
    assert.ok(fy > 24, `走上平台应 >24，实测 ${fy}`);
    console.log(`走上平台 OK，y=${fy.toFixed(1)}`);
  }

  // 5. 手动调高：再取一块平台，按 PageUp 抬 8，posY 应 +8
  await takeEngItem("木平台");
  for (let i = 0; i < 2; i++) await page.keyboard.press("PageUp");
  await page.waitForTimeout(300);
  const platform2 = await drop();
  assert.equal(platform2.name, "木平台");
  assert.ok(platform2.posY > platform.posY, `第二块平台 posY=${platform2.posY} 应高于第一块 ${platform.posY}`);
  console.log(`手动调高 OK：posY=${platform2.posY}`);

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ topY, deckTop, midY, posY2: platform2.posY, shots }, null, 2));
} finally {
  await browser.close();
}
