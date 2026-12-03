import * as THREE from "three";

/** 副驾驶脚底锚点：驾驶台局部系，乘客在驾驶员右侧（面向 +Z 时的 -X 侧）。 */
export const QUAD_PASSENGER_RIDER_OFFSET = new THREE.Vector3(-5.15, -3.35, 0.35);

export type QuadPassengerState = { seatObject: THREE.Object3D };
const pos = new THREE.Vector3();

export const quadPassengerOf = (rider: THREE.Object3D): QuadPassengerState | undefined =>
  rider.userData.feudalQuadPassenger as QuadPassengerState | undefined;

export function enterQuadPassenger(rider: THREE.Object3D, seatObject: THREE.Object3D): void {
  rider.userData.feudalQuadPassenger = { seatObject } satisfies QuadPassengerState;
  syncQuadPassenger(rider);
}

export function exitQuadPassenger(rider: THREE.Object3D): void {
  const state = quadPassengerOf(rider);
  if (!state) return;
  delete rider.userData.feudalQuadPassenger;
  // 下车放在副驾驶外侧；地形高度由调用方下一帧按世界碰撞重算。
  state.seatObject.updateWorldMatrix(true, false);
  pos.set(-8.2, -3.35, 0.35).applyMatrix4(state.seatObject.matrixWorld);
  rider.position.copy(pos);
}

/** 每帧把乘客粘到驾驶台副驾驶锚点，并继承椅子的朝向/俯仰。 */
export function syncQuadPassenger(rider: THREE.Object3D): void {
  const state = quadPassengerOf(rider);
  if (!state?.seatObject.parent) {
    delete rider.userData.feudalQuadPassenger;
    return;
  }
  state.seatObject.updateWorldMatrix(true, false);
  pos.copy(QUAD_PASSENGER_RIDER_OFFSET).applyMatrix4(state.seatObject.matrixWorld);
  rider.position.copy(pos);
  state.seatObject.getWorldQuaternion(rider.quaternion);
}
