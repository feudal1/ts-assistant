/** 与插件 BridgePartDrawingRow / part_drawing_status_latest.json 字段对齐 */
export type PartDrawingRow = {
  partName: string;
  partType: string;
  dimension: string;
  isDrawn: string;
  quantity: string;
};

export type PartDrawingStatusSnapshot = {
  updatedAt: number;
  assemblyPath: string;
  parts: PartDrawingRow[];
};
