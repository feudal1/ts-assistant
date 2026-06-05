import { DEFAULT_ORDER_ROOT_DIR } from "./orderFolderUtils";
import {
  CATEGORIES,
  coerceWorkflowOrder,
  emptyProjectItem,
  emptyWorkflowOrder,
  migrateLegacyProjectsToOrders,
  type WorkProjectItem,
  type WorkflowOrder,
} from "./types";

export const WORKFLOW_MD_FILENAME = "workflow.md";
export const WORKFLOW_CACHE_MD_BASENAME = "workflow-cache.md";

export type WorkflowMdPayload = {
  version: 2;
  updatedAt: number;
  selectedOrderIndex: number;
  selectedProjectIndex: number;
  addressReadMode: boolean;
  orderRootDir: string;
  prefillAssemblyOnNewProject: boolean;
  orders: WorkflowOrder[];
};

type WorkflowMdPayloadV1 = {
  version: 1;
  updatedAt: number;
  selectedIndex: number;
  addressReadMode: boolean;
  projects: WorkProjectItem[];
};

function escapeMdCell(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function unescapeMdCell(s: string): string {
  return s.replace(/\\\|/g, "|");
}

function parseMetaTable(lines: string[]): Record<string, string> {
  const meta: Record<string, string> = {};
  for (const line of lines) {
    const m = /^\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|/.exec(line.trim());
    if (!m) continue;
    const key = m[1]!.trim();
    if (key === "键" || key.startsWith("---")) continue;
    meta[key] = unescapeMdCell(m[2]!.trim());
  }
  return meta;
}

function parseBool(raw: string | undefined, fallback = false): boolean {
  if (raw === undefined) return fallback;
  const v = raw.trim().toLowerCase();
  if (v === "true" || v === "1" || v === "是" || v === "yes") return true;
  if (v === "false" || v === "0" || v === "否" || v === "no") return false;
  return fallback;
}

function parseProcessingFilesBlock(body: string): string[] {
  const trimmed = body.trim();
  if (!trimmed) return [];
  const fence = /^```[^\n]*\n([\s\S]*?)```/m.exec(trimmed);
  const raw = fence ? fence[1]! : trimmed;
  return raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*]\s+/, "").trim())
    .filter(Boolean);
}

function serializeProcessingFiles(files: string[]): string {
  if (!files.length) {
    return "（无）\n";
  }
  const lines = files.map((f) => `- ${f}`);
  return `${lines.join("\n")}\n`;
}

function parseOrderDocBlock(body: string): string {
  const trimmed = body.trim();
  if (!trimmed || trimmed === "（空）") return "";
  return trimmed;
}

function serializeOrderDoc(doc: string | undefined): string {
  const text = (doc ?? "").trim();
  return text ? `${text}\n` : "（空）\n";
}

function parseOrderImagesBlock(body: string): string[] {
  const trimmed = body.trim();
  if (!trimmed || trimmed === "（无）") return [];
  const refs: string[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const imgM = /!\[[^\]]*\]\(([^)]+)\)/.exec(t);
    if (imgM?.[1]?.trim()) {
      refs.push(imgM[1]!.trim());
      continue;
    }
    const listM = /^[-*]\s+(`?)(.+?)\1\s*$/.exec(t);
    if (listM?.[2]?.trim()) {
      const ref = listM[2]!.trim();
      if (ref.startsWith("disk:") || ref.startsWith("data:")) {
        refs.push(ref);
      }
    }
  }
  return refs;
}

function serializeOrderImages(refs: string[] | undefined): string {
  const list = (refs ?? []).filter((r) => typeof r === "string" && r.length > 0);
  if (!list.length) return "（无）\n";
  return `${list.map((r) => `- \`${escapeMdCell(r)}\``).join("\n")}\n`;
}

function projectFromMdSection(
  title: string,
  body: string,
): WorkProjectItem {
  const name = title.replace(/^项目[：:]\s*/, "").trim() || "未命名项目";
  const item = emptyProjectItem(name);
  const metaRe = /^\*\*([^*]+)\*\*[：:]\s*`?([^`\n]*)`?\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(body)) !== null) {
    const key = m[1]!.trim();
    const val = m[2]!.trim();
    if (key === "完成") {
      item.ProjectCompleted = parseBool(val, false);
    } else if (key === "装配体") {
      item.ProjectAssemblyPath = val;
    } else if (key === "项目磁盘") {
      if (val) item.projectDiskPath = val;
    }
  }
  for (const cat of CATEGORIES) {
    const re = new RegExp(
      `####\\s+${cat.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\n([\\s\\S]*?)(?=\\n####\\s+|\\n###\\s+|$)`,
      "m",
    );
    const block = re.exec(body);
    if (!block) continue;
    const blockBody = block[1]!;
    const pathM = /\*\*地址\*\*[：:]\s*`?([^`\n]*)`?/.exec(blockBody);
    const followM = /\*\*跟进\*\*[：:]\s*\n?([\s\S]*?)(?=\n\*\*|$)/.exec(blockBody);
    if (pathM) {
      (item as unknown as Record<string, string>)[cat.pathFields.path as string] =
        pathM[1]!.trim();
    }
    if (followM) {
      (item as unknown as Record<string, string>)[cat.pathFields.followUp as string] =
        followM[1]!.trim();
    }
  }
  return item;
}

function parseOrdersFromMarkdown(text: string): WorkflowOrder[] {
  const orders: WorkflowOrder[] = [];
  const orderRe =
    /###\s+订单[：:]\s*([^\n]+)\n([\s\S]*?)(?=\n###\s+订单[：:]|$)/g;
  let om: RegExpExecArray | null;
  while ((om = orderRe.exec(text)) !== null) {
    const orderName = om[1]!.trim() || "订单";
    const body = om[2]!;
    let id = "";
    let orderDiskPath: string | undefined;
    const idM = /^\*\*id\*\*[：:]\s*`?([^`\n]+)`?/m.exec(body);
    if (idM) id = idM[1]!.trim();
    const diskM = /^\*\*磁盘目录\*\*[：:]\s*`?([^`\n]*)`?/m.exec(body);
    if (diskM?.[1]?.trim()) orderDiskPath = diskM[1]!.trim();

    const docRe = /####\s+订单文档\s*\n([\s\S]*?)(?=\n####\s+|\n###\s+|$)/;
    const docBlock = docRe.exec(body);
    const orderDoc = docBlock ? parseOrderDocBlock(docBlock[1]!) : "";

    const imgRe = /####\s+参考图\s*\n([\s\S]*?)(?=\n####\s+|\n###\s+|$)/;
    const imgBlock = imgRe.exec(body);
    const orderImages = imgBlock ? parseOrderImagesBlock(imgBlock[1]!) : [];

    const pfRe = /####\s+加工文件\s*\n([\s\S]*?)(?=\n####\s+|\n###\s+|$)/;
    const pfBlock = pfRe.exec(body);
    const processingFiles = pfBlock
      ? parseProcessingFilesBlock(pfBlock[1]!)
      : [];

    const projects: WorkProjectItem[] = [];
    const projRe = /####\s+项目[：:]\s*([^\n]+)\n([\s\S]*?)(?=\n####\s+项目[：:]|$)/g;
    let pm: RegExpExecArray | null;
    while ((pm = projRe.exec(body)) !== null) {
      projects.push(projectFromMdSection(pm[1]!, pm[2]!));
    }
    if (!projects.length) {
      projects.push(emptyProjectItem("当前装配体"));
    }
    orders.push(
      coerceWorkflowOrder({
        id: id || undefined,
        orderName,
        orderDiskPath,
        processingFiles,
        orderDoc,
        orderImages,
        projects,
      }),
    );
  }
  return orders;
}

/** 将远程/磁盘 Markdown 解析为流程载荷；兼容旧版 JSON 文本 */
export function parseWorkflowMarkdownOrJson(raw: string): WorkflowMdPayload | null {
  const text = raw.trim();
  if (!text) return null;
  if (text.startsWith("{")) {
    try {
      const payload = JSON.parse(text) as WorkflowMdPayload | WorkflowMdPayloadV1;
      if (payload.version === 2 && Array.isArray((payload as WorkflowMdPayload).orders)) {
        const p = payload as WorkflowMdPayload;
        return {
          version: 2,
          updatedAt: Number(p.updatedAt) || Date.now(),
          selectedOrderIndex: Number(p.selectedOrderIndex) || 0,
          selectedProjectIndex: Number(p.selectedProjectIndex) || 0,
          addressReadMode: Boolean(p.addressReadMode),
          orderRootDir:
            typeof p.orderRootDir === "string" && p.orderRootDir.trim()
              ? p.orderRootDir.trim()
              : DEFAULT_ORDER_ROOT_DIR,
          prefillAssemblyOnNewProject: p.prefillAssemblyOnNewProject !== false,
          orders: p.orders.map((o) => coerceWorkflowOrder(o as Partial<WorkflowOrder>)),
        };
      }
      if (payload.version === 1 && Array.isArray((payload as WorkflowMdPayloadV1).projects)) {
        const v1 = payload as WorkflowMdPayloadV1;
        const migrated = migrateLegacyProjectsToOrders(
          v1.projects as Partial<WorkProjectItem>[],
          v1.selectedIndex ?? 0,
        );
        return {
          version: 2,
          updatedAt: Number(v1.updatedAt) || Date.now(),
          selectedOrderIndex: migrated.selectedOrderIndex,
          selectedProjectIndex: migrated.selectedProjectIndex,
          addressReadMode: Boolean(v1.addressReadMode),
          orderRootDir: DEFAULT_ORDER_ROOT_DIR,
          prefillAssemblyOnNewProject: true,
          orders: migrated.orders,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  const metaSection = /^#\s+流程管理\s*\n+([\s\S]*?)(?=\n---|\n##\s+订单列表|$)/m.exec(text);
  const metaLines = metaSection?.[1]?.split("\n") ?? [];
  const meta = parseMetaTable(metaLines);

  const orders = parseOrdersFromMarkdown(text);
  if (!orders.length) return null;

  return {
    version: 2,
    updatedAt: Number(meta.updatedAt) || Date.now(),
    selectedOrderIndex: Number(meta.selectedOrderIndex) || 0,
    selectedProjectIndex: Number(meta.selectedProjectIndex) || 0,
    addressReadMode: parseBool(meta.addressReadMode, false),
    orderRootDir:
      meta.orderRootDir?.trim() || DEFAULT_ORDER_ROOT_DIR,
    prefillAssemblyOnNewProject: parseBool(meta.prefillAssemblyOnNewProject, true),
    orders,
  };
}

export function serializeWorkflowMarkdown(payload: WorkflowMdPayload): string {
  const lines: string[] = [
    "# 流程管理",
    "",
    "| 键 | 值 |",
    "| --- | --- |",
    `| version | ${payload.version} |`,
    `| updatedAt | ${payload.updatedAt} |`,
    `| selectedOrderIndex | ${payload.selectedOrderIndex} |`,
    `| selectedProjectIndex | ${payload.selectedProjectIndex} |`,
    `| addressReadMode | ${payload.addressReadMode} |`,
    `| orderRootDir | ${escapeMdCell(payload.orderRootDir)} |`,
    `| prefillAssemblyOnNewProject | ${payload.prefillAssemblyOnNewProject} |`,
    "",
    "---",
    "",
    "## 订单列表",
    "",
  ];

  for (const order of payload.orders) {
    lines.push(`### 订单：${order.orderName || "订单"}`);
    lines.push("");
    lines.push(`**id:** \`${order.id}\``);
    if (order.orderDiskPath?.trim()) {
      lines.push(`**磁盘目录:** \`${order.orderDiskPath.trim()}\``);
    }
    lines.push("");
    lines.push("#### 订单文档");
    lines.push("");
    lines.push(serializeOrderDoc(order.orderDoc));
    lines.push("#### 参考图");
    lines.push("");
    lines.push(serializeOrderImages(order.orderImages));
    lines.push("#### 加工文件");
    lines.push("");
    lines.push(serializeProcessingFiles(order.processingFiles ?? []));
    for (const proj of order.projects) {
      lines.push(`#### 项目：${proj.ProjectName || "未命名项目"}`);
      lines.push("");
      lines.push(`**完成:** ${proj.ProjectCompleted ? "是" : "否"}`);
      if ((proj.ProjectAssemblyPath ?? "").trim()) {
        lines.push(`**装配体:** \`${proj.ProjectAssemblyPath.trim()}\``);
      }
      if (proj.projectDiskPath?.trim()) {
        lines.push(`**项目磁盘:** \`${proj.projectDiskPath.trim()}\``);
      }
      lines.push("");
      for (const cat of CATEGORIES) {
        const pathVal = String(proj[cat.pathFields.path] ?? "");
        const followVal = String(proj[cat.pathFields.followUp] ?? "");
        lines.push(`#### ${cat.title}`);
        lines.push("");
        lines.push(`**地址:** ${pathVal ? `\`${escapeMdCell(pathVal)}\`` : "（空）"}`);
        lines.push(`**跟进:**`);
        lines.push(followVal ? followVal : "（空）");
        lines.push("");
      }
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

/** 单订单文件夹内的 workflow.md（不含全局 meta） */
export function serializeSingleOrderMarkdown(order: WorkflowOrder): string {
  return serializeWorkflowMarkdown({
    version: 2,
    updatedAt: Date.now(),
    selectedOrderIndex: 0,
    selectedProjectIndex: 0,
    addressReadMode: false,
    orderRootDir: DEFAULT_ORDER_ROOT_DIR,
    prefillAssemblyOnNewProject: true,
    orders: [order],
  });
}

/** 单订单流程数据 Markdown（不含订单文档与参考图，供流程编辑区使用） */
export function serializeOrderFlowMarkdown(order: WorkflowOrder): string {
  const lines: string[] = [
    "# 流程管理",
    "",
    "| 键 | 值 |",
    "| --- | --- |",
    `| version | 2 |`,
    `| updatedAt | ${Date.now()} |`,
    "",
    "---",
    "",
    "## 订单列表",
    "",
    `### 订单：${order.orderName || "订单"}`,
    "",
    `**id:** \`${order.id}\``,
  ];
  if (order.orderDiskPath?.trim()) {
    lines.push(`**磁盘目录:** \`${order.orderDiskPath.trim()}\``);
  }
  lines.push("");
  lines.push("#### 加工文件");
  lines.push("");
  lines.push(serializeProcessingFiles(order.processingFiles ?? []));
  for (const proj of order.projects) {
    lines.push(`#### 项目：${proj.ProjectName || "未命名项目"}`);
    lines.push("");
    lines.push(`**完成:** ${proj.ProjectCompleted ? "是" : "否"}`);
    if ((proj.ProjectAssemblyPath ?? "").trim()) {
      lines.push(`**装配体:** \`${proj.ProjectAssemblyPath.trim()}\``);
    }
    if (proj.projectDiskPath?.trim()) {
      lines.push(`**项目磁盘:** \`${proj.projectDiskPath.trim()}\``);
    }
    lines.push("");
    for (const cat of CATEGORIES) {
      const pathVal = String(proj[cat.pathFields.path] ?? "");
      const followVal = String(proj[cat.pathFields.followUp] ?? "");
      lines.push(`#### ${cat.title}`);
      lines.push("");
      lines.push(`**地址:** ${pathVal ? `\`${escapeMdCell(pathVal)}\`` : "（空）"}`);
      lines.push(`**跟进:**`);
      lines.push(followVal ? followVal : "（空）");
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** 解析单订单 Markdown（编辑区内容） */
export function parseSingleOrderMarkdown(text: string): WorkflowOrder | null {
  const payload = parseWorkflowMarkdownOrJson(text);
  if (!payload?.orders?.length) return null;
  return payload.orders[0] ?? null;
}

/** 将编辑区 Markdown 合并回完整载荷中的指定订单；保留 id、orderDoc 与 orderImages */
export function mergeOrderAtIndex(
  payload: WorkflowMdPayload,
  orderIndex: number,
  orderMdText: string,
): WorkflowMdPayload | null {
  const parsed = parseSingleOrderMarkdown(orderMdText);
  if (!parsed || !payload.orders.length) return null;
  const idx = Math.max(0, Math.min(orderIndex, payload.orders.length - 1));
  const existing = payload.orders[idx]!;
  const merged = coerceWorkflowOrder({
    ...parsed,
    id: existing.id,
    orderDoc: existing.orderDoc,
    orderImages: existing.orderImages,
  });
  const nextOrders = [...payload.orders];
  nextOrders[idx] = merged;
  return {
    ...payload,
    updatedAt: Date.now(),
    orders: nextOrders,
  };
}

/** 将流程编辑区 Markdown 合并回载荷（不覆盖订单文档与参考图） */
export function mergeOrderFlowAtIndex(
  payload: WorkflowMdPayload,
  orderIndex: number,
  flowMdText: string,
): WorkflowMdPayload | null {
  return mergeOrderAtIndex(payload, orderIndex, flowMdText);
}

export function parseProcessingFilesText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export function processingFilesToText(files: string[] | undefined): string {
  return (files ?? []).join("\n");
}

export function defaultWorkflowMarkdown(): string {
  return serializeWorkflowMarkdown({
    version: 2,
    updatedAt: Date.now(),
    selectedOrderIndex: 0,
    selectedProjectIndex: 0,
    addressReadMode: false,
    orderRootDir: DEFAULT_ORDER_ROOT_DIR,
    prefillAssemblyOnNewProject: true,
    orders: [emptyWorkflowOrder("默认订单")],
  });
}

/** 将 SW 刷新结果合并进当前 Markdown 载荷（保留项目名） */
export function mergeSwProjectIntoPayload(
  payload: WorkflowMdPayload,
  merged: WorkProjectItem,
): WorkflowMdPayload {
  const oi = Math.max(
    0,
    Math.min(payload.selectedOrderIndex, payload.orders.length - 1),
  );
  const order = payload.orders[oi];
  if (!order) return payload;
  const pi = Math.max(
    0,
    Math.min(payload.selectedProjectIndex, order.projects.length - 1),
  );
  const prev = order.projects[pi];
  const prevName = (prev?.ProjectName ?? "").trim();
  const nextProj = prevName ? { ...merged, ProjectName: prevName } : merged;
  const nextProjects = [...order.projects];
  if (!nextProjects.length) {
    nextProjects.push(nextProj);
  } else {
    nextProjects[pi] = nextProj;
  }
  const nextOrders = [...payload.orders];
  nextOrders[oi] = { ...order, projects: nextProjects };
  return {
    ...payload,
    updatedAt: Date.now(),
    orders: nextOrders,
  };
}
