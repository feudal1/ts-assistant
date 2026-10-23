import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { openUrlInDefaultBrowser } from "./electronApi";
import ModelPicker from "./ModelPicker";

/**
 * 日奈剧情演绎：iframe 内嵌仓库旁 hina-story/ 的静态页。
 * 网页 / 公网隧道经同源 /hina-story/ 由 Vite 代理到 chat-proxy(8787)（见 vite.config.ts），
 * AI 请求走 /hina-story/api/chat → 服务端读取 ~/.config/hina-story/ai.json 转发，密钥不进前端。
 * Electron 打包版（file://）没有同源代理，直连本机 8765（chat-proxy 启动时一并监听）。
 */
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

const placeholderStyle: CSSProperties = {
  ...fillWrapperStyle,
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  color: "#909399",
  padding: 24,
  textAlign: "center",
};

const buttonStyle: CSSProperties = {
  padding: "7px 16px",
  borderRadius: 6,
  border: "1px solid #d9dfe8",
  backgroundColor: "#fff",
  color: "#303133",
  font: "inherit",
  cursor: "pointer",
};

type Status = "checking" | "ok" | "down";

export default function HinaStoryPage() {
  const base = hinaStoryBase();
  const [status, setStatus] = useState<Status>("checking");
  const [epoch, setEpoch] = useState(0);

  const check = useCallback(async () => {
    setStatus("checking");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(`${base}api/status`, { cache: "no-store", signal: controller.signal });
      setStatus(res.ok ? "ok" : "down");
    } catch {
      setStatus("down");
    } finally {
      window.clearTimeout(timer);
    }
  }, [base]);

  useEffect(() => {
    void check();
  }, [check]);

  if (status === "down") {
    return (
      <div style={placeholderStyle}>
        <div style={{ fontSize: 16, color: "#303133" }}>日奈剧情演绎服务未启动</div>
        <div>
          请先运行 <code>npm run dev:all</code>（或 <code>npm run dev:api</code>），日奈剧情由 chat-proxy 一并启动；然后点重试。
        </div>
        <div>
          <button
            type="button"
            style={buttonStyle}
            onClick={() => {
              setEpoch((n) => n + 1);
              void check();
            }}
          >
            重试
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={fillWrapperStyle}>
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12, padding: "4px 8px" }}>
        <ModelPicker page="hina" defaultLabel="默认（ai.json 配置的模型）" />
        <button
          type="button"
          style={{ ...buttonStyle, padding: "3px 10px", fontSize: 12 }}
          onClick={() => openUrlInDefaultBrowser(new URL(base, window.location.href).href)}
        >
          新窗口打开
        </button>
      </div>
      <iframe key={epoch} src={base} title="日奈剧情演绎" style={fillElementStyle} />
    </div>
  );
}
