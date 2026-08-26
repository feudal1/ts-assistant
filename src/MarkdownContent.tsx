import { Children, isValidElement, type ReactNode } from "react";
import type { AnchorHTMLAttributes, HTMLAttributes } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { openUrlInDefaultBrowser } from "./electronApi";
import MermaidBlock from "./MermaidBlock";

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

export default function MarkdownContent({ markdown, className }: MarkdownContentProps) {
  const rootClass = className ? `markdown-body ${className}` : "markdown-body";
  return (
    <div className={rootClass}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: MarkdownLink, pre: MarkdownPre }}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
