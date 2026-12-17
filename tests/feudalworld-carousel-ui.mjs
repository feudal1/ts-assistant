/** 旋转木马（Feudal3D 工程 → FeudalWorld 工程物品）页面链路回归。
 * 覆盖：物品栏「工程物品 → 旋转木马」→ 放下 → 装配电机自动转 → 驾驶室锚点跟转 → 玩家坐下随转盘绕圈
 * → 小伴自动坐副驾 → R 下车、小伴跟着下车。
 * 运行：node tests/feudalworld-carousel-ui.mjs [截图目录]（需 npm run dev 的 5173/8787）
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const shots = join(process.argv[2] || tmpdir(), "feudalworld-carousel");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  const view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）", placed: [], placedByScene: {} };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") {
      Object.assign(view, route.request().postDataJSON());
      return route.fulfill({ json: view });
    }
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({
    contentType: "text/javascript",
    body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};",
  }));
  await page.route("**/__feudalworld_carousel__", (route) => route.fulfill({ contentType: "text/html", body: `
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
  await page.goto(`${origin}/__feudalworld_carousel__`);
  await page.waitForFunction(() => window.__endfieldMesh && window.__endfieldStage, null, { timeout: 90000 });
  await page.waitForFunction(() => window.__feudalCompanion?.userData.feudalLocomotion, null, { timeout: 90000 });

  // 先把小伴移出场景：坐下时由旋转木马座位态自动召回并坐副驾。
  await page.keyboard.press("i");
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.getByRole("menuitem", { name: /通讯录/ }).click();
  await page.waitForFunction(() => window.__endfieldMode === "contacts", null, { timeout: 5000 });
  await page.getByRole("button", { name: /AI 小伴/ }).first().click();
  await page.getByRole("button", { name: "移除 AI 小伴" }).click();
  await page.waitForFunction(() => !window.__feudalCompanion, null, { timeout: 5000 });
  await page.getByRole("button", { name: "返回" }).click();
  await page.getByRole("button", { name: "返回" }).click();
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.__endfieldMode === "normal", null, { timeout: 5000 });

  // 物品栏 → 工程物品 → 旋转木马 → 放下。
  const before = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("i");
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__endfieldMode === "inventory", null, { timeout: 5000 });
  await page.getByRole("tab", { name: "工程物品" }).click();
  const carouselButton = page.getByRole("button", { name: "旋转木马" });
  assert.ok(await carouselButton.count(), "工程物品里应有「旋转木马」");
  await carouselButton.click();
  await page.waitForFunction(() => window.__endfieldHeld === "旋转木马", null, { timeout: 20000 });
  await page.keyboard.press("f");
  await page.waitForFunction((count) => (window.__endfieldPlaced ?? []).length === count + 1, before, { timeout: 20000 });

  const placed = await page.evaluate(() => {
    const item = window.__endfieldPlaced.find((it) => it.key === "eng-carousel");
    return item ? {
      id: item.id,
      name: item.name,
      source: item.source,
      position: item.position,
      parts: item.subParts?.map((p) => ({ name: p.name, componentId: p.componentId })) ?? [],
      motors: item.assembly?.motors?.map((m) => ({ id: m.id, componentId: m.componentId, componentIds: m.componentIds, axis: m.axis, speed: m.speedDegPerSec })) ?? [],
      componentIds: item.assembly?.components?.map((c) => c.id) ?? [],
    } : null;
  });
  assert.ok(placed, "旋转木马应已放进场景");
  assert.deepEqual(placed.parts.map((p) => p.componentId), ["机架", "转台", "顶棚", "木马", "驾驶室"], "子件应含 5 个组件");
  assert.equal(placed.motors.length, 1, "旋转木马应带 1 个电机");
  assert.equal(placed.motors[0].componentId, "转台");
  assert.deepEqual(placed.motors[0].componentIds, ["顶棚", "木马", "驾驶室"]);
  console.log("placed carousel with 5 components and drive motor");

  // 转盘自动转：子件网格矩阵应逐帧变化（机架子件不动）。
  const meshSig = (page, id) => page.evaluate((itemId) => {
    const group = window.__endfieldMeshMap.get(itemId);
    return group ? group.children.filter((row) => row.isMesh).map((mesh) => mesh.matrix.elements.map((v) => Number(v.toFixed(5)))) : null;
  }, id);
  const sig0 = await meshSig(page, placed.id);
  await page.waitForTimeout(700);
  const sig1 = await meshSig(page, placed.id);
  assert.ok(sig0 && sig1 && sig0.length === 5, "应有 5 个子件网格");
  assert.deepEqual(sig1[0], sig0[0], "固定机架不应动");
  assert.notDeepEqual(sig1[1], sig0[1], "转台应由电机自动转起来");
  assert.notDeepEqual(sig1[2], sig0[2], "顶棚应随转台转");
  assert.notDeepEqual(sig1[3], sig0[3], "木马应随转台转");
  assert.notDeepEqual(sig1[4], sig0[4], "驾驶室应随转台转");
  const anchorReady = await page.evaluate((id) => {
    const anchor = window.__feudalCarouselSeats?.get(id);
    return anchor ? { parent: Boolean(anchor.parent), pos: anchor.getWorldPosition(new (anchor.position.constructor)()).toArray() } : null;
  }, placed.id);
  assert.ok(anchorReady?.parent, "驾驶室座位锚点应挂在子件网格下");
  console.log("motor auto-runs and all four rotating components move", anchorReady.pos.map((v) => +v.toFixed(2)));

  if (process.argv[2]) await page.screenshot({ path: join(shots, "01-placed.png") });

  // 走近（放进场景后人物在落点原点附近，先挪到木马旁边），打开对象菜单 → 坐上去。
  await page.evaluate((item) => {
    const p = window.__endfieldMesh;
    p.position.set(item.position[0] + 29.5, 0, item.position[1]);
    p.rotation.set(0, -Math.PI / 2, 0);
  }, placed);
  await page.waitForTimeout(200);
  await page.keyboard.press("f");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  const sitButton = page.getByRole("button", { name: /坐上去（驾驶室）/ });
  assert.ok(await sitButton.count(), "对象菜单应有「坐上去（驾驶室）」");
  await sitButton.click();
  await page.waitForFunction(() => window.__feudalCarousel?.on === true, null, { timeout: 5000 });
  await page.waitForFunction(() => window.__endfieldMesh.userData.feudalLocomotion?.current === "sit", null, { timeout: 5000 });

  // 人物脚底锁到座位锚点：座位局部偏移 (0,-3.35,0.35)，并随转盘绕圈。
  const seatedPose = await page.evaluate((id) => {
    const anchor = window.__feudalCarouselSeats.get(id);
    anchor.updateWorldMatrix(true, false);
    const local = anchor.worldToLocal(window.__endfieldMesh.position.clone());
    return { local: [local.x, local.y, local.z], yaw: window.__endfieldMesh.rotation.y };
  }, placed.id);
  assert.ok(Math.abs(seatedPose.local[0]) < 0.3 && Math.abs(seatedPose.local[1] + 3.35) < 0.4 && Math.abs(seatedPose.local[2] - 0.35) < 0.4,
    `人物应坐在驾驶室座位锚点上，实际局部坐标 ${JSON.stringify(seatedPose.local)}`);

  const orbitAt = (page, id) => page.evaluate((itemId) => {
    const item = window.__endfieldPlaced.find((it) => it.id === itemId);
    const p = window.__endfieldMesh.position;
    return { x: p.x, z: p.z, radius: Math.hypot(p.x - item.position[0], p.z - item.position[1]) };
  }, id);
  const orbit0 = await orbitAt(page, placed.id);
  await page.waitForTimeout(900);
  const orbit1 = await orbitAt(page, placed.id);
  assert.ok(Math.hypot(orbit1.x - orbit0.x, orbit1.z - orbit0.z) > 0.3, "坐下后应随转盘绕轴移动（不是原地不动）");
  assert.ok(orbit1.radius > 12.5 && orbit1.radius < 15, `人物应绕转轴转圈（半径约 13.75），实际 ${orbit1.radius.toFixed(2)}`);
  console.log("player sits at seat anchor and orbits the platform", { local: seatedPose.local.map((v) => +v.toFixed(2)), radius: +orbit1.radius.toFixed(2) });

  if (process.argv[2]) await page.screenshot({ path: join(shots, "02-seated.png") });

  // 不用说「上车」：坐进驾驶室自动召回小伴，并让小伴坐副驾（座位局部偏移 (-5.15,-3.35,0.35)）。
  await page.waitForFunction(() => window.__feudalCompanion?.userData.feudalQuadPassenger
    && window.__feudalCompanion?.userData.feudalLocomotion?.current === "sit", null, { timeout: 60000 });
  const aiPose = await page.evaluate((id) => {
    const anchor = window.__feudalCarouselSeats.get(id);
    anchor.updateWorldMatrix(true, false);
    const local = anchor.worldToLocal(window.__feudalCompanion.position.clone());
    return { local: [local.x, local.y, local.z], action: window.__feudalCompanion.userData.aiAction };
  }, placed.id);
  assert.ok(Math.abs(aiPose.local[0] + 5.15) < 0.4 && Math.abs(aiPose.local[1] + 3.35) < 0.4 && Math.abs(aiPose.local[2] - 0.35) < 0.4,
    `小伴应坐在副驾座位锚点上，实际局部坐标 ${JSON.stringify(aiPose.local)}`);
  assert.equal(aiPose.action, "ride");
  console.log("AI companion auto-summons and sits in the copilot seat", aiPose.local.map((v) => +v.toFixed(2)));

  if (process.argv[2]) await page.screenshot({ path: join(shots, "03-ai-seated.png") });

  // R 下车：人物回到上车前位置附近，小伴跟着离开。
  await page.keyboard.press("r");
  await page.waitForFunction(() => window.__feudalCarousel?.on === false, null, { timeout: 5000 });
  await page.waitForFunction(() => window.__feudalCompanion && !window.__feudalCompanion.userData.feudalQuadPassenger, null, { timeout: 5000 });
  await page.waitForFunction((item) => {
    const p = window.__endfieldMesh;
    return window.__endfieldMesh.userData.feudalLocomotion?.current !== "sit"
      && Math.hypot(p.position.x - (item.position[0] + 29.5), p.position.z - item.position[1]) < 3;
  }, placed, { timeout: 5000 }).catch(async () => {
    const debug = await page.evaluate(() => ({
      p: window.__endfieldMesh.position.toArray(),
      loco: window.__endfieldMesh.userData.feudalLocomotion?.current,
      carousel: window.__feudalCarousel?.on,
      companionPassenger: Boolean(window.__feudalCompanion?.userData.feudalQuadPassenger),
    }));
    throw new Error(`dismount did not return rider beside carousel: ${JSON.stringify(debug)}`);
  });
  console.log("R exits carousel seat and AI companion leaves copilot seat");

  // 存档/重开：旋转木马按工程物品恢复（子件 + 电机 + 座位锚点），转盘自己又转起来。
  for (let i = 0; i < 60 && !(view.placed ?? []).some((row) => row.key === "eng-carousel"); i++) await page.waitForTimeout(200);
  const savedRow = (view.placed ?? []).find((row) => row.key === "eng-carousel");
  assert.ok(savedRow, "摆放存档里应能存下旋转木马（source=eng）");
  view.placedByScene = { ...(view.placedByScene ?? {}), [view.placedScene || view.scene]: view.placed };
  await page.reload();
  await page.waitForFunction(() => window.__endfieldMesh && window.__endfieldStage, null, { timeout: 90000 });
  await page.waitForFunction(() => window.__endfieldPlaced?.some((it) => it.key === "eng-carousel" && it.subParts?.length && it.assembly?.motors?.length), null, { timeout: 30000 });
  const restored = await page.evaluate(() => {
    const item = window.__endfieldPlaced.find((it) => it.key === "eng-carousel");
    return { id: item.id, parts: item.subParts?.length ?? 0, motors: item.assembly?.motors?.length ?? 0, anchor: Boolean(window.__feudalCarouselSeats?.get(item.id)) };
  });
  assert.equal(restored.parts, 5, "恢复后应有 5 个子件");
  assert.equal(restored.motors, 1, "恢复后电机仍在");
  assert.ok(restored.anchor, "恢复后座位锚点应重新挂上");
  const restoredSig0 = await meshSig(page, restored.id);
  await page.waitForTimeout(700);
  const restoredSig1 = await meshSig(page, restored.id);
  assert.notDeepEqual(restoredSig1?.[1], restoredSig0?.[1], "恢复后转盘电机应自动重新启动");
  console.log("saved carousel restores with subparts, motor auto-run and seat anchor");

  // —— 工程版：从「feudal3d最近项目」直接放 carousel.f3d.json（拆成 5 个子件）→ 电机自动转 → 也能坐 ——
  view.placed = [];
  view.placedByScene = {};
  view.placedScene = undefined;
  const projectPath = "E:\\code\\feudal3d\\examples\\carousel\\carousel.f3d.json";
  const page2 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors2 = [];
  page2.on("pageerror", (error) => { if (!errors2.length) console.error(error.stack); errors2.push(error.message); });
  await page2.addInitScript((path) => {
    localStorage.setItem("feudal3d-recent-projects", JSON.stringify([{ path, openedAt: Date.now() }]));
  }, projectPath);
  await page2.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") {
      Object.assign(view, route.request().postDataJSON());
      return route.fulfill({ json: view });
    }
    return route.fulfill({ json: view });
  });
  await page2.route("**/@vite/client", (route) => route.fulfill({
    contentType: "text/javascript",
    body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};",
  }));
  await page2.route("**/__feudalworld_carousel__", (route) => route.fulfill({ contentType: "text/html", body: `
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
  await page2.goto(`${origin}/__feudalworld_carousel__`);
  await page2.waitForFunction(() => window.__endfieldMesh && window.__endfieldStage, null, { timeout: 90000 });
  await page2.waitForFunction(() => window.__feudalCompanion?.userData.feudalLocomotion, null, { timeout: 90000 });
  const beforeParts = await page2.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page2.keyboard.press("i");
  await page2.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page2.keyboard.press("Enter");
  await page2.waitForFunction(() => window.__endfieldMode === "inventory", null, { timeout: 5000 });
  await page2.getByRole("tab", { name: "feudal3d最近项目" }).click();
  const projectButton = page2.getByRole("button", { name: "carousel" });
  await projectButton.waitFor({ timeout: 20000 });
  await projectButton.click();
  await page2.waitForFunction(() => window.__endfieldHeld === "carousel", null, { timeout: 20000 });
  await page2.keyboard.press("f");
  await page2.waitForFunction((count) => (window.__endfieldPlaced ?? []).length >= count + 5, beforeParts, { timeout: 20000 });
  const projectParts = await page2.evaluate(() => (window.__endfieldPlaced ?? [])
    .filter((it) => it.source === "project" && it.partIndex != null && it.assembly?.motors?.some((m) => m.id === "carousel-motor"))
    .map((it) => ({ id: it.id, name: it.name, componentId: it.componentId, assemblyId: it.assemblyId })));
  assert.equal(projectParts.length, 5, `工程版应拆成 5 个子件，实际 ${projectParts.length}`);
  assert.ok(projectParts.every((it) => it.assemblyId), "子件应共享装配分组 id");
  const sigOf = (pg, id) => pg.evaluate((itemId) => {
    const group = window.__endfieldMeshMap.get(itemId);
    const mesh = group?.children?.find((row) => row.isMesh);
    return mesh ? mesh.matrix.elements.map((v) => Number(v.toFixed(5))) : null;
  }, id);
  const turntable = projectParts.find((it) => it.componentId === "转台");
  const p0 = await sigOf(page2, turntable.id);
  await page2.waitForTimeout(700);
  const p1 = await sigOf(page2, turntable.id);
  assert.notDeepEqual(p1, p0, "工程版放下后转盘电机应自动转起来");
  console.log("project variant from recent projects splits into 5 parts and auto-runs");

  // 走近工程版的某个子件 → 对象菜单 → 坐上去
  await page2.keyboard.press("f");
  await page2.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  const chips = page2.locator(".endfield-worldchip");
  if (await chips.count()) {
    const names = await chips.allInnerTexts();
    console.log("project object menu rows:", JSON.stringify(names.map((n) => n.trim())));
    const chipIndex = names.findIndex((name) => /机架|转台|顶棚|木马|驾驶室/.test(name));
    assert.ok(chipIndex >= 0, `就近物品里应有旋转木马子件：${JSON.stringify(names)}`);
    await chips.nth(chipIndex).click();
    await page2.waitForTimeout(400);
  }
  const projectSit = page2.getByRole("button", { name: /坐上去（驾驶室）/ });
  await projectSit.waitFor({ timeout: 5000 });
  await projectSit.click();
  await page2.waitForFunction(() => window.__feudalCarousel?.on === true, null, { timeout: 5000 });
  await page2.waitForFunction(() => window.__endfieldMesh.userData.feudalLocomotion?.current === "sit", null, { timeout: 5000 });
  await page2.waitForFunction(() => window.__feudalCompanion?.userData.feudalQuadPassenger
    && window.__feudalCompanion?.userData.feudalLocomotion?.current === "sit", null, { timeout: 60000 });
  assert.deepEqual(errors2, []);
  await page2.close();
  console.log("project variant seat + AI copilot OK");

  assert.deepEqual(errors, []);
  console.log("feudalworld-carousel-ui OK, screenshots:", shots);
} finally {
  await browser.close();
}
