import katex from "katex";
import { MATH_FORMULA_SECTIONS } from "../src/kaoyanFormulaMath";
import { MECHANICAL_FORMULA_SECTIONS } from "../src/kaoyanFormulaMechanical";
import { countFormulaItems, type KaoyanFormulaSection } from "../src/kaoyanFormulaData";

let failed = 0;
let total = 0;

function checkBook(name: string, sections: readonly KaoyanFormulaSection[]): void {
  for (const sec of sections) {
    for (const it of sec.items) {
      total += 1;
      try {
        katex.renderToString(it.formula, { displayMode: true, throwOnError: true, strict: false });
      } catch (e) {
        failed += 1;
        console.error(`[${name}] ${sec.title} / ${it.title}`);
        console.error(e instanceof Error ? e.message : String(e));
      }
      const note = it.note ?? "";
      if (/[\u0000-\u0008\u000b\u000e-\u001f]/.test(note)) {
        failed += 1;
        console.error(`[${name}] ${sec.title} / ${it.title}: 注释含未转义控制字符，检查反斜杠`);
      }
      for (const m of note.matchAll(/\\\(([\s\S]*?)\\\)/g)) {
        try {
          katex.renderToString(m[1], { displayMode: false, throwOnError: true, strict: false });
        } catch (e) {
          failed += 1;
          console.error(`[${name}] ${sec.title} / ${it.title}: 注释行内公式失败`);
          console.error(e instanceof Error ? e.message : String(e));
        }
      }
    }
  }
  console.log(`${name}: ${countFormulaItems(sections)} 条`);
}

checkBook("math", MATH_FORMULA_SECTIONS);
checkBook("mechanical", MECHANICAL_FORMULA_SECTIONS);
console.log(`total: ${total} 条，KaTeX 失败 ${failed} 条`);
if (failed) process.exit(1);
