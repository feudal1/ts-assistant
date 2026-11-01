import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 股票页「经验记录」存储：买股票经验存在仓库 src/stock/experience.json（git 管理）。
 * 页面经 chat-proxy /api/stock-experience GET/PUT 读写；
 * ZCode 会话按 AGENTS.md 约定直接改同一份文件（用户说「记住股票经验」就加一条）。
 */

const FILE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "stock",
  "experience.json",
);

export function stockExperienceFilePath() {
  return FILE_PATH;
}

/** 宽进严出：读的时候原样透传（ZCode 手写也可能带额外字段），写的时候才收紧。 */
export async function readStockExperience() {
  try {
    const text = await fs.promises.readFile(FILE_PATH, "utf8");
    const parsed = JSON.parse(text);
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    return { ok: true, exists: true, path: FILE_PATH, items };
  } catch (err) {
    if (err && err.code === "ENOENT") return { ok: true, exists: false, path: FILE_PATH, items: [] };
    return { ok: false, reason: err instanceof Error ? err.message : String(err), path: FILE_PATH, items: [] };
  }
}

/** 整体覆盖保存。title/content 缺一不可；date 缺省留空由调用方决定；tags 非字符串元素丢弃。 */
export async function writeStockExperience(items) {
  if (!Array.isArray(items)) return { ok: false, reason: "items 必须是数组" };
  const normalized = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") return { ok: false, reason: "items 里出现了非对象条目" };
    const title = String(raw.title ?? "").trim();
    const content = String(raw.content ?? "").trim();
    if (!title || !content) return { ok: false, reason: "每条经验都要有 title 和 content" };
    const id = String(raw.id ?? "").trim();
    const date = String(raw.date ?? "").trim();
    const tags = Array.isArray(raw.tags)
      ? raw.tags.map((t) => String(t).trim()).filter(Boolean)
      : [];
    normalized.push({ id: id || `exp-${Date.now()}-${normalized.length}`, date, title, content, tags });
  }
  try {
    await fs.promises.writeFile(FILE_PATH, `${JSON.stringify({ items: normalized }, null, 2)}\n`, "utf8");
    return { ok: true, path: FILE_PATH, count: normalized.length };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
