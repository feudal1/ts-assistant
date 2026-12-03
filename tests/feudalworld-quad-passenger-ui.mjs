/** Quad passenger regression: the driving seat keeps a copilot seat and the AI companion sits there on command.
 * Run against npm run dev + API: node tests/feudalworld-quad-passenger-ui.mjs */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  const view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）", placed: [], placedByScene: {} };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") {
      Object.assign(view, route.request().postDataJSON());
      return route.fulfill({ json: view });
    }
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_quad_passenger__", (route) => route.fulfill({ contentType: "text/html", body: `
    <style>html,body,#root{height:100%;margin:0;overflow:hidden}#root{display:flex;overflow:hidden}</style><div id="root"></div>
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
  await page.goto(`${origin}/__feudalworld_quad_passenger__`);
  await page.waitForFunction(() => window.__endfieldMesh && window.__feudalQuadControl?.legNames?.length === 4, null, { timeout: 90000 });
  await page.waitForFunction(() => window.__feudalCompanion?.userData.feudalLocomotion, null, { timeout: 90000 });

  // 在镇内平地唤醒放大四足，放下驾驶台并吸附到背架。
  await page.evaluate(() => {
    window.__feudalQuadControl.spawnEntityAt(0, 320);
    const q = window.__feudalQuad.position;
    const p = window.__endfieldMesh;
    p.position.set(q.x - 5, 0, q.z - 1);
    p.rotation.y = Math.atan2(q.x - p.position.x, q.z - p.position.z);
  });
  await page.waitForFunction(() => window.__feudalQuadControl.entityMode === "active" && window.__feudalQuad.userData.physics, null, { timeout: 30000 });
  await page.keyboard.press("i");
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__endfieldMode === "inventory", null, { timeout: 5000 });
  await page.getByRole("tab", { name: "工程物品" }).click();
  await page.getByRole("button", { name: "驾驶台" }).click();
  await page.waitForFunction(() => window.__endfieldHeld === "驾驶台", null, { timeout: 10000 });
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__endfieldPlaced?.some((item) => item.key === "eng-driving-seat" && item.quadMount), null, { timeout: 10000 });
  const chairId = await page.evaluate(() => window.__endfieldPlaced.find((item) => item.key === "eng-driving-seat").id);
  console.log("driving seat mounted on quad");

  // 先把小伴移出场景；玩家之后坐驾驶位时，不说话也应自动召唤回来。
  await page.keyboard.press("i");
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.getByRole("menuitem", { name: /通讯录/ }).click();
  await page.waitForFunction(() => window.__endfieldMode === "contacts", null, { timeout: 5000 });
  await page.getByRole("button", { name: /AI 小伴/ }).first().click();
  await page.getByRole("button", { name: "移除 AI 小伴" }).click();
  await page.waitForFunction(() => !window.__feudalCompanion, null, { timeout: 5000 });
  await page.getByRole("button", { name: "返回" }).click();
  await page.getByRole("button", { name: "返回" }).click();
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.__endfieldMode === "normal", null, { timeout: 5000 });

  // 玩家先坐驾驶位。
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__feudalQuadControl.seatMode === true && window.__feudalQuadControl.selfMode === true, null, { timeout: 5000 });
  console.log("player seated in driver seat");

  // 不说话：坐进驾驶位这件事本身就会召回小伴，并让它直接坐副驾驶。
  await page.waitForFunction(() => window.__feudalCompanion?.userData.feudalQuadPassenger
    && window.__feudalCompanion?.userData.feudalLocomotion?.current === "sit", null, { timeout: 5000 });
  const local = await page.evaluate((id) => {
    const chair = window.__endfieldMeshMap.get(id);
    const companion = window.__feudalCompanion;
    chair.updateWorldMatrix(true, false);
    const p = companion.position.clone();
    chair.worldToLocal(p);
    return { x: p.x, y: p.y, z: p.z, aiAction: companion.userData.aiAction };
  }, chairId);
  assert.ok(Math.abs(local.x + 5.15) < 0.35 && Math.abs(local.y + 3.35) < 0.35 && Math.abs(local.z - 0.35) < 0.35,
    `companion should sit at copilot anchor, got ${JSON.stringify(local)}`);
  assert.equal(local.aiAction, "ride");
  console.log("AI companion sits in quad copilot seat");

  // 车动起来后仍粘在副驾驶；玩家下车时小伴自动下车，不留悬空坐姿。
  await page.keyboard.press("Escape");
  await page.keyboard.down("w");
  await page.waitForTimeout(1600);
  const movingLocal = await page.evaluate((id) => {
    const chair = window.__endfieldMeshMap.get(id);
    const companion = window.__feudalCompanion;
    chair.updateWorldMatrix(true, false);
    const p = companion.position.clone();
    chair.worldToLocal(p);
    return { x: p.x, y: p.y, z: p.z, seated: Boolean(companion.userData.feudalQuadPassenger) };
  }, chairId);
  await page.keyboard.up("w");
  assert.ok(movingLocal.seated && Math.abs(movingLocal.x + 5.15) < 0.6 && Math.abs(movingLocal.z - 0.35) < 0.6,
    `companion should remain attached while quad moves, got ${JSON.stringify(movingLocal)}`);
  await page.keyboard.press("r");
  await page.waitForFunction(() => window.__feudalQuadControl.seatMode === false
    && !window.__feudalCompanion?.userData.feudalQuadPassenger
    && window.__feudalCompanion?.userData.feudalLocomotion?.current !== "sit", null, { timeout: 7000 });
  console.log("AI companion leaves copilot seat with player");

  assert.deepEqual(errors, []);
  console.log("feudalworld-quad-passenger-ui OK");
} finally {
  await browser.close();
}
