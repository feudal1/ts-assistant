/** 就近物品环境选择：
 * 1) 名字浮标摊开不重叠 + 引线 canvas 有画线
 * 2) 方向键不用先按 Y：ArrowLeft 直接进 items 选择态
 * 3) items 阶段按屏幕空间顺序左右跳（ArrowRight 焦点往屏幕右移）
 * 4) 点被动名字浮标直接开该物品操作菜单
 */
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
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）", placed: [] };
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

  const placeTree = async () => {
    await page.keyboard.press("KeyI");
    await page.getByRole("menuitem", { name: "物品栏" }).click();
    await page.getByRole("tab", { name: /零件和武/ }).click();
    await page.getByRole("button", { name: /劲松/ }).click();
    await page.waitForFunction(() => window.__endfieldHeld, null, { timeout: 15000 });
    const n = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("KeyF");
      try {
        await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n, { timeout: 6000 });
        return;
      } catch { /* retry */ }
    }
    throw new Error("F 放下失败");
  };

  // 三棵树围在角色身边（间距很近，浮标必须摊开才不重叠）
  await placeTree();
  await page.evaluate(() => { const m = window.__endfieldMesh; m.position.set(m.position.x + 6, m.position.y, m.position.z + 4); });
  await placeTree();
  await page.evaluate(() => { const m = window.__endfieldMesh; m.position.set(m.position.x - 3, m.position.y, m.position.z + 6); });
  await placeTree();
  await page.evaluate(() => {
    const its = (window.__endfieldPlaced ?? []).filter((i) => !i.pickup);
    const cx = its.reduce((s, i) => s + i.position[0], 0) / its.length;
    const cz = its.reduce((s, i) => s + i.position[1], 0) / its.length;
    window.__endfieldMesh.position.set(cx, 0, cz);
  });
  await page.waitForTimeout(700);

  // 1) 浮标可见且不重叠；引线 canvas 有画线
  const labelRects = await page.evaluate(() =>
    [...document.querySelectorAll(".endfield-nearlabel")]
      .filter((el) => el.style.opacity === "1")
      .map((el) => el.getBoundingClientRect().toJSON()),
  );
  console.log("visible labels:", labelRects.length, labelRects.map((r) => `${r.left | 0},${r.top | 0}`).join(" "));
  assert.ok(labelRects.length >= 1, "应有名字浮标");
  for (let i = 0; i < labelRects.length; i++) {
    for (let j = i + 1; j < labelRects.length; j++) {
      const a = labelRects[i], b = labelRects[j];
      const overlap = a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
      assert.ok(!overlap, `浮标 ${i} 和 ${j} 重叠了`);
    }
  }
  const leadPixels = await page.evaluate(() => {
    const c = document.querySelector(".endfield-nearleads");
    if (!c) return 0;
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  });
  console.log("lead canvas painted px:", leadPixels);
  assert.ok(leadPixels > 20, `引线层应有画线，实际 ${leadPixels}px`);

  // 2) 不按 Y，直接按方向键 → 进 items 选择态
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  const chipX = async () =>
    await page.evaluate(() => {
      const el = document.querySelector(".endfield-worldchip--active");
      return el ? new DOMMatrixReadOnly(getComputedStyle(el).transform).e : null;
    });
  const left = await chipX();
  assert.notEqual(left, null, "items 阶段应有激活浮标");
  console.log("active chip x:", left, "chips:", await page.locator(".endfield-worldchip").count());

  // 3) ArrowRight → 焦点往屏幕右移（空间顺序，不是列表顺序）
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(250);
  const afterR = await chipX();
  console.log("after ArrowRight x:", afterR);
  assert.ok(afterR !== null && afterR > left, `ArrowRight 应往屏幕右跳：${left} → ${afterR}`);
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(250);
  const backL = await chipX();
  assert.ok(backL !== null && backL < afterR, `ArrowLeft 应往屏幕左跳：${afterR} → ${backL}`);

  // Esc 退回 normal；4) 点被动浮标直接开操作菜单
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.__endfieldMode === "normal", null, { timeout: 5000 });
  await page.locator(".endfield-nearlabel").first().click();
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  const hasActions = await page.locator(".endfield-char-row", { hasText: "拿起" }).count();
  console.log("actions rows 拿起:", hasActions);
  assert.ok(hasActions >= 1, "点浮标应直接开该物品的操作菜单");

  assert.deepEqual(errors, []);
  console.log("OK: 就近物品空间选择 + 引线浮标 全部通过");
} finally {
  await browser.close();
}
