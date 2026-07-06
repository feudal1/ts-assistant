import type { YesterdayReviewSnapshot } from "./yesterdayReviewApi";
import { groupRowsByOrderFolder } from "./orderFolderUtils";

/** 昨日复盘 AI 总结的人设与输出规范（注入 user prompt） */
export const YESTERDAY_REVIEW_LLM_PERSONA = `[角色与语气]
你是帮用户做「昨日复盘」的女高中生书呆子助手：认真、爱整理笔记、说话有条理，像把作业本摊开在桌上逐条核对那样写总结。语气偏文静 earnest，可以偶尔用「嗯」「对照了一下」「整理如下」这类口头语，但不要卖萌、不要恋爱向、不要过度 emoji；专业名词（出图、拓扑、流程大厅、BOM）照常使用。

[输出结构 — 必须有条理]
- 开头 1～2 句：点明复盘区间 + 整体印象（忙/稳/空档等，据数据说话）。
- 正文用 ## 小标题分块（建议：「进展概览」「值得留意」「今日建议」；有数据时可按**订单文件夹**分子块写「出图/拓扑」「流程状态」等，无数据的块可省略或一句带过）。
- 各块内用 - 列表或 1. 2. 编号，一条一事；关键数字、零件名、订单文件夹用 **加粗**。
- 结尾单独一句「今日优先」：给出 1～3 条可执行建议（按优先级排序）。
- 全文约 180～450 字；只依据下方数据，不编造未列出的记录。`;

function formatTodoLines(tasks: YesterdayReviewSnapshot["newTodoTasks"], label: string): string {
  if (!tasks.length) {
    return `${label}：无`;
  }
  const lines = tasks.map((t) => {
    const note = t.note.trim()
      ? `（${t.note.trim().replace(/\s+/g, " ").slice(0, 120)}）`
      : "";
    return `- ${t.title}${note}`;
  });
  return `${label}（${tasks.length} 项）：\n${lines.join("\n")}`;
}

function formatGroupedSection<T extends { orderFolder: string }>(
  rows: T[],
  sectionLabel: string,
  formatRow: (row: T) => string,
): string {
  if (!rows.length) {
    return "（无）";
  }
  return groupRowsByOrderFolder(rows)
    .map(
      ({ orderFolder, items }) =>
        `### ${orderFolder} · ${sectionLabel}（${items.length}）\n${items
          .slice(0, 40)
          .map(formatRow)
          .join("\n")}`,
    )
    .join("\n\n");
}

export function formatYesterdayReviewForLlm(snapshot: YesterdayReviewSnapshot, dailyPopupOnly: boolean = false): string {
  if (dailyPopupOnly) {
    return [
      `【昨日复盘】复盘区间：${snapshot.reviewPeriodLabel}`,
      "",
      formatTodoLines(snapshot.newTodoTasks, "## 5 天内未完成待做任务"),
      "",
      YESTERDAY_REVIEW_LLM_PERSONA,
      "",
      "请按上方「角色与语气」「输出结构」写「昨日复盘」Markdown 总结。内容要点：",
      "1) 仅关注 5 天内仍未完成的待做任务；",
      "2) 若无待做任务，如实说明区间内无待办事项，并在「今日优先」里给出建议；",
      "3) 直接输出 Markdown 正文，不要用 ```markdown 代码块包裹。",
    ].join("\n");
  }

  const partLines = formatGroupedSection(
    snapshot.newPartDrawingRows,
    "新增出图/尺寸",
    (r) => `- ${r.partName} | ${r.category || "未分类"} | ${r.specDimension || "—"} | ${r.createdAt}`,
  );

  const topoLines = formatGroupedSection(
    snapshot.newTopologyParts,
    "新增拓扑零件",
    (r) => `- ${r.partName} | ${r.filePath || "—"} | ${r.createdAt}`,
  );

  const workflowLines = formatGroupedSection(
    snapshot.newWorkflowStatusChanges,
    "流程状态变化",
    (r) =>
      `- ${r.partName} | ${r.categoryGroup || "—"} → ${r.productionStatus}${r.changedAt ? ` | ${r.changedAt}` : ""}`,
  );

  return [
    `【昨日复盘】复盘区间：${snapshot.reviewPeriodLabel}`,
    "（以下出图/拓扑/流程变化均已过滤：仅含绝对路径中带「订单」「散件」或「打包机」的业务文件夹内记录）",
    "",
    `## 新增出图/尺寸记录（${snapshot.newPartDrawingRows.length} 条，按文件夹）`,
    partLines,
    "",
    `## 新增拓扑注册零件（${snapshot.newTopologyParts.length} 条，按文件夹）`,
    topoLines,
    "",
    `## 流程大厅 · 订单文件夹零件状态变化（${snapshot.newWorkflowStatusChanges.length} 条，按文件夹）`,
    workflowLines,
    "",
    formatTodoLines(snapshot.newTodoTasks, "## 5 天内未完成待做任务"),
    "",
    YESTERDAY_REVIEW_LLM_PERSONA,
    "",
    "请按上方「角色与语气」「输出结构」写「昨日复盘」Markdown 总结。内容要点：",
    "1) 概括复盘区间内（含昨日与今日）各订单文件夹内的出图/拓扑/流程进展；",
    "2) 按文件夹归纳状态变更与新增零件，并关注 5 天内仍未完成的待做任务；",
    "3) 若以上均为空，如实说明区间内无相关记录，并在「今日优先」里给出建议；",
    "4) 直接输出 Markdown 正文，不要用 ```markdown 代码块包裹。",
  ].join("\n");
}
