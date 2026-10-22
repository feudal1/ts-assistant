import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import * as THREE from "three";
import { disposeStepGroup, parseStepFile, stepResultToGroup } from "./stepLoader";

/** 参考查看里的轨迹球：旋转只转视线方向与 up 两个向量，没有极角死位。摇杆只改这组数，再套到相机上。 */
export type ReferenceOrbit = {
  target: THREE.Vector3;
  dist: number;
  radius: number;
  /** 从目标指向相机的单位向量。 */
  direction: THREE.Vector3;
  /** 相机 up，始终与 direction 正交。 */
  up: THREE.Vector3;
};

function stlMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: "#c5ceda", metalness: 0.12, roughness: 0.58 });
}

export function stepReferenceOrbit(
  orbit: ReferenceOrbit,
  lookX: number,
  lookY: number,
  zoom: number,
  dt: number,
): void {
  if (!dt) return;
  if (lookX || lookY) {
    const right = new THREE.Vector3().crossVectors(orbit.up, orbit.direction);
    if (right.lengthSq() < 1e-10) right.set(1, 0, 0);
    else right.normalize();
    // 绕当前 up 转水平、绕当前右轴转俯仰；up 跟着转，任意角度都不会卡住
    const q = new THREE.Quaternion()
      .setFromAxisAngle(orbit.up, -lookX * dt * 1.8)
      .multiply(new THREE.Quaternion().setFromAxisAngle(right, -lookY * dt * 1.4));
    orbit.direction.applyQuaternion(q).normalize();
    orbit.up.applyQuaternion(q);
    orbit.up.addScaledVector(orbit.direction, -orbit.up.dot(orbit.direction));
    if (orbit.up.lengthSq() < 1e-10) orbit.up.set(0, 1, 0);
    else orbit.up.normalize();
  }
  if (zoom) {
    const next = orbit.dist * Math.exp(-zoom * dt * 1.3);
    orbit.dist = Math.min(orbit.radius * 40, Math.max(orbit.radius * 0.18, next));
  }
}

export function applyReferenceOrbit(camera: THREE.PerspectiveCamera, orbit: ReferenceOrbit): void {
  camera.position.copy(orbit.target).addScaledVector(orbit.direction, Math.max(orbit.dist, 1e-4));
  camera.up.copy(orbit.up);
  camera.near = Math.max(orbit.dist / 800, orbit.radius / 5000, 0.01);
  camera.far = Math.max(orbit.dist * 80, orbit.radius * 80);
  camera.lookAt(orbit.target);
  camera.updateProjectionMatrix();
}

export function panReferenceOrbit(camera: THREE.PerspectiveCamera, orbit: ReferenceOrbit, panX: number, panY: number, dt: number): void {
  if (!dt || (!panX && !panY)) return;
  const offset = new THREE.Vector3().subVectors(camera.position, orbit.target);
  const right = new THREE.Vector3().crossVectors(offset, camera.up);
  if (right.lengthSq() < 1e-10) right.set(1, 0, 0);
  else right.normalize();
  const up = new THREE.Vector3().crossVectors(right, offset).normalize();
  const span = orbit.dist * dt * 0.85;
  orbit.target.addScaledVector(right, -panX * span);
  orbit.target.addScaledVector(up, panY * span);
}

/** 按屏幕像素平移观察目标：拖动方向与模型在画面上的移动一致。viewHeight 用画布 CSS 高度。 */
export function panReferenceOrbitPixels(
  camera: THREE.PerspectiveCamera,
  orbit: ReferenceOrbit,
  dx: number,
  dy: number,
  viewHeight: number,
): void {
  if (!dx && !dy) return;
  const height = Math.max(viewHeight, 1);
  const worldPerPixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * orbit.dist) / height;
  const offset = new THREE.Vector3().subVectors(camera.position, orbit.target);
  const right = new THREE.Vector3().crossVectors(offset, camera.up);
  if (right.lengthSq() < 1e-10) right.set(1, 0, 0);
  else right.normalize();
  const up = new THREE.Vector3().crossVectors(right, offset).normalize();
  // right = 视线 × up，画面上指向左边，正 dx 让目标往左、模型跟着指针往右。
  // up 是画面向上；正 dy（指针往下）让目标往上、模型跟着指针往下。
  orbit.target.addScaledVector(right, dx * worldPerPixel);
  orbit.target.addScaledVector(up, dy * worldPerPixel);
}

export function fitReferenceOrbit(object: THREE.Object3D, fovDeg = 38): ReferenceOrbit {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error("模型是空的");
  const target = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1e-4);
  const fov = THREE.MathUtils.degToRad(fovDeg);
  const dist = (radius / Math.sin(fov / 2)) * 1.35;
  return { target, radius, dist, direction: homeDirection(), up: homeUp() };
}

/** 模型为空时的兜底轨道（初始视角同 fit）。 */
export function fallbackReferenceOrbit(): ReferenceOrbit {
  return { target: new THREE.Vector3(), radius: 40, dist: 200, direction: homeDirection(), up: homeUp() };
}

function homeDirection(): THREE.Vector3 {
  const pitch = 0.45;
  const yaw = 0.7;
  return new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).normalize();
}

function homeUp(): THREE.Vector3 {
  const up = new THREE.Vector3(0, 1, 0);
  const direction = homeDirection();
  return up.addScaledVector(direction, -up.dot(direction)).normalize();
}

function stlRoot(buffer: ArrayBuffer): THREE.Group {
  const geometry = new STLLoader().parse(buffer);
  if (!geometry.getAttribute("position")?.count) throw new Error("STL 里没有三角形");
  geometry.computeVertexNormals();
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, stlMaterial()));
  return group;
}

async function gltfRoot(buffer: ArrayBuffer, fileName: string): Promise<THREE.Object3D> {
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buffer, "");
  if (!gltf.scene) throw new Error(`${fileName} 没有场景`);
  return gltf.scene;
}

export async function objectFromModelFile(file: File): Promise<THREE.Object3D> {
  const name = file.name.toLowerCase();
  if (/\.(step|stp)$/.test(name)) return stepResultToGroup(await parseStepFile(file));
  if (/\.stl$/.test(name)) return stlRoot(await file.arrayBuffer());
  if (/\.(glb|gltf)$/.test(name)) return gltfRoot(await file.arrayBuffer(), file.name);
  throw new Error(`不支持的文件：${file.name}（用 .step / .stp / .stl / .glb）`);
}

export function disposeReferenceObject(object: THREE.Object3D): void {
  if (object instanceof THREE.Group) disposeStepGroup(object);
  else {
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.geometry?.dispose();
    });
  }
}

/** 画一张静态缩略图。物体画完会从临时场景拿掉，几何留给正式查看。 */
export function renderReferenceThumb(object: THREE.Object3D): string {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false });
  renderer.setSize(296, 216, false);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#f8fafc");
  scene.add(new THREE.HemisphereLight("#ffffff", "#cbd5e1", 1.5));
  const key = new THREE.DirectionalLight("#ffffff", 2.1);
  key.position.set(1, 1.4, 1);
  scene.add(key);
  const camera = new THREE.PerspectiveCamera(38, 296 / 216, 0.01, 100000);
  const orbit = fitReferenceOrbit(object, 38);
  applyReferenceOrbit(camera, orbit);
  scene.add(object);
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL("image/png");
  scene.remove(object);
  renderer.dispose();
  return url;
}
