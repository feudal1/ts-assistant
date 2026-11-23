/** Run against npm run dev + API: node tests/endfield-f3d-color-ui.mjs [screenshot-dir]
 * feudal3d 零件颜色：物品栏取「劲松」（4 个体、4 个配色）放下后，
 * 几何应带 color 顶点属性且颜色数 ≥2，渲染材质 vertexColors=true。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shots = join(process.argv[2] || tmpdir(), "endfield-f3d-color");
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

  // 零件和武器 → 劲松（4 个体：深绿/浅绿两色树冠）
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "零件和武器" }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // 放下（新放的物品在数组开头，按名字找，末尾是场景预置小动物）
  const n0 = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n0, { timeout: 5000 });
  const info = await page.evaluate(() => {
    const item = window.__endfieldPlaced.find((i) => i.name === "feudal3d:劲松") ?? window.__endfieldPlaced[0];
    const col = item.geometry.getAttribute("color");
    if (!col) return { name: item.name, hasColor: false };
    const uniq = new Set();
    for (let i = 0; i < col.count; i += 7) uniq.add(`${col.getX(i).toFixed(2)},${col.getY(i).toFixed(2)},${col.getZ(i).toFixed(2)}`);
    // 遍历场景找到这块几何的网格，确认材质开了 vertexColors
    let vertexColors = false;
    const root = window.__endfieldStage?.parent;
    root?.traverse?.((o) => { if (o.geometry === item.geometry && o.material?.vertexColors) vertexColors = true; });
    return { name: item.name, hasColor: true, verts: item.geometry.getAttribute("position").count, colors: [...uniq], vertexColors };
  });
  console.log("placed:", JSON.stringify(info));
  await page.screenshot({ path: join(shots, "f3d-color.png") });

  assert.equal(info.name, "feudal3d:劲松");
  assert.ok(info.hasColor, "几何应带 color 顶点属性");
  assert.ok(info.colors.length >= 2, `劲松应有多种体色，实测 ${JSON.stringify(info.colors)}`);
  assert.ok(info.vertexColors, "渲染材质应开 vertexColors");
  console.log(`劲松顶点色 OK：${info.colors.length} 种颜色 ${info.colors.join(" | ")}`);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
