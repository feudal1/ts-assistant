/** 手动备料：当前清单中的一条零件（按零件名唯一）。 */
export type ManualPrepItem = {
  id: number;
  partName: string;
  partType: string;
  quantity: number;
  note: string;
  /** 首次创建来源：manual | thumbnail */
  source: "manual" | "thumbnail" | string;
  thumbnailRecordId: number | null;
  partPath: string;
  createdAt: number;
  updatedAt: number;
};

/** 创建 / 加量 / 改数量 / 删除 的操作记录 */
export type ManualPrepEvent = {
  id: number;
  itemId: number | null;
  partName: string;
  action: "create" | "add" | "set" | "delete" | string;
  quantity: number | null;
  delta: number | null;
  note: string;
  source: string;
  createdAt: number;
};

/** 缩略图库中可选的零件（出图尺寸库 ∪ part_thumbnails） */
export type ManualPrepThumbnailItem = {
  partName: string;
  partType: string;
  partPath: string;
  specDimension: string;
  unfoldedDimension: string;
  hasThumbnail: boolean;
  thumbnailRecordId: number | null;
  source: string;
};

export type ManualPrepListResult = {
  success: boolean;
  message: string;
  dbPath: string;
  items: ManualPrepItem[];
};

export type ManualPrepEventsResult = {
  success: boolean;
  message: string;
  events: ManualPrepEvent[];
};

export type ManualPrepThumbnailsResult = {
  success: boolean;
  message: string;
  items: ManualPrepThumbnailItem[];
  total: number;
};

export type ManualPrepUpsertResult = {
  success: boolean;
  message: string;
  item: ManualPrepItem | null;
};

export type ManualPrepDeleteResult = {
  success: boolean;
  message: string;
};

/** 零件出现在某张整机 BOM 中的一条来源（订单/装配体） */
export type ManualPrepMachineSource = {
  exportId: number;
  assemblyPath: string;
  assemblyDisplayName: string;
  excelPath: string;
  sectionName: string;
  quantity: number;
  orderFolder: string | null;
  orderFolderName: string | null;
};

/** 该零件可用于的一种整机（按整机名汇总） */
export type ManualPrepMachineRow = {
  machineName: string;
  quantityPerMachine: number;
  quantityMin: number;
  quantityMax: number;
  categoryGroup: string;
  dimension: string;
  sourceCount: number;
  sources: ManualPrepMachineSource[];
};

export type ManualPrepMachinesResult = {
  success: boolean;
  message: string;
  partName: string;
  matchedPartNames: string[];
  machines: ManualPrepMachineRow[];
};

/** 备料计算：某整机 BOM 中的一个零件对照结果 */
export type ManualPrepCapacityPart = {
  partName: string;
  categoryGroup: string;
  dimension: string;
  quantityPerMachine: number;
  prepQuantity: number;
  canMakeCount: number;
  shortage: number;
};

/** 备料计算：一种整机可做台数与差件（同一机型可按订单分行） */
export type ManualPrepCapacityMachine = {
  machineKey: string;
  machineName: string;
  partCount: number;
  canMakeCount: number;
  missingPartCount: number;
  sourceCount: number;
  assemblyDisplayName: string;
  sectionName: string;
  orderFolderName: string;
  parts: ManualPrepCapacityPart[];
};

export type ManualPrepCapacityResult = {
  success: boolean;
  message: string;
  dbPath: string;
  prepDbPath: string;
  prepItemCount: number;
  targetUnits: number;
  makeableMachineCount: number;
  makeableUnitTotal: number;
  machines: ManualPrepCapacityMachine[];
};
