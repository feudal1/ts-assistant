import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chatWithFallback, extractJson } from "./kaoyanQuiz.mjs";
import { resolveSelection } from "./modelSettings.mjs";
import { resolveStoreDir, readKaoyanReview } from "./kaoyanQuizStore.mjs";
import { teacherQuestion } from "./feudalworldTeacherStudy.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const jobsRoot = async () => path.join(await resolveStoreDir(), "teacher-videos");
let queue = Promise.resolve(), pending = 0;
const active = new Set();
const starting = new Map();
async function jobDir(id) { if (!/^tv_[a-f0-9-]{36}$/.test(id)) throw new Error("视频任务编号无效"); return path.join(await jobsRoot(), id); }
async function save(job) {
  const dir = await jobDir(job.id); await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "status.tmp"), JSON.stringify(job, null, 2));
  await fs.rename(path.join(dir, "status.tmp"), path.join(dir, "status.json"));
}
export async function teacherVideoStatus(id) {
  const job = JSON.parse(await fs.readFile(path.join(await jobDir(id), "status.json"), "utf8"));
  if (["queued", "writing", "rendering"].includes(job.status) && !active.has(id)) return { ...job, status: "failed", error: "服务重启中断了任务，请重新生成" };
  return job;
}
export function normalizeLesson(raw, question) {
  if (!Array.isArray(raw?.scenes) || raw.scenes.length < 2 || raw.scenes.length > 8) throw new Error("教学讲稿需要2至8个分节");
  const text = (value, max) => String(value || "").trim().slice(0, max);
  const scenes = raw.scenes.map(scene => {
    if (!Array.isArray(scene.sentences) || !scene.sentences.length || scene.sentences.length > 8) throw new Error("教学旁白分句无效");
    const sentences = scene.sentences.map(line => ({ ja: text(line.ja, 45), zh: text(line.zh, 70) }));
    if (sentences.some(line => !line.ja || !line.zh)) throw new Error("教学旁白必须有日语和中文字幕");
    return { title: text(scene.title, 24), caption: text(scene.caption, 46), sentences,
      math: Array.isArray(scene.math) ? scene.math.slice(0, 3).map(line => text(line, 250)) : [],
      points: Array.isArray(scene.points) ? scene.points.slice(0, 3).map(line => text(line, 32)) : [] };
  });
  return { title: text(raw.title, 32) || "河湾学堂 · 习题精讲", scenes,
    summary: Array.isArray(raw.summary) ? raw.summary.slice(0, 3).map(line => text(line, 50)) : ["回到题目，独立复算每一步"],
    exercise: text(raw.exercise, 180) || String(question.stem).slice(0, 180) };
}
export async function listTeacherVideos() {
  let names; try { names = await fs.readdir(await jobsRoot()); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const jobs = [];
  for (const id of names.filter(id => /^tv_[a-f0-9-]{36}$/.test(id))) {
    try { jobs.push(await teacherVideoStatus(id)); } catch { /* Ignore incomplete metadata. */ }
  }
  return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function startTeacherVideo(questionId) {
  if (starting.has(questionId)) return starting.get(questionId);
  const request = doStartTeacherVideo(questionId).finally(() => starting.delete(questionId));
  starting.set(questionId, request); return request;
}
async function doStartTeacherVideo(questionId) {
  const question = await teacherQuestion(questionId);
  const existing = (await listTeacherVideos()).find(job => job.questionId === questionId && job.status !== "failed");
  if (existing) return existing;
  if (pending >= 3) throw new Error("已有3个视频排队，请等当前任务完成");
  const job = { id: `tv_${randomUUID()}`, questionId, title: "习题精讲", status: "queued", createdAt: new Date().toISOString() };
  active.add(job.id); pending++;
  try { await save(job); } catch (error) { active.delete(job.id); pending--; throw error; }
  const run = async () => {
    try {
      job.status = "writing"; await save(job);
      const review = (await readKaoyanReview(questionId)).record?.review || "尚无批改，围绕参考解析讲解";
      const result = await chatWithFallback({ modelSel: await resolveSelection("quiz"),
        system: '你是严谨的考研教师，为现有视频管线写数据讲稿。参考题目、答案、解析和批改，逐步验算，不照搬错误结论。只返回JSON：{"title":"短课标题","scenes":[{"title":"小节","caption":"中文一句话","sentences":[{"ja":"日语口语旁白，每句不超过40字，不念LaTeX","zh":"对应中文字幕，不写复杂公式"}],"math":["纯matplotlib mathtext，不加美元定界"],"points":["中文要点"]}],"summary":["中文小结"],"exercise":"片尾独立练习题面，无答案"}。2至8节，每节2至5句，先理解题意，再逐步推导、验算、易错点。数学公式只放math，不能用\\begin、\\displaystyle、\\qquad、\\mathbf或中文；矩阵改为逐元素标量等式。英语/机械也按题目讲解。title最长24字，caption最长40字，每要点最长32字。不要编造学生已掌握。',
        user: JSON.stringify({ question, review }) });
      const lesson = normalizeLesson(extractJson(result.content), question);
      job.title = lesson.title; job.status = "rendering"; job.model = result.model; await save(job);
      const dir = await jobDir(job.id);
      await fs.writeFile(path.join(dir, "lesson.json"), JSON.stringify(lesson, null, 2));
      await new Promise((resolve, reject) => {
        const python = process.env.FEUDALWORLD_VIDEO_PYTHON || path.join(process.env.LOCALAPPDATA || "C:/Users/Administrator/AppData/Local", "Programs/Python/Python312/python.exe");
        const child = spawn(python, [path.join(repo, "scripts/feudalworld-teacher-video.py"), "--job", dir, "--repo", process.env.FEUDALWORLD_VIDEO_REPO || path.resolve(repo, "../python-tools")], { cwd: repo, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let errors = "";
        const output = createWriteStream(path.join(dir, "render.log"), { flags: "a" });
        const timeout = setTimeout(() => { child.kill(); reject(new Error("视频生成超过45分钟，请检查语音服务后重试")); }, 45*60*1000);
        output.on("error", error => { child.kill(); reject(error); });
        child.stdout.on("data", data => output.write(data));
        child.stderr.on("data", data => { errors = (errors + data.toString()).slice(-2500); output.write(data); });
        child.on("error", error => { clearTimeout(timeout); output.end(); reject(error); });
        child.on("close", code => { clearTimeout(timeout); output.end(); code === 0 ? resolve() : reject(new Error(`视频管线失败（${code}）：${errors.slice(-1000)}`)); });
      });
      if (!(await fs.stat(path.join(dir, "lesson.mp4"))).size) throw new Error("视频文件为空");
      job.status = "ready"; job.mediaUrl = `/api/endfield/teacher/videos/${job.id}/media`; await save(job);
    } catch (error) { job.status = "failed"; job.error = String(error.message || error).slice(0, 1500); await save(job); }
    finally { pending--; active.delete(job.id); }
  };
  queue = queue.then(run, run);
  void queue.catch(error => console.error("[teacher-video]", error.message));
  return job;
}
export async function teacherVideoFile(id) {
  if ((await teacherVideoStatus(id)).status !== "ready") throw new Error("视频尚未生成完成");
  return path.join(await jobDir(id), "lesson.mp4");
}
