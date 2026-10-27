import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 记忆代码库（ai-tools/memory）只读查看：/duihua 对话写成的 TypeScript 伪代码文档。 */

const MEMORY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "ai-tools", "memory");

function parseMeta(source) {
  const m = /@meta\s+(\{.*\})/.exec(String(source || ""));
  if (!m) return {};
  try {
    const meta = JSON.parse(m[1]);
    return meta && typeof meta === "object" ? meta : {};
  } catch {
    return {};
  }
}

export function getAiToolsMemoryDir() {
  return MEMORY_DIR;
}

export async function listAiToolsMemories() {
  try {
    const names = await fs.readdir(MEMORY_DIR);
    const items = [];
    for (const name of names) {
      if (!name.endsWith(".ts")) continue;
      const filePath = path.join(MEMORY_DIR, name);
      const [stat, source] = await Promise.all([fs.stat(filePath), fs.readFile(filePath, "utf8")]);
      const meta = parseMeta(source);
      items.push({
        fileName: name,
        title: String(meta.title || name.replace(/\.ts$/, "")),
        createdAt: String(meta.createdAt || ""),
        updatedAt: String(meta.updatedAt || ""),
        tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
        summary: String(meta.summary || "").slice(0, 160),
        bytes: stat.size,
        mtimeMs: stat.mtimeMs,
      });
    }
    items.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
    return items;
  } catch {
    return [];
  }
}

export async function readAiToolsMemory(name) {
  const safe = String(name || "").replace(/[\\/]/g, "");
  if (!safe.endsWith(".ts") || safe.includes("..")) return null;
  try {
    const source = await fs.readFile(path.join(MEMORY_DIR, safe), "utf8");
    return { source };
  } catch {
    return null;
  }
}
