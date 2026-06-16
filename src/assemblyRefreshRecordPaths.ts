export const ASSEMBLY_REFRESH_RECORD_DB_PATH = "E:\\my_data\\assembly_refresh_records.db";

export const BRIDGE_ACTION_EXPORT_ASSEMBLY_REFRESH_RECORDS_EXCEL =
  "export_assembly_refresh_records_excel" as const;

export function buildDefaultAssemblyRefreshExportFileName(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `装配体刷新记录_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.xlsx`;
}
