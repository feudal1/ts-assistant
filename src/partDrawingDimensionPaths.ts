/** 与 C# PartDrawingDimensionDatabase.DefaultDbPath 一致；可经 VITE_PART_DRAWING_DIMENSION_DB_PATH 覆盖为公网地址 */
export const PART_DRAWING_DIMENSION_DB_PATH =
  import.meta.env.VITE_PART_DRAWING_DIMENSION_DB_PATH ||
  "E:\\my_data\\part_drawing_dimensions.db";

export const BRIDGE_ACTION_READ_PART_DRAWING_DIMENSIONS =
  "read_part_drawing_dimensions" as const;

export const BRIDGE_ACTION_EXPORT_PART_DRAWING_DIMENSIONS_BOM_EXCEL =
  "export_part_drawing_dimensions_bom_excel" as const;

export const BRIDGE_ACTION_UPDATE_PART_DRAWING_DIMENSION_QUANTITY =
  "update_part_drawing_dimension_quantity" as const;

export const BRIDGE_ACTION_UPDATE_PART_DRAWING_DIMENSION_IS_CUT =
  "update_part_drawing_dimension_is_cut" as const;

export const BRIDGE_ACTION_READ_PART_DRAWING_DIMENSION_THUMBNAIL =
  "read_part_drawing_dimension_thumbnail" as const;

export const PART_DRAWING_DIMENSION_THUMBNAIL_API_PATH =
  "/api/part-drawing-dimension-thumbnail" as const;

export const PART_DRAWING_DIMENSIONS_API_PATH = "/api/part-drawing-dimensions" as const;

export const PART_DRAWING_DIMENSIONS_UPDATE_IS_CUT_API_PATH =
  "/api/part-drawing-dimensions/update-is-cut" as const;

export const PART_DRAWING_DIMENSIONS_FILE_API_PATH =
  "/api/part-drawing-dimension-file" as const;
