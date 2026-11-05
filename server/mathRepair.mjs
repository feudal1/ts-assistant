/**
 * 修模型吐坏的 LaTeX 定界符（出题、批改共用）。模型偶尔会把定界符写进公式内部，
 * 实际样例（2026-11-03）：\(X\sim N(2,4\()\)) —— 想写 \(X\sim N(2,4)\)，却在
 * N(2,4) 收尾的 ) 前插了个 \(、收尾又多带一个 )，KaTeX 红字报错、孤儿括号漏成裸文本。
 * 规则：
 * - 数学段内嵌套的 \( 直接丢（真定界符不会嵌套）；第一个 \) 即视为闭合；
 * - 闭合时段内圆括号恰好差一个、段后又紧跟另一个，吸收进段里（\(f(x\)) → \(f(x)\)）；
 * - 丢弃过嵌套 \( 的段，闭合后紧跟的 ) 一并丢（本次样例：嵌套垃圾总伴一个冗余括号）；
 * - 没有开段的孤儿 \) 丢掉；开段内一遇到 $（含 \$）就地换成 \) 闭合——提示词禁 $，
 *   段内 $ 只能是想写的收尾定界符（2026-11-03 实样
 *   \(\displaystyle\int_1^{e}\frac{\ln x}{x}\,\mathrm{d}x=\$（　）），其后内容留在公式外
 *   继续正常扫描；完全缺闭合（无 $ 可借）的 \( 才按普通文本放行，免得吞掉后面全部内容；
 * - LaTeX 的 \\ 是转义反斜杠/换行（pmatrix 换行等），不作定界符起点，原样保留。
 * - 控制字符还原（2026-11-05）：旧版 parseLoose 曾把裸 LaTeX 的 \b \f 当合法 JSON
 *   转义解析成退格/换页控制字符（\bigg→退格+igg、\frac{1}{2}→换页+rac），这俩控制
 *   字符在题面里不可能合法出现，读出来先还原成 LaTeX 命令开头；\n \r \t 有正常用途
 *   （换行、制表）不还原，坏掉的旧题干只能靠重新生成。
 * 渲染端 src/mathRepair.ts 是同一算法的 TS 副本，改逻辑两边要同步
 * （用例见 tests/kaoyan-math-repair.test.mjs）。
 */
export function repairMathDelims(raw) {
  const text = String(raw ?? "").replace(/\x08/g, "\\b").replace(/\x0c/g, "\\f");
  const n = text.length;
  let out = "";
  let i = 0;
  const parenBalance = (s) => {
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
        // 嵌套 \(：丢弃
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
    // 孤儿 \)（前面没有开段）：丢弃
    if (text.startsWith("\\)", i)) {
      i += 2;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}
