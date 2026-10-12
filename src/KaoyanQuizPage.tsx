import { useState, type CSSProperties } from "react";

type Choice = { key: string; text: string };
type Question = {
  stem: string;
  choices: Choice[] | null;
  answer: string;
  analysis: string;
  copyText: string;
};

export type KaoyanSubject = "math" | "english" | "mechanical";

export default function KaoyanQuizPage({ subject }: { subject: KaoyanSubject }) {
  const [question, setQuestion] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const SUBJECT_META: Record<KaoyanSubject, { accent: string; title: string }> = {
    math: { accent: "#2a7a5c", title: "考研数学一" },
    english: { accent: "#3a5a9a", title: "考研英语一" },
    mechanical: { accent: "#a05a2c", title: "考研机械设计基础" },
  };
  const { accent, title } = SUBJECT_META[subject];

  async function generate() {
    setBusy(true);
    setError("");
    setCopied(false);
    setShowAnalysis(false);
    try {
      const res = await fetch("/api/kaoyan/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; question?: Question };
      if (!res.ok || !data.ok || !data.question) {
        throw new Error(data.message || "出题失败");
      }
      setQuestion(data.question);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function copyQuestion() {
    if (!question) return;
    const text = question.copyText || question.stem;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "20px 16px 48px" }}>
      <h1 style={{ margin: "0 0 6px", fontSize: "1.35rem", color: accent }}>{title}</h1>
      <p style={{ margin: "0 0 16px", color: "#5c6b7a", fontSize: "0.85rem" }}>练习题，非历年真题。点一次出一道。</p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
        <button type="button" onClick={() => void generate()} disabled={busy} style={btn(accent, true)}>
          {busy ? "正在出题…" : "生成一题"}
        </button>
        <button type="button" onClick={() => void copyQuestion()} disabled={!question} style={btn(accent, false)}>
          {copied ? "已复制" : "复制题目"}
        </button>
        <button
          type="button"
          onClick={() => setShowAnalysis((v) => !v)}
          disabled={!question}
          style={btn(accent, false)}
        >
          {showAnalysis ? "收起解析" : "查看解析"}
        </button>
      </div>
      {error ? <p style={{ color: "#9b2c2c" }}>{error}</p> : null}
      {!question ? (
        <p style={{ color: "#5c6b7a", textAlign: "center", padding: "36px 0" }}>点击「生成一题」开始。</p>
      ) : (
        <div style={{ background: "#fff", border: "1px solid #d5ddd8", borderRadius: 14, padding: "20px 18px" }}>
          <div style={{ whiteSpace: "pre-wrap" }}>{question.stem}</div>
          {question.choices ? (
            <ol style={{ listStyle: "none", padding: 0, margin: "14px 0 0" }}>
              {question.choices.map((c) => (
                <li key={c.key} style={{ marginBottom: 8 }}>
                  {c.key}. {c.text}
                </li>
              ))}
            </ol>
          ) : null}
          {showAnalysis ? (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid #e4ebe6" }}>
              <div style={{ fontWeight: 650, marginBottom: 6 }}>答案 {question.answer}</div>
              <div style={{ whiteSpace: "pre-wrap" }}>{question.analysis}</div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function btn(accent: string, primary: boolean): CSSProperties {
  return {
    font: "inherit",
    fontSize: "0.95rem",
    borderRadius: 10,
    padding: "10px 16px",
    cursor: "pointer",
    border: primary ? "none" : `1px solid ${accent}`,
    background: primary ? accent : "#fff",
    color: primary ? "#fff" : accent,
  };
}
