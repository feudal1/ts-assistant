export type RegisteredMateEntityRow = {
  componentName: string;
  componentPath: string;
  entityType: string;
  recordMode: "topology" | "pointcloud" | string;
  bodyName: string;
  faceIndex: number;
  faceType: string;
  wlLabel: string;
  area: number;
  pointCount: number;
  /** 装配坐标系 [x,y,z]（毫米）；仅 pointcloud 模式有值 */
  points?: number[][];
};

export type RegisteredMateRow = {
  mateName: string;
  mateType: string;
  alignment: string;
  mateValue?: number;
  mateValueUnit: string;
  registeredAt: string;
  entities: RegisteredMateEntityRow[];
};

export type MateAnnotationSnapshot = {
  assemblyPath: string;
  assemblyName: string;
  updatedAt: number;
  mates: RegisteredMateRow[];
};

/** 装配体零件点云（sample_assembly_mate_point_cloud_preview） */
export type AssemblyComponentPointCloudRow = {
  componentName: string;
  componentPath: string;
  points?: number[][];
  isAnnotated: boolean;
};
