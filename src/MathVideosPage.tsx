import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import { fetchMathVideoList, mathVideoFileUrl, type MathVideoItem } from "./mathVideosApi";

/**
 * 「教学视频」页：浏览/播放讲题视频仓库（phil_video_build 数学、mech_video_build 机械原理）
 * 生成的成片 mp4，外加服务器 .local/math-videos-online.json 里维护的在线视频
 * （mp4/m3u8 直链走 video 标签，B 站 bvid 嵌 player.bilibili.com 播放器）。
 * 列表与本地文件流来自 chat-proxy 的 /api/teaching-videos（带 Range，可拖进度条）。
 */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatDate(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function repoLabel(repo: string): string {
  if (repo === "mech_video_build") return "机械原理讲解";
  if (repo === "phil_video_build") return "数学精讲";
  if (repo === "daily_quiz") return "每日两题（本地）";
  if (repo === "online") return "在线视频";
  return repo;
}

/** 本地成片与在线直链共用的 video 播放器；m3u8 在非 Safari 上挂 hls.js */
function StreamVideo({ item }: { item: MathVideoItem }) {
  const ref = useRef<HTMLVideoElement>(null);
  const src = item.source === "url" && item.url ? item.url : mathVideoFileUrl(item.id);
  const isHls = /\.m3u8($|\?)/i.test(src);
  useEffect(() => {
    const el = ref.current;
    if (!el || !isHls || el.canPlayType("application/vnd.apple.mpegurl")) return;
    const hls = new Hls();
    hls.loadSource(src);
    hls.attachMedia(el);
    return () => hls.destroy();
  }, [src, isHls]);
  return (
    <video
      ref={ref}
      src={src}
      controls
      autoPlay
      style={{ display: "block", width: "100%", maxHeight: 560, aspectRatio: "16/9", background: "#000" }}
    />
  );
}

const CARD_BTN_BASE: React.CSSProperties = {
  padding: "5px 12px",
  fontSize: 12,
  borderRadius: 6,
  border: "1px solid #c9cdd4",
  background: "#fff",
  cursor: "pointer",
};

export default function MathVideosPage() {
  const [items, setItems] = useState<MathVideoItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchMathVideoList();
      const dailyMerged = /^(m1|mm1)\.mp4$/i;
      setItems(
        data.items.filter(
          (it) => it.repo !== "daily_quiz" || dailyMerged.test(it.file),
        ),
      );
      setHint("");
    } catch (e) {
      setHint(`读取 /api/teaching-videos 失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        it.lesson.toLowerCase().includes(q) ||
        it.repo.toLowerCase().includes(q),
    );
  }, [items, search]);

  const REPO_ORDER = ["daily_quiz", "phil_video_build", "mech_video_build", "mech_course_3d", "online"];

  /** 按仓库分组展示，组内按时间倒序 */
  const groups = useMemo(() => {
    const map = new Map<string, MathVideoItem[]>();
    for (const it of filtered) {
      const list = map.get(it.repo);
      if (list) list.push(it);
      else map.set(it.repo, [it]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => b.mtimeMs - a.mtimeMs);
    }
    return [...map.entries()].sort((a, b) => {
      const ia = REPO_ORDER.indexOf(a[0]);
      const ib = REPO_ORDER.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }, [filtered]);

  const selected = useMemo(
    () => items.find((it) => it.id === selectedId) ?? null,
    [items, selectedId],
  );

  return (
    <div style={{ padding: "16px 20px 40px", maxWidth: 1080, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 16, fontWeight: 600 }}>教学视频</div>
        <span style={{ fontSize: 12, color: "#86909c" }}>共 {items.length} 条</span>
        <div style={{ flex: 1 }} />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="搜索课名 / 目录 / 仓库"
          style={{
            width: 180,
            padding: "5px 8px",
            fontSize: 12,
            border: "1px solid #c9cdd4",
            borderRadius: 6,
          }}
        />
        <button type="button" onClick={() => void refresh()} style={CARD_BTN_BASE}>
          {loading ? "读取中…" : "刷新"}
        </button>
      </div>

      {hint ? (
        <div
          style={{
            marginTop: 12,
            padding: "10px 12px",
            fontSize: 12,
            color: "#8f5f0f",
            background: "#fff7e8",
            border: "1px solid #f3d19e",
            borderRadius: 8,
          }}
        >
          {hint}
        </div>
      ) : null}

      {selected ? (
        <div
          style={{
            marginTop: 14,
            border: "1px solid #e5e6eb",
            borderRadius: 10,
            overflow: "hidden",
            background: "#000",
          }}
        >
          {selected.source === "bilibili" && selected.bvid ? (
            <iframe
              key={selected.id}
              src={`https://player.bilibili.com/player.html?bvid=${encodeURIComponent(selected.bvid)}&autoplay=1&danmaku=0&high_quality=1`}
              allowFullScreen
              style={{ display: "block", width: "100%", aspectRatio: "16/9", border: "none", background: "#000" }}
            />
          ) : (
            <StreamVideo key={selected.id} item={selected} />
          )}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "8px 12px",
              background: "#fff",
              fontSize: 13,
            }}
          >
            <span style={{ fontWeight: 600 }}>{selected.title}</span>
            <span style={{ fontSize: 11, color: "#86909c" }}>
              {repoLabel(selected.repo)}
              {selected.lesson ? ` · ${selected.lesson}` : ""}
              {selected.size > 0 ? ` · ${formatSize(selected.size)}` : ""}
            </span>
          </div>
        </div>
      ) : null}

      {groups.map(([repo, list]) => (
        <div key={repo} style={{ marginTop: 18 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: "#4e5969", marginBottom: 8 }}>
            {repoLabel(repo)}（{list.length}）
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {list.map((it) => {
              const active = it.id === selectedId;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setSelectedId(active ? "" : it.id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    width: "100%",
                    textAlign: "left",
                    padding: "10px 12px",
                    fontSize: 13,
                    borderRadius: 8,
                    border: `1px solid ${active ? "#94bfff" : "#e5e6eb"}`,
                    background: active ? "#e8f3ff" : "#fff",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ fontSize: 16, flexShrink: 0 }}>▶</span>
                  <span style={{ fontWeight: 500 }}>{it.title}</span>
                  {it.lesson ? (
                    <span
                      style={{
                        flexShrink: 0,
                        fontSize: 11,
                        padding: "1px 6px",
                        borderRadius: 8,
                        background: "#eef1f6",
                        border: "1px solid #e5e6eb",
                        color: "#4e5969",
                      }}
                    >
                      {it.lesson}
                    </span>
                  ) : null}
                  <span style={{ flex: 1 }} />
                  <span style={{ flexShrink: 0, fontSize: 11, color: "#86909c" }}>
                    {it.source === "bilibili"
                      ? "B站 · 在线"
                      : it.source === "url"
                        ? "在线"
                        : `${formatSize(it.size)} · ${formatDate(it.mtimeMs)}`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {!loading && !hint && items.length === 0 ? (
        <div style={{ marginTop: 30, fontSize: 13, color: "#86909c", textAlign: "center" }}>
          没有找到成片 mp4（扫描 phil_video_build / mech_video_build / mech_course_3d 各课目录），在线视频在 .local/math-videos-online.json 里加
        </div>
      ) : null}
    </div>
  );
}
