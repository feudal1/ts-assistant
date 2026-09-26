// Run with a Vite web server on port 5186. All file APIs are isolated in memory.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/agent-tools", (route) => route.fulfill({ json: { tools: [{ name: "test_agent", description: "测试 Agent 工具" }] } }));
  await page.addInitScript(() => {
    if (!localStorage.getItem("ai-workflow-skills-v3")) {
      localStorage.setItem("ai-workflow-skills-v3", JSON.stringify({ skills: [{
        id: "custom-seven", num: 7, name: "已有流程", trigger: "保留本地内容", steps: [], createdAt: 1, updatedAt: 1,
      }] }));
    }
    window.testWrites = {};
    window.electronAPI = {
      pathExists: async (path) => path.endsWith("calls.jsonl") || path.endsWith("06-mate-clone.md"),
      readTextFile: async (path) => path.endsWith("06-mate-clone.md") ? "<!-- hand-maintained -->保持原手册"
        : JSON.stringify({ kind: "call", ts: 1, wfNum: 8, wfStep: "st-sifu-run", action: "verify_export", success: true, message: "Python日志回显测试" }),
      writeTextFile: async (path, content) => { window.testWrites[path] = content; },
    };
  });
  await page.goto("http://127.0.0.1:5186/tests/ai-workflow.html");
  await page.getByRole("button", { name: /8\. Sifu MOD/ }).click();
  await page.getByText("编辑节点（名称/参数/触发场景）", { exact: true }).click();
  const executor = page.locator("select").first();
  assert.equal(await executor.inputValue(), "python");
  await page.getByText("Python日志回显测试", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: "同步流程到 ZCode", exact: true }).click();
  await page.getByText(/人工维护·跳过/).waitFor();
  const writes = await page.evaluate(() => window.testWrites);
  const sifu = writes["E:/code/code/my_typescript/scripts/sw-ai/08-sifu-mod.md"];
  assert.match(sifu, /执行方式：Python/);
  assert.match(sifu, /"8"/);
  assert.equal(writes["E:/code/code/my_typescript/scripts/sw-ai/06-mate-clone.md"], undefined);
  await executor.selectOption("blender");
  assert.equal(await page.getByPlaceholder("Blender 服务地址").inputValue(), "http://localhost:3000/exec");
  await page.reload();
  await page.getByRole("button", { name: /8\. Sifu MOD/ }).click();
  await page.getByText("编辑节点（名称/参数/触发场景）", { exact: true }).click();
  assert.equal(await page.locator("select").first().inputValue(), "blender");
  await page.getByText(/可用工具目录/).click();
  await page.getByRole("button", { name: "加为步骤", exact: true }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("ai-workflow-skills-v3")));
  assert.equal(saved.skills.find((s) => s.id === "skill-sifu-mod").steps.at(-1).executor, "agent");
  assert.deepEqual(errors, []);
  console.log("Workflow UI passed: migration, executor editing/persistence, Markdown sync, protected manual, Python logs, Agent catalog.");
} finally {
  await browser.close();
}
