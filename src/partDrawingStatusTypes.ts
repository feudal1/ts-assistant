/** 与插件 BridgePartDrawingRow / part_drawing_status_latest.json 字段对齐 */
export type PartDrawingRow = {
  partName: string;
  partType: string;
  dimension: string;
  /** 工程图列（原「是否出图」；取值如 已出图 / 未出图） */
  engineeringDrawing: string;
  /** 与零件同目录的 .slddrw 是否存在；取值：有SLDDRW / 无SLDDRW */
  hasSlddrw: string;
  /** 展开列：是否已在零件目录下导出展开 DWG */
  expanded: string;
  quantity: string;
  /** K 因子展开检查错误摘要；无错误为空字符串 */
  checkError?: string;
  /** 兼容旧 JSON / 旧桥接字段；新数据请用 engineeringDrawing */
  isDrawn?: string;
};

export type PartDrawingStatusSnapshot = {
  updatedAt: number;
  assemblyPath: string;
  parts: PartDrawingRow[];
};
