import { app } from "electron";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 主进程启动打点。每个关键节点调 markStartup：
 * - console 带 [startup-timing] 前缀 → 经 stdio 链落到 dev-stdout.log，t.ps1 轮询
 *   "main:bar-visible" 判断任务栏已可见，并在汇总里回收这些行；
 * - 同时追加写 userData/startup-timing.log 留档（「启动耗时」排查用）。
 * 计时起点 = electron 主进程启动（performance.timeOrigin），与 t.ps1 的秒表互相独立。
 */
const T0 = performance.timeOrigin;

export function startupSeconds(): number {
  return (Date.now() - T0) / 1000;
}

export function startupTimingLogFile(): string {
  return path.join(app.getPath("userData"), "startup-timing.log");
}

export function markStartup(step: string, detail = ""): void {
  const t = startupSeconds();
  console.log(`[startup-timing] main:${step} +${t.toFixed(2)}s${detail ? ` ${detail}` : ""}`);
  try {
    const file = startupTimingLogFile();
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${new Date().toISOString()} main:${step} +${t.toFixed(2)}s${detail ? ` ${detail}` : ""}\n`);
  } catch {
    // 留档失败不影响启动
  }
}

/** 渲染进程 [render-timing] console 行照抄进留档文件（dev-stdout 里没有渲染端输出）。 */
export function appendRendererTiming(message: string): void {
  try {
    appendFileSync(startupTimingLogFile(), `${new Date().toISOString()} ${message.trim()}\n`);
  } catch {
    // 忽略
  }
}
