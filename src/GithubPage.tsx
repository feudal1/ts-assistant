import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { openUrlInDefaultBrowser } from "./electronApi";

/** Real GitHub (外开). */
export const GITHUB_URL = "https://github.com";

/**
 * Same-origin mesh reverse proxy → box exits to github.com.
 * Vite: /github-proxy → 127.0.0.1:8802. Mesh: http://100.115.50.86:8080/github-proxy/
 */
export const GITHUB_PROXY_PATH = "/github-proxy/";

const fillWrapperStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  height: "100%",
  display: "flex",
  flexDirection: "column",
  backgroundColor: "#0d1117",
};

const toolbarStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
  padding: "6px 10px",
  borderBottom: "1px solid #30363d",
  backgroundColor: "#161b22",
  color: "#e6edf3",
  flexShrink: 0,
};

const frameWrapStyle: CSSProperties = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  width: "100%",
  backgroundColor: "#0d1117",
};

const iframeStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  border: "none",
  display: "block",
  backgroundColor: "#0d1117",
};

const buttonStyle: CSSProperties = {
  padding: "4px 10px",
  borderRadius: 6,
  border: "1px solid #30363d",
  backgroundColor: "#21262d",
  color: "#e6edf3",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
};

const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  backgroundColor: "#238636",
  borderColor: "#238636",
  color: "#fff",
};

const noticeStyle: CSSProperties = {
  fontSize: 12,
  color: "#8b949e",
  marginLeft: 4,
  maxWidth: 520,
  lineHeight: 1.35,
};

/**
 * GitHub iframe via box reverse proxy (client cannot reach github.com).
 * Limits: login / OAuth may be flaky over HTTP mesh.
 */
export default function GithubPage() {
  const [epoch, setEpoch] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const nestResetsRef = useRef(0);

  const openExternal = useCallback(() => {
    openUrlInDefaultBrowser(GITHUB_URL);
  }, []);

  const openProxyTab = useCallback(() => {
    const abs = `${window.location.origin}${GITHUB_PROXY_PATH}`;
    window.open(abs, "_blank", "noopener,noreferrer");
  }, []);

  const reload = useCallback(() => {
    nestResetsRef.current = 0;
    setEpoch((n) => n + 1);
  }, []);

  /** If Turbo/history escapes /github-proxy, Vite SPA loads inside iframe → stacked 菜单 bars. Reset once. */
  const onFrameLoad = useCallback(() => {
    try {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      const path = win.location.pathname || "";
      if (path === "/github-proxy" || path.startsWith("/github-proxy/")) return;
      if (nestResetsRef.current >= 2) return;
      nestResetsRef.current += 1;
      console.warn("[GithubPage] nested feudal SPA detected at", path, "— resetting proxy iframe");
      setEpoch((n) => n + 1);
    } catch {
      /* cross-origin unexpected */
    }
  }, []);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (!ev.data || ev.data.type !== "feudal-proxy-nest") return;
      if (nestResetsRef.current >= 2) return;
      nestResetsRef.current += 1;
      setEpoch((n) => n + 1);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  return (
    <div style={fillWrapperStyle} className="github-page">
      <div style={toolbarStyle} role="toolbar" aria-label="GitHub">
        <div style={{ fontWeight: 600, fontSize: 13, marginRight: "auto" }}>GitHub（组网代理）</div>
        <span style={noticeStyle}>
          经盒子出口同源代理；登录/OAuth 可能不稳，浏览仓库一般可用
        </span>
        <button type="button" style={buttonStyle} title="重新加载代理页" onClick={reload}>
          刷新
        </button>
        <button type="button" style={buttonStyle} title="新标签打开代理页" onClick={openProxyTab}>
          代理新标
        </button>
        <button type="button" style={primaryButtonStyle} title="系统浏览器打开 github.com" onClick={openExternal}>
          外开官网
        </button>
      </div>
      <div style={frameWrapStyle}>
        <iframe
          ref={iframeRef}
          key={epoch}
          src={GITHUB_PROXY_PATH}
          title="GitHub (mesh proxy)"
          style={iframeStyle}
          referrerPolicy="no-referrer-when-downgrade"
          allow="clipboard-read; clipboard-write"
          onLoad={onFrameLoad}
        />
      </div>
    </div>
  );
}
