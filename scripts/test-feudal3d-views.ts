import * as THREE from "three";
import { standardViewPose, viewPoseFromNormal, type ViewAxis, type ViewPose } from "../src/feudal3dViews";

function screenAxes(eye: [number, number, number], up: [number, number, number]) {
  const cam = new THREE.PerspectiveCamera();
  cam.up.set(up[0], up[1], up[2]);
  cam.position.set(eye[0], eye[1], eye[2]);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
  const screenUp = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
  return { right, screenUp };
}

function expectNear(actual: number, want: number, label: string) {
  if (Math.abs(actual - want) > 1e-6) throw new Error(`${label}: ${actual} ≠ ${want}`);
}

function check(axis: ViewAxis, id: ViewPose["id"], right: [number, number, number], up: [number, number, number]) {
  const pose = standardViewPose(id, axis);
  if (Math.abs(pose.eye[0] * pose.up[0] + pose.eye[1] * pose.up[1] + pose.eye[2] * pose.up[2]) > 1e-6) {
    throw new Error(`${axis} ${id} eye 与 up 不正交`);
  }
  const axes = screenAxes(pose.eye, pose.up);
  expectNear(axes.right.dot(new THREE.Vector3(...right)), 1, `${axis} ${id} 画面右`);
  expectNear(axes.screenUp.dot(new THREE.Vector3(...up)), 1, `${axis} ${id} 画面上`);
}

check("y", "front", [1, 0, 0], [0, 1, 0]);
check("y", "back", [-1, 0, 0], [0, 1, 0]);
check("y", "right", [0, 0, -1], [0, 1, 0]);
check("y", "left", [0, 0, 1], [0, 1, 0]);
check("y", "top", [1, 0, 0], [0, 0, -1]);
check("y", "bottom", [1, 0, 0], [0, 0, 1]);
check("z", "front", [1, 0, 0], [0, 0, 1]);
check("z", "back", [-1, 0, 0], [0, 0, 1]);
check("z", "right", [0, 1, 0], [0, 0, 1]);
check("z", "left", [0, -1, 0], [0, 0, 1]);
check("z", "top", [1, 0, 0], [0, 1, 0]);
check("z", "bottom", [1, 0, 0], [0, -1, 0]);

const isoY = standardViewPose("iso", "y");
if (isoY.eye[0] <= 0 || isoY.eye[1] <= 0 || isoY.eye[2] <= 0) throw new Error("零件等轴测应在 +X +Y +Z");
const isoZ = standardViewPose("iso", "z");
if (isoZ.eye[0] <= 0 || isoZ.eye[1] >= 0 || isoZ.eye[2] <= 0) throw new Error("装配等轴测应在 +X −Y +Z");

const normal = viewPoseFromNormal([0, 0, 1], [0, 0, 1]);
if (!normal || Math.abs(normal.up[0]) > 1e-6 || normal.up[1] <= 0) throw new Error("法线与 up 平行时应改用另一轴");

console.log("feudal3d views ok");
