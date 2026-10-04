import * as THREE from "three";

export type ModelBounds = {
  cx: number;
  cy: number;
  cz: number;
  radius: number;
};

const CAMERA_DIR: [number, number, number] = [0.62, 0.48, 0.78];

export function computeBounds(object: THREE.Object3D): ModelBounds | null {
  const box = new THREE.Box3().setFromObject(object);
  if (!Number.isFinite(box.min.x) || box.isEmpty()) return null;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  return {
    cx: sphere.center.x,
    cy: sphere.center.y,
    cz: sphere.center.z,
    radius: Math.max(sphere.radius, 1e-4),
  };
}

export function cameraPoseFor(bounds: ModelBounds): {
  position: [number, number, number];
  near: number;
  far: number;
} {
  const len = Math.hypot(CAMERA_DIR[0], CAMERA_DIR[1], CAMERA_DIR[2]) || 1;
  const dir = new THREE.Vector3(CAMERA_DIR[0] / len, CAMERA_DIR[1] / len, CAMERA_DIR[2] / len);
  const dist = (bounds.radius / Math.sin((42 / 2) * (Math.PI / 180))) * 1.28;
  return {
    position: [bounds.cx + dir.x * dist, bounds.cy + dir.y * dist, bounds.cz + dir.z * dist],
    near: Math.max(bounds.radius / 400, 0.002),
    far: dist + bounds.radius * 40,
  };
}
