/**
 * STEP 解析 Worker：occt-import-js（OpenCascade WASM）在这里加载和网格化，
 * 主线程只收定型数组。wasm 十几 MB，Worker 首次被创建才加载，不碰应用启动。
 * 懒加载与消息协议对齐 feudal3dSolid.worker.ts。
 */
import occtimportjs from "occt-import-js";
import wasmUrl from "occt-import-js/dist/occt-import-js.wasm?url";
import type { OcctImportNode } from "occt-import-js";
import type { StepNodeData, StepParseRequest, StepParseResponse, StepParseResult } from "./stepParseTypes";

/** 输出毫米；弦高按包围盒 0.1% 控制，角度 0.3 rad，预览精度与文件大小的折中。 */
const TRIANGULATION = {
  linearUnit: "millimeter",
  linearDeflectionType: "bounding_box_ratio",
  linearDeflection: 0.001,
  angularDeflection: 0.3,
} as const;

const ready = occtimportjs({ locateFile: () => wasmUrl });

/** occt 节点结构（meshes）换成主线程协议（meshIndices），层级原样保留 */
function stepNode(node: OcctImportNode): StepNodeData {
  return { name: node.name, meshIndices: node.meshes, children: node.children.map(stepNode) };
}

self.onmessage = async (event: MessageEvent<StepParseRequest>) => {
  const { id, fileName, buffer } = event.data;
  const started = performance.now();
  try {
    const occt = await ready;
    const parsed = occt.ReadStepFile(new Uint8Array(buffer), TRIANGULATION);
    if (!parsed.success) throw new Error("STEP 解析失败：文件为空、损坏或不是 STEP 格式");
    const result: StepParseResult = {
      fileName,
      root: stepNode(parsed.root),
      meshes: parsed.meshes.map((mesh) => ({
        name: mesh.name,
        color: mesh.color ?? null,
        positions: Float32Array.from(mesh.attributes.position.array),
        normals: mesh.attributes.normal ? Float32Array.from(mesh.attributes.normal.array) : null,
        indices: Uint32Array.from(mesh.index.array),
      })),
      parseMs: Math.round(performance.now() - started),
    };
    self.postMessage({ id, result } satisfies StepParseResponse);
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies StepParseResponse);
  }
};
