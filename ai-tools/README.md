# ai-tools（AI 工具仓库 · 记忆代码库）

ts-assistant 仓库里的独立目录，用代码记录记忆。对话不存数据库、不挂在任何应用里——每段对话是一份 TypeScript 伪代码文档，躺在 `memory/` 下，像源码一样被 git 管理。

## 定位

- **记忆 = 代码**：`memory/*.ts`，`@meta` 头 + `export const codeChatMemory = {...} as const`。伪代码，永远不会被 import。
- **ZCode 是触发 agent**：用户只负责触发 `/duihua`（命令正本在 `command/duihua.md`，活文件复制到 `~/.zcode/commands/duihua.md`）；列文档、读原文、复述、接着聊、把新轮次写回同一份文档，全部由 AI 完成，用户不做记忆管理。
- **只记录以 `/duihua` 开始的对话**（2026-10-27 前旧名 /takeover）。普通工作会话（写代码、修 bug、跑命令）不入库。
- ts-assistant「AI 对话」页签及其服务端自动记录已于 2026-10-27 移除，本目录是唯一记忆库；应用内「代码记忆库」页（菜单 → 知识库）只读查看本目录，写入与删除只走 /duihua 流程 + git。

## 流程（/duihua 一轮）

1. 用户 `/duihua [关键词 或 新话题]`。
2. AI 扫 `memory/*.ts`：命中关键词取最近更新的一份；没给关键词取最近一份；空库或话题是全新的 → 直接当新对话开始，不问用户。
3. 接旧对话：Read 全文 → 三五句复述（做什么 / 结论 / 停在哪）→ 直接接着聊，不要停在复述。
4. **每轮结束写回**（AI 手写，见下）：本轮用户原话 + AI 正式回复追加进同一份文档，在 ts-assistant 仓库 git commit（顺手 push，失败不阻塞）。
5. 新对话：AI 新建 `YYYYMMDD-HHMMSS-标题slug.ts`。

## 为什么不是 Stop 钩子

ZCode 客户端对配置文件级 hooks 的加载不稳定：启动日志 `hookCount: 0`、日志里也查不到 Stop 阶段执行记录，但会话结束时又确实尝试执行过注册（注册会缓存到进程重启）。更关键的是 Stop 时刻会话消息可能尚未落盘 db.sqlite（实测进行中查询为空），钩子读不到本轮原文——此前记忆库一直为空就是这个组合造成的。写回改由 `/duihua` 命令在每轮末尾由 AI 自己完成，可靠且每一步可审计；旧注册指向的 `~/.zcode/hooks/code-chat-memory-stop.py` 已换成静默占位脚本消噪。

## 文档格式

```ts
/**
 * 记忆代码库文档。由 ZCode 在 /duihua 对话每轮结束后写入。
 * @meta {"id":"...","sessionKey":"sess_...","title":"...","createdAt":"...","updatedAt":"...","tags":["zcode"],"summary":"..."}
 */
export const codeChatMemory = {
  id: "...",
  sessionKey: "sess_...",
  title: "...",
  createdAt: "2026-10-27T00:00:00.000Z",
  updatedAt: "2026-10-27T00:00:00.000Z",
  tags: ["zcode"],
  note: "记忆代码库文档。由 ZCode 在 /duihua 对话每轮结束后写入。",
  summary: "整体结论（写到最新一轮为止）",
  turns: [
    { "role": "user", "text": "用户原话" },
    { "role": "assistant", "text": "AI 正式回复" },
  ],
} as const;
```

规则：`id/sessionKey/title/createdAt/tags` 跨轮次保持原值；`updatedAt`/`summary` 每轮刷新；`turns` 只增不改，全量原文不截断；思考、工具调用、系统提醒永不入库；时间用 UTC ISO。文件名一旦建了就不再改（跨轮次写回同一份）。

## 部署到其他电脑

1. clone ts-assistant 仓库，本目录跟着走（`git pull` 即同步记忆）。
2. 把 `command/duihua.md` 复制到 `~/.zcode/commands/duihua.md`；以后改命令先改本目录正本，再同步过去。
3. 可选：设 `AI_TOOLS_DIR` 指向本目录（默认按 `E:/code/code/ts-assistant/ai-tools` 解析）。
