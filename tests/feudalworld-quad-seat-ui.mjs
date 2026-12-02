/** Focused driving-seat test. Run against npm run dev + API: node tests/feudalworld-quad-seat-ui.mjs [screenshot.png] */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shot = process.argv[2];
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  await page.addInitScript(() => {
    window.__testButtons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    window.__testAxes = [0, 0, 0, 0];
    navigator.getGamepads = () => [{ connected: true, axes: window.__testAxes, buttons: window.__testButtons }];
  });
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  let view = { model: "builtin:riverbend-traveler", scene: "四足爬梯试验场" };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_quad_test__", (route) => route.fulfill({ contentType: "text/html", body: `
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
  await page.goto(`${origin}/__feudalworld_quad_test__`);
  await page.waitForFunction(() => window.__feudalQuad?.userData.physics, null, { timeout: 90000 });

  // 面向四足站近，打开物品栏拿出驾驶台并放下；落点靠近躯干时应吸附到背架。
  await page.evaluate(() => {
    const q = window.__feudalQuad.position;
    const p = window.__endfieldMesh;
    p.position.set(q.x - 5, 0, q.z - 1);
    p.rotation.y = Math.atan2(q.x - p.position.x, q.z - p.position.z);
  });
  await page.keyboard.press("i");
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__endfieldMode === "inventory", null, { timeout: 5000 });
  await page.getByRole("tab", { name: "工程物品" }).click();
  await page.getByRole("button", { name: "驾驶台" }).click();
  await page.waitForFunction(() => window.__endfieldHeld === "驾驶台", null, { timeout: 10000 });
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__endfieldPlaced?.some((item) => item.key === "eng-driving-seat" && item.quadMount), null, { timeout: 10000 });
  const chairId = await page.evaluate(() => window.__endfieldPlaced.find((item) => item.key === "eng-driving-seat").id);
  await page.waitForFunction((id) => {
    const chair = window.__endfieldMeshMap.get(id);
    const q = window.__feudalQuad.position;
    return chair && Math.hypot(chair.position.x - q.x, chair.position.z - q.z) < 0.01;
  }, chairId, { timeout: 10000 });
  console.log("driving seat placed and snapped onto quad");

  // 装了驾驶台后，靠近四足打开的是统一的「四足机器人」菜单，不再先列驾驶台/配件。
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const labels = [...document.querySelectorAll(".endfield-object-list button")].map((el) => el.textContent?.trim());
    return labels[0] === "驾驶" && labels[1] === "拿起" && labels[2] === "删除" && labels[3] === "删除驾驶台" && labels.length === 4;
  }, null, { timeout: 5000 });
  console.log("quad object menu shows unified robot actions");

  // 拿起=物理暂停并跟随角色搬运；F 放下后仿真在新位置重启。
  const beforeCarry = await page.evaluate(() => window.__feudalQuad.position.toArray());
  await page.getByRole("button", { name: "拿起", exact: true }).click();
  await page.waitForFunction(() => window.__feudalQuadControl.entityMode === "carried" && !window.__feudalQuad.userData.physics, null, { timeout: 5000 });
  await page.evaluate(() => { window.__endfieldMesh.position.x += 9; });
  await page.waitForFunction((before) => {
    const p = window.__feudalQuad.position;
    return window.__feudalQuadControl.entityMode === "carried" && Math.hypot(p.x - before[0], p.z - before[2]) > 2;
  }, beforeCarry, { timeout: 5000 });
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__feudalQuadControl.entityMode === "active" && window.__feudalQuad.userData.physics, null, { timeout: 10000 });
  console.log("pickup carries quad and placing restarts physics");

  // 重新打开统一菜单，第一项「驾驶」直接坐上驾驶台。
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__feudalQuadControl.seatMode === true && window.__feudalQuadControl.selfMode === true, null, { timeout: 5000 });
  await page.waitForFunction(() => window.__endfieldMesh.visible === true
    && window.__endfieldMesh.userData.feudalLocomotion?.current === "sit", null, { timeout: 5000 });
  const poseOk = await page.waitForFunction((id) => {
    const chair = window.__endfieldMeshMap.get(id);
    const p = window.__endfieldMesh.position;
    return chair && Math.hypot(chair.position.x - p.x, chair.position.z - p.z) < 0.8
      && chair.position.y - p.y > 2.8 && chair.position.y - p.y < 4.0;
  }, chairId, { timeout: 5000 }).then(() => true).catch(() => false);
  if (!poseOk) {
    console.log("seat transform debug", await page.evaluate((id) => {
      const chair = window.__endfieldMeshMap.get(id);
      const p = window.__endfieldMesh.position;
      const q = window.__feudalQuad.position;
      const control = window.__feudalQuadControl;
      return {
        chair: chair ? [chair.position.x, chair.position.y, chair.position.z] : null,
        player: [p.x, p.y, p.z],
        quad: [q.x, q.y, q.z],
        seatMode: control.seatMode,
        seatObjectSame: control.seatObject === chair,
        locomotion: window.__endfieldMesh.userData.feudalLocomotion?.current,
      };
    }, chairId));
    throw new Error("seat rider transform did not lock to chair");
  }
  console.log("seat mode: rider stays visible in sitting pose on chair");

  const before = await page.evaluate(() => window.__feudalQuad.userData.physics.position.slice());
  // 模拟手柄摇杆漂移：键盘 W 驾驶时仍必须走键盘直行指令，不能被漂移抵消或夹进转向。
  await page.evaluate(() => { window.__testAxes[0] = 0.7; window.__testAxes[1] = 0.9; });
  await page.keyboard.down("w");
  await page.waitForFunction((b) => {
    const p = window.__feudalQuad.userData.physics.position;
    return window.__feudalQuadControl.walk[0] > 0.05 && Math.abs(window.__feudalQuadControl.walk[2]) < 0.01
      && Math.hypot(p[0] - b[0], p[1] - b[1]) > 0.03;
  }, before, { timeout: 20000 });
  await page.keyboard.up("w");
  await page.waitForFunction((id) => {
    const chair = window.__endfieldMeshMap.get(id);
    const q = window.__feudalQuad.position;
    return chair && Math.hypot(chair.position.x - q.x, chair.position.z - q.z) < 0.01;
  }, chairId, { timeout: 5000 });
  console.log("W drives seated quad, chair follows body");
  if (shot) {
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      const root = document.querySelector("#root");
      if (root) root.scrollTop = 0;
    });
    await page.waitForTimeout(80);
    await page.screenshot({ path: shot });
  }

  await page.keyboard.press("r");
  await page.waitForFunction(() => window.__feudalQuadControl.seatMode === false && window.__feudalQuadControl.selfMode === false, null, { timeout: 5000 });
  await page.waitForFunction(() => window.__endfieldMesh.visible === true
    && window.__endfieldMesh.userData.feudalLocomotion?.current !== "sit"
    && window.__endfieldMesh.position.y > -0.5, null, { timeout: 5000 });
  console.log("R exits seat mode, rider stands beside quad");

  // 统一菜单的「删除」删除整台四足，并一起清掉背上的驾驶台。
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await page.waitForFunction((id) => window.__feudalQuadControl.entityMode === "removed"
    && window.__feudalQuad.visible === false
    && !window.__endfieldPlaced.some((item) => item.id === id), chairId, { timeout: 5000 });
  console.log("delete removes quad together with mounted driving seat");

  assert.deepEqual(errors, []);
  console.log("feudalworld-quad-seat-ui OK");
} finally {
  await browser.close();
}
