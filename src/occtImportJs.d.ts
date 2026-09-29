/** occt-import-js 未随包发布类型，这里只声明本项目用到的 STEP/BREP/IGES 导入面。 */
declare module "occt-import-js" {
  export interface OcctImportTriangulationParams {
    linearUnit?: "millimeter" | "centimeter" | "meter" | "inch" | "foot";
    linearDeflectionType?: "bounding_box_ratio" | "absolute_value";
    linearDeflection?: number;
    angularDeflection?: number;
  }

  export interface OcctImportMesh {
    name: string;
    /** 0..1 线性 RGB，缺省表示源文件未指定颜色 */
    color?: [number, number, number];
    brep_faces: { first: number; last: number; color: [number, number, number] | null }[];
    attributes: {
      position: { array: ArrayLike<number> };
      normal?: { array: ArrayLike<number> };
    };
    index: { array: ArrayLike<number> };
  }

  export interface OcctImportNode {
    name: string;
    meshes: number[];
    children: OcctImportNode[];
  }

  export interface OcctImportResult {
    success: boolean;
    root: OcctImportNode;
    meshes: OcctImportMesh[];
  }

  export default function occtimportjs(options?: {
    locateFile?: (path: string) => string;
  }): Promise<{
    ReadStepFile(content: Uint8Array, params: OcctImportTriangulationParams | null): OcctImportResult;
    ReadBrepFile(content: Uint8Array, params: OcctImportTriangulationParams | null): OcctImportResult;
    ReadIgesFile(content: Uint8Array, params: OcctImportTriangulationParams | null): OcctImportResult;
  }>;
}
