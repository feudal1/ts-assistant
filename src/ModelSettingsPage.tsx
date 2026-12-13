import { useCallback, useEffect, useState } from "react";
import ApiKeyCard from "./ApiKeyCard";
import ModelPicker from "./ModelPicker";
import { getChatConfigApiUrl, getZcodeConfigApiUrl } from "./chatProxyUrl";
import {
  fetchModelSettings,
  quizProviderKeyUrl,
  saveModelSettings,
  type ModelSettingsSnapshot,
} from "./modelSettingsApi";

/** 出题备用服务：主 GLM 链全挂后按这里配置的顺序逐家回退（Key 单独存本机，页面只见掩码） */
const QUIZ_PROVIDERS = [
  {
    key: "wawazz",
    title: "Wawazz（出题备用 1）",
    desc: "出题默认 GLM 链全挂时，第一个回退的备用服务。配 API 地址、模型名和 Key。",
  },
  {
    key: "zhaocaimao",
    title: "招财猫（出题备用 2）",
    desc: "出题回退顺序在 Wawazz 之后：Wawazz 也不可用时最后尝试这家。",
  },
] as const;

type QuizProviderName = (typeof QUIZ_PROVIDERS)[number]["key"];

/** 一家备用服务的配置卡：Key 用通用 Key 卡片；地址/模型即时保存，存服务器 model-settings.json */
function QuizProviderCard({
  provider,
  title,
  desc,
  snap,
  onSnapshot,
}: {
  provider: QuizProviderName;
  title: string;
  desc: string;
  snap: ModelSettingsSnapshot;
  onSnapshot: (s: ModelSettingsSnapshot) => void;
}) {
  const cfg = snap.settings.quizProviders[provider];
  const [baseUrl, setBaseUrl] = useState(cfg.baseUrl);
  const [model, setModel] = useState(cfg.model);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  // 快照被别处（下拉/其它卡片）刷新后同步回填
  useEffect(() => {
    setBaseUrl(cfg.baseUrl);
    setModel(cfg.model);
  }, [cfg.baseUrl, cfg.model]);

  const save = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      // 保存带全量 quizProviders（只改这一家），防止服务端把另一家归回默认
      const next = await saveModelSettings({
        quizProviders: {
          ...snap.settings.quizProviders,
          [provider]: { baseUrl: baseUrl.trim(), model: model.trim() },
        },
      });
      onSnapshot(next);
      setMessage("已保存，下次回退时生效。");
    } catch (e) {
      setMessage(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }, [busy, snap, provider, baseUrl, model, onSnapshot]);

  return (
    <ApiKeyCard
      title={title}
      desc={desc}
      inputId={`quiz-provider-key-${provider}`}
      placeholderPrefix="sk-"
      url={quizProviderKeyUrl(provider)}
      extra={
        <>
          <div className="about-form-row">
            <label htmlFor={`quiz-provider-base-${provider}`}>{title} API 地址</label>
            <input
              id={`quiz-provider-base-${provider}`}
              type="text"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://…/v1"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="about-form-row">
            <label htmlFor={`quiz-provider-model-${provider}`}>{title} 模型名</label>
            <input
              id={`quiz-provider-model-${provider}`}
              type="text"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="model-id"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
          {message ? (
            <div
              className={message.startsWith("保存失败") ? "about-error" : "about-muted"}
              style={{ marginTop: 8 }}
            >
              {message}
            </div>
          ) : null}
          <div className="about-muted" style={{ marginTop: 12 }}>
            Key 只存服务器本机 <code>.local/quiz-provider-keys/{provider}.json</code>（页面只显示掩码）；
            地址和模型名存模型设置。没配 Key 的备用服务出题时会跳过。
          </div>
        </>
      }
    />
  );
}

/**
 * 模型设置：出题/日奈模型选择、ZCode/DeepSeek Key、本地 Ollama。
 * Key 只在这里配，不再另开「AI 模型 Key 设置」页。
 */
export default function ModelSettingsPage() {
  const [snap, setSnap] = useState<ModelSettingsSnapshot | null>(null);
  const [loadError, setLoadError] = useState("");
  const [ollamaInput, setOllamaInput] = useState("");
  const [savingOllama, setSavingOllama] = useState(false);
  const [ollamaMessage, setOllamaMessage] = useState("");
  const [lmstudioInput, setLmstudioInput] = useState("");
  const [savingLmstudio, setSavingLmstudio] = useState(false);
  const [lmstudioMessage, setLmstudioMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const s = await fetchModelSettings();
      setSnap(s);
      setOllamaInput(s.settings.ollama.baseUrl);
      setLmstudioInput(s.settings.lmstudio?.baseUrl ?? "");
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

  const saveLmstudioBase = useCallback(async () => {
    if (savingLmstudio) return;
    setSavingLmstudio(true);
    setLmstudioMessage("");
    try {
      const next = await saveModelSettings({ lmstudio: { baseUrl: lmstudioInput.trim() } });
      setSnap(next);
      setLmstudioInput(next.settings.lmstudio.baseUrl);
      setLmstudioMessage(
        next.lmstudio.online
          ? `已保存，检测到 ${next.lmstudio.models.length} 个已加载模型。`
          : `已保存，但连不上这个地址（${next.lmstudio.error || "无响应"}），请确认 LM Studio 已启动本地服务（默认 1234，需勾选 Serve on local network 才能手机访问）。`,
      );
    } catch (e) {
      setLmstudioMessage(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSavingLmstudio(false);
    }
  }, [lmstudioInput, savingLmstudio]);

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page">
      <h2>模型设置</h2>
      <p className="toolbar-muted">
        出题、日奈、聊天、简易机器人看图用的模型和 Key 都在这里。页面下拉与这里改的是同一份配置，立即生效。
        选「本地Ollama」可用本机 Ollama 或 LM Studio（OpenAI 兼容，默认 1234）。
      </p>
      {loadError ? <p className="about-error">{`读取失败：${loadError}（请确认 API 服务已启动）`}</p> : null}

      <ApiKeyCard
        title="ZCode（智谱 GLM-5.3-Flash）"
        desc="个人套餐 Key。简易机器人看图、陪玩字幕、带 provider=zcode / glm 模型的请求走这里。"
        inputId="zcode-api-key-modelpage"
        placeholderPrefix="id.secret"
        url={getZcodeConfigApiUrl()}
        extra={
          <div className="about-muted" style={{ marginTop: 12 }}>
            本地文件：<code>.local/zcode-config.json</code>；模型固定 <code>glm-5.3-flash</code>（可用环境变量
            ZCODE_MODEL / ZCODE_API_BASE 覆盖）。
          </div>
        }
      />

      <ApiKeyCard
        title="DeepSeek"
        desc="纯文本 AI 聊天默认使用的 DeepSeek API Key。"
        inputId="deepseek-api-key-modelpage"
        placeholderPrefix="sk-"
        url={getChatConfigApiUrl()}
        extra={
          <div className="about-muted" style={{ marginTop: 12 }}>
            本地文件：<code>.local/deepseek-config.json</code>
          </div>
        }
      />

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
          默认走云端可用性降级链（glm-5.2 → gpt-oss-120b → gpt-5.6-luna → deepseek-v4-flash），
          云端全失败（含钉死的模型）会自动按 Wawazz → 招财猫逐家回退（下方两张卡配置）；
          也可以钉死链上某个模型（仍是首选，挂了同样回退），或选本地 Ollama 模型（失败不切云端）。
          草稿纸「AI 检查作业」的批改模型单独在下一张卡设置，不跟随这里。
        </div>
      </section>

      <section className="about-card">
        <h3>批改模型（草稿纸 AI 检查作业）</h3>
        <div className="about-form-row">
          <ModelPicker
            page="check"
            snapshot={snap}
            onSnapshot={setSnap}
            defaultLabel="默认（OpenCode Go · deepseek-v4.1-flash）"
          />
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          默认用 OpenCode Go 套餐里的 DeepSeek V4.1 Flash（1017 版）：能用 Go 额度、带图能看手写截图，
          Key 直接读本机 OpenCode 登录留下的 <code>~/.local/share/opencode/auth.json</code>（只读，不复制）。
          没登录过 OpenCode 或 Go 额度用完时会自动落回出题链，不挡批改；也可切成本地 Ollama / LM Studio。
        </div>
      </section>

      {snap
        ? QUIZ_PROVIDERS.map((p) => (
            <QuizProviderCard
              key={p.key}
              provider={p.key}
              title={p.title}
              desc={p.desc}
              snap={snap}
              onSnapshot={setSnap}
            />
          ))
        : null}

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
          默认用服务器上 ~/.config/hina-story/ai.json 配置的模型；可切换为本地 Ollama / LM Studio
          模型，或把 ai.json 的接口钉到其它模型名上。
        </div>
      </section>

      <section className="about-card">
        <h3>剧情对话模型（自定义剧情）</h3>
        <div className="about-form-row">
          <ModelPicker
            page="story"
            snapshot={snap}
            onSnapshot={setSnap}
            defaultLabel="默认（ai.json 配置的模型）"
          />
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          「自定义剧情」页演绎用的模型，与日奈页是同一份 ai.json 默认链但独立选择；
          可切换为本地 Ollama / LM Studio 模型，或把 ai.json 的接口钉到其它模型名上。
        </div>
      </section>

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

      <section className="about-card">
        <h3>本地 LM Studio</h3>
        <div className="about-form-row">
          <label htmlFor="lmstudio-base-url">服务地址</label>
          <input
            id="lmstudio-base-url"
            type="text"
            value={lmstudioInput}
            onChange={(event) => setLmstudioInput(event.target.value)}
            placeholder="http://127.0.0.1:1234"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="btn" disabled={savingLmstudio} onClick={() => void saveLmstudioBase()}>
            {savingLmstudio ? "保存中…" : "保存并检测"}
          </button>
        </div>
        {snap ? (
          <div className="about-muted" style={{ marginTop: 8 }}>
            状态：
            {snap.lmstudio?.online ? (
              <>
                在线，{snap.lmstudio.models.length} 个已加载模型：
                {snap.lmstudio.models.length ? (
                  <code className="about-inline-code">{snap.lmstudio.models.join("、")}</code>
                ) : (
                  "（LM Studio 里还没有加载模型）"
                )}
              </>
            ) : (
              `离线（${snap.lmstudio?.error || "无响应"}）。请启动 LM Studio 本地服务（Developer → Start Server，默认 1234）`
            )}
          </div>
        ) : null}
        {lmstudioMessage ? (
          <div className="about-muted" style={{ marginTop: 6 }}>
            {lmstudioMessage}
          </div>
        ) : null}
        <div className="about-muted" style={{ marginTop: 8 }}>
          地址不带 /v1 也可以直接粘贴 LM Studio 界面给的 http://…:1234/v1（会自动归一）。
          手机 App 要走服务器转发，LM Studio 需勾选「Serve on local network」并确认 Windows 防火墙放行。
        </div>
      </section>
    </div>
  );
}
