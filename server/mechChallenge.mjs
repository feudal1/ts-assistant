import { chatOnce, chatWithFallback, extractJson, loadQuizTextCandidates } from "./kaoyanQuiz.mjs";
import { resolveSelection } from "./modelSettings.mjs";

/**
 * AI 机械轨迹需求题（/api/mech-challenge/generate）。
 * 与考研笔试题不同，这里出的是 Feudal3D 建模任务书：目标轨迹、约束、交付物与验收标准。
 */

const DIFFICULTY_CLAUSES = {
  easy: "简单：三维空间曲线但形状规则（螺旋线、倾斜平面闭合曲线、空间圆弧组合），单自由度空间机构或两轴复合运动即可实现",
  medium: "中等：空间轨迹要有明显三维特征（空间8字、升降+平移复合、扭转曲线、指定三个方向包围尺寸），需要空间连杆/万向节/凸轮组合调整才能满足",
  hard: "困难：空间轨迹、相位或速度要求有多个耦合条件，可出空间连杆/空间凸轮/齿轮连杆组合/简单并联机构，约束要可检查但不要把题出成无法完成",
};

const MECH_CHALLENGE_SYSTEM =
  "你是机械原理与机构学课程设计出题专家，专门为 Feudal3D 参数化建模练习出「机构空间轨迹需求题」。" +
  "题目不是理论问答，而是一份建模任务需求书：用户要用三维参数化零件、装配配合与电机仿真，设计并搭建一个机构，使指定点/执行端完成三维空间目标轨迹。" +
  "题目必须能落地建模：优先空间连杆（RSSR/万向节）、空间凸轮、螺旋进给与旋转复合、齿轮连杆组合、机器人臂/足端机构、简单并联平台；不要出平面四杆那种只在一个平面内运动的题，也不要出需要复杂控制系统、柔性体、流体或非标材料才能完成的题。" +
  "轨迹必须是真三维空间曲线：x、y、z 三个方向都要有明显变化（每个方向跨度至少 20mm），例如螺旋线、空间8字、倾斜闭合环、升降+摆动复合曲线；不允许所有点共面或退化成平面曲线。" +
  "轨迹要求必须具体：给三维坐标系（说明哪个轴竖直）、单位、目标曲线类型、关键参数方程或几何描述，并给正好 8 个按运动顺序排列的三维采样点（单位 mm，用 [x,y,z] 三元数组，不要写对象）。坐标尽量控制在各轴 ±180mm 内。" +
  "不要把完整尺寸解直接写给用户；referenceIdea 只给一种可选实现方向，供做完后对照。" +
  "验收标准必须量化，例如三维轨迹误差、各向行程、速度/相位、连续性、干涉、可仿真的整周运动。" +
  "为了快速出题，内容必须精炼：scenario/task/input 各不超过 90 字；constraints、deliverables、acceptance 各 3~4 条且每条不超过 55 字；hints 最多 3 条；referenceIdea 不超过 100 字；points 正好 8 个，数字最多 1 位小数。" +
  "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
  '{"title":"题目标题","mechanism":"建议机构类别","scenario":"应用情境","task":"核心建模任务","input":"主动件与运动输入","trajectory":{"frame":"三维坐标系与单位","type":"空间轨迹类型","equation":"参数方程或几何描述","points":[[0,0,0],[10,0,5]],"direction":"运动方向","phase":"相位/时间分配"},"constraints":["约束1"],"deliverables":["交付物1"],"acceptance":["验收标准1"],"hints":["提示1"],"referenceIdea":"参考实现方向"}';

function cleanText(raw, max = 400) {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanMultiline(raw, max = 1200) {
  return String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, max);
}

function cleanList(raw, maxItems = 8, maxLen = 180) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const text = cleanMultiline(item, maxLen);
    if (!text) continue;
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanPoints(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const x = Number(Array.isArray(item) ? item[0] : item?.x);
    const y = Number(Array.isArray(item) ? item[1] : item?.y);
    const z = Number(Array.isArray(item) ? item[2] : item?.z);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    // 兼容旧的二维题/模型漏写 z：按 0 收，但后面的三维校验会拦掉真平面题
    const pz = Number.isFinite(z) ? z : 0;
    const px = Math.max(-500, Math.min(500, x));
    const py = Math.max(-500, Math.min(500, y));
    const cz = Math.max(-500, Math.min(500, pz));
    const last = out[out.length - 1];
    // 去掉重复相邻点，防止轨迹图退化成一团
    if (last && Math.hypot(last.x - px, last.y - py, last.z - cz) < 0.01) continue;
    out.push({ x: Math.round(px * 10) / 10, y: Math.round(py * 10) / 10, z: Math.round(cz * 10) / 10 });
    if (out.length >= 24) break;
  }
  return out;
}

function normalizeDifficulty(raw) {
  return raw === "medium" || raw === "hard" ? raw : "easy";
}

/** 模型返回 JSON 的清洗与最低可用性校验；不合格时抛错让上层重试 */
export function finalizeMechChallenge(raw, { difficulty = "easy", model = "" } = {}) {
  const title = cleanText(raw?.title, 120);
  const task = cleanMultiline(raw?.task, 900);
  const trajectoryRaw = raw?.trajectory && typeof raw.trajectory === "object" ? raw.trajectory : {};
  const points = cleanPoints(trajectoryRaw.points);
  if (!title) throw new Error("模型返回缺少题目标题");
  if (!task) throw new Error("模型返回缺少建模任务");
  if (points.length < 6) throw new Error("模型返回的目标轨迹采样点不足");
  // 必须是真三维：x/y/z 三个方向都要有跨度，防止模型偷懒又出平面曲线
  const span = (k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k]));
  if (Math.min(span("x"), span("y"), span("z")) < 5) {
    throw new Error(`轨迹不是三维空间曲线（x/y/z 跨度 ${span("x").toFixed(1)}/${span("y").toFixed(1)}/${span("z").toFixed(1)}mm）`);
  }
  const constraints = cleanList(raw?.constraints, 8, 220);
  const deliverables = cleanList(raw?.deliverables, 8, 220);
  const acceptance = cleanList(raw?.acceptance, 8, 240);
  if (!acceptance.length) throw new Error("模型返回缺少验收标准");
  return {
    title,
    mechanism: cleanText(raw?.mechanism, 80) || "平面机构",
    scenario: cleanMultiline(raw?.scenario, 700) || "机构轨迹建模练习",
    task,
    input: cleanMultiline(raw?.input, 500) || "一个匀速转动主动件",
    trajectory: {
      frame: cleanMultiline(trajectoryRaw.frame, 300) || "机架三维坐标系 XYZ，单位 mm",
      type: cleanText(trajectoryRaw.type, 100) || "目标轨迹",
      equation: cleanMultiline(trajectoryRaw.equation, 500),
      points,
      direction: cleanText(trajectoryRaw.direction, 120),
      phase: cleanMultiline(trajectoryRaw.phase, 300),
    },
    constraints,
    deliverables,
    acceptance,
    hints: cleanList(raw?.hints, 5, 220),
    referenceIdea: cleanMultiline(raw?.referenceIdea, 900),
    difficulty: normalizeDifficulty(difficulty),
    model,
  };
}

/* 机械题答案长、免费模型又常挂死：按串行降级链最坏要连续等十几个超时。
 * 这里从同一条候选链里挑一小撮跨供应商候选并发竞速；谁先给出「能解析且通过校验」
 * 的 JSON 就用谁，其余请求立刻取消。只影响机械需求题，不改考研出题原有降级行为。 */
const raceCandKey = (c) => `${c.chatUrl || c.baseUrl}|${c.apiKey}|${c.model}`;
let mechLastGoodRaceKey = null;

function selectRaceCandidates(cands) {
  const out = [];
  const seen = new Set();
  const add = (cand) => {
    if (!cand) return false;
    const key = raceCandKey(cand);
    if (seen.has(key)) return false;
    seen.add(key);
    out.push(cand);
    return true;
  };
  if (mechLastGoodRaceKey) add(cands.find((c) => raceCandKey(c) === mechLastGoodRaceKey));
  const nonfree = cands.filter((c) => !c.free);
  const free = cands.filter((c) => c.free);
  add(nonfree[0]);
  const groups = new Map();
  for (const cand of free) {
    const provider = String(cand.label || "").split(":")[0] || "free";
    if (!groups.has(provider)) groups.set(provider, []);
    groups.get(provider).push(cand);
  }
  let freePicked = out.filter((c) => c.free).length;
  while (freePicked < 4) {
    let progressed = false;
    for (const list of groups.values()) {
      const cand = list.shift();
      if (cand && add(cand)) {
        freePicked++;
        progressed = true;
      }
      if (freePicked >= 4) break;
    }
    if (!progressed) break;
  }
  for (const cand of nonfree.slice(1)) {
    if (out.length >= 5) break;
    add(cand);
  }
  return out.slice(0, 5);
}

async function chatWithMechRace({ system, user, modelSel, extraBody = {}, timeoutMs = 45_000, validate }) {
  if (modelSel?.provider === "ollama" || modelSel?.provider === "lmstudio") {
    const { content, model } = await chatWithFallback({ system, user, modelSel, extraBody, timeoutMs });
    return { ...validate(content, model), model };
  }
  const { cands, notes } = await loadQuizTextCandidates(modelSel);
  const racers = selectRaceCandidates(cands);
  if (!racers.length) throw new Error(`没有可用的机械出题模型：${notes.join("；") || "候选链为空"}`);
  if (racers.length === 1) {
    const cand = racers[0];
    const content = await chatOnce({
      baseUrl: cand.baseUrl,
      chatUrl: cand.chatUrl,
      apiKey: cand.apiKey,
      model: cand.model,
      system,
      user,
      extraBody,
      timeoutMs,
    });
    return { ...validate(content, cand.label), model: cand.label };
  }

  const controller = new AbortController();
  const errors = [...notes];
  return await new Promise((resolve, reject) => {
    let pending = racers.length;
    let settled = false;
    const failOne = (cand, err) => {
      if (settled) return;
      errors.push(`${cand.label}：${err instanceof Error ? err.message : String(err)}`);
      pending--;
      if (pending === 0) {
        settled = true;
        controller.abort();
        reject(new Error(`机械出题模型竞速全部失败：${errors.slice(-8).join("；")}`));
      }
    };
    for (const cand of racers) {
      chatOnce({
        baseUrl: cand.baseUrl,
        chatUrl: cand.chatUrl,
        apiKey: cand.apiKey,
        model: cand.model,
        system,
        user,
        extraBody,
        timeoutMs,
        signal: controller.signal,
      }).then((content) => {
        if (settled) return;
        try {
          const value = validate(content, cand.label);
          if (settled) return;
          settled = true;
          if (cand.free) mechLastGoodRaceKey = raceCandKey(cand);
          controller.abort();
          resolve({ ...value, model: cand.label });
        } catch (e) {
          failOne(cand, e);
        }
      }).catch((e) => {
        if (settled && controller.signal.aborted) return;
        failOne(cand, e);
      });
    }
  });
}

export async function generateMechChallenge({ difficulty = "easy", requirement = "", avoidTitles = [] } = {}) {
  const diff = normalizeDifficulty(difficulty);
  const req = cleanText(requirement, 260);
  const avoid = Array.isArray(avoidTitles)
    ? avoidTitles.map((x) => cleanText(x, 100)).filter(Boolean).slice(0, 12)
    : [];
  const sel = await resolveSelection("quiz");
  const user = [
    `请出一道新的机械建模轨迹需求题，${DIFFICULTY_CLAUSES[diff]}。`,
    req ? `用户指定方向：「${req}」。题目必须紧扣这个方向，但轨迹仍必须是三维空间曲线。` : "方向不限，但应与空间机构运动轨迹设计有关。",
    avoid.length ? `最近出过这些题，标题、轨迹形态和应用场景不要重复：${avoid.join("；")}` : "最近没有历史题。",
    "关键点：目标轨迹必须是三维空间曲线（x/y/z 三向都有明显变化，不要平面曲线），points 按运动顺序给正好 8 个 [x,y,z] 三元数组点；题目要像需求书，不要像考试问答。只返回 JSON。",
  ].join("\n");

  const validate = (content, label) => {
    const parsed = extractJson(content);
    return finalizeMechChallenge(parsed, { difficulty: diff, model: label });
  };

  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const challenge = await chatWithMechRace({
        system: MECH_CHALLENGE_SYSTEM,
        user,
        modelSel: sel,
        extraBody: { max_tokens: 2800 },
        timeoutMs: 45_000,
        validate,
      });
      return {
        ...challenge,
        id: `mech_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        generatedAt: new Date().toISOString(),
      };
    } catch (e) {
      console.warn(`[mech-challenge] 第 ${attempt} 轮竞速失败:`, e instanceof Error ? e.message : e);
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "机械需求题生成失败"));
}
