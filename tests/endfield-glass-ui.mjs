/** 玻璃平台：恢复 → 材质半透明（高透明非全透明）→ 人能站上台面 →「修改长宽」可用 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => {
    if (e.message.includes("module specifier")) return;
    if (!errors.length) console.error(e.message);
    errors.push(e.message);
  });
  let view = {
    model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）",
    placed: [{
      name: "玻璃平台", source: "eng", key: "eng-glass-platform",
      position: [0, 0], rotY: 0,
      ramp: { yaw: 0, halfLen: 20, halfWid: 20, h0: 4, h1: 4 },
    }],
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
  await page.addStyleTag({ content: await readFile("../feudalworld/src/endfield.css", "utf8") });
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });
  await page.waitForFunction(
    () => {
      const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-glass-platform");
      return it && window.__endfieldMeshMap?.get(it.id);
    },
    null, { timeout: 30000 },
  );

  // 1) 材质：半透明高透（transparent + opacity<1 + depthWrite 关）
  const mat = await page.evaluate(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-glass-platform");
    const m = window.__endfieldMeshMap?.get(it.id);
    let out = null;
    m?.traverse((o) => { if (o.material) out = { transparent: o.material.transparent, opacity: o.material.opacity, depthWrite: o.material.depthWrite, vertexColors: o.material.vertexColors }; });
    return out;
  });
  console.log("glass material:", mat);
  assert.ok(mat && mat.transparent === true && mat.opacity > 0.1 && mat.opacity < 0.8, `玻璃应高透明，实际 ${JSON.stringify(mat)}`);
  assert.equal(mat.depthWrite, false);

  // 2) 人站上玻璃台面 → y≈4
  await page.evaluate(() => window.__endfieldMesh.position.set(0, 6, 0));
  let prev = -1e9, y = 0;
  for (let i = 0; i < 30; i++) {
    y = await page.evaluate(() => window.__endfieldMesh.position.y);
    if (Math.abs(y - prev) < 0.01) break;
    prev = y;
    await page.waitForTimeout(150);
  }
  console.log("stand on glass y:", y);
  assert.ok(y > 3 && y < 5.5, `站上玻璃台面 y=${y.toFixed(2)}（预期≈4）`);

  // 3) 「修改长宽」对玻璃平台生效
  await page.evaluate(() => window.__endfieldMesh.position.set(0, 5, 20));
  await page.waitForTimeout(500);
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  await page.waitForTimeout(300);
  console.log("menu rows:", await page.locator(".endfield-char-row").allTextContents());
  await page.locator(".endfield-char-row", { hasText: "修改长宽" }).first().click();
  await page.locator(".endfield-char-row", { hasText: "减宽" }).first().click();
  await page.waitForFunction(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-glass-platform");
    return it && it.boardW === 36;
  }, null, { timeout: 5000 });
  console.log("resized glass boardW=36 ✓");

  assert.deepEqual(errors, []);
  console.log("OK: 玻璃平台 全部通过");
} finally {
  await browser.close();
}
