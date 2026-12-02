/** Full viewer: player and AI companion may use the same library PMX without sharing bones.
 * Run against npm run dev + API: node tests/feudalworld-ai-companion-ui.mjs */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const catalog = await fetch(`${origin}/api/endfield/models`).then((res) => res.json()).catch(() => ({ models: [] }));
const entries = catalog.models ?? [];
const preferred = entries.find((entry) => entry.name === "标准身体" && entry.pmxFiles?.some((file) => /\.(pmx|pmd)$/i.test(file)))
  ?? entries.find((entry) => entry.pmxFiles?.some((file) => /\.(pmx|pmd)$/i.test(file)));
const modelPath = preferred?.pmxFiles.find((file) => /\.(pmx|pmd)$/i.test(file));
if (!modelPath) {
  console.log("AI companion PMX clone test skipped: no PMX/PMD in model library");
  process.exit(0);
}

const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error.message || error)));
  await page.addInitScript((path) => localStorage.setItem("feudalworld-companion-model-v1", path), modelPath);
  let view = { model: modelPath, scene: "河湾小镇（轻量）" };
  await page.route("**/api/endfield/view", async (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    await route.fulfill({ json: view });
  });
  await page.route("**/api/game-buddy/aiped-state", (route) => route.fulfill({ status: 503, json: { ok: false, online: false, message: "test offline" } }));
  await page.route("**/api/endfield/companion", (route) => route.fulfill({ json: { action: "follow", say: "", model: "test" } }));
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
  await page.waitForFunction(() => {
    if (!window.__endfieldMesh || !window.__feudalCompanion) return false;
    let playerSkin = 0, companionSkin = 0;
    window.__endfieldMesh.traverse((item) => { if (item.isSkinnedMesh) playerSkin += 1; });
    window.__feudalCompanion.traverse((item) => { if (item.isSkinnedMesh) companionSkin += 1; });
    return playerSkin > 0 && companionSkin > 0 && window.__feudalCompanion.userData.feudalLocomotion;
  }, null, { timeout: 30000 });
  const report = await page.evaluate(() => {
    const playerBones = new Set(), companionBones = new Set();
    window.__endfieldMesh.traverse((item) => { if (item.isBone) playerBones.add(item.uuid); });
    window.__feudalCompanion.traverse((item) => { if (item.isBone) companionBones.add(item.uuid); });
    let shared = 0;
    for (const id of playerBones) if (companionBones.has(id)) shared += 1;
    return { playerBones: playerBones.size, companionBones: companionBones.size, shared };
  });
  assert.ok(report.playerBones > 10 && report.companionBones > 10, "both PMX rigs loaded");
  assert.equal(report.shared, 0, "companion clone owns an independent skeleton");
  assert.deepEqual(errors, []);
  console.log("AI companion: same PMX clone OK", JSON.stringify({ modelPath, ...report }));
} finally {
  await browser.close();
}
