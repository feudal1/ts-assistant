import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getElectronApi } from "./electronApi";
import { swPluginRuntimeLogGetUrl } from "./swMcpClient";

async function resolveRuntimeLogFilePath(): Promise<string | null> {
  const api = getElectronApi();
  if (!api?.getPath) return null;
  const appData = await api.getPath("appData");
  return `${appData}\\SolidWorksAddinStudy\\plugin_runtime_log.txt`;
}

export default function SwPluginLogPage() {
  const [text, setText] = useState("");
  const [hint, setHint] = useState("");
  const [pollMs, setPollMs] = useState(1200);
  const [clearing, setClearing] = useState(false);
  const bottomRef = useRef<HTMLPreElement>(null);
  /** HTTP 连通状态：仅在 true↔false 切换时更新 hint，轮询不中断 */
  const httpUpRef = useRef<boolean | null>(null);

  const logUrl = useMemo(() => swPluginRuntimeLogGetUrl(), []);

  const markHttpDown = useCallback((message: string) => {
    if (httpUpRef.current === false) return;
    httpUpRef.current = false;
    setHint(message);
    if (import.meta.env.DEV) {
      console.warn("[sw-plugin-log]", message);
    }
  }, []);

  const markHttpUp = useCallback((t: string) => {
    const reconnected = httpUpRef.current === false;
    httpUpRef.current = true;
    setText(t);
    const hint = reconnected
      ? `已恢复连接 · ${t.length} 字符 · ${logUrl}`
      : `${t.length} 字符 · ${logUrl}（后端无内容时占位符仍会变灰说明已连通）`;
    setHint(hint);
    if (import.meta.env.DEV && reconnected) {
      console.info("[sw-plugin-log]", hint);
    }
  }, [logUrl]);

  const load = useCallback(async () => {
    const tryHttp = async (): Promise<boolean> => {
      if (!logUrl) {
        setHint(
          "未解析到日志地址（非浏览器环境？）。请在 .env 配置 VITE_CHAT_API_URL 或 VITE_SW_BRIDGE_URL。",
        );
        return false;
      }
      try {
        const r = await fetch(logUrl, { cache: "no-store" });
        const t = await r.text().catch(() => "");
        if (!r.ok) {
          markHttpDown(
            `HTTP ${r.status} — ${logUrl}${t.trim() ? ` · ${t.trim().slice(0, 200)}` : ""} · 插件 HTTP 不可用，轮询中…`,
          );
          return false;
        }
        markHttpUp(t);
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        markHttpDown(
          `请求失败「${msg}」— ${logUrl} · 请先启动 chat-proxy(8787) 与 SolidWorks 插件监听(8789) · 轮询中…`,
        );
        return false;
      }
    };

    const tryFile = async (): Promise<boolean> => {
      const api = getElectronApi();
      if (!api?.readTextFile) return false;
      try {
        const p = await resolveRuntimeLogFilePath();
        if (!p) return false;
        const raw = await api.readTextFile(p);
        setText(raw);
        if (httpUpRef.current !== false) {
          setHint(`来源：本机 ${p}`);
        }
        return true;
      } catch {
        return false;
      }
    };

    if (await tryHttp()) return;
    if (await tryFile()) return;

    setHint((h) =>
      h.trim().length > 0
        ? h
        : `无法通过 HTTP 或读盘加载日志。请求：${logUrl || "—"}`,
    );
  }, [logUrl, markHttpDown, markHttpUp]);

  const clearLog = useCallback(async () => {
    setClearing(true);
    try {
      const tryHttp = async (): Promise<boolean> => {
        if (!logUrl) return false;
        try {
          const r = await fetch(logUrl, { method: "DELETE", cache: "no-store" });
          const t = await r.text().catch(() => "");
          if (!r.ok) {
            setHint(
              `清空失败 HTTP ${r.status} — ${logUrl}${t.trim() ? ` · ${t.trim().slice(0, 200)}` : ""}`,
            );
            return false;
          }
          setText("");
          setHint(`已清空 · ${t.trim() || "ok"} · ${logUrl}`);
          return true;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          setHint(`清空请求失败「${msg}」— ${logUrl}`);
          return false;
        }
      };

      const tryFile = async (): Promise<boolean> => {
        const api = getElectronApi();
        if (!api?.writeTextFile) return false;
        try {
          const p = await resolveRuntimeLogFilePath();
          if (!p) return false;
          await api.writeTextFile(p, "");
          setText("");
          setHint(`已清空 · ${p}`);
          return true;
        } catch {
          return false;
        }
      };

      if (await tryHttp()) return;
      if (await tryFile()) return;

      setHint((h) =>
        h.trim().length > 0
          ? h
          : `无法清空（HTTP DELETE 与写盘均失败）。请求：${logUrl || "—"}`,
      );
    } finally {
      setClearing(false);
    }
  }, [logUrl]);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), pollMs);
    return () => window.clearInterval(id);
  }, [load, pollMs]);

  useEffect(() => {
    const el = bottomRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [text]);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>SolidWorks 插件日志</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            Console 镜像至 Roaming：<code>SolidWorksAddinStudy/plugin_runtime_log.txt</code>
            ，不再弹出 SW 侧的「实时输出」窗口；本页调用 <code>GET /api/sw-plugin-log</code>{" "}
            拉取末尾约 96KB（或通过 Electron 直接读日志文件）；「清空」对应{" "}
            <code>DELETE /api/sw-plugin-log</code>
            （Electron 下亦可直接写空文件）。
            <strong>仅</strong> <code>Console.WriteLine</code> 会进入此日志；SolidWorks 弹窗{" "}
            <code>SendMsgToUser</code> 不会，浏览器 DevTools 控制台也看不到插件输出。
            {logUrl ? (
              <>
                {" "}
                当前请求：<code style={{ wordBreak: "break-all" }}>{logUrl}</code>
              </>
            ) : null}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="primary" onClick={() => void load()}>
            立即刷新
          </button>
          <button
            type="button"
            disabled={clearing}
            onClick={() => void clearLog()}
          >
            {clearing ? "清空中…" : "清空日志"}
          </button>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            轮询(ms)
            <input
              type="number"
              min={400}
              step={100}
              value={pollMs}
              onChange={(e) => setPollMs(Math.max(400, Number(e.target.value) || 1200))}
              style={{ width: 84 }}
            />
          </label>
        </div>
      </header>
      <section className="detail-panel" style={{ flex: 1, minHeight: 0 }}>
        <div className="asm-toolbar" style={{ flexShrink: 0 }}>
          <span className="toolbar-muted">{hint || "…"}</span>
        </div>
        <div className="detail-scroll" style={{ flex: 1, minHeight: 0 }}>
          <pre
            ref={bottomRef}
            style={{
              margin: 0,
              padding: 12,
              fontSize: 14,
              fontFamily: "Consolas, ui-monospace, monospace",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              border: "1px solid #e5e6eb",
              borderRadius: 8,
              minHeight: "48vh",
              maxHeight: "72vh",
              overflow: "auto",
              background: "#fafafa",
            }}
          >
            {text || "（暂无内容；插件加载后执行的命令会向日志追加 Console 输出。）"}
          </pre>
        </div>
      </section>
    </div>
  );
}
