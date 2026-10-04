import * as THREE from "three";

/** Traverse and dispose geometries / materials on a loaded model tree. */
export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) && !(node instanceof THREE.SkinnedMesh) && !(node instanceof THREE.Line) && !(node instanceof THREE.Points)) {
      return;
    }
    node.geometry?.dispose?.();
    const mats = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const mat of mats) {
      if (!mat) continue;
      for (const key of Object.keys(mat) as Array<keyof typeof mat>) {
        const value = mat[key];
        if (value instanceof THREE.Texture) value.dispose();
      }
      mat.dispose?.();
    }
  });
}
