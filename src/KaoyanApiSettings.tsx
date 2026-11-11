import { useState } from "react";
import {
  listBuiltinDirectConfigs,
  listDirectConfigs,
  normalizeDirectConfig,
  parseDirectConfigsText,
  saveDirectConfigs,
  type DirectLlmConfig,
} from "./kaoyanDirectConfig";
import { testDirectLlm } from "./kaoyanDirectGenerate";

/**
 * 手机「API 设置」卡：考研出题/批改直连用的 OpenAI 兼容三件套（地址/Key/模型）。
 * 可存多个配置，按列表顺序调用、一个失败自动退下一个（备用 key/备用站点）。
 * 只存这台手机 localStorage，不上传到任何服务器；
 * 手动配置全挂/没配时落到包内烘的免费兜底（OpenRouter :free，下面只读展示）。
 * 仅 Capacitor App 内渲染（调用方已判 isCapacitorNative）。
 */
export default function KaoyanApiSettings({ accent }: { accent: string }) {
  const [configs, setConfigs] = useState<DirectLlmConfig[]>(() => listDirectConfigs());
  const [builtins] = useState<DirectLlmConfig[]>(() => listBuiltinDirectConfigs());
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState<"" | "add" | "test" | "clear" | "import">("");
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");

  const statusText = configs.length
    ? `已存 ${configs.length} 个配置，按顺序调用、失败自动换下一个${builtins.length ? `（+${builtins.length} 个内置免费兜底）` : ""}`
    : builtins.length
      ? `未手动配置——走包内 ${builtins.length} 个内置免费 API（也可添加自己的配置优先调用）`
      : "未配置——出题/批改需先添加下面三项（本地刷题不受影响）";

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
  const smallBtn = {
    font: "inherit",
    fontSize: "0.78rem",
    padding: "3px 8px",
    borderRadius: 6,
    border: "1px solid #c6d0c9",
    background: "#fff",
    color: "#2f3a4a",
    cursor: "pointer",
  } as const;

  function formConfig(): DirectLlmConfig | null {
    return normalizeDirectConfig({ baseUrl, apiKey, model });
  }

  function persist(next: DirectLlmConfig[]) {
    setConfigs(next);
    saveDirectConfigs(next);
  }

  function add() {
    if (busy) return;
    const cfg = formConfig();
    if (!cfg) {
      setMsg("三项都要填：API 地址（https://…）、API Key、模型名");
      return;
    }
    setBusy("add");
    persist([...configs, cfg]);
    setApiKey("");
    setMsg(`已添加为第 ${configs.length + 1} 优先级。`);
    setBusy("");
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= configs.length) return;
    const next = configs.slice();
    [next[i], next[j]] = [next[j], next[i]];
    persist(next);
  }

  function remove(i: number) {
    persist(configs.filter((_, x) => x !== i));
    setMsg("");
  }

  function clearAll() {
    if (busy) return;
    persist([]);
    setBaseUrl("");
    setApiKey("");
    setModel("");
    setMsg("已清空全部配置。");
  }

  function importFromText() {
    if (busy) return;
    setBusy("import");
    try {
      const { configs: parsed, skipped } = parseDirectConfigsText(importText);
      if (!parsed.length) {
        setMsg("没解析到配置——格式：base=地址、key=密钥、model=模型，每条三行");
        return;
      }
      const seen = new Set(configs.map((c) => `${c.baseUrl}|${c.model}`));
      const fresh = parsed.filter((c) => !seen.has(`${c.baseUrl}|${c.model}`));
      if (!fresh.length) {
        setMsg(`解析到 ${parsed.length} 条，但列表里已有同地址同模型的配置，没有新增。`);
      } else {
        persist([...configs, ...fresh]);
        setMsg(`已导入 ${fresh.length} 条配置（排在内置免费前面）${skipped ? `，跳过 ${skipped} 行不完整` : ""}。`);
        setShowImport(false);
        setImportText("");
      }
    } finally {
      setBusy("");
    }
  }

  async function test() {
    if (busy) return;
    const cfg = formConfig();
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
      <div style={{ fontSize: "0.8rem", color: "#5c6b7a", marginBottom: 10 }}>{statusText}</div>

      {configs.length ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
          {configs.map((c, i) => (
            <div
              key={`${c.baseUrl}|${c.model}|${i}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: "0.8rem",
                color: "#2f3a4a",
                background: "#f6f8f7",
                borderRadius: 8,
                padding: "6px 8px",
              }}
            >
              <span style={{ color: "#8a97a5", minWidth: 34 }}>#{i + 1}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {c.model} · {c.baseUrl} · key …{c.apiKey.slice(-4)}
              </span>
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} style={{ ...smallBtn, opacity: i === 0 ? 0.4 : 1 }}>
                ↑
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === configs.length - 1} style={{ ...smallBtn, opacity: i === configs.length - 1 ? 0.4 : 1 }}>
                ↓
              </button>
              <button type="button" onClick={() => remove(i)} style={smallBtn}>
                删
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {builtins.length ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
          {builtins.map((c, i) => (
            <div
              key={`builtin-${c.model}-${i}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: "0.8rem",
                color: "#7a8794",
                background: "#f0f3f1",
                borderRadius: 8,
                padding: "6px 8px",
              }}
            >
              <span style={{ color: "#a5b1bc", minWidth: 34 }}>免{i + 1}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {c.model}{c.vision ? "（可看图）" : ""} · 内置免费
              </span>
            </div>
          ))}
        </div>
      ) : null}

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
          placeholder="模型名（批改需能看图的视觉模型）"
          autoComplete="off"
          spellCheck={false}
          style={inputStyle}
        />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" onClick={add} disabled={busy !== ""} style={btn(true)}>
            {busy === "add" ? "添加中…" : "添加配置"}
          </button>
          <button type="button" onClick={() => void test()} disabled={busy !== ""} style={btn(false)}>
            {busy === "test" ? "测试中…" : "测试连接"}
          </button>
          {configs.length ? (
            <button type="button" onClick={clearAll} disabled={busy !== ""} style={btn(false)}>
              清空全部
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            disabled={busy !== ""}
            style={btn(false)}
          >
            {showImport ? "收起导入" : "导入文本"}
          </button>
          {msg ? (
            <span style={{ fontSize: "0.8rem", color: msg.startsWith("连接失败") || msg.startsWith("三项") || msg.startsWith("先填") ? "#c0392b" : "#2a7a5c" }}>
              {msg}
            </span>
          ) : null}
        </div>
      </div>
      {showImport ? (
        <div style={{ marginTop: 10 }}>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={
              "粘贴配置文本/md，每条三行：\nbase=https://openrouter.ai/api\nkey=sk-...\nmodel=nvidia/nemotron-3.5-super-vl:free\n\n字段名也认 baseUrl/apiKey/url/地址/密钥/模型，多条用空行隔开"
            }
            spellCheck={false}
            style={{ ...inputStyle, width: "100%", minHeight: 110, resize: "vertical", boxSizing: "border-box" }}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}>
            <button type="button" onClick={importFromText} disabled={busy !== "" || !importText.trim()} style={btn(true)}>
              {busy === "import" ? "导入中…" : "解析并导入"}
            </button>
            <span style={{ fontSize: "0.75rem", color: "#8a97a5" }}>导入项追加到手动列表末尾，排在内置免费之前</span>
          </div>
        </div>
      ) : null}
      <div style={{ fontSize: "0.75rem", color: "#8a97a5", marginTop: 8 }}>
        Key 只保存在这台手机上，不会上传到任何服务器。可添加多个配置做主备：上面排前面的先用，挂了自动换下一个。批改手写截图需要模型支持图片输入。
      </div>
    </div>
  );
}
