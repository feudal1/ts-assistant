import fs from "node:fs";
import path from "node:path";
import { resolveStoreDir, readKaoyanHistory, todayKey } from "./kaoyanQuizStore.mjs";

/**
 * 「每日两题」开机互动视频：每天从题库抽 2 道中等题（difficulty = 综合题/medium），
 * 页面以分段视频形式出题（intro 片段 → 暂停做题 → 对答案 → 自评对/错 → 分支片段）。
 * 状态文件：<store>/daily/YYYY-MM-DD.json（当天抽到的题+对错结果），
 * 两题都答完写 <store>/daily/YYYY-MM-DD.done（开机脚本靠它决定弹不弹页）。
 * 已出过的题记 <store>/daily/used.json，不重复抽。
 */

const COUNT = 2;
// 兜底池：导入题库里只有「基础/课后题」档题带答案；「综合题」档全是未附答案的裸题
const BANK_FALLBACK_DIFFICULTIES = new Set(["基础", "课后题", "medium", "easy"]);

function hasRealAnswer(q) {
  const a = String(q?.answer || "").trim();
  return Boolean(a) && !a.includes("未附") && !a.includes("暂无") && !a.includes("未提供");
}

async function dailyDir() {
  const dir = path.join(await resolveStoreDir(), "daily");
  await fs.promises.mkdir(dir, { recursive: true });
  return dir;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.promises.readFile(file, "utf-8"));
  } catch {
    return fallback;
  }
}

async function usedIds(dir) {
  const list = await readJson(path.join(dir, "used.json"), []);
  return new Set(Array.isArray(list) ? list : []);
}

async function markUsed(dir, ids) {
  const file = path.join(dir, "used.json");
  const list = await readJson(file, []);
  const set = new Set(Array.isArray(list) ? list : []);
  for (const id of ids) set.add(id);
  await fs.promises.writeFile(file, JSON.stringify([...set]), "utf-8");
}

function pickRandom(pool, n) {
  const arr = [...pool];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, n);
}

/** 抽两题：先 AI 现场出 medium（真中等难度、自带答案解析）；
 * 出题失败或不够再抽题库里带答案的题兜底（基础/课后题档）。 */
async function pickQuestions(dir, date) {
  const picked = [];
  for (let i = 0; picked.length < COUNT && i < COUNT; i++) {
    try {
      const { generateKaoyanQuestion } = await import("./kaoyanQuiz.mjs");
      const q = await generateKaoyanQuestion("math", null, "medium", "");
      if (!q?.stem) break;
      picked.push({
        id: `daily_${date}_${picked.length}`,
        stem: q.stem,
        answer: q.answer || "",
        analysis: q.analysis || "",
        choices: Array.isArray(q.choices) ? q.choices : null,
        origin: "AI现场出题",
        difficulty: "中等",
        result: null,
      });
    } catch {
      break; // 出题链路失败不再重试，走题库兜底
    }
  }
  if (picked.length < COUNT) {
    const { questions } = await readKaoyanHistory({ days: 9999, limit: 9999 });
    const used = await usedIds(dir);
    const pool = questions.filter(
      (q) => q?.id && q.stem && !used.has(q.id) &&
        BANK_FALLBACK_DIFFICULTIES.has(q.difficulty) && hasRealAnswer(q),
    );
    for (const q of pickRandom(pool, COUNT - picked.length)) {
      picked.push({
        id: q.id,
        stem: q.stem,
        answer: q.answer || "",
        analysis: q.analysis || "",
        choices: Array.isArray(q.choices) ? q.choices : null,
        origin: q.origin || "",
        difficulty: q.difficulty || "",
        result: null,
      });
    }
  }
  return picked;
}

/** 抽两道机械题（考研机械设计基础，AI 现场出 medium，自带答案解析）。
 * 出题失败不阻塞当天数学题，返回空数组由调用方记 mechError。 */
async function pickMechQuestions(date) {
  const picked = [];
  for (let i = 0; picked.length < 2 && i < 3; i++) {
    try {
      const { generateKaoyanQuestion } = await import("./kaoyanQuiz.mjs");
      const q = await generateKaoyanQuestion("mechanical", null, "medium", "");
      if (!q?.stem || !hasRealAnswer(q)) continue;
      picked.push({
        id: `daily_mech_${date}_${picked.length}`,
        stem: q.stem,
        answer: q.answer || "",
        analysis: q.analysis || "",
        choices: Array.isArray(q.choices) ? q.choices : null,
        origin: "AI现场出题",
        difficulty: "中等",
        result: null,
      });
    } catch {
      break;
    }
  }
  return picked;
}

/** AI 现场出的题顺手进题库「每日两题」文件夹（考研数学页面可见可复习）；
 * 题库兜底抽的题本来就在库�?，不重复推。*/
async function pushDailyToBank(date, questions) {
  const ai = questions.filter((q) => q.origin === "AI现场出题" && q.stem);
  if (!ai.length) return;
  const { createKaoyanFolder, appendImportedKaoyanQuestions, listKaoyanFolders } =
    await import("./kaoyanQuizStore.mjs");
  const folders = (await listKaoyanFolders()).folders;
  let folder = folders.find((f) => f?.name === "每日两题" && !f.parent);
  if (!folder) folder = (await createKaoyanFolder("每日两题")).folder;
  if (!folder) return;
  await appendImportedKaoyanQuestions({
    subject: "math",
    folder: folder.id,
    origin: `每日两题 ${date}`,
    questions: ai.map((q) => ({
      subject: "math",
      stem: q.stem,
      answer: q.answer,
      analysis: q.analysis,
      copyText: q.stem,
      ...(Array.isArray(q.choices) ? { choices: q.choices } : {}),
      difficulty: "中等",
      model: "",
      req: "",
    })),
  });
  // 与 push_questions 同款：异�? git 同步题库目录
  try {
    const { syncKaoyanQuizDay } = await import("./kaoyanQuizGit.mjs");
    syncKaoyanQuizDay(date).catch(() => {});
  } catch { /* git 同步失败不入库失败 */ }
}

// AI 现场出题要几十秒到几分钟，不能让 GET 干等：首访后台生成、返回 pending，前端轮询
let genPromise = null;

async function generateDay(dir, date) {
  const file = path.join(dir, `${date}.json`);
  const [questions, mech] = await Promise.all([
    pickQuestions(dir, date),
    pickMechQuestions(date),
  ]);
  const day = {
    date,
    done: false,
    questions,
    mech,
    ...(mech.length ? {} : { mechError: "机械题出题失败" }),
    pickedAt: new Date().toISOString(),
    ...(questions.length ? {} : { error: "出题失败：AI 出题和题库兜底都没拿到题" }),
  };
  await fs.promises.writeFile(file, JSON.stringify(day, null, 1), "utf-8");
  await markUsed(dir, questions.map((q) => q.id));
  await pushDailyToBank(date, questions).catch((err) =>
    console.warn("[daily-quiz] 题库入库失败:", err instanceof Error ? err.message : String(err)),
  );
  return day;
}

/** GET /api/daily-quiz：今天没抽过就后台抽两题落盘，先回 pending；已抽直接返回当天任务。
 * 老格式（没有 mech 字段）的天数会自动后台补抽两道机械题。 */
export async function getDailyQuiz() {
  const dir = await dailyDir();
  const date = todayKey();
  const file = path.join(dir, `${date}.json`);
  const day = await readJson(file, null);
  if (day && day.date === date && (day.questions?.length || !day.error)) {
    if (!Array.isArray(day.mech)) {
      if (!genPromise) {
        genPromise = pickMechQuestions(date)
          .then(async (mech) => {
            const latest = await readJson(file, null);
            if (latest?.date !== date || Array.isArray(latest.mech)) return;
            latest.mech = mech;
            if (!mech.length) latest.mechError = "机械题出题失败";
            await fs.promises.writeFile(file, JSON.stringify(latest, null, 1), "utf-8");
          })
          .catch((err) => {
            console.warn("[daily-quiz] 机械题补抽失败:", err instanceof Error ? err.message : String(err));
          })
          .finally(() => {
            genPromise = null;
          });
      }
      return { ...day, pending: true, mech: [] };
    }
    return day;
  }
  // 之前生成失败留了 error 空壳：删掉重新抽
  if (!genPromise) {
    genPromise = generateDay(dir, date)
      .catch((err) => {
        console.warn("[daily-quiz] 生成失败:", err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        genPromise = null;
      });
  }
  return { date, done: false, pending: true, questions: [] };
}

/** 口播稿必须真的是日语：中文稿也可能夹一两个日文符号，
 * 所以要求至少有成片假名；900+ 字的正常日语稿通常远超这个阈值。 */
export function isJapaneseNarration(text) {
  const s = String(text || "");
  const kana = (s.match(/[\u3040-\u30ff]/g) || []).length;
  return kana >= 30;
}

export function buildDailyNarrationPrompt(subject, q) {
  const course = subject === "mech"
    ? "中国の大学院入学試験・機械設計基礎（機械原理と機械設計）"
    : "中国の大学院入学試験・数学一";
  const user = [
    `次の${course}の問題について、動画用の日本語ナレーションと中国語字幕を JSON で書いてください。`,
    "",
    `問題：${q.stem}`,
    `正答：${q.answer}`,
    `解説：${q.analysis || "（なし）"}`,
    "",
    '出力は必ず JSON オブジェクトのみ：{"ja":"日本語ナレーション","zh":["中文字幕1","中文字幕2"],"slides":[{"t":"小見出し","at":行番号,"lines":["行1","行2"]}]}。',
    "コードブロック、見出し、注釈、JSON 以外の文字は禁止。",
    "ja フィールドは必ず自然な日本語だけで書くこと。問題文や解説が中国語でも、説明文を中国語に写し替えないこと。",
    "講師の口調で、冒頭は「では、この問題を見ていきましょう」のような自然な導入にする。",
    "構成：まず答えとテーマ → 使う公式や定理の基礎講義（名前、各記号の意味、直感的な意味、定義や簡単な式変形からの導出）→ 条件の読み取りと、何を見たら何を連想するか → 解法の筋道",
    "→ 重要な計算や考え方を順に説明 → 間違えやすい点 → 一言で締める。",
    "視聴者は公式を何も知らない前提で書くこと。公式をいきなり引用せず、使う前に必ず「この公式は何か」「なぜ成り立つか」をやさしく説明する。",
    "例えば、条件付き期待・全分散の公式、二項分布の期待値と分散、一様分布や指数分布の基本量、遊星歯車の変換機構法などを使う場合は、定義に戻った簡単な導出か、少なくとも式の形になる理由を口頭で説明してから使う。",
    "「公式より」「定理から」だけで済ませるのは禁止。基礎公式そのものも既知とみなさず、期待値や分散の定義が必要なら短く復習する。",
    "ja は 1300〜1800 字程度の連続した話し言葉にし、やや丁寧すぎるくらいでもよいので省略しすぎない。",
    "ja には箇条書き・markdown・LaTeX を入れず、数式や記号はそのまま書かず、音声で読める日本語にする",
    "（例：z1 は「ゼットいち」、nH は「エヌエイチ」、分数は「〇分の△」）。",
    "zh は ja の内容に対応する自然な中国語字幕。日本語の文の順番に合わせて配列化し、各要素は 8〜32 字程度の短い字幕文にする。",
    "zh には markdown・JSON 説明・複雑な数式を入れない。字幕なので、数式は「z 一」「n H」「二分の一」のような読める簡潔な中文表記にする。",
    "slides は動画の板書スライド 3〜8 枚。口播の各教学段落（公式講義・読み取り・推導・易错点）ごとに 1 枚作り、",
    "その段落で黑板に書くべき公式・算式・短い要点を lines に 1〜6 行書く。数式は必ず LaTeX（$...$ または \\[...\\]、KaTeX で描画する）で書き、",
    "中国語の説明は 1 行 30 字以内。slide 内容を口播稿にそのまま写さないこと——黑板に書く式と要点だけ。",
    "t は 16 字以内の中国語小見出し。at はそのスライドが話し始める zh 配列の行番号（0 起算、必ず 1 以上で昇順；",
    "最初の答え・テーマ紹介の部分はスライド不要、at は必ず 1 以上）。",
  ].join("\n");
  return {
    system: `あなたは${course}の先生です。動画用に、自然で丁寧な日本語ナレーションと対応する中国語字幕を JSON で書いてください。`,
    user,
  };
}

function normalizeZhSubtitles(value) {
  const arr = Array.isArray(value)
    ? value
    : String(value || "").split(/\r?\n+|(?<=[。！？!?；;])/);
  return arr.map((s) => String(s || "").trim()).filter(Boolean);
}

/** 中文字幕必须真的有成片汉字：防止模型把 zh 字段也写成日语/空稿。 */
export function isChineseSubtitle(text) {
  const s = String(text || "");
  const han = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  return han >= 30;
}

/** 讲解幻灯片数组 -> 规范 [{t,at,lines}]；at=起始 zh 行号（≥1 且严格递增，
 * 第 0 段画面固定是答案卡）。坏条目跳过，全坏返回 []。 */
export function normalizeSlides(value, zhLen) {
  if (!Array.isArray(value) || !zhLen) return [];
  const out = [];
  let prev = 0;
  for (const s of value.slice(0, 10)) {
    const t = String(s?.t ?? s?.title ?? "").trim();
    const at = Number(s?.at);
    const lines = (Array.isArray(s?.lines) ? s.lines : [s?.lines])
      .map((l) => String(l || "").trim()).filter(Boolean)
      .slice(0, 7).map((l) => l.slice(0, 90));
    if (!t || t.length > 30 || !Number.isInteger(at) || at <= prev || at >= zhLen || !lines.length) continue;
    out.push({ t, at, lines });
    prev = at;
  }
  return out;
}

function buildZhSubtitlePrompt(ja) {
  return {
    system: "你是中日视频字幕翻译。只输出自然、简洁、忠实的中文，不解释。",
    user: [
      "把下面的日语讲解稿翻成中文字幕。",
      "只返回 JSON 对象：{\"zh\":[\"中文字幕1\",\"中文字幕2\"]}。",
      "zh 数组按日语句子的顺序对应；每条 8〜32 字，复杂公式写成“z 一”“二分の一”这类可读中文，不写 markdown。",
      "",
      String(ja || ""),
    ].join("\n"),
  };
}

/** 只补板书幻灯片：看着已有中文字幕行，给各教学段落写该上黑板的公式/要点。 */
export function buildNarrationSlidesPrompt(q, zhItems) {
  const numbered = zhItems.map((s, i) => `${i}: ${s}`).join("\n");
  return {
    system: "你是考研课程讲师。只输出 JSON，不解释。",
    user: [
      "下面是一道题的视频讲解中文字幕（带行号）。请给讲解配板书幻灯片。",
      `题目：${q.stem}`,
      `正答：${q.answer}`,
      `解説：${q.analysis || "（无）"}`,
      "",
      numbered,
      "",
      '只返回 JSON：{"slides":[{"t":"小标题","at":起始行号,"lines":["行1","行2"]}]}。',
      "slides 3〜8 张，对应各教学段落（公式讲解/读条件/推导/易错点），at 是该段第一条字幕的行号，必须 ≥1 且严格递增（第 0 段开场报答案已有答案卡，不用做）。",
      "lines 每张 1〜6 行：该段要写在黑板上的公式或算式，一律用 LaTeX（$...$ 或 \\[...\\]，KaTeX 渲染）写；需要中文注解时每行 ≤30 字。不要抄字幕整句，只要公式和要点。",
      "t 为 ≤16 字中文小标题。",
    ].join("\n"),
  };
}

async function generateNarrationSlides(q, zhItems) {
  const { chatWithFallback, extractJson } = await import("./kaoyanQuiz.mjs");
  const p = buildNarrationSlidesPrompt(q, zhItems);
  for (let i = 0; i < 2; i++) {
    try {
      const { content } = await chatWithFallback({
        system: p.system, user: p.user, timeoutMs: 120_000,
        extraBody: { max_tokens: 3000 },
      });
      const slides = normalizeSlides(extractJson(content)?.slides, zhItems.length);
      if (slides.length) return slides;
    } catch { /* 重试 */ }
  }
  return [];
}

/** POST /api/daily-quiz/narrate {index, date?, subject?, force?}：给当天第 index 题
 * 写日语口播讲解稿 + 中文字幕（B站视频讲解分P用，玛丽配音，ja 约 1300~1800 字）。
 * subject="math"（默认）读 questions[i]，"mech" 读 mech[i]。
 * 结果缓存进对应题的 narration/narrationZh/narrationLang 字段；force=true 无视缓存重写。
 * 旧中文缓存或无中文字幕的缓存不认作有效缓存，下次取稿会自动重写成 ja+zh JSON。 */
export async function narrateDailyQuiz(index, date = null, subject = "math", force = false) {
  const dir = await dailyDir();
  const day_key = date || todayKey();
  const file = path.join(dir, `${day_key}.json`);
  const day = await readJson(file, null);
  const list = subject === "mech" ? day?.mech : day?.questions;
  const q = list?.[index];
  if (!q) return { ok: false, message: `${day_key} 没有${subject === "mech" ? "机械" : "数学"}第 ${index} 题` };
  const cachedZh = normalizeZhSubtitles(q.narrationZh);
  if (q.narration && q.narration.length >= 1200 && cachedZh.length && !force &&
      (q.narrationLang === "ja" || isJapaneseNarration(q.narration))) {
    let slides = normalizeSlides(q.narrationSlides, cachedZh.length);
    if (!slides.length) {
      // 老缓存没幻灯片：只补板书（不重写稿），拿到就回写 day
      slides = await generateNarrationSlides(q, cachedZh);
      if (slides.length) {
        const latest = await readJson(file, null) || day;
        const latestList = subject === "mech" ? latest.mech : latest.questions;
        if (latestList?.[index]) {
          latestList[index].narrationSlides = slides;
          await fs.promises.writeFile(file, JSON.stringify(latest, null, 1), "utf-8");
        }
      }
    }
    return {
      ok: true,
      narration: q.narration,
      narrationZh: cachedZh.join("\n"),
      slides,
      cached: true,
      lang: "ja",
    };
  }
  const { chatWithFallback, extractJson } = await import("./kaoyanQuiz.mjs");
  const prompt = buildDailyNarrationPrompt(subject, q);
  let narration = "";
  let subtitles = [];
  let slides = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const user = attempt === 0
      ? prompt.user
      : `${prompt.user}\n\n重要：前回の出力は ja/zh/slides、文字数、言語のいずれかの要件を満たしていません。必ず JSON オブジェクトのみを返し、ja は 1300〜1800 字の自然な日本語、zh は対応する中国語字幕配列、slides は板書スライド配列（各 {t,at,lines}、at は zh の 1 以上の行番号で昇順）にしてください。`;
    const { content } = await chatWithFallback({ system: prompt.system, user, timeoutMs: 180_000, extraBody: { max_tokens: 6000 } });
    try {
      const parsed = extractJson(content);
      narration = String(parsed?.ja || parsed?.narration || "").trim().replace(/\s+/g, " ");
      subtitles = normalizeZhSubtitles(parsed?.zh || parsed?.narrationZh || parsed?.subtitles);
      slides = normalizeSlides(parsed?.slides, subtitles.length);
    } catch {
      narration = String(content || "").trim().replace(/\s+/g, " ");
      subtitles = [];
      slides = [];
    }
    if (isJapaneseNarration(narration) && !isChineseSubtitle(subtitles.join("\n"))) {
      try {
        const trPrompt = buildZhSubtitlePrompt(narration);
        const tr = await chatWithFallback({
          system: trPrompt.system,
          user: trPrompt.user,
          timeoutMs: 120_000,
        });
        try {
          const parsed = extractJson(tr.content);
          subtitles = normalizeZhSubtitles(parsed?.zh || parsed?.subtitles);
        } catch {
          subtitles = normalizeZhSubtitles(tr.content);
        }
      } catch {
        subtitles = [];
      }
    }
    const zhText = subtitles.join("\n");
    if (isJapaneseNarration(narration) && isChineseSubtitle(zhText) &&
        narration.length >= 1200 && slides.length) break;
    if (attempt === 1) {
      if (isJapaneseNarration(narration) && isChineseSubtitle(zhText) && narration.length >= 1200) break;
      return { ok: false, message: "口播稿没有写成 1300〜1800 字的日语+中文字幕 JSON，已拒绝改用兜底配音" };
    }
  }
  if (!narration || !subtitles.length || narration.length < 1200) {
    return { ok: false, message: "口播稿或中文字幕生成为空/过短" };
  }
  const narrationZh = subtitles.join("\n");
  // 重读再写：生成稿期间可能有机械题补抽等并发写，整个 day 覆盖会丢数据
  const latest = await readJson(file, null) || day;
  const latestList = subject === "mech" ? latest.mech : latest.questions;
  if (latestList?.[index]) {
    latestList[index].narration = narration;
    latestList[index].narrationZh = narrationZh;
    latestList[index].narrationLang = "ja";
    if (slides.length) latestList[index].narrationSlides = slides;
    else delete latestList[index].narrationSlides;
  }
  await fs.promises.writeFile(file, JSON.stringify(latest, null, 1), "utf-8");
  return { ok: true, narration, narrationZh, slides, lang: "ja" };
}

/** GET /api/daily-quiz/bili-link?date=：当天每日题的 B 站视频直链。
 * 2026-12-04 起数学/机械拆成两个长期合集，.bili.done 写 {"math":"BV...","mech":"BV..."}；
 * 旧日期仍可能是单个合集 bvid。这里拉 pagelist 找 [MM-DD] 第一 P，拼 ?p=N 跳转链接。 */
const biliLinkCache = new Map();

async function dailyBiliEntry(bvid, mmdd) {
  if (!/^BV[0-9A-Za-z]+$/.test(String(bvid || ""))) return null;
  const out = { url: `https://www.bilibili.com/video/${bvid}`, bvid };
  try {
    const resp = await fetch(`https://api.bilibili.com/x/player/pagelist?bvid=${encodeURIComponent(bvid)}`, {
      headers: { "User-Agent": "Mozilla/5.0", Referer: "https://www.bilibili.com/" },
      signal: AbortSignal.timeout(10000),
    });
    const data = await resp.json();
    const list = Array.isArray(data?.data) ? data.data : [];
    const found = list.find((p) => String(p?.part || "").trimStart().startsWith(mmdd));
    if (found) {
      out.page = found.page;
      out.part = String(found.part || "");
      out.url = `https://www.bilibili.com/video/${bvid}?p=${found.page}`;
    }
  } catch {
    // pagelist 拉不到就只给合集首页，不挡跳转
  }
  return out;
}

export async function getDailyBiliLink(date = null) {
  const dayKey = date || todayKey();
  const hit = biliLinkCache.get(dayKey);
  if (hit) return hit;
  const dir = await dailyDir();
  let marker = "";
  try {
    marker = (await fs.promises.readFile(path.join(dir, `${dayKey}.bili.done`), "utf-8")).trim();
  } catch {
    return { ok: false, message: "今天的视频还没传到 B 站（或还没出题）" };
  }
  let bvids = { math: marker };
  try {
    const parsed = JSON.parse(marker);
    if (parsed && typeof parsed === "object") {
      bvids = {
        math: parsed.math?.bvid || parsed.math,
        mech: parsed.mech?.bvid || parsed.mech,
      };
    }
  } catch {}
  const mmdd = `[${dayKey.slice(5)}]`;
  const [math, mech] = await Promise.all([
    dailyBiliEntry(bvids.math, mmdd),
    dailyBiliEntry(bvids.mech, mmdd),
  ]);
  const primary = math || mech;
  if (!primary) return { ok: false, message: "B 站标记内容异常" };
  const out = {
    ok: true,
    url: primary.url,
    bvid: primary.bvid,
    ...(primary.page ? { page: primary.page, part: primary.part } : {}),
    ...(math ? { math } : {}),
    ...(mech ? { mech } : {}),
    ...(!primary.page ? { note: "没找到当天分P，给的是合集首页" } : {}),
  };
  if (primary.page) biliLinkCache.set(dayKey, out); // 只有定位到分P才缓存：没传完时下回重试
  return out;
}

/** POST /api/daily-quiz/result {id, correct}：记自评对错；两题都答完写 done + .done 标记 */
export async function recordDailyQuizResult(id, correct) {
  const dir = await dailyDir();
  const date = todayKey();
  const file = path.join(dir, `${date}.json`);
  const day = await readJson(file, null);
  if (!day || day.date !== date) return { ok: false, message: "今天还没抽题" };
  const q = day.questions.find((x) => x.id === id);
  if (!q) return { ok: false, message: "题目不在今日任务里" };
  q.result = correct === true;
  day.done = day.questions.every((x) => x.result !== null && x.result !== undefined);
  await fs.promises.writeFile(file, JSON.stringify(day, null, 1), "utf-8");
  const marker = path.join(dir, `${date}.done`);
  if (day.done) await fs.promises.writeFile(marker, new Date().toISOString(), "utf-8");
  else await fs.promises.rm(marker, { force: true }).catch(() => {});
  return { ok: true, done: day.done };
}
