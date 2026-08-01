/** 前后支撑模型库（h750） */
export const FRONT_REAR_SUPPORT_LIB_DIR =
  "E:\\cqh-图纸\\设计模型库\\底座\\800前后支撑\\800前后支撑x750";

/** 本库文件名高度标记 */
export const FRONT_REAR_SUPPORT_HEIGHT_MM = 750;

/** 装配中间杆模型库 */
export const MIDDLE_ROD_LIB_DIR = "E:\\cqh-图纸\\设计模型库\\底座\\装配中间杆";

/** 固定梁零件库（.SLDPRT；禁止直接改库文件，先复制到试做目录） */
export const FIXED_BEAM_LIB_DIR = "E:\\cqh-图纸\\设计模型库\\固定梁";

/** Agent / 页面共享的工作流状态落盘（UTF-8 JSON） */
export const MODELING_WORKFLOW_STATE_PATH =
  "E:\\my_data\\modeling_workflow\\state.json";

/** 试做机型默认保存目录 */
export const MODELING_WORKFLOW_TRIALS_DIR =
  "E:\\my_data\\modeling_workflow\\trials";

export const MODELING_WORKFLOW_APP_CACHE_KEY = "modeling-workflow-state-v1";

/**
 * 建模工作流默认配合模板显示名。
 * 采集当前试做装配体全部配合后写入此模板；重建步骤按此模板名/ID 查找。
 */
export const MODELING_WORKFLOW_MATE_TEMPLATE_NAME =
  "建模工作流-前后支撑中间杆固定梁";
