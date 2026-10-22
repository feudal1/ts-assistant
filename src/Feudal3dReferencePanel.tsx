import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { registerFeudal3dGamepadMenu } from "./feudal3dGamepad";

/**
 * Feudal3D 右侧参考面板：边看机械模型/图纸网站边建模。
 *
 * 懒石网带 `X-Frame-Options: SAMEORIGIN`，不能直接 iframe；Vite（dev/preview/公网隧道）上挂了
 * `/lazystones-proxy/<www|m>/…` 同源代理（vite-lazystones-proxy.ts），这里 iframe 走代理。
 * 代理不可用（Electron file:// 打包页、静态托管）时退回「右半屏新窗口」打开原站。
 *
 * 其它模型参考站多数也禁止内嵌，面板里给站点切换 + 右半屏/新标签打开；懒石网仍可内嵌。
 */

export const LAZYSTONES_DEFAULT_URL = "https://www.lazystones.com/project?category_type=mechanical_equipment";
const PROXY = "/lazystones-proxy";
const WIDTH_KEY = "feudal3d.lazystones.width";
const SITE_KEY = "feudal3d.lazystones.site";
const REF_SITE_KEY = "feudal3d.modelRef.siteId";
const MIN_W = 240;

type LazystonesHost = "www" | "m";

export type ModelRefEmbed = "lazystones" | "external";

export type ModelRefSite = {
  id: string;
  label: string;
  url: string;
  embed: ModelRefEmbed;
  /** 折叠菜单里的短说明 */
  tip?: string;
};

/** 模型参考站点清单（更多 → 模型参考站点；面板内可切换） */
export const MODEL_REF_SITES: ModelRefSite[] = [
  {
    id: "lazystones",
    label: "懒石网（机械设备）",
    url: LAZYSTONES_DEFAULT_URL,
    embed: "lazystones",
    tip: "右侧面板内嵌（同源代理）",
  },
  {
    id: "engtoolbox-flange",
    label: "Engineering Toolbox 法兰",
    url: "https://www.engineeringtoolbox.com/asme-carbon-stainless-steel-flanges-d_301.html",
    embed: "external",
    tip: "ASME 法兰尺寸表",
  },
  {
    id: "step-parts",
    label: "step.parts",
    url: "https://www.step.parts/",
    embed: "external",
    tip: "开源 STEP 零件库",
  },
  {
    id: "freecad-library",
    label: "FreeCAD Parts Library",
    url: "https://github.com/FreeCAD/FreeCAD-library",
    embed: "external",
    tip: "GitHub 零件库",
  },
  {
    id: "contentcentral",
    label: "3D ContentCentral",
    url: "https://www.3dcontentcentral.com/",
    embed: "external",
    tip: "厂商认证 CAD 模型",
  },
  {
    id: "traceparts",
    label: "TraceParts",
    url: "https://www.traceparts.com/",
    embed: "external",
    tip: "供应商零件目录",
  },
  {
    id: "misumi-incad",
    label: "米思米 inCAD 库",
    url: "https://www.misumi.com.cn/asia/incadlibrary/?bid_1=navi&bid_2=bid_sh_ec_20241205",
    embed: "external",
    tip: "米思米标准件 CAD 免费下载",
  },
  {
    id: "grabcad",
    label: "GrabCAD Library",
    url: "https://grabcad.com/library",
    embed: "external",
    tip: "社区整机/零件模型",
  },
  {
    id: "texas-flange-150",
    label: "Texas Flange Class 150",
    url: "https://texasflange.com/products/flange-dims-weights/ansi-b16-5-forged-flanges/class-150/",
    embed: "external",
    tip: "ANSI B16.5 Class 150 尺寸",
  },
];

export function modelRefSiteById(id: string | null | undefined): ModelRefSite {
  return MODEL_REF_SITES.find((s) => s.id === id) ?? MODEL_REF_SITES[0];
}

export function initialModelRefSiteId(): string {
  try {
    const saved = window.localStorage.getItem(REF_SITE_KEY);
    if (saved && MODEL_REF_SITES.some((s) => s.id === saved)) return saved;
  } catch {
    /* ignore */
  }
  return "lazystones";
}

function clampWidth(w: number): number {
  const max = Math.max(MIN_W, window.innerWidth - 160);
  return Math.round(Math.min(max, Math.max(MIN_W, w)));
}

function initialWidth(): number {
  const saved = Number(window.localStorage.getItem(WIDTH_KEY));
  if (Number.isFinite(saved) && saved > 0) return clampWidth(saved);
  return clampWidth(Math.min(560, window.innerWidth * 0.4));
}

function initialLazystonesHost(): LazystonesHost {
  const saved = window.localStorage.getItem(SITE_KEY);
  if (saved === "www" || saved === "m") return saved;
  return window.innerWidth < 900 ? "m" : "www";
}

/** 原站 URL → 同源代理 URL（只认 www / m 两个站） */
export function lazystonesProxyUrl(realUrl: string, site: LazystonesHost): string {
  try {
    const u = new URL(realUrl);
    return `${PROXY}/${site}${u.pathname}${u.search}${u.hash}`;
  } catch {
    return `${PROXY}/${site}/`;
  }
}

/** 代理 URL（iframe 当前地址）→ 原站 URL，供「新窗口打开」 */
function realUrlFromProxy(path: string): string | null {
  const m = /^\/lazystones-proxy\/(www|m)(\/.*)?$/.exec(path);
  if (!m) return null;
  return `https://${m[1]}.lazystones.com${m[2] || "/"}`;
}

/** 退路：在屏幕右半边弹出独立窗口打开参考站 */
export function openRefSitePopup(url: string, windowName = "feudal3d-model-ref"): void {
  const sw = window.screen?.availWidth || window.innerWidth;
  const sh = window.screen?.availHeight || window.innerHeight;
  const w = Math.round(sw / 2);
  const left = Math.round((window.screen as Screen & { availLeft?: number }).availLeft ?? 0) + sw - w;
  const top = Math.round((window.screen as Screen & { availTop?: number }).availTop ?? 0);
  const win = window.open(url, windowName, `popup=yes,width=${w},height=${sh},left=${left},top=${top}`);
  if (!win) window.open(url, "_blank", "noopener");
  else win.focus();
}

/** @deprecated 兼容旧调用名 */
export function openLazystonesPopup(url: string = LAZYSTONES_DEFAULT_URL): void {
  openRefSitePopup(url, "feudal3d-lazystones");
}

const panelStyle: CSSProperties = {
  position: "relative",
  flex: "0 0 auto",
  height: "100%",
  display: "flex",
  flexDirection: "column",
  background: "#fff",
  borderLeft: "1px solid #d9dfe8",
  boxShadow: "-4px 0 16px rgba(31,41,55,0.08)",
  minWidth: MIN_W,
  zIndex: 5,
};
const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 4,
  padding: "6px 8px",
  borderBottom: "1px solid #e5e7eb",
  background: "#f8fafc",
  font: "600 13px system-ui, sans-serif",
  color: "#1f2937",
  flexShrink: 0,
  flexWrap: "wrap",
};
const iconBtnStyle: CSSProperties = {
  border: "1px solid #d1d5db",
  background: "#fff",
  borderRadius: 6,
  padding: "2px 7px",
  font: "12px system-ui, sans-serif",
  color: "#374151",
  cursor: "pointer",
  lineHeight: "18px",
  whiteSpace: "nowrap",
};
const segStyle = (on: boolean): CSSProperties => ({
  ...iconBtnStyle,
  borderRadius: 0,
  background: on ? "#2563eb" : "#fff",
  color: on ? "#fff" : "#374151",
  borderColor: on ? "#2563eb" : "#d1d5db",
});
const dragHandleStyle: CSSProperties = {
  position: "absolute",
  left: -4,
  top: 0,
  bottom: 0,
  width: 8,
  cursor: "col-resize",
  zIndex: 2,
  touchAction: "none",
};
const selectStyle: CSSProperties = {
  flex: "1 1 140px",
  minWidth: 120,
  maxWidth: "100%",
  border: "1px solid #d1d5db",
  borderRadius: 6,
  padding: "2px 6px",
  font: "12px system-ui, sans-serif",
  color: "#1f2937",
  background: "#fff",
  lineHeight: "22px",
};

export function Feudal3dReferencePanel({
  onClose,
  siteId: siteIdProp,
  onSiteIdChange,
}: {
  onClose: () => void;
  /** 当前选中的参考站（受控）；不传则用本地记忆 */
  siteId?: string;
  onSiteIdChange?: (id: string) => void;
}) {
  const [width, setWidth] = useState(initialWidth);
  const [host, setHost] = useState<LazystonesHost>(initialLazystonesHost);
  const [dragging, setDragging] = useState(false);
  /** null=检测中，true=同源代理可用（iframe），false=退回新窗口 */
  const [proxyOk, setProxyOk] = useState<boolean | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("懒石网");
  const [innerSiteId, setInnerSiteId] = useState(siteIdProp ?? initialModelRefSiteId);
  const siteId = siteIdProp ?? innerSiteId;
  const activeSite = modelRefSiteById(siteId);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const currentRealUrl = useRef<string>(LAZYSTONES_DEFAULT_URL);
  /** iframe src 只在显式操作（切站/回首页）时变；站内跳转靠 onLoad 记录，避免重渲染把 iframe 拉回去 */
  const [src, setSrc] = useState(() => lazystonesProxyUrl(LAZYSTONES_DEFAULT_URL, initialLazystonesHost()));

  const setSiteId = useCallback(
    (id: string) => {
      if (!MODEL_REF_SITES.some((s) => s.id === id)) return;
      if (siteIdProp == null) setInnerSiteId(id);
      onSiteIdChange?.(id);
      try {
        window.localStorage.setItem(REF_SITE_KEY, id);
      } catch {
        /* ignore */
      }
    },
    [onSiteIdChange, siteIdProp],
  );

  useEffect(() => {
    if (siteIdProp != null && siteIdProp !== innerSiteId) setInnerSiteId(siteIdProp);
  }, [siteIdProp, innerSiteId]);

  useEffect(() => {
    if (window.location.protocol === "file:") {
      setProxyOk(false);
      return;
    }
    let alive = true;
    fetch(`${PROXY}/__health`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive) setProxyOk(Boolean(j && j.ok)); })
      .catch(() => { if (alive) setProxyOk(false); });
    return () => { alive = false; };
  }, []);

  // load 事件要等页面上百张缩略图都下完；最多提示 8 秒
  useEffect(() => {
    if (!loading || activeSite.embed !== "lazystones") return;
    const t = window.setTimeout(() => setLoading(false), 8000);
    return () => window.clearTimeout(t);
  }, [loading, src, reloadKey, activeSite.embed]);

  useEffect(() => { window.localStorage.setItem(WIDTH_KEY, String(width)); }, [width]);
  useEffect(() => { window.localStorage.setItem(SITE_KEY, host); }, [host]);
  useEffect(() => {
    const onResize = () => setWidth((w) => clampWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 切到懒石网时同步 iframe 首页；外站不碰懒石 iframe 状态
  useEffect(() => {
    if (activeSite.embed !== "lazystones") {
      setTitle(activeSite.label);
      currentRealUrl.current = activeSite.url;
      setLoading(false);
      return;
    }
    currentRealUrl.current = LAZYSTONES_DEFAULT_URL.replace("://www.", `://${host}.`);
    setTitle("懒石网");
    setLoading(true);
    setSrc(lazystonesProxyUrl(currentRealUrl.current, host));
    setReloadKey((k) => k + 1);
    // 只在切换到懒石 / 换 host 时重置；host 单独由按钮改
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 刻意只跟 siteId 与 embed 走
  }, [siteId, activeSite.embed, activeSite.label, activeSite.url]);

  const onFrameLoad = useCallback(() => {
    setLoading(false);
    try {
      const loc = frameRef.current?.contentWindow?.location;
      const real = loc ? realUrlFromProxy(loc.pathname + loc.search + loc.hash) : null;
      if (real) currentRealUrl.current = real;
      const t = frameRef.current?.contentDocument?.title;
      if (t) setTitle(t.replace(/\s*[–-]\s*懒石网\s*$/, "") || "懒石网");
    } catch {
      /* 跨域时读不到，保持上次地址 */
    }
  }, []);

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    setDragging(true);
    const move = (ev: PointerEvent) => setWidth(clampWidth(startW + (startX - ev.clientX)));
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const switchHost = (next: LazystonesHost) => {
    if (next === host) return;
    try {
      const u = new URL(currentRealUrl.current);
      u.hostname = `${next}.lazystones.com`;
      currentRealUrl.current = u.toString();
    } catch {
      currentRealUrl.current = LAZYSTONES_DEFAULT_URL;
    }
    setLoading(true);
    setHost(next);
    setSrc(lazystonesProxyUrl(currentRealUrl.current, next));
  };

  const goHome = () => {
    currentRealUrl.current = LAZYSTONES_DEFAULT_URL.replace("://www.", `://${host}.`);
    setLoading(true);
    setSrc(lazystonesProxyUrl(currentRealUrl.current, host));
    setReloadKey((k) => k + 1);
  };

  const goBack = () => {
    try {
      frameRef.current?.contentWindow?.history.back();
    } catch {
      goHome();
    }
  };

  const openCurrent = () => {
    const url = activeSite.embed === "lazystones" ? currentRealUrl.current : activeSite.url;
    openRefSitePopup(url, activeSite.embed === "lazystones" ? "feudal3d-lazystones" : `feudal3d-ref-${activeSite.id}`);
  };

  useEffect(() => registerFeudal3dGamepadMenu("ref", [
    { id: "close", label: "关闭参考面板", group: "面板", run: onClose },
    { id: "pop", label: "新窗口打开", group: "面板", run: openCurrent },
    ...(activeSite.embed === "lazystones" && proxyOk ? [
      { id: "www", label: host === "www" ? "· 电脑版" : "电脑版", group: "面板" as const, run: () => switchHost("www") },
      { id: "m", label: host === "m" ? "· 手机版" : "手机版", group: "面板" as const, run: () => switchHost("m") },
      { id: "back", label: "后退", group: "面板" as const, run: goBack },
      { id: "home", label: "回到列表", group: "面板" as const, run: goHome },
    ] : []),
  ], { overlay: true }), [onClose, siteId, host, proxyOk, activeSite.embed, activeSite.id, activeSite.url]);

  return (
    <aside style={{ ...panelStyle, width }} aria-label="模型参考">
      <div style={dragHandleStyle} title="拖动调整宽度" onPointerDown={startDrag} onDoubleClick={() => setWidth(clampWidth(window.innerWidth * 0.4))} />
      <div style={headerStyle}>
        <select
          aria-label="切换模型参考站点"
          style={selectStyle}
          value={siteId}
          title={activeSite.embed === "lazystones" ? (title || activeSite.label) : (activeSite.tip || activeSite.label)}
          onChange={(e) => setSiteId(e.target.value)}
        >
          {MODEL_REF_SITES.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
        {activeSite.embed === "lazystones" && proxyOk ? (
          <>
            <span style={{ display: "inline-flex" }}>
              <button type="button" style={{ ...segStyle(host === "www"), borderRadius: "6px 0 0 6px" }} title="电脑版页面" onClick={() => switchHost("www")}>电脑</button>
              <button type="button" style={{ ...segStyle(host === "m"), borderRadius: "0 6px 6px 0", marginLeft: -1 }} title="手机版页面（窄面板更好看）" onClick={() => switchHost("m")}>手机</button>
            </span>
            <button type="button" style={iconBtnStyle} title="后退" onClick={goBack}>←</button>
            <button type="button" style={iconBtnStyle} title="回到机械设备列表" onClick={goHome}>⌂</button>
          </>
        ) : null}
        <button type="button" style={iconBtnStyle} title="在右半屏新窗口打开原站" onClick={openCurrent}>↗</button>
        <button type="button" style={iconBtnStyle} title="关闭参考面板" onClick={onClose}>✕</button>
      </div>
      <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
        {activeSite.embed === "lazystones" ? (
          proxyOk ? (
            <>
              <iframe
                key={reloadKey}
                ref={frameRef}
                src={src}
                title="懒石网参考"
                onLoad={onFrameLoad}
                style={{ border: 0, width: "100%", height: "100%", display: "block", background: "#fff" }}
                referrerPolicy="no-referrer-when-downgrade"
              />
              {loading ? (
                <div style={{ position: "absolute", top: 8, left: "50%", transform: "translateX(-50%)", padding: "4px 10px", borderRadius: 6, background: "#111827cc", color: "#fff", font: "12px system-ui, sans-serif", pointerEvents: "none" }}>
                  加载懒石网…
                </div>
              ) : null}
            </>
          ) : proxyOk === false ? (
            <div style={{ padding: 16, font: "13px/1.7 system-ui, sans-serif", color: "#374151" }}>
              <p style={{ marginTop: 0 }}>懒石网禁止被其它网站内嵌（X-Frame-Options），当前环境没有同源代理（打包桌面版或静态托管）。</p>
              <button type="button" style={{ ...iconBtnStyle, padding: "6px 12px", background: "#2563eb", color: "#fff", borderColor: "#2563eb" }} onClick={openCurrent}>
                在右半屏新窗口打开
              </button>
            </div>
          ) : (
            <div style={{ padding: 16, font: "13px system-ui, sans-serif", color: "#6b7280" }}>检测代理…</div>
          )
        ) : (
          <div style={{ padding: 16, font: "13px/1.7 system-ui, sans-serif", color: "#374151", overflow: "auto", height: "100%", boxSizing: "border-box" }}>
            <div style={{ font: "600 14px system-ui, sans-serif", color: "#111827", marginBottom: 6 }}>{activeSite.label}</div>
            {activeSite.tip ? <p style={{ margin: "0 0 10px", color: "#6b7280" }}>{activeSite.tip}</p> : null}
            <p style={{ margin: "0 0 12px", wordBreak: "break-all", color: "#4b5563", fontSize: 12 }}>{activeSite.url}</p>
            <p style={{ margin: "0 0 14px" }}>
              多数模型站禁止被其它页面内嵌。点下面按钮在<strong>右半屏</strong>打开，建模区仍留在左边；也可在面板顶栏下拉框切换站点（含可内嵌的懒石网）。
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button
                type="button"
                style={{ ...iconBtnStyle, padding: "8px 14px", background: "#2563eb", color: "#fff", borderColor: "#2563eb", fontWeight: 600 }}
                onClick={openCurrent}
              >
                在右半屏新窗口打开
              </button>
              <a
                href={activeSite.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{ ...iconBtnStyle, padding: "8px 14px", textDecoration: "none", display: "inline-flex", alignItems: "center" }}
              >
                新标签打开
              </a>
            </div>
          </div>
        )}
        {/* 拖宽度时盖住 iframe，避免指针事件被 iframe 吞掉 */}
        {dragging ? <div style={{ position: "absolute", inset: 0, cursor: "col-resize" }} /> : null}
      </div>
      {dragging ? <div style={{ position: "fixed", inset: 0, zIndex: 9999, cursor: "col-resize" }} /> : null}
    </aside>
  );
}

export default Feudal3dReferencePanel;
