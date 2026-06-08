import { PLUGIN_APPDATA_SUBDIR } from "./partDrawingStatusPaths";

export const BOM_EXPORT_HISTORY_LATEST_FILENAME = "bom_export_history_latest.json";

export const BRIDGE_ACTION_READ_BOM_EXPORT_HISTORY_LATEST =
  "read_bom_export_history_latest" as const;

export const BOM_EXPORT_HISTORY_RELATIVE_TO_APPDATA = `${PLUGIN_APPDATA_SUBDIR}\\${BOM_EXPORT_HISTORY_LATEST_FILENAME}`;

export function buildBomExportHistoryLatestJsonFullPath(appDataDir: string): string {
  const trimmed = (appDataDir ?? "").trim().replace(/[/\\]+$/, "");
  if (!trimmed) {
    return `${PLUGIN_APPDATA_SUBDIR}\\${BOM_EXPORT_HISTORY_LATEST_FILENAME}`;
  }
  return `${trimmed}\\${PLUGIN_APPDATA_SUBDIR}\\${BOM_EXPORT_HISTORY_LATEST_FILENAME}`;
}

export async function resolveBomExportHistoryLatestJsonPath(getPath: {
  (name: "appData"): Promise<string>;
}): Promise<string | null> {
  try {
    const appData = await getPath("appData");
    if (!appData?.trim()) return null;
    return buildBomExportHistoryLatestJsonFullPath(appData);
  } catch {
    return null;
  }
}
