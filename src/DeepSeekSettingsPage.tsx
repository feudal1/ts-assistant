import { useEffect, useState } from "react";
import ApiKeyCard from "./ApiKeyCard";
import { getChatConfigApiUrl, getZcodeConfigApiUrl } from "./chatProxyUrl";

type ZcodeConfig = { configured: boolean; masked?: string; model?: string; baseUrl?: string };

/** 「AI 模型 Key 设置」页：DeepSeek 与 ZCode（智谱 GLM）两张 Key 卡片。 */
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

      <ApiKeyCard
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

      <ApiKeyCard
        title="ZCode"
        desc="智谱 GLM 个人套餐 Key：填好后请求带 provider=zcode（或 model 以 glm 开头）即走 GLM，陪玩字幕等按此路由。"
        inputId="zcode-api-key"
        placeholderPrefix="id.secret"
        url={getZcodeConfigApiUrl()}
        extra={
          <div className="about-muted" style={{ marginTop: 12 }}>
            本地文件：<code>.local/zcode-config.json</code>；当前模型：
            <code>{zcode?.model || "glm-5.3-flash"}</code>
            （可用环境变量 ZCODE_MODEL / ZCODE_API_BASE 覆盖）。
          </div>
        }
      />
    </div>
  );
}
