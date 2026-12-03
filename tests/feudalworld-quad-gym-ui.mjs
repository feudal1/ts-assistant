/** Run against npm run dev + API: node tests/feudalworld-quad-gym-ui.mjs [screenshot.png]
 * Stair gym scene: real quadruped CAD driven by MuJoCo through 12 direct servo targets. */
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
  // Isolate the test's selection from the user's shared character/scene.
  let view = { model: "builtin:riverbend-traveler", scene: "四足爬梯试验场" };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_quad_test__", (route) => route.fulfill({ contentType: "text/html", body: `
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
  await page.goto(`${origin}/__feudalworld_quad_test__`);

  // Gym scene + MuJoCo quadruped become ready.
  await page.waitForFunction(() => window.__feudalQuad?.userData.physics, null, { timeout: 90000 });
  console.log("Quadruped physics ready");
  const visualCounts = await page.evaluate(() => ({ rootChildren: window.__feudalQuad.children.length }));
  assert.equal(visualCounts.rootChildren, 1, `visual robot model must not be duplicated, got ${visualCounts.rootChildren} root children`);
  const state = await page.evaluate(() => window.__feudalQuad.userData.physics);
  assert.equal(state.joints.length, 12);
  assert.equal(state.fallen, false);
  assert.ok(state.position[2] > 0.15 && state.position[2] < 0.25, `torso height ${state.position[2]}`);

  // Panel shows 12 servo sliders grouped by leg, plus the selectable gait profile.
  const sliders = page.locator('input[type="range"]');
  assert.equal(await sliders.count(), 12);
  const gaitSelect = page.locator("select");
  assert.equal(await gaitSelect.count(), 1);
  assert.equal(await gaitSelect.inputValue(), "crawl");
  assert.equal(state.gaitMode, "crawl");
  await gaitSelect.selectOption("baseline");
  await page.waitForFunction(() => window.__feudalQuad.userData.physics.gaitMode === "baseline", null, { timeout: 10000 });
  await gaitSelect.selectOption("crawl");
  await page.waitForFunction(() => window.__feudalQuad.userData.physics.gaitMode === "crawl", null, { timeout: 10000 });
  console.log("gait selector switches baseline/crawl");
  const statusText = await page.evaluate(() => window.__feudalQuadControl.status);
  assert.match(statusText, /四足/);

  // Servo target crouch: all hips -0.5 rad — body must sink, not fall.
  await page.evaluate(() => {
    const t = new Array(12).fill(0);
    for (let leg = 0; leg < 4; leg++) { t[leg * 3 + 1] = -0.5; t[leg * 3 + 2] = 0.6; }
    window.__feudalQuadControl.targets = t;
  });
  await page.waitForFunction(() => window.__feudalQuad.userData.physics.position[2] < 0.17, null, { timeout: 15000 });
  const crouch = await page.evaluate(() => window.__feudalQuad.userData.physics);
  assert.equal(crouch.fallen, false);
  console.log(`crouch ok: torso z ${crouch.position[2].toFixed(3)}m`);

  // Stand back up and verify contact forces on all four feet.
  await page.evaluate(() => { window.__feudalQuadControl.targets = new Array(12).fill(0); });
  await page.waitForFunction(() => window.__feudalQuad.userData.physics.position[2] > 0.19
    && window.__feudalQuad.userData.physics.contactForces.every((f) => f > 2), null, { timeout: 15000 });
  const standing = await page.evaluate(() => window.__feudalQuad.userData.physics);
  console.log(`standing ok: contacts ${standing.contactForces.map((f) => f.toFixed(1)).join(",")}N`);

  // ---- 靠近出现「进入四足」浮标，R 键进出载具 ----
  await page.evaluate(() => {
    const q = window.__feudalQuad.position;
    window.__endfieldMesh.position.set(q.x + 1.5, q.y, q.z + 1.5);
  });
  await page.waitForFunction(() => document.body.textContent.includes("进入四足"), null, { timeout: 10000 });
  console.log("mount hint appears near quad");
  await page.keyboard.press("r");
  await page.waitForFunction(() => window.__feudalQuadControl.selfMode === true, null, { timeout: 5000 });
  await page.keyboard.press("r");
  await page.waitForFunction(() => window.__feudalQuadControl.selfMode === false, null, { timeout: 5000 });
  console.log("R toggles self mode on/off");
  // 人物移开，别挡自机相机取景
  await page.evaluate(() => {
    const q = window.__feudalQuad.position;
    window.__endfieldMesh.position.set(q.x - 6, q.y, q.z - 1);
  });

  // ---- 自机模式：相机跟四足、页面手柄静默、摇杆直驱舵机 ----
  await page.getByRole("button", { name: "四足自机" }).click();
  await page.waitForFunction(() => window.__feudalQuadControl.selfMode === true);
  await page.waitForFunction(() => window.__endfieldPad.connected === false, null, { timeout: 5000 });
  await page.waitForFunction(() => window.__endfieldMesh.visible === false, null, { timeout: 5000 });
  console.log("self mode on: page pad silenced, player hidden");

  // 相机跟随目标贴到四足躯干
  await page.waitForFunction(() => {
    const q = window.__feudalQuad.position;
    const t = window.__endfieldCamTarget;
    return t && Math.hypot(t.x - q.x, t.z - q.z) < 8;
  }, null, { timeout: 10000 });
  console.log("camera follows quad");
  if (shot) await page.screenshot({ path: shot.replace(/\.png$/, "-self.png") });

  // RB 选腿：全腿(-1) → 0（左前）
  await page.evaluate(() => { window.__testButtons[5].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.selLeg === 0, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[5].pressed = false; });
  console.log("RB selects leg 0");

  // 左摇杆前推：选中腿的髋目标角按比率增大
  await page.evaluate(() => { window.__testAxes[1] = -1; });
  await page.waitForFunction(() => window.__feudalQuadControl.targets[1] > 0.3, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testAxes[1] = 0; });
  const driven = await page.evaluate(() => window.__feudalQuadControl.targets[1]);
  console.log(`stick drives hip target: ${driven.toFixed(2)} rad`);

  // 十字右选关节：全关节(-1) → 0 偏航；单关节模式下左摇杆Y只动那一路电机
  await page.evaluate(() => { window.__testButtons[15].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.selJoint === 0, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[15].pressed = false; });
  console.log("d-pad R selects joint 偏航");
  const hipHold = await page.evaluate(() => window.__feudalQuadControl.targets[1]);
  await page.evaluate(() => { window.__testAxes[1] = -1; });
  await page.waitForFunction((h) => Math.abs(window.__feudalQuadControl.targets[0]) > 0.2
    && window.__feudalQuadControl.targets[1] === h, hipHold, { timeout: 5000 });
  await page.evaluate(() => { window.__testAxes[1] = 0; });
  console.log("single-joint mode: only yaw moves, hip holds");
  // 再按十字右 → 髋(1)；十字上回全腿全关节
  await page.evaluate(() => { window.__testButtons[15].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.selJoint === 1, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[15].pressed = false; window.__testButtons[10].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.selLeg === -1 && window.__feudalQuadControl.selJoint === -1, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[10].pressed = false; });
  console.log("d-pad R cycles joint, RS resets to all legs/joints");

  // 全腿状态下单关节 = 单个电机：十字右选偏航，只动左前腿的偏航，其余腿保持
  await page.evaluate(() => { window.__testButtons[15].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.selJoint === 0, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[15].pressed = false; });
  const before = await page.evaluate(() => window.__feudalQuadControl.targets.slice());
  await page.evaluate(() => { window.__testAxes[1] = -1; });
  await page.waitForFunction(() => Math.abs(window.__feudalQuadControl.targets[0]) > 0.2, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testAxes[1] = 0; });
  const after = await page.evaluate(() => window.__feudalQuadControl.targets.slice());
  assert.equal(after[3], before[3]); assert.equal(after[6], before[6]); assert.equal(after[9], before[9]);
  console.log("single motor: only LF yaw moves, other legs hold");

  // RS 复位回全腿+全关节 = 步行模式：左摇杆Y = 前进速度指令，仿真端跑爬行步态，机器人真的位移
  await page.evaluate(() => { window.__testButtons[10].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.selJoint === -1 && window.__feudalQuadControl.selLeg === -1, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[10].pressed = false; });
  await page.waitForFunction(() => window.__feudalQuadControl.walking === true, null, { timeout: 5000 });
  const posBefore = await page.evaluate(() => window.__feudalQuad.userData.physics.position.slice());
  await page.evaluate(() => { window.__testAxes[1] = -1; });
  await page.waitForFunction((b) => {
    const p = window.__feudalQuad.userData.physics.position;
    return window.__feudalQuadControl.walk[0] > 0.05 && Math.hypot(p[0] - b[0], p[1] - b[1]) > 0.03;
  }, posBefore, { timeout: 20000 });
  await page.evaluate(() => { window.__testAxes[1] = 0; });
  const walked = await page.evaluate((b) => {
    const p = window.__feudalQuad.userData.physics.position;
    return Math.hypot(p[0] - b[0], p[1] - b[1]);
  }, posBefore);
  console.log(`walk mode: crawl gait moved quad ${walked.toFixed(3)}m`);
  await page.waitForFunction(() => window.__feudalQuadControl.walk[0] === 0, null, { timeout: 5000 });

  const readYaw = () => page.evaluate(() => {
    const q = window.__feudalQuad.userData.physics.quaternion;
    return Math.atan2(2 * (q[0] * q[3] + q[1] * q[2]), 1 - 2 * (q[2] * q[2] + q[3] * q[3]));
  });
  const yawBefore = await readYaw();
  await page.evaluate(() => { window.__testAxes[0] = 0.45; window.__testAxes[1] = -1; });
  await page.waitForTimeout(2500);
  await page.evaluate(() => { window.__testAxes[0] = 0; window.__testAxes[1] = 0; });
  const turnDrift = Math.abs((await readYaw()) - yawBefore);
  assert.ok(turnDrift < 0.12, `imperfect forward stick should not spin the quad, yaw drift ${turnDrift}`);
  console.log(`imperfect forward stick: yaw drift ${turnDrift.toFixed(3)}rad`);

  // RB 回直控（左前腿+全关节）：步行中目标角已同步实际关节，接管不弹跳
  await page.evaluate(() => { window.__testButtons[5].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.selLeg === 0 && window.__feudalQuadControl.walking === false, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[5].pressed = false; });
  // 十字上按住 = 膝目标角增大（仅选中腿，右摇杆已让给视角）
  const kneeBase0 = await page.evaluate(() => window.__feudalQuadControl.targets[2]);
  const kneeHold = await page.evaluate(() => window.__feudalQuadControl.targets[5]);
  await page.evaluate(() => { window.__testButtons[12].pressed = true; });
  await page.waitForFunction((b) => window.__feudalQuadControl.targets[2] > b + 0.1, kneeBase0, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[12].pressed = false; });
  assert.equal(await page.evaluate(() => window.__feudalQuadControl.targets[5]), kneeHold);
  console.log("d-pad U drives knee on selected leg only");

  // 右摇杆 = 视角环绕：相机位置绕四足转
  const camBefore = await page.evaluate(() => { const c = window.__endfieldCam.position; return [c.x, c.z]; });
  await page.evaluate(() => { window.__testAxes[2] = 1; });
  await page.waitForFunction((b) => {
    const c = window.__endfieldCam.position;
    return Math.hypot(c.x - b[0], c.z - b[1]) > 0.5;
  }, camBefore, { timeout: 5000 });
  await page.evaluate(() => { window.__testAxes[2] = 0; });
  console.log("right stick orbits camera");

  // 左摇杆X = 偏航绝对位 ±45°：满杆 → 选中腿偏航逼近 0.785rad
  await page.evaluate(() => { window.__testAxes[0] = 1; });
  await page.waitForFunction(() => Math.abs(window.__feudalQuadControl.targets[0]) > 0.7, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testAxes[0] = 0; });
  console.log("left stick X = yaw absolute ±45°");

  // LT/RT = 膝上下模拟量
  const kneeBase = await page.evaluate(() => window.__feudalQuadControl.targets[2]);
  await page.evaluate(() => { window.__testButtons[7].value = 1; });
  await page.waitForFunction((b) => window.__feudalQuadControl.targets[2] > b + 0.1, kneeBase, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[7].value = 0; });
  const kneeUp = await page.evaluate(() => window.__feudalQuadControl.targets[2]);
  console.log("RT = knee up");
  await page.evaluate(() => { window.__testButtons[6].value = 1; });
  await page.waitForFunction((b) => window.__feudalQuadControl.targets[2] < b - 0.1, kneeUp, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[6].value = 0; });
  console.log("LT = knee down");

  // Back/视图键 = 复位仿真：目标角全清零
  await page.evaluate(() => { window.__testButtons[8].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.targets.every((v) => v === 0), null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[8].pressed = false; });
  console.log("Back = reset simulation");

  // B 退出自机：页面手柄恢复
  await page.evaluate(() => { window.__testButtons[1].pressed = true; });
  await page.waitForFunction(() => window.__feudalQuadControl.selfMode === false, null, { timeout: 5000 });
  await page.evaluate(() => { window.__testButtons[1].pressed = false; });
  await page.waitForFunction(() => window.__endfieldPad.connected === true, null, { timeout: 5000 });
  await page.waitForFunction(() => window.__endfieldMesh.visible === true, null, { timeout: 5000 });
  console.log("B exits self mode, page pad restored, player visible");

  assert.deepEqual(errors, []);
  if (shot) await page.screenshot({ path: shot });
  console.log("feudalworld-quad-gym-ui OK");
} finally {
  await browser.close();
}
