import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import carUrl from "./race-car.glb?url";
import { WORLD_SCALE } from "./villageWorld";
import { CAR_LENGTH, type RaceCar } from "./car";

/** Load the bundled GLB and normalise it: nose on +Z, centred, wheels on y=0, CAR_LENGTH long. */
export async function loadRaceCar(): Promise<RaceCar> {
  const gltf = await new GLTFLoader().loadAsync(carUrl);
  const model = gltf.scene;
  // The source mesh's long axis is X with the nose at -X; rotate so the nose faces +Z.
  model.rotation.y = Math.PI / 2;
  const root = new THREE.Group(); root.name = "FeudalWorld race car";
  const body = new THREE.Group(); root.add(body); body.add(model);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  body.scale.setScalar((CAR_LENGTH * WORLD_SCALE) / Math.max(size.z, size.x));
  root.updateMatrixWorld(true);
  const fitted = new THREE.Box3().setFromObject(root);
  body.position.set(
    -(fitted.min.x + fitted.max.x) / 2,
    -fitted.min.y,
    -(fitted.min.z + fitted.max.z) / 2,
  );
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) { node.castShadow = true; node.receiveShadow = true; }
  });
  return { root, body, speed: 0, heading: 0 };
}
