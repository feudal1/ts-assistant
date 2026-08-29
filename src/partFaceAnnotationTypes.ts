export type PartFaceLabeledPartRow = {
  partName: string;
  filePath: string;
  labeledCount: number;
};

export type PartFaceCategoryRow = {
  name: string;
  toleranceUpper: number | null;
  toleranceLower: number | null;
  toleranceText: string;
};

export type PartFaceLoopRow = {
  isOuter: boolean;
  points: number[][];
};

export type PartFaceCloudRow = {
  partName: string;
  partPath: string;
  bodyName: string;
  bodyFullName?: string;
  faceIndex: number;
  faceType: string;
  areaMm2: number;
  points?: number[][];
  pointCount?: number;
  loops?: PartFaceLoopRow[];
  meshVertices?: number[][];
  meshIndices?: number[];
  faceLabel: string;
  predictedFaceLabel?: string;
  predictedSimilarity?: number;
  predictedFromPartName?: string;
  /** 配合面核对等预览指定颜色；有值时优先于标签调色 */
  colorHex?: string;
  /** 配合面核对中的零件面片外形：只作为半透明底图，不参与选面。 */
  isBackground?: boolean;
};
