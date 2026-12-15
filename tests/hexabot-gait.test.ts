import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CRAWL_GAIT,
  buildCrawlTargets,
  footPosition,
  inverseLeg,
  servoAnglesFromJoints,
} from "../src/hexabotGait";

// 实机四足 0 位快照（页面 profile zeroPoses.quad）：偏航 ±45°、髋 +17°、膝 -8.7°。
const BASE_Q = [
  0.7854, 0.3, -0.1522,
  -0.7854, 0.3, -0.1522,
  -0.7854, 0.3, -0.1522,
  0.7854, 0.3, -0.1522,
];

test("正逆运动学互换：零位足位在腿正前方/正后方", () => {
  for (let leg = 0; leg < 4; leg += 1) {
    const q = BASE_Q.slice(leg * 3, leg * 3 + 3) as [number, number, number];
    const foot = footPosition(leg, q);
    assert.ok(Math.abs(Math.abs(foot[1]) - 0.3058) < 0.005, `腿 ${leg} 足端前后位置 ${foot[1]}`);
    assert.ok(Math.abs(foot[2] + 0.2145) < 0.01, `腿 ${leg} 足端高度 ${foot[2]}`);
    const back = inverseLeg(leg, foot);
    for (let j = 0; j < 3; j += 1) {
      assert.ok(Math.abs(back[j] - q[j]) < 1e-6, `腿 ${leg} 关节 ${j} 逆解不一致`);
    }
  }
});

test("爬行目标：12 路有限、偏航锁定在 0 位、髋膝不出限位", () => {
  for (let step = 0; step <= 40; step += 1) {
    const q = buildCrawlTargets(BASE_Q, (CRAWL_GAIT.periodS * step) / 40);
    assert.equal(q.length, 12);
    assert.ok(q.every(Number.isFinite));
    for (let leg = 0; leg < 4; leg += 1) {
      assert.ok(Math.abs(q[leg * 3] - BASE_Q[leg * 3]) < 1e-4, `偏航不应变化（腿 ${leg}）`);
      assert.ok(q[leg * 3 + 1] >= -1.4001 && q[leg * 3 + 1] <= 1.4001);
      assert.ok(q[leg * 3 + 2] >= -1.4001 && q[leg * 3 + 2] <= 1.4001);
    }
  }
});

test("爬行目标：前进方向是 -Y，支撑相足端相对躯干向后、摆动相抬起前送", () => {
  // 过渡走完后（t=一个周期）第 2 腿（左后，slot 0）刚开始支撑，应该最靠前（-Y 最大）。
  const q0 = buildCrawlTargets(BASE_Q, CRAWL_GAIT.periodS);
  const leg = 2;
  const home = footPosition(leg, BASE_Q.slice(leg * 3, leg * 3 + 3) as [number, number, number]);
  const start = footPosition(leg, q0.slice(leg * 3, leg * 3 + 3) as [number, number, number]);
  assert.ok(start[1] < home[1] - 0.01, `支撑起点应在足位前方：${start[1]} vs ${home[1]}`);

  // 走完支撑相（0.75 周期）头部，同一只脚应落到后方，并且一直贴地。
  const stanceEnd = buildCrawlTargets(BASE_Q, CRAWL_GAIT.periodS * CRAWL_GAIT.duty * 0.9);
  const end = footPosition(leg, stanceEnd.slice(leg * 3, leg * 3 + 3) as [number, number, number]);
  assert.ok(end[1] > home[1] + 0.01, `支撑末端应在足位后方：${end[1]} vs ${home[1]}`);
  assert.ok(Math.abs(end[2] - home[2]) < 0.003, "支撑相足端高度应贴地");

  // 摆动相中段（phase=0.875）这只脚应该抬起。
  const midSwing = buildCrawlTargets(BASE_Q, CRAWL_GAIT.periodS * 0.875);
  const lifted = footPosition(leg, midSwing.slice(leg * 3, leg * 3 + 3) as [number, number, number]);
  assert.ok(lifted[2] > home[2] + 0.01, `摆动中段应抬脚：${lifted[2]} vs ${home[2]}`);
});

test("起步平滑：t=0 等于当前姿态，且过渡后步态保持低速", () => {
  const startQ = BASE_Q.map((value) => value + 0.02);
  const first = buildCrawlTargets(BASE_Q, 0, startQ);
  for (let i = 0; i < 12; i += 1) assert.ok(Math.abs(first[i] - startQ[i]) < 1e-9);

  const settled = buildCrawlTargets(BASE_Q, 20);
  for (let leg = 0; leg < 4; leg += 1) {
    const q = settled.slice(leg * 3, leg * 3 + 3) as [number, number, number];
    assert.ok(q[1] > 0 && q[1] < 0.6, `髋角 ${q[1]} 应在小范围`);
    assert.ok(q[2] > -0.6 && q[2] < 0.3, `膝角 ${q[2]} 应在小范围`);
  }
});

test("关节角换算舵机角度：0 位对应中位角", () => {
  const channels = BASE_Q.map((_, index) => ({
    center: 120,
    dir: 1 as const,
    minAngle: 0,
    maxAngle: 240,
    id: index + 1,
  }));
  const angles = servoAnglesFromJoints(channels, BASE_Q, BASE_Q);
  assert.ok(angles.every((angle) => Math.abs(angle - 120) < 1e-9));

  const targetQ = BASE_Q.map((value, index) => value + (index % 2 === 0 ? 0.1 : -0.1));
  const moved = servoAnglesFromJoints(channels, BASE_Q, targetQ);
  assert.ok(moved.every((angle, index) => Math.abs(angle - 120 - (index % 2 === 0 ? 5.7296 : -5.7296)) < 0.01));
});
