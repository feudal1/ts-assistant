/**
 * 与插件 `PartDrawingStatusPublisher.LatestJsonPath` 一致：
 * `%AppData%`（Windows 下为 Roaming）\SolidWorksAddinStudy\part_drawing_status_latest.json
 * Electron `app.getPath("appData")` 与此目录对齐。
 */
export const PLUGIN_APPDATA_SUBDIR = "SolidWorksAddinStudy";

export const PART_DRAWING_STATUS_LATEST_FILENAME = "part_drawing_status_latest.json";

/** 命令桥 POST body 的 `action`，仅读落盘 JSON，不打开 SolidWorks（与 CommandBridgeServer 一致）。 */
export const BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST =
  "read_part_drawing_status_latest" as const;

/** 标记/取消标记零件出图状态行（写项目库与 assistant JSON）。 */
export const BRIDGE_ACTION_SET_PART_DRAWING_MARK = "set_part_drawing_mark" as const;

/** 清除出图状态：删最新快照 JSON 与当前装配体持久化项目、清空绑定装配体；之后复制工程图（copyfile）不再把 DWG 额外复制到订单文件夹。 */
export const BRIDGE_ACTION_CLEAR_PART_DRAWING_STATUS = "clear_part_drawing_status" as const;

/** 相对 AppData 根的路径片段，用于界面说明。 */
export const PART_DRAWING_STATUS_RELATIVE_TO_APPDATA = `${PLUGIN_APPDATA_SUBDIR}\\${PART_DRAWING_STATUS_LATEST_FILENAME}`;

export function buildPartDrawingStatusLatestJsonFullPath(appDataDir: string): string {
  const trimmed = (appDataDir ?? "").trim().replace(/[/\\]+$/, "");
  if (!trimmed) {
    return `${PLUGIN_APPDATA_SUBDIR}\\${PART_DRAWING_STATUS_LATEST_FILENAME}`;
  }
  return `${trimmed}\\${PLUGIN_APPDATA_SUBDIR}\\${PART_DRAWING_STATUS_LATEST_FILENAME}`;
}

/** 在渲染进程通过 Electron IPC `getPath("appData")` 解析完整落盘路径。 */
export async function resolvePartDrawingStatusLatestJsonPath(getPath: {
  (name: "appData"): Promise<string>;
}): Promise<string | null> {
  try {
    const appData = await getPath("appData");
    if (!appData?.trim()) return null;
    return buildPartDrawingStatusLatestJsonFullPath(appData);
  } catch {
    return null;
  }
}
