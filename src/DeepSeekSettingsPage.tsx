import { useCallback, useEffect, useState } from "react";
import { getChatConfigApiUrl } from "./chatProxyUrl";

type ChatConfig = { configured: boolean; masked?: string };

export default function DeepSeekSettingsPage() {
  const [config, setConfig] = useState<ChatConfig | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch(getChatConfigApiUrl(), { cache: "no-store" });
      if (response.ok) setConfig((await response.json()) as ChatConfig);
    } catch {
      setConfig(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(getChatConfigApiUrl(), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const data = (await response.json()) as ChatConfig & { success?: boolean; message?: string };
      if (!response.ok || !data.success) throw new Error(data.message || `HTTP ${response.status}`);
      setConfig(data);
      setApiKey("");
      setMessage(data.configured ? "已保存到本机配置文件" : "已清除本机 Key");
    } catch (error) {
      setMessage(`保存失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page deepseek-settings-page">
      <h2>DeepSeek 设置</h2>
      <p className="toolbar-muted">
        配置纯文本 AI 聊天使用的 DeepSeek API Key。Key 只保存到本机，不读取环境变量，也不会上传 Git。
      </p>
      <section className="about-card">
        <h3>API Key</h3>
        <div className="about-form-row">
          <label htmlFor="deepseek-api-key">DeepSeek API Key</label>
          <input
            id="deepseek-api-key"
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={config?.configured ? config.masked : "sk-…"}
            autoComplete="off"
          />
          <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
        {message ? <div className="about-muted" style={{ marginTop: 8 }}>{message}</div> : null}
        <div className="about-muted" style={{ marginTop: 12 }}>
          本地文件：<code>my_typescript/.local/deepseek-config.json</code>
        </div>
      </section>
    </div>
  );
}
