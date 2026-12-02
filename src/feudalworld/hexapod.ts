import * as THREE from "three";

export type RobotDefinition = {
  format: string; calibrated: boolean;
  body: { heightM: number };
  links: { coxaM: number; hipZ: number; upperM: number; upperPitchRad: number; lowerM: number; lowerPitchRad: number };
  legs: { id: string; name: string; anchorM: number[]; yawRad: number }[];
  gait: { speedMps: number };
};
type MeshRow = { color: string; positions: number[]; indices: number[] };
type ComponentRow = { name: string; parent: string; transform: number[]; meshes: MeshRow[] };
export type HexapodRig = ReturnType<typeof buildHexapod>;
export const ROBOT_WORLD_SCALE = 12.5;
/** Meshes are baked in CAD millimetres; joints use exactly the simulator's SI definition. */
export function buildHexapod(components: ComponentRow[], definition: RobotDefinition, scale = ROBOT_WORLD_SCALE) {
  const model = new THREE.Group();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const l = definition.links;
  const joints = definition.legs.map(leg => {
    const yaw = new THREE.Group(); yaw.name = `${leg.id}_yaw`;
    yaw.position.fromArray(leg.anchorM).multiplyScalar(1000); yaw.rotation.z = leg.yawRad;
    const hip = new THREE.Group(); hip.name = `${leg.id}_hip`; hip.position.set(l.coxaM*1000, 0, l.hipZ*1000);
    const knee = new THREE.Group(); knee.name = `${leg.id}_knee`;
    knee.position.set(l.upperM*Math.cos(l.upperPitchRad)*1000, 0, l.upperM*Math.sin(l.upperPitchRad)*1000);
    model.add(yaw); yaw.add(hip); hip.add(knee);
    return { yaw, hip, knee, homeYaw: leg.yawRad };
  });
  // CAD mesh origin is Z=0; simulation torso origin is CAD Z=235mm.
  const cadOffset = definition.body.heightM * 1000;
  model.updateMatrixWorld(true);
  for (const c of components) {
    const a = c.transform, s = a[12] ?? 1;
    const matrix = new THREE.Matrix4().set(a[0]*s,a[3]*s,a[6]*s,a[9]*1000,a[1]*s,a[4]*s,a[7]*s,a[10]*1000,a[2]*s,a[5]*s,a[8]*s,a[11]*1000-cadOffset,0,0,0,1);
    const index = definition.legs.findIndex(leg => c.parent === `${leg.name}腿总成`);
    let parent: THREE.Group = model;
    if (index >= 0) {
      const rig = joints[index];
      // Servo housings stay on the link before their driven joint.
      if (/偏航舵机/.test(c.name)) parent = model;
      else if (/髋桥|桥螺丝|偏航舵盘|髋俯仰舵机|关节总线线束/.test(c.name)) parent = rig.yaw;
      else if (/镂空大腿|大腿面栓|膝俯仰舵机/.test(c.name)) parent = rig.hip;
      else parent = rig.knee; // Both shin halves, splice, bolts and fixed foot are ONE rigid link.
    }
    for (const row of c.meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(row.positions, 3));
      geometry.setIndex(row.indices); geometry.applyMatrix4(matrix); geometry.computeVertexNormals();
      if (!materials.has(row.color)) materials.set(row.color, new THREE.MeshStandardMaterial({ color: row.color, roughness: 0.65, metalness: 0.2 }));
      const mesh = new THREE.Mesh(geometry, materials.get(row.color)); mesh.name = c.name; mesh.castShadow = true; mesh.receiveShadow = true;
      model.add(mesh); parent.attach(mesh);
    }
  }
  model.rotation.x = -Math.PI / 2;
  model.scale.setScalar(scale / 1000);
  const apply = (angles: number[]) => {
    if (angles.length !== joints.length * 3 || !angles.every(Number.isFinite)) throw new Error("关节角度数量与仿真定义不符");
    joints.forEach((leg, i) => { leg.yaw.rotation.z = leg.homeYaw + angles[i*3]; leg.hip.rotation.y = angles[i*3+1]; leg.knee.rotation.y = angles[i*3+2]; });
  };
  return { model, joints, legs: joints.map(leg => leg.yaw), apply, definition };
}
