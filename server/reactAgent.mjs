/**
 * ReAct（Reason + Act）文本格式代理：不用 OpenAI function calling，
 * 由模型输出 Thought / Action / Action Input，服务端执行后回写 Observation。
 */

const REACT_TOOL_NAMES = [
  "memory_get",
  "memory_merge",
  "memory_forget",
  "memory_delete_nodes",
  "clear_chat_context",
  "chat_history_get",
  "chat_history_delete_messages",
  "todo_tasks_get",
  "open_local_folder",
  "session_workflow_get",
  "session_workflow_append",
  "sw_open_document",
  "sw_execute_command",
  "sw_newdrw_for_part",
  "sw_export_unfold_for_part",
  "sw_part_sheet_metal_pipeline",
  "sw_multi_part_sheet_metal_pipeline",
  "sw_save_chain_plate_to_folder",
  "sw_set_part_material",
  "sw_set_part_quantity",
  "cad_execute_command",
];

/**
 * @param {Array<{ function?: { name?: string; description?: string; parameters?: object } }>} memoryTools
 */
export function buildReActToolsCatalog(memoryTools) {
  const lines = ["可用工具（Action 名称必须完全一致）："];
  for (const t of memoryTools) {
    const fn = t?.function;
    if (!fn?.name) continue;
    const desc = typeof fn.description === "string" ? fn.description : "";
    const params = fn.parameters ? JSON.stringify(fn.parameters) : "{}";
    lines.push(`- ${fn.name}: ${desc}\n  参数 schema: ${params}`);
  }
  return lines.join("\n");
}

export function buildReActSystemBlock(toolsCatalog) {
  return [
    "[ReAct 推理格式 — 必须遵守]",
    "你在每轮中按以下格式输出；除 Final Answer 外不要向用户直接写长文结论，先完成必要的 Action。",
    "",
    "Thought: （简短中文，分析下一步）",
    "Action: （工具名，必须是下列之一）",
    "Action Input: （JSON 对象，无参数时写 {}）",
    "",
    "系统执行 Action 后会追加：",
    "Observation: （工具返回 JSON 或文本）",
    "",
    "可重复 Thought → Action → Action Input；全部工具调用完成后输出：",
    "Final Answer: （给用户的中文回复，自然可读，勿重复 Observation 全文）",
    "",
    "规则：",
    "- 每轮最多一个 Action；Action Input 必须是合法 JSON。",
    "- 若无需工具，直接 Final Answer。",
    "- 正文对用户保持自然；Final Answer 中勿解释 ReAct 格式本身。",
    "- 仍可在 Final Answer 末尾使用 ```agent-memory 代码块维护记忆（与 memory_merge 二选一或混用）。",
    "",
    toolsCatalog,
  ].join("\n");
}

/**
 * @param {string} text
 */
export function parseReActStep(text) {
  const raw = String(text ?? "");
  const finalMatch = raw.match(/Final Answer:\s*([\s\S]*)$/im);
  const actionMatch = raw.match(/^Action:\s*([A-Za-z0-9_]+)\s*$/im);
  const inputMatch = raw.match(
    /^Action Input:\s*([\s\S]*?)(?=\n(?:Thought|Action|Observation|Final Answer):|$)/im,
  );
  const thoughtMatch = raw.match(/^Thought:\s*([\s\S]*?)(?=\n(?:Action|Final Answer):|$)/im);

  let actionInputRaw = inputMatch?.[1]?.trim() ?? "";
  if (actionInputRaw.startsWith("```")) {
    actionInputRaw = actionInputRaw
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }

  return {
    thought: thoughtMatch?.[1]?.trim() ?? "",
    action: actionMatch?.[1]?.trim() ?? "",
    actionInputRaw,
    finalAnswer: finalMatch?.[1]?.trim() ?? "",
    hasAction: Boolean(actionMatch?.[1]?.trim()),
    hasFinalAnswer: Boolean(finalMatch?.[1]?.trim()),
  };
}

export function isKnownReActTool(name) {
  return REACT_TOOL_NAMES.includes(String(name ?? "").trim());
}

/**
 * @param {{
 *   initialMessages: object[];
 *   maxRounds?: number;
 *   fetchCompletion: (messages: object[]) => Promise<{ content: string; usage?: object }>;
 *   executeTool: (name: string, argsRaw: string) => Promise<{
 *     toolContent: string;
 *     sideEffects?: {
 *       clearChatContext?: boolean;
 *       removeChatMessageIds?: string[];
 *       clientActions?: object[];
 *       chatArtifacts?: object[];
 *     };
 *   }>;
 *   stripAssistantText: (text: string) => { displayText: string; bundle?: object };
 *   mergeBundleIntoStore: (store: object, bundle: object) => object;
 *   readStore: () => Promise<object>;
 *   writeStore: (store: object) => Promise<void>;
 *   onProgress?: (event: { type: string; item?: object; artifact?: object; delta?: string }) => void;
 *   fetchCompletionStream?: (
 *     messages: object[],
 *     onAccumulated: (accumulated: string) => void,
 *   ) => Promise<{ content: string; usage?: object }>;
 * }} opts
 */
export async function completeChatWithReAct(opts) {
  const {
    initialMessages,
    maxRounds = 12,
    fetchCompletion,
    fetchCompletionStream,
    executeTool,
    stripAssistantText,
    mergeBundleIntoStore,
    readStore,
    writeStore,
    onProgress,
  } = opts;

  let store = await readStore();
  const apiMessages = [...initialMessages];
  const toolTrace = [];
  const clientActions = [];
  const chatArtifacts = [];
  let sheetMetalConfirmRequired = null;
  let clearChatContext = false;
  const removeChatMessageIds = new Set();
  let usageAcc = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

  const mergeUsage = (raw) => {
    if (!raw || typeof raw !== "object") return;
    const p = Number(raw.prompt_tokens);
    const c = Number(raw.completion_tokens);
    const t = Number(raw.total_tokens);
    if (Number.isFinite(p)) usageAcc.prompt_tokens += p;
    if (Number.isFinite(c)) usageAcc.completion_tokens += c;
    if (Number.isFinite(t)) usageAcc.total_tokens += t;
  };

  const pushToolTrace = (item) => {
    toolTrace.push(item);
    onProgress?.({ type: "toolTrace", item });
  };

  const pushChatArtifacts = (items) => {
    if (!Array.isArray(items)) return;
    for (const artifact of items) {
      chatArtifacts.push(artifact);
      onProgress?.({ type: "chatArtifact", artifact });
    }
  };

  for (let round = 0; round < maxRounds; round += 1) {
    let content;
    let usage;
    if (fetchCompletionStream) {
      let lastFinalEmitted = 0;
      let lastPlainEmitted = 0;
      const streamed = await fetchCompletionStream(apiMessages, (accumulated) => {
        const step = parseReActStep(accumulated);
        if (step.hasAction && !step.hasFinalAnswer) {
          return;
        }
        if (step.hasFinalAnswer) {
          const fa = step.finalAnswer;
          if (fa.length > lastFinalEmitted) {
            onProgress?.({ type: "assistantDelta", delta: fa.slice(lastFinalEmitted) });
            lastFinalEmitted = fa.length;
          }
        } else if (!accumulated.includes("Action:") && accumulated.length > lastPlainEmitted) {
          onProgress?.({ type: "assistantDelta", delta: accumulated.slice(lastPlainEmitted) });
          lastPlainEmitted = accumulated.length;
        }
      });
      content = streamed.content;
      usage = streamed.usage;
    } else {
      const result = await fetchCompletion(apiMessages);
      content = result.content;
      usage = result.usage;
    }
    mergeUsage(usage);
    const step = parseReActStep(content);

    if (step.hasFinalAnswer && !step.hasAction) {
      const stripped = stripAssistantText(step.finalAnswer || content);
      store = mergeBundleIntoStore(store, stripped.bundle);
      await writeStore(store);
      let displayText = stripped.displayText.trim();
      if (!displayText) {
        displayText = "（已根据本轮对话更新 Agent 记忆图谱。）";
      }
      return {
        reply: displayText,
        agentMemoryStore: store,
        clearChatContext,
        removeChatMessageIds: Array.from(removeChatMessageIds),
        toolTrace,
        clientActions,
        chatArtifacts,
        usage: usageAcc,
        ...(sheetMetalConfirmRequired ? { sheetMetalConfirmRequired } : {}),
      };
    }

    if (step.hasAction) {
      const action = step.action;
      if (!isKnownReActTool(action)) {
        apiMessages.push({ role: "assistant", content });
        apiMessages.push({
          role: "user",
          content: `Observation: ${JSON.stringify({ ok: false, error: `未知工具: ${action}` })}`,
        });
        continue;
      }

      pushToolTrace({
        name: action,
        argsSnippet:
          step.actionInputRaw.length > 320
            ? `${step.actionInputRaw.slice(0, 320)}…`
            : step.actionInputRaw,
        thought: step.thought || undefined,
      });

      const { toolContent, sideEffects } = await executeTool(action, step.actionInputRaw);
      if (sideEffects?.clearChatContext) clearChatContext = true;
      if (Array.isArray(sideEffects?.removeChatMessageIds)) {
        for (const id of sideEffects.removeChatMessageIds) {
          if (typeof id === "string" && id) removeChatMessageIds.add(id);
        }
      }
      if (Array.isArray(sideEffects?.clientActions)) {
        clientActions.push(...sideEffects.clientActions);
      }
      pushChatArtifacts(sideEffects?.chatArtifacts);
      if (Array.isArray(sideEffects?.extraToolTrace)) {
        for (const item of sideEffects.extraToolTrace) {
          pushToolTrace(item);
        }
      }
      if (sideEffects?.sheetMetalConfirmRequired) {
        sheetMetalConfirmRequired = sideEffects.sheetMetalConfirmRequired;
      }

      apiMessages.push({ role: "assistant", content });
      apiMessages.push({ role: "user", content: `Observation: ${toolContent}` });
      continue;
    }

    const stripped = stripAssistantText(content);
    store = mergeBundleIntoStore(store, stripped.bundle);
    await writeStore(store);
    const displayText =
      stripped.displayText.trim() ||
      content.trim() ||
      "（已根据本轮对话更新 Agent 记忆图谱。）";
    return {
      reply: displayText,
      agentMemoryStore: store,
      clearChatContext,
      removeChatMessageIds: Array.from(removeChatMessageIds),
      toolTrace,
      clientActions,
      chatArtifacts,
      usage: usageAcc,
      ...(sheetMetalConfirmRequired ? { sheetMetalConfirmRequired } : {}),
    };
  }

  return {
    reply: "（ReAct 工具调用轮次过多，请简化请求后重试。）",
    agentMemoryStore: await readStore(),
    clearChatContext,
    removeChatMessageIds: Array.from(removeChatMessageIds),
    toolTrace,
    clientActions,
    chatArtifacts,
    usage: usageAcc,
    ...(sheetMetalConfirmRequired ? { sheetMetalConfirmRequired } : {}),
  };
}
