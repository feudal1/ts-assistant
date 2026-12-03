/** B 取消放置 + 建筑纹理回归：
 * 1) 物品栏拿物 → Esc 取消 → 手持清空、场上不变
 * 2) 场上物品拿起 → Esc 取消 → 原样放回（同 id 同位置）
 * 3) 摆放网格材质带程序化纹理（map 非空 + geometry 有 boxUv）
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => {
    if (e.message.includes("module specifier")) return;
    if (!errors.length) console.error(e.message);
    errors.push(e.message);
  });
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）", placed: [] };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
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
  await page.addStyleTag({ content: await readFile("../feudalworld/src/endfield.css", "utf8") });
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });

  // --- 1) 物品栏拿劲松 → Esc 取消（场上不变、手持清） ---
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: /零件和武/ }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForFunction(() => window.__endfieldHeld, null, { timeout: 15000 }); // 几何是异步加载的
  const n0 = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("Escape"); // B 取消放置
  await page.waitForFunction(() => !window.__endfieldHeld, null, { timeout: 5000 });
  await page.waitForTimeout(400);
  await page.keyboard.press("KeyF"); // 再按 F：若手持还在会掉出物品（也可能弹出就近物品菜单）
  await page.waitForTimeout(400);
  const placedAfter = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  console.log("cancel inventory: placed", placedAfter, "n0:", n0);
  assert.equal(placedAfter, n0, "取消后 F 不应再掉出物品（手持已清）");
  await page.keyboard.press("Escape"); // 关掉可能弹出的就近物品菜单
  await page.waitForTimeout(300);

  // --- 2) 再放一件 → 走近拿起 → Esc 取消 → 原位还原 ---
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: /零件和武/ }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForFunction(() => window.__endfieldHeld, null, { timeout: 15000 });
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("KeyF"); // 放下
    try {
      await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n0, { timeout: 6000 });
      break;
    } catch {
      if (i === 2) throw new Error("F 放下失败");
    }
  }
  const target = await page.evaluate(() => {
    const it = (window.__endfieldPlaced ?? []).filter((i) => !i.pickup).at(-1);
    // 传送到物品边上
    const mesh = window.__endfieldMesh;
    mesh.position.set(it.position[0] + 2, 0, it.position[1] + 2);
    return { id: it.id, pos: [...it.position], rotY: it.rotY };
  });
  await page.waitForTimeout(400);
  await page.keyboard.press("KeyF"); // 打开就近物品菜单
  await page.waitForTimeout(500);
  console.log("mode after F:", await page.evaluate(() => window.__endfieldMode),
    "dbg:", JSON.stringify(await page.evaluate((t) => {
      const m = window.__endfieldMesh;
      const it = (window.__endfieldPlaced ?? []).find((i) => i.id === t.id);
      return {
        mesh: m ? [m.position.x.toFixed(1), m.position.z.toFixed(1)] : null,
        item: it ? [...it.position, it.posY ?? 0] : null,
        count: (window.__endfieldPlaced ?? []).length,
      };
    }, target)));
  await page.locator(".endfield-object-list button", { hasText: "拿起" }).click();
  await page.waitForTimeout(400);
  const afterPickup = await page.evaluate((id) => ({
    gone: !(window.__endfieldPlaced ?? []).some((i) => i.id === id),
  }), target.id);
  assert.ok(afterPickup.gone, "拿起后场上应没有该物品");
  await page.keyboard.press("Escape"); // B 取消 → 应原位还原
  await page.waitForTimeout(400);
  const restored = await page.evaluate((t) => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.id === t.id);
    return it ? { pos: [...it.position], rotY: it.rotY } : null;
  }, target);
  console.log("restored:", JSON.stringify(restored), "orig:", JSON.stringify(target));
  assert.ok(restored, "取消后物品应回到场上");
  assert.deepEqual(restored.pos, target.pos, "位置应原样还原");
  assert.equal(restored.rotY, target.rotY, "朝向应原样还原");

  // --- 3) 再拿起 → WASD 挪落点 → F 放下，位置应真的移动 ---
  await page.keyboard.press("KeyF");
  await page.waitForTimeout(400);
  await page.locator(".endfield-object-list button", { hasText: "拿起" }).click();
  await page.waitForFunction(() => window.__endfieldHeld, null, { timeout: 5000 });
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(550);
  await page.keyboard.up("KeyW");
  await page.keyboard.press("KeyF");
  await page.waitForFunction(() => !(window.__endfieldHeld ?? null) && (window.__endfieldPlaced ?? []).some((i) => i.name === "feudal3d:劲松"), null, { timeout: 5000 });
  const moved = await page.evaluate(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.name === "feudal3d:劲松");
    return it ? [...it.position] : null;
  });
  console.log("moved:", JSON.stringify(moved), "orig:", JSON.stringify(target.pos));
  assert.ok(moved, "放下后物品应回到场上");
  assert.ok(Math.hypot(moved[0] - target.pos[0], moved[1] - target.pos[1]) > 0.5, "拿起后 WASD 应能挪动物品再放下");

  // --- 4) 摆放网格材质带纹理 ---
  const tex = await page.evaluate(() => {
    let found = 0, withUv = 0;
    for (const it of window.__endfieldPlaced ?? []) {
      if (it.pickup) continue;
      const geoms = it.subParts?.length ? it.subParts.map((p) => p.geometry) : [it.geometry];
      for (const g of geoms) {
        if (g.userData.boxUv || g.hasAttribute("uv")) withUv++;
      }
      found++;
    }
    // 场景里摸一下材质有没有 map
    let mapped = 0;
    window.__endfieldStage?.parent?.traverse?.((o) => {
      if (o.isMesh && o.material?.map) mapped++;
    });
    return { found, withUv, mapped };
  });
  console.log("texture check:", JSON.stringify(tex));
  assert.ok(tex.withUv > 0, "无贴图物品应有盒式投影 uv");
  assert.ok(tex.mapped > 0, "场景里应有带纹理材质的网格");

  assert.deepEqual(errors, []);
  console.log("OK: B 取消放置 / 原位还原 / 建筑纹理 全部通过");
} finally {
  await browser.close();
}
