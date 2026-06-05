import readline from "node:readline/promises";
import { SwCommandBridgeClient } from "./client.js";
import { VlmService } from "./dashscope.js";
import { ChatHistoryStore } from "./chatHistory.js";
import { getCommandLogDirectory, getRecentLogLines } from "./commandLog.js";
import type { BridgeActionInfo, BridgeCommandInfo, ChatTurn } from "./types.js";
import { matchSwCommand } from "./matcher.js";
import {
  executeEquationUpdateTaskLoopCore,
  executeRelativeEquationUpdateTaskLoop,
} from "./equationExec.js";
import {
  tryExtractEquationUpdateIntentHybridAsync,
  tryExtractRelativeBatchEquationTasksHybridAsync,
  tryExtractAbsoluteBatchEquationTasksHybridAsync,
} from "./equationExtract.js";
import {
  isAskClearHistory,
  isAskEquationList,
  isAskForCommandList,
  isAskForHelp,
  isAskForRefreshCommands,
  isAskShowHistory,
  isCaptureAssemblyEquationIntent,
  looksLikeExecutionIntent,
  tryExtractAutoToggle,
  tryExtractCreateVariantName,
  extractEquationKeyword,
} from "./intentPatterns.js";
import { appendSwBridgeSkillToSystemPrompt } from "./swBridgeSkill.js";

const MaxLogContextLines = 60;
const DirectAutoRunThreshold = 0.75;
const ConfirmRunThreshold = 0.52;
const CandidateDisplayThreshold = 0.3;
const CommandCacheTtlMs = 10 * 60 * 1000;

const turnTrace: string[] = [];

function resetTurnTrace(): void {
  turnTrace.length = 0;
}

function addTurnTrace(line: string): void {
  const t = line.trim();
  if (!t) return;
  turnTrace.push(t);
  while (turnTrace.length > 18) turnTrace.shift();
}

function buildActionTraceSummary(): string {
  if (!turnTrace.length) return "";
  return `本次调用链：${turnTrace.join(" -> ")}`;
}

function printActionCall(actionName: string, argument = ""): void {
  const line = argument.trim()
    ? `[调用] ${actionName} (${argument})`
    : `[调用] ${actionName}`;
  console.log(line);
  addTurnTrace(line);
}

function printActionResult(
  actionName: string,
  success: boolean,
  message: string,
): void {
  const line = `[回执] ${actionName} => ${success ? "成功" : "失败"} | ${message}`;
  console.log(line);
  addTurnTrace(line);
}

function buildCommandListText(commands: BridgeCommandInfo[]): string {
  if (!commands?.length) return "(空)";
  return commands
    .map((cmd) => `- ${cmd.name} / ${cmd.localizedName} : ${cmd.tooltip}`)
    .join("\n");
}

function buildActionListText(actions: BridgeActionInfo[]): string {
  if (!actions?.length) return "(无通用动作)";
  return actions.map((a) => `- ${a.name} : ${a.description}`).join("\n");
}

function buildEquationListText(
  equations: import("./types.js").BridgeEquationInfo[],
): string {
  if (!equations?.length) return "(没有匹配到方程式)";
  const take = Math.min(30, equations.length);
  const lines = equations
    .slice(0, take)
    .map((e) => `- [${e.part}] #${e.index} ${e.variable} = ${e.value}`);
  if (equations.length > take) {
    lines.push(`... 其余 ${equations.length - take} 条省略`);
  }
  return lines.join("\n");
}

function buildChatPrompt(userInput: string, logContext: string): string {
  return `你是 CAD 智能助手，你既能正常对话，也能在需要时建议可执行的 CAD 操作。
下面是最近的命令执行日志（JSONL，每行一个 JSON 对象）：
${logContext}

请像同事聊天一样回复：
1) 语气自然，先给结论；
2) 尽量短句，少用分点和术语；
3) 涉及操作时直接说「我来做/你现在做什么」。
4) 严禁虚构执行结果：只有明确收到「系统观察=动作成功」时，才允许说「已执行/已修改」。

用户问题：${userInput}`;
}

function tryBuildDeterministicObservationReply(
  observation: string,
  extraContext: string,
): string | null {
  const obs = (observation ?? "").trim();
  const extra = (extraContext ?? "").trim();
  if (!obs) return null;

  if (obs.includes("尚未执行任何插件动作")) {
    return extra.trim()
      ? `这次还没真正执行任何插件动作。${extra}`
      : "这次还没真正执行任何插件动作，也没有匹配到可靠命令。你可以说得更具体一点，比如「从装配体采集方程式」或「创建新机型 名称叫xxx」。";
  }

  if (
    obs.includes("动作成功：") ||
    obs.includes("已执行命令") ||
    obs.includes("已自动执行命令")
  ) {
    return `已执行完成。${obs}`;
  }

  if (
    obs.includes("动作失败：") ||
    obs.includes("执行失败") ||
    obs.includes("失败")
  ) {
    return `执行没成功。${obs}`;
  }

  return null;
}

async function replyFromObservationAsync(
  llm: VlmService,
  chatHistory: ChatTurn[],
  historyStore: ChatHistoryStore,
  rl: readline.Interface,
  userInput: string,
  observation: string,
  extraContext: string,
): Promise<void> {
  let extra = extraContext ?? "";
  const traceText = buildActionTraceSummary();
  if (traceText.trim()) {
    extra = extra.trim() ? `${extra}\n${traceText}` : traceText;
  }

  const det = tryBuildDeterministicObservationReply(observation, extra);
  if (det) {
    console.log("AI> ");
    console.log(det);
    console.log();
    appendHistory(chatHistory, historyStore, "user", userInput);
    appendHistory(chatHistory, historyStore, "assistant", det);
    return;
  }

  try {
    const prompt = `用户输入：${userInput}
系统观察：${observation}
附加上下文：${extra}

请用口语化中文回复，像同事聊天：
- 先一句话说明结果；
- 再一句话告诉用户下一步；
- 不要模板化，不要长篇解释；
- 如果系统观察是「未执行」，必须明确告诉用户「还没执行」。`;

    console.log("AI> ");
    const answer = await llm.callWithHistoryAsync(
      chatHistory,
      prompt,
      undefined,
      appendSwBridgeSkillToSystemPrompt(
        "你是 SolidWorks 协作助手。说话像同事聊天，简短、直接、有人味，不要官话。",
      ),
    );
    console.log(answer);
    console.log();
    appendHistory(chatHistory, historyStore, "user", userInput);
    appendHistory(chatHistory, historyStore, "assistant", answer);
  } catch {
    console.log(`AI> ${observation}`);
    console.log();
  }
}

function appendHistory(
  chatHistory: ChatTurn[],
  historyStore: ChatHistoryStore,
  role: string,
  content: string,
): void {
  if (!role.trim() || !content.trim()) return;
  chatHistory.push({
    role: role.trim().toLowerCase(),
    content: content.trim(),
  });
  historyStore.save(chatHistory);
}

async function tryGetCommandsWithCache(
  client: SwCommandBridgeClient,
  cache: { commands: BridgeCommandInfo[]; cachedAt: number },
  forceRefresh: boolean,
): Promise<{ ok: true; commands: BridgeCommandInfo[] } | { ok: false; error: string }> {
  const cacheValid =
    cache.commands.length > 0 &&
    Date.now() - cache.cachedAt < CommandCacheTtlMs;
  if (!forceRefresh && cacheValid) {
    return { ok: true, commands: cache.commands };
  }
  const { success, message, commands } = await client.listCommands();
  if (!success) return { ok: false, error: message };
  cache.commands = commands;
  cache.cachedAt = Date.now();
  return { ok: true, commands: cache.commands };
}

async function tryAutoExecuteSwCommandWithConfirm(
  userInput: string,
  client: SwCommandBridgeClient,
  commands: BridgeCommandInfo[],
  llm: VlmService,
  chatHistory: ChatTurn[],
  historyStore: ChatHistoryStore,
  rl: readline.Interface,
): Promise<boolean> {
  try {
    if (!commands?.length) return false;
    const match = matchSwCommand(userInput, commands);
    if (
      !match.bestCommand ||
      match.bestScore < ConfirmRunThreshold
    ) {
      return false;
    }
    const best = match.bestCommand;
    if (match.bestScore >= DirectAutoRunThreshold) {
      printActionCall(
        "execute_command",
        `command=${best.name}, source=auto, score=${match.bestScore.toFixed(2)}`,
      );
      const { success: runOkDirect, message: runMsgDirect } =
        await client.executeCommand(best.name);
      printActionResult("execute_command", runOkDirect, runMsgDirect);
      const observationDirect = runOkDirect
        ? `已自动执行命令 ${best.name} / ${best.localizedName}，匹配分 ${match.bestScore.toFixed(2)}。执行结果：${runMsgDirect}`
        : `尝试自动执行命令 ${best.name} / ${best.localizedName}，匹配分 ${match.bestScore.toFixed(2)}。执行失败：${runMsgDirect}`;
      await replyFromObservationAsync(
        llm,
        chatHistory,
        historyStore,
        rl,
        userInput,
        observationDirect,
        "",
      );
      return true;
    }

    console.log(
      `匹配到命令: ${best.name} / ${best.localizedName} (匹配分 ${match.bestScore.toFixed(2)})`,
    );
    if (match.candidates.length > 1) {
      console.log("候选命令:");
      for (const c of match.candidates) {
        console.log(`  - ${c.name} / ${c.localizedName}`);
      }
    }
    const confirm = (
      await rl.question("是否执行该命令? (y/n): ")
    ).trim().toLowerCase();
    if (confirm !== "y" && confirm !== "yes") {
      await replyFromObservationAsync(
        llm,
        chatHistory,
        historyStore,
        rl,
        userInput,
        `已取消执行命令 ${best.name} / ${best.localizedName}。`,
        "",
      );
      return true;
    }

    printActionCall(
      "execute_command",
      `command=${best.name}, source=confirm, score=${match.bestScore.toFixed(2)}`,
    );
    const { success: runOk, message: runMsg } =
      await client.executeCommand(best.name);
    printActionResult("execute_command", runOk, runMsg);
    const observation = runOk
      ? `已执行命令 ${best.name} / ${best.localizedName}。执行结果：${runMsg}`
      : `执行命令 ${best.name} / ${best.localizedName} 失败。原因：${runMsg}`;
    await replyFromObservationAsync(
      llm,
      chatHistory,
      historyStore,
      rl,
      userInput,
      observation,
      "",
    );
    return true;
  } catch {
    return false;
  }
}

function showHelp(): void {
  console.log("\n你可以直接自然语言输入，例如：");
  console.log("  - 创建新机型 名称叫侧推600x1200x450");
  console.log("  - 从装配体采集方程式");
  console.log("  - 当前有哪些方程式 / 导杆相关方程式有哪些");
  console.log("  - 帮我导出装配体钣金展开");
  console.log("  - 把当前工程图转dwg");
  console.log("  - 列一下你能执行的命令");
  console.log("  - 关闭自动执行 / 开启自动执行");
  console.log("  - 查看对话历史 / 清空对话历史");
  console.log(
    "完整桥接与命令说明见：scripts/sw-ai/swBridgeSkill.md",
  );
  console.log(
    `自动执行策略：>= ${DirectAutoRunThreshold.toFixed(2)} 直接执行，>= ${ConfirmRunThreshold.toFixed(2)} 先确认`,
  );
  console.log("退出请输入：退出\n");
}

function showRecentChatHistory(chatHistory: ChatTurn[]): void {
  if (!chatHistory.length) {
    console.log("当前没有对话历史。");
    return;
  }
  const take = Math.min(10, chatHistory.length);
  console.log(`最近对话历史（${take}条）:`);
  for (let i = chatHistory.length - take; i < chatHistory.length; i++) {
    const t = chatHistory[i]!;
    const role =
      t.role?.toLowerCase() === "assistant" ? "AI" : "你";
    console.log(`${role}: ${t.content}`);
  }
  console.log();
}

export async function runCli(): Promise<void> {
  console.log("sw_ai (LLM 模式) — Node/TS 版");
  console.log(`命令执行日志目录: ${getCommandLogDirectory()}`);
  console.log(
    "纯文本对话模式：直接说需求即可（例如：创建新机型 名称叫侧推600x1200x450）。",
  );
  console.log("退出请直接输入：退出\n");

  const llm = new VlmService();
  const swBridgeClient = new SwCommandBridgeClient();
  const historyStore = new ChatHistoryStore();
  let chatHistory = historyStore.load();
  let autoRunEnabled = true;
  const cmdCache = {
    commands: [] as BridgeCommandInfo[],
    cachedAt: 0,
  };

  try {
    const ping = await swBridgeClient.ping();
    console.log(
      ping.success
        ? "SW 桥接状态: 已连接"
        : `SW 桥接状态: 未连接 (${ping.message})`,
    );
  } catch {
    console.log("SW 桥接状态: 未连接（请先确保 SolidWorks 插件已加载）");
  }
  console.log();
  console.log(
    `已加载对话历史 ${chatHistory.length} 条，历史文件: ${historyStore.getHistoryFilePath()}`,
  );
  console.log();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    while (true) {
      const inputRaw = (await rl.question("你> ")).trim();
      if (!inputRaw) continue;
      resetTurnTrace();

      if (
        inputRaw.toLowerCase() === "退出" ||
        inputRaw === "结束" ||
        inputRaw.toLowerCase() === "bye"
      ) {
        break;
      }

      if (isAskForHelp(inputRaw)) {
        showHelp();
        continue;
      }

      if (isAskClearHistory(inputRaw)) {
        chatHistory = [];
        historyStore.clear();
        console.log("已清空对话历史。");
        continue;
      }

      if (isAskShowHistory(inputRaw)) {
        showRecentChatHistory(chatHistory);
        continue;
      }

      const autoT = tryExtractAutoToggle(inputRaw);
      if (autoT.ok) {
        autoRunEnabled = autoT.enable;
        console.log(autoRunEnabled ? "自动执行已开启。" : "自动执行已关闭。");
        continue;
      }

      if (isAskForCommandList(inputRaw)) {
        try {
          printActionCall("list_actions");
          const {
            success: okActions,
            message: actionMessage,
            actions,
          } = await swBridgeClient.listActions();
          printActionResult("list_actions", okActions, actionMessage);
          if (!okActions) {
            console.log(`读取动作列表失败: ${actionMessage}`);
            continue;
          }

          const forceRefresh = isAskForRefreshCommands(inputRaw);
          printActionCall(
            "list_commands",
            forceRefresh ? "forceRefresh=true" : "forceRefresh=false",
          );
          const cmdRes = await tryGetCommandsWithCache(
            swBridgeClient,
            cmdCache,
            forceRefresh,
          );
          printActionResult(
            "list_commands",
            cmdRes.ok,
            cmdRes.ok ? `命令数量 ${cmdRes.commands.length}` : cmdRes.error,
          );
          if (!cmdRes.ok) {
            console.log(`读取 SW 命令失败: ${cmdRes.error}`);
            continue;
          }

          const extra =
            buildActionListText(actions) +
            "\n" +
            buildCommandListText(cmdRes.commands);
          await replyFromObservationAsync(
            llm,
            chatHistory,
            historyStore,
            rl,
            inputRaw,
            `查询动作列表成功，通用动作 ${actions.length} 条，命令 ${cmdRes.commands.length} 条，数据来源：${forceRefresh ? "刷新" : "缓存"}。`,
            extra,
          );
        } catch (ex) {
          console.log(
            `读取 SW 命令失败: ${ex instanceof Error ? ex.message : String(ex)}`,
          );
        }
        continue;
      }

      const variant = tryExtractCreateVariantName(inputRaw);
      if (variant.ok) {
        try {
          printActionCall("create_variant", `variantName=${variant.name}`);
          const { success: ok, message } =
            await swBridgeClient.createVariant(variant.name);
          printActionResult("create_variant", ok, message);
          await replyFromObservationAsync(
            llm,
            chatHistory,
            historyStore,
            rl,
            inputRaw,
            ok ? `动作成功：${message}` : `动作失败：${message}`,
            "",
          );
        } catch (ex) {
          console.log(
            `创建机型失败: ${ex instanceof Error ? ex.message : String(ex)}`,
          );
        }
        continue;
      }

      if (isCaptureAssemblyEquationIntent(inputRaw)) {
        try {
          printActionCall("capture_assembly_equations");
          const { success: ok, message } =
            await swBridgeClient.captureAssemblyEquations();
          printActionResult("capture_assembly_equations", ok, message);
          await replyFromObservationAsync(
            llm,
            chatHistory,
            historyStore,
            rl,
            inputRaw,
            ok ? `动作成功：${message}` : `动作失败：${message}`,
            "",
          );
        } catch (ex) {
          console.log(
            `采集方程式失败: ${ex instanceof Error ? ex.message : String(ex)}`,
          );
        }
        continue;
      }

      if (isAskEquationList(inputRaw)) {
        try {
          const keyword = extractEquationKeyword(inputRaw);
          printActionCall(
            "list_current_variant_equations",
            keyword ? `keyword=${keyword}` : "",
          );
          const { success: ok, message, equations } =
            await swBridgeClient.listCurrentVariantEquations(keyword);
          printActionResult("list_current_variant_equations", ok, message);
          await replyFromObservationAsync(
            llm,
            chatHistory,
            historyStore,
            rl,
            inputRaw,
            ok ? `动作成功：${message}` : `动作失败：${message}`,
            ok ? buildEquationListText(equations) : "",
          );
        } catch (ex) {
          console.log(
            `读取方程式失败: ${ex instanceof Error ? ex.message : String(ex)}`,
          );
        }
        continue;
      }

      const relativeBatchTasks =
        await tryExtractRelativeBatchEquationTasksHybridAsync(
          inputRaw,
          llm,
          swBridgeClient,
        );
      if (relativeBatchTasks.length > 0) {
        try {
          const messages: string[] = [];
          let successCount = 0;
          for (const task of relativeBatchTasks) {
            const result = await executeRelativeEquationUpdateTaskLoop(
              inputRaw,
              task.keyword,
              task.delta,
              swBridgeClient,
            );
            messages.push(result.message);
            if (result.success) successCount++;
          }
          const allOk = successCount === relativeBatchTasks.length;
          const observation = allOk
            ? `动作成功：批量相对更新完成（成功 ${successCount}/${relativeBatchTasks.length}）`
            : `动作失败：批量相对更新未完全成功（成功 ${successCount}/${relativeBatchTasks.length}）`;
          const extra = messages.join("；");
          await replyFromObservationAsync(
            llm,
            chatHistory,
            historyStore,
            rl,
            inputRaw,
            observation,
            extra,
          );
        } catch (ex) {
          console.log(
            `批量修改方程式失败: ${ex instanceof Error ? ex.message : String(ex)}`,
          );
        }
        continue;
      }

      const absoluteBatchTasks =
        await tryExtractAbsoluteBatchEquationTasksHybridAsync(
          inputRaw,
          llm,
          swBridgeClient,
        );
      if (absoluteBatchTasks.length > 0) {
        try {
          const messages: string[] = [];
          let successCount = 0;
          for (const task of absoluteBatchTasks) {
            const result = await executeEquationUpdateTaskLoopCore(
              inputRaw,
              task.keyword,
              task.targetValue,
              swBridgeClient,
            );
            messages.push(result.message);
            if (result.success) successCount++;
          }
          const allOk = successCount === absoluteBatchTasks.length;
          const observation = allOk
            ? `动作成功：批量绝对更新完成（成功 ${successCount}/${absoluteBatchTasks.length}）`
            : `动作失败：批量绝对更新未完全成功（成功 ${successCount}/${absoluteBatchTasks.length}）`;
          const extra = messages.join("；");
          await replyFromObservationAsync(
            llm,
            chatHistory,
            historyStore,
            rl,
            inputRaw,
            observation,
            extra,
          );
        } catch (ex) {
          console.log(
            `批量设置方程式失败: ${ex instanceof Error ? ex.message : String(ex)}`,
          );
        }
        continue;
      }

      const equationIntent = await tryExtractEquationUpdateIntentHybridAsync(
        inputRaw,
        llm,
        swBridgeClient,
      );
      if (equationIntent.isMatch) {
        try {
          const result = await executeEquationUpdateTaskLoopCore(
            inputRaw,
            equationIntent.equationKeyword,
            equationIntent.targetValue,
            swBridgeClient,
          );
          await replyFromObservationAsync(
            llm,
            chatHistory,
            historyStore,
            rl,
            inputRaw,
            result.success
              ? `动作成功：${result.message}`
              : `动作失败：${result.message}`,
            "",
          );
        } catch (ex) {
          console.log(
            `修改方程式失败: ${ex instanceof Error ? ex.message : String(ex)}`,
          );
        }
        continue;
      }

      let gotCommands = false;
      let commandsForAutoRun: BridgeCommandInfo[] = [];
      if (autoRunEnabled) {
        const cmdRes = await tryGetCommandsWithCache(
          swBridgeClient,
          cmdCache,
          false,
        );
        gotCommands = cmdRes.ok;
        commandsForAutoRun = cmdRes.ok ? cmdRes.commands : [];

        const handled = cmdRes.ok
          ? await tryAutoExecuteSwCommandWithConfirm(
              inputRaw,
              swBridgeClient,
              commandsForAutoRun,
              llm,
              chatHistory,
              historyStore,
              rl,
            )
          : false;
        if (handled) continue;
      }

      if (looksLikeExecutionIntent(inputRaw)) {
        let extraContext = "";
        if (gotCommands && commandsForAutoRun.length > 0) {
          const m = matchSwCommand(inputRaw, commandsForAutoRun);
          if (
            m.bestCommand &&
            m.bestScore >= CandidateDisplayThreshold
          ) {
            extraContext = `最接近的命令候选是：${m.bestCommand.name} / ${m.bestCommand.localizedName}，匹配分 ${m.bestScore.toFixed(2)}。`;
          }
        }
        await replyFromObservationAsync(
          llm,
          chatHistory,
          historyStore,
          rl,
          inputRaw,
          "尚未执行任何插件动作（没有命中可执行入口）。",
          extraContext,
        );
        continue;
      }

      const logContext = getRecentLogLines(MaxLogContextLines);
      const prompt = buildChatPrompt(inputRaw, logContext);

      try {
        console.log("AI> ");
        const answer = await llm.callWithHistoryAsync(
          chatHistory,
          prompt,
          undefined,
          appendSwBridgeSkillToSystemPrompt(
            "你是 CAD 智能助手。像同事聊天一样回答，简短直接；需要执行时明确说你已做了什么。",
          ),
        );
        console.log(answer);
        console.log();
        appendHistory(chatHistory, historyStore, "user", inputRaw);
        appendHistory(chatHistory, historyStore, "assistant", answer);
      } catch (ex) {
        console.log(
          `调用 LLM 失败: ${ex instanceof Error ? ex.message : String(ex)}`,
        );
      }
    }
  } finally {
    rl.close();
  }
}
