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
