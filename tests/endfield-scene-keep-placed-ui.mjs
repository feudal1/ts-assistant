/** 复现：放一件物品 → 切到另一个场景 → 切回来 → 摆放物还在不在 */
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shots = join(process.argv[2] || tmpdir(), "endfield-scene-keep");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
page.on("pageerror", (e) => console.error("pageerror:", e.message));
await page.route("**/@vite/client", (r) => r.fulfill({ contentType: "text/javascript", body: "export const createHotContext=()=>({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}});export const injectQuery=()=>{};export const updateStyle=()=>{};export const removeStyle=()=>{};" }));
await page.route("**/__feudalworld_viewer_test__", (r) => r.fulfill({ contentType: "text/html", body: `
<style>html,body,#root{height:100%;margin:0}#root{display:flex}</style><div id="root"></div>
<script type="module">
import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>(t)=>t;window.__vite_plugin_react_preamble_installed__=true;
const [{default:React},{default:ReactDOM},{default:Page}]=await Promise.all([import('/node_modules/.vite/deps/react.js'),import('/node_modules/.vite/deps/react-dom_client.js'),import('/src/EndfieldPage.tsx')]);
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Page));
</script>` }));
await page.goto(`${origin}/__feudalworld_viewer_test__`);
await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });

// 放劲松
await page.keyboard.press("KeyI");
await page.getByRole("menuitem", { name: "物品栏" }).click();
await page.getByRole("button", { name: /劲松/ }).click();
await page.waitForTimeout(1200);
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
const n0 = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
await page.keyboard.press("KeyF");
await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n0, { timeout: 8000 });
console.log("placed count:", await page.evaluate(() => (window.__endfieldPlaced ?? []).length));

// 切场景（I → 场景 → 选第二项），再切回第一项
const switchScene = async (rowIndex) => {
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "场景" }).click();
  await page.waitForTimeout(400);
  await page.locator(".endfield-char-row").nth(rowIndex).click();
  await page.waitForTimeout(2500);
};
const sceneRows = async () => page.locator(".endfield-char-row").allTextContents();
await page.keyboard.press("KeyI");
await page.getByRole("menuitem", { name: "场景" }).click();
console.log("scenes:", JSON.stringify(await sceneRows()));
await page.keyboard.press("Escape");
await switchScene(1);
console.log("after switch away, placed:", await page.evaluate(() => (window.__endfieldPlaced ?? []).map((i) => i.name)));
await switchScene(0);
console.log("after switch back, placed:", await page.evaluate(() => (window.__endfieldPlaced ?? []).map((i) => i.name)));
await page.screenshot({ path: join(shots, "back.png") });
await browser.close();
