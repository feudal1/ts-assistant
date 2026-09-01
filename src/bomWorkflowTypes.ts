export const BOM_WORKFLOW_DEFAULT_DB = "E:\\my_data\\bom_workflow.db";

export const PRODUCTION_STATUS_DEFAULT = "未提交";

export const SHEET_METAL_PRODUCTION_STATUSES = [
  "未提交",
  "已下料折弯",
  "已喷漆入库",
] as const;

export const PURCHASED_PRODUCTION_STATUSES = ["未提交", "已提交", "已入库"] as const;

export const PIPE_PRODUCTION_STATUSES = [
  "未提交",
  "已提交",
  "已焊接",
  "已喷漆入库",
] as const;

export type BomWorkflowExport = {
  id: number;
  assemblyPath: string;
  exportType: string;
  excelPath: string;
  assemblyDisplayName: string;
  exportedAt: string;
  /** 流程大厅：整张零件 BOM 表是否已勾选完成（备料时排除） */
  workflowComplete?: boolean;
};

/** 流程大厅 · 零件 BOM 表列表行 */
export type PartBomExportListRow = {
  exportId: number;
  assemblyPath: string;
  assemblyDisplayName: string;
  excelPath: string;
  exportType: string;
  exportedAt: string;
  workflowComplete: boolean;
  itemCount: number;
  completedItemCount: number;
  /** 订单/散件/打包机 下一级文件夹（若路径可解析） */
  orderFolder: string | null;
  orderFolderName: string | null;
};

/** 备料汇总：零件 → 来自哪些整机/装配体 */
export type PartBomMaterialSource = {
  exportId: number;
  assemblyPath: string;
  assemblyDisplayName: string;
  excelPath: string;
  /** Excel 分页 / 整机名；空或「全部」表示未分段 */
  sectionName: string;
  quantity: number;
  orderFolder: string | null;
  orderFolderName: string | null;
};

export type PartBomMaterialAggregateRow = {
  partName: string;
  categoryGroup: string;
  totalQuantity: number;
  /** 规格/展开尺寸（同零件多来源时合并去重） */
  dimension: string;
  sources: PartBomMaterialSource[];
};

export type PartBomExportListResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  rows?: PartBomExportListRow[];
};

export type PartBomMaterialAggregateResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  incompleteExportCount?: number;
  rows?: PartBomMaterialAggregateRow[];
};

/** 整机目录 BOM：未完成表「目录」页整机 → 来自哪些订单/装配体 */
export type PartBomMachineCatalogSource = {
  exportId: number;
  assemblyPath: string;
  assemblyDisplayName: string;
  excelPath: string;
  /** 该订单装配体中的套数 */
  quantity: number;
  orderFolder: string | null;
  orderFolderName: string | null;
  categoryGroup: string;
  dimension: string;
  paintStatus: string;
  paintColor: string;
};

export type PartBomMachineCatalogAggregateRow = {
  machineName: string;
  categoryGroup: string;
  totalQuantity: number;
  dimension: string;
  paintStatus: string;
  paintColor: string;
  sources: PartBomMachineCatalogSource[];
};

export type PartBomMachineCatalogAggregateResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  incompleteExportCount?: number;
  rows?: PartBomMachineCatalogAggregateRow[];
};

export type BomWorkflowItemChild = {
  partName: string;
  quantity: number;
  dimension: string;
  categoryGroup: string;
  paintStatus: string;
  paintColor: string;
};

export type BomWorkflowItem = {
  id: number;
  exportId: number;
  rowIndex: number;
  partName: string;
  quantity: number;
  dimension: string;
  categoryGroup: string;
  paintStatus: string;
  paintColor: string;
  productionStatus: string;
  /** Excel 分页名（目录 / 整机 sheet 名） */
  sectionName?: string;
  /** 组合件 / 喷漆子装配体内部子件（主表不展开，UI 可点开） */
  children?: BomWorkflowItemChild[];
  childCount?: number;
  /** 零件/装配体模型文件完整路径（自选下料桥接行携带；用于缩略图按路径精确匹配） */
  partPath?: string;
  /** 按时间倒序：何时变更为何状态 */
  statusHistory: BomWorkflowStatusLogEntry[];
  /** 后端预判：是否在 part_drawing_dimensions / part_thumbnails 库中存在该零件的缩略图。 */
  hasThumbnail?: boolean;
  /** 后端 part_drawing_dimensions 库记录 id；可走 /api/part-drawing-dimension-thumbnail?id=... 拉图。 */
  thumbnailRecordId?: number | null;
  thumbnailSource?: string;
};

export type BomWorkflowStatusLogEntry = {
  id: number;
  productionStatus: string;
  changedAt: string;
};

export type BomWorkflowQueryResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  export?: BomWorkflowExport | null;
  items?: BomWorkflowItem[];
  pages?: Array<{ name: string; items: BomWorkflowItem[] }>;
};

export type BomWorkflowUpdateResult = {
  success: boolean;
  message: string;
  changed?: number;
  logEntry?: BomWorkflowStatusLogEntry | null;
  workflowComplete?: boolean;
};

/** 是否写入状态变更流水（跳过重复状态；默认状态首次导入不写） */
export function shouldAppendProductionStatusLog(
  previousStatus: string,
  nextStatus: string,
  options?: { allowInitialDefault?: boolean },
): boolean {
  const prev = (previousStatus ?? "").trim();
  const next = (nextStatus ?? "").trim();
  if (!next || prev === next) {
    return false;
  }
  if (!options?.allowInitialDefault && !prev && next === PRODUCTION_STATUS_DEFAULT) {
    return false;
  }
  return true;
}

export function formatStatusHistoryLabel(entry: BomWorkflowStatusLogEntry): string {
  const at = (entry.changedAt ?? "").trim() || "—";
  return `${at} → ${entry.productionStatus}`;
}

export function statusHistoryTooltip(entries: BomWorkflowStatusLogEntry[]): string {
  if (!entries.length) {
    return "尚无状态变更记录";
  }
  return entries.map(formatStatusHistoryLabel).join("\n");
}

export const PRODUCTION_CATEGORY_ORDER = [
  "钣金",
  "方管",
  "机加",
  "外购",
  "喷漆",
  "焊接件",
  "装配体",
  "组合件",
  "其他",
] as const;

export function productionCategoryRank(categoryGroup: string): number {
  const c = (categoryGroup ?? "").trim();
  const idx = PRODUCTION_CATEGORY_ORDER.findIndex(
    (x) => x.toLowerCase() === c.toLowerCase(),
  );
  return idx >= 0 ? idx : PRODUCTION_CATEGORY_ORDER.length;
}

/**
 * 规格/展开尺寸比较（如 8x200x500）：按数字分量升序，空尺寸靠后。
 * 备料汇总：同类内先按尺寸再按零件名。
 */
export function compareSpecDimension(a: string, b: string): number {
  const da = (a ?? "").trim();
  const db = (b ?? "").trim();
  if (!da && !db) return 0;
  if (!da) return 1;
  if (!db) return -1;
  const numsA = da.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const numsB = db.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const n = Math.max(numsA.length, numsB.length);
  for (let i = 0; i < n; i++) {
    const xa = numsA[i];
    const xb = numsB[i];
    if (xa === undefined && xb === undefined) break;
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    if (xa !== xb) return xa - xb;
  }
  return da.localeCompare(db, "zh-CN", { numeric: true, sensitivity: "base" });
}

export function productionStatusOptions(categoryGroup: string): readonly string[] {
  const c = (categoryGroup ?? "").trim();
  if (c === "钣金") return SHEET_METAL_PRODUCTION_STATUSES;
  if (c === "方管") return PIPE_PRODUCTION_STATUSES;
  if (c === "外购") return PURCHASED_PRODUCTION_STATUSES;
  return PURCHASED_PRODUCTION_STATUSES;
}

export function defaultProductionStatus(_categoryGroup?: string): string {
  return PRODUCTION_STATUS_DEFAULT;
}

export function finalProductionStatus(categoryGroup: string): string {
  const c = (categoryGroup ?? "").trim();
  if (c === "钣金" || c === "方管") return "已喷漆入库";
  if (c === "外购") return "已入库";
  return "已入库";
}

export function coerceProductionStatus(categoryGroup: string, raw: string): string {
  const text = (raw ?? "").trim();
  const options = productionStatusOptions(categoryGroup);
  if (text && options.includes(text as (typeof options)[number])) {
    return text;
  }
  return defaultProductionStatus(categoryGroup);
}

export function productionStatusRank(categoryGroup: string, status: string): number {
  const options = productionStatusOptions(categoryGroup);
  const idx = options.indexOf(coerceProductionStatus(categoryGroup, status) as (typeof options)[number]);
  return idx >= 0 ? idx : options.length;
}

export function isProductionComplete(categoryGroup: string, status: string): boolean {
  return coerceProductionStatus(categoryGroup, status) === finalProductionStatus(categoryGroup);
}

export function migrateLegacyIsProduced(categoryGroup: string, isProduced: boolean): string {
  return isProduced ? finalProductionStatus(categoryGroup) : defaultProductionStatus(categoryGroup);
}

export function sortBomWorkflowItems(items: BomWorkflowItem[]): BomWorkflowItem[] {
  return [...items].sort((a, b) => {
    const cat = productionCategoryRank(a.categoryGroup) - productionCategoryRank(b.categoryGroup);
    if (cat !== 0) return cat;
    const status =
      productionStatusRank(a.categoryGroup, a.productionStatus) -
      productionStatusRank(b.categoryGroup, b.productionStatus);
    if (status !== 0) return status;
    return a.partName.localeCompare(b.partName, "zh-CN");
  });
}

export function mapExcelCategoryToGroup(raw: string, exportType: string): string {
  const t = (raw ?? "").trim();
  if (t) {
    if (t.includes("钣金")) return "钣金";
    if (t.includes("管件") || t.includes("方管")) return "方管";
    if (t.includes("机加")) return "机加";
    if (t.includes("外购")) return "外购";
    if (t.includes("组合") || t.includes("装配")) return "装配体";
    return t;
  }
  const et = (exportType ?? "").trim();
  if (et === "喷漆" || et === "装配体层级表") return "喷漆";
  if (et.includes("钣金")) return "钣金";
  if (et.includes("管件") || et.includes("方管")) return "方管";
  if (et.includes("机加")) return "机加";
  return "其他";
}
