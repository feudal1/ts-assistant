export type ExcelPreviewResult = {
  success: boolean;
  message: string;
  sheetName?: string;
  headers?: string[];
  rows?: string[][];
  totalRows?: number;
  truncated?: boolean;
};
