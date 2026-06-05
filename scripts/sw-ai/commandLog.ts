import fs from "node:fs";
import path from "node:path";
import { localMyCDir } from "./paths.js";

const LogFileName = "command-executions.jsonl";

export function getCommandLogDirectory(): string {
  return localMyCDir("command_logs");
}

export function getRecentLogLines(maxLines: number): string {
  const file = path.join(getCommandLogDirectory(), LogFileName);
  if (!fs.existsSync(file)) return "(暂无日志)";
  const allLines = fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((x) => x.trim());
  if (allLines.length === 0) return "(暂无日志)";
  const take = Math.min(Math.max(maxLines, 1), allLines.length);
  return allLines.slice(allLines.length - take).join("\n");
}
