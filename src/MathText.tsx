import { useMemo } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { repairMathDelims } from "./mathRepair";

/**
 * 把带 LaTeX 定界符的文本渲染成公式：
 * 行内 \(...\)、$...$；独立行 \[...\]、$$...$$。
 * 渲染失败（throwOnError:false）时 KaTeX 原样红字显示，不影响其余内容。
 * 渲染前先过 repairMathDelims，修模型吐坏的定界符。
 */
const MATH_RE = /\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+?)\$/g;

type Part = { kind: "text" | "inline" | "block"; s: string };

function splitParts(raw: string): Part[] {
  const text = String(raw ?? "");
  const out: Part[] = [];
  let last = 0;
  for (const m of text.matchAll(MATH_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ kind: "text", s: text.slice(last, idx) });
    const math = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
    out.push({ kind: m[1] != null || m[3] != null ? "block" : "inline", s: math });
    last = idx + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", s: text.slice(last) });
  return out;
}

export default function MathText({ text }: { text: string }) {
  const parts = useMemo(() => splitParts(repairMathDelims(text)), [text]);
  return (
    <>
      {parts.map((p, i) =>
        p.kind === "text" ? (
          <span key={i}>{p.s}</span>
        ) : (
          <span
            key={i}
            style={p.kind === "block" ? { display: "block", margin: "6px 0", textAlign: "center" } : undefined}
            dangerouslySetInnerHTML={{
              __html: katex.renderToString(p.s, {
                displayMode: p.kind === "block",
                throwOnError: false,
                strict: false,
              }),
            }}
          />
        ),
      )}
    </>
  );
}
