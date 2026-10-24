import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { openUrlInDefaultBrowser } from "./electronApi";
import ModelPicker from "./ModelPicker";
import {
  buildModelOptions,
  selectionToValue,
  type ModelSettingsSnapshot,
} from "./modelSettingsApi";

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
  position: "relative",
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

const HINA_DEFAULT_LABEL = "默认（ai.json 配置的模型）";
/** 悬浮下拉吸在内页顶栏（约 50px 高）下沿，避开它的分支 / 导入 / 设置按钮 */
const FLOAT_MENU_TOP = 56;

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
      <iframe key={epoch} src={base} title="日奈剧情演绎" style={fillElementStyle} />
      <HinaFloatToolsMenu base={base} />
    </div>
  );
}

/**
 * 右上角悬浮下拉：模型选择 + 新窗口打开收进一个面板，不单独占页面顶部一行。
 * iframe 内部点击不会冒泡到本页，所以打开时铺一层透明 backdrop 负责收起；
 * 面板（含 ModelPicker）常驻挂载、只切 display，探测结果与选中状态不丢。
 */
function HinaFloatToolsMenu({ base }: { base: string }) {
  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState<ModelSettingsSnapshot | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const chainProvider = snap?.defaults.hinaProvider ?? "云端";
  const current = snap ? selectionToValue(snap.settings.hina) : "default";
  const currentLabel = snap
    ? buildModelOptions(snap, HINA_DEFAULT_LABEL, chainProvider).find((o) => o.value === current)?.label ?? current
    : "模型…";

  return (
    <div style={{ position: "absolute", top: FLOAT_MENU_TOP, right: 10, zIndex: 110 }}>
      <button
        type="button"
        style={{
          ...buttonStyle,
          padding: "4px 12px",
          fontSize: 12,
          maxWidth: 280,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          backgroundColor: "rgba(255,255,255,.94)",
          boxShadow: "0 1px 4px rgba(0,0,0,.22)",
        }}
        title={`当前模型：${currentLabel}（点击切换）`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {currentLabel} ▾
      </button>
      {/* 透明 backdrop：点面板外（含 iframe 内部）收起 */}
      <div
        style={{ position: "fixed", inset: 0, zIndex: 100, display: open ? "block" : "none" }}
        onPointerDown={() => setOpen(false)}
        aria-hidden
      />
      <div
        role="menu"
        aria-label="日奈页工具"
        style={{
          position: "absolute",
          top: "calc(100% + 6px)",
          right: 0,
          zIndex: 110,
          display: open ? "flex" : "none",
          flexDirection: "column",
          gap: 10,
          minWidth: 300,
          padding: "12px",
          borderRadius: 10,
          border: "1px solid #d9dfe8",
          background: "#fff",
          boxShadow: "0 8px 24px rgba(0,0,0,.2)",
        }}
      >
        <ModelPicker
          page="hina"
          defaultLabel={HINA_DEFAULT_LABEL}
          snapshot={snap}
          onSnapshot={setSnap}
          selectStyle={{ maxWidth: "none" }}
        />
        <button
          type="button"
          style={{ ...buttonStyle, fontSize: 13, padding: "5px 12px" }}
          onClick={() => openUrlInDefaultBrowser(new URL(base, window.location.href).href)}
        >
          新窗口打开
        </button>
      </div>
    </div>
  );
}
