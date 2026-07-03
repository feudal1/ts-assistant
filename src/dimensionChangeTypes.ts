export type DimensionChangeMatchType =
  | "functional_component_contains"
  | "part_name_contains"
  | "functional_component_exact";

export type DimensionChangeRecordRow = {
  id: number;
  matchKey: string;
  matchType: DimensionChangeMatchType | string;
  featureDescription: string;
  geometryType: string;
  oldValueMm: number;
  newValueMm: number;
  toleranceMm: number;
  note: string;
  enabled: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type DimensionChangeHitRow = {
  recordId: number;
  matchKey: string;
  featureDescription: string;
  oldValueMm: number;
  newValueMm: number;
  foundDiametersMm: number[];
};

export const DIMENSION_CHANGE_DB_PATH = "E:\\my_data\\part_dimension_changes.db";

export const DIMENSION_CHANGE_MATCH_TYPE_LABELS: Record<string, string> = {
  functional_component_contains: "功能构件包含",
  part_name_contains: "零件名包含",
  functional_component_exact: "功能构件精确",
};
