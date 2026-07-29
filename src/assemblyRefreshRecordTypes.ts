export type AssemblyRefreshRecordExportResult = {
  success: boolean;
  message: string;
  excelPath?: string;
};

export type AssemblyRefreshRecordRow = {
  assemblyName: string;
  assemblyPath: string;
  /** 最近更新（导出零件/喷漆 BOM 或刷新模型时写入；列表优先展示） */
  lastRefreshedAt?: string;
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
