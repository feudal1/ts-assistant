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
  partCategoryType?: string;
  topologyRegistered?: boolean;
  bboxLengthMm?: number;
  bboxWidthMm?: number;
  bboxHeightMm?: number;
};

export type MateTemplatePartTopologyRow = {
  componentName: string;
  componentPath: string;
  /** 功能构件类型（如 支撑板、直滚筒固定梁-短） */
  partCategoryType: string;
  /** 基础型材：方管 / 钣金件 / 机加件 */
  baseProfileType?: string;
  topologyRegistered: boolean;
  topologyPartRegistered: boolean;
  bboxLengthMm: number;
  bboxWidthMm: number;
  bboxHeightMm: number;
};

export type TopologyPartCategorySummary = {
  categoryName: string;
  samplePartName: string;
  /** 该功能构件类型的代表基础型材 */
  baseProfile?: string;
  thumbnailBase64?: string;
};

/** 拓扑库已注册零件（list_topology_registered_parts） */
export type TopologyRegisteredPartRow = {
  partName: string;
  filePath: string;
  functionalComponentType: string;
  baseProfileType: string;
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

export type MateTemplateRow = {
  id: string;
  templateName: string;
  assemblyPath: string;
  assemblyName: string;
  updatedAt: number;
  mateCount: number;
};

export type MateAnnotationSnapshot = {
  templateId: string;
  templateName: string;
  /** 采集配合模板时的来源装配体路径（非当前目标装配体绑定） */
  assemblyPath: string;
  assemblyName: string;
  updatedAt: number;
  mates: RegisteredMateRow[];
};

/** 当前装配体特征树配合（list_assembly_mates） */
export type AssemblyMateRow = {
  mateName: string;
  mateType: string;
  alignment: string;
  suppressed: boolean;
  errorCode: number;
  isError: boolean;
};

/** 装配体零件点云（sample_assembly_mate_point_cloud_preview） */
export type AssemblyComponentPointCloudRow = {
  componentName: string;
  componentPath: string;
  /** 配合面核对：SolidWorks 导出的零件局部坐标 GLB 缓存。 */
  glbPath?: string;
  points?: number[][];
  /** 每个面片实体独立采样的点组；快速预览时按实体连线。 */
  bodyPointGroups?: number[][][];
  /** 命中配合模板（有 Mate 记录） */
  isAnnotated: boolean;
  /** 已在拓扑库注册 */
  topologyRegistered?: boolean;
  /** 功能构件类型（同类型预览同色） */
  partCategoryType?: string;
  /** 零件坐标系下的包围盒最小/最大角点 [x,y,z]（毫米，两位小数） */
  partBBoxMin?: number[];
  partBBoxMax?: number[];
  /** 装配体坐标系下的包围盒最小/最大角点 [x,y,z]（毫米，两位小数） */
  assemblyBBoxMin?: number[];
  assemblyBBoxMax?: number[];
  /** 零件外形三角网格（面片体没有 B-rep 顶点时用这个画灰色外形） */
  meshVertices?: number[][];
  meshIndices?: number[];
};
