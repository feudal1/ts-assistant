import fs from "node:fs/promises";
import path from "node:path";
import { resolveStoreDir, readKaoyanDraft, readKaoyanReview } from "./kaoyanQuizStore.mjs";

export const studyDate = (date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
export async function teacherLibrary() {
  const dir = await resolveStoreDir();
  let files;
  try { files = await fs.readdir(dir); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const questions = [];
  for (const file of files.filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort().reverse()) {
    const data = JSON.parse(await fs.readFile(path.join(dir, file), "utf8"));
    for (const q of data.questions || []) if (q && /^[\w-]{1,80}$/.test(q.id || "")) questions.push(q);
  }
  return questions;
}
export async function teacherQuestion(id) {
  if (!/^[\w-]{1,80}$/.test(String(id || ""))) throw new Error("请选择习题库里的题目");
  const q = (await teacherLibrary()).find(q => q.id === id);
  if (!q) throw new Error("习题库中找不到这道题");
  return q;
}
export function hasStudentWork(draft) {
  return Boolean(draft?.blocks?.some(block => String(block?.text || "").trim()) || draft?.strokes?.some(stroke => stroke?.pts?.length > 1) || draft?.images?.some(image => image?.kind !== "question" && image?.src));
}
export function teacherAssessment(review) {
  const score = String(review).match(/\[评分[:：]\s*(10|[0-9](?:\.\d+)?)\s*\/\s*10\]/)?.[1];
  const verdict = String(review).match(/\[验收[:：]\s*(通过|需重做|未完成)\s*\]/)?.[1];
  return { score: score === undefined ? null : Number(score), verdict: verdict || "待确认", passed: score !== undefined && Number(score) >= 8 && verdict === "通过" };
}
export async function teacherStudy({ days = 30, now = new Date() } = {}) {
  days = Math.max(1, Math.min(90, Number(days) || 30));
  const today = studyDate(now);
  const daily = Array.from({ length: days }, (_, i) => ({ date: studyDate(new Date(now.getTime() - i * 86400000)), generated: 0, attempted: new Set(), reviewed: new Set(), accepted: new Set() }));
  const dayMap = new Map(daily.map(day => [day.date, day]));
  const library = await teacherLibrary(), questions = [];
  for (let i = 0; i < library.length; i += 20) {
    const records = await Promise.all(library.slice(i, i + 20).map(async q => {
      const [draft, review] = await Promise.all([readKaoyanDraft(q.id), readKaoyanReview(q.id)]);
      return { q, draft: draft.draft, review: review.record };
    }));
    for (const { q, draft, review } of records) {
      if (dayMap.has(q.date)) dayMap.get(q.date).generated++;
      const attempted = hasStudentWork(draft);
      const mark = (timestamp, kind) => {
        const parsed = new Date(timestamp || "invalid");
        if (!Number.isFinite(parsed.getTime())) return;
        dayMap.get(studyDate(parsed))?.[kind].add(q.id);
      };
      if (attempted) mark(draft.updatedAt, "attempted");
      if (review?.review) { mark(review.checkedAt, "attempted"); mark(review.checkedAt, "reviewed"); }
      const assessment = review ? teacherAssessment(review.review) : null;
      if (assessment?.passed) mark(review.checkedAt, "accepted");
      questions.push({ id: q.id, subject: q.subject, date: q.date, stem: String(q.stem).slice(0, 300), attempted: attempted || Boolean(review?.review), checkedAt: review?.checkedAt || null, assessment });
    }
  }
  // New reviews retain an event trail, so redoing a question tomorrow does not erase today's count.
  let events = "";
  try { events = await fs.readFile(path.join(await resolveStoreDir(), "review-events.jsonl"), "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const knownIds = new Set(library.map(q => q.id));
  for (const line of events.split("\n").filter(Boolean)) {
    let event; try { event = JSON.parse(line); } catch { continue; }
    if (!knownIds.has(event.id)) continue;
    const date = new Date(event.checkedAt);
    if (!Number.isFinite(date.getTime())) continue;
    const day = dayMap.get(studyDate(date));
    if (day) { day.attempted.add(event.id); day.reviewed.add(event.id); if (event.passed === true) day.accepted.add(event.id); }
  }
  const counts = daily.map(day => ({ date: day.date, generated: day.generated, attempted: day.attempted.size, reviewed: day.reviewed.size, accepted: day.accepted.size }));
  return { today, totalQuestions: library.length, daily: counts, questions, note: "做题数按有作答草稿或已提交批改的不同题目统计；生成题目不算做题。历史旧记录只保留最后草稿/批改时间，新批改已保留逐日记录。验收通过需教师明确评分至少8/10且判定通过。" };
}
