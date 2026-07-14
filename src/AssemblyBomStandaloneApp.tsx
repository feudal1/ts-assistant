import { useEffect, useState } from "react";
import AssemblyBomPage from "./AssemblyBomPage";
import { isElectron } from "./electronApi";
import SwBridgeToast from "./SwBridgeToast";

type AccessInfo = {
  port: number;
  lanAddresses: string[];
  lanUrls: string[];
  localhostUrl: string;
};

const VITE_PORT = 5173;

/** 把 "/api/chat" 之类的 base 路径去掉,返回 origin 形式 (http://1.2.3.4:5173) */
function stripApiBase(origin: string): string {
  return origin.replace(/\/api\/?$/, "");
}

/** 把 chat-proxy 返回的某条 lanUrl 从 "http://host:8787" 改成 "http://host:5173/assembly-bom" */
function buildViteUrl(lanUrl: string, path: string): string {
  // lanUrl 形如 http://host:8787 ,我们替换为 vite 端口
  try {
    const u = new URL(lanUrl);
    u.port = String(VITE_PORT);
    return `${u.protocol}//${u.hostname}:${u.port}${path}`;
  } catch {
    return "";
  }
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        } catch {
          /* clipboard 不可用时静默 */
        }
      }}
      style={{
        marginLeft: 4,
        padding: "0 6px",
        fontSize: 11,
        border: "1px solid #ccc",
        borderRadius: 3,
        background: copied ? "#d4edda" : "#fff",
        cursor: "pointer",
      }}
      title="复制"
    >
      {copied ? "✓" : "复制"}
    </button>
  );
}

/** 无主导航标签栏,供局域网 / 内网穿透浏览器单独打开装配体 BOM 页 */
export default function AssemblyBomStandaloneApp() {
  useEffect(() => {
    document.title = "装配体 BOM（独立入口）";
  }, []);

  const isDesktop = isElectron();
  const [accessInfo, setAccessInfo] = useState<AccessInfo | null>(null);
  const [accessInfoErr, setAccessInfoErr] = useState<string | null>(null);

  useEffect(() => {
    // 只在浏览器端(非桌面端)拉取局域网信息;chat-proxy 失败时静默降级
    if (isDesktop) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch("/api/access-info", { cache: "no-store" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = (await r.json()) as AccessInfo;
        if (!cancelled) setAccessInfo(data);
      } catch (e) {
        if (!cancelled) setAccessInfoErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isDesktop]);

  const currentPath = typeof window !== "undefined" ? window.location.pathname : "/assembly-bom";
  const currentOrigin = typeof window !== "undefined" ? stripApiBase(window.location.origin) : "";
  const currentUrl = `${currentOrigin}${currentPath}`;

  // 局域网可访问的 vite URL(端口 5173,带 /assembly-bom)
  const lanViteUrls: string[] = [];
  if (accessInfo?.lanUrls) {
    for (const u of accessInfo.lanUrls) {
      const v = buildViteUrl(u, currentPath);
      if (v) lanViteUrls.push(v);
    }
  }

  // 当前 origin 是否在局域网地址列表里(用于判断"当前是不是局域网访问")
  const isOnLan = Boolean(
    accessInfo?.lanAddresses?.some((ip) => currentOrigin.includes(`://${ip}:`)) ||
      currentOrigin.includes("://localhost:") ||
      currentOrigin.includes("://127.0.0.1:"),
  );

  const hint = isDesktop
    ? "当前在桌面端以独立入口打开。如需外网访问,请用浏览器打开此页或通过内网穿透配置。"
    : "此页由 chat-proxy 提供数据,请勿关闭本机的 npm run dev:api / dev:all。";

  return (
    <div className="app-shell app-shell--standalone-dimensions">
      <div
        className="toolbar-muted"
        style={{
          padding: "6px 16px",
          borderBottom: "1px solid #e3e3e3",
          background: "#fafbfc",
          fontSize: 12,
          display: "flex",
          gap: 12,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <span style={{ fontWeight: 700, color: "#222" }}>装配体 BOM 独立页</span>
        <span>
          · 当前:&nbsp;
          <code style={{ background: "#eef4ff", padding: "1px 6px", borderRadius: 3 }}>{currentUrl}</code>
          <CopyButton value={currentUrl} />
        </span>
        {!isDesktop && lanViteUrls.length > 0 ? (
          <span>
            · 局域网:&nbsp;
            {lanViteUrls.map((u, i) => (
              <span key={u} style={{ marginRight: 6 }}>
                <a
                  href={u}
                  style={{ color: "#0a66c2", textDecoration: "none" }}
                  title="在同网段浏览器打开"
                >
                  <code style={{ background: "#fff", padding: "1px 6px", borderRadius: 3, border: "1px solid #d0d7de" }}>
                    {u}
                  </code>
                </a>
                <CopyButton value={u} />
                {i < lanViteUrls.length - 1 ? "," : ""}
              </span>
            ))}
          </span>
        ) : null}
        {!isDesktop && accessInfoErr ? (
          <span style={{ color: "#999" }}>· 局域网信息: 拉取失败({accessInfoErr})</span>
        ) : null}
        {isOnLan ? null : !isDesktop ? (
          <span style={{ color: "#a05a00" }}>
            · 当前不是局域网访问(可能是穿透/外网),局域网链接见上方。
          </span>
        ) : null}
        <span>· {hint}</span>
      </div>
      <main className="root-main">
        <AssemblyBomPage standalone />
      </main>
      <SwBridgeToast />
    </div>
  );
}
