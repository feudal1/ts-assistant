import fs from "node:fs";
import { teacherStudy, teacherQuestion, teacherAssessment } from "./feudalworldTeacherStudy.mjs";
import { readKaoyanDraft, writeKaoyanDraft, writeKaoyanReview } from "./kaoyanQuizStore.mjs";
import { checkKaoyanWork } from "./kaoyanQuiz.mjs";
import { startTeacherVideo, listTeacherVideos, teacherVideoFile } from "./feudalworldTeacherVideo.mjs";

export async function acceptTeacherWork(body, check = checkKaoyanWork) {
  const question = await teacherQuestion(body?.questionId);
  const stored = (await readKaoyanDraft(question.id)).draft;
  const draft = String(body?.draft || stored?.blocks?.map(block => block.text).join("\n\n") || "").trim().slice(0, 30000);
  const draftImage = body?.draftImage;
  if (!draft && !draftImage) throw new Error("请先写解题过程，或在原草稿纸里用AI检查手写作答");
  if (String(body?.draft || "").trim()) {
    const savedDraft = await writeKaoyanDraft({ ...stored, id: question.id, subject: question.subject, blocks: [...(stored?.blocks || []).filter(block => block.id !== "teacher_answer"), { id: "teacher_answer", text: draft }] });
    if (!savedDraft.ok) throw new Error(savedDraft.reason);
  }
  const result = await check({ subject: question.subject, stem: question.stem, answer: question.answer, analysis: question.analysis, draft, draftImage, acceptance: true });
  const saved = await writeKaoyanReview({ id: question.id, subject: question.subject, model: result.model, review: result.review });
  if (!saved.ok) throw new Error(saved.reason);
  return { ...result, ...teacherAssessment(result.review), checkedAt: saved.checkedAt, questionId: question.id };
}
export async function handleTeacher(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  if (!url.pathname.startsWith("/api/endfield/teacher/")) return false;
  const json = (status, value) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(value)); };
  try {
    if (req.method === "GET" && url.pathname === "/api/endfield/teacher/study") { json(200, { ok: true, ...await teacherStudy({ days: url.searchParams.get("days") }) }); return true; }
    if (req.method === "GET" && url.pathname === "/api/endfield/teacher/videos") { json(200, { ok: true, jobs: await listTeacherVideos() }); return true; }
    const media = url.pathname.match(/^\/api\/endfield\/teacher\/videos\/(tv_[a-f0-9-]{36})\/media$/);
    if (req.method === "GET" && media) {
      const file = await teacherVideoFile(media[1]), size = (await fs.promises.stat(file)).size;
      const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      let start = 0, end = size-1;
      if (range) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); }
      if (req.headers.range && (!range || start > end || start >= size)) { res.writeHead(416, { "Content-Range": `bytes */${size}` }); res.end(); return true; }
      res.writeHead(range ? 206 : 200, { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Length": end-start+1, ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}) });
      const stream = fs.createReadStream(file, { start, end }); stream.on("error", () => res.destroy()); res.on("close", () => stream.destroy()); stream.pipe(res); return true;
    }
    if (req.method === "POST") {
      let text = ""; for await (const chunk of req) { text += chunk.toString(); if (text.length > 8500000) throw new Error("作答图片过大"); }
      const body = JSON.parse(text || "{}");
      if (url.pathname === "/api/endfield/teacher/accept") { json(200, { ok: true, ...await acceptTeacherWork(body) }); return true; }
      if (url.pathname === "/api/endfield/teacher/videos") { json(202, { ok: true, job: await startTeacherVideo(body.questionId) }); return true; }
    }
    json(404, { ok: false, message: "没有这项教师操作" });
  } catch (error) { if (!res.headersSent) json(400, { ok: false, message: error.message || String(error) }); }
  return true;
}
