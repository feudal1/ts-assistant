import fs from "node:fs";
import path from "node:path";
import { getMyDataRoot } from "./sw-ai/runLog.js";

/**
 * AI 记忆库：AI（ZCode 会话）把值得跨会话长期记住的事实（用户偏好、环境、踩坑结论等）
 * 落成 JSONL，一行一条。Electron「AI 记忆库」页读取展示（自动刷新），用户也可在页面增删改。
 *
 * 用法（在 my_typescript 下）：
 *   npx tsx scripts/ai-memory.ts add "标题" "内容" [--tags 关键词1,关键词2] [--source ai|user]
 *   npx tsx scripts/ai-memory.ts list            全量（新→旧）
 *   npx tsx scripts/ai-memory.ts find 关键词      按标题/内容/标签筛选
 *   npx tsx scripts/ai-memory.ts delete <id>     删除（id 可只写前缀，唯一即可）
 */

export type MemoryEntry = {
  id: string;
  ts: number;
  source: "ai" | "user";
  title: string;
  content: string;
  tags: string[];
};

export function getMemoryDirectory(): string {
  return path.join(getMyDataRoot(), "ai_memory");
}

export function getMemoryFile(): string {
  return path.join(getMemoryDirectory(), "memories.jsonl");
}

/** 读全部记忆（坏行跳过），按时间旧→新返回（与文件行序一致） */
export function readMemories(): MemoryEntry[] {
  const file = getMemoryFile();
  if (!fs.existsSync(file)) return [];
  const entries: MemoryEntry[] = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const raw = JSON.parse(t) as Partial<MemoryEntry>;
      if (typeof raw.content === "string" && raw.content.trim()) {
        entries.push({
          id: typeof raw.id === "string" && raw.id ? raw.id : `legacy-${raw.ts ?? 0}`,
          ts: typeof raw.ts === "number" ? raw.ts : 0,
          source: raw.source === "user" ? "user" : "ai",
          title: typeof raw.title === "string" ? raw.title : "",
          content: raw.content,
          tags: Array.isArray(raw.tags) ? raw.tags.filter((x): x is string => typeof x === "string") : [],
        });
      }
    } catch {
      // 坏行跳过
    }
  }
  return entries;
}

export function appendMemory(entry: MemoryEntry): void {
  fs.mkdirSync(getMemoryDirectory(), { recursive: true });
  const file = getMemoryFile();
  const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const line = JSON.stringify(entry);
  fs.writeFileSync(file, old && !old.endsWith("\n") ? `${old}\n${line}\n` : `${old}${line}\n`, "utf8");
}

/** 整文件重写（编辑/删除用）；保持时间旧→新行序 */
function rewriteMemories(entries: MemoryEntry[]): void {
  fs.mkdirSync(getMemoryDirectory(), { recursive: true });
  const sorted = [...entries].sort((a, b) => a.ts - b.ts);
  fs.writeFileSync(getMemoryFile(), sorted.map((e) => JSON.stringify(e)).join("\n") + (sorted.length ? "\n" : ""), "utf8");
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function printEntry(entry: MemoryEntry, index: number): void {
  const tags = entry.tags.length ? ` [${entry.tags.join(",")}]` : "";
  const title = entry.title ? `\n    ${entry.title}` : "";
  console.log(`[${index}] ${fmtTime(entry.ts)}  ${entry.id}  (${entry.source})${tags}${title}\n    ${entry.content}`);
}

function matches(entry: MemoryEntry, kw: string): boolean {
  const hay = `${entry.title} ${entry.content} ${entry.tags.join(" ")}`.toLowerCase();
  return hay.includes(kw.toLowerCase());
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function usage(): never {
  console.log(
    [
      "用法：",
      '  npx tsx scripts/ai-memory.ts add "标题" "内容" [--tags 关键词1,关键词2] [--source ai|user]',
      "  npx tsx scripts/ai-memory.ts list",
      "  npx tsx scripts/ai-memory.ts find 关键词",
      "  npx tsx scripts/ai-memory.ts delete <id>",
      "",
      `存储：${getMemoryFile()}`,
    ].join("\n"),
  );
  process.exit(1);
}

function main(): void {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "add") {
    const [title, content] = rest;
    if (!content?.trim()) usage();
    let tags: string[] = [];
    let source: "ai" | "user" = "ai";
    for (let i = 2; i < rest.length; i++) {
      if (rest[i] === "--tags") tags = (rest[i + 1] ?? "").split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      if (rest[i] === "--source") source = rest[i + 1] === "user" ? "user" : "ai";
    }
    const entry: MemoryEntry = { id: newId(), ts: Date.now(), source, title: title?.trim() ?? "", content: content.trim(), tags };
    appendMemory(entry);
    console.log(`已记下（${entry.id}）：${entry.title || entry.content.slice(0, 50)}`);
    return;
  }
  if (cmd === "list" || cmd === "find") {
    const kw = rest[0]?.trim() ?? "";
    const all = readMemories();
    const hit = kw ? all.filter((e) => matches(e, kw)) : all;
    const shown = [...hit].reverse().slice(0, 100);
    if (shown.length === 0) {
      console.log(kw ? `没有匹配「${kw}」的记忆（共 ${all.length} 条）。` : `记忆库还是空的（${getMemoryFile()}）。`);
      return;
    }
    for (let i = 0; i < shown.length; i++) printEntry(shown[i], i + 1);
    console.log(`--- 共 ${hit.length} 条${kw ? `匹配「${kw}」` : ""}${hit.length > 100 ? "，只显示最近 100 条" : ""} ---`);
    return;
  }
  if (cmd === "delete") {
    const idPrefix = rest[0]?.trim() ?? "";
    if (!idPrefix) usage();
    const all = readMemories();
    const hit = all.filter((e) => e.id.startsWith(idPrefix));
    if (hit.length === 0) {
      console.log(`找不到 id 前缀 ${idPrefix} 的记忆。`);
      process.exit(1);
    }
    if (hit.length > 1) {
      for (let i = 0; i < hit.length; i++) printEntry(hit[i], i + 1);
      console.log("前缀不唯一，请用完整 id。");
      process.exit(1);
    }
    rewriteMemories(all.filter((e) => e.id !== hit[0].id));
    console.log(`已删除：${hit[0].title || hit[0].content.slice(0, 50)}`);
    return;
  }
  usage();
}

main();
