import type { SwCommandBridgePayload } from "./electronApiTypes";
import { parseSwCmdToolName } from "./swCommandSkills";

/**
 * 始终视为耗时：刷新 BOM / 走插件批量执行。
 * 不含 sample_assembly_mate_point_cloud_preview：配合模板页会自动采样，页内已有进度提示，不弹 confirm。
 */
const HEAVY_ACTIONS = new Set([
  "refresh_part_drawing_status",
  "refresh_model_and_workflow",
  "execute_command",
  "pack_model",
]);

/** invoke_action 子动作：方程式采集 / 建机型等可能长时间占用 SolidWorks */
const HEAVY_INVOKE_ACTION_NAMES = new Set([
  "capture_assembly_equations",
  "create_variant",
]);

/** call_tool 命名工具中耗时的（非 sw_cmd_*）；会阻塞 SolidWorks 主线程或弹出 MessageBox */
const HEAVY_TOOL_NAMES = new Set([
  "ai_read_all_feature_dimensions", // 遍历特征树，大模型可能慢
  "ai_create_equation",             // 弹出 MessageBox 确认
  "ai_link_dimension_to_equation",  // 弹出 MessageBox 确认
]);

/**
 * 与 swCommandSkills 中批量/BOM/导出类命令对齐；新增耗时命令时请同步更新。
 * （其余 sw_cmd_* 视为轻量：打开文档、复制路径等，不经确认。）
 */
const HEAVY_SW_CMD_IDS = new Set<number>([
  1001, // 导出展开（批量）
  1008, // 新建装配体工程图
  1054, // 生成焊接图
  1009, // 装配体批量检查展开
  1046, // 装配体批量修正折弯K
  1067, // 装配体批量新建工程图（钣金 newdrw）
  1011,
  1012,
  1021, // 方管 BOM
  1061, // 机加 BOM
  1077, // 外购 BOM
  1022, // 各类 BOM 导出（钣金工程图）
  1044, // 钣金下料 BOM
  1078, // 钣金报价 BOM
  1045, // 喷漆 BOM
  1084, // 喷漆备料 BOM
  1063, // 零件 BOM（喷漆单位）
  1013, // STEP 全部零件
  1018, // 名称尺寸匹配
  1019, // 工程图转 DWG（全部 DRW）
  1043, // 导出全部钣金工程图（装配体侧 DWG）
  1083, // 导出0备料钣金工程图（装配体侧 DWG）
  1085, // 导出0备料方管 BOM+STEP
  1086, // 导出备料为0零件 BOM
  1087, // 导出备料为0喷漆 BOM
  1020, // STEP 方管
  1025, // 导出子装配体 SLDPRT
  1026, // 修正折弯 K
]);

export function isHeavySwBridgePayload(body: SwCommandBridgePayload): boolean {
  const action = String(body.action ?? "").trim().toLowerCase();
  if (HEAVY_ACTIONS.has(action)) {
    return true;
  }
  if (action === "invoke_action") {
    const name = String((body as { actionName?: string }).actionName ?? "")
      .trim()
      .toLowerCase();
    return HEAVY_INVOKE_ACTION_NAMES.has(name);
  }
  if (action === "call_tool") {
    const toolName = String((body as { toolName?: string }).toolName ?? "").trim();
    const id = parseSwCmdToolName(toolName);
    if (id === undefined) {
      return HEAVY_TOOL_NAMES.has(toolName.toLowerCase());
    }
    return HEAVY_SW_CMD_IDS.has(id);
  }
  return false;
}

export function describeHeavySwBridgePayload(body: SwCommandBridgePayload): string {
  const action = String(body.action ?? "").trim();
  if (action.toLowerCase() === "call_tool") {
    const toolName = String((body as { toolName?: string }).toolName ?? "").trim();
    return `call_tool → ${toolName || "（未指定工具）"}`;
  }
  if (action.toLowerCase() === "invoke_action") {
    const name = String((body as { actionName?: string }).actionName ?? "").trim();
    return `invoke_action → ${name || "（未指定）"}`;
  }
  if (action.toLowerCase() === "execute_command") {
    const cn = String((body as { commandName?: string }).commandName ?? "").trim();
    return `execute_command → ${cn || "（未指定命令）"}`;
  }
  return action || "（未知 action）";
}
