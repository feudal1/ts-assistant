import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MathText from "./MathText";
import {
  fetchDailyQuiz,
  fetchDailyBiliLink,
  postDailyQuizResult,
  startDailyQuiz,
  quizSegmentUrl,
  type DailyQuizDay,
  type DailyQuizQuestion,
} from "./dailyQuizApi";

/**
 * 「每日两题」互动视频：分段 mp4（intro → 暂停做题 → 对答案 → 自评 → 对/错分支 → 下一题 → 结束）。
 * 视频播完进入暂停节点（题面/答案用 KaTeX 覆盖在最后一帧上），点击继续播下一段。
 * 题由 /api/daily-quiz 当天首访时抽取（中等难度、不重复），对错结果回写并生成 .done 标记，
 * 开机脚本靠它决定要不要弹这个页。
 */

type Phase =
  | { kind: "loading" }
  | { kind: "idle" } // 今日尚未出题，先消化
  | { kind: "generating" } // 服务端后台出题中，轮询等落盘
  | { kind: "error"; message: string }
  | { kind: "start" } // 点击开始（浏览器要手势才放声音）
  | { kind: "video"; seg: string; next: Phase }
  | { kind: "question"; qi: number }
  | { kind: "answer"; qi: number }
  | { kind: "finish" };

const OVERLAY: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 14,
  padding: "28px 40px",
  background: "rgba(8, 10, 18, 0.92)",
  color: "#f6f1e8",
  textAlign: "center",
};

const BTN: React.CSSProperties = {
  padding: "10px 26px",
  fontSize: 15,
  fontWeight: 600,
  borderRadius: 8,
  border: "none",
  cursor: "pointer",
};

export default function DailyQuizPage() {
  const [day, setDay] = useState<DailyQuizDay | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  /** 今天 B 站分P直链（数学/机械两个视频；没传好为 null 不显示按钮） */
  const [biliLink, setBiliLink] = useState<{ url: string; part?: string } | null>(null);
  const [mechBiliLink, setMechBiliLink] = useState<{ url: string; part?: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;

  useEffect(() => {
    let stop = false;
    const pull = () => {
      void fetchDailyBiliLink().then((r) => {
        if (stop) return;
        if (r.ok && r.url) setBiliLink({ url: r.math?.url || r.url, part: r.math?.part || r.part });
        if (r.ok && r.mech?.url) setMechBiliLink({ url: r.mech.url, part: r.mech.part });
        // 视频一般出题后几十分钟才传完：没拿到就 5 分钟后再探一次
        else window.setTimeout(() => { if (!stop) pull(); }, 5 * 60 * 1000);
      });
    };
    pull();
    return () => { stop = true; };
  }, []);

  const applyDay = useCallback((d: DailyQuizDay) => {
    setDay(d);
    if (d.pending) setPhase({ kind: "generating" });
    else if (d.awaitingStart) setPhase({ kind: "idle" });
    else if (d.error || !d.questions.length)
      setPhase({ kind: "error", message: d.error || "今天没抽到题" });
    else setPhase(d.done ? { kind: "finish" } : { kind: "start" });
  }, []);

  const onStartToday = useCallback(() => {
    setPhase({ kind: "generating" });
    startDailyQuiz()
      .then(() => fetchDailyQuiz().then(applyDay))
      .catch((e) =>
        setPhase({
          kind: "error",
          message: e instanceof Error ? e.message : String(e),
        }),
      );
  }, [applyDay]);

  useEffect(() => {
    fetchDailyQuiz()
      .then(applyDay)
      .catch((e) =>
        setPhase({
          kind: "error",
          message: e instanceof Error ? e.message : String(e),
        }),
      );
  }, [applyDay]);

  // pending：服务端后台出题中，3 秒一拉直到落盘
  useEffect(() => {
    if (phase.kind !== "generating") return;
    const t = setTimeout(() => {
      fetchDailyQuiz()
        .then(applyDay)
        .catch(() => setPhase({ kind: "generating" })); // 拉失败下轮再试
    }, 3000);
    return () => clearTimeout(t);
  }, [phase, applyDay]);

  /** 第一个没自评的题 */
  const firstOpen = useMemo(
    () => day?.questions.findIndex((q) => q.result == null) ?? -1,
    [day],
  );

  const introSeg = (qi: number) => (qi === 0 ? "intro1" : "intro2");

  const playSeg = useCallback((seg: string, next: Phase) => {
    setPhase({ kind: "video", seg, next });
  }, []);

  const startQuestion = useCallback(
    (qi: number) => playSeg(introSeg(qi), { kind: "question", qi }),
    [playSeg],
  );

  const onVideoEnded = useCallback(() => {
    const p = phaseRef.current;
    if (p.kind === "video") setPhase(p.next);
  }, []);

  // video 段切换：换 src 并播放（开始时已有点击手势，后续 play() 不再被拦）
  useEffect(() => {
    if (phase.kind !== "video") return;
    const v = videoRef.current;
    if (!v) return;
    v.src = quizSegmentUrl(phase.seg);
    void v.play().catch(() => {});
  }, [phase]);

  const submitResult = useCallback(
    async (q: DailyQuizQuestion, qi: number, correct: boolean) => {
      setDay((d) => {
        if (!d) return d;
        const questions = d.questions.map((x) =>
          x.id === q.id ? { ...x, result: correct } : x,
        );
        return { ...d, questions, done: questions.every((x) => x.result != null) };
      });
      try {
        await postDailyQuizResult(q.id, correct);
      } catch {
        /* 本地记录失败不挡流程 */
      }
      const isLast = qi + 1 >= (day?.questions.length ?? 0);
      playSeg(correct ? "correct" : "wrong", isLast ? { kind: "video", seg: "end", next: { kind: "finish" } } : { kind: "video", seg: introSeg(qi + 1), next: { kind: "question", qi: qi + 1 } });
    },
    [day, playSeg],
  );

  const reload = () => {
    setPhase({ kind: "loading" });
    fetchDailyQuiz()
      .then(applyDay)
      .catch((e) =>
        setPhase({ kind: "error", message: e instanceof Error ? e.message : String(e) }),
      );
  };

  const current = phase.kind === "question" || phase.kind === "answer" ? (day?.questions[phase.qi] ?? null) : null;

  return (
    <div style={{ padding: "16px 20px 40px", maxWidth: 1080, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ fontSize: 16, fontWeight: 600 }}>每日两题</div>
        <span style={{ fontSize: 12, color: "#86909c" }}>
          {day ? `${day.date} · 互动视频出题` : ""}
        </span>
        <div style={{ flex: 1 }} />
        {day?.done ? <span style={{ fontSize: 12, color: "#2a7a5c" }}>今日已完成</span> : null}
        {[
          { link: biliLink, label: "数学视频" },
          { link: mechBiliLink, label: "机械视频" },
        ].map(({ link, label }) => link ? (
          <a
            key={label}
            href={link.url}
            target="_blank"
            rel="noreferrer"
            title={link.part ? `B站分P：${link.part}` : `打开今天每日两题的 B 站${label}`}
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: "#fff",
              background: "#f06292",
              borderRadius: 8,
              padding: "5px 12px",
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            {label} ▶
          </a>
        ) : null)}
      </div>

      <div
        style={{
          position: "relative",
          marginTop: 14,
          border: "1px solid #e5e6eb",
          borderRadius: 10,
          overflow: "hidden",
          background: "#080a12",
          aspectRatio: "16/9",
        }}
      >
        <video
          ref={videoRef}
          onEnded={onVideoEnded}
          playsInline
          style={{ display: "block", width: "100%", height: "100%", background: "#080a12" }}
        />

        {phase.kind === "loading" ? (
          <div style={OVERLAY}>
            <span style={{ fontSize: 15 }}>读取今日题目…</span>
          </div>
        ) : phase.kind === "idle" ? (
          <div style={OVERLAY}>
            <div style={{ fontSize: 22, fontWeight: 700 }}>今日题还没出</div>
            <div style={{ fontSize: 14, color: "#b0b8cc", maxWidth: 420, lineHeight: 1.7 }}>
              先复习消化昨天的内容；准备好了再点开始，玛丽才会出今天的一题。
            </div>
            <button
              type="button"
              onClick={onStartToday}
              style={{ ...BTN, marginTop: 12, background: "#e3b97e", color: "#20180c", fontSize: 17 }}
            >
              开始今日一题
            </button>
          </div>
        ) : phase.kind === "generating" ? (
          <div style={OVERLAY}>
            <div style={{ fontSize: 20, fontWeight: 700 }}>玛丽正在出题…</div>
            <div style={{ fontSize: 13, color: "#b0b8cc" }}>AI 现场出一道简单题，可能要等一两分钟</div>
          </div>
        ) : phase.kind === "error" ? (
          <div style={OVERLAY}>
            <span style={{ fontSize: 14, color: "#f0a8a0" }}>{phase.message}</span>
            <button type="button" onClick={reload} style={{ ...BTN, background: "#e3b97e", color: "#20180c" }}>
              重试
            </button>
          </div>
        ) : phase.kind === "start" ? (
          <div style={OVERLAY}>
            <div style={{ fontSize: 24, fontWeight: 700 }}>今日一题</div>
            <div style={{ fontSize: 13, color: "#b0b8cc" }}>简单题 · 做完可看讲解视频</div>
            <button
              type="button"
              onClick={() => startQuestion(Math.max(0, firstOpen))}
              style={{ ...BTN, marginTop: 8, background: "#e3b97e", color: "#20180c", fontSize: 17 }}
            >
              ▶ 开始
            </button>
          </div>
        ) : phase.kind === "question" && current ? (
          <div style={{ ...OVERLAY, justifyContent: "flex-start", padding: "20px 48px" }}>
            <div style={{ fontSize: 13, color: "#e3b97e", fontWeight: 600 }}>
              第 {phase.qi + 1} 题{current.difficulty ? ` · ${current.difficulty}` : ""}
              {current.origin ? ` · ${current.origin}` : ""}
            </div>
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 19,
                lineHeight: 2,
                maxWidth: 900,
                overflowY: "auto",
              }}
            >
              <MathText text={current.stem} />
              {current.choices?.length ? (
                <div style={{ marginTop: 10, textAlign: "left", fontSize: 17, lineHeight: 2 }}>
                  {current.choices.map((c) => (
                    <div key={c.key}>
                      {c.key}. <MathText text={c.text} />
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => playSeg("reveal", { kind: "answer", qi: phase.qi })}
              style={{ ...BTN, background: "#e3b97e", color: "#20180c" }}
            >
              我做完了，对答案 ▶
            </button>
          </div>
        ) : phase.kind === "answer" && current ? (
          <div style={{ ...OVERLAY, justifyContent: "flex-start", padding: "18px 48px", gap: 8 }}>
            <div style={{ fontSize: 13, color: "#e3b97e", fontWeight: 600 }}>第 {phase.qi + 1} 题 · 答案与解析</div>
            <div
              style={{
                flex: 1,
                overflowY: "auto",
                fontSize: 16,
                lineHeight: 1.9,
                maxWidth: 920,
                textAlign: "left",
              }}
            >
              <div style={{ marginBottom: 8 }}>
                <span style={{ color: "#96dff0" }}>答案：</span>
                <MathText text={current.answer || "（无）"} />
              </div>
              {current.analysis ? (
                <div>
                  <span style={{ color: "#96dff0" }}>解析：</span>
                  <MathText text={current.analysis} />
                </div>
              ) : null}
            </div>
            <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
              <span style={{ fontSize: 13, color: "#b0b8cc" }}>你答对了吗？</span>
              <button
                type="button"
                onClick={() => void submitResult(current, phase.qi, true)}
                style={{ ...BTN, background: "#3f9d6e", color: "#fff" }}
              >
                答对了
              </button>
              <button
                type="button"
                onClick={() => void submitResult(current, phase.qi, false)}
                style={{ ...BTN, background: "#b0503f", color: "#fff" }}
              >
                答错了
              </button>
            </div>
          </div>
        ) : phase.kind === "finish" ? (
          <div style={OVERLAY}>
            <div style={{ fontSize: 24, fontWeight: 700 }}>今日两题已完成</div>
            {day ? (
              <div style={{ fontSize: 14, color: "#b0b8cc" }}>
                {day.questions.map((q, i) => (
                  <span key={q.id} style={{ margin: "0 10px" }}>
                    第{i + 1}题 {q.result === true ? "✓ 对" : q.result === false ? "✗ 错" : "—"}
                  </span>
                ))}
              </div>
            ) : null}
            <div style={{ fontSize: 13, color: "#86909c" }}>明天开机还会有两题，记得来。</div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
