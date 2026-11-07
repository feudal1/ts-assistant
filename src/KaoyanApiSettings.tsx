import { useState } from "react";
import {
  directConfigSource,
  getManualDirectConfig,
  normalizeDirectConfig,
  saveManualDirectConfig,
} from "./kaoyanDirectConfig";
import { testDirectLlm } from "./kaoyanDirectGenerate";

/**
 * 手机「API 设置」卡：考研出题/批改直连用的 OpenAI 兼容三件套（地址/Key/模型）。
 * 只存这台手机 localStorage，不上传到任何服务器；清除后回落到打包烘入的默认配置。
 * 仅 Capacitor App 内渲染（调用方已判 isCapacitorNative）。
 */
export default function KaoyanApiSettings({ accent }: { accent: string }) {
  const manual = getManualDirectConfig();
  const [baseUrl, setBaseUrl] = useState(manual?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState(manual?.apiKey ?? "");
  const [model, setModel] = useState(manual?.model ?? "");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "test" | "clear">("");

  const source = directConfigSource();
  const sourceText =
    source === "manual"
      ? "当前：手机手动配置"
      : source === "baked"
        ? "当前：打包内置默认（未手动配置）"
        : "当前：未配置（出题/批改只能走电脑接口）";

  const inputStyle = {
    font: "inherit",
    fontSize: "0.85rem",
    padding: "7px 10px",
    borderRadius: 8,
    border: "1px solid #c6d0c9",
    color: "#2f3a4a",
    flex: 1,
    minWidth: 0,
  } as const;
  const btn = (primary: boolean) =>
    ({
      font: "inherit",
      fontSize: "0.85rem",
      padding: "7px 12px",
      borderRadius: 8,
      border: primary ? "none" : "1px solid #c6d0c9",
      background: primary ? accent : "#fff",
      color: primary ? "#fff" : "#2f3a4a",
      cursor: "pointer",
      whiteSpace: "nowrap",
    }) as const;

  async function save() {
    if (busy) return;
    const cfg = normalizeDirectConfig({ baseUrl, apiKey, model });
    if (!cfg) {
      setMsg("三项都要填：API 地址（https://…）、API Key、模型名");
      return;
    }
    setBusy("save");
    setMsg("");
    saveManualDirectConfig(cfg);
    setMsg("已保存到这台手机，出题/批改立即走新配置。");
    setBusy("");
  }

  async function test() {
    if (busy) return;
    const cfg = normalizeDirectConfig({ baseUrl, apiKey, model });
    if (!cfg) {
      setMsg("先填好三项再测试");
      return;
    }
    setBusy("test");
    setMsg("");
    try {
      const reply = await testDirectLlm(cfg);
      setMsg(`连接成功，模型回复：${reply}`);
    } catch (e) {
      setMsg(`连接失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy("");
    }
  }

  function clear() {
    if (busy) return;
    saveManualDirectConfig(null);
    setBaseUrl("");
    setApiKey("");
    setModel("");
    setMsg("已清除手动配置，回到打包内置默认。");
  }

  return (
    <div
      style={{
        background: "#fff",
        border: `1px solid ${accent}`,
        borderRadius: 12,
        padding: "12px 14px",
        marginBottom: 14,
      }}
    >
      <div style={{ fontWeight: 650, marginBottom: 4, fontSize: "0.9rem" }}>手机直连 API 设置</div>
      <div style={{ fontSize: "0.8rem", color: "#5c6b7a", marginBottom: 10 }}>{sourceText}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <input
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="API 地址，如 https://api.example.com（OpenAI 兼容）"
          autoComplete="off"
          spellCheck={false}
          style={inputStyle}
        />
        <input
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="API Key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          style={inputStyle}
        />
        <input
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="模型名，如 glm-5.2（批改需能看图的视觉模型）"
          autoComplete="off"
          spellCheck={false}
          style={inputStyle}
        />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" onClick={() => void save()} disabled={busy !== ""} style={btn(true)}>
            {busy === "save" ? "保存中…" : "保存"}
          </button>
          <button type="button" onClick={() => void test()} disabled={busy !== ""} style={btn(false)}>
            {busy === "test" ? "测试中…" : "测试连接"}
          </button>
          <button type="button" onClick={clear} disabled={busy !== ""} style={btn(false)}>
            清除（用内置默认）
          </button>
          {msg ? (
            <span style={{ fontSize: "0.8rem", color: msg.startsWith("连接失败") || msg.startsWith("三项") || msg.startsWith("先填") ? "#c0392b" : "#2a7a5c" }}>
              {msg}
            </span>
          ) : null}
        </div>
      </div>
      <div style={{ fontSize: "0.75rem", color: "#8a97a5", marginTop: 8 }}>
        Key 只保存在这台手机上，不会上传到任何服务器。批改手写截图需要模型支持图片输入。
      </div>
    </div>
  );
}
