import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SwMcpToolInfo } from "./electronApiTypes";
import { getElectronApi } from "./electronApi";
import { isSwBridgeAvailable, swListTools } from "./swMcpClient";
import { getChatApiUrl } from "./chatProxyUrl";
import { notifyDocChanged, onDocChanged } from "./docBus";
import { mergeById } from "./docMerge";
import { dirtyAndDeleted, setListBaseline } from "./sharedListWrite";
import { withWebLock } from "./webLock";

/**
 * AI 工作流程 = harness 的 skill 列表。
 * 一条「流程（skill）」= 什么情况下使用（触发场景）+ 一串可解耦的节点（tool / AI）。
 * 页面只负责定义与展示（气泡图标注输入与输出流向）；执行在 ZCode 会话里触发——
 * 说「执行 AI 工作流程 N」，ZCode 按 scripts/sw-ai/ 下的编号手册执行 tool（SolidWorks 命令桥）并自行完成 AI 核对。
 * 「同步流程到 ZCode」把当前流程定义导出为编号手册 NN-*.md（带 hand-maintained 标记的人工文件跳过）。
 */

const SW_AI_ROOT = "E:/code/code/my_typescript/scripts/sw-ai";
/** 导出时目标文件内容含此标记 = 人工维护手册，同步跳过 */
const HAND_MAINTAINED_MARKER = "<!-- hand-maintained";
/** v3：v2 缓存里还存着已删除的 1-5 号老流程，换 key 直接弃用旧缓存 */
const STORAGE_KEY = "ai-workflow-skills-v3";

/** ZCode 执行工作流程的调用日志（scripts/sw-ai/runLog.ts + pipeBridge.ts 自动落盘） */
const RUN_LOG_FILE = "E:/my_data/ai_workflow_runs/calls.jsonl";

type RunLogImage = { name?: string; path: string };

type RunLogEntry = {
  kind?: "call" | "event";
  ts: number;
  action?: string;
  keyword?: string;
  event?: "start" | "ai" | "end" | "note";
  wfNum?: number;
  wfStep?: string;
  wfNote?: string;
  pass?: boolean;
  success?: boolean;
  message?: string;
  durationMs?: number;
  images?: RunLogImage[];
  args?: string;
  result?: Record<string, unknown>;
  note?: string;
};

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
  /** 流程编号（展示/引用用，创建后不变；删除后号不回收） */
  num: number;
  id: string;
  name: string;
  trigger: string;
  steps: SkillStep[];
  createdAt: number;
  updatedAt: number;
};

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 种子流程：只保留 6 号「滚筒-链条配合复制」（编号固定 6，对应人工手册 06-mate-clone.md，同步时跳过）。原 1-5 号已删，号不回收，新建流程从 7 往后排 */
const SEED_SKILLS: Skill[] = [
  {
    num: 6,
    id: "skill-mate-clone",
    name: "滚筒-链条配合复制（拟用面→AI 核对→补配合）",
    trigger:
      "新插入一条同型号链条（如 11齿26节-22）只配了同心+相切，要把源链条的同款配合补上（源件如 11齿26节-21 已有 同心+相切+重合）。撤销已加的配合用 delete_mate 传新配合名（如 重合161）",
    steps: [
      {
        kind: "tool",
        id: "st-probe",
        tool: "list_assembly_mates",
        label: "摸底：源配合长什么样、目标件已有哪几条（缺哪条补哪条）",
        argsJson: '{\n  "latestInserted": true\n}',
        outputs: "message",
      },
      {
        kind: "tool",
        id: "st-visualize",
        tool: "visualize_planned_mate_faces",
        label: "解析拟用面（拓扑映射 + 双塔同向端面），采样 GLB/点并存历史，不改配合",
        argsJson:
          '{\n  "mateNames": ["重合158"],\n  "replacements": {\n    "11齿26节-21": "11齿26节-22",\n    "滚筒08A-1-双塔-17": "滚筒08A-1-双塔-16@同向"\n  },\n  "keyword": "11齿26节-22"\n}',
        outputs: "mateFaceVisualHistoryId, message, screenshotDataUrl",
      },
      {
        kind: "ai",
        id: "st-judge",
        label: "AI 核对拟用面（层位/贴合面）",
        prompt:
          "用户指令：{{instruction}}\n\n拟补配合解析：{{message}}\n\n配合面采样历史：{{mateFaceVisualHistoryId}}（灰=零件外形，彩色=拟配合面）。请核对：1) 滚筒侧端面必须换到第二层链轮（与源链条不同层，解析行应含「双塔同向…端面」且轴向距离明显非 0）；2) 链板侧为链板上的贴合平面（拓扑同面即可）；3) 目标件最终应为 同心+相切+重合 三条。\n不通过时的建议：滚筒层位不对 → 滚筒侧旗标改 @同向近（第二层朝向第一塔的面）或 @就近（贴链板的就近平行面）。\n只输出 JSON：{\"pass\": true|false, \"reason\": \"理由\"}",
        aiTarget: "harness",
        usesScreenshot: true,
      },
      {
        kind: "tool",
        id: "st-add",
        tool: "add_planned_mate",
        label: "AI 核对通过后，按同一映射真正补配合（AddMate5，自动重建保存）",
        argsJson:
          '{\n  "mateNames": ["重合158"],\n  "replacements": {\n    "11齿26节-21": "11齿26节-22",\n    "滚筒08A-1-双塔-17": "滚筒08A-1-双塔-16@同向"\n  },\n  "keyword": "11齿26节-22"\n}',
        outputs: "message",
      },
      {
        kind: "tool",
        id: "st-verify",
        tool: "list_assembly_mates",
        label: "验收：目标件应有三条配合；err=51 是过定义/冗余标记，能解算且位置正确即可接受",
        argsJson: "{}",
        outputs: "message",
      },
    ],
    createdAt: 0,
    updatedAt: 0,
  },
];

/** 给缺编号的流程补号（老缓存迁移/新合并种子），从现有最大号往后排，不与已有号冲突 */
function withNums(skills: Skill[]): Skill[] {
  let next = Math.max(0, ...skills.map((s) => (typeof s.num === "number" ? s.num : 0))) + 1;
  return skills.map((s) => (typeof s.num === "number" ? s : { ...s, num: next++ }));
}

function loadSkills(): Skill[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { skills?: Skill[] };
      if (Array.isArray(parsed.skills) && parsed.skills.length > 0) {
        // 种子里新增的流程合并进本地缓存（按 id 补缺），用户自建/修改过的保留不动
        const missing = SEED_SKILLS.filter((seed) => !parsed.skills!.some((s) => s.id === seed.id));
        const merged =
          missing.length === 0
            ? parsed.skills
            : [...parsed.skills, ...missing.map((s) => ({ ...s, createdAt: Date.now(), updatedAt: Date.now() }))];
        const result = withNums(merged);
        setListBaseline(STORAGE_KEY, result);
        void persistSkills(result);
        return result;
      }
    }
  } catch {
    // 重置
  }
  const now = Date.now();
  const seeded = SEED_SKILLS.map((s) => ({ ...s, createdAt: now, updatedAt: now }));
  setListBaseline(STORAGE_KEY, seeded);
  void persistSkills(seeded);
  return seeded;
}

async function persistSkills(skills: Skill[]): Promise<Skill[]> {
  try {
    return await withWebLock(STORAGE_KEY, async () => {
      let remote: Skill[] = [];
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as { skills?: Skill[] };
          if (Array.isArray(parsed.skills)) remote = parsed.skills;
        }
      } catch {
        remote = [];
      }
      const { dirty, deleted } = dirtyAndDeleted(STORAGE_KEY, skills);
      const merged = mergeById(skills, remote, dirty).filter((skill) => !deleted.has(skill.id));
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ skills: merged }));
      setListBaseline(STORAGE_KEY, merged);
      notifyDocChanged(STORAGE_KEY);
      return merged;
    });
  } catch {
    return skills;
  }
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

/** 当前流程渲染成 Markdown（复制 / 同步到 scripts/sw-ai/ 用） */
function skillToMarkdown(skill: Skill): string {
  const lines: string[] = [];
  lines.push(`# AI 工作流程 ${skill.num} · ${skill.name}`);
  lines.push("");
  lines.push(`> 触发场景：${skill.trigger || "（未填写）"}`);
  lines.push(
    "> 执行：tool 步骤通过 SolidWorks 命令桥 action 执行（见 swBridgeSkill.md / AGENTS.md）；AI 节点由 Agent 看图自行裁决。",
  );
  lines.push("");
  skill.steps.forEach((step, i) => {
    if (step.kind === "tool") {
      lines.push(`## ${i + 1}. [TOOL] ${step.label}`);
      lines.push("");
      lines.push(`- action: \`${step.tool}\``);
      lines.push("- 输入:");
      lines.push("  ```json");
      for (const line of step.argsJson.split("\n")) lines.push(`  ${line}`);
      lines.push("  ```");
      if (step.outputs.trim()) lines.push(`- 输出字段: ${step.outputs}`);
    } else {
      lines.push(`## ${i + 1}. [AI] ${step.label}`);
      lines.push("");
      lines.push(
        `- 裁决方: ${step.aiTarget === "harness" ? "harness ZCode" : "chat-proxy"}${step.usesScreenshot ? "（附截图）" : ""}`,
      );
      lines.push("- 提示词:");
      lines.push("  ```");
      for (const line of step.prompt.split("\n")) lines.push(`  ${line}`);
      lines.push("  ```");
    }
    lines.push("");
  });
  return lines.join("\n");
}

/** Electron 的 file:// 下 navigator.clipboard 可能不可用，回退 execCommand */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 回退
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function formatRunLogTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function runEntryTitle(entry: RunLogEntry): string {
  if (entry.kind === "event") {
    return entry.event === "start" ? "开始" : entry.event === "ai" ? "AI 核对" : entry.event === "end" ? "结束" : "备注";
  }
  return entry.action || "call";
}

/** 执行图片缩略图列表：未加载显示…、读取失败标红、点击放大 */
function RunLogImageList({
  images,
  cache,
  onZoom,
  thumbHeight = 64,
}: {
  images: RunLogImage[];
  cache: Record<string, string>;
  onZoom: (src: string) => void;
  thumbHeight?: number;
}) {
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
      {images.map((img) => {
        const src = cache[img.path];
        return (
          <figure key={img.path} style={{ margin: 0 }}>
            {src === undefined ? (
              <span className="flow-chip" style={{ color: "#94a3b8" }}>
                …
              </span>
            ) : src === "" ? (
              <span className="flow-chip" style={{ color: "#b91c1c" }}>
                图片读取失败
              </span>
            ) : (
              <img
                src={src}
                alt={img.name ?? "执行图片"}
                title={img.path}
                style={{
                  height: thumbHeight,
                  maxWidth: 180,
                  objectFit: "cover",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  cursor: "zoom-in",
                }}
                onClick={() => onZoom(src)}
              />
            )}
            {img.name ? <figcaption style={{ fontSize: 10, color: "#94a3b8" }}>{img.name}</figcaption> : null}
          </figure>
        );
      })}
    </div>
  );
}

type CatalogEntry = { name: string; description: string; source: "agent" | "bridge" };

export default function AiWorkflowPage() {
  const [skills, setSkills] = useState<Skill[]>(() => loadSkills());
  const skipSkillsWrite = useRef(false);
  const [selectedId, setSelectedId] = useState<string>(() => loadSkills()[0]?.id ?? "");
  const [syncState, setSyncState] = useState<{ ok: boolean; text: string } | null>(null);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [catalogFilter, setCatalogFilter] = useState("");
  const [mdState, setMdState] = useState<"" | "ok" | "fail">("");
  const [runLog, setRunLog] = useState<RunLogEntry[]>([]);
  const [runLogImages, setRunLogImages] = useState<Record<string, string>>({});
  const runLogImageCacheRef = useRef<Record<string, string>>({});
  const [runLogFilter, setRunLogFilter] = useState("");
  const [runLogOnlySelected, setRunLogOnlySelected] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const selected = useMemo(
    () => skills.find((skill) => skill.id === selectedId) ?? skills[0] ?? null,
    [skills, selectedId],
  );

  const copySkillMd = useCallback(async () => {
    if (!selected) return;
    const ok = await copyText(skillToMarkdown(selected));
    setMdState(ok ? "ok" : "fail");
    window.setTimeout(() => setMdState(""), 2000);
  }, [selected]);

  const loadRunLog = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.readTextFile || !api?.pathExists) return;
    try {
      if (!(await api.pathExists(RUN_LOG_FILE))) {
        setRunLog([]);
        return;
      }
      const text = await api.readTextFile(RUN_LOG_FILE);
      const entries: RunLogEntry[] = [];
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (!t) continue;
        try {
          entries.push(JSON.parse(t) as RunLogEntry);
        } catch {
          // 跳过坏行
        }
      }
      entries.reverse();
      setRunLog(entries.slice(0, 400));
    } catch {
      setRunLog([]);
    }
  }, []);

  const ensureImages = useCallback(async (entries: RunLogEntry[]) => {
    const api = getElectronApi();
    if (!api?.readBinaryFile) return;
    const pending: string[] = [];
    for (const entry of entries) {
      for (const img of entry.images ?? []) {
        if (img.path && !(img.path in runLogImageCacheRef.current)) pending.push(img.path);
      }
    }
    for (const p of pending.slice(0, 40)) {
      if (runLogImageCacheRef.current[p] !== undefined) continue;
      try {
        const b64 = await api.readBinaryFile(p);
        runLogImageCacheRef.current[p] = `data:image/png;base64,${b64}`;
      } catch {
        runLogImageCacheRef.current[p] = "";
      }
    }
    setRunLogImages({ ...runLogImageCacheRef.current });
  }, []);

  useEffect(() => {
    void loadRunLog();
    const timer = window.setInterval(() => void loadRunLog(), 20_000);
    return () => window.clearInterval(timer);
  }, [loadRunLog]);

  useEffect(() => {
    void ensureImages(runLog.slice(0, 80));
  }, [runLog, ensureImages]);

  const selectedLogEntries = useMemo(
    () => runLog.filter((entry) => entry.wfNum === selected?.num),
    [runLog, selected?.num],
  );

  const visibleLogEntries = useMemo(() => {
    const kw = runLogFilter.trim().toLowerCase();
    return runLog.filter((entry) => {
      if (runLogOnlySelected && entry.wfNum !== selected?.num) return false;
      if (!kw) return true;
      const hay =
        `${entry.action ?? ""} ${entry.event ?? ""} ${entry.wfNum ?? ""} ${entry.wfStep ?? ""} ` +
        `${entry.wfNote ?? ""} ${entry.note ?? ""} ${entry.message ?? ""} ${entry.keyword ?? ""}`.toLowerCase();
      return hay.includes(kw);
    });
  }, [runLog, runLogFilter, runLogOnlySelected, selected?.num]);

  /** 某步骤节点的最近执行：优先 _wf.step 精确匹配，未标注的按 action 对应 tool 兜底 */
  const entriesForStep = useCallback(
    (step: SkillStep): RunLogEntry[] =>
      selectedLogEntries.filter(
        (entry) =>
          entry.wfStep === step.id ||
          (!entry.wfStep && step.kind === "tool" && entry.action === step.tool),
      ),
    [selectedLogEntries],
  );

  useEffect(() => {
    return onDocChanged((id) => {
      if (id !== STORAGE_KEY) return;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as { skills?: Skill[] };
        if (!Array.isArray(parsed.skills)) return;
        setListBaseline(STORAGE_KEY, parsed.skills);
        skipSkillsWrite.current = true;
        setSkills(parsed.skills);
      } catch {
        /* 忽略损坏缓存 */
      }
    });
  }, []);

  useEffect(() => {
    if (skipSkillsWrite.current) {
      skipSkillsWrite.current = false;
      return;
    }
    let cancelled = false;
    void persistSkills(skills).then((merged) => {
      if (cancelled) return;
      if (JSON.stringify(merged) !== JSON.stringify(skills)) {
        skipSkillsWrite.current = true;
        setSkills(merged);
      }
    });
    return () => {
      cancelled = true;
    };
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
    const id = newId();
    setSkills((prev) => {
      const num = prev.reduce((max, s) => Math.max(max, s.num ?? 0), 0) + 1;
      return [
        ...prev,
        {
          num,
          id,
          name: `新流程 ${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`,
          trigger: "",
          steps: [],
          createdAt: now,
          updatedAt: now,
        },
      ];
    });
    setSelectedId(id);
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

  /** 把全部流程定义同步为 scripts/sw-ai/ 下的编号手册（NN-*.md）；人工维护文件跳过 */
  const syncSkillsToZCode = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.pathExists || !api.readTextFile || !api.writeTextFile) {
      setSyncState({ ok: false, text: "同步需要 Electron 文件 API" });
      return;
    }
    const parts: string[] = [];
    let allOk = true;
    for (const skill of skills) {
      const nn = String(skill.num).padStart(2, "0");
      const path = `${SW_AI_ROOT}/${nn}-${skill.id.replace(/^skill-/, "")}.md`;
      try {
        if (await api.pathExists(path)) {
          const existing = await api.readTextFile(path);
          if (existing.includes(HAND_MAINTAINED_MARKER)) {
            parts.push(`${nn} 人工维护·跳过`);
            continue;
          }
        }
        await api.writeTextFile(path, skillToMarkdown(skill));
        parts.push(`${nn} ✓`);
      } catch (err) {
        allOk = false;
        parts.push(`${nn} ✗ ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setSyncState({ ok: allOk, text: `已同步到 scripts/sw-ai/：${parts.join("，")}` });
    window.setTimeout(() => setSyncState(null), 8000);
  }, [skills]);

  const filteredCatalog = useMemo(() => {
    const kw = catalogFilter.trim().toLowerCase();
    if (!kw) return catalog;
    return catalog.filter(
      (entry) => entry.name.toLowerCase().includes(kw) || entry.description.toLowerCase().includes(kw),
    );
  }, [catalog, catalogFilter]);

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
            执行在 ZCode 会话里触发——说「执行 AI 工作流程 N」按 scripts/sw-ai/ 编号手册执行。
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
                      onClick={() => setSelectedId(skill.id)}
                    >
                      <strong>
                        {skill.num}. {skill.name}
                      </strong>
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
              <span className="mate-annotation-preview-meta">{selectedLogEntries.length} 条执行</span>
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
                const isAi = step.kind === "ai";
                return (
                  <div key={step.id} style={{ display: "contents" }}>
                    <div className={`flow-arrow`}>
                      <div className="line" />
                      <div className="head" />
                    </div>
                    <div className={`flow-bubble ${isAi ? "ai" : "tool"}`}>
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
                      {(() => {
                        const stepEntries = entriesForStep(step).slice(0, 3);
                        if (stepEntries.length === 0) return null;
                        return (
                          <div style={{ marginTop: 6, borderTop: "1px dashed #e2e8f0", paddingTop: 6 }}>
                            <div style={{ fontSize: 11, color: "#64748b", marginBottom: 4 }}>最近执行</div>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              {stepEntries.map((entry) => (
                                <div key={`${entry.ts}-${entry.action ?? entry.event ?? ""}`} style={{ fontSize: 11, color: "#334155" }}>
                                  <span style={{ fontFamily: "monospace" }}>{formatRunLogTime(entry.ts)}</span>{" "}
                                  <span style={{ color: entry.success === false || entry.pass === false ? "#b91c1c" : "#166534" }}>
                                    {entry.kind === "event"
                                      ? entry.pass === undefined
                                        ? "•"
                                        : entry.pass
                                          ? "✓ 通过"
                                          : "✗ 不通过"
                                      : entry.success === false
                                        ? "✗ 失败"
                                        : "✓"}
                                  </span>{" "}
                                  {entry.wfNote ?? entry.note ?? (entry.message ?? "").slice(0, 80)}
                                  {(entry.images?.length ?? 0) > 0 ? (
                                    <RunLogImageList
                                      images={entry.images!}
                                      cache={runLogImages}
                                      onZoom={setLightboxSrc}
                                      thumbHeight={56}
                                    />
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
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
                <div style={{ fontSize: 13, color: "#0f172a" }}>流程结束</div>
                <div style={{ fontSize: 12, color: "#64748b" }}>
                  执行：在 ZCode 会话里说「执行 AI 工作流程 N」，按 scripts/sw-ai/ 编号手册跑
                </div>
              </div>
            </div>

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
                onClick={() => void copySkillMd()}
                title="把当前流程复制成 Markdown 到剪贴板"
              >
                {mdState === "ok" ? "已复制 ✓" : mdState === "fail" ? "复制失败" : "复制流程MD"}
              </button>
              <button
                type="button"
                className="part-drawing-btn"
                onClick={() => void syncSkillsToZCode()}
                title="把全部流程导出为 scripts/sw-ai/ 下的编号手册（NN-*.md），供 ZCode 会话「执行 AI 工作流程 N」；人工维护文件跳过"
              >
                同步流程到 ZCode
              </button>
              {syncState ? (
                <span
                  style={{ fontSize: 12, color: syncState.ok ? "#166534" : "#b91c1c", alignSelf: "center" }}
                  title={syncState.text}
                >
                  {syncState.text}
                </span>
              ) : null}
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

            {/* 调用日志：ZCode 执行工作流程的 tool 调用与 AI 核对打点（pipeBridge → my_data/ai_workflow_runs） */}
            <details style={{ marginTop: 10 }} open>
              <summary style={{ cursor: "pointer", fontWeight: 700 }}>
                调用日志
                <span className="mate-annotation-preview-meta">{runLog.length} 条</span>
              </summary>
              <div style={{ fontSize: 11, color: "#94a3b8", margin: "4px 0 8px" }}>
                ZCode 经 pipeBridge 调 SolidWorks 桥的每次 tool 步骤自动落盘 {RUN_LOG_FILE}；执行时带 _wf 标注可归属到具体流程步骤。
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
                <button type="button" className="part-drawing-btn" onClick={() => void loadRunLog()}>
                  刷新
                </button>
                <label style={{ fontSize: 12, color: "#334155" }}>
                  <input
                    type="checkbox"
                    checked={runLogOnlySelected}
                    onChange={(e) => setRunLogOnlySelected(e.target.checked)}
                  />{" "}
                  只看当前流程（{selected.num}）
                </label>
                <input
                  className="part-drawing-search"
                  style={{ flex: 1, minWidth: 160 }}
                  value={runLogFilter}
                  onChange={(e) => setRunLogFilter(e.target.value)}
                  placeholder="筛选 action / 备注 / 消息…"
                />
              </div>
              {visibleLogEntries.length === 0 ? (
                <p className="mate-annotation-preview-empty">
                  还没有执行记录。在 ZCode 会话里执行工作流程后回来「刷新」。
                </p>
              ) : (
                <ul className="mate-face-legend" style={{ maxHeight: 420, overflow: "auto" }}>
                  {visibleLogEntries.slice(0, 200).map((entry, idx) => (
                    <li key={`${entry.ts}-${idx}`} style={{ alignItems: "flex-start" }}>
                      <span style={{ fontFamily: "monospace", fontSize: 11, color: "#64748b", flexShrink: 0 }}>
                        {formatRunLogTime(entry.ts)}
                      </span>
                      <span style={{ flex: 1, fontSize: 12 }}>
                        <span style={{ fontWeight: 700 }}>
                          {entry.kind === "event" ? `【${runEntryTitle(entry)}】` : <span style={{ fontFamily: "monospace" }}>{entry.action}</span>}
                        </span>
                        {typeof entry.wfNum === "number" ? (
                          <span className="flow-chip" style={{ marginLeft: 6 }}>
                            流程{entry.wfNum}
                            {entry.wfStep ? `·${entry.wfStep}` : ""}
                          </span>
                        ) : null}
                        {" "}
                        <span style={{ color: entry.success === false || entry.pass === false ? "#b91c1c" : "#166534" }}>
                          {entry.kind === "event"
                            ? entry.pass === false
                              ? "✗ 不通过"
                              : entry.pass === true
                                ? "✓ 通过"
                                : "•"
                            : entry.success === false
                              ? "✗ 失败"
                              : "✓"}
                        </span>
                        {(entry.durationMs ?? 0) > 0 ? (
                          <span style={{ color: "#94a3b8" }}> {((entry.durationMs ?? 0) / 1000).toFixed(1)}s</span>
                        ) : null}
                        <div style={{ color: "#475569" }}>{entry.wfNote ?? entry.note ?? (entry.message ?? "").slice(0, 200)}</div>
                        {entry.result ? (
                          <div style={{ fontFamily: "monospace", fontSize: 11, color: "#64748b" }}>
                            {Object.entries(entry.result)
                              .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
                              .join(" · ")
                              .slice(0, 200)}
                          </div>
                        ) : null}
                        {entry.args ? (
                          <details>
                            <summary style={{ cursor: "pointer", fontSize: 11, color: "#94a3b8" }}>参数</summary>
                            <pre style={{ whiteSpace: "pre-wrap", fontSize: 11, color: "#475569", margin: "2px 0 0" }}>
                              {entry.args}
                            </pre>
                          </details>
                        ) : null}
                        {(entry.images?.length ?? 0) > 0 ? (
                          <RunLogImageList images={entry.images!} cache={runLogImages} onZoom={setLightboxSrc} />
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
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
      {lightboxSrc ? (
        <div
          onClick={() => setLightboxSrc(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,23,42,.75)",
            zIndex: 60,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "zoom-out",
          }}
        >
          <img src={lightboxSrc} alt="执行图片放大" style={{ maxWidth: "94vw", maxHeight: "94vh", borderRadius: 8 }} />
        </div>
      ) : null}
    </div>
  );
}
