import { getChatApiUrl } from "./chatAssistantReply";

const SYSTEM_PROMPT = `你是非标机械设计助理。用户会提供订单附图（合同、技术要求截图、设备铭牌或现场照片等）。
请根据图中可读文字与明显特征，推断并填写：
- orderName：简短订单名称（如客户简称+日期、内部单号风格等），不超过 40 字，避免空泛词。
- projectName：当前装配/设备「项目名称」，格式类似「动力滚筒1800x600x750」：产品类型 + 主要外形尺寸，尺寸数字用小写字母 x 连接、无空格（若图中无尺寸则根据常识估算合理占位尺寸）。

必须只输出一行合法 JSON，不要用 markdown 代码块，不要其它说明或换行前缀：
{"orderName":"…","projectName":"…"}`;

function extractReplyPayload(rawText: string): Record<string, unknown> | null {
  try {
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function extractReplyFromChatResponse(rawText: string): string | null {
  try {
    const data = JSON.parse(rawText) as Record<string, unknown>;
    if (typeof data.reply === "string" && data.reply.trim()) return data.reply.trim();
    if (typeof data.content === "string" && data.content.trim()) return data.content.trim();
    const nested = data.message;
    if (
      nested &&
      typeof nested === "object" &&
      typeof (nested as { content?: unknown }).content === "string"
    ) {
      const c = (nested as { content: string }).content.trim();
      if (c) return c;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function parseWorkflowNamesFromAssistantText(text: string): {
  orderName: string;
  projectName: string;
} {
  const t = text.trim();
  const tryObj = (o: Record<string, unknown> | null) => {
    if (!o) return null;
    const orderName =
      typeof o.orderName === "string" ? o.orderName.trim() : "";
    const projectName =
      typeof o.projectName === "string" ? o.projectName.trim() : "";
    if (!orderName && !projectName) return null;
    return { orderName, projectName };
  };

  let parsed = extractReplyPayload(t);
  let r = tryObj(parsed);
  if (r) return r;

  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence) {
    parsed = extractReplyPayload(fence[1].trim());
    r = tryObj(parsed);
    if (r) return r;
  }

  const brace = /\{[^{}]*"orderName"[^{}]*"projectName"[^{}]*\}/s.exec(t);
  if (brace) {
    parsed = extractReplyPayload(brace[0]);
    r = tryObj(parsed);
    if (r) return r;
  }

  const loose = /\{[\s\S]*"orderName"\s*:\s*"[\s\S]*"projectName"\s*:\s*"[\s\S]*\}/.exec(
    t,
  );
  if (loose) {
    parsed = extractReplyPayload(loose[0]);
    r = tryObj(parsed);
    if (r) return r;
  }

  const i = t.indexOf("{");
  const j = t.lastIndexOf("}");
  if (i >= 0 && j > i) {
    parsed = extractReplyPayload(t.slice(i, j + 1));
    r = tryObj(parsed);
    if (r) return r;
  }

  throw new Error("无法从 AI 回复中解析 JSON（orderName / projectName）");
}

/**
 * 将订单附图（data URL 列表）发给对话后端，解析订单名称与项目名称。
 * chat-proxy：含附图时优先使用阿里云 DashScope（ALI_VISION_API_KEY / ALI_VISION_MODEL），
 * 未配置则回退 DeepSeek + DEEPSEEK_VISION_MODEL（见 .env.example）。
 */
export async function requestWorkflowNamesFromImages(
  imageDataUrls: string[],
): Promise<{ orderName: string; projectName: string }> {
  const base = getChatApiUrl();
  if (!base) {
    throw new Error("未配置 VITE_CHAT_API_URL");
  }

  const parts: unknown[] = [
    {
      type: "text",
      text: "请根据以上附图，严格按系统指令只输出一行 JSON。",
    },
  ];

  let imageCount = 0;
  for (const url of imageDataUrls.slice(0, 8)) {
    const u = url.trim();
    if (!/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(u)) {
      continue;
    }
    parts.push({
      type: "image_url",
      image_url: { url: u },
    });
    imageCount += 1;
  }

  if (imageCount === 0) {
    throw new Error("没有可用的图片（需为 PNG/JPEG/WebP/GIF 的 data URL）");
  }

  const res = await fetch(base, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: parts },
      ],
      plainCompletion: true,
      noMemoryInject: true,
    }),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(rawText.slice(0, 400) || `HTTP ${res.status}`);
  }

  let assistantText = extractReplyFromChatResponse(rawText);
  if (assistantText == null || !assistantText.trim()) {
    try {
      const data = JSON.parse(rawText) as Record<string, unknown>;
      if (typeof data.reply === "string") assistantText = data.reply;
    } catch {
      assistantText = rawText;
    }
  }
  if (!assistantText?.trim()) {
    throw new Error("AI 未返回可读正文");
  }

  return parseWorkflowNamesFromAssistantText(assistantText);
}
