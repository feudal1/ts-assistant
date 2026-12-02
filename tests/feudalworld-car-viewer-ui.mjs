/** Full viewer: run against npm run dev + API: node tests/feudalworld-car-viewer-ui.mjs [screenshot.png] */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  await page.route("**/api/game-buddy/aiped-state", (route) => route.fulfill({ status: 503, json: { ok: false, online: false, message: "test offline" } }));
  await page.route("**/api/endfield/companion", (route) => route.fulfill({ json: { action: "follow", say: "", model: "test-model" } }));
  await page.addInitScript(() => {
    window.__testButtons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    navigator.getGamepads = () => [{ connected: true, axes: [0, 0, 0, 0], buttons: window.__testButtons }];
  });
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
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion, null, { timeout: 60000 });
  console.log("Lightweight character loaded");
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(900);
  await page.keyboard.up("KeyW");
  await page.waitForTimeout(500);
  const followGap = await page.evaluate(() => {
    const player = window.__endfieldMesh.position;
    const companion = window.__feudalCompanion.position;
    return Math.hypot(companion.x - player.x, companion.z - player.z);
  });
  assert.ok(followGap < 55, `companion keeps up while following (gap ${followGap})`);
  // Wait for the car GLB, then stand beside it on the country road.
  await page.waitForFunction(() => Boolean(window.__endfieldStage?.userData.feudalworldCarModel), null, { timeout: 30000 });
  await page.evaluate(() => {
    const mesh = window.__endfieldMesh;
    mesh.position.set(2.97 * 12.5 + 10, 16, 46 * 12.5);
  });
  await page.waitForTimeout(400);
  await page.keyboard.press("KeyR");
  await page.waitForFunction(() => Boolean(window.__endfieldMesh.userData.feudalCar), null, { timeout: 5000 });
  const before = await page.evaluate(() => window.__endfieldMesh.userData.feudalCar.car.root.position.toArray());
  await page.keyboard.down("KeyW"); await page.waitForTimeout(1500); await page.keyboard.up("KeyW");
  const after = await page.evaluate(() => window.__endfieldMesh.userData.feudalCar.car.root.position.toArray());
  const moved = Math.hypot(after[0] - before[0], after[2] - before[2]);
  assert.ok(moved > 80, `car drove ${moved} world units`);
  await page.waitForFunction(() => window.__feudalCompanion?.userData.feudalCar?.seat === "passenger", null, { timeout: 5000 });
  const passengerGap = await page.evaluate(() => {
    const car = window.__endfieldMesh.userData.feudalCar.car.root.position;
    const companion = window.__feudalCompanion.position;
    return Math.hypot(companion.x - car.x, companion.z - car.z);
  });
  assert.ok(passengerGap > 3 && passengerGap < 14, `companion rides offset in passenger seat (gap ${passengerGap})`);
  await page.screenshot({ path: process.argv[2] || "car-viewer.png" });
  await page.keyboard.press("KeyR");
  await page.waitForFunction(() => !window.__endfieldMesh.userData.feudalCar, null, { timeout: 5000 });
  await page.waitForFunction(() => !window.__feudalCompanion?.userData.feudalCar, null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__endfieldMesh.visible), true, "rider visible after exit");
  assert.deepEqual(errors, []);
  console.log("Car: enter, AI passenger, drive, exit OK", JSON.stringify({ moved, passengerGap }));
} finally { await browser.close(); }
