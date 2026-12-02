/** Static quadruped assembly + driving seat → live robot conversion test, plus reload persistence.
 * Run against npm run dev + API: node tests/feudalworld-quad-awaken-ui.mjs [screenshot.png] */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shot = process.argv[2];
const QUAD_KEY = "E:\\code\\feudal3d\\examples\\quadruped\\quadruped.f3d.json";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  // 非试验场轻量场景「工坊」：存档里预置一个静态四足装配体零件（assemblyId=test-asm）
  const view = {
    model: "builtin:riverbend-traveler",
    scene: "工坊",
    placed: [],
    placedByScene: {
      工坊: [
        { name: "四足零件甲", source: "project", key: QUAD_KEY, partIndex: 0, assemblyId: "test-asm", position: [5, 5], rotY: 0 },
        { name: "四足零件乙", source: "project", key: QUAD_KEY, partIndex: 1, assemblyId: "test-asm", position: [7, 5], rotY: 0 },
      ],
    },
  };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") {
      Object.assign(view, route.request().postDataJSON());
      return route.fulfill({ json: view });
    }
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_quad_awaken__", (route) => route.fulfill({ contentType: "text/html", body: `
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
  await page.goto(`${origin}/__feudalworld_quad_awaken__`);
  // 非试验场：四足模型加载完也应保持休眠（无活机器人）
  await page.waitForFunction(() => window.__feudalQuad && window.__endfieldMesh, null, { timeout: 60000 });
  await page.waitForFunction(() => window.__feudalQuadControl.entityMode === "removed" && window.__feudalQuad.visible === false, null, { timeout: 30000 });
  console.log("non-gym scene starts dormant: robot hidden, physics off");

  // 等静态摆件零件水合出来，走近它，拿驾驶台放在它旁边 → 应变活
  await page.waitForFunction(() => window.__endfieldPlaced?.some((item) => item.assemblyId === "test-asm"), null, { timeout: 60000 });
  await page.evaluate(() => {
    const p = window.__endfieldMesh;
    p.position.set(5, 0, 1);
    p.rotation.y = Math.atan2(5 - p.position.x, 5 - p.position.z);
  });
  await page.keyboard.press("i");
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__endfieldMode === "inventory", null, { timeout: 5000 });
  await page.getByRole("tab", { name: "工程物品" }).click();
  await page.getByRole("button", { name: "驾驶台" }).click();
  await page.waitForFunction(() => window.__endfieldHeld === "驾驶台", null, { timeout: 10000 });
  await page.keyboard.press("f");
  // 摆件零件被吞噬、驾驶台吸附、机器人苏醒在落点附近
  await page.waitForFunction(() => window.__feudalQuadControl.entityMode === "active" && window.__feudalQuad.visible === true, null, { timeout: 10000 });
  await page.waitForFunction(() => {
    const items = window.__endfieldPlaced ?? [];
    const seat = items.find((item) => item.key === "eng-driving-seat");
    return seat?.quadMount && !items.some((item) => item.assemblyId === "test-asm");
  }, null, { timeout: 10000 });
  const spawnDist = await page.evaluate(() => {
    const q = window.__feudalQuad.position;
    return Math.hypot(q.x - 5, q.z - 5.5);
  });
  assert.ok(spawnDist < 3, `robot should awaken near the drop point, dist=${spawnDist}`);
  console.log("conversion: static assembly consumed, robot awake under mounted seat");

  // 模拟刷新：把「吸附态驾驶台」写进存档重进页面，机器人应在椅子位置自行苏醒（不依赖内存）
  const seatRow = await page.evaluate(() => {
    const seat = window.__endfieldPlaced.find((item) => item.key === "eng-driving-seat");
    return { name: seat.name, source: "eng", key: "eng-driving-seat", position: [...seat.position], rotY: seat.rotY, posY: seat.posY, quadMount: seat.quadMount };
  });
  // 旧存档的吸附高度没有随 12× 机体放大（0.45）；恢复时必须按当前机体归一到背架高度。
  seatRow.quadMount = { ...seatRow.quadMount, localPosition: [0, 0.45, 0] };
  view.placedByScene = { 工坊: [seatRow] };
  view.placed = [seatRow];
  await page.reload();
  await page.waitForFunction(() => window.__feudalQuad && window.__endfieldMesh, null, { timeout: 60000 });
  await page.waitForFunction((row) => {
    if (window.__feudalQuadControl.entityMode !== "active" || window.__feudalQuad.visible !== true) return false;
    const q = window.__feudalQuad.position;
    return Math.hypot(q.x - row.position[0], q.z - row.position[1]) < 3;
  }, seatRow, { timeout: 60000 });
  await page.waitForFunction(() => {
    const seat = window.__endfieldPlaced?.find((item) => item.key === "eng-driving-seat" && item.quadMount);
    const chair = seat && window.__endfieldMeshMap?.get(seat.id);
    const q = window.__feudalQuad?.position;
    return chair && q && Math.abs((chair.position.y - q.y) - 0.45 * window.__feudalQuadControl.bodyScale) < 0.35;
  }, null, { timeout: 10000 });
  console.log("reload: robot re-awakens at archived mounted seat, legacy seat height normalized");
  if (shot) {
    await page.evaluate(() => {
      const q = window.__feudalQuad.position;
      const p = window.__endfieldMesh;
      p.position.set(q.x - 8, 0, q.z - 8);
      p.rotation.y = Math.atan2(q.x - p.position.x, q.z - p.position.z);
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: shot });
  }
  assert.deepEqual(errors, []);
  console.log("feudalworld-quad-awaken-ui OK");
} finally {
  await browser.close();
}
