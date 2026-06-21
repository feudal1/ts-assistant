import { readAppCache, writeAppCache } from "./appLocalCache";

/** 与 AiChatPage 原 STORAGE_KEY 一致 */
export const AI_CHAT_STORAGE_KEY = "work_project_ai_chat_v1";

/** SolidWorks / 桥接 写入对话缓存后广播，供 AiChatPage 立即刷新 */
export const SW_CHAT_PERSISTENCE_UPDATED = "sw-chat-persistence-updated";

/** 插件可能已更新 part_drawing_status_latest.json（如 drw2dwg），供零件出图状态页重新加载 */
export const SW_PART_DRAWING_STATUS_CACHE_UPDATED = "sw-part-drawing-status-cache-updated";

/** 桥接成功后调用：略延迟再广播，便于插件先把 JSON 落盘，再由界面重读 */
export function notifyPartDrawingStatusSnapshotReload(): void {
  if (typeof window === "undefined") return;
  window.setTimeout((): void => {
    void window.dispatchEvent(new CustomEvent(SW_PART_DRAWING_STATUS_CACHE_UPDATED));
  }, 120);
}

/** 桥接在 drw2dwg 等响应中带出 partDrawingMarkDrawnHints 时：直接改零件出图表格行，不读插件 JSON */
export const SW_PART_DRAWING_ROWS_MARK_DRAWN = "sw-part-drawing-rows-mark-drawn";

export function notifyPartDrawingRowsMarkDrawn(partNameHints: string[]): void {
  if (typeof window === "undefined") return;
  const hints = partNameHints.filter((h) => typeof h === "string" && h.trim().length > 0);
  if (!hints.length) return;
  window.dispatchEvent(new CustomEvent(SW_PART_DRAWING_ROWS_MARK_DRAWN, { detail: hints }));
}

/** 非用户发送（如定时 SW 上下文）完成 LLM 后广播 usage，供 Token 统计与手动发送一致 */
export const SW_CHAT_USAGE_UPDATED = "sw-chat-usage-updated";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "sw" | "tool" | "artifact";
  content: string;
  createdAt: number;
  /** 用户拖入或选择的本地文件绝对路径（供 AI 调用 SW/CAD 桥） */
  filePaths?: string[];
  /** 流程产出的本地文件（artifact 气泡或兼容旧缓存） */
  artifacts?: ChatArtifact[];
  /** 仅送入 LLM、不在界面展示（如插件 suppress 模式下原 SendMsgToUser 内容） */
  llmContext?: string;
}

export type ChatArtifact = {
  path: string;
  label?: string;
  kind?: "dwg" | "folder";
};

/** 钣金一键流程单步（chat-proxy 流式 progress 与最终 toolTrace 共用） */
export type SheetMetalPipelineStep = {
  name: string;
  ok: boolean;
  /** 插件在抑制弹窗模式下回传的用户提示（原 SendMsgToUser 内容） */
  userMessages?: string[];
};

export const SHEET_METAL_PIPELINE_STEP_LABELS: Record<string, string> = {
  newdrw: "新建工程图 (newdrw)",
  exportdwg: "导出展开 (exportdwg)",
  drw2dwg: "工程图转 DWG (drw2dwg)",
  mergedwg: "CAD 合并 DWG (mergedwg)",
};

export function formatSheetMetalPipelineStepBubble(step: SheetMetalPipelineStep): string {
  const label = SHEET_METAL_PIPELINE_STEP_LABELS[step.name] ?? step.name;
  return `【钣金流程】${label}\n状态：${step.ok ? "成功" : "失败"}`;
}

/** 插件抑制弹窗时的提示，仅写入 LLM 上下文 */
export function buildSheetMetalStepLlmContext(step: SheetMetalPipelineStep): string | undefined {
  const notes = (step.userMessages ?? []).map((m) => m.trim()).filter(Boolean);
  if (!notes.length) return undefined;
  const label = SHEET_METAL_PIPELINE_STEP_LABELS[step.name] ?? step.name;
  return `【SolidWorks 插件提示 — ${label}】\n${notes.join("\n\n")}`;
}

export function artifactBubbleHeadline(artifact: ChatArtifact): string {
  if (artifact.kind === "dwg") return "DWG 已生成";
  if (artifact.kind === "folder") return "输出文件夹已就绪";
  return "文件已生成";
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  const t = text.trim();
  if (!t) return false;
  try {
    await navigator.clipboard.writeText(t);
    return true;
  } catch {
    return false;
  }
}

export function userMessageWantsPartSheetMetalPipeline(text: string): boolean {
  return /钣金流程|出图展开合并|导出工程图.*合并|工程图.*展开.*合并|一键.*钣金|sheet\s*metal\s*pipeline/i.test(
    text,
  );
}

export function parseChatMessagesFromCache(raw: string | null): ChatMessage[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is ChatMessage =>
        m &&
        typeof m === "object" &&
        typeof (m as ChatMessage).id === "string" &&
        ((m as ChatMessage).role === "user" ||
          (m as ChatMessage).role === "assistant" ||
          (m as ChatMessage).role === "sw" ||
          (m as ChatMessage).role === "tool" ||
          (m as ChatMessage).role === "artifact") &&
        typeof (m as ChatMessage).content === "string",
    );
  } catch {
    return [];
  }
}

export async function loadChatMessagesFromCache(): Promise<ChatMessage[]> {
  const raw = await readAppCache(AI_CHAT_STORAGE_KEY);
  return parseChatMessagesFromCache(raw);
}

export async function saveChatMessagesToCache(messages: ChatMessage[]): Promise<void> {
  await writeAppCache(AI_CHAT_STORAGE_KEY, JSON.stringify(messages));
}

export type SwChatLinePrefix = "[SolidWorks 插件]";

export async function appendSwChatLine(
  prefix: SwChatLinePrefix,
  commandDisplayName: string,
): Promise<void> {
  const name = commandDisplayName.trim();
  if (!name) return;
  const content = `${prefix} ${name}`.trim();
  const prev = await loadChatMessagesFromCache();
  const next: ChatMessage[] = [
    ...prev,
    {
      id: `${Date.now()}-sw-${Math.random().toString(36).slice(2, 10)}`,
      role: "sw",
      content,
      createdAt: Date.now(),
    },
  ];
  await saveChatMessagesToCache(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SW_CHAT_PERSISTENCE_UPDATED));
  }
}
