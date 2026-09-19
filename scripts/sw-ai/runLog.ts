import fs from "node:fs";
import path from "node:path";

/**
 * AI 工作流程调用日志：ZCode 每次经 pipeRequest 调 SolidWorks 命令桥（执行工作流程的 tool 步骤）
 * 都自动落一条 JSONL 到 <my_data>/ai_workflow_runs/calls.jsonl；响应里的截图/预览图先存成
 * images/ 下的 PNG，日志只记路径，页面（Electron「AI 工作流程」页·调用日志）负责读出并显示。
 * 另有 logWorkflowEvent 供流程开始/AI 核对/结束等非 tool 事件打点。
 */

/**
 * my_data 数据根目录：每台电脑自设，不进 git。
 * 优先 SW_DATA_DIR（与 C# 插件 DataPaths、server/*.mjs 同一变量），回退旧名 MY_DATA_DIR，
 * 都没有时用仓库默认 E:/my_data。设值用用户级环境变量（setx SW_DATA_DIR C:\my_data）。
 */
export function getMyDataRoot(): string {
  const fromEnv = (process.env.SW_DATA_DIR ?? "").trim() || (process.env.MY_DATA_DIR ?? "").trim();
  return fromEnv || "E:/my_data";
}

/** 调用日志目录（与配合面视觉历史 <my_data>/mate_face_visuals 同层） */
export function getRunLogDirectory(): string {
  return path.join(getMyDataRoot(), "ai_workflow_runs");
}

const MAX_LOG_BYTES = 8 * 1024 * 1024;
const KEEP_ROTATED = 4;
const MAX_IMAGES_PER_ENTRY = 12;

export type RunLogImage = { name?: string; path: string };

export type WorkflowCallEntry = {
  kind: "call";
  ts: number;
  action: string;
  keyword?: string;
  /** `_wf.num` 标注：属于哪个编号工作流程 */
  wfNum?: number;
  /** `_wf.step` 标注：流程里的步骤 id（如 st-visualize） */
  wfStep?: string;
  wfNote?: string;
  success: boolean;
  message?: string;
  durationMs: number;
  images: RunLogImage[];
  /** 请求参数 JSON（去掉 _wf），截断保存 */
  args?: string;
  /** 响应中值得回显的轻量字段 */
  result?: Record<string, unknown>;
};

export type WorkflowEventEntry = {
  kind: "event";
  ts: number;
  event: "start" | "ai" | "end" | "note";
  wfNum?: number;
  wfStep?: string;
  /** AI 核对结论（event="ai" 时） */
  pass?: boolean;
  note?: string;
  images?: RunLogImage[];
};

export type RunLogEntry = WorkflowCallEntry | WorkflowEventEntry;

/** pipeRequest 参数里的 `_wf` 标注（插件收不到，仅供调用日志归档） */
export type WfAnnotation = {
  /** 编号工作流程（如 6） */
  num?: number;
  /** 步骤 id（手册里的 step id，如 st-visualize） */
  step?: string;
  /** 备注：本次这步的意图/上下文（如用户指令摘录） */
  note?: string;
  /** 额外入档的本地图片路径（如四宫格对照渲染 PNG） */
  images?: string[];
};

function callsFile(): string {
  return path.join(getRunLogDirectory(), "calls.jsonl");
}

function trunc(value: string, max: number): string {
  const s = value ?? "";
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function sanitizeName(value: string): string {
  return value.replace(/[^\w\u4e00-\u9fa5.-]+/g, "_").slice(0, 60) || "img";
}

function pruneRotated(dir: string): void {
  try {
    const rotated = fs
      .readdirSync(dir)
      .filter((f) => /^calls-\d{8}-\d{6}\.jsonl$/.test(f))
      .sort();
    while (rotated.length > KEEP_ROTATED) {
      const oldest = rotated.shift();
      if (oldest) fs.unlinkSync(path.join(dir, oldest));
    }
  } catch {
    // 清理失败不影响写入
  }
}

function rotateIfNeeded(file: string): void {
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_LOG_BYTES) {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
      fs.renameSync(file, path.join(path.dirname(file), `calls-${stamp}.jsonl`));
      pruneRotated(path.dirname(file));
    }
  } catch {
    // 轮转失败不影响写入
  }
}

function appendEntry(entry: RunLogEntry): void {
  const dir = getRunLogDirectory();
  fs.mkdirSync(dir, { recursive: true });
  const file = callsFile();
  rotateIfNeeded(file);
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, "utf8");
}

/** data:image PNG 存成 images/ 下文件；已是存在的磁盘路径则原样入档。失败返回 null。 */
export function saveRunImage(action: string, name: string, value: unknown, seq = 0): RunLogImage | null {
  try {
    if (typeof value !== "string" || !value) return null;
    if (value.startsWith("data:image/")) {
      const comma = value.indexOf(",");
      const b64 = comma >= 0 ? value.slice(comma + 1) : "";
      if (!b64) return null;
      const dir = path.join(getRunLogDirectory(), "images");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(
        dir,
        `${Date.now()}${seq ? `-${seq}` : ""}-${sanitizeName(action)}-${sanitizeName(name)}.png`,
      );
      fs.writeFileSync(file, Buffer.from(b64, "base64"));
      return { name: name || undefined, path: file };
    }
    if (fs.existsSync(value)) return { name: name || undefined, path: value };
    return null;
  } catch {
    return null;
  }
}

/** 从桥响应提取生成的图片（screenshotPath / screenshotDataUrl / 配合面预览），内联 base64 落盘 */
function collectImagesFromResponse(action: string, resp: Record<string, unknown>): RunLogImage[] {
  const out: RunLogImage[] = [];
  const seen = new Set<string>();
  const push = (name: string, value: unknown) => {
    if (out.length >= MAX_IMAGES_PER_ENTRY) return;
    const img = saveRunImage(action, name, value, out.length + 1);
    if (img && !seen.has(img.path)) {
      seen.add(img.path);
      out.push(img);
    }
  };
  if (typeof resp.screenshotPath === "string" && resp.screenshotPath) {
    push("screenshot", resp.screenshotPath);
  } else if (typeof resp.screenshotDataUrl === "string" && resp.screenshotDataUrl) {
    // screenshotPath 与 screenshotDataUrl 常是同一张图，有路径就不重复收 dataUrl
    push("screenshot", resp.screenshotDataUrl);
  }
  const previews = resp.mateFaceVisualPreviews;
  if (Array.isArray(previews)) {
    for (const p of previews) {
      const row = p as { mateName?: unknown; screenshotDataUrl?: unknown } | null;
      push(String(row?.mateName ?? "preview"), row?.screenshotDataUrl);
    }
  }
  const partPngs = resp.mateFaceVisualPartPngs;
  if (Array.isArray(partPngs)) {
    for (const p of partPngs) {
      const row = p as { componentName?: unknown; previewPng?: unknown } | null;
      push(String(row?.componentName ?? "part"), row?.previewPng);
    }
  }
  return out;
}

const RESULT_FIELDS = [
  "mateFaceVisualHistoryId",
  "copyPlanId",
  "insertedComponentName",
  "needsConfirmation",
  "screenshotPath",
  "assemblyPlanLines",
] as const;

function collectResultFields(resp: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const key of RESULT_FIELDS) {
    if (resp[key] !== undefined) out[key] = resp[key];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** pipeRequest 调用完成后的自动归档（含失败），日志失败不影响调用本身 */
export function logWorkflowCall(
  body: Record<string, unknown>,
  resp: Record<string, unknown>,
  durationMs: number,
  ann: WfAnnotation = {},
): void {
  try {
    const action = String(body.action ?? "");
    const rest: Record<string, unknown> = { ...body };
    delete rest._wf;
    let args: string | undefined;
    try {
      args = trunc(JSON.stringify(rest), 2000);
    } catch {
      args = undefined;
    }
    const entry: WorkflowCallEntry = {
      kind: "call",
      ts: Date.now(),
      action,
      keyword: typeof body.keyword === "string" ? trunc(body.keyword, 120) : undefined,
      wfNum: typeof ann.num === "number" ? ann.num : undefined,
      wfStep: typeof ann.step === "string" ? ann.step : undefined,
      wfNote: typeof ann.note === "string" ? trunc(ann.note, 300) : undefined,
      success: resp.success === true,
      message: trunc(String(resp.message ?? ""), 500),
      durationMs,
      images: collectImagesFromResponse(action, resp),
      args,
      result: collectResultFields(resp),
    };
    appendEntry(entry);
  } catch {
    // 日志失败不影响调用
  }
}

/** 非 tool 事件打点：流程开始 / AI 核对结论 / 结束摘要 / 备注，供页面调用日志展示 */
export function logWorkflowEvent(ev: {
  event: "start" | "ai" | "end" | "note";
  num?: number;
  step?: string;
  pass?: boolean;
  note?: string;
  images?: string[];
}): void {
  try {
    const entry: WorkflowEventEntry = {
      kind: "event",
      ts: Date.now(),
      event: ev.event,
      wfNum: typeof ev.num === "number" ? ev.num : undefined,
      wfStep: ev.step,
      pass: ev.pass,
      note: trunc(ev.note ?? "", 800),
      images: (ev.images ?? [])
        .slice(0, MAX_IMAGES_PER_ENTRY)
        .map((p, i) => saveRunImage("event", ev.step || "img", p, i + 1))
        .filter((img): img is RunLogImage => img !== null),
    };
    appendEntry(entry);
  } catch {
    // 日志失败不影响调用
  }
}
