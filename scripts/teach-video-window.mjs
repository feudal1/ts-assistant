/** 有头出片窗口：草稿纸「AI 出教学视频」把题目交到这个可见控制台里跑，进度全程看得到。
 *
 * 用法（chat-proxy 起窗，见 server/chat-proxy.mjs /api/kaoyan/teach-video）：
 *   cmd /c start "天津风出片 <taskId>" node scripts/teach-video-window.mjs <prompt.txt> <result.txt> <cwd> [--no-wait]
 *
 * - 默认跑 Devin CLI：`devin acp`（JSON-RPC stdio）而不是 -p——-p 要 devin auth login，本机没登录；
 *   acp 用 credentials.toml 里的 windsurf_api_key 走 authenticate(_meta.api_key) 直接过。
 *   建会话后 session/set_mode 切 bypass 全自动（对标原 zcode 跑法，用户只看不动手）；
 *   兜底仍会撞权限请求时自动选 allow 项。
 * - 提示词走文件：中文+换行过不了 cmd 参数转义这一关
 * - 第 4 参数可覆盖 CLI：传 .cjs（旧 zcode.cjs）走 node --prompt 旧协议，其余按 devin acp 跑
 * - session/update 通知原样滚屏（助手正文流 + 工具调用状态），进度全程可见
 * - 跑完落一份 result.txt（退出码+时间）到任务单目录，方便事后排查
 * - 结束后等回车再关窗，失败也不闪退；--no-wait 供自动化测试用
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";

const DEFAULT_CLI = "D:/Devin/resources/app/extensions/windsurf/devin/bin/devin.exe";
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const positional = args.filter((a) => !a.startsWith("--"));
const [promptFile, resultFile, cwd, cli = DEFAULT_CLI] = positional;

if (!promptFile || !resultFile || !cwd) {
  console.error("用法：node teach-video-window.mjs <prompt.txt> <result.txt> <cwd> [devin.exe|zcode.cjs] [--no-wait]");
  process.exit(2);
}

/** devin acp 会话：initialize → authenticate(api_key) → session/new → set_mode bypass → prompt。
 *  返回退出码；server→client 的权限请求自动选 allow，其余请求回 -32601。 */
function runDevinAcp() {
  return new Promise((resolve) => {
    const prompt = readFileSync(promptFile, "utf8");
    // credentials.toml 里的 windsurf_api_key；env 已给就不读文件
    let apiKey = process.env.WINDSURF_API_KEY || "";
    if (!apiKey) {
      try {
        const toml = readFileSync(path.join(os.homedir(), "AppData", "Roaming", "devin", "credentials.toml"), "utf8");
        apiKey = toml.match(/windsurf_api_key\s*=\s*"([^"]+)"/)?.[1] || "";
      } catch {}
    }
    if (!apiKey) {
      console.error("找不到 devin 凭据（%APPDATA%\\devin\\credentials.toml 的 windsurf_api_key 或环境变量 WINDSURF_API_KEY）");
      resolve(1);
      return;
    }

    const child = spawn(cli, ["acp"], {
      env: { ...process.env, WINDSURF_API_KEY: apiKey },
      stdio: ["pipe", "pipe", "inherit"],
    });
    let stage = "init";
    let sessionId = null;
    let nextId = 0;
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      try { child.kill(); } catch {}
      resolve(code);
    };
    const send = (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params })}\n`);
    const respondErr = (id) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "not implemented" } })}\n`);

    child.on("error", (e) => { console.error(`出片 CLI 启动失败：${e.message}`); finish(1); });
    child.on("exit", (c) => finish(done ? c ?? 0 : c ?? 1));

    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) handle(line);
      }
    });

    function handle(line) {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }

      // server → client 请求（带 method + id）：权限请求自动 allow，其余回未实现
      if (msg.method && msg.id != null) {
        if (msg.method === "session/request_permission") {
          const opts = msg.params?.options || [];
          const opt = opts.find((o) => /always/i.test(o.kind || "")) || opts.find((o) => /allow/i.test(o.kind || o.optionId || "")) || opts[0];
          console.log(`\n[权限] ${msg.params?.toolCall?.title || "工具调用"} → 自动批准（${opt?.name || opt?.optionId || "?"}）`);
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { outcome: { outcome: "selected", optionId: opt?.optionId } } })}\n`);
        } else respondErr(msg.id);
        return;
      }

      // 通知：滚屏展示进度
      if (msg.method === "session/update") {
        const u = msg.params?.update || {};
        if (u.sessionUpdate === "agent_message_chunk" || u.sessionUpdate === "agent_thought_chunk") {
          process.stdout.write(u.content?.text || "");
        } else if (u.sessionUpdate === "tool_call") {
          console.log(`\n[工具] ${u.title || u.kind || u.toolCallId}`);
        } else if (u.sessionUpdate === "tool_call_update") {
          if (u.status === "completed" || u.status === "failed") console.log(`[工具${u.status === "failed" ? "失败" : "完成"}] ${u.toolCallId}`);
        } else if (u.sessionUpdate === "current_mode_update") {
          console.log(`[模式] ${u.currentModeId}`);
        } else if (u.sessionUpdate === "plan" && Array.isArray(u.entries)) {
          console.log(`[计划] ${u.entries.map((e) => `${e.status === "completed" ? "✓" : "·"}${e.content}`).join(" | ")}`);
        }
        return;
      }
      if (msg.method === "_cognition.ai/output") {
        const p = msg.params || {};
        if (p.level === "warn" || p.level === "error") console.log(`[${p.channel || "devin"}] ${p.message}`);
        return;
      }

      // 响应（只有 id，没有 method）：按阶段推进
      if (msg.id == null || msg.method) return;
      if (msg.error) console.error(`[响应错误 id=${msg.id}] ${msg.error.message || JSON.stringify(msg.error)}`);
      if (stage === "init") {
        stage = "auth";
        send("authenticate", { methodId: "devin-browser", _meta: { api_key: apiKey } });
      } else if (stage === "auth") {
        if (msg.error) { console.error("devin acp 认证失败"); finish(1); return; }
        stage = "new";
        send("session/new", { cwd, mcpServers: [] });
      } else if (stage === "new") {
        sessionId = msg.result?.sessionId;
        if (!sessionId) { console.error("建会话失败"); finish(1); return; }
        stage = "mode";
        send("session/set_mode", { sessionId, modeId: "bypass" });
      } else if (stage === "mode") {
        // set_mode 失败也继续——权限请求兜底自动批准
        stage = "prompt";
        send("session/prompt", { sessionId, prompt: [{ type: "text", text: prompt }] });
      } else if (stage === "prompt") {
        if (msg.error) { console.error("出片会话失败"); finish(1); return; }
        console.log(`\n=== 出片会话结束（stopReason=${msg.result?.stopReason || "?"}）===`);
        finish(0);
      }
    }

    send("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "teach-video-window", version: "1.0.0" },
    });
  });
}

let code = 1;
console.log("=== 天津风出片窗口 ===");
console.log(`出片 CLI：${cli}`);
console.log(`任务提示词：${promptFile}`);
console.log(`工作目录：${cwd}`);
console.log("=== 出片会话开始（完成后最终回复里写成片路径和时长）===\n");

try {
  if (/\.cjs$/i.test(cli)) {
    // 旧 zcode.cjs 回退路径
    const run = spawnSync(process.execPath, [cli, "--prompt", readFileSync(promptFile, "utf8"), "--cwd", cwd, "--no-color"], { stdio: "inherit" });
    code = run.status ?? (run.error ? 1 : 0);
    if (run.error) console.error(`ZCode 启动失败：${run.error.message}`);
  } else {
    code = await runDevinAcp();
  }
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
