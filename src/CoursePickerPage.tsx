import { useMemo, useState, type CSSProperties } from "react";
import {
  recommendCourseVideos,
  type CourseQuerySpec,
  type CourseSchool,
  type CourseTopic,
  type CourseVideo,
} from "./coursePickerApi";
import { musicRoomCoverSrc } from "./musicRoomApi";

const ACCENT = "#2f6fed";
const SHOWN_STORAGE_KEY = "course-picker-shown-v1";

const SCHOOL_OPTIONS: Record<CourseSchool, string> = {
  any: "名校综合",
  mit: "麻省理工",
  stanford: "斯坦福",
  xjtu: "西安交大",
};

const TOPIC_OPTIONS: Record<CourseTopic, string> = {
  mixed: "机械 + AI + 机器人",
  mechanical: "机械原理/机械设计",
  ai: "人工智能/机器学习",
  robotics: "机器人结构",
  legged: "足式机器人/爬楼梯",
  mechanism: "机构运动动画",
};

const QUICK_PRESETS: {
  label: string;
  desc: string;
  school: CourseSchool;
  topic: CourseTopic;
  requirement?: string;
}[] = [
  { label: "名校综合选课", desc: "MIT / 斯坦福 / 西安交大混合", school: "any", topic: "mixed" },
  { label: "麻省理工机械", desc: "偏机械工程与制造基础", school: "mit", topic: "mechanical" },
  { label: "斯坦福 AI", desc: "机器学习 / 人工智能名课", school: "stanford", topic: "ai" },
  { label: "西安交大机械原理", desc: "国内名校系统课", school: "xjtu", topic: "mechanical" },
  { label: "机器人结构", desc: "机械臂 / 机构 / 本体设计", school: "any", topic: "robotics", requirement: "机器人结构设计、机械臂机构、机器人学" },
  { label: "足式机器人专题", desc: "步态 / 稳定性 / 爬楼梯", school: "any", topic: "legged", requirement: "足式机器人 步态 爬楼梯 支撑多边形 ZMP 运动学" },
  { label: "机械原理动画", desc: "四杆 / 凸轮 / 齿轮机构", school: "any", topic: "mechanism", requirement: "机械原理 机构运动动画 四杆机构 凸轮 齿轮" },
];

type CuratedCourseLink = {
  title: string;
  source: string;
  url: string;
  desc: string;
  tag: "官方课程" | "视频列表" | "B站";
};

const CURATED_COURSE_CATEGORIES: {
  label: string;
  desc: string;
  links: CuratedCourseLink[];
}[] = [
  {
    label: "足式机器人公开课",
    desc: "固定参考链接：配合「足式机器人：从站稳到爬楼梯」专题使用",
    links: [
      {
        title: "Modern Robotics: Mechanics, Planning, and Control",
        source: "Northwestern",
        url: "https://hades.mech.northwestern.edu/index.php/Modern_Robotics",
        desc: "机器人运动学、动力学、规划与控制主线教材课",
        tag: "官方课程",
      },
      {
        title: "Modern Robotics 全部视频",
        source: "Northwestern / YouTube",
        url: "https://www.youtube.com/playlist?list=PLggLP4f-rq02vX0OQQ5vrCxbJrzamYDfx",
        desc: "配套完整视频播放列表，适合按章节系统补基础",
        tag: "视频列表",
      },
      {
        title: "Underactuated Robotics（2022）",
        source: "MIT OCW / Russ Tedrake",
        url: "https://ocw.mit.edu/courses/6-832-underactuated-robotics-spring-2022/",
        desc: "欠驱动系统、行走、跑步、轨迹优化与学习的理论主课",
        tag: "官方课程",
      },
      {
        title: "Underactuated Robotics（2009 完整视频）",
        source: "MIT OCW",
        url: "https://ocw.mit.edu/courses/6-832-underactuated-robotics-spring-2009/video_galleries/video-lectures/",
        desc: "Lecture 11/12 Walking、Lecture 13 Running 可直接对应爬楼理论",
        tag: "视频列表",
      },
      {
        title: "Optimal Control 16-745 Lectures",
        source: "CMU",
        url: "https://optimalcontrol.ri.cmu.edu/lectures/",
        desc: "Hybrid Systems and Legged Robots、Walking with QPs 等进阶材料",
        tag: "官方课程",
      },
      {
        title: "Legged Robotics / Legged Locomotion",
        source: "UIC / Pranav A. Bhounsule",
        url: "https://pab47.github.io/legs.html",
        desc: "被动行走、SLIP、跳跃与 CoppeliaSim 仿真，直觉入门很好",
        tag: "官方课程",
      },
      {
        title: "Autonomous Mobile Robots",
        source: "ETH Zürich",
        url: "https://online.ethz.ch/courses/course-v1:ETH+AMRx_FS2021+2021-T1/about",
        desc: "移动机器人大图景：轮式、腿式、无人机、感知与规划",
        tag: "官方课程",
      },
      {
        title: "斯坦福大学公开课——机器人学",
        source: "B站搬运",
        url: "https://www.bilibili.com/video/BV16s411q7o7/",
        desc: "运动学、动力学、轨迹生成、机械臂控制等经典内容",
        tag: "B站",
      },
      {
        title: "足式机器人公开课",
        source: "B站搬运",
        url: "https://www.bilibili.com/video/BV1wb411J7BD/",
        desc: "动物运动、行走/奔跑模板、四足/六足/双足移动",
        tag: "B站",
      },
      {
        title: "机器人基础原理",
        source: "东北大学 / B站",
        url: "https://www.bilibili.com/video/BV184411i7wb/",
        desc: "中文系统课：齐次变换、正逆运动学、雅可比、动力学",
        tag: "B站",
      },
      {
        title: "高等机器人控制",
        source: "南方科技大学 / B站",
        url: "https://www.bilibili.com/video/BV1CY411V74R/",
        desc: "旋量、指数积、多刚体动力学与现代机器人控制",
        tag: "B站",
      },
    ],
  },
];

function readShownBvids(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SHOWN_STORAGE_KEY) || "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string" && x.startsWith("BV")).slice(0, 80);
  } catch {
    return [];
  }
}

function rememberShownBvids(videos: CourseVideo[]) {
  try {
    const merged: string[] = [];
    for (const bvid of [...videos.map((v) => v.bvid), ...readShownBvids()]) {
      if (!merged.includes(bvid)) merged.push(bvid);
    }
    window.localStorage.setItem(SHOWN_STORAGE_KEY, JSON.stringify(merged.slice(0, 80)));
  } catch {
    // 本地记忆写不进不影响选课
  }
}

function clearShownBvids() {
  try {
    window.localStorage.removeItem(SHOWN_STORAGE_KEY);
  } catch {
    // 忽略
  }
}

const chipBase: CSSProperties = {
  border: "1px solid #d7deeb",
  background: "#fff",
  color: "#33415c",
  borderRadius: 999,
  padding: "5px 11px",
  fontSize: 12,
  cursor: "pointer",
};

function chipStyle(active: boolean): CSSProperties {
  return {
    ...chipBase,
    border: `1px solid ${active ? ACCENT : "#d7deeb"}`,
    background: active ? "#eaf1ff" : "#fff",
    color: active ? ACCENT : "#33415c",
    fontWeight: active ? 600 : 400,
  };
}

function bilibiliUrl(bvid: string): string {
  return `https://www.bilibili.com/video/${encodeURIComponent(bvid)}`;
}

function fmtCourseDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (!s) return "时长未知";
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return m ? `${h}小时${m}分` : `${h}小时`;
  }
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** AI 选课：像 AI 选歌一样一次挑 5~10 个真实可看的机械/AI/机器人课程视频 */
export default function CoursePickerPage() {
  const [school, setSchool] = useState<CourseSchool>("any");
  const [topic, setTopic] = useState<CourseTopic>("mixed");
  const [count, setCount] = useState(8);
  const [requirement, setRequirement] = useState("");
  const [videos, setVideos] = useState<CourseVideo[]>([]);
  const [queries, setQueries] = useState<CourseQuerySpec[]>([]);
  const [selectedBvid, setSelectedBvid] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [model, setModel] = useState("");
  const [round, setRound] = useState(0);

  const selected = useMemo(
    () => videos.find((v) => v.bvid === selectedBvid) ?? null,
    [videos, selectedBvid],
  );

  async function recommend(overrides: {
    school?: CourseSchool;
    topic?: CourseTopic;
    requirement?: string;
  } = {}) {
    if (loading) return;
    const effectiveSchool = overrides.school ?? school;
    const effectiveTopic = overrides.topic ?? topic;
    const effectiveRequirement = overrides.requirement ?? requirement;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const res = await recommendCourseVideos({
        school: effectiveSchool,
        topic: effectiveTopic,
        count,
        requirement: effectiveRequirement,
        avoid: videos.map((v) => v.title).slice(0, 12),
        avoidBvids: readShownBvids().slice(0, 60),
      });
      if (!res.ok || !res.videos?.length) throw new Error(res.message || "AI 选课失败");
      setVideos(res.videos);
      setQueries(res.queries ?? []);
      setSelectedBvid(res.videos[0].bvid);
      setModel(res.model || "");
      setRound((n) => n + 1);
      rememberShownBvids(res.videos);
      const warn = res.warnings?.filter(Boolean).slice(0, 2).join("；");
      setNotice(
        `${res.aiPlanned ? "AI 已按名校与方向重新规划" : "AI 规划不可用，已用内置名校路线"}，本批 ${res.videos.length} 个视频${warn ? `；${warn}` : ""}`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  function applyPreset(preset: (typeof QUICK_PRESETS)[number]) {
    setSchool(preset.school);
    setTopic(preset.topic);
    setRequirement(preset.requirement ?? "");
    void recommend({ school: preset.school, topic: preset.topic, requirement: preset.requirement ?? "" });
  }

  return (
    <div style={{ padding: "16px 20px 44px", maxWidth: 1180, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>AI 选课</div>
        <span style={{ fontSize: 12, color: "#68758f" }}>
          一次找 5~10 个名校机械 / 人工智能 / 机器人 / 足式机器人视频，点卡片直接看
        </span>
        <div style={{ flex: 1 }} />
        <select
          value={count}
          onChange={(e) => setCount(Number(e.target.value))}
          style={{ padding: "5px 8px", border: "1px solid #cfd7e6", borderRadius: 7, fontSize: 12 }}
        >
          <option value={5}>5 个/批</option>
          <option value={8}>8 个/批</option>
          <option value={10}>10 个/批</option>
        </select>
        <button
          type="button"
          onClick={() => void recommend()}
          disabled={loading}
          style={{
            border: "none",
            borderRadius: 8,
            padding: "7px 14px",
            fontSize: 13,
            fontWeight: 600,
            color: "#fff",
            background: loading ? "#91a9d8" : ACCENT,
            cursor: loading ? "default" : "pointer",
          }}
        >
          {loading ? "AI 正在选课…" : videos.length ? "换一批" : "开始 AI 选课"}
        </button>
      </div>

      <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(158px, 1fr))", gap: 8 }}>
        {QUICK_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            disabled={loading}
            onClick={() => applyPreset(preset)}
            style={{
              textAlign: "left",
              border: "1px solid #dfe5ef",
              borderRadius: 10,
              background: "#fff",
              padding: "9px 10px",
              cursor: loading ? "default" : "pointer",
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 650, color: "#243047" }}>{preset.label}</div>
            <div style={{ marginTop: 3, fontSize: 11, color: "#7a869f", lineHeight: 1.35 }}>{preset.desc}</div>
          </button>
        ))}
      </div>

      {CURATED_COURSE_CATEGORIES.map((category) => (
        <section key={category.label} style={{ marginTop: 12, padding: 12, border: "1px solid #dfe6f2", borderRadius: 10, background: "#fff" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: "#243047" }}>{category.label}</div>
            <div style={{ fontSize: 11, color: "#7a869f" }}>{category.desc}</div>
            <div style={{ flex: 1 }} />
            <span style={{ fontSize: 11, color: ACCENT }}>{category.links.length} 个链接</span>
          </div>
          <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: 8 }}>
            {category.links.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: "block",
                  border: "1px solid #e1e7f0",
                  borderRadius: 9,
                  padding: "9px 10px",
                  background: "#fbfcff",
                  color: "inherit",
                  textDecoration: "none",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 650, color: "#243047", lineHeight: 1.35 }}>{link.title}</span>
                  <div style={{ flex: 1 }} />
                  <span
                    style={{
                      flex: "0 0 auto",
                      fontSize: 10,
                      color: link.tag === "B站" ? "#d4567a" : ACCENT,
                      background: link.tag === "B站" ? "#fff0f5" : "#edf3ff",
                      border: `1px solid ${link.tag === "B站" ? "#f4c6d8" : "#d5e2fb"}`,
                      borderRadius: 999,
                      padding: "2px 6px",
                    }}
                  >
                    {link.tag}
                  </span>
                </div>
                <div style={{ marginTop: 4, fontSize: 11, color: "#68758f" }}>{link.source}</div>
                <div style={{ marginTop: 5, fontSize: 11, color: "#536786", lineHeight: 1.45 }}>{link.desc}</div>
              </a>
            ))}
          </div>
        </section>
      ))}

      <div style={{ marginTop: 12, padding: 12, border: "1px solid #e2e7f0", borderRadius: 10, background: "#fbfcff" }}>
        <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: "#68758f", width: 54 }}>学校</span>
          {(Object.keys(SCHOOL_OPTIONS) as CourseSchool[]).map((key) => (
            <button key={key} type="button" style={chipStyle(school === key)} onClick={() => setSchool(key)}>
              {SCHOOL_OPTIONS[key]}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center", marginTop: 9 }}>
          <span style={{ fontSize: 12, color: "#68758f", width: 54 }}>方向</span>
          {(Object.keys(TOPIC_OPTIONS) as CourseTopic[]).map((key) => (
            <button key={key} type="button" style={chipStyle(topic === key)} onClick={() => setTopic(key)}>
              {TOPIC_OPTIONS[key]}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
          <input
            value={requirement}
            onChange={(e) => setRequirement(e.target.value)}
            placeholder="补充要求（可空）：比如 机器人机构 / 齿轮 / CS229 / 四杆机构"
            style={{
              flex: 1,
              minWidth: 220,
              padding: "7px 10px",
              fontSize: 12,
              border: "1px solid #cfd7e6",
              borderRadius: 8,
            }}
          />
          <button
            type="button"
            onClick={() => {
              clearShownBvids();
              setNotice("已清空「换一批」避重记忆");
            }}
            style={{ ...chipBase, borderRadius: 8 }}
          >
           清空避重记忆
          </button>
        </div>
      </div>

      {loading ? (
        <div style={{ marginTop: 12, padding: "10px 12px", fontSize: 12, color: "#35527f", background: "#eef4ff", border: "1px solid #cbdcff", borderRadius: 8 }}>
          AI 正在规划名校检索词，并到 B 站逐个验证真实视频；B 站搜索有限流，一批通常要等 20~60 秒。
        </div>
      ) : null}
      {error ? (
        <div style={{ marginTop: 12, padding: "10px 12px", fontSize: 12, color: "#9c2f2f", background: "#fff0f0", border: "1px solid #f1c4c4", borderRadius: 8 }}>
          {error}
        </div>
      ) : null}
      {notice ? (
        <div style={{ marginTop: 12, padding: "9px 12px", fontSize: 12, color: "#4c617f", background: "#f4f7fb", border: "1px solid #dfe6f2", borderRadius: 8 }}>
          {notice}{model ? ` · 模型 ${model}` : ""}{round ? ` · 第 ${round} 批` : ""}
        </div>
      ) : null}

      {queries.length ? (
        <div style={{ marginTop: 10, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 11, color: "#7a869f" }}>本批检索方向</span>
          {queries.map((q) => (
            <span key={q.query} title={q.reason || q.query} style={{ fontSize: 11, color: "#35527f", background: "#edf3ff", border: "1px solid #d5e2fb", borderRadius: 999, padding: "3px 8px" }}>
              {q.query}
            </span>
          ))}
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
              {selected.author || "未知 UP"}{selected.durationSec ? ` · ${fmtCourseDuration(selected.durationSec)}` : ""}
            </span>
            <div style={{ flex: 1 }} />
            <a href={bilibiliUrl(selected.bvid)} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: ACCENT, textDecoration: "none" }}>
              到 B 站打开
            </a>
          </div>
        </div>
      ) : null}

      {videos.length ? (
        <div style={{ marginTop: 14, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(245px, 1fr))", gap: 12 }}>
          {videos.map((video) => {
            const active = video.bvid === selectedBvid;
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
                  {cover ? (
                    <img src={cover} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                  ) : null}
                  <span style={{ position: "absolute", left: 8, top: 8, fontSize: 11, color: "#fff", background: "rgba(0,0,0,.58)", borderRadius: 999, padding: "2px 7px" }}>
                    #{video.rank || "-"}
                  </span>
                  <span style={{ position: "absolute", right: 8, bottom: 8, fontSize: 11, color: "#fff", background: "rgba(0,0,0,.62)", borderRadius: 5, padding: "2px 5px" }}>
                    {fmtCourseDuration(video.durationSec || 0)}
                  </span>
                </div>
                <div style={{ padding: "9px 10px 10px" }}>
                  <div style={{ fontSize: 13, fontWeight: 650, lineHeight: 1.38, minHeight: 36, color: "#1f2a3d" }}>{video.title}</div>
                  <div style={{ marginTop: 5, fontSize: 11, color: "#78859c", display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span>{video.author || "未知 UP"}</span>
                    {video.school ? <span>· {video.school}</span> : null}
                    {video.topic ? <span>· {video.topic}</span> : null}
                  </div>
                  {video.reason ? (
                    <div style={{ marginTop: 6, fontSize: 11, color: "#536786", lineHeight: 1.45, background: "#f5f7fb", borderRadius: 7, padding: "6px 7px" }}>
                      {video.reason}
                    </div>
                  ) : null}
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
          点「开始 AI 选课」或上面的快捷方向。AI 会先拟检索词，再验证真实视频；默认一批 8 个。
        </div>
      ) : null}
    </div>
  );
}
