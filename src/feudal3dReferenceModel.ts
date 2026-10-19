import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import * as THREE from "three";
import { disposeStepGroup, parseStepFile, stepResultToGroup } from "./stepLoader";

/** 参考查看里的轨道。摇杆只改这组数，再套到相机上。 */
export type ReferenceOrbit = {
  yaw: number;
  pitch: number;
  dist: number;
  target: THREE.Vector3;
  radius: number;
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
  orbit.yaw -= lookX * dt * 1.8;
  orbit.pitch = Math.max(-1.35, Math.min(1.35, orbit.pitch + lookY * dt * 1.4));
  if (zoom) {
    const next = orbit.dist * Math.exp(-zoom * dt * 1.3);
    orbit.dist = Math.min(orbit.radius * 40, Math.max(orbit.radius * 0.18, next));
  }
}

export function applyReferenceOrbit(camera: THREE.PerspectiveCamera, orbit: ReferenceOrbit): void {
  const pitch = orbit.pitch;
  const cp = Math.cos(pitch);
  const offset = new THREE.Vector3(
    Math.sin(orbit.yaw) * cp,
    Math.sin(pitch),
    Math.cos(orbit.yaw) * cp,
  ).multiplyScalar(Math.max(orbit.dist, 1e-4));
  camera.position.copy(orbit.target).add(offset);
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

export function fitReferenceOrbit(object: THREE.Object3D, fovDeg = 38): ReferenceOrbit {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error("模型是空的");
  const target = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1e-4);
  const fov = THREE.MathUtils.degToRad(fovDeg);
  const dist = (radius / Math.sin(fov / 2)) * 1.35;
  return { yaw: 0.7, pitch: 0.45, dist, target, radius };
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
