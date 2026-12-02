import assert from "node:assert/strict";
import { test } from "node:test";
import { finalizeMechChallenge } from "../server/mechChallenge.mjs";

const base = {
  title: "曲柄摇杆末端卵形轨迹",
  mechanism: "平面四杆机构",
  scenario: "自动送料机构",
  task: "设计一个机构让连杆点按目标轨迹运动",
  input: "曲柄匀速整周转动",
  trajectory: {
    frame: "机架 XY 平面，单位 mm，输入轴在原点",
    type: "闭合卵形曲线",
    equation: "x=80cosθ，y=45sinθ+18sin2θ",
    points: [
      { x: 80, y: 0, z: 0 },
      { x: 56, y: 38, z: 15 },
      { x: 0, y: 45, z: 30 },
      { x: -56, y: 38, z: 15 },
      { x: -80, y: 0, z: 0 },
      { x: -56, y: -38, z: -15 },
      { x: 0, y: -45, z: -30 },
      { x: 56, y: -38, z: -15 },
    ],
    direction: "逆时针",
    phase: "曲柄一周完成一遍",
  },
  constraints: ["机架宽度不超过 240mm"],
  deliverables: ["Feudal3D 装配工程"],
  acceptance: ["目标点轨迹误差不超过 5mm", "整周运动无干涉"],
  hints: ["先按二自由度连杆曲线理解"],
  referenceIdea: "可用曲柄摇杆机构，连杆点取在连杆中部外伸位置。",
};

test("机械轨迹需求 JSON 清洗后保留核心字段", () => {
  const c = finalizeMechChallenge(base, { difficulty: "medium", model: "test:model" });
  assert.equal(c.title, base.title);
  assert.equal(c.difficulty, "medium");
  assert.equal(c.model, "test:model");
  assert.equal(c.trajectory.points.length, 8);
  assert.equal(c.acceptance.length, 2);
  assert.equal(c.trajectory.frame, base.trajectory.frame);
});

test("机械轨迹需求必须有足够采样点和验收标准", () => {
  assert.throws(
    () => finalizeMechChallenge({ ...base, trajectory: { ...base.trajectory, points: base.trajectory.points.slice(0, 3) } }),
    /采样点不足/,
  );
  assert.throws(
    () => finalizeMechChallenge({ ...base, acceptance: [] }),
    /验收标准/,
  );
});

test("轨迹点过滤非法值并限制坐标范围，兼容 [x,y,z] 数组格式", () => {
  const c = finalizeMechChallenge({
    ...base,
    trajectory: {
      ...base.trajectory,
      points: [
        ...base.trajectory.points.slice(0, 6).map((p) => [p.x, p.y, p.z]),
        { x: "bad", y: 10, z: 5 },
        [999, -999, 999],
      ],
    },
  });
  const last = c.trajectory.points[c.trajectory.points.length - 1];
  assert.deepEqual(last, { x: 500, y: -500, z: 500 });
  assert.equal(c.trajectory.points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)), false);
});

test("平面二维轨迹被拒绝：z 向跨度不足", () => {
  assert.throws(
    () => finalizeMechChallenge({
      ...base,
      trajectory: {
        ...base.trajectory,
        points: base.trajectory.points.map((p) => ({ x: p.x, y: p.y, z: 0 })),
      },
    }),
    /不是三维/,
  );
});
