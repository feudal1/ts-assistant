import assert from "node:assert/strict";
import test from "node:test";
import { automaticSkill, finishWork, initialWorkState, loadWorkState, RESIDENT_SKILLS, saveWorkState, skillUnavailable, startWork } from "../src/feudalworld/residentWork";
import { decideCompanion, normalizeDecision } from "../server/feudalworldCompanion.mjs";

test("every recipe reserves ingredients, takes time, rewards exactly once", () => {
  for (const skill of RESIDENT_SKILLS.filter(skill => skill.kind !== "teacher")) {
    const state = initialWorkState();
    for (const key of Object.keys(state.resources)) state.resources[key as keyof typeof state.resources] = 50;
    const resident = skill.resident === "all" ? "farmer" : skill.resident;
    const started = startWork(state, resident, skill.id, 1000);
    assert.equal(started.ok, true, skill.id);
    for (const [key, value] of Object.entries(skill.cost)) assert.equal(started.state.resources[key as keyof typeof state.resources], 50-value!);
    assert.equal(finishWork(started.state, 1001), started.state);
    assert.equal(startWork(started.state, resident, skill.id, 1001).ok, false);
    const done = finishWork(started.state, 1000+skill.seconds*1000);
    assert.equal(done.jobs.length, 0);
    assert.equal(done.log.length, 1);
    assert.equal(finishWork(done, 999999), done);
    for (const [key, value] of Object.entries(skill.gain)) assert.equal(done.resources[key as keyof typeof state.resources], Math.min(["health", "energy", "security"].includes(key) ? 100 : Infinity, 50 + value! - (skill.cost[key as keyof typeof state.resources] ?? 0)));
    assert.match(skillUnavailable(done, resident, skill.id, 1000+skill.seconds*1000+1), /休息/);
  }
});
test("profession checks and shared materials prevent invalid or double spending", () => {
  const state = initialWorkState(); state.resources.grain = 2;
  const cooking = startWork(state, "innkeeper", "cook", 0);
  assert.equal(cooking.ok, true);
  assert.equal(startWork(cooking.state, "merchant", "sell", 0).ok, false);
  assert.equal(startWork(state, "farmer", "forge", 0).ok, false);
  assert.equal(startWork(state, "nobody", "rest", 0).ok, false);
  assert.equal(startWork(state, "farmer", "missing", 0).ok, false);
  assert.equal(state.resources.grain, 2);
});
test("farmer work cycles produce useful materials without AI calls", () => {
  const state = initialWorkState();
  assert.equal(automaticSkill(state, "farmer", 0), "sow");
  const planted = finishWork(startWork(state, "farmer", "sow", 0).state, 6000);
  assert.equal(automaticSkill(planted, "farmer", 6001), undefined);
  assert.equal(automaticSkill(planted, "farmer", 14000), "harvest");
  const harvested = finishWork(startWork(planted, "farmer", "harvest", 14000).state, 22000);
  assert.equal(harvested.resources.grain, state.resources.grain+3);
  assert.equal(harvested.resources.seeds, state.resources.seeds+1);
});
test("persistence restores reserved work without duplicated rewards or malformed jobs", () => {
  let saved = "";
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } } });
  try {
    const started = startWork(initialWorkState(), "farmer", "sow", 0).state;
    saveWorkState(started);
    assert.equal(loadWorkState().resources.seeds, 3);
    assert.equal(loadWorkState().jobs.length, 1);
    const corrupt = JSON.parse(saved); corrupt.jobs.push(corrupt.jobs[0], { resident: "nobody", skill: "rest", started: 0, ends: 1 }, null);
    saved = JSON.stringify(corrupt);
    const restored = finishWork(loadWorkState(), 7000);
    assert.equal(restored.resources.crops, 1);
    assert.equal(restored.jobs.length, 0);
    saveWorkState(restored);
    assert.equal(finishWork(loadWorkState(), 10000).resources.crops, 1);
  } finally { if (original) Object.defineProperty(globalThis, "localStorage", original); else delete (globalThis as { localStorage?: unknown }).localStorage; }
});
test("AI receives recipes and execution results, returns only authorized skills", async () => {
  const result = await decideCompanion({ residentId: "farmer", message: "播种", work: { resources: { seeds: 2 }, jobs: [], recent: ["farmer 完成收获"] } }, async (request: { user: string; system: string }) => {
    const input = JSON.parse(request.user);
    assert.ok(input.availableSkills.some((skill: { id: string }) => skill.id === "sow"));
    assert.equal(input.work.resources.seeds, 2);
    assert.equal(input.work.recent[0], "farmer 完成收获");
    assert.match(request.system, /技能需要耗时/);
    return { content: '{"action":"wait","skill":"sow","say":"我来播种。"}', model: "test" };
  }, async () => ({}));
  assert.equal(result.skill, "sow");
  assert.equal(normalizeDecision({ skill: "forge" }, "farmer").skill, undefined);
  assert.equal(normalizeDecision({ skill: "sow" }).skill, undefined);
});
