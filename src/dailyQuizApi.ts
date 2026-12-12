import { fetchChatApi, getChatProxyOrigin } from "./chatProxyUrl";

/** 「每日两题」开机互动视频：chat-proxy 每天从题库抽 2 道中等题，
 * 页面以分段视频（phil_video_build/_quiz/*.mp4，走 /api/teaching-videos/file 流）+ 暂停节点做题。 */

export type DailyQuizQuestion = {
  id: string;
  stem: string;
  answer: string;
  analysis: string;
  origin: string;
  difficulty: string;
  /** AI 出选择题时的选项（填空/解答题为 null） */
  choices: { key: string; text: string }[] | null;
  /** null=还没自评；true=答对 false=答错 */
  result: boolean | null;
};

export type DailyQuizDay = {
  ok: boolean;
  date: string;
  done: boolean;
  /** true=服务端正在后台出题，前端隔几秒重拉 */
  pending?: boolean;
  /** true=今天还没点「开始」，不自动出题 */
  awaitingStart?: boolean;
  /** 出题彻底失败时的提示（questions 为空） */
  error?: string;
  questions: DailyQuizQuestion[];
  message?: string;
};

export async function fetchDailyQuiz(): Promise<DailyQuizDay> {
  const res = await fetchChatApi("/api/daily-quiz", { cache: "no-store" });
  const data = (await res.json()) as DailyQuizDay;
  if (!res.ok || !data.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

/** 消化好了再出今日题（会进入 pending，前端继续轮询 fetchDailyQuiz）。 */
export async function startDailyQuiz(): Promise<DailyQuizDay> {
  const res = await fetchChatApi("/api/daily-quiz/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const data = (await res.json()) as DailyQuizDay;
  if (!res.ok || !data.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

export async function postDailyQuizResult(id: string, correct: boolean): Promise<void> {
  const res = await fetchChatApi("/api/daily-quiz/result", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, correct }),
  });
  const data = (await res.json()) as { ok?: boolean; message?: string };
  if (!res.ok || !data.ok) throw new Error(data.message || `HTTP ${res.status}`);
}

/** 片段流地址：片段在 phil_video_build/_quiz/ 下，复用教学视频文件接口 */
export function quizSegmentUrl(name: string): string {
  const u = new URL(`${getChatProxyOrigin()}/api/teaching-videos/file`);
  u.searchParams.set("id", `phil_video_build/_quiz/${name}.mp4`);
  return u.toString();
}

export type DailyBiliLink = { url: string; bvid?: string; page?: number; part?: string };

/** 当天每日两题的 B 站分P直链；数学/机械是两个合集，旧日期可能只有 url */
export async function fetchDailyBiliLink(): Promise<{ ok: boolean; url?: string; page?: number; part?: string; math?: DailyBiliLink; mech?: DailyBiliLink; message?: string }> {
  try {
    const res = await fetchChatApi("/api/daily-quiz/bili-link", { cache: "no-store" });
    return (await res.json()) as { ok: boolean; url?: string; page?: number; part?: string; message?: string };
  } catch {
    return { ok: false };
  }
}
