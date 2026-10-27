---
description: 在记忆代码库里对话：接上之前的 /duihua 对话，或开始一段会被记录的新对话
argument-hint: [关键词 或 新话题]
allowed-tools: Bash, Read, Write, AskUserQuestion
---

在「记忆代码库」里对话——ts-assistant 仓库的 `ai-tools/` 目录（默认 `E:\code\code\ts-assistant\ai-tools`，可用 `AI_TOOLS_DIR` 覆盖），`memory/*.ts` 存全部对话原文（TypeScript 伪代码：`@meta` 头 + `export const codeChatMemory = {...} as const`，永远不会被 import）。这是「用代码记录记忆」的项目：ZCode 是触发 agent，**只记录以 /duihua 开始的对话**（2026-10-27 前的旧名 /takeover 同源），普通工作会话不入库。用户只负责触发，列文档、读原文、复述、接着聊、写回，全部由 AI 完成。

## 1. 找对话

用户给了关键词就把 `kws = []` 改成 `kws = ['关键词']`（多项命中任一）：

```bash
python - <<'PY'
import json, os, re
base = (os.environ.get('AI_TOOLS_DIR') or 'E:/code/code/ts-assistant/ai-tools').replace(chr(92), '/')
d = base + '/memory'
kws = []
rows = []
for name in (os.listdir(d) if os.path.isdir(d) else []):
    if not name.endswith('.ts'):
        continue
    try:
        with open(d + '/' + name, encoding='utf-8') as f:
            head = f.read(8192)
    except OSError:
        continue
    m = re.search(r'@meta\s+(\{.*\})', head)
    meta = json.loads(m.group(1)) if m else {}
    rows.append((
        meta.get('updatedAt') or meta.get('createdAt') or '',
        meta.get('title') or name[:-3],
        (meta.get('summary') or '')[:120],
        d + '/' + name,
    ))
if kws:
    rows = [r for r in rows if any(k in (r[2] + ' ' + r[1]) for k in kws)]
rows.sort(reverse=True)
for r in rows[:8]:
    print(r[0], '|', r[1], '|', r[2])
    print('  ', r[3])
PY
```

- 命中 → 取最近更新的一份（难分先后取 turns 更多的；实在分不清才用 AskUserQuestion 列候选）。
- 没命中 / 空库 / `$ARGUMENTS` 是新话题 → 直接当**新对话**开始聊，不用问用户。

## 2. 接上或开始

- 旧对话：用 Read 读**全文**（summary 是结论，turns 是原文全量），先三五句复述这段对话在做什么、聊出什么结论、停在哪，然后**直接接着聊**——回答悬着的问题、推进没聊完的话题，不要停在复述。
- 新对话：顺着 `$ARGUMENTS` 话题直接开聊。
- 接手的是**对话**：不查代码仓库、不看 git、不核对这项工作之后仓库变成了什么样，除非用户明确要求碰代码。

## 3. 每轮结束写回（必须，AI 自己写，不靠钩子）

本轮聊出任何新内容（回答、结论、新决定）后，重写**同一份**文档；新对话则新建 `ai-tools/memory/YYYYMMDD-HHMMSS-标题slug.ts`（stamp 用本地时间，slug 取标题前 36 字符去非法字符）。格式（详见 `ai-tools/README.md`）：

```ts
/**
 * 记忆代码库文档。由 ZCode 在 /duihua 对话每轮结束后写入。
 * @meta {"id":"...","sessionKey":"...","title":"...","createdAt":"...","updatedAt":"...","tags":["zcode"],"summary":"..."}
 */
export const codeChatMemory = {
  id: "...",
  sessionKey: "...",
  title: "...",
  createdAt: "2026-10-27T00:00:00.000Z",
  updatedAt: "2026-10-27T00:00:00.000Z",
  tags: ["zcode"],
  note: "记忆代码库文档。由 ZCode 在 /duihua 对话每轮结束后写入。",
  summary: "整体结论（写到本轮为止）",
  turns: [
    { "role": "user", "text": "..." },
    { "role": "assistant", "text": "..." },
  ],
} as const;
```

- `id/sessionKey/title/createdAt/tags` 用原文档原值；新文档 id 用 `十六进制毫秒时间戳-标题前几字`，sessionKey 用当前会话 ID（`ls -t ~/.zcode/cli/rollout/model-io-sess_*.jsonl | head -1 | sed 's/.*model-io-//;s/\.jsonl//'`，取不到就填 id）。
- `turns` = 旧 turns 全量 + 本轮新增的用户原话与 AI 正式回复（含 `/duihua` 调用行本身；思考、工具调用、系统提醒、AskUserQuestion 的选项列表不入库，但用户的选择并入该轮用户消息）。只增不改，不截断。
- `summary` 重写为到本轮为止的整体结论；`updatedAt` 刷新为当前 UTC ISO。
- 写完在 ts-assistant 仓库执行 `git add ai-tools/memory/ && git commit -m "memory: <标题>"`，顺手 `git push`（失败静默，下次写回再推）。
- 用户只是看一眼、没聊出新东西 → 不写不提交。
