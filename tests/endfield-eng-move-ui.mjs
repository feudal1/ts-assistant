/** Run against npm run dev + API: node tests/endfield-eng-move-ui.mjs [screenshot-dir]
 * 手持物品时移动输入改挪落点：WASD 不走人、幽灵/落点跟着移动方向平移。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shots = join(process.argv[2] || tmpdir(), "endfield-eng-move");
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

  // 取木平台
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "工程物品" }).click();
  await page.getByRole("button", { name: /木平台/ }).click();
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // 手持时按 W：角色不应移动，落点应向前挪
  const [cx0, , cz0] = await pos();
  const yw = await yaw();
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(700);
  await page.keyboard.up("KeyW");
  const [cx1, , cz1] = await pos();
  const charMoved = Math.hypot(cx1 - cx0, cz1 - cz0);
  assert.ok(charMoved < 0.5, `手持时角色不应移动，实测位移 ${charMoved}`);
  console.log(`手持按 W 角色不动 OK（位移 ${charMoved.toFixed(3)}）`);

  // 放下：落点 = 面前 4.5 + 挪出的偏移（按 W 约 0.7s 应挪出 >5）
  const n0 = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n0, { timeout: 5000 });
  const placed = await page.evaluate(() => window.__endfieldPlaced.find((i) => i.name === "木平台"));
  const baseX = cx1 + Math.sin(yw) * 4.5;
  const baseZ = cz1 + Math.cos(yw) * 4.5;
  const drift = Math.hypot(placed.position[0] - baseX, placed.position[1] - baseZ);
  assert.ok(drift > 5, `落点应被挪离默认面前点，实测偏移 ${drift}`);
  console.log(`落点偏移 OK：${drift.toFixed(1)}（按 W 向前挪）`);
  await page.screenshot({ path: join(shots, "eng-move.png") });

  // 放下后角色恢复可动
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(500);
  await page.keyboard.up("KeyW");
  const [cx2, , cz2] = await pos();
  const moved2 = Math.hypot(cx2 - cx1, cz2 - cz1);
  assert.ok(moved2 > 1, `放下后角色应恢复移动，实测 ${moved2}`);
  console.log(`放下后角色恢复移动 OK（位移 ${moved2.toFixed(1)}）`);

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ charMoved, drift, moved2, shots }, null, 2));
} finally {
  await browser.close();
}
