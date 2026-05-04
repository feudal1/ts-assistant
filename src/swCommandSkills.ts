/**
 * SolidWorks 插件命令的「Skill」式元数据（与 csharp_sw/sw_plugin/function.cs 中 [Command] 对齐）。
 * 供前端展示、提示词拼接、或与 swListTools / swCallTool（toolName 如 sw_cmd_1001）对照使用。
 *
 * 文档类型与 SolidWorks API swDocumentTypes_e 一致：0=不限制，1=零件，2=装配体，3=工程图。
 */

export type SwDocTypeCode = 0 | 1 | 2 | 3;

export type SwCommandSkill = {
  id: number;
  /** 命令栏 / 菜单展示名 */
  name: string;
  /** 机器名：插件 ExecuteCommandByName、桥接 list_tools 描述中与 name 并列 */
  localizedName: string;
  tooltip: string;
  documentTypes: SwDocTypeCode[];
  /** 与 C# CommandAttribute.ShowOutputWindow 一致 */
  showOutputWindow?: boolean;
};

/** 与 SolidWorks.Interop.swconst.swDocumentTypes_e 数值一致 */
export const SW_DOC_TYPE = {
  ANY: 0 as const,
  PART: 1 as const,
  ASSEMBLY: 2 as const,
  DRAWING: 3 as const,
};

const DOC_LABEL: Record<SwDocTypeCode, string> = {
  0: "任意文档",
  1: "零件 (.sldprt)",
  2: "装配体 (.sldasm)",
  3: "工程图 (.slddrw)",
};

export function swCmdToolName(commandId: number): string {
  return `sw_cmd_${commandId}`;
}

export function parseSwCmdToolName(
  toolName: string,
): number | undefined {
  const m = /^sw_cmd_(\d+)$/i.exec(toolName.trim());
  if (!m) return undefined;
  return Number.parseInt(m[1], 10);
}

export function formatSwDocTypes(types: SwDocTypeCode[]): string {
  if (!types.length || types.every((t) => t === 0)) {
    return DOC_LABEL[0];
  }
  const uniq = [...new Set(types)].filter((t) => t !== 0);
  if (uniq.length === 0) return DOC_LABEL[0];
  return uniq.map((t) => DOC_LABEL[t]).join("；");
}

/**
 * 与 function.cs 中 [SolidWorksAddinStudy.Command(...)] 列表同步维护。
 * 新增命令时请同时更新 C# 与此数组。
 */
export const SW_COMMAND_SKILLS: readonly SwCommandSkill[] = [
  {
    id: 1001,
    name: "导出展开",
    localizedName: "asm2export",
    tooltip: "装配体每个零件批量展开",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1002,
    name: "导出展开",
    localizedName: "exportdwg",
    tooltip: "导出展开",
    documentTypes: [SW_DOC_TYPE.PART],
  },
  {
    id: 1003,
    name: "工程图转 DWG",
    localizedName: "drw2dwg",
    tooltip: "将当前工程图转换为 DWG 格式并打开",
    documentTypes: [SW_DOC_TYPE.DRAWING],
  },
  {
    id: 1004,
    name: "新建工程图",
    localizedName: "newdrw",
    tooltip: "为当前零件创建工程图并添加视图",
    documentTypes: [SW_DOC_TYPE.PART],
  },
  {
    id: 1005,
    name: "新建工程图",
    localizedName: "new_drw_cnc",
    tooltip: "为当前零件/装配体创建工程图并添加视图",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1006,
    name: "打开 DWG工程图",
    localizedName: "opendwg",
    tooltip: "打开 DWG工程图",
    documentTypes: [SW_DOC_TYPE.DRAWING],
  },
  {
    id: 1008,
    name: "新建装配体工程图",
    localizedName: "asmnewdrw",
    tooltip: "为当前装配体创建工程图并添加视图和 BOM 表",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1009,
    name: "装配体批量检查展开",
    localizedName: "asm2check",
    tooltip: "检查装配体中所有零件的展开情况",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1010,
    name: "检查K因子",
    localizedName: "checkkfactor",
    tooltip: "检查当前零件的K因子设置是否正确",
    documentTypes: [SW_DOC_TYPE.PART],
  },
  {
    id: 1026,
    name: "修正折弯K",
    localizedName: "fix_bends_kcheck",
    tooltip:
      "钣金默认可按板厚设为折弯扣除(Type4)，并按 K 检查规则更新各折弯（按 body）",
    documentTypes: [SW_DOC_TYPE.PART],
  },
  {
    id: 1011,
    name: "导出BOM（装配体）",
    localizedName: "export_bom_assembly",
    tooltip: "导出装配体层级BOM到Excel（仅装配体项）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1012,
    name: "导出BOM（零件）",
    localizedName: "export_bom_parts",
    tooltip: "导出装配体中的全部零件BOM到Excel",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1021,
    name: "导出BOM（方管）",
    localizedName: "export_bom_tube",
    tooltip: "仅导出装配体中的管件BOM到Excel",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1022,
    name: "导出BOM（钣金）",
    localizedName: "export_bom_sheet",
    tooltip: "仅导出装配体中的钣金件BOM到Excel",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1013,
    name: "导出STEP（全部零件）",
    localizedName: "export_step_all_parts",
    tooltip: "将装配体中的全部零件批量导出为STEP",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1020,
    name: "导出STEP（方管）",
    localizedName: "export_step_square_tube",
    tooltip: "仅导出装配体中名称包含「方管」的零件为STEP",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1019,
    name: "工程图转DWG（全部DRW）",
    localizedName: "asm_all_drw2dwg",
    tooltip:
      "按零件同名SLDDRW直接打开并批量转DWG（不再打开零件）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1015,
    name: "复制DWG文件到剪贴板",
    localizedName: "copyfile",
    tooltip: "将当前文档对应的DWG文件路径复制到剪贴板",
    documentTypes: [SW_DOC_TYPE.ANY],
  },
  {
    id: 1017,
    name: "复制当前零件",
    localizedName: "copy_current_sldprt",
    tooltip: "复制当前sldprt为新文件",
    documentTypes: [SW_DOC_TYPE.PART],
  },
  {
    id: 1018,
    name: "名称尺寸匹配替换",
    localizedName: "check_name_size_match",
    tooltip: "检查名称尺寸与GetBox尺寸并自动替换",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1016,
    name: "标折弯尺寸",
    localizedName: "dimension_bends",
    tooltip: "自动标注选中视图的折弯尺寸",
    documentTypes: [SW_DOC_TYPE.DRAWING],
  },
  {
    id: 1023,
    name: "选中视图注解字号",
    localizedName: "set_selected_view_note_size",
    tooltip: "仅修改选中视图注解文字大小",
    documentTypes: [SW_DOC_TYPE.DRAWING],
  },
  {
    id: 1024,
    name: "关闭并删除工程图",
    localizedName: "close_delete_drw",
    tooltip: "关闭当前工程图并删除对应drw文件",
    documentTypes: [SW_DOC_TYPE.DRAWING],
  },
  {
    id: 1025,
    name: "导出选中子装配体为SLDPRT",
    localizedName: "export_selected_subasm_sldprt",
    tooltip: "将当前装配体中选中的子装配体导出为SLDPRT",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1027,
    name: "上次导出机型SLDPRT→剪贴板",
    localizedName: "copy_last_exported_subasm_sldprt",
    tooltip:
      "将最近一次「导出选中子装配体为SLDPRT」生成的文件复制到剪贴板（可在资源管理器中粘贴）",
    documentTypes: [SW_DOC_TYPE.ANY],
  },
] as const;

const byId = new Map<number, SwCommandSkill>(
  SW_COMMAND_SKILLS.map((s) => [s.id, s]),
);

const byLocalized = new Map<string, SwCommandSkill>();
for (const s of SW_COMMAND_SKILLS) {
  byLocalized.set(s.localizedName.toLowerCase(), s);
}

export function findSwCommandSkillById(
  id: number,
): SwCommandSkill | undefined {
  return byId.get(id);
}

/** 根据 MCP 工具名（sw_cmd_1001）查找 */
export function findSwCommandSkillByToolName(
  toolName: string,
): SwCommandSkill | undefined {
  const id = parseSwCmdToolName(toolName);
  if (id === undefined) return undefined;
  return byId.get(id);
}

/** 根据 LocalizedName / 机器名查找 */
export function findSwCommandSkillByLocalizedName(
  name: string,
): SwCommandSkill | undefined {
  return byLocalized.get(name.trim().toLowerCase());
}

/**
 * 生成类似 Cursor Skill 的完整目录（Markdown），便于粘贴到规则或系统提示。
 */
export function formatSwCommandSkillsMarkdown(): string {
  const header = [
    "# SolidWorks 插件命令 Skill 目录",
    "",
    "调用方式（Electron / HTTP 桥）：`action: \"call_tool\"`，`toolName: \"sw_cmd_<ID>\"`，`arguments: {}`。",
    "无参数；依赖 SolidWorks 当前活动文档类型见下表。",
    "",
  ].join("\n");

  const blocks = SW_COMMAND_SKILLS.map((s) => {
    const tool = swCmdToolName(s.id);
    return [
      `## ${tool}`,
      "",
      `- **界面名称**: ${s.name}`,
      `- **命令键（LocalizedName）**: \`${s.localizedName}\``,
      `- **适用文档**: ${formatSwDocTypes(s.documentTypes)}`,
      `- **说明**: ${s.tooltip}`,
      `- **示例**: \`swCallTool("${tool}", {})\``,
      "",
    ].join("\n");
  });

  return header + blocks.join("\n");
}

/**
 * 单条 Skill 的精简说明（适合嵌进对话上下文）。
 */
export function formatSwCommandSkillOneLiner(skill: SwCommandSkill): string {
  return `[${swCmdToolName(skill.id)}] ${skill.name}（${skill.localizedName}）— ${skill.tooltip}；文档：${formatSwDocTypes(skill.documentTypes)}`;
}
