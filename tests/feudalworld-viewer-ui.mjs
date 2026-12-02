/** Run against npm run dev + API: node tests/feudalworld-viewer-ui.mjs */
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
  assert.equal(await page.locator(".feudalworld-scene-tag").count(), 1);
  const runtimeState = () => page.evaluate(() => window.__endfieldMesh.userData.feudalLocomotion.current);
  const checkMovement = async () => {
    await page.keyboard.down("KeyW");
    await page.waitForFunction(() => window.__endfieldMesh.userData.feudalLocomotion.current === "walk");
    await page.keyboard.down("ShiftLeft");
    await page.waitForFunction(() => window.__endfieldMesh.userData.feudalLocomotion.current === "run");
    await page.keyboard.down("Space");
    await page.waitForFunction(() => window.__endfieldMesh.position.y > 2 && window.__endfieldMesh.userData.feudalLocomotion.current === "jump");
    await page.keyboard.up("KeyW"); await page.keyboard.up("ShiftLeft");
    // Holding Space cannot trigger another jump on landing.
    await page.waitForTimeout(1100);
    assert.equal(await page.evaluate(() => window.__endfieldMesh.position.y), 0);
    assert.equal(await runtimeState(), "idle");
    await page.keyboard.up("Space");
  };
  await checkMovement();
  assert.ok(decisions > 0);
  assert.equal(await page.getByLabel("对小伴说话").count(), 0);
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: /通讯录/ }).click();
  assert.equal(await page.getByLabel("对小伴说话").count(), 0);
  await page.getByRole("button", { name: /小伴.*选择对话/ }).click();
  await page.getByRole("button", { name: "AI 休眠" }).click();
  await page.waitForFunction(() => !window.__feudalCompanion);
  const asleepDecisions = decisions;
  await page.waitForTimeout(350);
  assert.equal(decisions, asleepDecisions);
  assert.equal(await page.getByLabel("对小伴说话").count(), 0);
  await page.getByRole("button", { name: "唤醒 AI" }).click();
  await page.waitForFunction(() => window.__feudalCompanion);
  await page.getByLabel("对小伴说话").fill("跳一下");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.waitForFunction(() => window.__feudalCompanion?.position.y > 1);
  await page.getByRole("log").getByText("你：跳一下", { exact: true }).waitFor();
  await page.keyboard.press("Escape"); await page.waitForTimeout(100);
  await page.keyboard.press("Escape"); await page.waitForTimeout(100);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.__endfieldMode === "normal");
  const button = async (index, pressed) => page.evaluate(([i, p]) => { window.__testButtons[i] = { pressed: p, value: Number(p) }; }, [index, pressed]);
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => window.__endfieldMesh.userData.feudalLocomotion.current === "walk");
  await button(10, true);
  await page.waitForFunction(() => window.__endfieldMesh.userData.feudalLocomotion.current === "run");
  await button(10, false);
  await page.waitForTimeout(250);
  assert.equal(await runtimeState(), "run", "releasing L3 keeps running");
  await button(10, true);
  await page.waitForFunction(() => window.__endfieldMesh.userData.feudalLocomotion.current === "walk");
  await button(10, false);
  await page.keyboard.up("KeyW");
  await button(0, true);
  await page.waitForFunction(() => window.__endfieldMesh.position.y > 2);
  await button(0, false);
  await page.waitForFunction(() => window.__endfieldMesh.position.y === 0);
  await button(7, true); await page.waitForTimeout(150); await button(7, false);
  assert.equal(await page.evaluate(() => window.__endfieldMode), "normal");
  await button(9, true);
  await page.waitForFunction(() => window.__endfieldMode === "wheel");
  await button(9, false); await page.waitForTimeout(150);
  await button(9, true);
  await page.waitForFunction(() => window.__endfieldMode === "normal");
  await button(9, false);
  await page.keyboard.press("KeyI");
  await page.getByText("人物", { exact: true }).first().click();
  await page.getByRole("button", { name: /河湾旅人/ }).waitFor();
  const pmx = page.locator(".endfield-char-col").first().getByRole("button").filter({ hasText: /\.pmx/i }).first();
  if (await pmx.count()) {
    await pmx.click();
    await page.waitForFunction(() => window.__endfieldMesh?.isSkinnedMesh && window.__endfieldMesh.userData.feudalLocomotion, null, { timeout: 90000 });
    await page.waitForFunction(() => !document.querySelector('.endfield-motion-status--loading'), null, { timeout: 60000 });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector('.endfield-inventory'));
    await checkMovement();
    assert.equal(await page.evaluate(() => window.__endfieldHelper.enabled.grant), true);
    console.log("PMX: walk/run/jump/landing OK");
  }
  assert.deepEqual(errors, []);
  if (process.env.FEUDALWORLD_LIVE_VISION === "1") {
    const response = await fetch(`${origin}/api/endfield/companion`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: sceneImage, message: "看看画面里有什么，先站着别动。" }), signal: AbortSignal.timeout(55000) });
    const result = await response.json();
    assert.equal(response.status, 200, result.message);
    assert.equal(result.vision, true);
    console.log("Live scene vision:", result.model, result.say);
  }
  console.log("Viewer: lightweight character menu + walk/run/jump + held-key landing OK");
} finally { await browser.close(); }


