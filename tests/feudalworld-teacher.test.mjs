import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { teacherStudy, teacherAssessment, hasStudentWork, studyDate } from "../server/feudalworldTeacherStudy.mjs";
import { acceptTeacherWork, handleTeacher } from "../server/feudalworldTeacher.mjs";
import { normalizeLesson, teacherVideoFile } from "../server/feudalworldTeacherVideo.mjs";
import { decideCompanion } from "../server/feudalworldCompanion.mjs";

test("teacher counts actual work separately from generated questions and uses stored answers for acceptance", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "feudal-teacher-"));
  const previous = process.env.KAOYAN_QUIZ_STORE_DIR;
  process.env.KAOYAN_QUIZ_STORE_DIR = dir;
  const today = studyDate(), yesterday = studyDate(new Date(Date.now()-86400000));
  try {
    await fs.mkdir(path.join(dir, "drafts"));
    await fs.mkdir(path.join(dir, "reviews"));
    const questions = ["new", "drafted", "reviewed", "question_image"].map(id => ({ id, subject: "math", date: today, generatedAt: new Date().toISOString(), stem: "求1+1", answer: "2", analysis: "整数加法" }));
    await fs.writeFile(path.join(dir, `${today}.json`), JSON.stringify({ questions }));
    await fs.writeFile(path.join(dir, "drafts/drafted.json"), JSON.stringify({ blocks: [{ text: "1+1=2" }], updatedAt: new Date().toISOString() }));
    await fs.writeFile(path.join(dir, "drafts/question_image.json"), JSON.stringify({ images: [{ kind: "question", src: "data:image/png;base64,a" }], updatedAt: new Date().toISOString() }));
    await fs.writeFile(path.join(dir, "reviews/reviewed.json"), JSON.stringify({ checkedAt: new Date().toISOString(), review: "[评分:9/10][验收:通过]" }));
    const initial = await teacherStudy({ days: 2 });
    assert.deepEqual(initial.daily[0], { date: today, generated: 4, attempted: 2, reviewed: 1, accepted: 1 });
    assert.equal(hasStudentWork({ images: [{ kind: "question", src: "a" }] }), false);
    assert.equal(teacherAssessment("很好，应该做对了").passed, false);
    assert.equal(teacherAssessment("[评分:7/10][验收:通过]").passed, false);
    await assert.rejects(acceptTeacherWork({ questionId: "new" }), /先写解题过程/);
    let calls = 0;
    const result = await acceptTeacherWork({ questionId: "drafted", stem: "伪造题目", answer: "100", draft: "1+1=2" }, async request => {
      calls++; assert.equal(request.stem, "求1+1"); assert.equal(request.answer, "2"); assert.equal(request.acceptance, true);
      return { subject: "math", model: "test", review: "过程完整。[评分:10/10][验收:通过]" };
    });
    assert.equal(calls, 1); assert.equal(result.passed, true);
    const after = await teacherStudy({ days: 2 });
    assert.equal(after.daily[0].reviewed, 2);
    await fs.appendFile(path.join(dir, "review-events.jsonl"), JSON.stringify({ id: "drafted", checkedAt: `${yesterday}T12:00:00+08:00`, passed: true })+"\n");
    const history = await teacherStudy({ days: 2 });
    assert.equal(history.daily[1].reviewed, 1, "repeated work on another day is retained");
    assert.equal(history.daily[1].accepted, 1);
    assert.equal(history.daily[1].generated, 0);
    const decision = await decideCompanion({ residentId: "teacher", work: {} }, async request => {
      assert.equal(JSON.parse(request.user).study.totalQuestions, 4);
      return { content: '{"skill":"make_lesson_video","action":"wait","say":"准备教学"}', model: "test" };
    }, async () => ({}));
    assert.equal(decision.skill, undefined, "autonomous chatter cannot start video generation");
  } finally { if (previous === undefined) delete process.env.KAOYAN_QUIZ_STORE_DIR; else process.env.KAOYAN_QUIZ_STORE_DIR = previous; await fs.rm(dir, { recursive: true, force: true }); }
});
test("video generation accepts only lesson data and cannot resolve arbitrary paths", async () => {
  assert.throws(() => normalizeLesson({ scenes: [] }, {}), /2至8/);
  const scene = { title: "推导", caption: "先平方再平均", sentences: [{ ja: "一緒に計算しましょう。", zh: "我们一起计算。" }], math: ["x^2"], points: ["注意运算顺序"] };
  const lesson = normalizeLesson({ title: "平方期望", scenes: [scene, scene], summary: ["按定义计算"], exercise: "重新独立作答" }, {});
  assert.equal(lesson.scenes.length, 2);
  assert.equal(lesson.scenes[0].sentences[0].zh, "我们一起计算。");
  await assert.rejects(teacherVideoFile("../secret"), /任务编号无效/);
});
test("completed videos support playback and validated byte ranges", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "teacher-media-"));
  const previous = process.env.KAOYAN_QUIZ_STORE_DIR;
  process.env.KAOYAN_QUIZ_STORE_DIR = dir;
  const id = "tv_00000000-0000-0000-0000-000000000001";
  const destination = path.join(dir, "teacher-videos", id);
  await fs.mkdir(destination, { recursive: true });
  await fs.writeFile(path.join(destination, "status.json"), JSON.stringify({ id, status: "ready", createdAt: new Date().toISOString() }));
  await fs.writeFile(path.join(destination, "lesson.mp4"), Buffer.from("0123456789abcdef"));
  const server = http.createServer((req, res) => { void handleTeacher(req, res); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/endfield/teacher/videos/${id}/media`;
  try {
    const part = await fetch(url, { headers: { Range: "bytes=4-7" } });
    assert.equal(part.status, 206); assert.equal(part.headers.get("content-range"), "bytes 4-7/16"); assert.equal(await part.text(), "4567");
    const invalid = await fetch(url, { headers: { Range: "bytes=40-50" } });
    assert.equal(invalid.status, 416); await invalid.text();
    const full = await fetch(url); assert.equal(await full.text(), "0123456789abcdef");
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.KAOYAN_QUIZ_STORE_DIR; else process.env.KAOYAN_QUIZ_STORE_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
