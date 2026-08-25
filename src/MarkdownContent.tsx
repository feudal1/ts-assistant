import type { AnchorHTMLAttributes } from "react";
import ReactMarkdown from "react-markdown";
import { openUrlInDefaultBrowser } from "./electronApi";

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

export default function MarkdownContent({ markdown, className }: MarkdownContentProps) {
  const rootClass = className ? `markdown-body ${className}` : "markdown-body";
  return (
    <div className={rootClass}>
      <ReactMarkdown components={{ a: MarkdownLink }}>{markdown}</ReactMarkdown>
    </div>
  );
}
