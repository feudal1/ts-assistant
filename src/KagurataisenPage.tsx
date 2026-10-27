import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { openUrlInDefaultBrowser } from "./electronApi";
import { openRootTabAsPopup } from "./openRootTabAsPopup";

/**
 * 神楽大戦・陰之巻（にじGAME）。
 * 默认进 /app/start/...#loaded（点「开始」后的页）。
 * 工作助手菜单弹独立窗；主助手外壳不藏。
 *
 * 内嵌走盒子同源反向代理（/kagura-proxy → nijiyome-proxy :8803），客户端不直连 nijiyome。
 * 仍无公开「纯游戏」深链；弹窗内用外层 overflow 裁切 + 放大。整站模式可回看登录/开始。
 * 外开：HTTPS 组网优先同源代理 URL（Cookie 可回壳）；HTTP 组网仍开官网。
 *
 * 裁切仅用于游戏视口：登录 / top / OAuth 等非游戏页自动关裁切，避免点「開始」后黑屏。
 */
export const KAGURATAISEN_URL = "https://www.nijiyome.jp/app/start/kagurataisen#loaded";

/** Same-origin mesh reverse proxy start URL. Vite: /kagura-proxy → :8803 */
export const KAGURA_PROXY_PATH = "/kagura-proxy/app/start/kagurataisen#loaded";

const CROP_STORAGE_KEY = "feudal-kagura-game-crop-v1";
const PROXY_PREFIX = "/kagura-proxy";

/** 裁切比例（相对整页 iframe 内容），基于站头约 50px、appsIframe 上下 padding、约 4:3 游戏区估的默认值 */
export type KaguraCropInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

const DEFAULT_CROP: KaguraCropInsets = {
  top: 0.11,
  right: 0.07,
  bottom: 0.2,
  left: 0.07,
};

type CropState = {
  enabled: boolean;
  insets: KaguraCropInsets;
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(0.45, Math.max(0, n));
}

function normalizeInsets(raw: Partial<KaguraCropInsets> | undefined): KaguraCropInsets {
  const top = clamp01(raw?.top ?? DEFAULT_CROP.top);
  const right = clamp01(raw?.right ?? DEFAULT_CROP.right);
  const bottom = clamp01(raw?.bottom ?? DEFAULT_CROP.bottom);
  const left = clamp01(raw?.left ?? DEFAULT_CROP.left);
  // 保证可见区至少约 20%
  const maxH = Math.max(0, 0.8 - top);
  const maxW = Math.max(0, 0.8 - left);
  return {
    top,
    right: Math.min(right, maxW),
    bottom: Math.min(bottom, maxH),
    left,
  };
}

function loadCropState(): CropState {
  try {
    const raw = localStorage.getItem(CROP_STORAGE_KEY);
    if (!raw) return { enabled: true, insets: { ...DEFAULT_CROP } };
    const parsed = JSON.parse(raw) as Partial<CropState> & { insets?: Partial<KaguraCropInsets> };
    return {
      enabled: parsed.enabled !== false,
      insets: normalizeInsets(parsed.insets),
    };
  } catch {
    return { enabled: true, insets: { ...DEFAULT_CROP } };
  }
}

function saveCropState(state: CropState): void {
  try {
    localStorage.setItem(CROP_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore quota */
  }
}

function isDetachedLayout(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("detached") === "1";
  } catch {
    return false;
  }
}

/**
 * 仅游戏 start 页适合「只游戏」裁切。
 * /app/top（点開始前大厅）、/login、OAuth、其它站壳页必须整站，否则裁成黑屏。
 */
export function isKaguraGameCropPath(pathname: string): boolean {
  let p = pathname || "/";
  if (p === PROXY_PREFIX || p.startsWith(`${PROXY_PREFIX}/`)) {
    p = p.slice(PROXY_PREFIX.length) || "/";
  }
  if (
    p.startsWith("/login") ||
    p.startsWith("/authprovider") ||
    p.startsWith("/__dlsite") ||
    p.startsWith("/__com") ||
    p.startsWith("/__help") ||
    p.startsWith("/__dev") ||
    p.startsWith("/app/top/")
  ) {
    return false;
  }
  // 游戏入口 / 已加载局内
  if (p.startsWith("/app/start/")) return true;
  return false;
}

type IframeLoc = {
  pathname: string;
  search: string;
  hash: string;
};

function readIframeLoc(iframe: HTMLIFrameElement | null): IframeLoc | null {
  if (!iframe) return null;
  try {
    const loc = iframe.contentWindow?.location;
    if (!loc) return null;
    return {
      pathname: loc.pathname || "/",
      search: loc.search || "",
      hash: loc.hash || "",
    };
  } catch {
    // 若导航逃出同源代理，无法读 path —— 视为非游戏页，关掉裁切以免黑屏
    return null;
  }
}

function readIframePath(iframe: HTMLIFrameElement | null): string | null {
  return readIframeLoc(iframe)?.pathname ?? null;
}

/** 与 nijiyome-proxy.mjs PREFIX_UPSTREAMS 一致：把 /kagura-proxy/... 映回原站 URL */
const PREFIX_UPSTREAMS: ReadonlyArray<{ prefix: string; origin: string }> = [
  { prefix: "__dlsite_login", origin: "https://login.dlsite.com" },
  { prefix: "__dlsite", origin: "https://www.dlsite.com" },
  { prefix: "__help", origin: "https://help.nijiyome.com" },
  { prefix: "__dev", origin: "https://dev.nijiyome.com" },
  { prefix: "__com", origin: "https://www.nijiyome.com" },
];

const DEFAULT_UPSTREAM_ORIGIN = "https://www.nijiyome.jp";

export function proxyPathToUpstream(pathname: string, search = "", hash = ""): string {
  let p = pathname || "/";
  if (p === PROXY_PREFIX || p.startsWith(`${PROXY_PREFIX}/`)) {
    p = p.slice(PROXY_PREFIX.length) || "/";
  }
  for (const { prefix, origin } of PREFIX_UPSTREAMS) {
    const marker = `/${prefix}`;
    if (p === marker || p.startsWith(`${marker}/`)) {
      const rest = p === marker ? "/" : p.slice(marker.length) || "/";
      return `${origin}${rest}${search}${hash}`;
    }
  }
  return `${DEFAULT_UPSTREAM_ORIGIN}${p.startsWith("/") ? p : `/${p}`}${search}${hash}`;
}

function toProxyHref(pathname: string, search = "", hash = ""): string {
  let p = pathname || "/";
  if (!(p === PROXY_PREFIX || p.startsWith(`${PROXY_PREFIX}/`))) {
    p = `${PROXY_PREFIX}${p.startsWith("/") ? p : `/${p}`}`;
  }
  return `${p}${search}${hash}`;
}

function upstreamFromLoc(loc: IframeLoc): string {
  return proxyPathToUpstream(loc.pathname, loc.search, loc.hash);
}


/** DLsite 登录 / Cloudflare 安全验证：iframe+HTTP 组网几乎过不去，应外开系统浏览器 */
export function isDlsiteLoginOrCfChallengeUrl(upstreamUrl: string): boolean {
  if (!upstreamUrl) return false;
  try {
    const u = new URL(upstreamUrl);
    if (u.hostname === "login.dlsite.com") return true;
    if (u.pathname.includes("/cdn-cgi/")) return true;
  } catch {
    /* fall through */
  }
  return /login\.dlsite\.com|cdn-cgi\/challenge|__cf_chl_/i.test(upstreamUrl);
}

/** Mesh page served over Tailscale Serve HTTPS (MagicDNS .ts.net or forwarded HTTPS). */
export function isMeshHttpsContext(): boolean {
  try {
    if (typeof window === "undefined") return false;
    if (window.location.protocol !== "https:") return false;
    const host = window.location.hostname.toLowerCase();
    return host.endsWith(".ts.net") || host.startsWith("100.");
  } catch {
    return false;
  }
}

/** Absolute same-origin proxy URL for system-browser login (cookies return to shell). */
function meshProxyAbsoluteUrl(proxyHref: string): string {
  const path = proxyHref.startsWith("/") ? proxyHref : `/${proxyHref}`;
  try {
    return new URL(path, window.location.origin).href;
  } catch {
    return `${window.location.origin}${path}`;
  }
}

function peekIframeCfChallenge(iframe: HTMLIFrameElement | null): boolean {
  if (!iframe) return false;
  try {
    const doc = iframe.contentDocument;
    if (!doc) return false;
    const title = (doc.title || "").toLowerCase();
    if (title.includes("just a moment") || title.includes("安全验证")) return true;
    const bodyText = doc.body?.innerText || "";
    if (
      bodyText.includes("正在进行安全验证") ||
      bodyText.includes("无法连接到网站") ||
      bodyText.includes("安全验证过程无法完成") ||
      bodyText.includes("Enable JavaScript and cookies to continue")
    ) {
      return true;
    }
    const html = doc.documentElement?.innerHTML || "";
    if (html.includes("_cf_chl_opt") || html.includes("challenge-platform")) return true;
  } catch {
    return false;
  }
  return false;
}


const fillWrapperStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  height: "100%",
  display: "flex",
  flexDirection: "column",
  backgroundColor: "#000",
  position: "relative",
};

const frameWrapStyle: CSSProperties = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  width: "100%",
  height: "100%",
  backgroundColor: "#000",
  overflow: "hidden",
};

function buildIframeStyle(cropEnabled: boolean, insets: KaguraCropInsets): CSSProperties {
  if (!cropEnabled) {
    return {
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      border: "none",
      display: "block",
      backgroundColor: "#000",
    };
  }
  const vw = Math.max(0.2, 1 - insets.left - insets.right);
  const vh = Math.max(0.2, 1 - insets.top - insets.bottom);
  return {
    position: "absolute",
    border: "none",
    display: "block",
    backgroundColor: "#000",
    width: `${(100 / vw).toFixed(4)}%`,
    height: `${(100 / vh).toFixed(4)}%`,
    left: `${((-insets.left / vw) * 100).toFixed(4)}%`,
    top: `${((-insets.top / vh) * 100).toFixed(4)}%`,
  };
}

const emptyStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 12,
  padding: 24,
  color: "#e8eaed",
  backgroundColor: "#111418",
  textAlign: "center",
  zIndex: 1,
};

const buttonStyle: CSSProperties = {
  padding: "4px 10px",
  borderRadius: 6,
  border: "1px solid rgba(255,255,255,0.18)",
  backgroundColor: "rgba(255,255,255,0.08)",
  color: "#f2f3f5",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
};

const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  backgroundColor: "#1664ff",
  borderColor: "#1664ff",
  color: "#fff",
};

const nudgeStyle: CSSProperties = {
  ...buttonStyle,
  padding: "2px 7px",
  fontSize: 11,
  minWidth: 28,
};

const hintStyle: CSSProperties = {
  fontSize: 11,
  color: "#f7c948",
  maxWidth: 280,
  lineHeight: 1.35,
};

/**
 * 神楽大戦 iframe。
 * - 独立弹窗（detached）：默认「只游戏」裁切站头/底栏；可切回整站或微调裁切。
 * - 非游戏页（login/top/oauth）自动关裁切，顶栏保持可见。
 * - 主窗口（少见）：正常主区嵌入，不藏导航。
 */
export default function KagurataisenPage() {
  const detached = isDetachedLayout();
  const [epoch, setEpoch] = useState(0);
  /** remount 时用的代理 src；正常刷新不改这个，避免跳回入口 */
  const [embedSrc, setEmbedSrc] = useState(KAGURA_PROXY_PATH);
  const [frameBlocked, setFrameBlocked] = useState(false);
  const [barVisible, setBarVisible] = useState(true);
  const [crop, setCrop] = useState<CropState>(() => loadCropState());
  /** 当前 iframe 路径是否允许裁切（同源代理可读） */
  const [pathAllowsCrop, setPathAllowsCrop] = useState(false);
  /** 工具条显示的原站 URL（非代理 path） */
  const [currentUpstreamUrl, setCurrentUpstreamUrl] = useState(() =>
    proxyPathToUpstream("/kagura-proxy/app/start/kagurataisen", "", "#loaded"),
  );
  const hideTimerRef = useRef<number | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  /** 最近一次同源代理地址，供 remount / 失败回退用 */
  const lastProxyHrefRef = useRef(KAGURA_PROXY_PATH);
  /** Cloudflare / DLsite 登录：提示外开 */
  const [cfLoginHint, setCfLoginHint] = useState(false);
  /** 同一登录会话只自动外开一次，避免轮询反复弹窗 */
  const autoExternalOnceRef = useRef(false);

  useEffect(() => {
    document.documentElement.classList.remove("kagura-game-window");
    return () => document.documentElement.classList.remove("kagura-game-window");
  }, []);

  useEffect(() => {
    saveCropState(crop);
  }, [crop]);

  const bumpBar = useCallback(() => {
    setBarVisible(true);
    if (hideTimerRef.current != null) window.clearTimeout(hideTimerRef.current);
    // 非游戏页（登录/大厅）保持顶栏，方便切「整站」/外开；仅游戏页才自动收起
    if (detached && pathAllowsCrop) {
      hideTimerRef.current = window.setTimeout(() => setBarVisible(false), 3200);
    }
  }, [detached, pathAllowsCrop]);

  useEffect(() => {
    bumpBar();
    return () => {
      if (hideTimerRef.current != null) window.clearTimeout(hideTimerRef.current);
    };
  }, [bumpBar]);

  // 同源 /kagura-proxy：轮询 iframe 路径（裁切 + 原站地址条 + CF/登录外开）
  useEffect(() => {
    const tick = () => {
      const loc = readIframeLoc(iframeRef.current);
      let upstream = "";
      if (loc) {
        lastProxyHrefRef.current = toProxyHref(loc.pathname, loc.search, loc.hash);
        upstream = upstreamFromLoc(loc);
        setCurrentUpstreamUrl((prev) => (prev === upstream ? prev : upstream));
      }
      const cfDoc = peekIframeCfChallenge(iframeRef.current);
      const loginOrCf =
        cfDoc ||
        (upstream ? isDlsiteLoginOrCfChallengeUrl(upstream) : false) ||
        (loc != null &&
          (loc.pathname.includes("/__dlsite_login") || loc.pathname.includes("/cdn-cgi")));
      setCfLoginHint((prev) => {
        if (prev === loginOrCf) return prev;
        if (loginOrCf) queueMicrotask(() => bumpBar());
        return loginOrCf;
      });
      if (loginOrCf && !autoExternalOnceRef.current) {
        autoExternalOnceRef.current = true;
        // HTTPS 组网：外开同源代理登录页，CF 通过后 Secure Cookie 能回到壳内。
        // HTTP 组网：只能外开原站（壳内种不上 Secure Cookie）。
        const url = isMeshHttpsContext()
          ? meshProxyAbsoluteUrl(lastProxyHrefRef.current || "/kagura-proxy/__dlsite_login/")
          : upstream && /^https?:\/\//i.test(upstream)
            ? upstream
            : "https://login.dlsite.com/";
        openUrlInDefaultBrowser(url);
        queueMicrotask(() => bumpBar());
      }
      if (!loginOrCf) {
        // 离开登录/挑战页后，允许下次再进时再自动外开一次
        autoExternalOnceRef.current = false;
      }
      if (!detached) {
        setPathAllowsCrop(true);
        return;
      }
      const path = loc?.pathname ?? null;
      const allow = path != null && isKaguraGameCropPath(path);
      setPathAllowsCrop((prev) => {
        if (prev !== allow) {
          queueMicrotask(() => bumpBar());
        }
        return allow;
      });
    };
    tick();
    const id = window.setInterval(tick, 400);
    return () => window.clearInterval(id);
  }, [detached, epoch, bumpBar]);

  const meshHttps = isMeshHttpsContext();

  const openExternal = useCallback(() => {
    // On HTTPS mesh: prefer same-origin proxy page so Secure cookies can return to the shell.
    // On HTTP mesh: open official upstream (HTTP cannot store Secure cookies on mesh host anyway).
    if (meshHttps) {
      openUrlInDefaultBrowser(meshProxyAbsoluteUrl(lastProxyHrefRef.current || KAGURA_PROXY_PATH));
      return;
    }
    const url =
      currentUpstreamUrl && /^https?:\/\//i.test(currentUpstreamUrl)
        ? currentUpstreamUrl
        : KAGURATAISEN_URL;
    openUrlInDefaultBrowser(url);
  }, [currentUpstreamUrl, meshHttps]);

  const openLoginExternal = useCallback(() => {
    if (meshHttps) {
      openUrlInDefaultBrowser(meshProxyAbsoluteUrl(lastProxyHrefRef.current || "/kagura-proxy/__dlsite_login/"));
    } else {
      const url =
        currentUpstreamUrl && /^https?:\/\//i.test(currentUpstreamUrl)
          ? currentUpstreamUrl
          : "https://login.dlsite.com/";
      openUrlInDefaultBrowser(url);
    }
    setCfLoginHint(true);
    bumpBar();
  }, [currentUpstreamUrl, bumpBar, meshHttps]);

  const reload = useCallback(() => {
    setFrameBlocked(false);
    const iframe = iframeRef.current;
    try {
      const win = iframe?.contentWindow;
      if (win?.location) {
        // 刷新当前已打开的代理页，不要重置到 start 入口
        win.location.reload();
        bumpBar();
        return;
      }
    } catch {
      /* 跨域或未就绪：下面 remount 到最近一页 */
    }
    setEmbedSrc(lastProxyHrefRef.current || KAGURA_PROXY_PATH);
    setPathAllowsCrop(false);
    setEpoch((n) => n + 1);
  }, [bumpBar]);

  const toggleFullscreen = useCallback(async () => {
    const el = pageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      /* 浏览器拒绝全屏时忽略 */
    }
    bumpBar();
  }, [bumpBar]);

  const openStandalone = useCallback(() => {
    openRootTabAsPopup("kagurataisen");
  }, []);

  const setCropEnabled = useCallback((enabled: boolean) => {
    setCrop((prev) => ({ ...prev, enabled }));
    bumpBar();
  }, [bumpBar]);

  const nudge = useCallback(
    (patch: Partial<KaguraCropInsets>) => {
      setCrop((prev) => {
        const next = { ...prev.insets };
        for (const [k, v] of Object.entries(patch) as [keyof KaguraCropInsets, number][]) {
          next[k] = prev.insets[k] + v;
        }
        return { ...prev, enabled: true, insets: normalizeInsets(next) };
      });
      bumpBar();
    },
    [bumpBar],
  );

  const resetCrop = useCallback(() => {
    setCrop({ enabled: true, insets: { ...DEFAULT_CROP } });
    bumpBar();
  }, [bumpBar]);

  const cropActive = detached && crop.enabled && pathAllowsCrop;
  const cropSuspended = detached && crop.enabled && !pathAllowsCrop;
  const iframeStyle = useMemo(
    () => buildIframeStyle(cropActive, crop.insets),
    [cropActive, crop.insets],
  );

  return (
    <div
      ref={pageRef}
      style={fillWrapperStyle}
      className={`kagurataisen-page${detached ? " kagurataisen-page--game" : ""}`}
      onMouseMove={detached ? bumpBar : undefined}
      onPointerDown={detached ? bumpBar : undefined}
    >
      <div
        className={`kagurataisen-game-bar${barVisible || !detached || cropSuspended ? " is-visible" : ""}`}
        role="toolbar"
        aria-label="神楽大戦"
      >
        <div className="kagurataisen-game-bar__title">{meshHttps ? "神楽大戦（HTTPS 组网）" : "神楽大戦（组网代理）"}</div>
        <div
          className="kagurataisen-game-bar__url"
          title={currentUpstreamUrl}
          aria-label="当前原网页地址"
        >
          {currentUpstreamUrl}
        </div>
        {detached ? (
          <>
            <button
              type="button"
              style={crop.enabled && !cropSuspended ? primaryButtonStyle : buttonStyle}
              title="裁切站头/底栏，尽量只留游戏视口（跨域无法精确锁 canvas）"
              onClick={() => setCropEnabled(true)}
            >
              只游戏
            </button>
            <button
              type="button"
              style={!crop.enabled || cropSuspended ? primaryButtonStyle : buttonStyle}
              title="显示完整 nijiyome 页（登录、点开始时用）"
              onClick={() => setCropEnabled(false)}
            >
              整站
            </button>
            {cropSuspended ? (
              <span style={hintStyle} title="登录/大厅/OAuth 页已自动关闭裁切，回到游戏页会恢复「只游戏」">
                已暂时整站（登录/大厅）
              </span>
            ) : null}
            {crop.enabled && pathAllowsCrop ? (
              <span className="kagurataisen-crop-nudge" aria-label="微调裁切">
                <button type="button" style={nudgeStyle} title="多裁一点顶栏" onClick={() => nudge({ top: 0.015 })}>
                  上+
                </button>
                <button type="button" style={nudgeStyle} title="少裁一点顶栏" onClick={() => nudge({ top: -0.015 })}>
                  上-
                </button>
                <button type="button" style={nudgeStyle} title="多裁一点底栏" onClick={() => nudge({ bottom: 0.015 })}>
                  下+
                </button>
                <button type="button" style={nudgeStyle} title="少裁一点底栏" onClick={() => nudge({ bottom: -0.015 })}>
                  下-
                </button>
                <button type="button" style={nudgeStyle} title="多裁左右" onClick={() => nudge({ left: 0.01, right: 0.01 })}>
                  左右+
                </button>
                <button type="button" style={nudgeStyle} title="少裁左右" onClick={() => nudge({ left: -0.01, right: -0.01 })}>
                  左右-
                </button>
                <button type="button" style={nudgeStyle} title="恢复默认裁切" onClick={resetCrop}>
                  重置
                </button>
              </span>
            ) : null}
          </>
        ) : null}
        <button type="button" style={buttonStyle} title="浏览器全屏" onClick={() => void toggleFullscreen()}>
          全屏
        </button>
        {!detached ? (
          <button
            type="button"
            style={primaryButtonStyle}
            title="另开独立游戏窗口（系统标题栏弹窗，非浮游球）"
            onClick={openStandalone}
          >
            独立窗口
          </button>
        ) : null}
        <button type="button" style={buttonStyle} title="刷新当前页（不停在入口）" onClick={reload}>
          刷新
        </button>
        <button type="button" style={buttonStyle} onClick={openExternal}>
          外开
        </button>
        {cfLoginHint ? (
          <button
            type="button"
            style={primaryButtonStyle}
            title="在系统浏览器完成 Cloudflare 安全验证与登录"
            onClick={openLoginExternal}
          >
            外开登录
          </button>
        ) : null}
      </div>
      <div
        style={frameWrapStyle}
        className={cropActive ? "kagurataisen-frame--crop" : undefined}
      >
        {cfLoginHint ? (
          <div
            role="status"
            style={{
              position: "absolute",
              left: 12,
              right: 12,
              top: 12,
              zIndex: 3,
              padding: "12px 14px",
              borderRadius: 10,
              background: "rgba(20,24,32,0.94)",
              border: "1px solid rgba(247,201,72,0.45)",
              color: "#f2f3f5",
              fontSize: 13,
              lineHeight: 1.45,
              boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
              maxWidth: 560,
            }}
          >
            <div style={{ fontWeight: 600, color: "#f7c948" }}>登录需在系统浏览器完成安全验证</div>
            <div style={{ color: "#c9cdd4" }}>
              {meshHttps ? (
                <>
                  DLsite / Cloudflare 在 iframe 里经常过不去。已外开<strong>组网 HTTPS 同源登录页</strong>（不是裸 login.dlsite.com），验证通过后 Cookie 可回到本壳；完成后点「刷新壳内」。
                  若设备没有 MagicDNS，请改用电脑/已开 MagicDNS 的客户端打开 HTTPS 入口再登。
                </>
              ) : (
                <>
                  DLsite / Cloudflare 验证在 HTTP 组网 iframe 里经常失败。已外开登录页；但 HTTP 种不上 Secure Cookie，外开原站登录也回不了壳内。
                  请改用 Tailscale HTTPS 入口（MagicDNS，形如 https://…ts.net）再打开神楽，外开会走同源代理。
                </>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" style={primaryButtonStyle} onClick={openLoginExternal}>
                外开登录
              </button>
              <button type="button" style={buttonStyle} onClick={reload}>
                刷新壳内
              </button>
            </div>
          </div>
        ) : null}
        {frameBlocked ? (
          <div style={emptyStyle}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>内嵌页未能显示</div>
            <div style={{ fontSize: 13, color: "#86909c", maxWidth: 440 }}>
              神楽代理未就绪，或登录/年龄门未通过。请确认盒子 nijiyome-proxy :8803 已启动，或用系统浏览器打开官网。
            </div>
            <button type="button" style={primaryButtonStyle} onClick={openExternal}>
              系统浏览器打开
            </button>
            <button type="button" style={buttonStyle} onClick={reload}>
              重试内嵌
            </button>
          </div>
        ) : (
          <iframe
            key={epoch}
            ref={iframeRef}
            src={embedSrc}
            title="神楽大戦"
            style={iframeStyle}
            allow="autoplay; fullscreen; clipboard-read; clipboard-write; gamepad"
            referrerPolicy="no-referrer-when-downgrade"
            allowFullScreen
            onLoad={() => {
              const loc = readIframeLoc(iframeRef.current);
              if (loc == null) {
                setPathAllowsCrop(false);
              } else {
                lastProxyHrefRef.current = toProxyHref(loc.pathname, loc.search, loc.hash);
                const upstream = upstreamFromLoc(loc);
                setCurrentUpstreamUrl(upstream);
                setPathAllowsCrop(isKaguraGameCropPath(loc.pathname));
                const loginOrCf =
                  peekIframeCfChallenge(iframeRef.current) ||
                  isDlsiteLoginOrCfChallengeUrl(upstream) ||
                  loc.pathname.includes("/__dlsite_login") ||
                  loc.pathname.includes("/cdn-cgi");
                setCfLoginHint(loginOrCf);
                if (loginOrCf && !autoExternalOnceRef.current) {
                  autoExternalOnceRef.current = true;
                  openUrlInDefaultBrowser(
                    isMeshHttpsContext()
                      ? meshProxyAbsoluteUrl(lastProxyHrefRef.current || "/kagura-proxy/__dlsite_login/")
                      : upstream || "https://login.dlsite.com/",
                  );
                }
              }
              bumpBar();
            }}
            onError={() => setFrameBlocked(true)}
          />
        )}
      </div>
    </div>
  );
}
