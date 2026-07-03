export type AssemblyRefreshRecordExportResult = {
  success: boolean;
  message: string;
  excelPath?: string;
};

export type AssemblyRefreshRecordRow = {
  assemblyName: string;
  assemblyPath: string;
  firstRefreshedAt: string;
  /** PNG base64（无缩略图时省略） */
  thumbnailBase64?: string;
};

export type AssemblyRefreshRecordQueryResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  rows?: AssemblyRefreshRecordRow[];
};
