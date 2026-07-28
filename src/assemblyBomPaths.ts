/** 与 C# BomWorkflowDatabase.DefaultDbPath 一致 */
export const BOM_WORKFLOW_DB_PATH = "E:\\my_data\\bom_workflow.db";

/** 与 C# AssemblyRefreshRecordDatabase.DefaultDbPath 一致 */
export const ASSEMBLY_REFRESH_RECORD_DB_PATH_API =
  "E:\\my_data\\assembly_refresh_records.db";

/** 与 C# BomExportHistoryRecorder 一致：AppData\<插件子目录>\bom_export_history_latest.json */
export const PLUGIN_APPDATA_SUBDIR = "work-project-helper";
export const BOM_EXPORT_HISTORY_LATEST_FILENAME = "bom_export_history_latest.json";

/** chat-proxy 端点（与 server/chat-proxy.mjs 中实现的路由一致） */
export const ASSEMBLY_BOM_LIST_API_PATH = "/api/assembly-bom-list" as const;
export const ASSEMBLY_BOM_DETAIL_API_PATH = "/api/assembly-bom-detail" as const;
export const ASSEMBLY_BOM_SYNC_API_PATH = "/api/assembly-bom-sync-from-excel" as const;
export const ASSEMBLY_BOM_COMPUTE_PAINT_BOM_API_PATH = "/api/assembly-bom-compute-paint-bom" as const;
export const ASSEMBLY_BOM_THUMBNAIL_API_PATH = "/api/assembly-bom-thumbnail" as const;
export const ASSEMBLY_BOM_ITEM_THUMBNAIL_API_PATH = "/api/assembly-bom-item-thumbnail" as const;

/** SW 桥 action 名（与插件实现对齐） */
export const BRIDGE_ACTION_LIST_ASSEMBLY_PART_FILE_PATHS =
  "list_assembly_part_file_paths" as const;
export const BRIDGE_ACTION_OPEN_DOCUMENT = "open_document" as const;
export const BRIDGE_ACTION_EXPORT_BOM_ASSEMBLY_HIERARCHICAL =
  "export_bom_assembly_hierarchical" as const;
export const BRIDGE_ACTION_EXPORT_BOM_PAINT_UNIT_PARTS =
  "export_bom_paint_unit_parts" as const;
