export type Executor = "solidworks" | "blender" | "python" | "unreal" | "shell" | "agent";
export const EXECUTORS: Record<Executor, { label: string; entryLabel: string; hint: string }> = {
  solidworks: { label: "SolidWorks", entryLabel: "桥接 action", hint: "使用 pipeRequest 调用 SolidWorks 命令桥；args 为 action 参数，带 _wf 记录流程归属。" },
  blender: { label: "Blender", entryLabel: "Blender 服务地址", hint: "向入口地址 POST JSON（code、params），在 Blender 中执行；不要发送给 SolidWorks。" },
  python: { label: "Python", entryLabel: "Python 命令", hint: "在参数 cwd 指定目录运行入口命令，argv 为附加参数数组；使用已安装项目依赖的 Python。" },
  unreal: { label: "Unreal Engine", entryLabel: "UE 工具命令", hint: "在参数 cwd 指定目录运行 UE 工具命令，argv 为附加参数；确保 UE 编辑器命令服务已连接。" },
  shell: { label: "系统命令", entryLabel: "命令", hint: "使用参数 shell 指定的终端，在 cwd 目录执行入口命令并附加 argv；按当前用户授权执行。" },
  agent: { label: "Agent 工具", entryLabel: "工具名称", hint: "使用当前会话对应的 Agent 工具，JSON 为其参数；不可用时停止并说明，不改用 SolidWorks。" },
};
export function executorOf(step: { executor?: Executor }): Executor {
  return step.executor ?? "solidworks";
}

export function executorDefaults(executor: Executor): { tool: string; argsJson: string } {
  const tool = {
    solidworks: "list_assembly_mates", blender: "http://localhost:3000/exec",
    python: "python", unreal: "python -m ptools.main ue import-pipeline",
    shell: "", agent: "",
  }[executor];
  const args = executor === "blender" ? { code: "", params: {} }
    : executor === "solidworks" || executor === "agent" ? {}
    : { cwd: "E:/code/code/my_python", argv: [], ...(executor === "shell" ? { shell: "powershell" } : {}) };
  return { tool, argsJson: JSON.stringify(args, null, 2) };
}

export type AiTarget = "harness" | "chat-proxy";

export type SkillStep =
  | {
      kind: "tool";
      id: string;
      tool: string;
      executor?: Executor;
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

export type Skill = {
  /** 流程编号（展示/引用用，创建后不变；删除后号不回收） */
  num: number;
  id: string;
  name: string;
  trigger: string;
  steps: SkillStep[];
  createdAt: number;
  updatedAt: number;
};

/** 种子流程：保留 6 号「滚筒-链条配合复制」（编号固定 6，对应人工手册 06-mate-clone.md，同步时跳过）。原 1-5 号已删，号不回收，新增内置 Sifu 流程建议编号 7；有冲突时为新种子分配空闲编号 */
export const SEED_SKILLS: Skill[] = [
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
    {
    num: 7,
    id: "skill-sifu-mod",
    name: "Sifu MOD 制作（MMD → PSK → FBX → UE → PAK）",
    trigger: "用户给出 PMX 文件夹或说「做这个 mod」：迁到 Sifu 骨架、去掉 MMD 叠加层、导入 UE、Cook 打包到 ~mods。手册：my_python/ptools/blender_skill/SIFU_WORKFLOW.md。",
    steps: [
      {
        kind: "tool", id: "st-sifu-run", executor: "python",
        tool: "python -m ptools.blender_skill.sifu_migrate",
        label: "Blender：备份→PSK/PMX→身高头颈腿脸→权重材质→去叠加层→导出 FBX",
        argsJson: JSON.stringify({
          cwd: "E:/code/code/my_python",
          argv: ["--pmx", "{{pmx}}", "--psk", "{{psk}}", "--workflow-num", "{{workflowNum}}"],
        }, null, 2),
        outputs: "output_dir, reports, preview, fbx",
      },
      {
        kind: "ai", id: "st-sifu-judge", label: "核对预览、头发、眼睛和材质槽",
        prompt: "先阅读 my_python/ptools/blender_skill/SIFU_WORKFLOW.md。看 {{output_dir}} 的 run_report.json、preview_front.png、proof_raise.png、material_name_map.json：PSK 缩放到 MMD；单位转换只一次；头颈按頭/首；手臂不带动头发；剩余槽应是衣服/皮肤/头发/虹膜底色，不能是 spa/sp/toon/emo/_hi/遮罩。白眼常见原因：脸皮挡住虹膜，或透明虹膜被 UE 布料材质当成白。不通过则停，不要在已改场景上重复权重迁移。结论写入 st-sifu-judge。",
        aiTarget: "harness", usesScreenshot: true,
      },
      {
        kind: "tool", id: "st-sifu-ue", executor: "unreal",
        tool: "python -m ptools.main ue finish-sifu-mod",
        label: "UE：导入 FBX、绑定 T_slot BaseColor、Cook、打 PAK 到 ~mods",
        argsJson: JSON.stringify({
          cwd: "E:/code/code/my_python",
          argv: ["--fbx-path", "{{fbx}}"],
        }, null, 2),
        outputs: "pak_file, status",
      },
    ],
    createdAt: 0, updatedAt: 0,
  },
];

/** 给缺编号的流程补号（老缓存迁移/新合并种子），从现有最大号往后排，不与已有号冲突 */
export function withNums(skills: Skill[]): Skill[] {
  let next = Math.max(0, ...skills.map((s) => (typeof s.num === "number" ? s.num : 0))) + 1;
  return skills.map((s) => (typeof s.num === "number" ? s : { ...s, num: next++ }));
}

/** 当前流程渲染成 Markdown（复制 / 同步到 scripts/sw-ai/ 用） */
export function skillToMarkdown(skill: Skill): string {
  const lines: string[] = [];
  lines.push(`# AI 工作流程 ${skill.num} · ${skill.name}`);
  lines.push("");
  lines.push(`> 触发场景：${skill.trigger || "（未填写）"}`);
  lines.push(
    "> 执行：按每个工具节点指定的执行方式调用；AI 节点由 Agent 核对。页面负责定义与展示，实际操作由会话执行。",
  );
  lines.push("");
  skill.steps.forEach((step, i) => {
    if (step.kind === "tool") {
      lines.push(`## ${i + 1}. [TOOL] ${step.label}`);
      lines.push("");
      const executor = executorOf(step);
      lines.push(`- 执行方式：${EXECUTORS[executor].label}`);
      lines.push(`- 步骤标识：${step.id}`);
      lines.push(`- ${EXECUTORS[executor].entryLabel}：\`${step.tool}\``);
      lines.push(`- 执行说明：${EXECUTORS[executor].hint}`);
      lines.push("- 输入:");
      lines.push("  ```json");
      for (const line of step.argsJson.replaceAll("{{workflowNum}}", String(skill.num)).split("\n")) lines.push(`  ${line}`);
      lines.push("  ```");
      if (step.outputs.trim()) lines.push(`- 输出字段: ${step.outputs}`);
    } else {
      lines.push(`## ${i + 1}. [AI] ${step.label}`);
      lines.push("");
      lines.push(`- 步骤标识：${step.id}`);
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


/** Preserve cached edits and numbers; only new seeds receive a replacement number. */
export function mergeSeedSkills(cached: Skill[], now = Date.now()): Skill[] {
  const result = withNums(cached);
  const used = new Set(result.map((skill) => skill.num));
  for (const seed of SEED_SKILLS) {
    if (result.some((skill) => skill.id === seed.id)) continue;
    const num = used.has(seed.num) ? Math.max(0, ...used, ...SEED_SKILLS.map((s) => s.num)) + 1 : seed.num;
    result.push({ ...seed, num, createdAt: now, updatedAt: now });
    used.add(num);
  }
  return result;
}
