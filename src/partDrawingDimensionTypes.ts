export type PartDrawingDimensionRow = {
  id: number;
  partName: string;
  filePath: string;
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
