import { useCallback, useEffect, useState } from "react";
import ApiKeyCard from "./ApiKeyCard";
import ModelPicker from "./ModelPicker";
import { getZcodeConfigApiUrl } from "./chatProxyUrl";
import {
  fetchModelSettings,
  saveModelSettings,
  type ModelSettingsSnapshot,
} from "./modelSettingsApi";

/**
 * 模型设置：出题（考研三页共用）与日奈剧情的模型选择 + 本地 Ollama。
 * 和出题/日奈页上的下拉改的是同一份服务器配置，这里能看到全貌和 Ollama 状态。
 */
export default function ModelSettingsPage() {
  const [snap, setSnap] = useState<ModelSettingsSnapshot | null>(null);
  const [loadError, setLoadError] = useState("");
  const [ollamaInput, setOllamaInput] = useState("");
  const [savingOllama, setSavingOllama] = useState(false);
  const [ollamaMessage, setOllamaMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const s = await fetchModelSettings();
      setSnap(s);
      setOllamaInput(s.settings.ollama.baseUrl);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveOllamaBase = useCallback(async () => {
    if (savingOllama) return;
    setSavingOllama(true);
    setOllamaMessage("");
    try {
      const next = await saveModelSettings({ ollama: { baseUrl: ollamaInput.trim() } });
      setSnap(next);
      setOllamaInput(next.settings.ollama.baseUrl);
      setOllamaMessage(
        next.ollama.online
          ? `已保存，检测到 ${next.ollama.models.length} 个本地模型。`
          : `已保存，但连不上这个地址（${next.ollama.error || "无响应"}），请确认本机 Ollama 或 LM Studio（默认 1234）已启动。`,
      );
    } catch (e) {
      setOllamaMessage(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSavingOllama(false);
    }
  }, [ollamaInput, savingOllama]);

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page">
      <h2>模型设置</h2>
      <p className="toolbar-muted">
        出题（考研三页）和日奈剧情演绎的 AI 模型选择。页面上的下拉与这里改的是同一份配置，立即生效。
        选「本地Ollama」可用本机 Ollama 或 LM Studio（OpenAI 兼容，默认 1234）。
      </p>
      {loadError ? <p className="about-error">{`读取失败：${loadError}（请确认 API 服务已启动）`}</p> : null}

      <section className="about-card">
        <h3>出题模型（考研数学 / 英语 / 机械共用）</h3>
        <div className="about-form-row">
          <ModelPicker
            page="quiz"
            snapshot={snap}
            onSnapshot={setSnap}
            defaultLabel="默认（云端自动降级）"
          />
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          默认走云端可用性降级链（glm-5.2 → gpt-oss-120b → gpt-5.6-luna → deepseek-v4-flash）；
          也可以钉死链上某个模型，或选本地 Ollama 模型。手写批改带截图时如选了 Ollama，
          模型看不了图会自动落回云端视觉模型。
        </div>
      </section>

      <section className="about-card">
        <h3>日奈剧情模型</h3>
        <div className="about-form-row">
          <ModelPicker
            page="hina"
            snapshot={snap}
            onSnapshot={setSnap}
            defaultLabel="默认（ai.json 配置的模型）"
          />
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          默认用服务器上 ~/.config/hina-story/ai.json 配置的模型；可切换为本地 Ollama 模型，
          或把 ai.json 的接口钉到其它模型名上。
        </div>
      </section>

      <ApiKeyCard
        title="ZCode（智谱 GLM-5.3-Flash）"
        desc="个人套餐 Key。带 provider=zcode 的请求（陪玩字幕 game-buddy、/api/chat 指定 glm 模型）走这里；未配置时自动落回 DeepSeek 链。"
        inputId="zcode-api-key-modelpage"
        placeholderPrefix="id.secret"
        url={getZcodeConfigApiUrl()}
        extra={
          <div className="about-muted" style={{ marginTop: 12 }}>
            与「AI 模型 Key 设置」页是同一份 Key（.local/zcode-config.json），保存即热生效。
          </div>
        }
      />

      <section className="about-card">
        <h3>本地 Ollama / LM Studio</h3>
        <div className="about-form-row">
          <label htmlFor="ollama-base-url">服务地址</label>
          <input
            id="ollama-base-url"
            type="text"
            value={ollamaInput}
            onChange={(event) => setOllamaInput(event.target.value)}
            placeholder="http://127.0.0.1:1234"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="btn" disabled={savingOllama} onClick={() => void saveOllamaBase()}>
            {savingOllama ? "保存中…" : "保存并检测"}
          </button>
        </div>
        {snap ? (
          <div className="about-muted" style={{ marginTop: 8 }}>
            状态：
            {snap.ollama.online ? (
              <>
                在线，{snap.ollama.models.length} 个模型：
                {snap.ollama.models.length ? (
                  <code className="about-inline-code">{snap.ollama.models.join("、")}</code>
                ) : (
                  "（还没有可用模型：Ollama pull 或在 LM Studio 加载）"
                )}
              </>
            ) : (
              `离线（${snap.ollama.error || "无响应"}）。请启动 Ollama 或 LM Studio（默认 1234）`
            )}
          </div>
        ) : null}
        {ollamaMessage ? (
          <div className="about-muted" style={{ marginTop: 6 }}>
            {ollamaMessage}
          </div>
        ) : null}
        <div className="about-muted" style={{ marginTop: 8 }}>
          出题与日奈走 Ollama 的 OpenAI 兼容接口（/v1/chat/completions），密钥不需要。
        </div>
      </section>
    </div>
  );
}
