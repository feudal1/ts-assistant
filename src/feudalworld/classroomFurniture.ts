import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/**
 * Local Quixel Megascans school furniture for the Riverbend schoolhouse.
 * GLBs are produced by `node scripts/build-megascan-furniture.mjs` into
 * `src/feudalworld/megascans/` (gitignored — Fab licensed binaries stay local).
 * When the files are absent the classroom simply keeps its block furniture.
 * Models keep real-world metres; village units are ~1 m so no rescale is needed.
 * Model axes: chair front = +z, desk knee side = +z (verified by preview renders).
 */

const propUrls = import.meta.glob("./megascans/*.glb", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const FILES = { deskLarge: "school-desk-large", deskSmall: "school-desk-small", chair: "school-chair" } as const;
const url = (name: string) => propUrls[`./megascans/${name}.glb`];

export function classroomFurnitureAvailable(): boolean {
  return Object.values(FILES).every(name => Boolean(url(name)));
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder); // GLBs are EXT_meshopt_compression for the slow static deploy
const templates = new Map<string, Promise<THREE.Group>>();
/** Load once; normalise so the base sits on y=0 and the XZ centre is at the origin. */
function template(name: string): Promise<THREE.Group> {
  if (!templates.has(name)) templates.set(name, loader.loadAsync(url(name)).then(gltf => {
    const model = gltf.scene;
    model.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -bounds.min.y, -center.z);
    const root = new THREE.Group(); root.name = `megascans ${name}`;
    root.add(model);
    root.traverse(node => { if (node instanceof THREE.Mesh) { node.castShadow = true; node.receiveShadow = true; } });
    return root;
  }));
  return templates.get(name)!;
}

/**
 * Fill each `megascan-classroom` anchor (created by villageWorld inside the
 * schoolhouse, in home-local village units) with desk and chair sets.
 * Returns a disposer that removes everything it added.
 */
export async function attachClassroomFurniture(stage: THREE.Object3D): Promise<() => void> {
  const anchors: THREE.Object3D[] = [];
  stage.traverse(node => { if (node.name === "megascan-classroom") anchors.push(node); });
  if (!anchors.length || !classroomFurnitureAvailable()) return () => {};
  const [deskLarge, deskSmall, chair] = await Promise.all([template(FILES.deskLarge), template(FILES.deskSmall), template(FILES.chair)]);
  const added: THREE.Object3D[] = [];
  const put = (anchor: THREE.Object3D, tpl: THREE.Group, x: number, z: number, ry: number) => {
    const item = tpl.clone();
    item.position.set(x, 0.15, z); item.rotation.y = ry;
    anchor.add(item); added.push(item);
  };
  for (const anchor of anchors) {
    const depth = typeof anchor.userData.depth === "number" ? anchor.userData.depth : 4.5;
    const back = -depth / 2;
    // Teacher chair + large desk in front of the bookshelf, facing the class (+z).
    put(anchor, chair, 0, back + 0.9, 0);
    put(anchor, deskLarge, 0, back + 1.6, Math.PI);
    // Two student rows facing the teacher (-z); chairs tuck on the +z side, aisle stays at x≈0.
    for (const z of [depth / 2 - 2.0, depth / 2 - 1.15]) {
      for (const x of [-0.85, 0.85]) {
        put(anchor, deskSmall, x, z, 0);
        put(anchor, chair, x, z + 0.55, Math.PI);
      }
    }
  }
  return () => { added.forEach(item => item.removeFromParent()); };
}
