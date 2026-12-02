import { useMemo, useRef, useState, type CSSProperties } from "react";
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
  { label: "螺旋轨迹", text: "圆柱螺旋线轨迹，旋转同时匀速升降" },
  { label: "空间8字", text: "执行端走空间8字或立体李萨如曲线" },
  { label: "倾斜闭合环", text: "倾斜平面上的闭合椭圆环轨迹" },
  { label: "足端轨迹", text: "步行机器人足端空间轨迹，前进段平直、回程抬高" },
  { label: "拾放轨迹", text: "机械臂/机构末端拾放轨迹，升降+平移+转向复合" },
  { label: "空间凸轮", text: "空间凸轮从动件端点的三维摆动轨迹" },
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
    `采样点（mm）：${c.trajectory.points.map((p) => `(${p.x}, ${p.y}, ${p.z ?? 0})`).join(" → ")}`,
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
  const [view, setView] = useState({ yaw: 0.72, pitch: 0.58 });
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const plot = useMemo(() => {
    const w = 680;
    const h = 400;
    const pts3 = points.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 }));
    const minX = Math.min(...pts3.map((p) => p.x));
    const maxX = Math.max(...pts3.map((p) => p.x));
    const minY = Math.min(...pts3.map((p) => p.y));
    const maxY = Math.max(...pts3.map((p) => p.y));
    const minZ = Math.min(...pts3.map((p) => p.z));
    const maxZ = Math.max(...pts3.map((p) => p.z));
    const cx0 = (minX + maxX) / 2;
    const cy0 = (minY + maxY) / 2;
    const cz0 = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);
    // 包围盒比轨迹本身大半圈，缩放按包围盒+余量算
    const scale = (Math.min(w, h) - 96) / (span * 1.45);
    const cyaw = Math.cos(view.yaw);
    const syaw = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch);
    const sp = Math.sin(view.pitch);
    const project = (x: number, y: number, z: number) => {
      const dx = x - cx0;
      const dy = y - cy0;
      const dz = z - cz0;
      const x1 = dx * cyaw - dy * syaw;
      const y1 = dx * syaw + dy * cyaw;
      const y2 = y1 * cp - dz * sp;
      const z2 = y1 * sp + dz * cp;
      return { sx: w / 2 + x1 * scale, sy: h / 2 - z2 * scale, depth: y2 };
    };
    const pts = pts3.map((p) => ({ ...p, ...project(p.x, p.y, p.z) }));
    // 底面投影（阴影）：把每个点压到 minZ 平面
    const shadow = pts3.map((p) => project(p.x, p.y, minZ));
    // 包围盒：底面矩形 + 四角竖边，给三维参照
    const bx = [minX - span * 0.08, maxX + span * 0.08];
    const by = [minY - span * 0.08, maxY + span * 0.08];
    const bz = [minZ - span * 0.08, maxZ + span * 0.08];
    const corner = (xi: number, yi: number, zi: number) => project(bx[xi], by[yi], bz[zi]);
    const bottom = [corner(0, 0, 0), corner(1, 0, 0), corner(1, 1, 0), corner(0, 1, 0)];
    const top = [corner(0, 0, 1), corner(1, 0, 1), corner(1, 1, 1), corner(0, 1, 1)];
    // 坐标轴：原点沿三轴画 40mm 左右的轴线
    const axisLen = span * 0.45;
    const o = project(0, 0, 0);
    const ax = project(axisLen, 0, 0);
    const ay = project(0, axisLen, 0);
    const az = project(0, 0, axisLen);
    return { w, h, pts, shadow, bottom, top, o, ax, ay, az, spanX: maxX - minX, spanY: maxY - minY, spanZ: maxZ - minZ };
  }, [points, view]);

  if (!points.length) return null;
  const first = plot.pts[0];
  const pathPoints = `${plot.pts.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(" ")}${closed && first ? ` ${first.sx.toFixed(1)},${first.sy.toFixed(1)}` : ""}`;
  const shadowPoints = `${plot.shadow.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(" ")}${closed && plot.shadow[0] ? ` ${plot.shadow[0].sx.toFixed(1)},${plot.shadow[0].sy.toFixed(1)}` : ""}`;
  const boxLine = (a: { sx: number; sy: number }, b: { sx: number; sy: number }, key: string) => (
    <line key={key} x1={a.sx} y1={a.sy} x2={b.sx} y2={b.sy} stroke="#ddd3ec" strokeWidth="1" />
  );

  return (
    <div>
      <svg
        viewBox={`0 0 ${plot.w} ${plot.h}`}
        style={{ display: "block", width: "100%", height: "auto", background: "#fbfaff", borderRadius: 10, cursor: "grab", touchAction: "none", userSelect: "none" }}
        onPointerDown={(e) => {
          dragRef.current = { x: e.clientX, y: e.clientY };
          (e.target as Element).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          dragRef.current = { x: e.clientX, y: e.clientY };
          setView((v) => ({ yaw: v.yaw + dx * 0.009, pitch: Math.max(-1.45, Math.min(1.45, v.pitch + dy * 0.009)) }));
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerLeave={() => { dragRef.current = null; }}
      >
        <defs>
          <marker id="mech-traj-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={ACCENT} />
          </marker>
        </defs>
        {plot.bottom.map((p, i) => boxLine(p, plot.bottom[(i + 1) % 4], `b${i}`))}
        {plot.top.map((p, i) => boxLine(p, plot.top[(i + 1) % 4], `t${i}`))}
        {plot.bottom.map((p, i) => boxLine(p, plot.top[i], `v${i}`))}
        <polyline points={shadowPoints} fill="none" stroke="#c9bcd9" strokeWidth="1.6" strokeDasharray="5 4" strokeLinejoin="round" />
        <line x1={plot.o.sx} y1={plot.o.sy} x2={plot.ax.sx} y2={plot.ax.sy} stroke="#d95f5f" strokeWidth="1.5" />
        <line x1={plot.o.sx} y1={plot.o.sy} x2={plot.ay.sx} y2={plot.ay.sy} stroke="#4e9e5f" strokeWidth="1.5" />
        <line x1={plot.o.sx} y1={plot.o.sy} x2={plot.az.sx} y2={plot.az.sy} stroke="#4a7fd6" strokeWidth="1.5" />
        <text x={plot.ax.sx + 4} y={plot.ax.sy} fontSize="11" fill="#d95f5f" fontWeight="700">x</text>
        <text x={plot.ay.sx + 4} y={plot.ay.sy} fontSize="11" fill="#4e9e5f" fontWeight="700">y</text>
        <text x={plot.az.sx + 4} y={plot.az.sy} fontSize="11" fill="#4a7fd6" fontWeight="700">z</text>
        <polyline
          points={pathPoints}
          fill="none"
          stroke={ACCENT}
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
          markerEnd="url(#mech-traj-arrow)"
        />
        {plot.pts.map((p, i) => (
          <g key={`${p.x}-${p.y}-${p.z}-${i}`}>
            <circle cx={p.sx} cy={p.sy} r={i === 0 ? 5.5 : 3.6} fill={i === 0 ? "#2a9d68" : i === plot.pts.length - 1 ? "#d94f5c" : "#fff"} stroke={i === 0 ? "#1d744c" : ACCENT} strokeWidth="1.8" />
            {i === 0 ? <text x={p.sx + 8} y={p.sy - 8} fontSize="12" fill="#1d744c" fontWeight="700">起点</text> : null}
          </g>
        ))}
        <text x={14} y={20} fontSize="12" fill="#756790">三维目标轨迹（按住拖动旋转视角，虚线为底面投影）</text>
        <text x={plot.w - 14} y={plot.h - 12} textAnchor="end" fontSize="12" fill="#756790">
          跨度 x {plot.spanX.toFixed(0)} / y {plot.spanY.toFixed(0)} / z {plot.spanZ.toFixed(0)} mm
        </text>
      </svg>
      <div style={{ marginTop: 7, fontSize: 11, fontFamily: "Consolas, monospace", color: "#8a7d9e", lineHeight: 1.7, wordBreak: "break-all" }}>
        {plot.pts.map((p, i) => `${i + 1}.(${points[i].x}, ${points[i].y}, ${points[i].z ?? 0})`).join("  ")}
      </div>
    </div>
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
        <span style={{ fontSize: 12, color: "#756790" }}>AI 出「机构要完成什么三维空间轨迹」的 Feudal3D 建模任务书</span>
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
            placeholder="选填方向，例如：螺旋线、空间8字、机械臂拾放轨迹…"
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
          <div style={{ marginTop: 8, fontSize: 13 }}>点上方按钮，让 AI 出一份带三维空间目标轨迹、约束和验收标准的机械建模需求。</div>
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
