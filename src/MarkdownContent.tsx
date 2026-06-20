import ReactMarkdown from "react-markdown";

type MarkdownContentProps = {
  markdown: string;
  className?: string;
};

export default function MarkdownContent({ markdown, className }: MarkdownContentProps) {
  const rootClass = className ? `markdown-body ${className}` : "markdown-body";
  return (
    <div className={rootClass}>
      <ReactMarkdown>{markdown}</ReactMarkdown>
    </div>
  );
}
