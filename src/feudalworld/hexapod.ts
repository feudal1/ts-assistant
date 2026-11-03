import * as THREE from "three";

type MeshRow = { color: string; positions: number[]; indices: number[] };
type ComponentRow = { name: string; parent: string; transform: number[]; meshes: MeshRow[] };
/** The user's evaluated CAD assembly, converted from Z-up millimetres to world Y-up. */
export function buildHexapod(components: ComponentRow[]) {
  const model = new THREE.Group();
  const legs = new Map<string, THREE.Group>();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  for (const c of components) {
    const a = c.transform, s = a[12] ?? 1;
    const matrix = new THREE.Matrix4().set(a[0]*s,a[3]*s,a[6]*s,a[9]*1000,a[1]*s,a[4]*s,a[7]*s,a[10]*1000,a[2]*s,a[5]*s,a[8]*s,a[11]*1000,0,0,0,1);
    let group = model;
    if (c.parent.endsWith("腿总成")) {
      if (!legs.has(c.parent)) { const leg = new THREE.Group(); leg.name = c.parent; legs.set(c.parent, leg); model.add(leg); }
      group = legs.get(c.parent)!;
    }
    for (const row of c.meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(row.positions, 3));
      geometry.setIndex(row.indices); geometry.applyMatrix4(matrix); geometry.computeVertexNormals();
      if (!materials.has(row.color)) materials.set(row.color, new THREE.MeshStandardMaterial({ color: row.color, roughness: 0.65, metalness: 0.2 }));
      const mesh = new THREE.Mesh(geometry, materials.get(row.color)); mesh.name = c.name; mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh);
    }
  }
  model.rotation.x = -Math.PI / 2;
  model.scale.setScalar(12.5 / 1000);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  model.position.y = -box.min.y;
  return { model, legs: [...legs.values()] };
}
