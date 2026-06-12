export type PartDrawingDimensionRow = {
  id: number;
  partName: string;
  filePath: string;
  drwPath: string;
  category: string;
  specDimension: string;
  unfoldedDimension: string;
  surfaceArea: number | null;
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
