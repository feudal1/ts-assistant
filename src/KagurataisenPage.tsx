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
 * 外开仍用官网 URL。
 */
export const KAGURATAISEN_URL = "https://www.nijiyome.jp/app/start/kagurataisen#loaded";

/** Same-origin mesh reverse proxy start URL. Vite: /kagura-proxy → :8803 */
export const KAGURA_PROXY_PATH = "/kagura-proxy/app/start/kagurataisen#loaded";

const CROP_STORAGE_KEY = "feudal-kagura-game-crop-v1";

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

/**
 * 神楽大戦 iframe。
 * - 独立弹窗（detached）：默认「只游戏」裁切站头/底栏；可切回整站或微调裁切。
 * - 主窗口（少见）：正常主区嵌入，不藏导航。
 */
export default function KagurataisenPage() {
  const detached = isDetachedLayout();
  const [epoch, setEpoch] = useState(0);
  const [frameBlocked, setFrameBlocked] = useState(false);
  const [barVisible, setBarVisible] = useState(true);
  const [crop, setCrop] = useState<CropState>(() => loadCropState());
  const hideTimerRef = useRef<number | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);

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
    if (detached) {
      hideTimerRef.current = window.setTimeout(() => setBarVisible(false), 3200);
    }
  }, [detached]);

  useEffect(() => {
    bumpBar();
    return () => {
      if (hideTimerRef.current != null) window.clearTimeout(hideTimerRef.current);
    };
  }, [bumpBar]);

  const openExternal = useCallback(() => {
    openUrlInDefaultBrowser(KAGURATAISEN_URL);
  }, []);

  const reload = useCallback(() => {
    setFrameBlocked(false);
    setEpoch((n) => n + 1);
  }, []);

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

  const cropActive = detached && crop.enabled;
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
        className={`kagurataisen-game-bar${barVisible || !detached ? " is-visible" : ""}`}
        role="toolbar"
        aria-label="神楽大戦"
      >
        <div className="kagurataisen-game-bar__title">神楽大戦（组网代理）</div>
        {detached ? (
          <>
            <button
              type="button"
              style={crop.enabled ? primaryButtonStyle : buttonStyle}
              title="裁切站头/底栏，尽量只留游戏视口（跨域无法精确锁 canvas）"
              onClick={() => setCropEnabled(true)}
            >
              只游戏
            </button>
            <button
              type="button"
              style={!crop.enabled ? primaryButtonStyle : buttonStyle}
              title="显示完整 nijiyome 页（登录、点开始时用）"
              onClick={() => setCropEnabled(false)}
            >
              整站
            </button>
            {crop.enabled ? (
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
        <button type="button" style={buttonStyle} title="重新加载内嵌页" onClick={reload}>
          刷新
        </button>
        <button type="button" style={buttonStyle} onClick={openExternal}>
          外开
        </button>
      </div>
      <div
        style={frameWrapStyle}
        className={cropActive ? "kagurataisen-frame--crop" : undefined}
      >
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
            src={KAGURA_PROXY_PATH}
            title="神楽大戦"
            style={iframeStyle}
            allow="autoplay; fullscreen; clipboard-read; clipboard-write; gamepad"
            referrerPolicy="no-referrer-when-downgrade"
            allowFullScreen
            onError={() => setFrameBlocked(true)}
          />
        )}
      </div>
    </div>
  );
}
