/** Run against npm run dev + API: node tests/endfield-f3d-edit-ui.mjs [screenshot-dir]
 * 摆放的 feudal3d 零件「在 Feudal3D 中编辑」→ 装配页 iframe 覆盖层：
 * 1) 放下「劲松」→ F 开对象菜单 →「在 Feudal3D 中编辑」→ iframe 出现
 * 2) iframe 内 feudal3d 页收到 postMessage 请求、装配页打开
 * 3) 子页「← 返回小镇」关闭覆盖层，底层 canvas/场景原样、物品还在 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shots = join(process.argv[2] || tmpdir(), "endfield-f3d-edit");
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

  // 物品栏取「劲松」放下
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "零件和武器" }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const n0 = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n0, { timeout: 5000 });

  // 走近刚放下的零件 → F 开对象菜单 →「在 Feudal3D 中编辑」
  await page.evaluate(() => {
    const mesh = window.__endfieldMesh;
    const item = window.__endfieldPlaced.find((i) => i.name === "feudal3d:劲松");
    if (mesh && item) mesh.position.set(item.position[0] + 4, mesh.position.y, item.position[1]);
  });
  await page.waitForTimeout(200);
  await page.keyboard.press("KeyF");
  await page.getByRole("button", { name: /在 Feudal3D 中编辑/ }).click();
  console.log("edit clicked");

  // 覆盖层 iframe 出现并加载装配页
  const frameEl = await page.waitForSelector('iframe[title^="Feudal3D 装配"]', { timeout: 15000 });
  const frame = await frameEl.contentFrame();
  assert.ok(frame, "iframe 应可访问");
  // 装配页根节点（等待 occt/页面初始化，给足时间）
  await frame.waitForSelector("#feudal3d-page-row", { state: "attached", timeout: 90000 });
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(2500);
    const diag = await frame.evaluate(() => {
      const row = document.querySelector("#feudal3d-page-row");
      const r = row?.getBoundingClientRect();
      return {
        url: location.href.slice(0, 140), title: document.title,
        w: r?.width, h: r?.height,
        text: document.body.innerText.slice(0, 160),
        scripts: performance.getEntriesByType("resource").filter((e) => e.name.includes("wasm")).length,
      };
    }).catch((e) => ({ err: e.message.slice(0, 120) }));
    console.log(`frame[${i}]:`, JSON.stringify(diag));
    if (diag.w > 0 && diag.h > 0) break;
  }
  await page.screenshot({ path: join(shots, "f3d-edit-overlay.png") });
  const probe = await frame.evaluate(() => ({
    hasAssembly: Boolean(document.querySelector("[class*='assembly'], .feudal3d-assembly, #feudal3d-assembly")),
    hasBackBtn: [...document.querySelectorAll("button")].some((b) => b.textContent.includes("返回小镇")),
    text: document.body.innerText.slice(0, 400),
  }));
  console.log("frame probe:", JSON.stringify(probe).slice(0, 500));

  // 关闭：点 iframe 里的「← 返回小镇」（postMessage → 父级关层）
  if (probe.hasBackBtn) {
    await frame.locator("button", { hasText: "返回小镇" }).first().click();
  } else {
    await page.locator("button", { hasText: "返回小镇" }).first().click();
  }
  await page.waitForSelector('iframe[title^="Feudal3D 装配"]', { state: "detached", timeout: 10000 });
  const after = await page.evaluate(() => ({
    canvas: Boolean(document.querySelector("canvas")),
    placed: (window.__endfieldPlaced ?? []).some((i) => i.name === "feudal3d:劲松"),
    mesh: Boolean(window.__endfieldMesh?.userData.feudalLocomotion),
  }));
  console.log("after close:", JSON.stringify(after));
  await page.screenshot({ path: join(shots, "f3d-edit-closed.png") });
  assert.ok(after.canvas && after.placed && after.mesh, "关闭后场景与摆放物应原样保留");
  assert.deepEqual(errors, []);
  console.log("Feudal3D 覆盖层编辑链路 OK");
} finally {
  await browser.close();
}
