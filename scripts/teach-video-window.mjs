/** 有头出片窗口：草稿纸「AI 出教学视频」把题目交到这个可见控制台里跑，进度全程看得到。
 *
 * 用法（chat-proxy 起窗，见 server/chat-proxy.mjs /api/kaoyan/teach-video）：
 *   cmd /c start "天津风出片 <taskId>" node scripts/teach-video-window.mjs <prompt.txt> <result.txt> <cwd> [--no-wait]
 *
 * - 提示词走文件：中文+换行过不了 cmd 参数转义这一关
 * - zcode --prompt 继承本控制台，stdout/stderr 原样滚动（过程日志 + 最终回复）
 * - 跑完落一份 result.txt（退出码+时间）到任务单目录，方便事后排查
 * - 结束后等回车再关窗，失败也不闪退；--no-wait 供自动化测试用
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";

const DEFAULT_CLI = "D:/zcode/resources/glm/zcode.cjs";
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const positional = args.filter((a) => !a.startsWith("--"));
const [promptFile, resultFile, cwd, cli = DEFAULT_CLI] = positional;

if (!promptFile || !resultFile || !cwd) {
  console.error("用法：node teach-video-window.mjs <prompt.txt> <result.txt> <cwd> [zcode.cjs] [--no-wait]");
  process.exit(2);
}

let code = 1;
try {
  const prompt = readFileSync(promptFile, "utf8");
  console.log("=== 天津风出片窗口 ===");
  console.log(`任务提示词：${promptFile}`);
  console.log(`工作目录：${cwd}`);
  console.log("=== ZCode 会话开始（完成后最终回复里写成片路径和时长）===\n");
  const run = spawnSync(process.execPath, [cli, "--prompt", prompt, "--cwd", cwd, "--no-color"], { stdio: "inherit" });
  code = run.status ?? (run.error ? 1 : 0);
  if (run.error) console.error(`ZCode 启动失败：${run.error.message}`);
} catch (error) {
  console.error(`出片窗口异常：${error instanceof Error ? error.message : String(error)}`);
}

try {
  writeFileSync(resultFile, `${JSON.stringify({ exitCode: code, finishedAt: new Date().toISOString() }, null, 1)}\n`, "utf8");
} catch {}

console.log(code === 0 ? "\n=== 出片会话正常结束 ===" : `\n=== 出片会话异常结束（退出码 ${code}），原因见上方输出 ===`);

if (!flags.has("--no-wait") && process.stdin.isTTY) {
  console.log("按回车关闭窗口…");
  await new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin });
    rl.once("line", () => { rl.close(); resolve(); });
    rl.once("close", resolve);
  });
}
process.exit(code);
