import * as THREE from "three";
import Module from "manifold-3d";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import type { Manifold, ManifoldToplevel } from "manifold-3d";

/**
 * 经典（非 native）工作区的布尔切除：manifold-3d 主线程惰性加载。
 * worker（feudal3dSolid.worker.ts）里有独立实例，两边互不影响。
 */
let kernelPromise: Promise<ManifoldToplevel> | null = null;

export function loadManifoldKernel(): Promise<ManifoldToplevel> {
  kernelPromise ??= Module({ locateFile: () => wasmUrl }).then((kernel) => {
    kernel.setup();
    return kernel;
  });
  return kernelPromise;
}

function manifoldOf(kernel: ManifoldToplevel, geo: THREE.BufferGeometry): Manifold {
  const pos = geo.getAttribute("position");
  const mesh = new kernel.Mesh({
    numProp: 3,
    vertProperties: new Float32Array(pos.array as ArrayLike<number>),
    triVerts: geo.index
      ? new Uint32Array(geo.index.array as ArrayLike<number>)
      : Uint32Array.from({ length: pos.count }, (_, i) => i),
    tolerance: 0.00001,
  });
  mesh.merge();
  const manifold = new kernel.Manifold(mesh);
  if (manifold.status() !== "NoError" || manifold.volume() <= 0) {
    manifold.delete();
    throw new Error("网格不是有效闭合实体，无法布尔运算");
  }
  return manifold;
}

/**
 * target − tool 的精确布尔差集，返回新几何（索引三角网格，交由 applySolidGeometry 重算面聚类）。
 * 任一侧不是闭合实体时抛错，由调用方提示并保留原几何。
 */
export async function subtractGeometry(
  target: THREE.BufferGeometry,
  tool: THREE.BufferGeometry,
): Promise<THREE.BufferGeometry> {
  const kernel = await loadManifoldKernel();
  let a: Manifold | undefined;
  let b: Manifold | undefined;
  let out: Manifold | undefined;
  try {
    a = manifoldOf(kernel, target);
    b = manifoldOf(kernel, tool);
    const before = a.volume();
    out = a.subtract(b);
    if (out.status() !== "NoError" || out.isEmpty()) throw new Error("切除未生成有效实体");
    if (Math.abs(out.volume() - before) < Math.max(1e-7, before * 1e-10)) {
      throw new Error("切除没有切到材料（位置或方向不对）");
    }
    const mesh = out.getMesh();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(Array.from(mesh.vertProperties), 3));
    geo.setIndex(Array.from(mesh.triVerts));
    geo.computeVertexNormals();
    return geo;
  } finally {
    a?.delete();
    b?.delete();
    out?.delete();
  }
}
