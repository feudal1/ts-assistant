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
 * 与插件中 [SolidWorksAddinStudy.Command(...)] 同步维护：
 * - `function.cs`：工具栏命令（常见 10xx）
 * - `Commands/body_context_menu.cs`：实体右键菜单（20xx，LocalizedName 多为 *_menu / 与工具栏区分）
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
    id: 1047,
    name: "选中零件导出展开→剪贴板",
    localizedName: "asm_export_selected_expand_clipboard",
    tooltip: "装配体中选中零件：导出展开 DWG 并复制到剪贴板",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1002,
    name: "导出展开",
    localizedName: "exportdwg",
    tooltip: "导出展开 DWG 并复制到剪贴板（可在资源管理器中粘贴）",
    documentTypes: [SW_DOC_TYPE.PART],
  },
  {
    id: 1003,
    name: "工程图转DWG",
    localizedName: "drw2dwg",
    tooltip: "将当前工程图导出为 DWG（仅导出，不打开 CAD）",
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
    id: 2001,
    name: "实体新建工程图",
    localizedName: "new_drw_menu",
    tooltip: "从装配体选中组件打开零件并创建工程图（右键 newdrw）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1008,
    name: "新建装配体工程图",
    localizedName: "asmnewdrw",
    tooltip: "为当前装配体创建工程图并添加视图和 BOM 表",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1054,
    name: "生成焊接图",
    localizedName: "asm_weld_drw",
    tooltip:
      "新建焊接图：总装配体视图+顶层BOM；各一级子装配体视图+各自顶层BOM（不展开二级）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1009,
    name: "装配体批量检查展开",
    localizedName: "asm2check",
    tooltip:
      "刷新零件出图状态并批量 K 因子检查（按 body 板厚；错误写入「错误」列）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1046,
    name: "装配体批量修正折弯K",
    localizedName: "asm2fix_bends",
    tooltip:
      "装配体钣金件批量修正折弯K：按 body 板厚写回钣金默认与各折弯（与零件「修正折弯K」同源）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1067,
    name: "装配体批量新建工程图",
    localizedName: "asm2newdrw",
    tooltip: "对 BOM 中每个尚无 SLDDRW 的钣金件执行 newdrw（同工具栏 1004）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1068,
    name: "选中面法向",
    localizedName: "get_selected_face_normals",
    tooltip: "读取当前选择集中各面的法向、主方向轴、面积与参考点",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1069,
    name: "选中边inter/outer",
    localizedName: "get_selected_edge_bend_role",
    tooltip: "选中边：以面积较大相邻面的 Loop2.IsOuter 判断 outer 或 inter",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1071,
    name: "生成工艺流程",
    localizedName: "apply_process_flow",
    tooltip:
      "按零件特征与喷漆标注在工程图左上角写入/更新工艺流程注释（与 newdrw 同源）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.DRAWING],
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
    id: 1061,
    name: "导出BOM（机加）",
    localizedName: "export_bom_machining",
    tooltip: "仅导出装配体中的机加件BOM到Excel，文件名为「装配体名_机加.xlsx」",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1077,
    name: "导出BOM（外购）",
    localizedName: "export_bom_purchased",
    tooltip:
      "仅导出外购件BOM到Excel（零件类别外购件，或名称/文档属性含外购的子装配体整行），输出「外购\\装配体名_外购.xlsx」",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1022,
    name: "导出BOM（钣金重量喷漆面积）",
    localizedName: "export_bom_sheet_drawing",
    tooltip:
      "仅导出装配体中的钣金件BOM到Excel（一行/零件），含总重量/总喷涂面积列，底部合计行计算喷漆面积合计（m²）与总重量合计（kg）；文件名为「装配体名_重量喷漆面积BOM.xlsx」",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1044,
    name: "导出BOM（钣金下料）",
    localizedName: "export_bom_sheet_blanking",
    tooltip: "仅导出装配体中的钣金件BOM到Excel（一行/实体，多实体拆行），文件名为「装配体名_下料.xlsx」",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1078,
    name: "导出BOM（钣金报价）",
    localizedName: "export_bom_sheet_quote",
    tooltip:
      "与下料同源（一行/实体），列对齐生产记录：日期/零件名/长宽厚/材质/重量/单价/原材费用/数量/总价；输出「钣金\\装配体名_钣金报价.xlsx」",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1045,
    name: "导出喷漆bom",
    localizedName: "export_bom_assembly_hierarchical",
    tooltip:
      "按缩进 BOM 筛选喷漆件：钣金非不锈钢默认纳入；整件喷漆装配体与名称带「焊接」的装配体保留一行并跳过子项；名称同时含「不锈钢」与「焊接」的不入表且不展开子项；未标注子装配体继续向下找；输出「钣金\\装配体名_喷漆.xlsx」",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1063,
    name: "导出零件BOM（喷漆单位）",
    localizedName: "export_bom_paint_unit_parts",
    tooltip:
      "全部零件纳入（含未标注喷漆件）；喷漆/外购/焊接/标注为装配体 的子装配体只出一行（标注为装配体时无子链接）；子装配体标注「整机」时按整机分段写出；输出「钣金\\装配体名_零件BOM.xlsx」",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1084,
    name: "备料BOM（喷漆版）",
    localizedName: "export_bom_assembly_hierarchical_material_prep",
    tooltip:
      "按导出喷漆bom的代码重新收集喷漆件，在末尾追加手动备料清单中的「备料数」列；缩略图缺失时自动补图并输出分步骤耗时；输出「钣金\\装配体名_备料BOM（喷漆版）.xlsx」",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1082,
    name: "导出备料BOM",
    localizedName: "export_material_prep_bom",
    tooltip:
      "复用零件 BOM 的收集、整机分段与缩略图，在明细页追加手动备料清单中的「备料数量」列；输出「钣金\\装配体名_备料BOM.xlsx」",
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
    tooltip: "各管件导出单个 STEP，并生成 #BatchImportNestPart 导入 BOM（数量在 Excel C 列）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1064,
    name: "导出管件装配体STEP",
    localizedName: "export_pipe_assembly_step",
    tooltip: "隐藏装配体中非管件零件，将整个装配体导出为单个 STEP（输出在「方管」目录）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1079,
    name: "生成钣金总成",
    localizedName: "suppress_non_sheet_metal",
    tooltip:
      "另存钣金总成→解散（名称焊接无标注才保留；标注非钣金整件待删）→删除非钣金（用户标注优先于 BOM/名称）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1080,
    name: "零件出图状态",
    localizedName: "part_drawing_status",
    tooltip: "打开零件出图状态窗口（筛选 / 刷新 / 选中 / 标记 / SLDDRW）",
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
    id: 1043,
    name: "导出全部钣金工程图",
    localizedName: "part_drawing_bulk_drw2dwg",
    tooltip:
      "仅 BOM 钣金件：打开同名 SLDDRW 转 DWG，DWG 落在装配体侧钣金目录（不含展开下料）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1083,
    name: "导出0备料钣金工程图",
    localizedName: "part_drawing_bulk_drw2dwg_prep_zero",
    tooltip:
      "仅导出手动备料数量为0的 BOM 钣金件同名 SLDDRW，DWG 落在装配体侧钣金目录",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1085,
    name: "导出0备料方管BOM+STEP",
    localizedName: "export_tube_bom_step_prep_zero",
    tooltip: "仅导出手动备料数量为0的方管 BOM 与 STEP",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1086,
    name: "导出备料为0零件BOM",
    localizedName: "export_material_prep_zero_bom",
    tooltip: "仅导出手动备料数量为0的零件 BOM，并添加备料数量列",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1087,
    name: "导出备料为0喷漆BOM",
    localizedName: "export_paint_material_prep_zero_bom",
    tooltip: "仅导出手动备料数量为0的喷漆 BOM，并添加备料数量列",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1015,
    name: "复制DWG文件到剪贴板",
    localizedName: "copyfile",
    tooltip:
      "将当前工程图导出为 DWG 并复制到剪贴板；同时复制一份到当前出图状态装配体的钣金目录",
    documentTypes: [SW_DOC_TYPE.ANY],
  },
  {
    id: 1017,
    name: "复制当前零件",
    localizedName: "copy_current_sldprt",
    tooltip: "将当前零件文件路径复制到剪贴板（不创建副本）",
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
    name: "选中视图折弯注释字号",
    localizedName: "set_selected_view_bend_note_size",
    tooltip: "仅修改选中视图中带上/下折弯注释的字号（纸面固定2mm，自动按视图比例补偿）",
    documentTypes: [SW_DOC_TYPE.DRAWING],
  },
  {
    id: 1058,
    name: "选中视图圆弧折弯距检查",
    localizedName: "check_selected_view_arc_bend_clearance",
    tooltip:
      "选中视图：圆心到折弯距离须>2×板厚+圆半径，不足弹窗提示会拉孔",
    documentTypes: [SW_DOC_TYPE.DRAWING],
  },
  {
    id: 1059,
    name: "标注配合",
    localizedName: "register_mate_annotation",
    tooltip:
      "选中配合则采集所选；无选中则采集根装配体全部配合。面→WL 拓扑，边/点→零件坐标系点云；可在其它装配体复用",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 1062,
    name: "重建配合",
    localizedName: "restore_mate_annotations",
    tooltip:
      "按配合模板重建：零件优先功能构件，其次名称去英文数字核心；面用 WL，边/点用点云定位后 AddMate",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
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
  {
    id: 1030,
    name: "保存并关闭文档",
    localizedName: "save_close_active_doc",
    tooltip: "保存当前文档到磁盘后关闭（从未保存的新文档请先另存为）",
    documentTypes: [SW_DOC_TYPE.ANY],
  },
  {
    id: 1035,
    name: "删除报错配合",
    localizedName: "delete_broken_mates",
    tooltip:
      "重建装配体后删除特征树中带重建错误的配合（GetErrorCode2≠0）；不含仅警告无错误码的配合",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
  },

  // --- 实体右键（面/实体/组件选中），与 body_context_menu.cs 中 CommandSource.ContextMenu 对齐 ---
  {
    id: 2001,
    name: "实体新建工程图",
    localizedName: "new_drw_menu",
    tooltip:
      "从装配体选中组件打开零件并创建工程图（钣金流程；右键与工具栏 newdrw 区分键名）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2002,
    name: "添加喷漆信息",
    localizedName: "mark_painted_part_menu",
    tooltip:
      "写入喷漆件向量库并设置文档「喷漆颜色」（零件/子装配体均可；右键「喷漆」）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2003,
    name: "实体导出STEP",
    localizedName: "export_selected_to_step",
    tooltip: "导出当前选中实体为 STEP",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2004,
    name: "实体检查K因子",
    localizedName: "check_k_factor",
    tooltip: "检查当前选中实体的 K 因子",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2005,
    name: "实体修改尺寸",
    localizedName: "modify_equations",
    tooltip: "按尺寸修改当前选中对象相关零件/装配体（不使用方程式）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2006,
    name: "新建cnc图纸",
    localizedName: "new_drw_cnc_menu",
    tooltip: "为当前零件/装配体创建工程图并添加视图（右键；与工具栏 new_drw_cnc 区分键名）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
  },
  {
    id: 2007,
    name: "标注零件类别",
    localizedName: "mark_part_category",
    tooltip: "将当前选中零件标注为方管/机加件/其他/外购件（写入拓扑库「零件类别」；右键弹窗选择）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2008,
    name: "实体修正折弯K",
    localizedName: "fix_bends_kcheck_menu",
    tooltip:
      "默认可按板厚折弯扣除(Type4)，并按 K 检查规则修正折弯（按 body；右键键名带 _menu）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2009,
    name: "从拓扑库删除零件",
    localizedName: "mark_part_for_deletion",
    tooltip: "删除拓扑库中当前零件及其关联数据（级联）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2010,
    name: "查询零件拓扑类别",
    localizedName: "query_current_part_category_type",
    tooltip:
      "查询拓扑库「零件类别」标注（如方管）；list_commands/execute_command 与 sw_cmd_2010 同源",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2011,
    name: "清除喷漆信息",
    localizedName: "delete_painted_part_menu",
    tooltip: "从喷漆件向量库删除记录并清除文档「喷漆颜色」（右键「喷漆」子菜单）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2023,
    name: "查询喷漆信息",
    localizedName: "query_painted_part_menu",
    tooltip:
      "查询选中零件/子装配体的喷漆件库标注与文档「喷漆颜色」（右键「喷漆」子菜单）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2012,
    name: "复制当前sldprt",
    localizedName: "copy_current_sldprt_menu",
    tooltip:
      "零件直接复制路径；装配体按外部面片导出为轻量 SLDPRT 后复制到剪贴板",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2015,
    name: "注册拓扑零件",
    localizedName: "register_topology_part_menu",
    tooltip:
      "将选中零件注册到拓扑库（基础型材/功能构件）。喷漆请用「喷漆 → 添加喷漆信息」",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2014,
    name: "删除零件类别标注",
    localizedName: "delete_part_category_label",
    tooltip: "清除拓扑库中当前零件的「零件类别」标注（方管/机加件/其他/外购件）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2016,
    name: "标注为其他",
    localizedName: "mark_other_part",
    tooltip: "将当前选中零件标注为其他（写入拓扑库「零件类别」与 BOM 文档属性；右键）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2017,
    name: "标注为外购件",
    localizedName: "mark_purchased_part",
    tooltip: "将当前选中零件/子装配体标注为外购件（零件写拓扑库+文档属性；装配体写文档属性，零件 BOM 单独一行、不开子表；右键）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2031,
    name: "标注为装配体",
    localizedName: "mark_assembly_unit",
    tooltip:
      "将选中子装配体标注为装配体（文档属性「装配体类型」=装配体；零件 BOM 单独一行、不展开子件、不显示子链接；右键）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2032,
    name: "清除装配体标注",
    localizedName: "clear_assembly_unit",
    tooltip: "清除选中子装配体的「装配体类型」=装配体标注（文档属性；右键）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2034,
    name: "增加装配体数量",
    localizedName: "append_assembly_quantity",
    tooltip:
      "弹窗输入数量 n，将选中子装配体磁盘文件重命名为「原名(总共下n台per).sldasm」并同步引用（BOM 整机套数按 n 放大，无需标注整机；右键）",
    documentTypes: [SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2033,
    name: "生成缩略图",
    localizedName: "generate_part_thumbnail",
    tooltip:
      "等轴测居中 SaveBMP 截图并上传到缩略图库 part_thumbnails（单独给选中零件/子装配体；右键）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2018,
    name: "标注为方管",
    localizedName: "mark_square_tube",
    tooltip: "将当前选中零件标注为方管（写入拓扑库「零件类别」与 BOM 文档属性；右键）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2020,
    name: "标注为机加",
    localizedName: "mark_machining_part",
    tooltip: "将当前选中零件标注为机加件（写入拓扑库「零件类别」与 BOM 文档属性；右键）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: true,
  },
  {
    id: 2022,
    name: "打开零件文件夹",
    localizedName: "open_part_folder_menu",
    tooltip: "在资源管理器中打开当前或选中零件/子装配体所在目录，并定位对应文件（装配体中可选中组件，无选中则定位当前装配体）",
    documentTypes: [SW_DOC_TYPE.PART, SW_DOC_TYPE.ASSEMBLY],
    showOutputWindow: false,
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

/**
 * 插件 HTTP 桥 `list_tools` 中除 `[Command]` 注册外的额外工具名（与 GetMcpToolsSnapshot 人工同步）。
 * `query_current_part_category_type` 已注册为命令 ID 2009，优先用 `sw_cmd_2009` 或 execute_command。
 */
export const SW_BRIDGE_BUILTIN_TOOL_NAMES = [] as const;
