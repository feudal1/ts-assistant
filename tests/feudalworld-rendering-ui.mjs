/** Vite/API running: node tests/feudalworld-rendering-ui.mjs [screenshot-directory] */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const screenshots = process.argv[2] || join(tmpdir(), "feudalworld-material-review");
await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route("**/favicon.ico", route => route.fulfill({ status: 204 }));
  await page.route("**/api/endfield/**", route => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/view") ? { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）" }
      : path.endsWith("/companion") ? { action: "wait", say: "看看河湾。" }
      : path.endsWith("/scenes") ? { scenes: [] }
      : path.endsWith("/models") ? { models: [] }
      : path.endsWith("/motions") ? { motions: [] } : {};
    return route.fulfill({ json });
  });
  // Keep Vite's style injection while disabling HMR for the isolated page.
  await page.route("**/@vite/client", route => route.fulfill({ contentType: "text/javascript", body: `
    export const createHotContext=()=>({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}});
    export const injectQuery=url=>url;
    export function updateStyle(id,css){let el=document.getElementById(id);if(!el){el=document.createElement('style');el.id=id;document.head.append(el);}el.textContent=css;}
    export function removeStyle(id){document.getElementById(id)?.remove();}` }));
  await page.route("**/__world_rendering__", route => route.fulfill({ contentType: "text/html", body: `<!doctype html>
    <style>html,body,#root{height:100%;margin:0}#root{display:flex}</style><div id="root"></div>
    <script type="module">
      import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
      const [{default:React},{default:ReactDOM},{default:Page}]=await Promise.all([
        import('/node_modules/.vite/deps/react.js'),import('/node_modules/.vite/deps/react-dom_client.js'),import('/src/EndfieldPage.tsx')]);
      window.__testRoot=ReactDOM.createRoot(document.getElementById('root'));
      window.__testRoot.render(React.createElement(Page));
    </script>` }));
  await page.goto(`${origin}/__world_rendering__`);
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });
  const styles = page.getByRole("group", { name: "画面风格" });
  await styles.getByRole("button", { name: "卡通", exact: true }).click();
  await page.waitForFunction(() => window.__endfieldStage.parent.userData.feudalworldLook === "toon");
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(screenshots, "viewer-toon.png") });
  const toon = await page.locator("canvas").first().screenshot();
  const state = () => page.evaluate(() => ({
    position: window.__endfieldMesh.position.toArray(),
    stage: window.__endfieldStage.uuid,
    environment: !!window.__endfieldStage.parent.environment,
    material: window.__endfieldStage.children.find(node => node.isMesh && node.material.userData.fwSurface)?.material.userData.fwUniforms.fwToon.value,
  }));
  const before = await state();
  assert.equal(before.environment, true);
  assert.equal(before.material, 1);
  await styles.getByRole("button", { name: "电影", exact: true }).click();
  await page.waitForFunction(() => window.__endfieldStage.parent.userData.feudalworldLook === "cinematic");
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(screenshots, "viewer-cinematic.png") });
  assert.equal((await state()).stage, before.stage, "style changes must not rebuild the world");
  assert.deepEqual((await state()).position, before.position);
  assert.equal((await state()).material, 0);
  assert.notDeepEqual(await page.locator("canvas").first().screenshot(), toon, "the rendered styles must differ");
  await styles.getByRole("button", { name: "写实", exact: true }).click();
  await page.waitForFunction(() => window.__endfieldStage.parent.userData.feudalworldLook === "megascan");
  await page.waitForTimeout(1500); // local Megascans maps stream in, then materials flip
  await page.screenshot({ path: join(screenshots, "viewer-megascan.png") });
  assert.deepEqual(errors, [], "megascan look renders without shader errors");
  await styles.getByRole("button", { name: "电影", exact: true }).click();
  await page.waitForFunction(() => window.__endfieldStage.parent.userData.feudalworldLook === "cinematic");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => window.__endfieldMesh.userData.feudalLocomotion.current === "walk");
  await page.keyboard.up("KeyW");
  await page.reload();
  await page.waitForFunction(() => window.__endfieldStage?.parent?.userData.feudalworldLook === "cinematic", null, { timeout: 60000 });
  assert.equal(await styles.getByRole("button", { name: "电影", exact: true }).getAttribute("aria-pressed"), "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await styles.getByRole("button", { name: "卡通", exact: true }).click();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(screenshots, "viewer-mobile.png") });
  assert.ok((await styles.boundingBox()).x >= 0);
  await page.evaluate(() => window.__testRoot.unmount());
  assert.deepEqual(errors, []);
  console.log("Rendering: both styles, environment, unchanged world/position, movement, persistence, mobile, clean unmount OK", screenshots);
} finally { await browser.close(); }
