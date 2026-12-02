import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { MMDLoader } from "three-stdlib";
import { bindPoseForwardZ, bindVmdToRig, chooseMotionForModel, evictClipCache, loadVmdClipFromUrl, logicalRootForPmx, skinnedMeshOf, suppressHorizontalRootMotion, visualYawOffsetForPmxPath, yawRotateRootMotion, type VmdData } from "../src/endfield/modelLoader";

function fakeRig(...names: string[]) {
  return { skeleton: { bones: names.map((name) => ({ name })) } } as unknown as Pick<THREE.SkinnedMesh, "skeleton">;
}

function sourceVmd(...boneNames: string[]): VmdData {
  return {
    metadata: { motionCount: boneNames.length },
    motions: boneNames.map((boneName) => ({ boneName, position: [0, 0, 0], rotation: [0, 0, 0, 1] })),
  };
}

test("VMD bone aliases are rebuilt independently for each rig", () => {
  const source = sourceVmd("左腕", "左足", "センター", "未定义骨骼");
  const mixamo = bindVmdToRig(source, fakeRig("mixamorig:LeftArm", "mixamorig:LeftUpLeg", "Center"));
  const mmd = bindVmdToRig(source, fakeRig("腕L", "足L", "センター"));

  assert.deepEqual(mixamo.vmd.motions.map((motion) => motion.boneName), [
    "mixamorig:LeftArm",
    "mixamorig:LeftUpLeg",
    "Center",
  ]);
  assert.deepEqual(mmd.vmd.motions.map((motion) => motion.boneName).sort(), ["腕L", "足L", "センター"].sort());
  assert.equal(mixamo.rig.coverage, 0.75);
  assert.deepEqual(mixamo.rig.unmatchedBones, ["未定义骨骼"]);
});

test("alias binding preserves every keyframe and prefers an exact track over a duplicate alias", () => {
  const source = sourceVmd("足L", "足L", "左足", "左足");
  source.motions.forEach((motion, index) => { motion.frameNum = index; });
  const result = bindVmdToRig(source, fakeRig("左足", "左足D"));
  const main = result.vmd.motions.filter((motion) => motion.boneName === "左足");
  const deformation = result.vmd.motions.filter((motion) => motion.boneName === "左足D");
  assert.deepEqual(main.map((motion) => motion.frameNum), [2, 3]);
  assert.deepEqual(deformation.map((motion) => motion.frameNum), [2, 3]);
  assert.equal(result.vmd.metadata.motionCount, 4);
  assert.equal(source.motions.length, 4);
  assert.deepEqual(source.motions.map((motion) => motion.boneName), ["足L", "足L", "左足", "左足"]);
});

test("a character's own locomotion takes priority over another character's first listed animation", () => {
  const motions = ["提弗洛斯·待机.vmd", "祀·待机.vmd", "祀·跑步.vmd", "跑步.vmd"].map((file) => ({ file }));
  assert.equal(chooseMotionForModel("祀/祀.pmx", motions)?.file, "祀·跑步.vmd");
  assert.equal(chooseMotionForModel("新角色/新角色.pmx", motions)?.file, "跑步.vmd");
  assert.equal(chooseMotionForModel("新角色/新角色.pmx", motions.slice(0, 3)), undefined);
});

test("building cached VMD on different rigs uses each bind pose instead of an animated pose", async () => {
  const original = MMDLoader.prototype.loadVMD;
  let loads = 0;
  const source = sourceVmd("腕L", "腕L");
  source.metadata.morphCount = 0;
  source.morphs = [];
  source.motions.forEach((motion, index) => {
    motion.frameNum = index * 30;
    motion.position = [index, 0, 0];
    motion.interpolation = Array(64).fill(64);
  });
  MMDLoader.prototype.loadVMD = (_url, onLoad) => { loads += 1; onLoad(source); };
  const makeMesh = (name: string, restX: number) => {
    const mesh = new THREE.SkinnedMesh();
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(999, 999, 999);
    mesh.skeleton = new THREE.Skeleton([bone]);
    mesh.userData.bindPose = [new THREE.Vector3(restX, 0, 0)];
    return mesh;
  };
  try {
    evictClipCache();
    const a = await loadVmdClipFromUrl("test-motion", makeMesh("左腕", 3));
    const b = await loadVmdClipFromUrl("test-motion", makeMesh("腕L", 12));
    const aTrack = a.clip.tracks.find((track) => track.name === ".bones[左腕].position")!;
    const bTrack = b.clip.tracks.find((track) => track.name === ".bones[腕L].position")!;
    assert.equal(loads, 1);
    assert.deepEqual(Array.from(aTrack.values), [3, 0, 0, 4, 0, 0]);
    assert.deepEqual(Array.from(bTrack.values), [12, 0, 0, 13, 0, 0]);
    bTrack.values[0] = 100;
    assert.equal(aTrack.values[0], 3);
  } finally {
    MMDLoader.prototype.loadVMD = original;
    evictClipCache();
  }
});

test("leg tracks are copied to D deformation bones", () => {
  const result = bindVmdToRig(sourceVmd("左足"), fakeRig("足L", "足LD"));
  assert.deepEqual(result.vmd.motions.map((motion) => motion.boneName), ["足L", "足LD"]);
});

test("PMX grant-driven D legs receive rotation once through their source bone", () => {
  const mesh = fakeRig("左足", "左足D", "左ひざ", "左ひざD");
  Object.assign(mesh, { geometry: { userData: { MMD: { grants: [
    { index: 1, parentIndex: 0, affectRotation: true, ratio: 1 },
    { index: 3, parentIndex: 2, affectRotation: true, ratio: 1 },
  ] } } } });
  const result = bindVmdToRig(sourceVmd("左足", "左ひざ"), mesh);
  assert.deepEqual(result.vmd.motions.map((motion) => motion.boneName), ["左足", "左ひざ"]);
});

test("default locomotion prefers walking when a character has both walk and run", () => {
  const motions = ["祀·跑步.vmd", "祀·走路.vmd"].map((file) => ({ file }));
  assert.equal(chooseMotionForModel("祀/祀.pmx", motions)?.file, "祀·走路.vmd");
});

test("root motion keeps vertical bounce and removes horizontal travel", () => {
  const track = new THREE.VectorKeyframeTrack(
    ".bones[Hips].position",
    [0, 1],
    [1, 2, 3, 9, 5, 11],
  );
  const clip = new THREE.AnimationClip("run", 1, [track]);

  assert.equal(suppressHorizontalRootMotion(clip), true);
  assert.deepEqual(Array.from(track.values), [1, 2, 3, 1, 5, 3]);
});

test("ordinary PMX rigs get a visual half-turn while forward-corrected rigs do not", () => {
  assert.equal(visualYawOffsetForPmxPath("/api/endfield/models/%E8%8E%89%E8%8E%89/%E9%B8%A3%E6%BD%AE_%E8%8E%89%E8%8E%891.05.pmx"), 0);
  assert.equal(visualYawOffsetForPmxPath("祀/祀.pmx"), Math.PI);
  assert.equal(visualYawOffsetForPmxPath("标准身体/标准身体.pmx"), 0);
});

test("reversed PMX models are wrapped so logical yaw and visual yaw stay independent", () => {
  const mesh = new THREE.SkinnedMesh();
  mesh.name = "莉莉";

  const root = logicalRootForPmx(mesh, "祀/祀.pmx");
  assert.notEqual(root, mesh);
  const pivot = mesh.parent;
  assert.equal(pivot?.parent, root);
  assert.equal(pivot?.rotation.y, Math.PI);
  assert.equal(mesh.rotation.y, 0);
  assert.equal(root.rotation.y, 0);
  assert.equal(skinnedMeshOf(root), mesh);

  assert.equal(logicalRootForPmx(mesh, "祀/祀.pmx"), root);
  assert.equal(pivot?.children.filter((child) => child === mesh).length, 1);

  const standard = new THREE.SkinnedMesh();
  assert.equal(logicalRootForPmx(standard, "标准身体/标准身体.pmx"), standard);
});

test("bind pose forward uses the ankle-to-toe direction in the model's own rig", () => {
  const mesh = new THREE.SkinnedMesh();
  const foot = new THREE.Bone();
  const toe = new THREE.Bone();
  foot.name = "左足首";
  toe.name = "左つま先";
  foot.position.set(0, 5, 1);
  toe.position.set(0, -4, 2);
  foot.add(toe);
  mesh.add(foot);
  mesh.skeleton = new THREE.Skeleton([foot, toe]);
  mesh.userData.bindPose = [foot.position.clone(), toe.position.clone()];

  assert.equal(bindPoseForwardZ(mesh), 2);
});

test("walk/run correction yaws the top-level root bone instead of twisting limb tracks", () => {
  const mesh = new THREE.SkinnedMesh();
  const root = new THREE.Bone();
  const thigh = new THREE.Bone();
  root.name = "全ての親";
  thigh.name = "左足";
  root.add(thigh);
  mesh.add(root);
  mesh.skeleton = new THREE.Skeleton([root, thigh]);
  const clip = new THREE.AnimationClip("run", 1, [
    new THREE.QuaternionKeyframeTrack(".bones[左足].quaternion", [0], [0, 0, 0, 1]),
  ]);

  yawRotateRootMotion(clip, mesh);

  const rootTrack = clip.tracks.find((track) => track.name === ".bones[全ての親].quaternion");
  const thighTrack = clip.tracks.find((track) => track.name === ".bones[左足].quaternion");
  assert.ok(rootTrack);
  assert.deepEqual(Array.from(rootTrack.values).map((value) => Math.abs(value) < 1e-7 ? 0 : value), [0, 1, 0, 0]);
  assert.deepEqual(Array.from(thighTrack!.values), [0, 0, 0, 1]);
});
