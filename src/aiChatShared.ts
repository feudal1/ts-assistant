import { readAppCache, writeAppCache } from "./appLocalCache";
import { getChatArtifactDownloadUrl, getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi } from "./electronApi";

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
  /** 多钣金件时标识当前零件（不含扩展名） */
  partBase?: string;
  /** 插件在抑制弹窗模式下回传的用户提示（原 SendMsgToUser 内容） */
  userMessages?: string[];
};

export const SHEET_METAL_PIPELINE_STEP_LABELS: Record<string, string> = {
  set_material: "设置材质 (材料属性)",
  set_quantity: "设置数量 (数量属性)",
  newdrw: "新建工程图 (newdrw)",
  exportdwg: "导出展开 (exportdwg)",
  drw2dwg: "工程图转 DWG (drw2dwg)",
  mergedwg: "CAD 合并 DWG (mergedwg)",
  close_sw_docs: "关闭 SW 文档 (slddrw/sldprt)",
  close_cad_dwg: "关闭 CAD 图纸 (dwg)",
};

export function formatSheetMetalPipelineStepBubble(step: SheetMetalPipelineStep): string {
  const label = SHEET_METAL_PIPELINE_STEP_LABELS[step.name] ?? step.name;
  const partHint = step.partBase?.trim() ? `\n零件：${step.partBase.trim()}` : "";
  return `【钣金流程】${label}${partHint}\n状态：${step.ok ? "成功" : "失败"}`;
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

/** 浏览器经 chat-proxy 下载本机文件（fetch + Blob，比跨域 <a download> 更可靠）。 */
export async function downloadChatArtifactFile(
  filePath: string,
): Promise<{ ok: boolean; message?: string }> {
  const p = filePath.trim();
  if (!p) {
    return { ok: false, message: "路径为空" };
  }
  const fileName = p.split(/[/\\]/).pop() || "download";
  const url = getChatArtifactDownloadUrl(p);
  if (!url) {
    return { ok: false, message: "无法生成下载地址" };
  }
  try {
    const res = await fetch(url);
    if (!res.ok) {
      let message = `下载失败 HTTP ${res.status}`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) {
          message = data.error;
        }
      } catch {
        // 非 JSON 响应
      }
      return { ok: false, message };
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = fileName;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(blobUrl);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** 将磁盘文件放入剪贴板（Electron 或经 chat-proxy）；失败时返回 false，不复制路径文本。 */
export async function copyFileToClipboard(filePath: string): Promise<boolean> {
  const p = filePath.trim();
  if (!p) return false;
  const api = getElectronApi();
  if (api?.copyFilesToClipboard) {
    try {
      const res = await api.copyFilesToClipboard([p]);
      return res.ok;
    } catch {
      return false;
    }
  }
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/chat-artifact-copy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: p }),
    });
    const data = (await res.json()) as { ok?: boolean };
    return res.ok && data.ok === true;
  } catch {
    return false;
  }
}

function stripChatMessageIdPrefix(text: string): string {
  return String(text ?? "").replace(/^\[chat_message_id:[^\]]+\]\n?/, "");
}

/** 从用户消息正文 / 【附件路径】块提取 .sldprt 绝对路径 */
export function extractSldprtPathsFromUserText(text: string): string[] {
  const raw = String(text ?? "");
  const paths: string[] = [];
  const seen = new Set<string>();
  const push = (p: string) => {
    const t = String(p ?? "").trim();
    if (!/\.sldprt$/i.test(t)) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    paths.push(t);
  };
  const attach = raw.match(/【附件路径】\s*([\s\S]*?)(?:\n\n|$)/i);
  if (attach?.[1]) {
    for (const line of attach[1].split("\n")) {
      push(line.replace(/^-\s*/, "").trim());
    }
  }
  for (const m of raw.matchAll(/[A-Za-z]:\\[^\r\n"'<>|]+?\.sldprt/gi)) {
    push(m[0]);
  }
  return paths;
}

function hasExplicitSheetMetalPipelineIntent(body: string): boolean {
  return /钣金流程|出图展开合并|导出工程图.*合并|工程图.*展开.*合并|一键.*钣金|sheet\s*metal\s*pipeline/i.test(
    body,
  );
}

/** 拖入 .sldprt 时若含下列操作词，则不默认走钣金一键流程 */
function hasConflictingSwIntentForDefaultSheetMetal(body: string): boolean {
  if (/出图|新建工程图|生成工程图|newdrw/i.test(body) && !/导出展开|exportdwg/i.test(body)) {
    return true;
  }
  if (/导出展开|exportdwg|展开图|展开\s*dwg|导出\s*展开/i.test(body)) {
    return true;
  }
  if (/工程图转\s*dwg|转\s*dwg|drw2dwg/i.test(body) && !hasExplicitSheetMetalPipelineIntent(body)) {
    return true;
  }
  if (/打开文档|仅打开|只打开|open_document/i.test(body)) {
    return true;
  }
  if (/设置材质|设置数量|sw_set_part_material|sw_set_part_quantity/i.test(body)) {
    return true;
  }
  if (/合并\s*dwg|mergedwg/i.test(body) && !hasExplicitSheetMetalPipelineIntent(body)) {
    return true;
  }
  return false;
}

function hasZipAttachmentInText(text: string): boolean {
  const raw = String(text ?? "");
  const attach = raw.match(/【附件路径】\s*([\s\S]*?)(?:\n\n|$)/i);
  if (attach?.[1]) {
    for (const line of attach[1].split("\n")) {
      if (/\.zip$/i.test(line.replace(/^-\s*/, "").trim())) return true;
    }
  }
  return /\.zip$/i.test(raw);
}

/** 显式「钣金流程」或拖入 .sldprt / .zip 且未指定其它 SW 操作时，走钣金一键流程 */
export function userMessageWantsPartSheetMetalPipeline(text: string): boolean {
  const body = stripChatMessageIdPrefix(text);
  if (hasExplicitSheetMetalPipelineIntent(body)) return true;
  if (!extractSldprtPathsFromUserText(body).length && !hasZipAttachmentInText(body)) {
    return false;
  }
  return !hasConflictingSwIntentForDefaultSheetMetal(body);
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
        typeof (m as ChatMessage).content === "string" &&
        !(
          (m as ChatMessage).role === "sw" &&
          /^\[SolidWorks 插件\]\s*new_drw_menu(?:\||\s|$)/i.test(
            (m as ChatMessage).content.trim(),
          )
        ),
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
  if (/^new_drw_menu(?:\||\s|$)/i.test(name)) return;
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
