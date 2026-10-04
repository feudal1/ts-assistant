/**
 * STEP 文件 → three.js 场景：解析走 feudal3dStep.worker.ts（OpenCascade WASM），
 * 主线程负责读文件、组装场景层级。只为预览，不保留精确 B-rep。
 */
import * as THREE from "three";
import type {
  StepMeshData,
  StepNodeData,
  StepParseRequest,
  StepParseResponse,
  StepParseResult,
} from "./stepParseTypes";

export class StepParseClient {
  private worker: Worker | null = null;
  private sequence = 0;
  private pending = new Map<
    number,
    { resolve: (result: StepParseResult) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();

  parse(buffer: ArrayBuffer, fileName: string): Promise<StepParseResult> {
    if (!this.worker) {
      this.worker = new Worker(new URL("./feudal3dStep.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = ({ data }: { data: StepParseResponse }) => {
        const entry = this.pending.get(data.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(data.id);
        if (data.error || !data.result) entry.reject(new Error(data.error || "STEP 解析失败"));
        else entry.resolve(data.result);
      };
      this.worker.onerror = () => this.dispose("STEP 解析器启动失败，请刷新后重试");
    }
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      // 大装配体的网格化可能以分钟计，超时兜底放宽到 5 分钟
      const timer = setTimeout(() => this.dispose("STEP 解析超时：文件可能过大或过于复杂"), 300000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.worker!.postMessage({ id, fileName, buffer } satisfies StepParseRequest, [buffer]);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  dispose(message = "已取消 STEP 解析"): void {
    this.worker?.terminate();
    this.worker = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(message));
    }
    this.pending.clear();
  }
}

let sharedClient: StepParseClient | null = null;

/** 解析本地 STEP 文件（File 对象，浏览器 / WebView2 通用，不依赖绝对路径）。 */
export async function parseStepFile(file: File): Promise<StepParseResult> {
  const buffer = await file.arrayBuffer();
  sharedClient ??= new StepParseClient();
  return sharedClient.parse(buffer, file.name);
}

/** 源文件未带颜色的实体用 CAD 常见的浅灰蓝，避免默认白色糊在浅背景里 */
const DEFAULT_STEP_COLOR = new THREE.Color("#aab2bf");

function meshObject(mesh: StepMeshData, index: number): THREE.Mesh | null {
  if (mesh.positions.length < 3 || mesh.indices.length < 3) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
  if (mesh.normals && mesh.normals.length === mesh.positions.length) {
    geometry.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
  } else {
    geometry.computeVertexNormals();
  }
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  // STEP 里个别面片绕向不统一，预览用双面渲染避免「破面黑洞」
  const material = new THREE.MeshStandardMaterial({
    color: mesh.color ? new THREE.Color(mesh.color[0], mesh.color[1], mesh.color[2]) : DEFAULT_STEP_COLOR,
    roughness: 0.72,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const object = new THREE.Mesh(geometry, material);
  object.name = mesh.name || `STEP 实体 ${index + 1}`;
  return object;
}

function nodeGroup(node: StepNodeData, meshes: StepMeshData[]): THREE.Group {
  const group = new THREE.Group();
  if (node.name) group.name = node.name;
  for (const meshIndex of node.meshIndices) {
    const object = meshObject(meshes[meshIndex], meshIndex);
    if (object) group.add(object);
  }
  for (const child of node.children) group.add(nodeGroup(child, meshes));
  return group;
}

/** 解析结果转场景组：装配层级与实体名原样保留（可在调试器/场景树里核对）。 */
export function stepResultToGroup(result: StepParseResult): THREE.Group {
  return nodeGroup(result.root, result.meshes);
}

/** 释放场景组里所有几何与材质（关闭预览时调用）。 */
export function disposeStepGroup(group: THREE.Group): void {
  group.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    const material = node.material;
    if (Array.isArray(material)) material.forEach((m) => m.dispose());
    else material.dispose();
  });
}
