# AI 工作流程 90 · 代码对话记忆（打 #90）

> 命令号：**90**。要打的时候写 **`#90`**（井号加 90，普通键盘就能打）。不要再用 `§`，那个符号打不出来。
> 用户说「命令 90」「执行 AI 工作流程 90」，或在对话里写出 `#90`，就是这一条。先读本文件，不要把 `#90` 当成没见过的新指令。

<!-- hand-maintained: 本文件人工维护；「同步流程到 ZCode」会跳过本文件 -->

## 这是什么（2026-10-27 起）

代码对话记忆 = 本仓库 **`ai-tools/` 目录**（AI 工具仓库 · 记忆代码库，流程与格式见 `ai-tools/README.md`）：对话原文以 TypeScript 伪代码存在 `ai-tools/memory/*.ts`（`@meta` 头 + `export const codeChatMemory = {...} as const`），由 **ZCode 的 `/duihua` 命令**记录——只记以 `/duihua` 开始的对话（2026-10-27 前旧名 /takeover），每轮结束由 AI 把原文写回同一份文档并 git commit。

- ts-assistant 内**不再自动记录**：「AI 对话」页签、`/api/code-chat-memory`、`server/codeChatMemory.mjs` 已删除。
- 应用内「代码记忆库」页（菜单 → 知识库）只读查看，走 `/api/code-chat-memory` 读 `ai-tools/memory/`；删除与写入不做，由 /duihua 流程 + git 管理。
- 和「AI 记忆库」的 `memories.jsonl` 是两份东西。用户说「记住…」仍走 `memory_add` / `scripts/ai-memory.ts`，不要写进 ai-tools。

## 看到 #90 或命令 90 时

1. 指到 `ai-tools/` 目录与 `/duihua` 流程处理，不要在应用内另起一套记忆格式、也不要恢复自动记录。
2. 不要向用户复述「正在记录」或文件名，除非用户正在问这些文档在哪。
3. 这不是 SolidWorks 流程，不要打命令桥、不要写 `calls.jsonl`。
