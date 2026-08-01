/** 输送线种类 */
export type ModelingConveyorKind = "unpowered" | "powered" | "lift";

export const MODELING_CONVEYOR_KIND_OPTIONS: {
  value: ModelingConveyorKind;
  label: string;
}[] = [
  { value: "unpowered", label: "无动力" },
  { value: "powered", label: "动力" },
  { value: "lift", label: "顶升" },
];

export function modelingConveyorKindLabel(kind: ModelingConveyorKind): string {
  return MODELING_CONVEYOR_KIND_OPTIONS.find((o) => o.value === kind)?.label ?? kind;
}

/** 步骤节点状态 */
export type ModelingStepStatus =
  | "pending"
  | "active"
  | "done"
  | "skipped"
  | "blocked";

/** 连线是否已走过（影响颜色） */
export type ModelingEdgeWalkState = "idle" | "walked" | "active";

export type ModelingWorkflowInputs = {
  /** 宽度（对应模型库 600无动力前后支撑 的前缀数字） */
  widthMm: string;
  totalLengthMm: string;
  /** 中心距；文件名末尾为 c{中心距} */
  centerDistanceMm: string;
  kind: ModelingConveyorKind;
};

/** 步骤定义（可扩展；后续按条件挂不同结局） */
export type ModelingStepDef = {
  id: string;
  title: string;
  description?: string;
  /** 仅当 kind 匹配时出现在主路径；省略表示始终可见 */
  whenKinds?: ModelingConveyorKind[];
  /** 动作 key，供执行器分发 */
  actionKey?: string;
};

export type ModelingStepRuntime = ModelingStepDef & {
  status: ModelingStepStatus;
  detail?: string;
};

/** 公共步骤 + 按种类预留后续分支 */
export const MODELING_WORKFLOW_STEP_DEFS: ModelingStepDef[] = [
  {
    id: "ensure_assembly",
    title: "创建新装配体",
    description: "当前已是装配体则完成；否则按「宽度x全长种类c中心距」新建到试做目录。",
    actionKey: "ensure_assembly",
  },
  {
    id: "insert_front_rear_supports",
    title: "插入前后支撑×2",
    description:
      "按宽度+种类匹配模型库；无精确宽度则复制相邻规格并重命名（改尺寸待指示）。",
    actionKey: "insert_front_rear_supports",
  },
  {
    id: "insert_middle_rod",
    title: "插入装配中间杆×2",
    description:
      "从「装配中间杆」库按全长推算杆长匹配；无精确尺寸则 Pack 后改「装配管长」再插入两件。",
    actionKey: "insert_middle_rod",
  },
  {
    id: "insert_fixed_beam",
    title: "插入固定梁×2",
    description:
      "从「设计模型库\\固定梁」取模板：试做目录没有则先复制，再按计算命令同一套 apply_fixed_beam_equations 改副本尺寸后插入两件（不改模型库源文件）。",
    actionKey: "insert_fixed_beam",
  },
  {
    id: "restore_mates",
    title: "重建配合",
    description:
      "按配合模板「建模工作流-前后支撑中间杆固定梁」重建（含支撑/中间杆/两根固定梁）：零件名核心匹配；面用 WL，边/点用点云后 AddMate。须在插入固定梁之后执行。",
    actionKey: "restore_mates",
  },
  {
    id: "branch_unpowered_more",
    title: "无动力后续步骤",
    description: "后续步骤待添加。",
    whenKinds: ["unpowered"],
  },
  {
    id: "branch_powered_more",
    title: "动力后续步骤",
    description: "后续步骤待添加。",
    whenKinds: ["powered"],
  },
  {
    id: "branch_lift_more",
    title: "顶升后续步骤",
    description: "后续步骤待添加。",
    whenKinds: ["lift"],
  },
];

export function buildModelingStepsForKind(
  kind: ModelingConveyorKind,
): ModelingStepDef[] {
  return MODELING_WORKFLOW_STEP_DEFS.filter(
    (s) => !s.whenKinds || s.whenKinds.includes(kind),
  );
}
