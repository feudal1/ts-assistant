import { useMemo, useState, type CSSProperties } from "react";
import ModelPicker from "./ModelPicker";
import MathText from "./MathText";
import { requestRootTab } from "./rootTabs";
import { generateMechChallenge, type MechChallenge, type MechChallengeDifficulty, type MechTrajectoryPoint } from "./mechChallengeApi";

const ACCENT = "#7a4fca";
const HISTORY_KEY = "mech-challenge-history-v1";

const DIFFICULTY_LABEL: Record<MechChallengeDifficulty, string> = {
  easy: "简单",
  medium: "中等",
  hard: "困难",
};

const PRESETS = [
  { label: "四杆轨迹", text: "平面四杆机构连杆点的闭合轨迹" },
  { label: "近似直线", text: "执行端一段近似直线运动，可用于导向或送料" },
  { label: "间歇停顿", text: "轨迹中带近似停顿段或低速段" },
  { label: "足端轨迹", text: "步行机器人足端轨迹，前进段近似平直、回程抬高" },
  { label: "凸轮需求", text: "由从动件位移轨迹反推凸轮建模需求" },
  { label: "书写曲线", text: "机构末端描出字母、花瓣或闭合曲线" },
];

const card: CSSProperties = {
  border: "1px solid #e2d9f4",
  borderRadius: 12,
  background: "#fff",
  boxShadow: "0 2px 12px rgba(72, 47, 120, 0.06)",
};

const btn: CSSProperties = {
  border: "none",
  borderRadius: 9,
  padding: "8px 14px",
  fontSize: 13,
  fontWeight: 650,
  cursor: "pointer",
};

function readHistory(): MechChallenge[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? (arr.filter((x) => x && typeof x === "object" && typeof (x as MechChallenge).id === "string") as MechChallenge[]).slice(0, 20) : [];
  } catch {
    return [];
  }
}

function saveHistory(list: MechChallenge[]) {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // 本地历史写不进不影响出题
  }
}

function challengeText(c: MechChallenge): string {
  const lines = [
    `# ${c.title}`,
    "",
    `机构类别：${c.mechanism}`,
    `应用情境：${c.scenario}`,
    "",
    `## 建模任务`,
    c.task,
    "",
    `## 输入`,
    c.input,
    "",
    `## 目标轨迹`,
    `坐标系：${c.trajectory.frame}`,
    `类型：${c.trajectory.type}`,
    c.trajectory.equation ? `方程/几何描述：${c.trajectory.equation}` : "",
    c.trajectory.direction ? `方向：${c.trajectory.direction}` : "",
    c.trajectory.phase ? `相位/时间：${c.trajectory.phase}` : "",
    `采样点（mm）：${c.trajectory.points.map((p) => `(${p.x}, ${p.y})`).join(" → ")}`,
    "",
    `## 约束`,
    ...c.constraints.map((x, i) => `${i + 1}. ${x}`),
    "",
    `## 交付物`,
    ...c.deliverables.map((x, i) => `${i + 1}. ${x}`),
    "",
    `## 验收标准`,
    ...c.acceptance.map((x, i) => `${i + 1}. ${x}`),
  ];
  return lines.filter((x) => x !== "").join("\n");
}

function TrajectoryPlot({ points, closed }: { points: MechTrajectoryPoint[]; closed: boolean }) {
  const plot = useMemo(() => {
    const w = 680;
    const h = 390;
    const pad = 42;
    let minX = Math.min(...points.map((p) => p.x));
    let maxX = Math.max(...points.map((p) => p.x));
    let minY = Math.min(...points.map((p) => p.y));
    let maxY = Math.max(...points.map((p) => p.y));
    if (maxX - minX < 1) { minX -= 1; maxX += 1; }
    if (maxY - minY < 1) { minY -= 1; maxY += 1; }
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const sx = (x: number) => w / 2 + (x - cx) * scale;
    const sy = (y: number) => h / 2 - (y - cy) * scale;
    const pts = points.map((p) => ({ ...p, px: sx(p.x), py: sy(p.y) }));
    const poly = pts.map((p) => `${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(" ");
    return { w, h, pad, minX, maxX, minY, maxY, sx, sy, pts, poly };
  }, [points]);

  if (!points.length) return null;
  const xAxisY = plot.minY <= 0 && plot.maxY >= 0 ? plot.sy(0) : null;
  const yAxisX = plot.minX <= 0 && plot.maxX >= 0 ? plot.sx(0) : null;
  const first = plot.pts[0];
  const last = plot.pts[plot.pts.length - 1];

  return (
    <svg viewBox={`0 0 ${plot.w} ${plot.h}`} style={{ display: "block", width: "100%", height: "auto", background: "#fbfaff", borderRadius: 10 }}>
      <defs>
        <marker id="mech-traj-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={ACCENT} />
        </marker>
      </defs>
      {Array.from({ length: 9 }, (_, i) => {
        const x = plot.pad + ((plot.w - plot.pad * 2) / 8) * i;
        return <line key={`v${i}`} x1={x} y1={plot.pad} x2={x} y2={plot.h - plot.pad} stroke="#eee7f8" strokeWidth="1" />;
      })}
      {Array.from({ length: 7 }, (_, i) => {
        const y = plot.pad + ((plot.h - plot.pad * 2) / 6) * i;
        return <line key={`h${i}`} x1={plot.pad} y1={y} x2={plot.w - plot.pad} y2={y} stroke="#eee7f8" strokeWidth="1" />;
      })}
      {xAxisY != null ? <line x1={plot.pad} y1={xAxisY} x2={plot.w - plot.pad} y2={xAxisY} stroke="#b8a8d4" strokeWidth="1.4" /> : null}
      {yAxisX != null ? <line x1={yAxisX} y1={plot.pad} x2={yAxisX} y2={plot.h - plot.pad} stroke="#b8a8d4" strokeWidth="1.4" /> : null}
      <polyline
        points={`${plot.poly}${closed && first && last ? ` ${first.px.toFixed(1)},${first.py.toFixed(1)}` : ""}`}
        fill="none"
        stroke={ACCENT}
        strokeWidth="3"
        strokeLinejoin="round"
        strokeLinecap="round"
        markerEnd="url(#mech-traj-arrow)"
      />
      {plot.pts.map((p, i) => (
        <g key={`${p.x}-${p.y}-${i}`}>
          <circle cx={p.px} cy={p.py} r={i === 0 ? 5.5 : 3.6} fill={i === 0 ? "#2a9d68" : i === plot.pts.length - 1 ? "#d94f5c" : "#fff"} stroke={i === 0 ? "#1d744c" : ACCENT} strokeWidth="1.8" />
          {i === 0 ? <text x={p.px + 8} y={p.py - 8} fontSize="12" fill="#1d744c" fontWeight="700">起点</text> : null}
        </g>
      ))}
      <text x={plot.pad} y={22} fontSize="12" fill="#756790">目标轨迹采样（单位 mm，按运动顺序连线）</text>
      <text x={plot.w - plot.pad - 120} y={plot.h - 14} fontSize="12" fill="#756790">x范围 {plot.minX.toFixed(0)}~{plot.maxX.toFixed(0)}</text>
    </svg>
  );
}

function TextList({ title, items, color = ACCENT }: { title: string; items: string[]; color?: string }) {
  if (!items.length) return null;
  return (
    <div style={{ ...card, padding: "13px 15px" }}>
      <div style={{ fontSize: 13, fontWeight: 750, color, marginBottom: 8 }}>{title}</div>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6, fontSize: 13, lineHeight: 1.65, color: "#354052" }}>
        {items.map((item, i) => <li key={`${item.slice(0, 24)}-${i}`}>{item}</li>)}
      </ol>
    </div>
  );
}

export default function MechChallengePage() {
  const [difficulty, setDifficulty] = useState<MechChallengeDifficulty>("easy");
  const [requirement, setRequirement] = useState("");
  const [current, setCurrent] = useState<MechChallenge | null>(() => readHistory()[0] ?? null);
  const [history, setHistory] = useState<MechChallenge[]>(() => readHistory());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showAnswer, setShowAnswer] = useState(false);
  const [copied, setCopied] = useState(false);

  async function generate(overrideRequirement?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setCopied(false);
    try {
      const challenge = await generateMechChallenge({
        difficulty,
        requirement: overrideRequirement ?? requirement,
        avoidTitles: history.map((x) => x.title),
      });
      setCurrent(challenge);
      setShowAnswer(false);
      const next = [challenge, ...history.filter((x) => x.title !== challenge.title)].slice(0, 20);
      setHistory(next);
      saveHistory(next);
      setNotice(`已生成「${challenge.title}」${challenge.model ? ` · ${challenge.model}` : ""}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function applyPreset(text: string) {
    setRequirement(text);
    void generate(text);
  }

  async function copyCurrent() {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(challengeText(current));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("复制失败，浏览器没给剪贴板权限");
    }
  }

  const closedTrajectory = !!current && /闭合|循环|封闭/.test(`${current.trajectory.type} ${current.trajectory.equation}`);

  return (
    <div style={{ padding: "16px 20px 46px", maxWidth: 1220, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 18, fontWeight: 760 }}>AI 机械需求</div>
        <span style={{ fontSize: 12, color: "#756790" }}>AI 出「机构要完成后什么轨迹」的 Feudal3D 建模任务书</span>
        <div style={{ flex: 1 }} />
        <ModelPicker page="quiz" />
        <button type="button" onClick={() => requestRootTab("feudal3d")} style={{ ...btn, background: "#efe7fb", color: ACCENT }}>
          打开 Feudal3D
        </button>
      </div>

      <div style={{ ...card, marginTop: 14, padding: "14px 15px" }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ fontSize: 13, color: "#4d435f" }}>
            难度
            <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as MechChallengeDifficulty)} style={{ marginLeft: 7, padding: "7px 9px", borderRadius: 8, border: "1px solid #d7cdeb", font: "inherit", fontSize: 13 }}>
              <option value="easy">简单</option>
              <option value="medium">中等</option>
              <option value="hard">困难</option>
            </select>
          </label>
          <input
            value={requirement}
            onChange={(e) => setRequirement(e.target.value)}
            placeholder="选填方向，例如：四杆机构连杆点、足端轨迹、近似直线…"
            style={{ flex: "1 1 340px", minWidth: 220, padding: "8px 10px", borderRadius: 8, border: "1px solid #d7cdeb", font: "inherit", fontSize: 13 }}
          />
          <button type="button" disabled={busy} onClick={() => void generate()} style={{ ...btn, background: busy ? "#b9a9cf" : ACCENT, color: "#fff", padding: "9px 18px" }}>
            {busy ? "AI 出题中…" : "出一道机械轨迹题"}
          </button>
        </div>
        <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 11 }}>
          {PRESETS.map((p) => (
            <button key={p.label} type="button" disabled={busy} onClick={() => applyPreset(p.text)} style={{ border: "1px solid #dccfeb", background: "#fbf8ff", color: "#6542a5", borderRadius: 999, padding: "5px 10px", fontSize: 12, cursor: "pointer" }}>
              {p.label}
            </button>
          ))}
        </div>
        {error ? <div style={{ marginTop: 10, fontSize: 13, color: "#a33131", background: "#fff1f0", border: "1px solid #f0c8c5", borderRadius: 8, padding: "8px 10px" }}>{error}</div> : null}
        {notice ? <div style={{ marginTop: 10, fontSize: 12, color: "#637086" }}>{notice}</div> : null}
      </div>

      {!current ? (
        <div style={{ ...card, marginTop: 14, padding: "42px 24px", textAlign: "center", color: "#756790" }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#493a66" }}>还没有题目</div>
          <div style={{ marginTop: 8, fontSize: 13 }}>点上方按钮，让 AI 出一份带目标轨迹、约束和验收标准的机械建模需求。</div>
        </div>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 14, alignItems: "flex-start" }}>
          <div style={{ display: "grid", gap: 14, flex: "2 1 480px", minWidth: "min(100%, 300px)" }}>
            <div style={{ ...card, padding: "15px 17px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
                <div style={{ fontSize: 18, fontWeight: 780, color: "#332747" }}>{current.title}</div>
                <span style={{ fontSize: 12, color: ACCENT, background: "#f2eafe", borderRadius: 999, padding: "3px 9px" }}>{DIFFICULTY_LABEL[current.difficulty] || current.difficulty}</span>
                <span style={{ fontSize: 12, color: "#6a5a86", background: "#f4f0fa", borderRadius: 999, padding: "3px 9px" }}>{current.mechanism}</span>
                <div style={{ flex: 1 }} />
                <button type="button" onClick={() => void copyCurrent()} style={{ ...btn, background: "#efe7fb", color: ACCENT, padding: "7px 11px" }}>
                  {copied ? "已复制" : "复制需求书"}
                </button>
              </div>
              <div style={{ marginTop: 10, fontSize: 13, lineHeight: 1.75, color: "#3d4658" }}>
                <div><b style={{ color: "#5a3d91" }}>应用情境：</b>{current.scenario}</div>
                <div style={{ marginTop: 5 }}><b style={{ color: "#5a3d91" }}>建模任务：</b>{current.task}</div>
                <div style={{ marginTop: 5 }}><b style={{ color: "#5a3d91" }}>主动输入：</b>{current.input}</div>
              </div>
            </div>

            <div style={{ ...card, padding: "13px 14px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                <div style={{ fontSize: 14, fontWeight: 760, color: ACCENT }}>目标轨迹</div>
                <span style={{ fontSize: 12, color: "#6a5a86" }}>{current.trajectory.type}</span>
              </div>
              <TrajectoryPlot points={current.trajectory.points} closed={closedTrajectory} />
              <div style={{ marginTop: 10, display: "grid", gap: 6, fontSize: 13, lineHeight: 1.65, color: "#384155" }}>
                <div><b>坐标系：</b>{current.trajectory.frame}</div>
                {current.trajectory.equation ? <div><b>方程/几何：</b><MathText text={current.trajectory.equation} /></div> : null}
                {current.trajectory.direction ? <div><b>运动方向：</b>{current.trajectory.direction}</div> : null}
                {current.trajectory.phase ? <div><b>相位/时间：</b>{current.trajectory.phase}</div> : null}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 14 }}>
              <TextList title="设计约束" items={current.constraints} />
              <TextList title="交付物" items={current.deliverables} color="#2a6f9e" />
              <TextList title="验收标准" items={current.acceptance} color="#2a7a5c" />
            </div>

            <div style={{ ...card, padding: "13px 15px" }}>
              <button type="button" onClick={() => setShowAnswer((v) => !v)} style={{ ...btn, background: showAnswer ? "#efe7fb" : "#f7f3fc", color: ACCENT, border: "1px solid #ddceef" }}>
                {showAnswer ? "收起提示与参考方向" : "卡住了？看提示与参考方向"}
              </button>
              {showAnswer ? (
                <div style={{ marginTop: 12, display: "grid", gap: 10, fontSize: 13, lineHeight: 1.7, color: "#3d4658" }}>
                  {current.hints.length ? (
                    <div>
                      <div style={{ fontWeight: 720, color: "#946226" }}>提示</div>
                      <ol style={{ margin: "5px 0 0", paddingLeft: 20 }}>{current.hints.map((x, i) => <li key={i}>{x}</li>)}</ol>
                    </div>
                  ) : null}
                  {current.referenceIdea ? (
                    <div>
                      <div style={{ fontWeight: 720, color: "#946226" }}>参考实现方向（不是唯一解）</div>
                      <div style={{ marginTop: 5 }}>{current.referenceIdea}</div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div style={{ ...card, padding: "13px 14px", position: "sticky", top: 12, flex: "1 1 220px", minWidth: "min(100%, 220px)" }}>
            <div style={{ fontSize: 14, fontWeight: 760, color: ACCENT }}>历史题目</div>
            <div style={{ marginTop: 10, display: "grid", gap: 8, maxHeight: 620, overflowY: "auto" }}>
              {history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => { setCurrent(item); setShowAnswer(false); }}
                  style={{
                    textAlign: "left",
                    border: item.id === current.id ? `1px solid ${ACCENT}` : "1px solid #e5ddf0",
                    background: item.id === current.id ? "#f5efff" : "#fff",
                    borderRadius: 9,
                    padding: "9px 10px",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#3d334f" }}>{item.title}</div>
                  <div style={{ marginTop: 4, fontSize: 11, color: "#817492" }}>{DIFFICULTY_LABEL[item.difficulty] || item.difficulty} · {item.mechanism}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
