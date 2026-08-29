import { useCallback, useEffect, useMemo, useState } from "react";
import type { SwCommandBridgePayload, SwCommandBridgeResult, SwMcpToolInfo } from "./electronApiTypes";
import { getElectronApi } from "./electronApi";
import { isSwBridgeAvailable, swBridgeRequest, swListTools } from "./swMcpClient";
import { getChatApiUrl } from "./chatProxyUrl";

/**
 * AI 工作流程 = harness 的 skill 列表。
 * 一条「流程（skill）」= 什么情况下使用（触发场景）+ 一串可解耦的节点（tool / AI）。
 * 页面用气泡 + 指向箭头把流程画出来：每个节点显示输入、说明、输出给谁、下一步是 tool 还是 AI。
 * 运行时按顺序真实调用（tool 走 SolidWorks 命令桥，AI 节点走 .harness-ai 队列由本机 ZCode 裁决）。
 */

const HARNESS_AI_ROOT = "E:/code/code/my_typescript/.harness-ai";
const HARNESS_AI_TIMEOUT_MS = 300_000;
const STORAGE_KEY = "ai-workflow-skills-v2";

type AiTarget = "harness" | "chat-proxy";

type SkillStep =
  | {
      kind: "tool";
      id: string;
      tool: string;
      label: string;
      argsJson: string;
      /** 该 tool 会输出的关键字段（逗号分隔），用于箭头标注与 {{字段}} 提示 */
      outputs: string;
    }
  | {
      kind: "ai";
      id: string;
      label: string;
      prompt: string;
      aiTarget: AiTarget;
      usesScreenshot: boolean;
    };

type Skill = {
  id: string;
  name: string;
  trigger: string;
  steps: SkillStep[];
  createdAt: number;
  updatedAt: number;
};

type StepRun = {
  stepId: string;
  status: "pending" | "running" | "ok" | "fail" | "skipped";
  output: string;
};

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const SEED_SKILLS: Skill[] = [
  {
    id: "skill-mate-visual",
    name: "配合面采样核对",
    trigger: "想知道某零件上有哪些配合面、配合位置是否正确时（如核对链条与滚筒的配合）",
    steps: [
      {
        kind: "tool",
        id: "st-visualize",
        tool: "visualize_mate_faces",
        label: "采样配合实体并生成面片/GLB 预览（不改 SW 颜色）",
        argsJson: '{\n  "keyword": "11齿26节-22"\n}',
        outputs: "mateFaceVisualHistoryId, screenshotDataUrl",
      },
      {
        kind: "tool",
        id: "st-read",
        tool: "read_mate_face_visual",
        label: "读取上一步存下的采样历史，回看拟用面",
        argsJson: '{\n  "argument": "{{mateFaceVisualHistoryId}}"\n}',
        outputs: "message",
      },
    ],
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "skill-copy-ai-confirm",
    name: "链条邻格复制（预览→AI 确认→装配）",
    trigger: "把已配合的短链条复制安装到相邻同型号滚筒；装配前由 AI 核对拟安装面，防止装到同一层",
    steps: [
      {
        kind: "tool",
        id: "st-preview",
        tool: "copy_mated_component_adjacent",
        label: "解析装配计划并高亮「拟安装面」（不装配）",
        argsJson: '{\n  "keyword": "11齿26节-22"\n}',
        outputs: "copyPlanId, screenshotDataUrl",
      },
      {
        kind: "ai",
        id: "st-judge",
        label: "AI 核对拟安装面（harness）",
        prompt:
          "用户指令：{{instruction}}\n\n装配计划：{{_context}}\n\n附图高亮面即本次装配将使用的面。请核对是否符合指令（特别注意双塔滚筒的层位，要求错层时不得与源链同层）。只输出 JSON：{\"pass\": true|false, \"reason\": \"理由\"}",
        aiTarget: "harness",
        usesScreenshot: true,
      },
      {
        kind: "tool",
        id: "st-confirm",
        tool: "copy_mated_component_adjacent",
        label: "AI 确认通过后，携带 copyPlanId 执行装配",
        argsJson: '{\n  "keyword": "11齿26节-22",\n  "copyPlanId": "{{copyPlanId}}"\n}',
        outputs: "insertedComponentName, message",
      },
    ],
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "skill-stagger",
    name: "链条错层修正",
    trigger: "链条已经装到了与另一条相同的层（如右侧链条与左侧同层），需要沿滚筒轴错开到下层链轮",
    steps: [
      {
        kind: "tool",
        id: "st-stagger",
        tool: "stagger_chain_to_lower_sprocket",
        label: "将链条错开到双塔滚筒下层链轮并重建配合",
        argsJson: '{\n  "keyword": "11齿26节-22"\n}',
        outputs: "message",
      },
    ],
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "skill-open-asm",
    name: "打开装配体",
    trigger: "命令桥提示「请先打开装配体」，或需要切换到指定装配体时",
    steps: [
      {
        kind: "tool",
        id: "st-open",
        tool: "open_document",
        label: "打开并激活指定装配体",
        argsJson:
          '{\n  "documentPath": "E:/工作/测试/配合链条测试/配合链条测试/拍齐顶升MD25-GTX-PQDSW800XL1500X750.SLDASM"\n}',
        outputs: "message",
      },
    ],
    createdAt: 0,
    updatedAt: 0,
  },
];

function loadSkills(): Skill[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { skills?: Skill[] };
      if (Array.isArray(parsed.skills) && parsed.skills.length > 0) return parsed.skills;
    }
  } catch {
    // 重置
  }
  const now = Date.now();
  const seeded = SEED_SKILLS.map((s) => ({ ...s, createdAt: now, updatedAt: now }));
  persistSkills(seeded);
  return seeded;
}

function persistSkills(skills: Skill[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ skills }));
  } catch {
    // 忽略
  }
}

function substitute(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => vars[name] ?? whole);
}

function collectVarsFromResult(res: SwCommandBridgeResult, vars: Record<string, string>): void {
  for (const [key, value] of Object.entries(res)) {
    if (value == null) continue;
    const t = typeof value;
    if (t === "string") vars[key] = value as string;
    else if (t === "number" || t === "boolean") vars[key] = String(value);
  }
}

function extractJsonVerdict(reply: string): { pass: boolean; reason: string } {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const obj = JSON.parse(reply.slice(start, end + 1)) as { pass?: unknown; decision?: unknown; reason?: unknown };
      const pass =
        obj.pass === true || obj.pass === "true" || obj.pass === 1 || obj.decision === "confirm" || obj.decision === "pass";
      const reason = typeof obj.reason === "string" ? obj.reason : reply.trim().slice(0, 200);
      return { pass, reason };
    } catch {
      // 兜底
    }
  }
  const lowered = reply.toLowerCase();
  const pass = /\bpass\b|通过|确认无误|符合/.test(lowered) && !/不通过|pass["']?\s*[:：]\s*false/.test(lowered);
  return { pass, reason: reply.trim().slice(0, 200) };
}

async function pollHarnessVerdict(reqId: string): Promise<{ pass: boolean; reason: string; reply: string }> {
  const api = getElectronApi();
  if (!api?.pathExists || !api.readTextFile) throw new Error("harness AI 需要 Electron 文件 API");
  const respPath = `${HARNESS_AI_ROOT}/responses/resp-${reqId}.json`;
  const deadline = Date.now() + HARNESS_AI_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    if (await api.pathExists(respPath)) {
      const raw = await api.readTextFile(respPath);
      const obj = JSON.parse(raw) as { pass?: unknown; reason?: unknown; reply?: unknown };
      return {
        pass: obj.pass === true,
        reason: typeof obj.reason === "string" ? obj.reason : "",
        reply: typeof obj.reply === "string" ? obj.reply : raw.slice(0, 800),
      };
    }
  }
  throw new Error(`harness AI 超时（${Math.round(HARNESS_AI_TIMEOUT_MS / 1000)}s）：请在 ZCode 会话里说「处理审查请求」`);
}

/** 某步骤的输出字段中，被后续步骤 {{引用}} 或被 AI 节点附图使用的那些（画在箭头上） */
function fieldsFlowingToLater(steps: SkillStep[], index: number): string[] {
  const step = steps[index];
  if (step.kind !== "tool") return [];
  const outputs = step.outputs
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const later = steps.slice(index + 1);
  const laterText = later.map((s) => (s.kind === "tool" ? s.argsJson : s.prompt)).join("\n");
  const usedByAiScreenshot = later.some((s) => s.kind === "ai" && s.usesScreenshot);
  return outputs.filter(
    (field) => laterText.includes(`{{${field}}}`) || (usedByAiScreenshot && field === "screenshotDataUrl"),
  );
}

function oneLine(json: string, max = 110): string {
  const flat = json.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

type CatalogEntry = { name: string; description: string; source: "agent" | "bridge" };

export default function AiWorkflowPage() {
  const [skills, setSkills] = useState<Skill[]>(() => loadSkills());
  const [selectedId, setSelectedId] = useState<string>(() => loadSkills()[0]?.id ?? "");
  const [runs, setRuns] = useState<Record<string, StepRun[]>>({});
  const [running, setRunning] = useState(false);
  const [runSummary, setRunSummary] = useState<{ ok: boolean; text: string } | null>(null);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [catalogFilter, setCatalogFilter] = useState("");

  const selected = useMemo(
    () => skills.find((skill) => skill.id === selectedId) ?? skills[0] ?? null,
    [skills, selectedId],
  );

  useEffect(() => {
    persistSkills(skills);
  }, [skills]);

  // 工具目录：原 AI 窗口 ReAct 工具 + SolidWorks 桥工具
  useEffect(() => {
    const load = async () => {
      const entries: CatalogEntry[] = [];
      try {
        const origin = getChatApiUrl().replace(/\/api\/chat$/, "");
        const res = await fetch(`${origin}/api/agent-tools`);
        const data = (await res.json()) as { tools?: Array<{ name?: unknown; description?: unknown }> };
        for (const tool of data.tools ?? []) {
          if (typeof tool.name === "string" && tool.name) {
            entries.push({
              name: tool.name,
              description: typeof tool.description === "string" ? tool.description : "",
              source: "agent",
            });
          }
        }
      } catch {
        // chat-proxy 未启动时跳过
      }
      if (isSwBridgeAvailable()) {
        try {
          const tools: SwMcpToolInfo[] = await swListTools();
          for (const tool of tools) {
            entries.push({ name: tool.name, description: tool.description ?? "", source: "bridge" });
          }
        } catch {
          // 插件未连接时跳过
        }
      }
      setCatalog(entries);
    };
    void load();
  }, []);

  const patchSelected = useCallback(
    (patch: Partial<Skill>) => {
      setSkills((prev) =>
        prev.map((skill) => (skill.id === selected?.id ? { ...skill, ...patch, updatedAt: Date.now() } : skill)),
      );
    },
    [selected?.id],
  );

  const patchStep = useCallback(
    (stepId: string, patch: Partial<SkillStep>) => {
      setSkills((prev) =>
        prev.map((skill) =>
          skill.id === selected?.id
            ? {
                ...skill,
                updatedAt: Date.now(),
                steps: skill.steps.map((step) => (step.id === stepId ? ({ ...step, ...patch } as SkillStep) : step)),
              }
            : skill,
        ),
      );
    },
    [selected?.id],
  );

  const createSkill = useCallback(() => {
    const now = Date.now();
    const skill: Skill = {
      id: newId(),
      name: `新流程 ${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`,
      trigger: "",
      steps: [],
      createdAt: now,
      updatedAt: now,
    };
    setSkills((prev) => [...prev, skill]);
    setSelectedId(skill.id);
    setRunSummary(null);
  }, []);

  const deleteSkill = useCallback((id: string) => {
    setSkills((prev) => prev.filter((skill) => skill.id !== id));
    setSelectedId((prev) => (prev === id ? "" : prev));
  }, []);

  const addStep = useCallback(
    (kind: "tool" | "ai") => {
      if (!selected) return;
      const step: SkillStep =
        kind === "tool"
          ? {
              kind: "tool",
              id: newId(),
              tool: "visualize_mate_faces",
              label: "这一步做什么",
              argsJson: '{\n  "keyword": "11齿26节-22"\n}',
              outputs: "",
            }
          : {
              kind: "ai",
              id: newId(),
              label: "AI 审查（harness）",
              prompt: "请核对以上工具输出是否符合预期。只输出 JSON：{\"pass\": true|false, \"reason\": \"理由\"}",
              aiTarget: "harness",
              usesScreenshot: true,
            };
      patchSelected({ steps: [...selected.steps, step] });
    },
    [selected, patchSelected],
  );

  const addBridgeToolAsStep = useCallback(
    (entry: CatalogEntry) => {
      if (!selected) return;
      patchSelected({
        steps: [
          ...selected.steps,
          {
            kind: "tool",
            id: newId(),
            tool: entry.name,
            label: entry.description.slice(0, 40) || entry.name,
            argsJson: "{}",
            outputs: "",
          },
        ],
      });
    },
    [selected, patchSelected],
  );

  const removeStep = useCallback(
    (stepId: string) => {
      if (!selected) return;
      patchSelected({ steps: selected.steps.filter((step) => step.id !== stepId) });
    },
    [selected, patchSelected],
  );

  const runChain = useCallback(async () => {
    if (!selected || running) return;
    if (selected.steps.some((step) => step.kind === "tool") && !isSwBridgeAvailable()) {
      setRunSummary({ ok: false, text: "无 SolidWorks 桥：请启动 SolidWorks 并加载插件后再运行" });
      return;
    }
    setRunning(true);
    setRunSummary(null);
    let runList: StepRun[] = selected.steps.map((step) => ({
      stepId: step.id,
      status: "pending",
      output: "",
    }));
    setRuns((prev) => ({ ...prev, [selected.id]: runList }));
    const patchRun = (index: number, patch: Partial<StepRun>) => {
      runList = runList.map((run, i) => (i === index ? { ...run, ...patch } : run));
      setRuns((prev) => ({ ...prev, [selected.id]: runList }));
    };

    const vars: Record<string, string> = {};
    let aborted = false;
    let summary: { ok: boolean; text: string } = { ok: true, text: "流程执行完成" };

    try {
      for (let i = 0; i < selected.steps.length; i++) {
        const step = selected.steps[i];
        if (aborted) {
          patchRun(i, { status: "skipped", output: "前序步骤失败，已跳过" });
          continue;
        }
        patchRun(i, { status: "running" });

        if (step.kind === "tool") {
          try {
            const rawArgs = JSON.parse(substitute(step.argsJson || "{}", vars) || "{}") as Record<string, unknown>;
            const res: SwCommandBridgeResult = await swBridgeRequest(
              { action: step.tool, ...rawArgs } as SwCommandBridgePayload,
              { userInitiated: true },
            );
            collectVarsFromResult(res, vars);
            const brief = typeof res.message === "string" ? res.message : "";
            patchRun(i, {
              status: res.success === false ? "fail" : "ok",
              output: `输出: ${brief || "（无 message）"}\n${JSON.stringify(res).slice(0, 1000)}`,
            });
            if (res.success === false) {
              summary = { ok: false, text: `tool ${step.tool} 失败：${brief || "success=false"}` };
              aborted = true;
            }
          } catch (err) {
            patchRun(i, { status: "fail", output: err instanceof Error ? err.message : String(err) });
            summary = { ok: false, text: `tool ${step.tool} 异常：${err instanceof Error ? err.message : String(err)}` };
            aborted = true;
          }
          continue;
        }

        // AI 节点：把上下文（与可选截图）交给 AI 裁决
        const contextLines = Object.entries(vars)
          .filter(([key]) => !key.startsWith("_") && key !== "screenshotDataUrl")
          .map(([key, value]) => `${key}: ${value.length > 260 ? `${value.slice(0, 260)}…` : value}`);
        const promptText = substitute(step.prompt, vars);
        try {
          let verdict: { pass: boolean; reason: string; reply: string };
          if (step.aiTarget === "harness") {
            const api = getElectronApi();
            if (!api?.writeTextFile || !api.readTextFile || !api.pathExists || !api.writeBinaryFile) {
              throw new Error("harness AI 需要 Electron 文件 API");
            }
            const reqId = newId();
            let screenshotPath: string | null = null;
            if (
              step.usesScreenshot &&
              typeof vars.screenshotDataUrl === "string" &&
              vars.screenshotDataUrl.startsWith("data:image/")
            ) {
              const base64 = vars.screenshotDataUrl.slice(vars.screenshotDataUrl.indexOf(",") + 1);
              screenshotPath = `${HARNESS_AI_ROOT}/shots/${reqId}.png`;
              await api.writeBinaryFile(screenshotPath, base64);
            }
            await api.writeTextFile(
              `${HARNESS_AI_ROOT}/pending/req-${reqId}.json`,
              JSON.stringify(
                {
                  id: reqId,
                  createdAt: new Date().toISOString(),
                  workflowName: selected.name,
                  stepLabel: step.label,
                  instruction: vars.instruction ?? "",
                  prompt: promptText,
                  contextVars: Object.fromEntries(contextLines.map((line) => line.split(": ", 2) as [string, string])),
                  screenshotPath,
                },
                null,
                2,
              ),
            );
            verdict = await pollHarnessVerdict(reqId);
          } else {
            const content: Array<
              | { type: "text"; text: string }
              | { type: "image_url"; image_url: { url: string } }
            > = [
              {
                type: "text",
                text: `${promptText}\n\n【此前步骤的输出字段】\n${contextLines.join("\n") || "（无）"}`,
              },
            ];
            if (step.usesScreenshot && vars.screenshotDataUrl) {
              content.push({ type: "image_url", image_url: { url: vars.screenshotDataUrl } });
            }
            const res = await fetch(getChatApiUrl(), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                messages: [
                  {
                    role: "system",
                    content:
                      "你是 AI 工作流程中的审查节点。最终只输出一个 JSON 对象：{\"pass\": true|false, \"reason\": \"一句话理由\"}。",
                  },
                  { role: "user", content },
                ],
                plainCompletion: true,
                noMemoryInject: true,
              }),
            });
            if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
            const data = (await res.json()) as { reply?: unknown; error?: unknown };
            if (typeof data.error === "string" && data.error) throw new Error(data.error);
            const reply = typeof data.reply === "string" ? data.reply : JSON.stringify(data);
            verdict = { ...extractJsonVerdict(reply), reply };
          }
          vars.aiReason = verdict.reason;
          patchRun(i, {
            status: verdict.pass ? "ok" : "fail",
            output: `AI 裁定：${verdict.pass ? "通过" : "不通过"}\n理由：${verdict.reason}\n回复：${verdict.reply.slice(0, 600)}`,
          });
          if (!verdict.pass) {
            summary = { ok: false, text: `AI 未确认，流程在「${step.label}」中止：${verdict.reason}` };
            aborted = true;
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          patchRun(i, { status: "fail", output: `AI 调用失败：${message}` });
          summary = { ok: false, text: `AI 节点「${step.label}」失败：${message}` };
          aborted = true;
        }
      }
    } finally {
      setRunning(false);
      setRunSummary(aborted ? summary : { ok: true, text: "流程执行完成" });
    }
  }, [selected, running]);

  const runsForSelected = selected ? runs[selected.id] ?? [] : [];
  const runByStepId = useMemo(() => {
    const map = new Map<string, StepRun>();
    for (const run of runsForSelected) map.set(run.stepId, run);
    return map;
  }, [runsForSelected]);

  const filteredCatalog = useMemo(() => {
    const kw = catalogFilter.trim().toLowerCase();
    if (!kw) return catalog;
    return catalog.filter(
      (entry) => entry.name.toLowerCase().includes(kw) || entry.description.toLowerCase().includes(kw),
    );
  }, [catalog, catalogFilter]);

  const statusBadge = (stepId: string) => {
    const run = runByStepId.get(stepId);
    if (!run) return null;
    const map: Record<StepRun["status"], [string, string]> = {
      pending: ["等待", "#64748b"],
      running: ["调用中…", "#1d4ed8"],
      ok: ["✅", "#166534"],
      fail: ["⛔", "#b91c1c"],
      skipped: ["已跳过", "#64748b"],
    };
    const [text, color] = map[run.status];
    return (
      <span style={{ color, fontSize: 12, fontWeight: 700 }} title={run.output}>
        {text}
      </span>
    );
  };

  if (!selected) {
    return (
      <div className="part-drawing-page mate-annotation-page">
        <header className="part-drawing-header">
          <div>
            <h1 className="part-drawing-title">AI 工作流程</h1>
            <p className="part-drawing-subtitle">harness 的流程（skill）列表。</p>
          </div>
          <div className="part-drawing-actions">
            <button type="button" className="part-drawing-btn" onClick={createSkill}>
              新建流程
            </button>
          </div>
        </header>
        <p className="mate-annotation-preview-empty">还没有流程。点右上「新建流程」。</p>
      </div>
    );
  }

  return (
    <div className="part-drawing-page mate-annotation-page">
      <style>{`
        .flow-bubble { position: relative; border-radius: 14px; padding: 10px 12px; margin: 0 24px; }
        .flow-bubble.tool { background: #eff6ff; border: 1.5px solid #3b82f6; }
        .flow-bubble.ai { background: #ede9fe; border: 1.5px solid #7c3aed; }
        .flow-bubble.start { background: #f1f5f9; border: 1.5px solid #94a3b8; }
        .flow-bubble.run-ok { box-shadow: 0 0 0 2px #22c55e inset; }
        .flow-bubble.run-fail { box-shadow: 0 0 0 2px #ef4444 inset; }
        .flow-bubble::after { content: ""; position: absolute; left: 50%; bottom: -9px; transform: translateX(-50%);
          width: 0; height: 0; border-left: 8px solid transparent; border-right: 8px solid transparent; border-top: 9px solid; }
        .flow-bubble.tool::after { border-top-color: #3b82f6; }
        .flow-bubble.ai::after { border-top-color: #7c3aed; }
        .flow-bubble.start::after { border-top-color: #94a3b8; }
        .flow-arrow { display: flex; flex-direction: column; align-items: center; padding: 3px 0 1px; }
        .flow-arrow .line { width: 2px; height: 14px; background: #64748b; }
        .flow-arrow .head { width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent; border-top: 8px solid #64748b; }
        .flow-chip { background: #fff; border: 1px solid #cbd5e1; border-radius: 999px; padding: 1px 8px; font-size: 11px; color: #334155; }
      `}</style>

      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">AI 工作流程</h1>
          <p className="part-drawing-subtitle">
            harness 的流程（skill）列表：每条流程展示什么情况下使用、由哪些可解耦节点组成，气泡图标注输入与输出流向。
          </p>
        </div>
        <div className="part-drawing-actions">
          <button type="button" className="part-drawing-btn" onClick={createSkill}>
            新建流程
          </button>
        </div>
      </header>

      <div className="mate-annotation-work">
        <div className="mate-annotation-preview-grid">
          <section className="mate-annotation-preview">
            <h2 className="mate-annotation-preview-title">
              流程列表
              <span className="mate-annotation-preview-meta">{skills.length} 条</span>
            </h2>
            {skills.length === 0 ? (
              <p className="mate-annotation-preview-empty">还没有流程。点右上「新建流程」。</p>
            ) : (
              <ul className="mate-face-part-list">
                {skills.map((skill) => (
                  <li key={skill.id}>
                    <button
                      type="button"
                      className={`mate-face-history-item${skill.id === selected.id ? " is-active" : ""}`}
                      onClick={() => {
                        setSelectedId(skill.id);
                        setRunSummary(null);
                      }}
                    >
                      <strong>{skill.name}</strong>
                      <span>{skill.trigger || "（未填写触发场景）"}</span>
                      <span>
                        {skill.steps.filter((s) => s.kind === "tool").length} tool ·{" "}
                        {skill.steps.filter((s) => s.kind === "ai").length} AI
                      </span>
                    </button>
                    <button
                      type="button"
                      className="part-drawing-btn"
                      style={{ marginTop: 4, fontSize: 12 }}
                      onClick={() => deleteSkill(skill.id)}
                    >
                      删除
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            className="mate-annotation-preview"
            style={{ gridColumn: "span 2", overflowY: "auto", maxHeight: "100%", paddingRight: 4 }}
          >
            <h2 className="mate-annotation-preview-title">
              流程图
              <span className="mate-annotation-preview-meta">{selected.name}</span>
            </h2>

            {/* 气泡流程图：触发 → 节点（tool/AI）→ 结束，箭头标注流向字段 */}
            <div style={{ display: "grid", gap: 0, justifyItems: "stretch", marginBottom: 12 }}>
              <div className="flow-bubble start">
                <div style={{ fontSize: 12, color: "#64748b" }}>触发场景</div>
                <div style={{ fontSize: 13, color: "#0f172a" }}>{selected.trigger || "（未填写）"}</div>
              </div>
              {selected.steps.map((step, index) => {
                const flowing = fieldsFlowingToLater(selected.steps, index);
                const next = selected.steps[index + 1];
                const run = runByStepId.get(step.id);
                const runClass = run?.status === "ok" ? " run-ok" : run?.status === "fail" ? " run-fail" : "";
                const isAi = step.kind === "ai";
                return (
                  <div key={step.id} style={{ display: "contents" }}>
                    <div className={`flow-arrow`}>
                      <div className="line" />
                      <div className="head" />
                    </div>
                    <div className={`flow-bubble ${isAi ? "ai" : "tool"}${runClass}`}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
                        <span
                          style={{
                            background: isAi ? "#7c3aed" : "#3b82f6",
                            color: "#fff",
                            borderRadius: 6,
                            padding: "1px 8px",
                            fontSize: 11,
                            fontWeight: 700,
                          }}
                        >
                          {isAi ? "AI" : "TOOL"}
                        </span>
                        <strong style={{ fontSize: 13 }}>
                          {index + 1}. {step.label}
                        </strong>
                        {statusBadge(step.id)}
                      </div>
                      {step.kind === "tool" ? (
                        <>
                          <div style={{ fontFamily: "monospace", fontSize: 12, color: "#1e40af", marginBottom: 4 }}>
                            {step.tool}
                          </div>
                          <div style={{ fontSize: 12, color: "#475569" }}>
                            <b>输入：</b>
                            {oneLine(step.argsJson) || "（无参数）"}
                          </div>
                        </>
                      ) : (
                        <div style={{ fontSize: 12, color: "#475569" }}>
                          <b>输入：</b>
                          {oneLine(step.prompt, 90)}
                          {step.usesScreenshot ? " 📷附图" : ""}
                          <span style={{ color: "#7c3aed" }}> · {step.aiTarget === "harness" ? "由 harness ZCode 裁决" : "由 chat-proxy 裁决"}</span>
                        </div>
                      )}
                      <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                        <b>输出给：</b>
                        {next ? (
                          next.kind === "tool" ? (
                            <>下一步 tool：<span style={{ fontFamily: "monospace" }}>{next.tool}</span></>
                          ) : (
                            <>下一步 AI：{next.label}</>
                          )
                        ) : (
                          <>流程结束</>
                        )}
                      </div>
                    </div>
                    {flowing.length > 0 ? (
                      <div className="flow-arrow" style={{ padding: "1px 0" }}>
                        <div style={{ display: "flex", gap: 4, margin: "2px 0" }}>
                          {flowing.map((field) => (
                            <span key={field} className="flow-chip" style={{ fontFamily: "monospace" }}>
                              ↧ {field}
                            </span>
                          ))}
                        </div>
                        <div className="line" />
                        <div className="head" />
                      </div>
                    ) : null}
                  </div>
                );
              })}
              <div className="flow-arrow">
                <div className="line" />
                <div className="head" />
              </div>
              <div className="flow-bubble start" style={{ textAlign: "center" }}>
                <div style={{ fontSize: 13, color: "#0f172a" }}>
                  {runSummary ? `${runSummary.ok ? "✅" : "⛔"} ${runSummary.text}` : "流程结束"}
                </div>
              </div>
            </div>

            {/* 运行明细 */}
            {runsForSelected.some((run) => run.output) ? (
              <div style={{ display: "grid", gap: 6, marginBottom: 12 }}>
                {runsForSelected.map((run, index) =>
                  run.output ? (
                    <details key={`${run.stepId}-${index}`}>
                      <summary style={{ fontSize: 12, color: "#475569", cursor: "pointer" }}>
                        步骤 {index + 1} 输出明细
                      </summary>
                      <pre style={{ whiteSpace: "pre-wrap", margin: "4px 0 0", fontSize: 12, color: "#334155" }}>
                        {run.output}
                      </pre>
                    </details>
                  ) : null,
                )}
              </div>
            ) : null}

            {/* 编辑区 */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
              <button type="button" className="part-drawing-btn" onClick={() => addStep("tool")}>
                添加 tool 节点
              </button>
              <button type="button" className="part-drawing-btn" onClick={() => addStep("ai")}>
                添加 AI 节点
              </button>
              <button
                type="button"
                className="part-drawing-btn"
                disabled={running || selected.steps.length === 0}
                onClick={() => void runChain()}
              >
                {running ? "运行中…" : "运行流程"}
              </button>
            </div>

            <details>
              <summary style={{ cursor: "pointer", fontWeight: 700, marginBottom: 8 }}>编辑节点（名称/参数/触发场景）</summary>
              <label style={{ display: "block", marginBottom: 8 }}>
                <div>流程名</div>
                <input
                  className="part-drawing-search"
                  style={{ width: "100%" }}
                  value={selected.name}
                  onChange={(e) => patchSelected({ name: e.target.value })}
                />
              </label>
              <label style={{ display: "block", marginBottom: 10 }}>
                <div>什么情况下使用（触发场景）</div>
                <textarea
                  className="part-drawing-search"
                  style={{ width: "100%", minHeight: 48 }}
                  value={selected.trigger}
                  onChange={(e) => patchSelected({ trigger: e.target.value })}
                />
              </label>
              {selected.steps.map((step, index) => (
                <div
                  key={step.id}
                  style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 10, marginBottom: 8 }}
                >
                  <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                    <strong style={{ fontSize: 12 }}>
                      {index + 1}. {step.kind === "tool" ? "TOOL" : "AI"}
                    </strong>
                    <input
                      className="part-drawing-search"
                      style={{ flex: 1 }}
                      value={step.label}
                      onChange={(e) => patchStep(step.id, { label: e.target.value })}
                    />
                    <button type="button" className="part-drawing-btn" onClick={() => removeStep(step.id)}>
                      删除
                    </button>
                  </div>
                  {step.kind === "tool" ? (
                    <>
                      <input
                        className="part-drawing-search"
                        style={{ width: "100%", marginBottom: 6, fontFamily: "monospace" }}
                        value={step.tool}
                        onChange={(e) => patchStep(step.id, { tool: e.target.value })}
                        placeholder="桥接 action"
                      />
                      <textarea
                        className="part-drawing-search"
                        style={{ width: "100%", minHeight: 52, fontFamily: "monospace" }}
                        value={step.argsJson}
                        onChange={(e) => patchStep(step.id, { argsJson: e.target.value })}
                        placeholder="参数 JSON，支持 {{字段}}"
                      />
                      <input
                        className="part-drawing-search"
                        style={{ width: "100%", marginTop: 6 }}
                        value={step.outputs}
                        onChange={(e) => patchStep(step.id, { outputs: e.target.value })}
                        placeholder="输出字段（逗号分隔，画在箭头上），如 copyPlanId, screenshotDataUrl"
                      />
                    </>
                  ) : (
                    <>
                      <textarea
                        className="part-drawing-search"
                        style={{ width: "100%", minHeight: 70 }}
                        value={step.prompt}
                        onChange={(e) => patchStep(step.id, { prompt: e.target.value })}
                      />
                      <div style={{ display: "flex", gap: 16, marginTop: 4 }}>
                        <label>
                          <input
                            type="checkbox"
                            checked={step.usesScreenshot}
                            onChange={(e) => patchStep(step.id, { usesScreenshot: e.target.checked })}
                          />{" "}
                          附截图
                        </label>
                        <label>
                          <select
                            className="part-drawing-search"
                            value={step.aiTarget}
                            onChange={(e) => patchStep(step.id, { aiTarget: e.target.value as AiTarget })}
                          >
                            <option value="harness">harness ZCode</option>
                            <option value="chat-proxy">chat-proxy</option>
                          </select>
                        </label>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </details>

            {/* 工具目录：原 AI 窗口 ReAct 工具 + SolidWorks 桥工具 */}
            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: "pointer", fontWeight: 700 }}>
                可用工具目录（{catalog.length}）——原 AI 窗口可调用的工具也在这里
              </summary>
              <input
                className="part-drawing-search"
                style={{ width: "100%", margin: "8px 0" }}
                value={catalogFilter}
                onChange={(e) => setCatalogFilter(e.target.value)}
                placeholder="筛选工具名/说明…"
              />
              <ul className="mate-face-legend" style={{ maxHeight: 320, overflow: "auto" }}>
                {filteredCatalog.map((entry) => (
                  <li key={`${entry.source}-${entry.name}`} style={{ alignItems: "flex-start" }}>
                    <span
                      style={{
                        background: entry.source === "agent" ? "#7c3aed" : "#3b82f6",
                        color: "#fff",
                        borderRadius: 6,
                        padding: "1px 6px",
                        fontSize: 11,
                        fontWeight: 700,
                        flexShrink: 0,
                      }}
                    >
                      {entry.source === "agent" ? "AI窗" : "SW桥"}
                    </span>
                    <span style={{ flex: 1 }}>
                      <span style={{ fontFamily: "monospace", fontWeight: 700 }}>{entry.name}</span>
                      <span style={{ color: "#64748b" }}> — {entry.description.slice(0, 160)}</span>
                    </span>
                    {entry.source === "bridge" ? (
                      <button
                        type="button"
                        className="part-drawing-btn"
                        style={{ fontSize: 12 }}
                        onClick={() => addBridgeToolAsStep(entry)}
                      >
                        加为步骤
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          </section>
        </div>
      </div>
    </div>
  );
}
