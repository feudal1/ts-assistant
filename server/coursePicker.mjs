import { chatWithFallback, extractJson } from "./kaoyanQuiz.mjs";
import { biliSearchVideo } from "./musicRoom.mjs";

/**
 * AI 选课（/api/course-picker/*）：
 * AI 先给出 3~4 个名校/方向检索词，再用 B 站搜索验证真实视频，
 * 本地按学校、方向、时长和标题相关性去重排序，一次返回 5~10 个视频。
 * 这样比让 AI 直接编视频名可靠：返回的每一条都确实能在 B 站搜到。
 */

const MIN_COUNT = 5;
const MAX_COUNT = 10;
const DEFAULT_COUNT = 8;
const MAX_QUERY_SPECS = 5;

const TOPIC_LABELS = {
  mixed: "机械、人工智能、机器人结构综合",
  mechanical: "机械原理 / 机械设计",
  ai: "人工智能 / 机器学习",
  robotics: "机器人结构 / 机器人学",
  legged: "足式机器人 / 步态与爬楼梯",
  mechanism: "机构运动与机械原理动画",
};

const SCHOOL_LABELS = {
  any: "麻省理工、斯坦福、西安交通大学等名校",
  mit: "麻省理工学院 MIT",
  stanford: "斯坦福大学 Stanford",
  xjtu: "西安交通大学",
};

function clampCount(raw) {
  const n = Math.round(Number(raw) || DEFAULT_COUNT);
  return Math.min(MAX_COUNT, Math.max(MIN_COUNT, n));
}

function cleanText(raw, max = 120) {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function uniqSpecs(specs) {
  const out = [];
  const seen = new Set();
  for (const spec of specs) {
    const query = cleanText(spec?.query, 80);
    if (!query) continue;
    const key = query.toLowerCase().replace(/\s+/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      query,
      school: cleanText(spec?.school, 40),
      topic: cleanText(spec?.topic, 50),
      reason: cleanText(spec?.reason, 140),
    });
    if (out.length >= MAX_QUERY_SPECS) break;
  }
  return out;
}

function fallbackQuerySpecs(topic, school, requirement) {
  const custom = cleanText(requirement, 80);
  if (custom) {
    if (topic === "legged") {
      return uniqSpecs([
        { query: `${custom} 公开课`, school: "名校", topic: "足式机器人", reason: "按你的补充要求找足式机器人正式课程" },
        { query: "足式机器人 公开课 mobility locomotion", school: "通用", topic: "足式机器人", reason: "直奔腿式移动、步态与稳定性" },
        { query: "四足机器人 步态 爬楼梯 公开课", school: "通用", topic: "足式机器人", reason: "围绕爬楼梯场景找课" },
        { query: "MIT 欠驱动机器人 walking running 公开课", school: "MIT", topic: "足式机器人", reason: "补行走/跑步动态与稳定性理论" },
        { query: custom, school: "名校", topic: "自定义", reason: "保留原始关键词，防止漏掉精确匹配" },
      ]);
    }
    return uniqSpecs([
      { query: `${custom} 公开课`, school: "名校", topic: "自定义", reason: "按你的补充要求找正式课程" },
      { query: `${custom} 机械`, school: "名校", topic: "机械", reason: "补充机械方向相关内容" },
      { query: `${custom} 机器人`, school: "名校", topic: "机器人", reason: "补充机器人方向相关内容" },
      { query: custom, school: "名校", topic: "自定义", reason: "保留原始关键词，防止漏掉精确匹配" },
    ]);
  }

  const specs = [];
  if (school === "mit" || school === "any") {
    if (topic === "ai") specs.push({ query: "MIT 6.034 人工智能 公开课", school: "MIT", topic: "人工智能", reason: "麻省理工经典 AI 课，体系完整" });
    else if (topic === "robotics") specs.push({ query: "MIT 机器人学 公开课 机械臂", school: "MIT", topic: "机器人", reason: "偏机器人学和机械臂结构" });
    else if (topic === "legged") specs.push({ query: "MIT 欠驱动机器人 walking running 公开课", school: "MIT", topic: "足式机器人", reason: "MIT 欠驱动机器人课含行走/跑步动态，适合补爬楼底层理论" });
    else specs.push({ query: "麻省理工 机械设计 公开课", school: "MIT", topic: "机械", reason: "麻省理工机械设计名校课" });
  }
  if (school === "stanford" || school === "any") {
    if (topic === "mechanical" || topic === "mechanism") specs.push({ query: "斯坦福 机械工程 机器人 公开课", school: "Stanford", topic: "机械/机器人", reason: "斯坦福工科视角补充机械与机器人" });
    else if (topic === "robotics" || topic === "legged") specs.push({ query: "Stanford CS223A 机器人学", school: "Stanford", topic: "机器人", reason: "斯坦福机器人学经典课程，先补运动学/动力学底座" });
    else specs.push({ query: "斯坦福 CS229 机器学习 公开课", school: "Stanford", topic: "人工智能", reason: "斯坦福机器学习代表课程" });
  }
  if (school === "xjtu" || school === "any") {
    specs.push({ query: "机械设计基础 西安交通大学 精品课", school: "西安交通大学", topic: "机械原理", reason: "西安交大机械设计基础精品课，覆盖机械原理+机械设计" });
  }
  if (topic === "mechanical" || topic === "mechanism" || topic === "mixed") {
    specs.push({ query: "机械原理 机构运动 动画 四杆机构", school: "通用", topic: "机械原理", reason: "用动画直观看懂机构运动" });
  }
  if (topic === "robotics" || topic === "mixed") {
    specs.push({ query: "机器人结构设计 机械臂 机构", school: "通用", topic: "机器人结构", reason: "补机器人本体结构和机构设计" });
  }
  if (topic === "legged") {
    specs.push({ query: "足式机器人 公开课 mobility locomotion", school: "通用", topic: "足式机器人", reason: "直奔腿式移动、步态与稳定性" });
    specs.push({ query: "四足机器人 步态 爬楼梯 公开课", school: "通用", topic: "足式机器人", reason: "围绕用户关心的爬楼梯场景找课" });
    specs.push({ query: "机器人基础原理 公开课 运动学 动力学", school: "通用", topic: "机器人学", reason: "补正逆运动学和动力学底座" });
  }
  if (topic === "ai" && specs.length < MAX_QUERY_SPECS) {
    specs.push({ query: "人工智能基础 公开课 名校", school: "名校", topic: "人工智能", reason: "补一门 AI 基础课打体系" });
  }
  return uniqSpecs(specs);
}

function specMatchesSchool(spec, school) {
  if (school === "any") return true;
  const text = `${spec.school || ""} ${spec.query || ""}`.toLowerCase();
  const hasMit = /mit|麻省理工/.test(text);
  const hasStanford = /stanford|斯坦福/.test(text);
  const hasXjtu = /西安交通|西交大|xjtu/.test(text);
  if (school === "mit") return hasMit || (!hasStanford && !hasXjtu);
  if (school === "stanford") return hasStanford || (!hasMit && !hasXjtu);
  if (school === "xjtu") return hasXjtu || (!hasMit && !hasStanford);
  return true;
}

function specMatchesTopic(spec, topic, requirement) {
  if (topic === "mixed" || requirement) return true;
  const text = `${spec.topic || ""} ${spec.query || ""}`;
  const hasMech = /机械|机构|连杆|凸轮|齿轮|轮系|力学|制造/i.test(text);
  const hasAi = /人工智能|机器学习|深度学习|神经网络|\bai\b/i.test(text);
  const hasRobot = /机器人|机械臂|robot/i.test(text);
  if (topic === "mechanical" || topic === "mechanism") return hasMech && !hasAi;
  if (topic === "ai") return hasAi;
  if (topic === "robotics") return hasRobot || /机器人结构|机械臂|本体设计/i.test(text);
  if (topic === "legged") {
    return hasRobot || /足式|四足|六足|双足|步态|行走|爬楼梯|locomotion|mobility|walking|running|legged/i.test(text);
  }
  return true;
}

const PLANNER_SYSTEM =
  "你是名校工科课程的 AI 选课助手，服务对象是想学机械、人工智能和机器人结构的用户。" +
  "优先围绕麻省理工学院 MIT、斯坦福大学 Stanford、西安交通大学等名校课程，也可以补少量高质量机械原理/机构动画视频。" +
  "你的任务不是编视频标题，而是给出能在 B 站搜到真实视频的搜索词。" +
  "搜索词必须具体、短、可检索，尽量包含学校名+完整课程名/方向名；不要给泛泛的单个词，也不要只给容易撞名的课程编号。" +
  "可用的稳妥方向示例：『机械设计基础 西安交通大学 精品课』、『麻省理工 机械设计 公开课』、『斯坦福 CS223A 机器人学』、『斯坦福 CS229 机器学习』、『MIT 6.034 人工智能』、『MIT 欠驱动机器人 walking running』、『足式机器人 公开课 mobility locomotion』、『机械原理 连杆机构 动画』。" +
  "只返回一个 JSON 对象，格式：{\"queries\":[{\"query\":\"B站搜索词\",\"school\":\"学校\",\"topic\":\"方向\",\"reason\":\"一句话为什么值得学\"}]}，最多 5 条。";

function withTimeout(promise, ms, message) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function planQueries({ topic, school, requirement, count, avoidTitles }) {
  const fallback = fallbackQuerySpecs(topic, school, requirement);
  const user = [
    `【选课方向】${TOPIC_LABELS[topic] || TOPIC_LABELS.mixed}`,
    `【学校偏好】${SCHOOL_LABELS[school] || SCHOOL_LABELS.any}`,
    `【目标数量】最终要选出 ${count} 个视频`,
    requirement ? `【用户补充】${requirement}` : "【用户补充】无",
    avoidTitles?.length ? `【最近已推荐，尽量避开】${avoidTitles.join("；")}` : "【最近已推荐】无",
    "请给 3~5 条互补的 B 站搜索词：学校课、AI 课、机器人结构、机械原理/机构视频要搭配开。只返回 JSON。",
  ].join("\n");
  try {
    const { content, model } = await withTimeout(
      chatWithFallback({ system: PLANNER_SYSTEM, user }),
      24_000,
      "AI 选课规划超时",
    );
    const j = extractJson(content);
    const planned = uniqSpecs(Array.isArray(j.queries) ? j.queries : []);
    if (planned.length) {
      const merged = uniqSpecs([...planned, ...fallback]);
      return { specs: merged.slice(0, MAX_QUERY_SPECS), model, aiPlanned: true };
    }
  } catch {
    // AI 规划失败时用内置名校路线兜底，页面仍然能出结果
  }
  return { specs: fallback.slice(0, MAX_QUERY_SPECS), model: "", aiPlanned: false };
}

const BAD_TITLE_RE = /(reaction|鬼畜|翻唱|MV|音乐|游戏实况|影视解说|开箱|带货|广告|营销|vlog|早教|积木|拼装玩具|剁手|思政|考研攻略)/i;
const GOOD_TITLE_RE = /(公开课|课程|lecture|course|机械|机构|机器人|人工智能|机器学习|深度学习|AI|结构|原理|MIT|麻省|斯坦福|西安交通|university)/i;
const MECH_TITLE_RE = /(机械原理|机械设计|机械工程|机械基础|机构|连杆|凸轮|齿轮|轮系|经典力学|飞行器制造|制造工程|设计与制造)/i;
const AI_TITLE_RE = /(人工智能|机器学习|深度学习|神经网络|计算机视觉|natural language|(?:^|[^a-z])ai(?:[^a-z]|$))/i;
const ROBOT_TITLE_RE = /(机器人|机械臂|robot)/i;
const LEGGED_TITLE_RE = /(足式|四足|六足|双足|步态|行走|爬楼梯|locomotion|mobility|walking|running|legged|quadruped|hexapod)/i;

/** B 站搜索常常按学校名返回同校其它学科（甚至思政/考研攻略）。
 *  这里按检索方向做硬过滤：机器人词必须真讲机器人，机械词必须真讲机械/机构。 */
function isPlausibleCourseVideo(video, spec) {
  const text = `${video.title} ${video.author || ""}`;
  if (BAD_TITLE_RE.test(text)) return false;
  const d = Number(video.durationSec) || 0;
  if (d > 0 && d < 90) return false;

  const needText = `${spec.query || ""} ${spec.topic || ""}`;
  const needRobot = /机器人|机械臂|robot/i.test(needText);
  const needAi = /人工智能|机器学习|深度学习|神经网络|\bai\b/i.test(needText);
  const needMech = /机械|机构|连杆|凸轮|齿轮|轮系|力学|制造/i.test(needText);
  if (needRobot && !ROBOT_TITLE_RE.test(text)) return false;
  if (needAi && !AI_TITLE_RE.test(text)) return false;
  if (needMech && !MECH_TITLE_RE.test(text)) return false;
  if (!needRobot && !needAi && !needMech && !GOOD_TITLE_RE.test(text)) return false;
  return true;
}

function scoreVideo(video, spec) {
  const text = `${video.title} ${video.author || ""}`.toLowerCase();
  let score = 0;
  if (/mit|麻省理工/.test(text)) score += 5;
  if (/stanford|斯坦福/.test(text)) score += 5;
  if (/西安交通|西交大|xjtu/.test(text)) score += 5;
  if (/(公开课|课程|lecture|course)/i.test(text)) score += 3;
  if (MECH_TITLE_RE.test(text)) score += 3;
  if (AI_TITLE_RE.test(text)) score += 3;
  if (ROBOT_TITLE_RE.test(text)) score += 3;
  if (LEGGED_TITLE_RE.test(text)) score += 3;
  if (GOOD_TITLE_RE.test(text)) score += 1;
  if (BAD_TITLE_RE.test(text)) score -= 8;

  const d = Number(video.durationSec) || 0;
  if (d >= 300 && d <= 7200) score += 2; // 5 分钟到 2 小时：课程/讲解都合适
  else if (d > 7200 && d <= 14400) score += 1; // 长合集也能看，但优先级稍低
  if (d > 0 && d < 120) score -= 4; // 太短多半不是课

  // 搜索词里的核心学科词在标题里也出现，额外加权（防止「飞行器制造」压过更对题的「机械设计基础」）
  const queryText = String(spec.query || "");
  for (const key of ["机械设计", "机械原理", "机器人学", "足式机器人", "四足机器人", "欠驱动机器人", "步态", "爬楼梯", "机器学习", "人工智能", "深度学习", "连杆机构", "四杆机构", "凸轮", "齿轮"]) {
    if (queryText.includes(key) && text.includes(key)) score += 4;
  }

  // 搜索词本身的学校/方向命中时给一点信任分，防止 B 站标题省略学校全名
  const specText = `${spec.school || ""} ${spec.topic || ""}`.toLowerCase();
  if (specText.includes("mit") && /mit|麻省/.test(text)) score += 1;
  if (specText.includes("stanford") && /stanford|斯坦福/.test(text)) score += 1;
  if (specText.includes("西安") && /西安交通|西交/.test(text)) score += 1;
  return score;
}

function dedupeVideos(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item?.video?.bvid || seen.has(item.video.bvid)) continue;
    seen.add(item.video.bvid);
    out.push(item);
  }
  return out;
}

async function searchSpecs(specs) {
  const settled = await Promise.allSettled(
    specs.map(async (spec) => ({
      spec,
      list: (await biliSearchVideo(spec.query)).slice(0, 10),
    })),
  );
  const errors = [];
  const items = [];
  for (const s of settled) {
    if (s.status !== "fulfilled") {
      errors.push(s.reason instanceof Error ? s.reason.message : String(s.reason));
      continue;
    }
    const relevant = s.value.list.filter((video) => isPlausibleCourseVideo(video, s.value.spec));
    if (!relevant.length) {
      errors.push(`「${s.value.spec.query}」前排结果偏离方向，已弃用`);
      continue;
    }
    for (const video of relevant) {
      items.push({
        video,
        spec: s.value.spec,
        score: scoreVideo(video, s.value.spec),
      });
    }
  }
  return { items: dedupeVideos(items), errors };
}

/** 同一门课在 B 站常有多个搬运/字幕版本：按课程号或「学科+学校」归并，避免一批里全是同一门。 */
function courseSignature(title) {
  const s = String(title || "").toLowerCase();
  const code = s.match(/\b(?:cs\s?-?\d{2,3}[a-z]?|\d+\.\d+[a-z]?)\b/i);
  if (code) return `code:${code[0].replace(/\s|-/g, "").toLowerCase()}`;
  const school = /mit|麻省理工/.test(s)
    ? "mit"
    : /stanford|斯坦福/.test(s)
      ? "stanford"
      : /西安交通|西交大|xjtu/.test(s)
        ? "xjtu"
        : "";
  let subject = "";
  if (/机械设计基础/.test(s)) subject = "机械设计基础";
  else if (/机械原理/.test(s)) subject = "机械原理";
  else if (/机器人学|机器人导论/.test(s)) subject = "机器人学";
  else if (/人工智能/.test(s)) subject = "人工智能";
  else if (/机器学习/.test(s)) subject = "机器学习";
  else if (/深度学习/.test(s)) subject = "深度学习";
  else if (/经典力学/.test(s)) subject = "经典力学";
  else if (/飞行器制造工程/.test(s)) subject = "飞行器制造工程";
  if (subject) return `${subject}:${school}`;
  return s
    .replace(/[【】\[\]()（）<>《》|｜_\-—:：,，.。!！?？\s]/g, "")
    .replace(/(完结|中英|双语|字幕|高清|公开课|课程|强推|极致中配)/g, "")
    .slice(0, 42);
}

function selectVideos(items, count) {
  const sorted = [...items].sort((a, b) => b.score - a.score || (b.video.durationSec || 0) - (a.video.durationSec || 0));
  const picked = [];
  const used = new Set();
  const usedSignatures = new Set();
  const perSpec = new Map();

  const tryPick = (item) => {
    if (picked.length >= count) return false;
    const bvid = item.video.bvid;
    if (used.has(bvid)) return false;
    const signature = courseSignature(item.video.title);
    if (signature && usedSignatures.has(signature)) return false;
    const key = item.spec.query;
    perSpec.set(key, (perSpec.get(key) || 0) + 1);
    used.add(bvid);
    if (signature) usedSignatures.add(signature);
    picked.push(item);
    return true;
  };

  // 先让每个检索方向出一个代表，保证一批里机械/AI/机器人/机构视频搭配开
  const bestBySpec = new Map();
  for (const item of sorted) {
    if (!bestBySpec.has(item.spec.query)) bestBySpec.set(item.spec.query, item);
  }
  for (const item of bestBySpec.values()) tryPick(item);

  // 再按分数补齐；每个检索方向先限 3 条，实在不够再放开
  for (const capPass of [3, 99]) {
    for (const item of sorted) {
      if (picked.length >= count) break;
      const key = item.spec.query;
      if ((perSpec.get(key) || 0) >= capPass) continue;
      tryPick(item);
    }
  }

  return picked.slice(0, count).map((item, index) => ({
    bvid: item.video.bvid,
    title: item.video.title,
    author: item.video.author || "",
    durationSec: item.video.durationSec || 0,
    cover: item.video.cover || "",
    query: item.spec.query,
    school: item.spec.school || "",
    topic: item.spec.topic || "",
    rank: index + 1,
    score: item.score,
    reason:
      item.spec.reason ||
      "名校/方向匹配度较高，适合加入这一批学习清单",
  }));
}

async function recommend(body) {
  const topic = Object.hasOwn(TOPIC_LABELS, body?.topic) ? body.topic : "mixed";
  const school = Object.hasOwn(SCHOOL_LABELS, body?.school) ? body.school : "any";
  const count = clampCount(body?.count);
  const requirement = cleanText(body?.requirement, 180);
  const avoid = Array.isArray(body?.avoid) ? body.avoid.map((x) => cleanText(x, 80)).filter(Boolean).slice(0, 30) : [];
  const avoidBvids = new Set(Array.isArray(body?.avoidBvids) ? body.avoidBvids.map((x) => cleanText(x, 20)).filter(Boolean).slice(0, 80) : []);

  const planned = await planQueries({ topic, school, requirement, count, avoidTitles: avoid });
  const fallbackSpecs = fallbackQuerySpecs(topic, school, requirement);
  const matches = (spec) => specMatchesSchool(spec, school) && specMatchesTopic(spec, topic, requirement);
  const querySpecs = uniqSpecs([
    ...planned.specs.filter(matches),
    ...fallbackSpecs.filter(matches),
  ]);
  const effectiveSpecs = (querySpecs.length ? querySpecs : fallbackSpecs).slice(0, MAX_QUERY_SPECS);

  let { items, errors } = await searchSpecs(effectiveSpecs);
  if (avoidBvids.size) items = items.filter((item) => !avoidBvids.has(item.video.bvid));

  // AI 检索词太偏导致不够 5 个时，用内置名校路线补搜；只补到够为止，避免 B 站限流白白等太久
  if (items.length < MIN_COUNT) {
    const already = new Set(effectiveSpecs.map((s) => s.query.toLowerCase()));
    const extras = fallbackSpecs.filter((s) => matches(s) && !already.has(s.query.toLowerCase()));
    if (extras.length) {
      const extraSearch = await searchSpecs(extras.slice(0, 2));
      items = dedupeVideos([...items, ...extraSearch.items]).filter((item) => !avoidBvids.has(item.video.bvid));
      errors = errors.concat(extraSearch.errors);
    }
  }

  const videos = selectVideos(items, count);
  if (!videos.length) {
    throw new Error(errors[0] || "B 站没有搜到合适的课程视频（可能限流，稍等再试）");
  }
  return {
    videos,
    queries: effectiveSpecs,
    model: planned.model,
    aiPlanned: planned.aiPlanned,
    warnings: errors.slice(0, 3),
  };
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(obj));
}

function readBodyJson(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("请求体太大"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new Error("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

export async function handleCoursePicker(req, res) {
  const url = new URL(req.url || "", "http://127.0.0.1");
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/course-picker/")) return false;

  try {
    if (req.method === "POST" && pathname === "/api/course-picker/recommend") {
      const body = await readBodyJson(req);
      const out = await recommend(body);
      sendJson(res, 200, { ok: true, ...out });
      return true;
    }
    sendJson(res, 404, { ok: false, message: `course-picker 没有这个接口：${req.method} ${pathname}` });
    return true;
  } catch (err) {
    sendJson(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    return true;
  }
}
