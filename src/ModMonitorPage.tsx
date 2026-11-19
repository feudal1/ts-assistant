import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { getChatProxyOrigin } from "./chatProxyUrl";

type ModStep = {
  seq: number;
  label: string;
  note?: string;
  caller?: string;
  ts: string;
  meshes?: string[];
  bones?: boolean;
  branch?: string;
  base?: number | null;
  bad?: boolean;
  views?: string[];
  bviews?: string[];
  ver?: number;
  changes?: { bone_moves?: number; vg_changes?: number; lines?: string[] };
};
type ModProject = { id: string; steps: ModStep[] };

const VIEW_LABELS: Record<string, string> = {
  front: "正面",
  back: "背面",
  side: "侧面",
  top: "俯视",
  pose_rot_back: "改动骨前弯·背",
  pose_rot_front: "改动骨前弯·正",
  pose_rot_side: "改动骨前弯·侧",
  pose_rot2_back: "改动骨侧弯·背",
  pose_rot2_front: "改动骨侧弯·正",
  pose_rot2_side: "改动骨侧弯·侧",
  phys_chest_front: "物理·胸·正",
  phys_chest_side: "物理·胸·侧",
  phys_chest_back: "物理·胸·背",
  phys_veil_front: "物理·头纱·正",
  phys_veil_side: "物理·头纱·侧",
  phys_veil_back: "物理·头纱·背",
  phys_sleeve_front: "物理·袖·正",
  phys_sleeve_side: "物理·袖·侧",
  phys_sleeve_back: "物理·袖·背",
  elbow_front: "折肘90°·正",
  elbow_back: "折肘90°·背",
  elbow_side: "折肘90°·侧",
  elbowu_front: "屈肘向上90°·正",
  elbowu_back: "屈肘向上90°·背",
  elbowu_side: "屈肘向上90°·侧",
  elbow1_front: "右肘特写·前",
  elbow1_side: "右肘特写·侧",
  elbow1_back: "右肘特写·后",
  phys_elbow_side: "折肘物理·侧",
  phys_elbow_front: "折肘物理·前",
};
const DEFAULT_VIEWS = ["front", "back", "side", "top"];
const POLL_MS = 4000;

function imgUrl(project: string, step: ModStep, view: string): string {
  return `${getChatProxyOrigin()}/api/mod-monitor/img?p=${encodeURIComponent(project)}&s=${step.seq}&v=${view}&t=${step.ver ?? 0}`;
}

export default function ModMonitorPage() {
  const [projects, setProjects] = useState<ModProject[]>([]);
  const [projectId, setProjectId] = useState<string>("");
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [followLatest, setFollowLatest] = useState(true);
  const [line, setLine] = useState<string>("main");
  const [error, setError] = useState("");
  const [lastPoll, setLastPoll] = useState("");
  const [zoomView, setZoomView] = useState<string | null>(null);
  const [showBones, setShowBones] = useState(false);
  const [showBad, setShowBad] = useState(false);
  const [stepMenu, setStepMenu] = useState<{ x: number; y: number; seq: number } | null>(null);
  const followRef = useRef(followLatest);
  const projectRef = useRef(projectId);
  const lineRef = useRef(line);
  followRef.current = followLatest;
  projectRef.current = projectId;
  lineRef.current = line;

  const refresh = useCallback(async () => {
    try {
      const r = await fetch(`${getChatProxyOrigin()}/api/mod-monitor`, { cache: "no-store" });
      const data = (await r.json()) as { projects?: ModProject[] };
      const list = Array.isArray(data.projects) ? data.projects : [];
      setProjects(list);
      setError("");
      setLastPoll(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      const pid = projectRef.current && list.some((p) => p.id === projectRef.current)
        ? projectRef.current
        : (list[0]?.id ?? "");
      if (pid !== projectRef.current) setProjectId(pid);
      if (followRef.current) {
        const proj = list.find((p) => p.id === pid);
        // 只跟随 main 活线最新步：prev/弃线分支编号可能更大（存档 9000+），跨分支取 max 会把视图拽过去
        const vis = (proj?.steps ?? []).filter((s) => !s.bad && (s.branch ?? "main") === "main");
        const newest = vis.reduce<ModStep | null>((a, s) => (s.seq > (a?.seq ?? -1) ? s : a), null);
        if (newest) {
          const nb = newest.branch ?? "main";
          if (lineRef.current !== "all" && nb !== lineRef.current) setLine(nb);
          setSelectedSeq(newest.seq);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    if (!zoomView) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomView(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomView]);

  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const allSteps = project?.steps ?? [];
  const branchNames = [...new Set(allSteps.map((s) => s.branch ?? "main"))].sort(
    (a, b) => (a === "main" ? -1 : b === "main" ? 1 : a.localeCompare(b)));
  const steps = (line === "all" ? allSteps
    : allSteps.filter((s) => (s.branch ?? "main") === line))
    .filter((s) => showBad || !s.bad);
  const step = steps.find((s) => s.seq === selectedSeq) ?? steps[steps.length - 1];
  const views = step?.views?.length ? step.views : DEFAULT_VIEWS;
  const viewSrc = (v: string) => (showBones && step?.bviews?.includes(v) ? `${v}_b` : v);

  return (
    <div style={{ display: "flex", height: "100%", minHeight: 0, fontSize: 14, color: "#1f2329" }}>
      <aside style={{ width: 280, borderRight: "1px solid #dee0e3", display: "flex", flexDirection: "column", flexShrink: 0 }}>
        <div style={{ padding: "10px 12px", borderBottom: "1px solid #dee0e3" }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Mod 制作监控</div>
          <select
            value={project?.id ?? ""}
            onChange={(e) => { setProjectId(e.target.value); setSelectedSeq(null); }}
            style={{ width: "100%", padding: "4px 6px" }}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.id}（{p.steps.length} 步）</option>
            ))}
          </select>
          <label style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8, fontSize: 13 }}>
            <input type="checkbox" checked={followLatest} onChange={(e) => setFollowLatest(e.target.checked)} />
            跟随最新步骤
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6, fontSize: 13 }}>
            <input type="checkbox" checked={showBad} onChange={(e) => { setShowBad(e.target.checked); setSelectedSeq(null); }} />
            显示坏步骤（{allSteps.filter((s) => s.bad).length}）
          </label>
          <select
            value={line}
            onChange={(e) => { setLine(e.target.value); setSelectedSeq(null); }}
            style={{ width: "100%", padding: "4px 6px", marginTop: 8 }}
          >
            {branchNames.map((k) => {
              const n = allSteps.filter((s) => (s.branch ?? "main") === k).length;
              const badN = allSteps.filter((s) => (s.branch ?? "main") === k && s.bad).length;
              return <option key={k} value={k}>{k}（{n} 步{badN ? `，${badN} 坏` : ""}）</option>;
            })}
            <option value="all">全部（{allSteps.length} 步）</option>
          </select>
        </div>
        <div style={{ flex: 1, overflowY: "auto" }}>
          {[...steps].reverse().map((s) => (
            <button
              key={s.seq}
              onClick={(e) => { setSelectedSeq(s.seq); setFollowLatest(false); setStepMenu({ x: e.clientX, y: e.clientY, seq: s.seq }); }}
              style={{
                display: "block", width: "100%", textAlign: "left", padding: "8px 12px",
                border: "none", borderBottom: "1px solid #f0f0f0", cursor: "pointer",
                background: s.seq === step?.seq ? "#e8f3ff" : (s.bad ? "#fafafa" : "#fff"),
                borderLeft: s.seq === step?.seq ? "3px solid #3370ff" : "3px solid transparent",
                opacity: s.bad ? 0.55 : 1,
              }}
            >
              <div style={{ fontWeight: s.seq === step?.seq ? 600 : 400 }}>
                #{s.seq} {s.label}
                {s.bad ? <span style={{ color: "#fff", background: "#c03639", borderRadius: 3, padding: "0 4px", marginLeft: 4, fontSize: 11 }}>坏</span> : null}
                {(s.branch ?? "main") !== "main" ? <span style={{ color: "#646a73", border: "1px solid #dee0e3", borderRadius: 3, padding: "0 4px", marginLeft: 4, fontSize: 11 }}>{s.branch}</span> : null}
                {s.base ? <span style={{ color: "#a15c07", border: "1px solid #f0d9b5", borderRadius: 3, padding: "0 4px", marginLeft: 4, fontSize: 11 }}>基点#{s.base}</span> : null}
                {s.bones ? <span style={{ color: "#d4380d", marginLeft: 4, fontSize: 12 }}>骨</span> : null}
                {s.changes && (s.changes.bone_moves || s.changes.vg_changes) ? (
                  <span style={{ color: "#3370ff", marginLeft: 4, fontSize: 12 }}>
                    Δ{s.changes.bone_moves ?? 0}骨/{s.changes.vg_changes ?? 0}权
                  </span>
                ) : null}
              </div>
              <div style={{ fontSize: 12, color: "#8f959e" }}>
                {s.ts}
                {s.caller ? ` · ${s.caller}` : ""}
              </div>
            </button>
          ))}
          {!steps.length ? (
            <div style={{ padding: 16, color: "#8f959e" }}>
              暂无快照。mod 脚本每步变换后跑 python run\snap_3view.py "步骤名" 即会出现在这里。
            </div>
          ) : null}
        </div>
      </aside>
      <main style={{ flex: 1, minWidth: 0, overflowY: "auto", padding: 16 }}>
        {error ? <div style={{ color: "#c03639", marginBottom: 8 }}>读取失败：{error}（chat-proxy 8787 没在跑？）</div> : null}
        {step && project ? (
          <>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 18, fontWeight: 600 }}>
              #{step.seq} {step.label}
              {step.bad ? <span style={{ color: "#fff", background: "#c03639", borderRadius: 4, padding: "1px 6px", marginLeft: 8, fontSize: 12 }}>坏</span> : null}
              {(step.branch ?? "main") !== "main" ? <span style={{ color: "#646a73", border: "1px solid #dee0e3", borderRadius: 4, padding: "1px 6px", marginLeft: 8, fontSize: 12 }}>{step.branch}</span> : null}
        {step?.base ? <span style={{ color: "#a15c07", border: "1px solid #f0d9b5", borderRadius: 4, padding: "1px 6px", marginLeft: 6, fontSize: 12 }}>分叉自 #{step.base}</span> : null}
            </div>
              <div style={{ color: "#646a73", marginTop: 4 }}>
                {step.ts}
                {step.note ? ` · ${step.note}` : ""}
                {lastPoll ? ` · 上次刷新 ${lastPoll}` : ""}
              </div>
              {step.caller ? (
                <div style={{ color: "#8f959e", fontSize: 12, marginTop: 4 }}>
                  改动来源：<code>{step.caller}</code>
                </div>
              ) : null}
              {step.changes?.lines?.length ? (
                <div style={{ marginTop: 6, fontSize: 12, color: "#646a73", background: "#f5f6f7", borderRadius: 6, padding: "6px 10px" }}>
                  {(step.changes.bone_moves ?? 0) > 0 || (step.changes.vg_changes ?? 0) > 0 ? (
                    <div style={{ fontWeight: 600, marginBottom: 2 }}>
                      骨骼变化 {step.changes.bone_moves ?? 0} · 权重变化 {step.changes.vg_changes ?? 0}
                    </div>
                  ) : null}
                  {step.changes.lines.map((l, i) => <div key={i}>{l}</div>)}
                </div>
              ) : null}
              {step.meshes?.length ? (
                <div style={{ color: "#8f959e", fontSize: 12, marginTop: 4 }}>网格：{step.meshes.join("、")}</div>
              ) : null}
            </div>
            <div style={{ marginBottom: 8, display: "flex", gap: 8, alignItems: "center" }}>
              <button
                onClick={() => setShowBones(!showBones)}
                disabled={!step.bviews?.length}
                title={step.bviews?.length ? "切换骨骼标记显示" : "此步骤无骨骼标记图（旧快照）"}
                style={{
                  padding: "3px 12px", borderRadius: 5, cursor: step.bviews?.length ? "pointer" : "not-allowed",
                  border: "1px solid #dee0e3", fontSize: 13,
                  background: showBones ? "#3370ff" : "#fff", color: showBones ? "#fff" : "#1f2329",
                  opacity: step.bviews?.length ? 1 : 0.5,
                }}
              >
                骨骼标记：{showBones ? "开" : "关"}
              </button>
              {step.bviews?.length ? null : (
                <span style={{ fontSize: 12, color: "#8f959e" }}>旧快照骨骼已烘焙进图，新快照起可切换</span>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 12 }}>
              {views.map((v) => (
                <figure key={v} style={{ margin: 0 }}>
                  <img
                    src={imgUrl(project.id, step, viewSrc(v))}
                    alt={VIEW_LABELS[v] ?? v}
                    onClick={() => setZoomView(v)}
                    title="点击放大"
                    style={{ width: "100%", borderRadius: 6, border: "1px solid #dee0e3", background: "#f5f6f7", display: "block", cursor: "zoom-in" }}
                  />
                  <figcaption style={{ textAlign: "center", color: "#646a73", padding: "4px 0" }}>
                    {VIEW_LABELS[v] ?? v}
                  </figcaption>
                </figure>
              ))}
            </div>
          </>
        ) : (
          <div style={{ color: "#8f959e" }}>等待第一份快照…（每 {POLL_MS / 1000} 秒自动刷新{lastPoll ? `，上次 ${lastPoll}` : ""}）</div>
        )}
      </main>
      {stepMenu ? (() => {
        const ms = allSteps.find((x) => x.seq === stepMenu.seq);
        const mi: CSSProperties = { display: "block", width: "100%", textAlign: "left", padding: "8px 14px", border: "none", background: "none", cursor: "pointer", fontSize: 13 };
        const copy = (t?: string) => { if (t) void navigator.clipboard.writeText(t); setStepMenu(null); };
        return (
          <div style={{ position: "fixed", inset: 0, zIndex: 900 }} onClick={() => setStepMenu(null)}>
            <div
              style={{
                position: "fixed", left: Math.min(stepMenu.x, window.innerWidth - 220), top: Math.min(stepMenu.y, window.innerHeight - 160),
                background: "#fff", border: "1px solid #dee0e3", borderRadius: 8,
                boxShadow: "0 4px 16px rgba(0,0,0,.15)", minWidth: 170, padding: 4,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <button style={mi} onClick={() => copy(ms?.caller || ms?.label)}>复制方法名{ms?.caller ? `（${ms.caller}）` : ""}</button>
              <button style={mi} onClick={() => copy(`#${stepMenu.seq} ${ms?.label ?? ""}`)}>复制步骤名</button>
              {ms?.note ? <button style={mi} onClick={() => copy(ms.note)}>复制备注</button> : null}
            </div>
          </div>
        );
      })() : null}
      {zoomView && step ? (
        <div
          onClick={() => setZoomView(null)}
          style={{
            position: "fixed", inset: 0, zIndex: 1000, background: "rgba(15,17,20,0.82)",
            display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
            cursor: "zoom-out", padding: 24,
          }}
        >
          <img
            src={imgUrl(project.id, step, viewSrc(zoomView))}
            alt={VIEW_LABELS[zoomView] ?? zoomView}
            style={{ maxWidth: "96vw", maxHeight: "90vh", objectFit: "contain", borderRadius: 6, boxShadow: "0 8px 40px rgba(0,0,0,0.5)" }}
          />
          <div style={{ color: "#e8eaed", marginTop: 10, fontSize: 13 }}>
            {VIEW_LABELS[zoomView] ?? zoomView} · 点击任意处或 Esc 关闭
          </div>
        </div>
      ) : null}
    </div>
  );
}
