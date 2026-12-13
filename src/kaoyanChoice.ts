/** 选择题选项判定（纯本地，不调 AI）：
 *  从参考答案里抠出正确选项字母，给草稿纸的 A/B/C/D 按钮判对错用。 */

export type ChoiceLike = { key: string; text?: string | null };

/**
 * 从参考答案里判出正确选项字母（A/B/C/D）。
 * 支持「A」「（B）」「答案：C」「选 D」「A. xxx」，答案直接贴了某选项原文时按文本反查。
 * 判不出来返回 null（这时只显示用户选了什么，不判对错）。
 */
export function resolveChoiceKey(
  answer: string,
  choices?: ChoiceLike[] | null,
): string | null {
  const list = (choices ?? []).filter((c) => c && String(c.key ?? "").trim());
  if (!list.length) return null;
  const text = String(answer ?? "").trim();
  if (!text) return null;
  const keys = new Set(list.map((c) => c.key.trim().toUpperCase()));

  // 去掉括号等包裹后从开头找字母；也接受「答案：C」「选 D」这类前缀写法
  const stripped = text.replace(/[（）()【】\[\]「」{}]/g, " ").trim();
  const head =
    /^(?:参考答案|正确答案|答案|正确选项|应选|选)\s*[:：]?\s*([A-D])(?![A-Za-z])/i.exec(stripped) ??
    /^([A-D])(?![A-Za-z])/i.exec(stripped);
  if (head) {
    const k = head[1].toUpperCase();
    if (keys.has(k)) return k;
  }

  // 答案里没有字母：按选项原文反查（忽略空白和标点）
  const norm = (s: string) => s.replace(/[\s，,。；;：:、]/g, "").toLowerCase();
  const ansNorm = norm(text);
  if (!ansNorm) return null;
  for (const c of list) {
    const t = norm(c.text ?? "");
    if (t && (ansNorm === t || (t.length >= 4 && ansNorm.includes(t)))) return c.key.trim().toUpperCase();
  }
  return null;
}
