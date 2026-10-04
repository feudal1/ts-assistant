/** STEP 解析的跨线程结构（Worker → 主线程），字段尽量用定型数组便于结构克隆。 */

export interface StepMeshData {
  name: string;
  /** 0..1 线性 RGB，null 表示源文件未指定颜色 */
  color: [number, number, number] | null;
  positions: Float32Array;
  normals: Float32Array | null;
  indices: Uint32Array;
}

export interface StepNodeData {
  name: string;
  meshIndices: number[];
  children: StepNodeData[];
}

export interface StepParseResult {
  fileName: string;
  root: StepNodeData;
  meshes: StepMeshData[];
  /** Worker 内计的解析+网格化耗时（毫秒） */
  parseMs: number;
}

export interface StepParseRequest {
  id: number;
  fileName: string;
  buffer: ArrayBuffer;
}

export interface StepParseResponse {
  id: number;
  result?: StepParseResult;
  error?: string;
}
