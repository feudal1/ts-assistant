import { PLUGIN_APPDATA_SUBDIR } from "./partDrawingStatusPaths";

export const MATE_ANNOTATION_LATEST_FILENAME = "assembly_mate_annotations.json";

export const BRIDGE_ACTION_READ_MATE_ANNOTATIONS_LATEST =
  "read_mate_annotations_latest" as const;

export const BRIDGE_ACTION_LIST_MATE_ANNOTATION_TEMPLATES =
  "list_mate_annotation_templates" as const;

export const BRIDGE_ACTION_SELECT_MATE_ANNOTATION_TEMPLATE =
  "select_mate_annotation_template" as const;

export const BRIDGE_ACTION_RENAME_MATE_ANNOTATION_TEMPLATE =
  "rename_mate_annotation_template" as const;

export const BRIDGE_ACTION_CREATE_MATE_ANNOTATION_TEMPLATE =
  "create_mate_annotation_template" as const;

export const BRIDGE_ACTION_DELETE_MATE_ANNOTATION_TEMPLATE =
  "delete_mate_annotation_template" as const;

export const BRIDGE_ACTION_DELETE_MATE_ANNOTATIONS =
  "delete_mate_annotations" as const;

/** 静默采集配合（无选中=全部根配合） */
export const BRIDGE_ACTION_REGISTER_MATE_ANNOTATIONS =
  "register_mate_annotations" as const;

/** 静默按模板重建配合 */
export const BRIDGE_ACTION_RESTORE_MATE_ANNOTATIONS =
  "restore_mate_annotations" as const;

export const BRIDGE_ACTION_SAMPLE_ASSEMBLY_MATE_POINT_CLOUD_PREVIEW =
  "sample_assembly_mate_point_cloud_preview" as const;

/** 列出当前装配体特征树中的配合 */
export const BRIDGE_ACTION_LIST_ASSEMBLY_MATES = "list_assembly_mates" as const;

export const BRIDGE_ACTION_LIST_TOPOLOGY_PART_CATEGORIES =
  "list_topology_part_categories" as const;

export const BRIDGE_ACTION_LIST_TOPOLOGY_REGISTERED_PARTS =
  "list_topology_registered_parts" as const;

export const BRIDGE_ACTION_LIST_MATE_TEMPLATE_PART_TOPOLOGY =
  "list_mate_template_part_topology" as const;

export const BRIDGE_ACTION_REGISTER_PART_TO_TOPOLOGY =
  "register_part_to_topology" as const;

export const BRIDGE_ACTION_BIND_PART_CATEGORY = "bind_part_category" as const;

export const BRIDGE_ACTION_REGISTER_MATE_TEMPLATE_PARTS_TO_TOPOLOGY =
  "register_mate_template_parts_to_topology" as const;

export const BRIDGE_ACTION_EXPORT_TOPOLOGY_TRAINING_DATASET =
  "export_topology_training_dataset" as const;

export const TOPOLOGY_TRAINING_EXPORT_RELATIVE_TO_APPDATA =
  `${PLUGIN_APPDATA_SUBDIR}\\topology_training_export.json`;

export const MATE_ANNOTATION_RELATIVE_TO_APPDATA = `${PLUGIN_APPDATA_SUBDIR}\\${MATE_ANNOTATION_LATEST_FILENAME}`;

export function buildMateAnnotationLatestJsonFullPath(appDataDir: string): string {
  const trimmed = (appDataDir ?? "").trim().replace(/[/\\]+$/, "");
  if (!trimmed) {
    return `${PLUGIN_APPDATA_SUBDIR}\\${MATE_ANNOTATION_LATEST_FILENAME}`;
  }
  return `${trimmed}\\${PLUGIN_APPDATA_SUBDIR}\\${MATE_ANNOTATION_LATEST_FILENAME}`;
}

export async function resolveMateAnnotationLatestJsonPath(api: {
  getPath: (name: "appData") => Promise<string>;
}): Promise<string | null> {
  try {
    const appData = await api.getPath("appData");
    if (!appData?.trim()) return null;
    return buildMateAnnotationLatestJsonFullPath(appData);
  } catch {
    return null;
  }
}
