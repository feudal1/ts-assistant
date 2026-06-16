import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi, isElectron } from "./electronApi";
import {
  ASSEMBLY_REFRESH_RECORD_DB_PATH,
  BRIDGE_ACTION_EXPORT_ASSEMBLY_REFRESH_RECORDS_EXCEL,
} from "./assemblyRefreshRecordPaths";
import type { AssemblyRefreshRecordExportResult } from "./assemblyRefreshRecordTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

export async function exportAssemblyRefreshRecordsExcel(options: {
  excelPath: string;
  search?: string;
  limit?: number;
}): Promise<AssemblyRefreshRecordExportResult> {
  const excelPath = options.excelPath.trim();
  if (!excelPath) {
    return { success: false, message: "未选择保存路径" };
  }

  const search = (options.search ?? "").trim();
  const limit = Math.min(Math.max(options.limit ?? 5000, 1), 5000);

  if (isElectron()) {
    const api = getElectronApi();
    if (api?.exportAssemblyRefreshRecordsExcel) {
      try {
        const res = await api.exportAssemblyRefreshRecordsExcel({
          excelPath,
          dbPath: ASSEMBLY_REFRESH_RECORD_DB_PATH,
          search,
          limit,
        });
        if (res.success) {
          return res;
        }
      } catch {
        // 回退 SW 桥
      }
    }
  }

  if (isSwBridgeAvailable()) {
    try {
      const res: SwCommandBridgeResult = await swBridgeRequest(
        {
          action: BRIDGE_ACTION_EXPORT_ASSEMBLY_REFRESH_RECORDS_EXCEL,
          excelPath,
          search,
          limit,
        },
        { userInitiated: true },
      );
      return {
        success: res.success,
        message: res.message || (res.success ? "已导出" : "导出失败"),
        excelPath: res.assemblyRefreshRecordExportPath ?? excelPath,
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
      };
    }
  }

  return {
    success: false,
    message: "无法导出：请使用 Electron 桌面版或启动 SolidWorks 插件命令桥",
  };
}
