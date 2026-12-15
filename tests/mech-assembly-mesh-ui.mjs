/** 机械组合建模配对对正回归：齿轮—齿条、齿轮—齿轮配对时自动摆正到啮合位置。 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import * as THREE from "three";

const DEG = Math.PI / 180;
const toQuaternion = (rotationDeg) =>
  new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rotationDeg[0] * DEG, rotationDeg[1] * DEG, rotationDeg[2] * DEG, "XYZ"),
  );
const localAxis = (rotationDeg, x, y, z) =>
  new THREE.Vector3(x, y, z).applyQuaternion(toQuaternion(rotationDeg));
const modPositive = (value, mod) => ((value % mod) + mod) % mod;

const origin = process.env.MECH_ASSEMBLY_TEST_ORIGIN || "http://localhost:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => void dialog.accept());

  await page.goto(`${origin}/mech-assembly`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "移动", exact: true }).waitFor({ timeout: 15000 });
  const rows = page.locator(".mech-scene-row");
  const inspector = page.locator("aside").last();
  const inputs = inspector.locator('input[type="number"]');
  const addPart = async (label) => {
    await page.getByRole("button", { name: label, exact: true }).first().click();
    await page.waitForTimeout(300);
  };
  const readVec = async (start) => [
    Number(await inputs.nth(start).inputValue()),
    Number(await inputs.nth(start + 1).inputValue()),
    Number(await inputs.nth(start + 2).inputValue()),
  ];

  // 齿轮 + 齿条：配对后齿轮立在齿条上方，节圆与齿条节线相切，齿落进齿槽
  await addPart("直齿轮");
  await addPart("齿条");
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "配对（齿轮–齿条）", exact: true }).click();
  await page.waitForTimeout(400);
  assert.match(await page.getByRole("status").innerText(), /已自动对正啮合位置/, "配对提示应说明已自动对正");
  await rows.nth(1).click();
  await page.waitForTimeout(200);
  const rackPos = await readVec(0);
  const rackRot = await readVec(3);
  await rows.nth(0).click();
  await page.waitForTimeout(200);
  const gearPos = await readVec(0);
  const gearRot = await readVec(3);
  assert.ok(Math.abs(rackRot[0]) < 0.05 && Math.abs(rackRot[2]) < 0.05, `齿条应放平（${rackRot}）`);
  const gearAxis = localAxis(gearRot, 0, 1, 0);
  assert.ok(
    Math.abs(gearAxis.x) < 0.01 && Math.abs(gearAxis.y) < 0.01 && Math.abs(Math.abs(gearAxis.z) - 1) < 0.01,
    `齿轮轴应水平（${gearRot} → ${gearAxis.toArray()}）`,
  );
  assert.ok(
    Math.abs(gearPos[2] - rackPos[2]) < 0.05,
    `齿轮与齿条应在同一厚度中心（${gearPos[2]} vs ${rackPos[2]}）`,
  );
  assert.ok(
    Math.abs(gearPos[1] - (rackPos[1] + 17.5)) < 0.05,
    `齿轮中心应比齿条中心高 17.5mm（${gearPos[1]} vs ${rackPos[1]}）`,
  );
  const pitch = Math.PI * 2;
  const gapIndex = Math.round((gearPos[0] - rackPos[0]) / pitch + 3.5);
  assert.ok(gapIndex >= 0 && gapIndex <= 7, `齿轮应对着齿条齿槽（gap ${gapIndex}）`);
  assert.ok(
    Math.abs(gearPos[0] - rackPos[0] - (gapIndex - 3.5) * pitch) < 0.05,
    "齿轮中心 X 应落在齿条齿槽中心",
  );
  const gearLocalX = localAxis(gearRot, 1, 0, 0);
  const gearSpin = Math.atan2(gearLocalX.y, gearLocalX.x);
  const toothStep = (Math.PI * 2) / 14;
  const toothCenterOffset = toothStep * 0.25;
  const rackPhaseDiff = modPositive(gearSpin + Math.PI / 2 + toothCenterOffset, toothStep);
  assert.ok(
    Math.min(rackPhaseDiff, toothStep - rackPhaseDiff) < 0.01,
    `齿轮应有一个齿垂直向下对着齿条齿槽（相位差 ${rackPhaseDiff}）`,
  );
  await page.screenshot({ path: ".local/mech-gear-rack-mesh.png" });

  // 齿轮 + 齿轮：两齿轮立起、中心距 28mm、齿相位错开
  await page.getByRole("button", { name: "清空", exact: true }).click();
  await page.waitForTimeout(400);
  await addPart("直齿轮");
  await addPart("直齿轮");
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "配对（齿轮–齿轮）", exact: true }).click();
  await page.waitForTimeout(400);
  await rows.nth(0).click();
  await page.waitForTimeout(200);
  const aPos = await readVec(0);
  const aRot = await readVec(3);
  await rows.nth(1).click();
  await page.waitForTimeout(200);
  const bPos = await readVec(0);
  const bRot = await readVec(3);
  assert.ok(Math.abs(Math.abs(bPos[0] - aPos[0]) - 28) < 0.05, `两齿轮中心距应为 28mm（${aPos[0]} → ${bPos[0]}）`);
  assert.ok(Math.abs(bPos[1] - aPos[1]) < 0.05 && Math.abs(bPos[2] - aPos[2]) < 0.05, "两齿轮应等高且同面");
  const aAxis = localAxis(aRot, 0, 1, 0);
  const bAxis = localAxis(bRot, 0, 1, 0);
  assert.ok(
    Math.abs(aAxis.z - 1) < 0.01 && Math.abs(bAxis.z - 1) < 0.01 && Math.abs(aAxis.x) < 0.01 && Math.abs(bAxis.x) < 0.01,
    "两齿轮都应立起且轴平行",
  );
  const alphaDeg = bPos[0] > aPos[0] ? 0 : 180;
  const aLocalX = localAxis(aRot, 1, 0, 0);
  const bLocalX = localAxis(bRot, 1, 0, 0);
  const spinA = Math.atan2(aLocalX.y, aLocalX.x);
  const spinB = Math.atan2(bLocalX.y, bLocalX.x);
  const expectedB = 2 * (alphaDeg * DEG) + Math.PI - spinA;
  const phaseDiffDeg = (modPositive(spinB - expectedB, toothStep) * 180) / Math.PI;
  assert.ok(
    Math.min(phaseDiffDeg, (toothStep * 180) / Math.PI - phaseDiffDeg) < 0.2,
    `两齿轮齿相应错开半个齿距（相位差 ${phaseDiffDeg}°）`,
  );

  // 手动挪开后再点配对列表里的「对正」，应重新回到啮合位置
  await inputs.nth(0).fill("50");
  await inputs.nth(0).press("Enter");
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "对正", exact: true }).click();
  await page.waitForTimeout(400);
  assert.match(await page.getByRole("status").innerText(), /已按机械啮合位置对正/, "「对正」按钮应重排到啮合位置");
  const repairedBPos = await readVec(0);
  await rows.nth(0).click();
  await page.waitForTimeout(200);
  const repairedAPos = await readVec(0);
  assert.ok(
    Math.abs(Math.abs(repairedBPos[0] - repairedAPos[0]) - 28) < 0.05,
    `「对正」后两齿轮中心距应恢复 28mm（${repairedAPos[0]} vs ${repairedBPos[0]}）`,
  );
  await page.screenshot({ path: ".local/mech-gear-gear-mesh.png" });

  await mkdir(".local", { recursive: true });
  assert.deepEqual(errors, [], "页面不应有运行时异常");
  console.log("mech assembly mesh ui ok");
} finally {
  await browser.close();
}
