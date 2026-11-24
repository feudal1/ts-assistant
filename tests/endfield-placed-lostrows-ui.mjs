/** 防丢档回归：
 * 1) view.placed 里混一条取不到几何的行 → 恢复成功其余、失败行留在存档
 * 2) 再放一件 → view.placed 应仍含失败行（不被覆盖丢档）
 * 3) 站立不动时 locomotion 状态 = idle（不再原地播走路）
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = [];
  // dev 下 ammo wasm 的 ?url 动态导入拿不到地址，产生 "module specifier 'undefined'" 噪音（exe 里正常）
  page.on("pageerror", (e) => {
    if (e.message.includes("module specifier")) return;
    if (!errors.length) console.error(e.message);
    errors.push(e.message);
  });
  let view = {
    model: "builtin:riverbend-traveler",
    scene: "河湾小镇（轻量）",
    placed: [
      { name: "feudal3d:劲松", source: "part", key: "feudal3d:劲松|默认", position: [3, 3], rotY: 0 },
      { name: "幽灵零件", source: "part", key: "feudal3d:不存在的零件", position: [5, 5], rotY: 0 },
    ],
  };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (r) => r.fulfill({ contentType: "text/javascript", body: "export const createHotContext=()=>({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}});export const injectQuery=()=>{};export const updateStyle=()=>{};export const removeStyle=()=>{};" }));
  await page.route("**/__feudalworld_viewer_test__", (r) => r.fulfill({ contentType: "text/html", body: `
<style>html,body,#root{height:100%;margin:0}#root{display:flex}</style><div id="root"></div>
<script type="module">
import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>(t)=>t;window.__vite_plugin_react_preamble_installed__=true;
const [{default:React},{default:ReactDOM},{default:Page}]=await Promise.all([import('/node_modules/.vite/deps/react.js'),import('/node_modules/.vite/deps/react-dom_client.js'),import('/src/EndfieldPage.tsx')]);
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Page));
</script>` }));
  await page.goto(`${origin}/__feudalworld_viewer_test__`);
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });
  await page.waitForFunction(() => (window.__endfieldPlaced ?? []).some((i) => i.name?.includes("劲松")), null, { timeout: 15000 });
  await page.waitForTimeout(800);

  const restored = await page.evaluate(() => (window.__endfieldPlaced ?? []).map((i) => i.name));
  console.log("restored:", JSON.stringify(restored));
  assert.ok(restored.some((n) => n.includes("劲松")), "劲松应恢复");
  assert.ok(!restored.includes("幽灵零件"), "幽灵零件不该出现");

  // 站立 idle 断言（locomotion 运行时当前状态）
  const loco = await page.evaluate(() => window.__endfieldMesh?.userData?.feudalLocomotion?.current ?? null);
  console.log("locomotion state:", loco);
  assert.equal(loco, "idle", "站立应播 idle 而不是 walk");

  // 再放一件 → 写回后失败行「幽灵零件」应仍在 placed 里（防丢档）
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("button", { name: /景石/ }).click();
  await page.waitForFunction(() => window.__endfieldHeld, null, { timeout: 15000 });
  const n0 = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("KeyF");
    try {
      await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n0, { timeout: 6000 });
      break;
    } catch {
      if (i === 2) throw new Error("F 放下失败");
    }
  }
  await page.waitForTimeout(1400); // 800ms 去抖写回
  const savedNames = (view.placed ?? []).map((i) => i.name);
  console.log("saved:", JSON.stringify(savedNames));
  assert.ok(savedNames.includes("幽灵零件"), `恢复失败的行应保留在存档里，实际 ${JSON.stringify(savedNames)}`);
  assert.ok(savedNames.some((n) => n.includes("劲松")), "劲松应在档");
  assert.ok(savedNames.some((n) => n.includes("景石")), "新放的景石应在档");

  assert.deepEqual(errors, []);
  console.log("OK: 失败行保档 + idle 站立 通过");
} finally {
  await browser.close();
}
