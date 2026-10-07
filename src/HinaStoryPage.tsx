import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { openUrlInDefaultBrowser } from "./electronApi";

/**
 * 日奈剧情演绎：iframe 内嵌仓库根目录 hina-story/ 的静态页（由 hina-story/server.py 在 127.0.0.1:8765 提供）。
 * 网页 / 公网隧道经同源 /hina-story/ 由 Vite 代理到 8765（见 vite.config.ts buildApiProxy），
 * 页面里的 AI 请求（相对路径 api/chat）随之走 /hina-story/api/chat → server.py → 服务器端读取
 * ~/.config/hina-story/ai.json 转发，密钥不进前端也不进仓库。
 * Electron 打包版（file://）没有同源代理，直连本机 8765。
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
          在仓库根目录运行 <code>cd hina-story &amp;&amp; python3 server.py --port 8765</code> 后重试。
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
      <div style={{ display: "flex", justifyContent: "flex-end", padding: "4px 8px" }}>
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
