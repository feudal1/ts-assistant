import { useEffect, useRef, useState } from "react";

type RoundInfo = {
  round: number;
  score?: number;
  simSeconds?: number;
  footContacts?: number;
  supportedStep?: number;
  feetOnSteps?: number;
  progress?: number;
  climb?: number;
  roll?: number;
  morphology?: Record<string, number> | null;
};

type LiveInfo = { t?: number; x?: number; z?: number; policy?: string; score?: number; at?: number };

type Status = { logTail?: string; rounds?: RoundInfo[]; live?: LiveInfo | null };

const POLL_STATUS = 4000;
const POLL_FRAME = 500;

export default function QuadTrainPage() {
  const [status, setStatus] = useState<Status>({});
  const [frameTick, setFrameTick] = useState(0);
  const [videoTick, setVideoTick] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const r = await fetch("/api/quad-train");
        const d = await r.json();
        if (alive) setStatus(d);
      } catch { /* proxy down */ }
    };
    poll();
    const t = setInterval(poll, POLL_STATUS);
    const f = setInterval(() => setFrameTick((n) => n + 1), POLL_FRAME);
    const v = setInterval(() => setVideoTick((n) => n + 1), 30000);
    return () => { alive = false; clearInterval(t); clearInterval(f); clearInterval(v); };
  }, []);

  const rounds = (status.rounds ?? []).slice().sort((a, b) => a.round - b.round);
  const latest = rounds[rounds.length - 1];
  const live = status.live;

  // score / climb sparkline
  const spark = (vals: (number | undefined)[], w = 560, h = 90) => {
    const pts = vals.filter((v): v is number => typeof v === "number" && isFinite(v));
    if (pts.length < 2) return null;
    const lo = Math.min(...pts), hi = Math.max(...pts), span = Math.max(1e-6, hi - lo);
    const path = pts.map((v, i) =>
      `${(i / (pts.length - 1)) * w},${h - ((v - lo) / span) * (h - 10) - 5}`).join(" ");
    return (
      <svg width={w} height={h} style={{ background: "#10141a", borderRadius: 6 }}>
        <polyline points={path} fill="none" stroke="#4fc3f7" strokeWidth={2} />
        <text x={6} y={14} fill="#8ab4c8" fontSize={11}>{hi.toFixed(2)}</text>
        <text x={6} y={h - 6} fill="#8ab4c8" fontSize={11}>{lo.toFixed(2)}</text>
      </svg>
    );
  };

  const card: React.CSSProperties = {
    background: "#151a21", border: "1px solid #2a3542", borderRadius: 8,
    padding: "10px 14px", marginBottom: 12,
  };

  return (
    <div style={{ padding: 16, color: "#d7e3ec", fontFamily: "system-ui", overflowY: "auto", height: "100%" }}>
      <h2 style={{ margin: "0 0 12px" }}>四足爬楼训练监控 <span style={{ fontSize: 13, color: "#7fa3b8" }}>realquad CEM</span></h2>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <div style={{ ...card, minWidth: 300 }}>
          <div style={{ fontSize: 13, color: "#8ab4c8" }}>当前轮次</div>
          <div style={{ fontSize: 26, fontWeight: 700 }}>
            {latest ? `r${latest.round}` : "—"}
            <span style={{ fontSize: 15, fontWeight: 400, marginLeft: 12 }}>
              score {latest?.score?.toFixed(2) ?? "—"}
            </span>
          </div>
          <div style={{ fontSize: 12, marginTop: 4, color: "#9db8c8" }}>
            sim {latest?.simSeconds ?? "—"}s · foot_contacts {latest?.footContacts ?? "—"} ·
            supported_step {latest?.supportedStep ?? "—"} · climb {latest?.climb ?? "—"}m
          </div>
          {live?.policy && (
            <div style={{ fontSize: 12, marginTop: 6, color: "#86c686" }}>
              直播中 {live.policy} · t={live.t}s · x={live.x}m · z={live.z}m
            </div>
          )}
        </div>

        <div style={card}>
          <div style={{ fontSize: 13, color: "#8ab4c8", marginBottom: 6 }}>score 走势（近 40 轮）</div>
          {spark(rounds.map((r) => r.score))}
        </div>
        <div style={card}>
          <div style={{ fontSize: 13, color: "#8ab4c8", marginBottom: 6 }}>peak_climb 走势</div>
          {spark(rounds.map((r) => r.climb))}
        </div>
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <div style={card}>
          <div style={{ fontSize: 13, color: "#8ab4c8", marginBottom: 6 }}>实时渲染（最新冠军回放）</div>
          <img
            src={`/api/quad-train/frame?cb=${frameTick}`}
            alt="live"
            style={{ width: 640, maxWidth: "100%", borderRadius: 6, background: "#0c0f13", display: "block" }}
            onError={(e) => { (e.target as HTMLImageElement).style.visibility = "hidden"; }}
            onLoad={(e) => { (e.target as HTMLImageElement).style.visibility = "visible"; }}
          />
        </div>
        <div style={card}>
          <div style={{ fontSize: 13, color: "#8ab4c8", marginBottom: 6 }}>最新 reach 视频</div>
          <video
            ref={videoRef}
            key={videoTick}
            src={`/api/quad-train/video?cb=${videoTick}`}
            controls
            style={{ width: 640, maxWidth: "100%", borderRadius: 6, background: "#000", display: "block" }}
          />
        </div>
      </div>

      <div style={card}>
        <div style={{ fontSize: 13, color: "#8ab4c8", marginBottom: 6 }}>autopilot 日志</div>
        <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", color: "#b8cdd8" }}>{status.logTail || "—"}</pre>
      </div>
    </div>
  );
}
