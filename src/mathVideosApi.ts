import { fetchChatApi, getChatProxyOrigin } from "./chatProxyUrl";

/** 「教学视频」页：chat-proxy 扫描讲题视频仓库课目录下的成片 mp4（媒体不进 git，数据只读磁盘） */
export type MathVideoItem = {
  /** "<repo>/<仓库内相对路径>"，回放时作为 /api/teaching-videos/file?id= 参数 */
  id: string;
  /** 仓库名：phil_video_build / mech_video_build / daily_quiz（每日两题本地成片）等 */
  repo: string;
  /** 课目录名；仓库根散放的 mp4 为空串 */
  lesson: string;
  file: string;
  /** 去扩展名的文件名，列表展示用 */
  title: string;
  size: number;
  mtimeMs: number;
  /** 缺省=本地成片；"url"=在线直链（mp4/m3u8）、"bilibili"=B 站 bvid */
  source?: "local" | "url" | "bilibili";
  /** source==="url" 时的在线播放地址（mp4 直链或 m3u8） */
  url?: string;
  /** source==="bilibili" 时的 BV 号，页面嵌 player.bilibili.com 播放器 */
  bvid?: string;
};

export type MathVideoListData = {
  ok: boolean;
  items: MathVideoItem[];
  message?: string;
};

export async function fetchMathVideoList(): Promise<MathVideoListData> {
  const res = await fetchChatApi("/api/teaching-videos", { cache: "no-store" });
  const data = (await res.json()) as MathVideoListData;
  if (!res.ok || !data.ok) {
    throw new Error(data.message || `HTTP ${res.status}`);
  }
  return data;
}

/** 成片流地址（chat-proxy 带 Range 转发磁盘文件，video 标签可直接拖进度条） */
export function mathVideoFileUrl(id: string): string {
  const u = new URL(`${getChatProxyOrigin()}/api/teaching-videos/file`);
  u.searchParams.set("id", id);
  return u.toString();
}
