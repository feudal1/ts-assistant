import { useCallback, useState, type CSSProperties } from "react";
import MathText from "./MathText";

type Choice = { key: string; text: string };
type Question = {
  stem: string;
  choices: Choice[] | null;
  answer: string;
  analysis: string;
  copyText: string;
};

/** 后端 my_data/kaoyan_quiz 落盘的缓存题（/api/kaoyan/history 返回项） */
type HistoryItem = Question & {
  id: string;
  date: string;
  generatedAt: string;
  subject: string;
  model?: string;
};

export type KaoyanSubject = "math" | "english" | "mechanical";

export default function KaoyanQuizPage({ subject }: { subject: KaoyanSubject }) {
  const [question, setQuestion] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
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
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        question?: Question;
        cache?: { error?: string };
      };
      if (!res.ok || !data.ok || !data.question) {
        throw new Error(data.message || "出题失败");
      }
      setQuestion(data.question);
      if (data.cache?.error) setError(`题目已生成，但缓存落盘失败：${data.cache.error}`);
      if (history != null) void loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const loadHistory = useCallback(async () => {
    setHistoryBusy(true);
    try {
      const res = await fetch(`/api/kaoyan/history?subject=${subject}&days=30&limit=50`);
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        questions?: HistoryItem[];
      };
      if (!res.ok || !data.ok) throw new Error(data.message || "读历史失败");
      setHistory(data.questions ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setHistoryBusy(false);
    }
  }, [subject]);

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
      <p style={{ margin: "0 0 16px", color: "#5c6b7a", fontSize: "0.85rem" }}>
        练习题，非历年真题。点一次出一道，生成的题会缓存到服务器留档。
      </p>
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
        <button
          type="button"
          onClick={() => {
            if (history == null) void loadHistory();
            else setHistory(null);
          }}
          style={btn(accent, false)}
        >
          {history == null ? "历史记录" : "收起历史"}
        </button>
        {history != null ? (
          <button type="button" onClick={() => void loadHistory()} disabled={historyBusy} style={btn(accent, false)}>
            {historyBusy ? "加载中…" : "刷新"}
          </button>
        ) : null}
      </div>
      {error ? <p style={{ color: "#9b2c2c" }}>{error}</p> : null}
      {!question ? (
        <p style={{ color: "#5c6b7a", textAlign: "center", padding: "36px 0" }}>点击「生成一题」开始。</p>
      ) : (
        <div style={{ background: "#fff", border: "1px solid #d5ddd8", borderRadius: 14, padding: "20px 18px" }}>
          <div style={{ whiteSpace: "pre-wrap" }}>
            <MathText text={question.stem} />
          </div>
          {question.choices ? (
            <ol style={{ listStyle: "none", padding: 0, margin: "14px 0 0" }}>
              {question.choices.map((c) => (
                <li key={c.key} style={{ marginBottom: 8 }}>
                  {c.key}. <MathText text={c.text} />
                </li>
              ))}
            </ol>
          ) : null}
          {showAnalysis ? (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid #e4ebe6" }}>
              <div style={{ fontWeight: 650, marginBottom: 6 }}>
                答案 <MathText text={question.answer} />
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>
                <MathText text={question.analysis} />
              </div>
            </div>
          ) : null}
        </div>
      )}
      {history != null ? (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>
            最近缓存 {history.length} 题（点题名回看）
          </div>
          {history.length === 0 ? (
            <p style={{ color: "#5c6b7a", fontSize: "0.85rem" }}>最近 30 天没有缓存题。</p>
          ) : (
            <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {history.map((h) => (
                <li key={h.id} style={{ marginBottom: 6 }}>
                  <button
                    type="button"
                    onClick={() => {
                      setQuestion(h);
                      setShowAnalysis(false);
                      setCopied(false);
                    }}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      font: "0.85rem/1.5 system-ui,sans-serif",
                      color: "#2f3a4a",
                      background: "#fff",
                      border: "1px solid #d5ddd8",
                      borderRadius: 8,
                      padding: "8px 10px",
                      cursor: "pointer",
                    }}
                  >
                    <span style={{ color: "#8a94a4", flexShrink: 0, marginRight: 8 }}>
                      {historyTime(h.generatedAt)}
                    </span>
                    {h.stem.replace(/\\[()\[\]]|\$+/g, " ").replace(/\s+/g, " ").slice(0, 60)}
                    {h.stem.length > 60 ? "…" : ""}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : null}
    </div>
  );
}

function historyTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${m}-${day} ${hh}:${mm}`;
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
