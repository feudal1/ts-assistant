import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 智谱 GLM 视觉单次调用（看图说话等）。Key 与 chat-proxy 同源：
 * `.local/zcode-config.json` 的 apiKey，没有再兜底环境变量 ZCODE_API_KEY。
 */

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_PATH = path.join(PROJECT_ROOT, ".local", "zcode-config.json");

function readApiKey() {
  try {
    const config = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    const key = String(config?.apiKey || "").trim();
    if (key) return key;
  } catch {
    /* 文件没有就用环境变量 */
  }
  return (process.env.ZCODE_API_KEY || "").trim();
}

/**
 * 发一张 JPEG 图给 GLM，返回正文文本。
 * @param {{ imageBase64: string; prompt: string; timeoutMs?: number }} args
 */
export async function glmLookAtImage({ imageBase64, prompt, timeoutMs = 120000 }) {
  const apiKey = readApiKey();
  if (!apiKey) {
    throw new Error("还没配 GLM Key：请在「AI 模型 Key 设置」页填 ZCode（智谱 GLM）Key。");
  }
  const base = (process.env.ZCODE_API_BASE || "https://open.bigmodel.cn/api/paas/v4").replace(/\/$/, "");
  const model = (process.env.ZCODE_MODEL || "glm-5.3-flash").trim();
  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
              { type: "text", text: prompt },
            ],
          },
        ],
        stream: false,
      }),
    });
  } catch (error) {
    throw new Error(`GLM 请求发不出去：${error?.cause?.message || error?.message || error}`);
  }
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`GLM 请求失败 HTTP ${res.status}：${raw.slice(0, 300)}`);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("GLM 返回了非 JSON 内容");
  }
  const message = data?.choices?.[0]?.message;
  const content = String(message?.content ?? "").trim();
  if (!content) {
    const reasoning = String(message?.reasoning_content ?? "").trim();
    if (reasoning) throw new Error("GLM 只输出了思考内容、没有正文");
    throw new Error("GLM 返回了空回复");
  }
  return { text: content, model: String(data?.model || model) };
}
