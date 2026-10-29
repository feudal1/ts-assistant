import { useCallback, useEffect, useState, type ReactNode } from "react";

/**
 * API Key 输入卡片：GET/PUT 同一个 chat-proxy 配置接口，
 * 掩码显示已存 Key，保存即热生效（DeepSeek / ZCode 等设置页共用）。
 */
type ChatConfig = { configured: boolean; masked?: string };

export default function ApiKeyCard({
  title,
  desc,
  inputId,
  placeholderPrefix,
  url,
  extra,
}: {
  title: string;
  desc: string;
  inputId: string;
  placeholderPrefix: string;
  url: string;
  extra?: ReactNode;
}) {
  const [config, setConfig] = useState<ChatConfig | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (response.ok) setConfig((await response.json()) as ChatConfig);
    } catch {
      setConfig(null);
    }
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (clear = false) => {
    if (busy) return;
    const nextKey = clear ? "" : apiKey.trim();
    if (!clear && !nextKey) {
      setMessage("请先把 Key 粘贴进输入框，再点保存（占位符不是 Key）。");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: nextKey }),
      });
      const data = (await response.json()) as ChatConfig & { success?: boolean; message?: string };
      if (!response.ok || !data.success) throw new Error(data.message || `HTTP ${response.status}`);
      setConfig(data);
      setApiKey("");
      setMessage(data.configured ? `已保存，当前 Key：${data.masked || "********"}` : "已清除本机 Key");
    } catch (error) {
      setMessage(`保存失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="about-card">
      <h3>{title}</h3>
      <p className="toolbar-muted">{desc}</p>
      <div className="about-form-row">
        <label htmlFor={inputId}>{title} API Key</label>
        <input
          id={inputId}
          type="password"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder={config?.configured ? config.masked : `${placeholderPrefix}…`}
          autoComplete="off"
        />
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save(false)}>
          {busy ? "保存中…" : "保存"}
        </button>
        <button type="button" className="btn" disabled={busy || !config?.configured} onClick={() => void save(true)}>
          清除
        </button>
      </div>
      {config ? (
        <div className="about-muted" style={{ marginTop: 8 }}>
          {config.configured ? `已配置：${config.masked}` : "还没配置 Key"}
        </div>
      ) : null}
      {message ? (
        <div
          className={message.startsWith("保存失败") || message.startsWith("请先") ? "about-error" : "about-muted"}
          style={{ marginTop: 8 }}
        >
          {message}
        </div>
      ) : null}
      {extra}
    </section>
  );
}
