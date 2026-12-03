/** Quad support regression: driving seat follows player height, engineering platforms and natural terrain hold the robot.
 * Run against npm run dev + API: node tests/feudalworld-quad-terrain-ui.mjs */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  const platform = { name: "木平台", source: "eng", key: "eng-platform", position: [0, 0], rotY: 0, posY: 26 };
  const view = { model: "builtin:riverbend-traveler", scene: "工坊", placed: [], placedByScene: { 工坊: [platform] } };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") {
      Object.assign(view, route.request().postDataJSON());
      return route.fulfill({ json: view });
    }
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_quad_terrain__", (route) => route.fulfill({ contentType: "text/html", body: `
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

  await page.goto(`${origin}/__feudalworld_quad_terrain__`);
  await page.waitForFunction(() => window.__feudalQuad && window.__endfieldMesh, null, { timeout: 60000 });
  await page.waitForFunction(() => window.__endfieldPlaced?.some((item) => item.key === "eng-platform"), null, { timeout: 30000 });

  // 站在 y=30 的悬空平台面上拿驾驶台：默认放置高度必须跟脚底走，不能回到 0 面。
  await page.evaluate(() => {
    const p = window.__endfieldMesh;
    p.position.set(0, 30, -2);
    p.rotation.y = 0;
  });
  await page.keyboard.press("i");
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__endfieldMode === "inventory", null, { timeout: 5000 });
  await page.getByRole("tab", { name: "工程物品" }).click();
  await page.getByRole("button", { name: "驾驶台" }).click();
  await page.waitForFunction(() => window.__endfieldHeld === "驾驶台" && window.__endfieldHeldPosY >= 29, null, { timeout: 10000 });
  await page.keyboard.press("f");
  await page.waitForFunction(() => {
    const seat = window.__endfieldPlaced?.find((item) => item.key === "eng-driving-seat");
    return seat && seat.posY >= 29;
  }, null, { timeout: 10000 });
  console.log("driving seat pickup/drop height follows player platform");

  // 在同一平台中央唤醒四足：物理地形里要有平台薄板，机体不能掉穿到 y=0。
  await page.evaluate(() => { window.__feudalQuadControl.spawnEntityAt(0, 0); });
  await page.waitForFunction(() => window.__feudalQuadControl.entityMode === "active" && window.__feudalQuad.userData.physics, null, { timeout: 30000 });
  await page.waitForTimeout(1000);
  const platformStart = await page.evaluate(() => window.__feudalQuad.position.y - 30);
  await page.waitForTimeout(2500);
  const platformEnd = await page.evaluate(() => window.__feudalQuad.position.y - 30);
  assert.ok(Math.abs(platformEnd - platformStart) < 5, `quad should remain on platform, offset ${platformStart} -> ${platformEnd}`);
  console.log("engineering platform supports quad physics");

  // 村庄自然地形：在镇外找一个有正高度的点，唤醒后也不能漏到 z=0 平面。
  view.scene = "河湾小镇（轻量）";
  view.placed = [];
  view.placedByScene = {};
  await page.reload();
  await page.waitForFunction(() => window.__feudalQuad && window.__endfieldStage?.userData.feudalworldCollision?.groundTerrain, null, { timeout: 60000 });
  // 非试验场物理是休眠加载：等四足模型装配完、spawnEntityAt 接线后再唤醒，否则调用会静默 no-op。
  await page.waitForFunction(() => window.__feudalQuadControl.legNames?.length === 4 && window.__feudalQuadControl.bodyScale === 12, null, { timeout: 60000 });
  const spot = await page.evaluate(() => {
    const collision = window.__endfieldStage.userData.feudalworldCollision;
    const bounds = collision.groundBounds ?? collision.bounds;
    const area = collision.groundTerrain.area;
    let positive = null;
    let negative = null;
    for (let x = bounds.minX + 30; x <= bounds.maxX - 30; x += 40) {
      for (let z = bounds.minZ + 30; z <= bounds.maxZ - 30; z += 40) {
        if (x >= area.minX && x <= area.maxX && z >= area.minZ && z <= area.maxZ) continue;
        const h = collision.groundTerrain.height(x, z);
        if (!Number.isFinite(h)) continue;
        const slope = Math.max(
          Math.abs(collision.groundTerrain.height(x + 10, z) - collision.groundTerrain.height(x - 10, z)) / 20,
          Math.abs(collision.groundTerrain.height(x, z + 10) - collision.groundTerrain.height(x, z - 10)) / 20,
        );
        if (h < -5 && (!negative || slope < negative.slope)) negative = { x, z, h, slope };
        if (h > 15 && h < 80 && (!positive || slope < positive.slope)) positive = { x, z, h, slope };
      }
    }
    return positive ? { ...positive, negative } : null;
  });
  assert.ok(spot && spot.h > 2, "test needs a positive natural terrain spot");
  await page.evaluate(({ x, z }) => { window.__feudalQuadControl.spawnEntityAt(x, z); }, spot);
  await page.waitForFunction(() => window.__feudalQuadControl.entityMode === "active" && window.__feudalQuad.userData.physics, null, { timeout: 30000 });
  await page.waitForTimeout(1000);
  const terrainStart = await page.evaluate((h) => window.__feudalQuad.position.y - h, spot.h);
  await page.waitForTimeout(2500);
  const terrainEnd = await page.evaluate((h) => window.__feudalQuad.position.y - h, spot.h);
  assert.ok(Math.abs(terrainEnd - terrainStart) < 5, `quad should remain on natural terrain h=${spot.h}, offset ${terrainStart} -> ${terrainEnd}`);
  console.log(`natural terrain supports quad physics at h=${spot.h.toFixed(2)}`);

  // 河岸/坡谷低于 z=0：物理兜底平面和高度场都必须跟随负地形，
  // 否则机器人会被隐形 z=0 平面托住或卡住，表现为河边平坡不能前进。
  assert.ok(spot.negative, "test needs a negative riverbank/valley terrain spot");
  await page.evaluate(({ x, z }) => { window.__feudalQuadControl.spawnEntityAt(x, z); }, spot.negative);
  await page.waitForFunction(() => window.__feudalQuadControl.entityMode === "active" && window.__feudalQuad.userData.physics, null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  const negativeStart = await page.evaluate((h) => ({ offset: window.__feudalQuad.position.y - h, pos: window.__feudalQuad.position.toArray() }), spot.negative.h);
  assert.ok(negativeStart.offset > 18 && negativeStart.offset < 42,
    `quad should stand on negative terrain h=${spot.negative.h}, body clearance ${negativeStart.offset}`);
  await page.evaluate(() => { window.__feudalQuadControl.selfMode = true; });
  await page.keyboard.down("w");
  await page.waitForTimeout(2600);
  await page.keyboard.up("w");
  await page.evaluate(() => { window.__feudalQuadControl.selfMode = false; });
  const negativeEnd = await page.evaluate(() => window.__feudalQuad.position.toArray());
  const negativeTravel = Math.hypot(negativeEnd[0] - negativeStart.pos[0], negativeEnd[2] - negativeStart.pos[2]);
  assert.ok(negativeTravel > 1.5, `quad should crawl on negative riverbank terrain, moved ${negativeTravel}`);
  console.log(`negative riverbank terrain supports quad physics at h=${spot.negative.h.toFixed(2)}, travel=${negativeTravel.toFixed(2)}`);

  assert.deepEqual(errors, []);
  console.log("feudalworld-quad-terrain-ui OK");
} finally {
  await browser.close();
}
