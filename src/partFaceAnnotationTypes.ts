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
};
