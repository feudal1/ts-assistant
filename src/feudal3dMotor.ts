// 电机：把一个零件绑到一个旋转变量（度）上。
// 角度 0 等于绑定时的姿态。转动绕该零件局部轴，转轴过零件原点。
import * as THREE from "three";
import { matrixToTransformSI, worldMatrix } from "./feudal3dNative";
import { hingePinAxis, solvePlanarHinges, type HingeAssembly } from "./feudal3dHinge";

export type MotorAxis = "x" | "y" | "z";

export type AssemblyMotor = {
  id: string;
  /** 旋转变量名，装配里显示、可改数值 */
  name: string;
  componentId: string;
  axis: MotorAxis;
  /** 度。0 = baseTransformSI */
  angleDeg: number;
  baseTransformSI: number[];
};

const WORLD: Record<MotorAxis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

export function motorAxisVector(axis: MotorAxis): THREE.Vector3 {
  return WORLD[axis].clone();
}

/** 铰链销轴若贴着某根世界轴，电机就绑这根；否则用世界 Y（升降台的销轴）。 */
export function defaultMotorAxis(snapshot: HingeAssembly, componentId: string): MotorAxis {
  const pin = hingePinAxis(snapshot, componentId);
  if (!pin) return "y";
  let best: MotorAxis = "y";
  let bestDot = -1;
  for (const axis of ["x", "y", "z"] as const) {
    const dot = Math.abs(pin.dot(WORLD[axis]));
    if (dot > bestDot) {
      bestDot = dot;
      best = axis;
    }
  }
  return best;
}

/** 把绑定姿态绕零件原点的世界轴转到 angleDeg。 */
export function motorWorldMatrix(motor: Pick<AssemblyMotor, "axis" | "baseTransformSI">, angleDeg: number): THREE.Matrix4 {
  const base = worldMatrix(motor.baseTransformSI);
  const origin = new THREE.Vector3().setFromMatrixPosition(base);
  const rotation = new THREE.Matrix4().makeRotationAxis(WORLD[motor.axis], (angleDeg * Math.PI) / 180);
  const spin = new THREE.Matrix4()
    .makeTranslation(origin.x, origin.y, origin.z)
    .multiply(rotation)
    .multiply(new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z));
  return spin.multiply(base);
}

/**
 * 按旋转变量摆零件。零件在平面铰链里时，增量交给四杆求解，销钉留在孔里。
 * 到极限转不动时返回 null，调用方保持原角度。
 */
export function applyMotorAngle<T extends HingeAssembly>(
  snapshot: T,
  motor: AssemblyMotor,
  angleDeg: number,
): { snapshot: T; motor: AssemblyMotor } | null {
  if (!Number.isFinite(angleDeg)) return null;
  const comp = snapshot.components.find((c) => c.id === motor.componentId);
  if (!comp || comp.fixed) return null;
  const desired = motorWorldMatrix(motor, angleDeg);
  const current = worldMatrix(comp.transformSI);
  const delta = desired.clone().multiply(current.clone().invert());
  const hinge = solvePlanarHinges(snapshot, motor.componentId, delta);
  if (hinge) {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    hinge.drivenDelta.decompose(pos, quat, new THREE.Vector3());
    const turned = 2 * Math.acos(Math.min(1, Math.abs(quat.w)));
    const asked = Math.abs(angleDeg - motor.angleDeg);
    if (asked > 0.05 && turned < 1e-4 && pos.lengthSq() < 1e-6) return null;
    return {
      snapshot: hinge.snapshot,
      motor: { ...motor, angleDeg },
    };
  }
  const components = snapshot.components.map((c) =>
    c.id === motor.componentId ? { ...c, transformSI: matrixToTransformSI(desired) } : c,
  );
  return {
    snapshot: { ...snapshot, components },
    motor: { ...motor, angleDeg },
  };
}
