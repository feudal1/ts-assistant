export type PartDrawingDimensionRow = {
  id: number;
  partName: string;
  /** 工程图 DWG 完整路径（页面「DWG 路径」列） */
  filePath: string;
  /** 零件 .sldprt 完整路径（内部/旧库兼容） */
  partPath?: string;
  drwPath: string;
  category: string;
  specDimension: string;
  unfoldedDimension: string;
  surfaceArea: number | null;
  thicknessMm: number | null;
  isStainless: boolean;
  materialDisplay: string;
  massKg: string;
  quantity: number;
  isCut: boolean;
  hasThumbnail: boolean;
  /** 是否喷漆件（出图解析 + 喷漆件向量库补全） */
  isPainted: boolean;
  /** 喷漆颜色；无具体颜色但 isPainted 时为「喷漆」 */
  paintColor: string;
  assemblyPath: string;
  source: string;
  createdAt: string;
};

export type PartDrawingDimensionQueryResult = {
  success: boolean;
  message: string;
  dbPath: string;
  rows: PartDrawingDimensionRow[];
};

export type PartDrawingDimensionExportResult = {
  success: boolean;
  message: string;
  excelPath?: string;
};

export type PartDrawingDimensionUpdateQuantityResult = {
  success: boolean;
  message: string;
};

export type PartDrawingDimensionUpdateIsCutResult = {
  success: boolean;
  message: string;
};
