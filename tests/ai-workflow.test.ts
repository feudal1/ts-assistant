import assert from "node:assert/strict";
import { test } from "node:test";
import { EXECUTORS, executorDefaults, executorOf, mergeSeedSkills, SEED_SKILLS, skillToMarkdown, type Skill } from "../src/aiWorkflowModel";

test("legacy SW nodes and local edits survive seed migration and collisions", () => {
  const old = { ...SEED_SKILLS[0], name: "用户修改的名称" };
  const custom = { ...old, id: "custom", num: 7 };
  const merged = mergeSeedSkills([old, custom], 123);
  assert.equal(merged[0], old);
  assert.equal(merged[1], custom);
  assert.equal(merged.find((s) => s.id === "skill-sifu-mod")?.num, 8);
  assert.equal(executorOf(old.steps[0] as { executor?: undefined }), "solidworks");
  assert.deepEqual(mergeSeedSkills(merged, 456), merged);
});

test("mixed executors export their own instructions and actual workflow number", () => {
  const sifu = { ...SEED_SKILLS[1], num: 12 };
  const markdown = skillToMarkdown(sifu);
  assert.match(markdown, /执行方式：Python/);
  assert.match(markdown, /--workflow-num/);
  assert.match(markdown, /"12"/);
  assert.match(markdown, /finish-sifu-mod/);
  assert.match(markdown, /--pmx/);
  assert.doesNotMatch(markdown, /\{\{workflowNum\}\}|SolidWorks 命令桥 action/);
  for (const executor of Object.keys(EXECUTORS) as Array<keyof typeof EXECUTORS>) {
    const defaults = executorDefaults(executor);
    assert.doesNotThrow(() => JSON.parse(defaults.argsJson));
    const workflow: Skill = { ...sifu, steps: [{ kind: "tool", id: "mixed", label: "step", executor, ...defaults, outputs: "result" }] };
    assert.ok(skillToMarkdown(workflow).includes(EXECUTORS[executor].hint));
  }
});
