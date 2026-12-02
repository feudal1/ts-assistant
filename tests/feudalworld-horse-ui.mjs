/** Run against npm run dev + API: node tests/feudalworld-horse-ui.mjs [screenshot.png] */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  let decisions = 0;
  let sceneImage = "";
  await page.route("**/api/game-buddy/aiped-state", (route) => route.fulfill({ status: 503, json: { ok: false, online: false, message: "test offline" } }));
  await page.route("**/api/endfield/companion", (route) => {
    decisions++;
    const request = route.request().postDataJSON();
    if (request.image) {
      assert.match(request.image, /^data:image\/jpeg;base64,/);
      sceneImage = request.image;
    }
    return route.fulfill({ json: { action: request.message ? "jump" : "follow", say: request.message ? "好，跳一下！" : "我跟着你。", model: "test-model" } });
  });
  await page.addInitScript(() => {
    window.__testButtons = Array.from({length: 17}, () => ({ pressed: false, value: 0 }));
    navigator.getGamepads = () => [{ connected: true, axes: [0,0,0,0], buttons: window.__testButtons }];
  });
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  // Isolate the test's selection from the user's shared character/scene.
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）" };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  // This test mounts a single page without Vite's HTML transform; HMR is unnecessary.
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
  // Town horse: R mounts near the hitching rail, riding outpaces walking, R again dismounts.
  const ride = async (riding) => {
    const a = await page.evaluate(() => window.__endfieldMesh.position.toArray());
    await page.keyboard.down("KeyW"); await page.waitForTimeout(500); await page.keyboard.up("KeyW");
    const b = await page.evaluate(() => window.__endfieldMesh.position.toArray());
    assert.equal(await page.evaluate(() => Boolean(window.__endfieldMesh.userData.feudalMount)), riding);
    return Math.hypot(b[0] - a[0], b[2] - a[2]);
  };
  const toHorse = () => page.evaluate(() => { window.__endfieldMesh.position.set(6.5 * 12.5, 0, 28.4 * 12.5); });
  await toHorse(); await page.waitForTimeout(200);
  const walked = await ride(false);
  await toHorse(); await page.waitForTimeout(200);
  await page.getByText("R / 手柄 X：上马").waitFor();
  await page.keyboard.press("KeyR");
  await page.waitForFunction(() => window.__endfieldMesh.userData.feudalMount && window.__endfieldMesh.position.y > 8);
  const rode = await ride(true);
  await page.screenshot({ path: process.argv[2] || "horse-viewer.png" });
  assert.ok(rode > walked * 1.8, `riding ${rode} vs walking ${walked}`);
  await page.keyboard.press("KeyR");
  await page.waitForFunction(() => !window.__endfieldMesh.userData.feudalMount && window.__endfieldMesh.position.y < 0.5);
  assert.deepEqual(errors, []);
  console.log("Horse: mount, faster ride, dismount OK", JSON.stringify({ walked, rode }));
} finally { await browser.close(); }
