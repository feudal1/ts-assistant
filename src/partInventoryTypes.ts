/** 零件库存：单条记录（按 partName + partType 唯一定位） */
export type PartInventoryItem = {
  /** 唯一 id（同 partName + partType 视为同一行） */
  id: string;
  /** 零件名称（来自 SolidWorks 装配体 BOM 行的 partName） */
  partName: string;
  /** 零件类别（钣金件 / 机加件 / 管件 / 外购件 / 标准件 / 其他） */
  partType: string;
  /** 当前库存数量（>= 0） */
  quantity: number;
  /** 可选备注（来源装配体、最近一次出入库说明等） */
  note: string;
  /** 最近一次更新时间（毫秒） */
  updatedAt: number;
  /** 最近一次创建时间（毫秒） */
  createdAt: number;
};

/** 整库快照：存到 JSON 文件 */
export type PartInventorySnapshot = {
  /** 库存条目（按 updatedAt 倒序） */
  items: PartInventoryItem[];
  /** 最近一次变更的描述（最近一次写入的消息） */
  lastMessage: string;
  /** 快照落盘时间 */
  updatedAt: number;
};

/** 增减库存：按 partName + partType 聚合应用 delta（正数入库、负数出库） */
export type PartInventoryAdjust = {
  partName: string;
  partType: string;
  /** 数量变化（正数表示入库 +N，负数表示出库 -N） */
  delta: number;
  /** 可选备注 */
  note?: string;
};

export type PartInventoryListResult = {
  success: boolean;
  message: string;
  items: PartInventoryItem[];
  updatedAt: number | null;
};

export type PartInventoryUpsertResult = {
  success: boolean;
  message: string;
  item: PartInventoryItem | null;
};

export type PartInventoryAdjustResult = {
  success: boolean;
  message: string;
  /** 实际被合并/新增的条目数 */
  affected: number;
  items: PartInventoryItem[];
};

export type PartInventoryDeleteResult = {
  success: boolean;
  message: string;
};
