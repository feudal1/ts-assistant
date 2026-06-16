/** 与插件 AppData JSON bom_export_history_latest.json 对齐 */
export interface BomExportHistoryEntry {
  id: string;
  exportedAt: number;
  assemblyPath: string;
  exportType: string;
  excelPath: string;
  success: boolean;
}

export interface BomExportHistorySnapshot {
  updatedAt: number;
  entries: BomExportHistoryEntry[];
}

export function normalizeBomExportHistoryEntry(raw: unknown): BomExportHistoryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const exportedAt = typeof o.exportedAt === "number" ? o.exportedAt : 0;
  const excelPath = typeof o.excelPath === "string" ? o.excelPath.trim() : "";
  if (!excelPath) return null;
  return {
    id: typeof o.id === "string" ? o.id : "",
    exportedAt,
    assemblyPath: typeof o.assemblyPath === "string" ? o.assemblyPath : "",
    exportType: typeof o.exportType === "string" ? o.exportType : "",
    excelPath,
    success: typeof o.success === "boolean" ? o.success : true,
  };
}

export function parseBomExportHistoryFileJson(text: string): BomExportHistorySnapshot | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const root = parsed as Record<string, unknown>;
    const rawEntries = Array.isArray(root.entries) ? root.entries : [];
    const entries = rawEntries
      .map((e) => normalizeBomExportHistoryEntry(e))
      .filter((e): e is BomExportHistoryEntry => e != null);
    return {
      updatedAt: typeof root.updatedAt === "number" ? root.updatedAt : 0,
      entries,
    };
  } catch {
    return null;
  }
}

/** 插件 exportType 字段 → 界面展示名 */
export function bomExportTypeLabel(exportType: string): string {
  const t = (exportType ?? "").trim();
  const map: Record<string, string> = {
    管件: "方管 BOM",
    机加件: "机加 BOM",
    钣金件工程图: "钣金工程图 BOM",
    钣金件下料: "钣金下料 BOM",
    装配体: "装配体 BOM",
    零件: "零件 BOM",
    喷漆: "喷漆 BOM",
    喷漆单位零件BOM: "零件 BOM（喷漆单位）",
    多装配体层级合并: "层级合并 BOM",
    装配体层级表: "喷漆 BOM",
  };
  return map[t] ?? (t || "BOM");
}
