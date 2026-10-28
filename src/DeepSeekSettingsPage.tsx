import { useCallback, useEffect, useState, type ReactNode } from "react";
import { getChatConfigApiUrl, getZcodeConfigApiUrl } from "./chatProxyUrl";

type ChatConfig = { configured: boolean; masked?: string };
type ZcodeConfig = ChatConfig & { model?: string; baseUrl?: string };

function KeyCard({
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

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(url, {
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
        <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
      {message ? <div className="about-muted" style={{ marginTop: 8 }}>{message}</div> : null}
      {extra}
    </section>
  );
}

export default function DeepSeekSettingsPage() {
  const [zcode, setZcode] = useState<ZcodeConfig | null>(null);

  useEffect(() => {
    void fetch(getZcodeConfigApiUrl(), { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ZcodeConfig>) : null))
      .then(setZcode)
      .catch(() => setZcode(null));
  }, []);

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page deepseek-settings-page">
      <h2>AI 模型 Key 设置</h2>
      <p className="toolbar-muted">
        Key 只保存到本机 .local/ 目录，不会上传 Git。
      </p>

      <KeyCard
        title="DeepSeek"
        desc="纯文本 AI 聊天默认使用的 DeepSeek API Key。"
        inputId="deepseek-api-key"
        placeholderPrefix="sk-"
        url={getChatConfigApiUrl()}
        extra={
          <div className="about-muted" style={{ marginTop: 12 }}>
            本地文件：<code>.local/deepseek-config.json</code>
          </div>
        }
      />

      <KeyCard
        title="ZCode"
        desc="智谱 GLM 个人套餐 Key：填好后请求带 provider=zcode（或 model 以 glm 开头）即走 GLM，陪玩字幕等按此路由。"
        inputId="zcode-api-key"
        placeholderPrefix="sk-"
        url={getZcodeConfigApiUrl()}
        extra={
          <div className="about-muted" style={{ marginTop: 12 }}>
            本地文件：<code>.local/zcode-config.json</code>；当前模型：
            <code>{zcode?.model || "glm-5.3-flash"}</code>
            （可用环境变量 ZCODE_MODEL / ZCODE_BASE_URL 覆盖）。
          </div>
        }
      />
    </div>
  );
}
