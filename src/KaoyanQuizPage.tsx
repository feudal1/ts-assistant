import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import MathText from "./MathText";
import KaoyanScratchPaper from "./KaoyanScratchPaper";
import ModelPicker from "./ModelPicker";
import { requestRootTab } from "./rootTabs";

type Choice = { key: string; text: string };
export type Question = {
  /** 服务器缓存题 id（历史项自带；新生成的题取自 cache 响应） */
  id?: string;
  stem: string;
  choices: Choice[] | null;
  answer: string;
  analysis: string;
  copyText: string;
  /** 出题用的模型（ollama:xxx / 具体模型名），切换模型后便于核对 */
  model?: string;
  /** 出题难度（老缓存题可能没有） */
  difficulty?: string;
  /** 当天同科目的第几题（服务器落盘分配；老缓存题读历史时补算） */
  seq?: number;
  /** 出题查重结果（历史缓存题没有）：similarity=与近 30 天历史题的最高相似度 */
  dup?: { attempts: number; similarity: number; deduped?: boolean; stillSimilar?: boolean };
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
export type KaoyanDifficulty = "easy" | "medium" | "hard";

const DIFFICULTY_OPTIONS: { value: KaoyanDifficulty; label: string }[] = [
  { value: "easy", label: "简单" },
  { value: "medium", label: "中等" },
  { value: "hard", label: "困难" },
];
const DIFFICULTY_LABEL: Record<string, string> = {
  easy: "简单",
  medium: "中等",
  hard: "困难",
};

/** 出题页没开题时的共用草稿纸 id（服务器 drafts/shared.json，各科同一张） */
const SHARED_DRAFT_ID = "shared";

export default function KaoyanQuizPage({ subject, initialQuestion, onQuestionChange, generateRequest = 0 }: { subject: KaoyanSubject; initialQuestion?: Question | null; onQuestionChange?: (question: Question) => void; generateRequest?: number }) {
  const [question, setQuestion] = useState<Question | null>(initialQuestion || null);
  const [busy, setBusy] = useState(false);
  const generating = useRef(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [difficulty, setDifficulty] = useState<KaoyanDifficulty>("easy");
  const SUBJECT_META: Record<KaoyanSubject, { accent: string; title: string }> = {
    math: { accent: "#2a7a5c", title: "考研数学一" },
    english: { accent: "#3a5a9a", title: "考研英语一" },
    mechanical: { accent: "#a05a2c", title: "考研机械设计基础" },
  };
  const { accent, title } = SUBJECT_META[subject];
  useEffect(() => { if (initialQuestion) setQuestion(initialQuestion); }, [initialQuestion]);
  useEffect(() => { if (question) onQuestionChange?.(question); }, [question, onQuestionChange]);
  useEffect(() => { if (generateRequest) void generate(); }, [generateRequest]);

  async function generate() {
    if (generating.current) return;
    generating.current = true;
    setBusy(true);
    setError("");
    setCopied(false);
    setShowAnalysis(false);
    try {
      const res = await fetch("/api/kaoyan/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, difficulty }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        question?: Question;
        cache?: { error?: string; id?: string; seq?: number };
      };
      if (!res.ok || !data.ok || !data.question) {
        throw new Error(data.message || "出题失败");
      }
      const qid = data.cache?.id || `local_${Date.now().toString(36)}`;
      setQuestion({ ...data.question, id: qid, seq: data.cache?.seq });
      if (data.cache?.error) setError(`题目已生成，但缓存落盘失败：${data.cache.error}`);
      if (history != null) void loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      generating.current = false;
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

  // 进页面自动加载历史列表，不用手动点开
  useEffect(() => {
    setHistory([]);
    void loadHistory();
  }, [loadHistory]);

  const historyGroups = useMemo(() => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const groups: { label: string; items: HistoryItem[] }[] = [];
    for (const h of history ?? []) {
      const label = h.date === today ? "今天" : h.date.slice(5).replace("-", "/");
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(h);
      else groups.push({ label, items: [h] });
    }
    return groups;
  }, [history]);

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
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: "0.85rem", color: "#5c6b7a" }}>难度</span>
          <div style={{ display: "inline-flex", border: `1px solid ${accent}`, borderRadius: 10, overflow: "hidden" }}>
            {DIFFICULTY_OPTIONS.map((d) => (
              <button
                key={d.value}
                type="button"
                onClick={() => setDifficulty(d.value)}
                disabled={busy}
                style={{
                  font: "inherit",
                  fontSize: "0.85rem",
                  padding: "9px 14px",
                  cursor: "pointer",
                  border: "none",
                  background: difficulty === d.value ? accent : "#fff",
                  color: difficulty === d.value ? "#fff" : accent,
                }}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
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
          onClick={() => setDraftOpen(true)}
          style={btn(accent, false)}
          title="打开了题目就是这道题的草稿纸；没打开题目则是一张共用草稿纸，内容自动保存到服务器"
        >
          草稿纸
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
        <button
          type="button"
          onClick={() => requestRootTab("modelSettings")}
          style={btn(accent, false)}
          title="打开模型设置页，配置出题模型与 API"
        >
          模型设置
        </button>
        <ModelPicker page="quiz" style={{ marginLeft: "auto" }} />
      </div>
      {error ? <p style={{ color: "#9b2c2c" }}>{error}</p> : null}
      {question?.dup?.stillSimilar ? (
        <p style={{ color: "#8a6d1e", margin: "0 0 10px", fontSize: "0.85rem" }}>
          注意：本题与近 30 天历史题相似度 {Math.round((question.dup.similarity || 0) * 100)}%，已是重出多次后最不重复的一题。
        </p>
      ) : question?.dup?.deduped ? (
        <p style={{ color: "#5c6b7a", margin: "0 0 10px", fontSize: "0.85rem" }}>
          首次生成的题与历史重复，已自动重出。
        </p>
      ) : null}
      {!question ? (
        <p style={{ color: "#5c6b7a", textAlign: "center", padding: "36px 0" }}>点击「生成一题」开始。</p>
      ) : (
        <div style={{ background: "#fff", border: "1px solid #d5ddd8", borderRadius: 14, padding: "20px 18px" }}>
          {question.seq != null || question.difficulty || question.model ? (
            <div style={{ font: "0.72rem/1 system-ui,sans-serif", color: "#8a94a4", marginBottom: 10 }}>
              {question.seq != null ? `第 ${question.seq} 题` : ""}
              {question.seq != null && (question.difficulty || question.model) ? " · " : ""}
              {question.difficulty ? `难度：${DIFFICULTY_LABEL[question.difficulty] ?? question.difficulty}` : ""}
              {question.difficulty && question.model ? " · " : ""}
              {question.model ? `出题模型：${question.model}` : ""}
            </div>
          ) : null}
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
            历史记录 · 近 30 天 {history.length} 题{historyBusy ? "（加载中…）" : "（点题回看）"}
          </div>
          {history.length === 0 && !historyBusy ? (
            <p style={{ color: "#5c6b7a", fontSize: "0.85rem" }}>最近 30 天没有缓存题。</p>
          ) : (
            historyGroups.map((g) => (
              <div key={g.label} style={{ marginBottom: 10 }}>
                <div
                  style={{
                    font: "600 0.75rem/1 system-ui,sans-serif",
                    color: "#8a94a4",
                    margin: "8px 0 6px",
                    letterSpacing: "0.04em",
                  }}
                >
                  {g.label}
                </div>
                <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
                  {g.items.map((h) => (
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
                        <span style={{ color: "#8a94a4", marginRight: 8 }}>
                          {typeof h.seq === "number" ? `第${h.seq}题 ` : ""}
                          {historyTime(h.generatedAt)}
                        </span>
                        {cleanSnippet(h.stem).slice(0, 60)}
                        {cleanSnippet(h.stem).length > 60 ? "…" : ""}
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            ))
          )}
        </div>
      ) : null}
      {draftOpen ? (
        question?.id ? (
          <KaoyanScratchPaper
            key={question.id}
            questionId={question.id}
            subject={subject}
            question={question}
            onClose={() => setDraftOpen(false)}
          />
        ) : (
          /* 没打开题目：开共用草稿纸（数学/英语/机械共用一张） */
          <KaoyanScratchPaper
            key={SHARED_DRAFT_ID}
            questionId={SHARED_DRAFT_ID}
            subject={subject}
            question={null}
            onClose={() => setDraftOpen(false)}
          />
        )
      ) : null}
    </div>
  );
}

/** 列表摘要用：剥掉 LaTeX 定界符、环境名和命令，留纯文本 */
function cleanSnippet(s: string): string {
  return String(s ?? "")
    .replace(/\\begin\{[^}]*\}|\\end\{[^}]*\}/g, " ")
    .replace(/\\\\/g, " ")
    .replace(/\\\[|\\\]|\$\$?/g, " ")
    .replace(/\\[a-zA-Z]+\*?/g, " ")
    .replace(/\\[(),]/g, " ")
    .replace(/[{}&^_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function historyTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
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
