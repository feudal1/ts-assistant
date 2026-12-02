/** FeudalWorld companion ⇄ game-buddy aiped bridge. Run against npm run dev + API. */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } });
  const errors = [];
  const states = [];
  let localDecisions = 0;
  page.on("pageerror", (error) => errors.push(String(error.message || error)));
  await page.addInitScript(() => {
    localStorage.setItem("feudalworld-companion-model-v1", "builtin:riverbend-traveler");
  });
  await page.route("**/api/game-buddy/aiped-state", (route) => {
    const body = route.request().postDataJSON();
    states.push(body);
    const userText = (body.events || []).find((event) => event?.type === "user_text")?.text || "";
    return route.fulfill({
      json: userText.includes("跳一下")
        ? { say: "好，跳一下", commands: [{ action: "jump" }] }
        : { say: "", commands: [] },
    });
  });
  await page.route("**/api/endfield/companion", (route) => {
    localDecisions += 1;
    return route.fulfill({ json: { action: "follow", say: "fallback", model: "test" } });
  });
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
  await page.waitForFunction(() => window.__feudalCompanion, null, { timeout: 60000 });
  const stateDeadline = Date.now() + 5000;
  while (!states.length && Date.now() < stateDeadline) await page.waitForTimeout(100);
  assert.ok(states.length, "companion posts aiped heartbeat");
  assert.equal(states[0].context?.source, "feudalworld");
  assert.equal(typeof states[0].you?.pos?.x, "number");
  assert.equal(typeof states[0].ped?.pos?.x, "number");

  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: /通讯录/ }).click();
  await page.getByRole("button", { name: /小伴.*选择对话/ }).click();
  await page.getByLabel("对小伴说话").fill("跳一下");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.waitForFunction(() => window.__feudalCompanion?.position.y > 1, null, { timeout: 5000 });
  assert.ok(states.some((state) => (state.events || []).some((event) => event?.type === "user_text" && event.text === "跳一下")),
    "in-game companion message is forwarded as aiped user_text");
  assert.equal(localDecisions, 0, "online game-buddy bridge replaces the local companion LLM path");
  assert.deepEqual(errors, []);
  console.log("FeudalWorld game-buddy bridge UI OK", JSON.stringify({ heartbeats: states.length }));
} finally {
  await browser.close();
}
