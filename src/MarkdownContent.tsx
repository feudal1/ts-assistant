import { Children, isValidElement, type ReactNode } from "react";
import type { AnchorHTMLAttributes, HTMLAttributes } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { openUrlInDefaultBrowser } from "./electronApi";
import MermaidBlock from "./MermaidBlock";
import { repairMathDelims } from "./mathRepair";

type MarkdownContentProps = {
  markdown: string;
  className?: string;
};

function MarkdownLink({
  href,
  children,
  node: _node,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) {
  void _node;
  return (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (!href) {
          return;
        }
        event.preventDefault();
        openUrlInDefaultBrowser(href);
      }}
    >
      {children}
    </a>
  );
}

function isMermaidPre(children: ReactNode): string | null {
  const child = Children.toArray(children)[0];
  if (!isValidElement(child)) {
    return null;
  }
  const className = (child.props as { className?: string }).className ?? "";
  if (!/\blanguage-mermaid\b/.test(className)) {
    return null;
  }
  const text = (child.props as { children?: ReactNode }).children;
  return String(text ?? "").replace(/\n$/, "");
}

function MarkdownPre({
  children,
  node: _node,
  ...props
}: HTMLAttributes<HTMLPreElement> & { node?: unknown }) {
  void _node;
  const mermaid = isMermaidPre(children);
  if (mermaid != null) {
    return <MermaidBlock chart={mermaid} />;
  }
  return <pre {...props}>{children}</pre>;
}

/** remark-math 要求块级 $$ 前后有空行并独占行 */
function stabilizeDollarDisplayMath(markdown: string): string {
  const chunks = markdown.split(/(```[\s\S]*?```)/g);
  return chunks
    .map((chunk) => {
      if (chunk.startsWith("```")) return chunk;
      return chunk.replace(/\$\$([\s\S]*?)\$\$/g, (_m, body) => `\n\n$$\n${String(body).trim()}\n$$\n\n`);
    })
    .join("");
}

/** 把 \(...\)、\[...\] 转为 remark-math 认的 $ / $$（跳过围栏代码块） */
function normalizeLatexDelimiters(markdown: string): string {
  const fixed = repairMathDelims(markdown);
  const chunks = fixed.split(/(```[\s\S]*?```)/g);
  return chunks
    .map((chunk) => {
      if (chunk.startsWith("```")) return chunk;
      return chunk
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, body) => `\n\n$$\n${String(body).trim()}\n$$\n\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, body) => `$${String(body).trim()}$`);
    })
    .join("");
}

function prepareMathMarkdown(markdown: string): string {
  return stabilizeDollarDisplayMath(normalizeLatexDelimiters(markdown));
}

export default function MarkdownContent({ markdown, className }: MarkdownContentProps) {
  const rootClass = className ? `markdown-body ${className}` : "markdown-body";
  const source = prepareMathMarkdown(markdown);
  return (
    <div className={rootClass}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{ a: MarkdownLink, pre: MarkdownPre }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
