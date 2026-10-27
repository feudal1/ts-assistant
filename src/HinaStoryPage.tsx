/**
 * 日奈剧情演绎：iframe 内嵌仓库旁 hina-story/ 的静态页。
 * 网页 / 公网隧道经同源 /hina-story/ 由 Vite 代理到 chat-proxy(8787)（见 vite.config.ts），
 * AI 请求走 /hina-story/api/chat → 服务端读取 ~/.config/hina-story/ai.json 转发，密钥不进前端。
 * Electron 打包版（file://）没有同源代理，直连本机 8765（chat-proxy 启动时一并监听）。
 * 模型选择在 hina-story 页面自己的顶栏（分支下拉左侧），经 /hina-story/api/model-settings
 * 与「模型设置」页改同一份存储。
 *
 * 不在此页拦截「服务未启动」：直接打开页面；AI/代理是否可用由 hina-story 页内自行提示。
 */
import type { CSSProperties } from "react";

export function hinaStoryBase(): string {
  if (typeof window !== "undefined") {
    const { protocol } = window.location;
    if (protocol === "http:" || protocol === "https:") return "/hina-story/";
  }
  return "http://127.0.0.1:8765/";
}

const fillWrapperStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  display: "flex",
  flexDirection: "column",
};

const fillElementStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  border: "none",
  display: "block",
  backgroundColor: "#fff",
};

export default function HinaStoryPage() {
  const base = hinaStoryBase();
  return (
    <div style={fillWrapperStyle}>
      <iframe src={base} title="日奈剧情演绎" style={fillElementStyle} />
    </div>
  );
}
