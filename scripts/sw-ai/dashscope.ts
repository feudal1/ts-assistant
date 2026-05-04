import type { ChatTurn } from "./types.js";

const DefaultModel = "qwen-plus-latest";
const ApiUrl =
  "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";

async function getApiKey(): Promise<string> {
  let apiKey = process.env.DASHSCOPE_API_KEY?.trim() ?? "";
  if (!apiKey) {
    process.stdout.write("请输入 DASHSCOPE_API_KEY: ");
    const readline = await import("node:readline/promises");
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    apiKey = ((await rl.question("")) ?? "").trim();
    rl.close();
  }
  if (!apiKey) throw new Error("API Key 不能为空");
  return apiKey;
}

export class VlmService {
  async callTextAsync(
    prompt: string,
    model?: string,
    systemPrompt?: string,
  ): Promise<string> {
    if (!prompt.trim()) throw new Error("提示词不能为空");
    const apiKey = await getApiKey();
    const body = {
      model: model ?? DefaultModel,
      messages: [
        {
          role: "system",
          content:
            systemPrompt?.trim() ||
            "你是 CAD 命令执行日志分析助手，回答要简洁、可执行。",
        },
        { role: "user", content: prompt },
      ],
    };
    const res = await fetch(ApiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const responseText = await res.text();
    if (!res.ok) {
      throw new Error(`API 请求失败 (${res.status}): ${responseText}`);
    }
    const obj = JSON.parse(responseText) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = obj.choices?.[0]?.message?.content?.trim();
    return content || "模型未返回文本内容。";
  }

  async callWithHistoryAsync(
    history: ChatTurn[],
    userInput: string,
    model?: string,
    systemPrompt?: string,
  ): Promise<string> {
    if (!userInput.trim()) throw new Error("用户输入不能为空");
    const apiKey = await getApiKey();
    const messages: Array<{ role: string; content: string }> = [
      {
        role: "system",
        content:
          systemPrompt?.trim() ||
          "你是 CAD 命令执行日志分析助手，回答要简洁、可执行。",
      },
    ];
    for (const turn of history ?? []) {
      const role = (turn.role ?? "").trim().toLowerCase();
      if (
        (role === "user" || role === "assistant") &&
        turn.content?.trim()
      ) {
        messages.push({ role, content: turn.content.trim() });
      }
    }
    messages.push({ role: "user", content: userInput });
    const body = {
      model: model ?? DefaultModel,
      messages,
    };
    const res = await fetch(ApiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const responseText = await res.text();
    if (!res.ok) {
      throw new Error(`API 请求失败 (${res.status}): ${responseText}`);
    }
    const obj = JSON.parse(responseText) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = obj.choices?.[0]?.message?.content?.trim();
    return content || "模型未返回文本内容。";
  }
}
