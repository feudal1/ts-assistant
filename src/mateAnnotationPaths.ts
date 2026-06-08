import { PLUGIN_APPDATA_SUBDIR } from "./partDrawingStatusPaths";

export const MATE_ANNOTATION_LATEST_FILENAME = "assembly_mate_annotations.json";

export const BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST =
  "read_mate_annotations_latest" as const;

export const BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW =
  "sample_assembly_mate_point_cloud_preview" as const;

export const MATE_ANNOTATION_RELATIVE_TO_APPDATA = `${PLUGIN_APPDATA_SUBDIR}\\${MATE_ANNOTATION_LATEST_FILENAME}`;

export function buildMateAnnotationLatestJsonFullPath(appDataDir: string): string {
  const trimmed = (appDataDir ?? "").trim().replace(/[/\\]+$/, "");
  if (!trimmed) {
    return `${PLUGIN_APPDATA_SUBDIR}\\${MATE_ANNOTATION_LATEST_FILENAME}`;
  }
  return `${trimmed}\\${PLUGIN_APPDATA_SUBDIR}\\${MATE_ANNOTATION_LATEST_FILENAME}`;
}

export async function resolveMateAnnotationLatestJsonPath(getPath: {
  (name: "appData"): Promise<string>;
}): Promise<string | null> {
  try {
    const appData = await getPath("appData");
    if (!appData?.trim()) return null;
    return buildMateAnnotationLatestJsonFullPath(appData);
  } catch {
    return null;
  }
}
