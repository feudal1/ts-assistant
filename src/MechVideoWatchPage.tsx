import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchMechLatestVideos, type MechVideoItem } from "./mechVideoWatchApi";
import { musicRoomCoverSrc } from "./musicRoomApi";

const ACCENT = "#2f6fed";
const PAGE_SIZE_OPTIONS = [1, 2, 3];

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

function fmtDateTime(unixSec: number): string {
  if (!unixSec) return "时间未知";
  const d = new Date(unixSec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtAgo(unixSec: number): string {
  if (!unixSec) return "时间未知";
  const diff = Math.max(0, Date.now() - unixSec * 1000);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return fmtDateTime(unixSec).slice(0, 10);
}

function fmtCount(n: number): string {
  const x = Number(n) || 0;
  if (x >= 10000) return `${(x / 10000).toFixed(x >= 100000 ? 0 : 1)}万`;
  return String(x);
}

function bilibiliUrl(bvid: string): string {
  return `https://www.bilibili.com/video/${encodeURIComponent(bvid)}/`;
}

function chipStyle(active: boolean) {
  return {
    border: `1px solid ${active ? ACCENT : "#d7dfec"}`,
    borderRadius: 999,
    padding: "4px 10px",
    fontSize: 12,
    color: active ? ACCENT : "#55637d",
    background: active ? "#edf4ff" : "#fff",
    cursor: "pointer",
  } as const;
}

type DurationFilter = "all" | "short" | "medium" | "long";

export default function MechVideoWatchPage() {
  const [videos, setVideos] = useState<MechVideoItem[]>([]);
  const [selectedBvid, setSelectedBvid] = useState("");
  const [inputQ, setInputQ] = useState("");
  const [searchQ, setSearchQ] = useState("");
  const [keyword, setKeyword] = useState("机械原理");
  const [pages, setPages] = useState(2);
  const [durationFilter, setDurationFilter] = useState<DurationFilter>("all");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fetchedAt, setFetchedAt] = useState("");

  const load = useCallback(async (opts: { refresh?: boolean; q?: string; pageCount?: number } = {}) => {
    const q = opts.q ?? searchQ;
    const pageCount = opts.pageCount ?? pages;
    setLoading(true);
    setError("");
    try {
      const res = await fetchMechLatestVideos({ q, pages: pageCount, refresh: !!opts.refresh });
      if (!res.ok || !res.videos) throw new Error(res.message || "获取机械原理最新视频失败");
      setVideos(res.videos);
      setKeyword(res.keyword || "机械原理");
      setFetchedAt(res.fetchedAt || "");
      setSelectedBvid((prev) => (prev && res.videos?.some((v) => v.bvid === prev) ? prev : res.videos?.[0]?.bvid || ""));
      const cacheNote = res.cached ? ` · ${res.stale ? "B站暂时拉不动，显示旧缓存" : "缓存"}${res.cacheAgeSec ? ` ${res.cacheAgeSec}s` : ""}` : "";
      setNotice(`按发布时间排序，共 ${res.videos.length} 条${cacheNote}${res.warning ? ` · ${res.warning}` : ""}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [pages, searchQ]);

  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    void loadRef.current();
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => void loadRef.current(), 6 * 60_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh]);

  const filteredVideos = useMemo(() => {
    if (durationFilter === "short") return videos.filter((v) => v.durationSec > 0 && v.durationSec < 600);
    if (durationFilter === "medium") return videos.filter((v) => v.durationSec >= 600 && v.durationSec <= 3600);
    if (durationFilter === "long") return videos.filter((v) => v.durationSec > 3600);
    return videos;
  }, [durationFilter, videos]);

  const selected = videos.find((v) => v.bvid === selectedBvid) || filteredVideos[0] || null;

  function submitSearch() {
    const q = inputQ.trim();
    setSearchQ(q);
    void load({ q, refresh: true, pageCount: pages });
  }

  return (
    <div style={{ padding: "16px 20px 44px", maxWidth: 1220, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 19, fontWeight: 750 }}>机械原理新片</div>
        <span style={{ fontSize: 12, color: "#68758f" }}>固定盯 B 站「机械原理」，按最新发布排序，点卡片直接看</span>
        <div style={{ flex: 1 }} />
        <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "#55637d", cursor: "pointer" }}>
          <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
          6 分钟自动刷新
        </label>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load({ refresh: true })}
          style={{
            border: "none",
            borderRadius: 8,
            padding: "7px 14px",
            fontSize: 13,
            fontWeight: 650,
            color: "#fff",
            background: loading ? "#91a9d8" : ACCENT,
            cursor: loading ? "default" : "pointer",
          }}
        >
          {loading ? "正在刷新…" : "刷新最新"}
        </button>
      </div>

      <div style={{ marginTop: 12, padding: 12, border: "1px solid #e2e7f0", borderRadius: 10, background: "#fbfcff" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: "#68758f" }}>搜索词</span>
          <span style={{ fontSize: 12, fontWeight: 700, color: "#243047", background: "#edf3ff", border: "1px solid #d5e2fb", borderRadius: 999, padding: "4px 9px" }}>
            {keyword}
          </span>
          <input
            value={inputQ}
            onChange={(e) => setInputQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitSearch();
            }}
            placeholder="追加细化词，可空：四杆机构 / 凸轮 / 齿轮 / 期末"
            style={{ flex: 1, minWidth: 230, padding: "7px 10px", fontSize: 12, border: "1px solid #cfd7e6", borderRadius: 8 }}
          />
          <button type="button" onClick={submitSearch} disabled={loading} style={{ ...chipStyle(false), borderRadius: 8 }}>
            按细化词查
          </button>
        </div>
        <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
          <span style={{ fontSize: 12, color: "#68758f", width: 54 }}>时长</span>
          <button type="button" style={chipStyle(durationFilter === "all")} onClick={() => setDurationFilter("all")}>全部</button>
          <button type="button" style={chipStyle(durationFilter === "short")} onClick={() => setDurationFilter("short")}>10 分钟内</button>
          <button type="button" style={chipStyle(durationFilter === "medium")} onClick={() => setDurationFilter("medium")}>10~60 分钟</button>
          <button type="button" style={chipStyle(durationFilter === "long")} onClick={() => setDurationFilter("long")}>1 小时以上</button>
          <span style={{ width: 10 }} />
          <span style={{ fontSize: 12, color: "#68758f" }}>抓取页数</span>
          {PAGE_SIZE_OPTIONS.map((n) => (
            <button
              key={n}
              type="button"
              style={chipStyle(pages === n)}
              onClick={() => {
                setPages(n);
                void load({ pageCount: n, refresh: true });
              }}
            >
              {n} 页
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div style={{ marginTop: 12, padding: "10px 12px", fontSize: 12, color: "#35527f", background: "#eef4ff", border: "1px solid #cbdcff", borderRadius: 8 }}>
          正在从 B 站按「最新发布」抓取；为避免风控，多页抓取会间隔几秒。
        </div>
      ) : null}
      {error ? (
        <div style={{ marginTop: 12, padding: "10px 12px", fontSize: 12, color: "#9c2f2f", background: "#fff0f0", border: "1px solid #f1c4c4", borderRadius: 8 }}>
          {error}
        </div>
      ) : null}
      {notice ? (
        <div style={{ marginTop: 12, padding: "9px 12px", fontSize: 12, color: "#4c617f", background: "#f4f7fb", border: "1px solid #dfe6f2", borderRadius: 8 }}>
          {notice}{fetchedAt ? ` · 抓取时间 ${new Date(fetchedAt).toLocaleString()}` : ""}
        </div>
      ) : null}

      {selected ? (
        <div style={{ marginTop: 14, border: "1px solid #dbe2ee", borderRadius: 12, overflow: "hidden", background: "#000", boxShadow: "0 5px 20px rgba(30,45,70,.08)" }}>
          <iframe
            key={selected.bvid}
            src={`https://player.bilibili.com/player.html?bvid=${encodeURIComponent(selected.bvid)}&autoplay=0&danmaku=0&high_quality=1`}
            allowFullScreen
            style={{ display: "block", width: "100%", aspectRatio: "16/9", border: "none", background: "#000" }}
            title={selected.title}
          />
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", background: "#fff", flexWrap: "wrap" }}>
            <span style={{ fontSize: 13, fontWeight: 650 }}>{selected.title}</span>
            <span style={{ fontSize: 11, color: "#7a869f" }}>
              {selected.author || "未知 UP"} · {fmtAgo(selected.pubdate)} · {fmtCount(selected.play)} 播放
            </span>
            <div style={{ flex: 1 }} />
            <a href={bilibiliUrl(selected.bvid)} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: ACCENT, textDecoration: "none" }}>
              去 B 站打开
            </a>
          </div>
        </div>
      ) : null}

      {filteredVideos.length ? (
        <div style={{ marginTop: 14, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(245px, 1fr))", gap: 12 }}>
          {filteredVideos.map((video, index) => {
            const active = video.bvid === selected?.bvid;
            const cover = musicRoomCoverSrc(video.cover);
            return (
              <div
                key={video.bvid}
                onClick={() => setSelectedBvid(video.bvid)}
                style={{
                  border: `1px solid ${active ? ACCENT : "#dfe5ef"}`,
                  borderRadius: 11,
                  overflow: "hidden",
                  background: active ? "#f4f8ff" : "#fff",
                  cursor: "pointer",
                  boxShadow: active ? "0 0 0 2px rgba(47,111,237,.10)" : "none",
                }}
              >
                <div style={{ position: "relative", aspectRatio: "16/9", background: "#111827" }}>
                  {cover ? <img src={cover} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : null}
                  <span style={{ position: "absolute", left: 8, top: 8, fontSize: 11, color: "#fff", background: "rgba(0,0,0,.58)", borderRadius: 999, padding: "2px 7px" }}>
                    新 #{index + 1}
                  </span>
                  <span style={{ position: "absolute", right: 8, bottom: 8, fontSize: 11, color: "#fff", background: "rgba(0,0,0,.62)", borderRadius: 5, padding: "2px 5px" }}>
                    {fmtDuration(video.durationSec)}
                  </span>
                </div>
                <div style={{ padding: "9px 10px 10px" }}>
                  <div style={{ fontSize: 13, fontWeight: 650, lineHeight: 1.38, minHeight: 36, color: "#1f2a3d" }}>{video.title}</div>
                  <div style={{ marginTop: 5, fontSize: 11, color: "#78859c", display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span>{video.author || "未知 UP"}</span>
                    <span>· {fmtAgo(video.pubdate)}</span>
                    <span title={fmtDateTime(video.pubdate)}>· {fmtDateTime(video.pubdate).slice(5)}</span>
                  </div>
                  <div style={{ marginTop: 6, fontSize: 11, color: "#8a96ad", display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <span>{fmtCount(video.play)} 播放</span>
                    <span>{fmtCount(video.videoReview)} 弹幕</span>
                    {video.typename ? <span>{video.typename}</span> : null}
                  </div>
                  <div style={{ marginTop: 7, display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 11, color: active ? ACCENT : "#78859c" }}>{active ? "正在播放" : "点击播放"}</span>
                    <div style={{ flex: 1 }} />
                    <a
                      href={bilibiliUrl(video.bvid)}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      style={{ fontSize: 11, color: ACCENT, textDecoration: "none" }}
                    >
                      B站页
                    </a>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : !loading ? (
        <div style={{ marginTop: 36, textAlign: "center", color: "#7a869f", fontSize: 13, lineHeight: 1.8 }}>
          这个时长范围暂时没有结果，换「全部」或刷新试试。
        </div>
      ) : null}
    </div>
  );
}
