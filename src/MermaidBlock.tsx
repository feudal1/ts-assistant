import { useEffect, useId, useRef, useState } from "react";
import type mermaidApi from "mermaid";

type MermaidBlockProps = {
  chart: string;
};

let mermaidLoader: Promise<typeof mermaidApi> | null = null;

function loadMermaid(): Promise<typeof mermaidApi> {
  if (!mermaidLoader) {
    mermaidLoader = import("mermaid").then((mod) => {
      const mermaid = mod.default;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "neutral",
        fontFamily: '"Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif',
      });
      return mermaid;
    });
  }
  return mermaidLoader;
}

export default function MermaidBlock({ chart }: MermaidBlockProps) {
  const reactId = useId().replace(/:/g, "");
  const renderSeq = useRef(0);
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const source = chart.trim();
    if (!source) {
      setSvg("");
      setError("");
      return;
    }
    let cancelled = false;
    const seq = ++renderSeq.current;
    void (async () => {
      try {
        const mermaid = await loadMermaid();
        const { svg: rendered } = await mermaid.render(`diary-mermaid-${reactId}-${seq}`, source);
        if (!cancelled) {
          setSvg(rendered);
          setError("");
        }
      } catch (err) {
        if (!cancelled) {
          setSvg("");
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chart, reactId]);

  if (error) {
    return (
      <figure className="markdown-mermaid markdown-mermaid--error">
        <figcaption>Mermaid 无法渲染，已显示源码</figcaption>
        <pre>
          <code>{chart.trim()}</code>
        </pre>
      </figure>
    );
  }

  if (!svg) {
    return <div className="markdown-mermaid markdown-mermaid--loading">流程图加载中…</div>;
  }

  return (
    <div
      className="markdown-mermaid"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
