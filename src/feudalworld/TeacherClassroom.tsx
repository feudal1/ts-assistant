import { useCallback, useEffect, useRef, useState } from "react";
import KaoyanQuizPage, { type KaoyanSubject, type Question } from "../KaoyanQuizPage";
import MathText from "../MathText";

export type TeacherTask = { id: number; skill: string };
type Study = { today: string; totalQuestions: number; daily: { date: string; generated: number; attempted: number; reviewed: number; accepted: number }[]; note: string };
type VideoJob = { id: string; questionId: string; title: string; status: string; mediaUrl?: string; error?: string };
async function readResponse(response: Response) { const data = await response.json(); if (!response.ok || data.ok === false) throw new Error(data.message || `HTTP ${response.status}`); return data; }

export default function TeacherClassroom({ task, onQuestionContext }: { task: TeacherTask; onQuestionContext: (context: { questionId: string; subject: string } | null) => void }) {
  const [subject, setSubject] = useState<KaoyanSubject>("math");
  const [question, setQuestion] = useState<Question | null>(null);
  const [study, setStudy] = useState<Study | null>(null);
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [generateRequest, setGenerateRequest] = useState(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const refresh = useCallback(async () => {
    try {
      const [study, videos] = await Promise.all([fetch("/api/endfield/teacher/study?days=30").then(readResponse), fetch("/api/endfield/teacher/videos").then(readResponse)]);
      if (mounted.current) { setStudy(study); setJobs(videos.jobs); }
    } catch (error) { if (mounted.current) setNote(error instanceof Error ? error.message : String(error)); }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [refresh]);
  const perform = async (skill: string) => {
    if (busy) return;
    setNote("");
    if (skill === "study_report") { await refresh(); return; }
    if (skill === "assign_exercise") { setGenerateRequest(value => value+1); setNote("已请原出题页生成练习，生成期间请稍候。"); return; }
    if (!question?.id || question.id.startsWith("local_")) { setNote("请先在下方生成一道题，或从习题历史选择已保存的题目。"); return; }
    setBusy(skill);
    try {
      if (skill === "accept_homework") {
        let draftImage: string | undefined;
        if (!draft.trim()) {
          const saved = await fetch(`/api/kaoyan/draft?id=${encodeURIComponent(question.id)}`).then(readResponse);
          const doc = saved.draft;
          if (doc?.strokes?.length || doc?.images?.some((image: { kind?: string }) => image.kind !== "question")) {
            const { inkDocToJpeg } = await import("../KaoyanScratchPaper");
            draftImage = (await inkDocToJpeg({ strokes: doc.strokes || [], images: (doc.images || []).filter((image: { kind?: string }) => image.kind !== "question") })) || undefined;
          }
        }
        const result = await fetch("/api/endfield/teacher/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ questionId: question.id, draft, draftImage }) }).then(readResponse);
        if (mounted.current) { setFeedback(result.review); setNote(`${result.passed ? "验收通过" : "验收未通过"} · ${result.score === null ? "评分待确认" : `${result.score}/10`} · ${result.verdict}`); }
      } else if (skill === "make_lesson_video") {
        const result = await fetch("/api/endfield/teacher/videos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ questionId: question.id }) }).then(readResponse);
        if (mounted.current) setNote(result.job.status === "ready" ? "这道题已有教学视频，可在下方播放。" : "教学视频已加入生成队列，可以继续做题；完成后在下方播放。");
      }
      await refresh();
    } catch (error) { if (mounted.current) setNote(error instanceof Error ? error.message : String(error)); }
    finally { if (mounted.current) setBusy(""); }
  };
  const lastTask = useRef(0);
  useEffect(() => { if (task.id && task.id !== lastTask.current) { lastTask.current = task.id; void perform(task.skill); } }, [task]);
  const selectedId = useRef<string | undefined>(undefined);
  const selectQuestion = useCallback((next: Question) => {
    if (selectedId.current !== next.id) {
      let saved = ""; try { saved = localStorage.getItem(`feudalworld-teacher-answer-${next.id}`) || ""; } catch { /* Use in-memory answer. */ }
      setDraft(saved); setFeedback(""); selectedId.current = next.id;
    }
    setQuestion(next); onQuestionContext(next.id ? { questionId: next.id, subject } : null);
  }, [subject, onQuestionContext]);
  useEffect(() => () => onQuestionContext(null), [onQuestionContext]);
  return <section className="feudalworld-classroom" aria-label="河湾学堂">
    <h2>河湾学堂 · 知秋老师</h2>
    {study ? <><p>题库共 {study.totalQuestions} 题 · 今天做题 {study.daily[0]?.attempted || 0} 题 · 已批改 {study.daily[0]?.reviewed || 0} 题 · 验收通过 {study.daily[0]?.accepted || 0} 题</p>
      <details><summary>近30天每日学习记录</summary><p>{study.note}</p><table><thead><tr><th>日期</th><th>生成</th><th>做题</th><th>批改</th><th>验收通过</th></tr></thead><tbody>{study.daily.map(day => <tr key={day.date}><td>{day.date}</td><td>{day.generated}</td><td>{day.attempted}</td><td>{day.reviewed}</td><td>{day.accepted}</td></tr>)}</tbody></table></details></> : <p>正在读取真实习题记录…</p>}
    <label>学习科目 <select aria-label="学堂科目" value={subject} onChange={event => { setSubject(event.target.value as KaoyanSubject); selectedId.current = undefined; onQuestionContext(null); setQuestion(null); setDraft(""); setFeedback(""); setGenerateRequest(0); }}><option value="math">数学一</option><option value="english">英语一</option><option value="mechanical">机械设计基础</option></select></label>
    <div className="feudalworld-teacher-actions"><button type="button" onClick={() => void perform("study_report")}>查看学习记录</button><button type="button" onClick={() => void perform("assign_exercise")}>老师布置一题</button></div>
    <KaoyanQuizPage key={subject} subject={subject} onQuestionChange={selectQuestion} generateRequest={generateRequest} />
    <section aria-label="教师验收区"><h3>做完交给老师验收</h3><p>{question ? "当前选题已与上方出题页同步。可直接写过程，也可使用原草稿纸。" : "先从出题页生成或选择一道题。"}</p>
      <textarea aria-label="交给老师的解题过程" placeholder="写出推导过程；留空则读取当前题目的原草稿纸" value={draft} onChange={event => { setDraft(event.target.value); if (question?.id) try { localStorage.setItem(`feudalworld-teacher-answer-${question.id}`, event.target.value); } catch { /* Keep playing in memory. */ } }} rows={5} />
      <div className="feudalworld-teacher-actions"><button type="button" disabled={!question?.id || Boolean(busy)} onClick={() => void perform("accept_homework")}>{busy === "accept_homework" ? "老师批改中…" : "交卷验收"}</button><button type="button" disabled={!question?.id || Boolean(busy)} onClick={() => void perform("make_lesson_video")}>生成本题教学视频</button></div>
      {note && <p role="status">{note}</p>}{feedback && <div aria-label="教师验收结果"><MathText text={feedback} /></div>}
    </section>
    <section aria-label="教学视频任务"><h3>教学视频</h3><p>复用原视频管线：日语旁白、中文字幕、公式板书。生成可能需要数分钟，关闭课堂后任务仍会继续。</p>{jobs.length ? jobs.slice(0, 10).map(job => <article key={job.id}><strong>{job.title}</strong><span> · {({ queued: "排队中", writing: "编写讲稿", rendering: "旁白与视频生成中", ready: "已完成", failed: "失败" } as Record<string, string>)[job.status] || job.status}</span>{job.error && <p>{job.error}</p>}{job.status === "ready" && job.mediaUrl && <video controls preload="metadata" src={job.mediaUrl} style={{ width: "100%" }} />}</article>) : <p>还没有教学视频，选题后即可请求生成。</p>}</section>
  </section>;
}
