/**
 * 修模型吐坏的 LaTeX 定界符。服务端同款实现见 server/mathRepair.mjs（含规则注释，
 * 用例 tests/kaoyan-math-repair.test.mjs）；这边没有跑测试的基建，改逻辑两边要同步。
 * 放在 MathText 入口兜底：老数据（落盘时还没修）和批改返回的文本也一并救回来。
 */
export function repairMathDelims(raw: string | null | undefined): string {
  // 救旧版 parseLoose 吃坏的题：裸 LaTeX 的 \b \f 曾被当合法 JSON 转义解析成
  // 退格/换页控制字符（\bigg→退格+igg、\frac→换页+rac）。这俩控制字符在题面里
  // 不可能合法出现，还原成 LaTeX 命令开头；\n \r \t 有正常用途不还原。
  const text = String(raw ?? "").replace(/\x08/g, "\\b").replace(/\x0c/g, "\\f");
  const n = text.length;
  let out = "";
  let i = 0;
  const parenBalance = (s: string): number => {
    let b = 0;
    for (const ch of s) {
      if (ch === "(") b++;
      else if (ch === ")") b--;
    }
    return b;
  };
  while (i < n) {
    if (text[i] === "\\" && text[i + 1] === "\\") {
      out += "\\\\";
      i += 2;
      continue;
    }
    if (text.startsWith("\\(", i)) {
      let inner = "";
      let j = i + 2;
      let closed = false;
      let droppedNested = false;
      let dollarClose = false;
      while (j < n) {
        if (text[j] === "\\" && text[j + 1] === "\\") {
          inner += "\\\\";
          j += 2;
          continue;
        }
        if (text.startsWith("\\)", j)) {
          closed = true;
          j += 2;
          break;
        }
        if (text.startsWith("\\(", j)) {
          droppedNested = true;
          j += 2;
          continue;
        }
        // 开段内出现 $（含 \$）：当收尾 \) 用，就地闭合，其后内容留在公式外继续扫描
        if (text[j] === "$") {
          dollarClose = true;
          j += 1;
          break;
        }
        inner += text[j];
        j += 1;
      }
      if (dollarClose) {
        // \$ 连同前面的单个转义反斜杠一起去掉
        const end = inner.endsWith("\\") && !inner.endsWith("\\\\") ? inner.length - 1 : inner.length;
        out += "\\(" + inner.slice(0, end) + "\\)";
        i = j;
        continue;
      }
      if (!closed) {
        out += "\\(";
        i += 2;
        continue;
      }
      const bal = parenBalance(inner);
      if (bal === 1 && text[j] === ")") {
        inner += ")";
        j += 1;
      } else if (bal === -1 && text[j] === "(") {
        inner += "(";
        j += 1;
      } else if (bal === 0 && droppedNested && text[j] === ")") {
        j += 1;
      }
      out += "\\(" + inner + "\\)";
      i = j;
      continue;
    }
    if (text.startsWith("\\)", i)) {
      i += 2;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}
