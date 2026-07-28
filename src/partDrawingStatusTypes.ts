/** 零件出图页「零件类型」展示：钣金件展开错误并入钣金件（BOM Excel 仍保留细分类别）。 */
export function normalizePartDrawingDisplayType(partType: string): string {
  const t = (partType ?? "").trim();
  if (t === "钣金件展开错误") return "钣金件";
  return t;
}

/** 类型筛选下拉固定项（与 BOM「类别」列一致；动态行中其它类别也会并入）。 */
export const PART_DRAWING_KNOWN_TYPES = [
  "钣金件",
  "管件",
  "机加件",
  "组合件",
  "其他",
  "外购件",
] as const;

export function isSheetMetalDrawingPartType(partType: string): boolean {
  const t = normalizePartDrawingDisplayType(partType);
  return t === "钣金件";
}

export function formatExpandedStatusForPartType(
  partType: string,
  expanded: string,
): string {
  if (!isSheetMetalDrawingPartType(partType)) {
    return "—";
  }
  return expanded || "未展开";
}

/** 与插件 BridgePartDrawingRow / part_drawing_status_latest.json 字段对齐 */
export type PartDrawingRow = {
  partName: string;
  partType: string;
  /** 钣金件为切割清单展开尺寸；其它类别为规格尺寸 */
  dimension: string;
  /** DWG 列（界面列名「DWG」；取值如 已出图 / 未出图；按装配体侧 DWG 扫描） */
  engineeringDrawing: string;
  /** 与零件同目录的 .slddrw 是否存在；取值：有SLDDRW / 无SLDDRW */
  hasSlddrw: string;
  /** 展开列：是否已在零件目录下导出展开 DWG */
  expanded: string;
  quantity: string;
  /** K 因子展开检查错误摘要；无错误为空字符串 */
  checkError?: string;
  /** 零件 .sldprt/.sldasm 完整路径（刷新后写入缓存） */
  partPath?: string;
  /** 与零件同目录的 .slddrw 完整路径；无工程图时为空 */
  drawingPath?: string;
  /** 用户手动标记（零件出图状态页） */
  marked?: boolean;
  /** 兼容旧 JSON / 旧桥接字段；新数据请用 engineeringDrawing */
  isDrawn?: string;
};

/** 与插件 BridgeAssemblyPartFileRow / list_assembly_part_file_paths 对齐 */
export type AssemblyPartFileRow = {
  partName: string;
  partType: string;
  quantity: string;
  partPath: string;
  drawingPath: string;
  hasDrawing: boolean;
};

export type PartDrawingStatusSnapshot = {
  updatedAt: number;
  assemblyPath: string;
  parts: PartDrawingRow[];
};
