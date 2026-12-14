// 任务栏铃铛队列（相关文档/设计笔记/taskbar-notify.json）的解析。
// 2026-12-14 踩坑：文件被写坏成「完整 JSON + 一段旧内容残留」后 JSON.parse 直接抛，
// 所有投递（待做任务/邮件/B站/手机转发）全哑；这里容错取第一段完整 JSON。

/** 解析铃铛队列文本 → [{id,ts,text,...}]；坏文件取第一段完整 JSON，实在解析不出返回 []。 */
export function parseTaskbarNoticesText(raw) {
  if (!raw) return [];
  const pick = (text) => {
    try {
      const o = JSON.parse(text);
      return Array.isArray(o?.items)
        ? o.items.filter((i) => i && typeof i.text === "string")
        : [];
    } catch {
      return null;
    }
  };
  const direct = pick(raw);
  if (direct !== null) return direct;
  const start = raw.indexOf("{");
  if (start < 0) return [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        const got = pick(raw.slice(start, i + 1));
        return got !== null ? got : [];
      }
    }
  }
  return [];
}
