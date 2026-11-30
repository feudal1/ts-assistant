/** AI 选课 API 客户端（后端 server/coursePicker.mjs） */

export type CourseSchool = "any" | "mit" | "stanford" | "xjtu";
export type CourseTopic = "mixed" | "mechanical" | "ai" | "robotics" | "legged" | "mechanism";

export type CourseVideo = {
  bvid: string;
  title: string;
  author?: string;
  durationSec: number;
  cover?: string;
  query?: string;
  school?: string;
  topic?: string;
  reason?: string;
  rank?: number;
  score?: number;
};

export type CourseQuerySpec = {
  query: string;
  school?: string;
  topic?: string;
  reason?: string;
};

export type CoursePickerResponse = {
  ok?: boolean;
  message?: string;
  videos?: CourseVideo[];
  queries?: CourseQuerySpec[];
  model?: string;
  aiPlanned?: boolean;
  warnings?: string[];
};

export async function recommendCourseVideos(input: {
  school: CourseSchool;
  topic: CourseTopic;
  count: number;
  requirement?: string;
  avoid?: string[];
  avoidBvids?: string[];
}): Promise<CoursePickerResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 150_000);
  try {
    const res = await fetch("/api/course-picker/recommend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!text.trim()) return { ok: false, message: "选课服务没回内容（可能刚重启），稍等重试" };
    return JSON.parse(text) as CoursePickerResponse;
  } catch (e) {
    return {
      ok: false,
      message: `选课请求没走完：${e instanceof Error ? e.message.slice(0, 100) : String(e)}`,
    };
  } finally {
    window.clearTimeout(timer);
  }
}
