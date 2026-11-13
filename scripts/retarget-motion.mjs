// 跨骨架动作重定向烘焙：任意人物模型 + 任意来源动作 → 单文件带动画 GLB。
//   node scripts/retarget-motion.mjs <模型.{pmx,fbx,glb,gltf}> <输出.glb> <动作1.{vmd,fbx,glb}> [动作2...]
//   --via <模型>  VMD 先绑到该模型骨架（动作的作者模型），再经标准骨名重定向到目标——
//                 解决「动作是给别的绑定做的」时直接绑到目标会摆位姿势崩（脊柱前弯等）。
//   --vmd-out <目录> 额外把每个输出 clip 写成贴合目标骨架的 .vmd（应用内 MMD 链路直接可用）
//   --in-place   去掉髋骨水平位移（原地踏步，适合游戏内循环播放）
//   --map <json> 追加「标准骨名 → 目标骨骼名」覆盖表（映射缺漏时手动补）
//   --report     打印骨名映射明细
// 思路与 mod 界惯例一致：两侧骨名都归一到标准人形键（hips/spine/head/arm/leg...），
// 世界空间旋转逐帧重定向，目标骨长/绑定姿势自动保留（SkeletonUtils.retargetClip）。
// VMD 直接绑到目标骨架（骨名重映射逻辑与 src/endfield/modelLoader.ts 同源）。

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import iconv from "iconv-lite";

const args = process.argv.slice(2);
const flags = { inPlace: args.includes("--in-place"), report: args.includes("--report") };
const mapIdx = args.indexOf("--map");
flags.mapFile = mapIdx >= 0 ? args[mapIdx + 1] : null;
const viaIdx = args.indexOf("--via");
flags.viaFile = viaIdx >= 0 ? args[viaIdx + 1] : null;
const vmdIdx = args.indexOf("--vmd-out");
flags.vmdOut = vmdIdx >= 0 ? args[vmdIdx + 1] : null;
const flagArgs = new Set([flags.mapFile, flags.viaFile, flags.vmdOut].filter(Boolean));
const positional = args.filter((a) => !a.startsWith("--") && !flagArgs.has(a));
const [modelPath, outPath, ...motionPaths] = positional;
if (!modelPath || !outPath || !motionPaths.length) {
  console.error("usage: node scripts/retarget-motion.mjs <model.{pmx,fbx,glb}> <out.glb> <motion...> [--in-place] [--map m.json] [--report]");
  process.exit(2);
}

// ---- VMD 写盘：clip 序列化结果 → 目标骨架可直接绑的 .vmd ----
const VMD_INTERP = Uint8Array.from([
  20, 20, 20, 20, 107, 107, 107, 107, 20, 20, 20, 20, 107, 107, 107, 107, 1,
  ...new Array(47).fill(0),
]);
function writeVmdFile(file, modelName, motions) {
  const header = Buffer.alloc(30, 0);
  Buffer.from("Vocaloid Motion Data 0002", "ascii").copy(header);
  const name = Buffer.alloc(20, 0);
  iconv.encode(modelName, "Shift_JIS").subarray(0, 20).copy(name);
  const parts = [header, name];
  const count = Buffer.alloc(4); count.writeUInt32LE(motions.length); parts.push(count);
  for (const mo of motions) {
    const rec = Buffer.alloc(111, 0);
    iconv.encode(mo.boneName, "Shift_JIS").subarray(0, 15).copy(rec);
    rec.writeUInt32LE(mo.frameNum, 15);
    for (let i = 0; i < 3; i++) rec.writeFloatLE(mo.position[i], 19 + i * 4);
    for (let i = 0; i < 4; i++) rec.writeFloatLE(mo.rotation[i], 31 + i * 4);
    Buffer.from(VMD_INTERP).copy(rec, 47);
    parts.push(rec);
  }
  parts.push(Buffer.alloc(20, 0)); // morph/camera/light/selfshadow/ik 各 u32 计数 = 0
  fs.writeFileSync(file, Buffer.concat(parts));
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const nodeModules = path.join(scriptDir, "..", "node_modules");
const repoRoot = path.join(scriptDir, "..");
const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "retarget-"));
const filesDir = path.join(appDir, "files");

// 模型整目录拷贝（PMX 贴图按相对路径找）；动作只拷文件本体。
const copyTree = (srcDir, dstDir) => {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const src = path.join(entry.parentPath ?? entry.path, entry.name);
    const dst = path.join(dstDir, path.relative(srcDir, src));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
};
const modelDir = path.dirname(path.resolve(modelPath));
const modelName = path.basename(modelPath);
copyTree(modelDir, path.join(filesDir, "model"));
if (flags.viaFile) copyTree(path.dirname(path.resolve(flags.viaFile)), path.join(filesDir, "via"));
for (const m of motionPaths) {
  fs.copyFileSync(path.resolve(m), path.join(filesDir, path.basename(m)));
}
const mapOverride = flags.mapFile ? JSON.parse(fs.readFileSync(flags.mapFile, "utf8")) : {};

fs.writeFileSync(path.join(appDir, "index.html"), `<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/nm/three/build/three.module.js"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "/nm/three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "/nm/three/examples/jsm/loaders/FBXLoader.js";
import { retargetClip } from "/nm/three/examples/jsm/utils/SkeletonUtils.js";
import { GLTFExporter } from "/nm/three/examples/jsm/exporters/GLTFExporter.js";
import { MMDLoader } from "/nm/three-stdlib/loaders/MMDLoader.js";

const MODEL = ${JSON.stringify(`/f/model/${modelName}`)};
const MOTIONS = ${JSON.stringify(motionPaths.map((m) => `/f/${path.basename(m)}`))};
const MAP_OVERRIDE = ${JSON.stringify(mapOverride)};
const IN_PLACE = ${flags.inPlace};
const REPORT = ${flags.report};
const VIA = ${JSON.stringify(flags.viaFile ? `/f/via/${path.basename(flags.viaFile)}` : null)};
const log = (...a) => console.log("[rt]", ...a);

// ---------- 标准骨名归一（与 modelLoader.ts 的 normalizeBoneKey 同源） ----------
const BONE_ALIASES = {
  "全ての親": "root", "全ての親ボーン": "root", root: "root", armature: "root", master: "root",
  "センター": "center", center: "center", centerofmass: "center",
  "グルーブ": "groove", groove: "groove", "操作中心": "controlroot",
  "腰": "hips", hips: "hips", pelvis: "hips", hip: "hips",
  "下半身": "lowerbody", lowerbody: "lowerbody",
  "上半身": "spine", spine: "spine", spine1: "spine",
  "上半身2": "spine2", spine2: "spine2", chest: "spine2",
  "首": "neck", neck: "neck", "頭": "head", head: "head",
  "肩": "shoulder", shoulder: "shoulder",
  "腕": "upperarm", upperarm: "upperarm", arm: "upperarm",
  "ひじ": "forearm", "肘": "forearm", elbow: "forearm", forearm: "forearm", lowerarm: "forearm",
  "手首": "hand", hand: "hand", wrist: "hand",
  "足": "upperleg", thigh: "upperleg", upperleg: "upperleg", upleg: "upperleg",
  "ひざ": "lowerleg", "膝": "lowerleg", knee: "lowerleg", calf: "lowerleg", lowerleg: "lowerleg", leg: "lowerleg",
  "足首": "foot", ankle: "foot", foot: "foot",
  "つま先": "toe", toe: "toe", toebase: "toe",
  "親指": "thumb", thumb: "thumb", "人指": "index", index: "index", forefinger: "index",
  "中指": "middle", middle: "middle", "薬指": "ring", ring: "ring", "小指": "pinky", pinky: "pinky", little: "pinky",
};
function normalizeBoneKey(name) {
  let base = name.trim()
    .replace(/^mixamorig[:_\\s-]*/i, "")
    .replace(/[Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[.\\s_-]+/g, "")
    .toLowerCase();
  let side = "";
  if (base.startsWith("左") || base.startsWith("left")) {
    side = "L"; base = base.startsWith("左") ? base.slice(1) : base.slice(4);
  } else if (base.startsWith("右") || base.startsWith("right")) {
    side = "R"; base = base.startsWith("右") ? base.slice(1) : base.slice(5);
  } else if (/[lr]$/.test(base) && (BONE_ALIASES[base.slice(0, -1)] || /[^\\x00-\\x7f]/.test(base.slice(0, -1)))) {
    side = base.slice(-1).toUpperCase(); base = base.slice(0, -1);
  }
  base = base.replaceAll("ＩＫ", "ik").replaceAll("ひじ", "forearm").replaceAll("ヒジ", "forearm");
  // MMD 形变骨（左足首D 等）：剥掉 D 尾缀归并到同名标准骨——D 骨才是蒙皮实际跟随的骨
  if (/d$/.test(base) && (BONE_ALIASES[base.slice(0, -1)] || /[^\\x00-\\x7f]/.test(base.slice(0, -1)))) {
    base = base.slice(0, -1);
  }
  // mixamorig:LeftHandThumb1 → thumb1L：指名+序号
  const fing = base.match(/^(thumb|index|middle|ring|pinky)(\\d+)?$/);
  if (fing) return (BONE_ALIASES[fing[1]] ?? fing[1]) + (fing[2] ?? "") + side;
  return \`\${BONE_ALIASES[base] ?? base}\${side}\`;
}

// ---------- 模型加载 ----------
function findSkinned(root) {
  let sk = null;
  root.traverse?.((o) => { if (!sk && o.isSkinnedMesh) sk = o; });
  if (!sk && root.isSkinnedMesh) sk = root;
  return sk;
}
async function loadAny(url) {
  const ext = url.toLowerCase().split(".").pop();
  if (ext === "pmx") {
    const mesh = await new MMDLoader().loadAsync(url);
    return { root: mesh, skinned: mesh };
  }
  if (ext === "fbx") {
    const root = await new FBXLoader().loadAsync(url);
    return { root, skinned: findSkinned(root), animations: root.animations };
  }
  const gltf = await new GLTFLoader().loadAsync(url);
  return { root: gltf.scene, skinned: findSkinned(gltf.scene), animations: gltf.animations };
}
function bonesOf(skinnedOrRoot) {
  if (skinnedOrRoot?.skeleton?.bones?.length) return skinnedOrRoot.skeleton.bones;
  const found = [];
  skinnedOrRoot?.traverse?.((o) => { if (o.isBone) found.push(o); });
  return found;
}

// ---------- VMD → 目标骨架（bindVmdToRig 精简移植） ----------
function bindVmdToTarget(vmd, skinned) {
  const bones = skinned.skeleton.bones;
  const boneNames = new Set(bones.filter(b => b.name).map(b => b.name));
  const keyToActual = new Map();
  for (const b of bones) {
    if (!b.name) continue;
    const key = normalizeBoneKey(b.name);
    keyToActual.set(key, keyToActual.has(key) ? null : b.name);
  }
  const groups = new Map();
  for (const mo of vmd.motions ?? []) {
    const g = groups.get(mo.boneName) ?? []; g.push(mo); groups.set(mo.boneName, g);
  }
  const srcNames = [...groups.keys()];
  srcNames.sort((a, b) => Number(boneNames.has(b)) - Number(boneNames.has(a)));
  const picked = new Map(), unmatched = [];
  for (const s of srcNames) {
    const actual = boneNames.has(s) ? s : keyToActual.get(normalizeBoneKey(s));
    if (!actual || picked.has(actual)) { unmatched.push(s); continue; }
    picked.set(actual, s);
  }
  // PMX 的 D 骨（蒙皮实际跟随的形变骨，左足首D 等）：输出是无 grant 解算器的纯 GLB，
  // 必须把旋转直接写到 D 骨上，否则腿等部位在导出文件里不会动。
  for (const [actual, s] of [...picked]) {
    const dName = actual + "D";
    if (boneNames.has(dName) && !picked.has(dName)) picked.set(dName, s);
  }
  const motions = [];
  for (const [actual, s] of picked) for (const mo of groups.get(s)) motions.push({ ...mo, boneName: actual });
  const metadata = { ...vmd.metadata, motionCount: motions.length };
  return { vmd: { ...vmd, metadata, motions }, matched: picked.size, unmatched };
}

// ---------- 主流程 ----------
const { root, skinned: target } = await loadAny(MODEL);
if (!target) throw new Error("模型里找不到 SkinnedMesh（未绑骨？）");
target.userData.bindPose ??= target.skeleton.bones.map(b => b.position.clone());
root.updateMatrixWorld(true);
const tBones = bonesOf(target);
log("target bones", tBones.length);

// 目标髋骨世界高（用于髋部平移缩放）
const hipKeyFor = (names) => ["hips", "center", "lowerbody"].find(k => names.has(k));
const tByKey = new Map(tBones.map(b => [normalizeBoneKey(b.name), b]));
const tHipKey = hipKeyFor(new Set(tByKey.keys())) ?? "hips";
const tHip = tByKey.get(tHipKey);
const tHipY = tHip ? tHip.getWorldPosition(new THREE.Vector3()).y : 1;

function buildBindingMesh(skinned) {
  const bindPose = skinned.userData.bindPose;
  const m = {
    skeleton: {
      bones: skinned.skeleton.bones.map((b, i) => ({
        name: b.name, position: bindPose?.[i] ?? b.position,
      })),
      getBoneByName: (n) => m.skeleton.bones.find(b => b.name === n),
    },
  };
  return m;
}

// 共享重定向：源骨架对象（带 .skeleton）+ 源 clip → 目标 clip
function retargetOne(srcObj, sBones, clip, clipName) {
  const sByKey = new Map(sBones.map(b => [normalizeBoneKey(b.name), b]));
  const names = {}, missed = [];
  for (const tb of tBones) {
    const key = normalizeBoneKey(tb.name);
    const override = MAP_OVERRIDE[key];
    const sb = override ? sBones.find(b => b.name === override) : sByKey.get(key);
    if (sb) names[tb.name] = sb.name; else missed.push(\`\${tb.name}(\${key})\`);
  }
  // 源髋骨 = 带根平移的骨：MMD 是 センター(center)，Mixamo 系是 Hips(hips)
  const sHipBone = ["center", "hips", "lowerbody"].map(k => sByKey.get(k)).find(Boolean);
  srcObj.updateMatrixWorld(true);
  const sHipY = sHipBone ? sHipBone.getWorldPosition(new THREE.Vector3()).y : 1;
  const scale = sHipY !== 0 ? tHipY / sHipY : 1;
  log(clipName, "mapped", Object.keys(names).length, "/", tBones.length, "bones; hip", sHipBone?.name, "scale", scale.toFixed(3));
  if (missed.length) log("unmatched target bones:", missed.slice(0, 12).join(", "));
  if (REPORT) log("name map:", JSON.stringify(names));
  const rc = retargetClip(target, srcObj, clip, {
    names, hip: sHipBone?.name ?? "hips", scale, fps: 30, useTargetMatrix: true,
  });
  rc.name = clipName;
  log("retargeted", rc.name, rc.duration.toFixed(2) + "s", rc.tracks.length, "tracks");
  return rc;
}

const viaModel = VIA ? await loadAny(VIA) : null;
if (viaModel) {
  if (!viaModel.skinned) throw new Error("--via 模型里找不到 SkinnedMesh");
  viaModel.skinned.userData.bindPose ??= viaModel.skinned.skeleton.bones.map(b => b.position.clone());
  viaModel.root.updateMatrixWorld(true);
  log("via model bones", bonesOf(viaModel.skinned).length);
}

const outClips = [];
for (const url of MOTIONS) {
  const ext = url.toLowerCase().split(".").pop();
  const clipName = decodeURIComponent(url.split("/").pop()).replace(/\\.[^.]+$/, "");
  if (ext === "vmd") {
    const vmd = await new Promise((res, rej) => new MMDLoader().loadVMD(url, res, undefined, rej));
    if (viaModel) {
      // 先绑到动作原作者的骨架，再按标准骨名重定向到目标
      const { vmd: bound, matched, unmatched } = bindVmdToTarget(vmd, viaModel.skinned);
      log(clipName, "vmd→via matched", matched, unmatched.length ? "unmatched:" + unmatched.slice(0, 5).join(",") : "");
      const clip = new MMDLoader().animationBuilder.build(bound, buildBindingMesh(viaModel.skinned));
      outClips.push(retargetOne(viaModel.skinned, viaModel.skinned.skeleton.bones, clip, clipName));
      continue;
    }
    const { vmd: bound, matched, unmatched } = bindVmdToTarget(vmd, target);
    log(clipName, "vmd matched", matched, unmatched.length ? "unmatched:" + unmatched.slice(0, 5).join(",") : "");
    const clip = new MMDLoader().animationBuilder.build(bound, buildBindingMesh(target));
    clip.name = clipName;
    outClips.push(clip);
    continue;
  }
  // FBX/GLB：源骨架 + 源 clip → retargetClip
  const src = await loadAny(url);
  const sBones = bonesOf(src.skinned ?? src.root);
  if (!sBones.length) { log(clipName, "no source bones, skipped"); continue; }
  // mixer 绑在含骨架根的对象上（PropertyBinding 会经 root.skeleton 解析骨骼轨迹），
  // 无蒙皮的纯骨骼 FBX 就把 skeleton 挂到 root 上。
  const srcObj = src.skinned ?? src.root;
  srcObj.skeleton ??= new THREE.Skeleton(sBones);
  srcObj.updateMatrixWorld(true);
  for (const clip of src.animations ?? []) {
    const name = src.animations.length > 1 ? \`\${clipName}·\${clip.name}\` : clipName;
    outClips.push(retargetOne(srcObj, sBones, clip, name));
  }
}

// .bones[名].prop → 名.prop（GLTFExporter 按节点名解析轨道）
const boneNameSet = new Set(tBones.map(b => b.name));
for (const clip of outClips) {
  for (const tr of clip.tracks) {
    const m = tr.name.match(/^\\.bones\\[(.+)\\]\\.(position|quaternion|scale)$/);
    if (m && boneNameSet.has(m[1])) tr.name = \`\${m[1]}.\${m[2]}\`;
  }
  if (IN_PLACE) {
    for (const tr of clip.tracks) {
      if (!tr.name.endsWith(".position") || tr.getValueSize() !== 3) continue;
      const key = normalizeBoneKey(tr.name.slice(0, -".position".length));
      if (!["root", "center", "hips", "groove", "controlroot"].includes(key)) continue;
      const v = tr.values;
      for (let i = 0; i + 2 < v.length; i += 3) { v[i] = v[0]; v[i + 2] = v[2]; }
    }
  }
}

// PMX 辅助形变骨（袖/装饰平行链）不在动作里也没物理：冻结会把蒙皮拉成尖刺。
// 给「带蒙皮权重、无旋转轨、父骨也无轨、无轨后代」的骨补跟随轨：复制最近有轨骨的旋转增量。
function augmentClipWithAuxFollow(clip) {
  const bones = target.skeleton.bones;
  const indexOf = new Map(bones.map((b, i) => [b, i]));
  const parentIndex = bones.map((b) => (b.parent ? indexOf.get(b.parent) ?? -1 : -1));
  const quatTracks = new Map();
  for (const track of clip.tracks) {
    const m = track.name.match(/^(.+)\.quaternion$/);
    if (m && boneNameSet.has(m[1])) quatTracks.set(m[1], track);
  }
  if (!quatTracks.size) return 0;
  const tracked = (i) => quatTracks.has(bones[i].name);
  const si = target.geometry.getAttribute("skinIndex");
  const sw = target.geometry.getAttribute("skinWeight");
  const weighted = new Array(bones.length).fill(false);
  if (si && sw) {
    for (let i = 0; i < si.count; i++) {
      if (sw.getX(i) > 0.01) weighted[si.getX(i)] = true;
      if (sw.getY(i) > 0.01) weighted[si.getY(i)] = true;
      if (sw.getZ(i) > 0.01) weighted[si.getZ(i)] = true;
      if (sw.getW(i) > 0.01) weighted[si.getW(i)] = true;
    }
  }
  const bindWorld = target.skeleton.boneInverses.map((m) => m.clone().invert());
  const bindWorldPos = bindWorld.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
  const tmpM = new THREE.Matrix4();
  const bindLocalQ = bones.map((_, i) => {
    const local = parentIndex[i] >= 0 ? tmpM.copy(bindWorld[parentIndex[i]]).invert().multiply(bindWorld[i]) : bindWorld[i];
    return new THREE.Quaternion().setFromRotationMatrix(local);
  });
  const ancestorOfTracked = new Array(bones.length).fill(false);
  for (let i = 0; i < bones.length; i++) {
    if (!tracked(i)) continue;
    for (let p = parentIndex[i]; p >= 0; p = parentIndex[p]) ancestorOfTracked[p] = true;
  }
  const depth = bones.map((_, i) => { let d = 0; for (let p = parentIndex[i]; p >= 0; p = parentIndex[p]) d++; return d; });
  const order = [...bones.keys()].sort((a, b) => depth[a] - depth[b]);
  const donated = new Set();
  let added = 0;
  for (const i of order) {
    const bone = bones[i];
    const pi = parentIndex[i];
    if (!bone.name || !weighted[i] || tracked(i) || ancestorOfTracked[i]) continue;
    if (pi >= 0 && (tracked(pi) || donated.has(pi))) continue;
    let donorIdx = -1, best = Infinity;
    for (let j = 0; j < bones.length; j++) {
      if (!tracked(j)) continue;
      const d = bindWorldPos[i].distanceToSquared(bindWorldPos[j]);
      if (d < best) { best = d; donorIdx = j; }
    }
    const donor = quatTracks.get(bones[donorIdx].name);
    if (!donor) continue;
    const qb = bindLocalQ[i];
    const qbdInv = bindLocalQ[donorIdx].clone().invert();
    const q = new THREE.Quaternion(), out = new THREE.Quaternion(), prev = new THREE.Quaternion();
    const values = new Float32Array(donor.times.length * 4);
    for (let k = 0; k < donor.times.length; k++) {
      q.fromArray(donor.values, k * 4);
      out.copy(qb).multiply(qbdInv).multiply(q);
      if (k > 0 && prev.dot(out) < 0) { out.x *= -1; out.y *= -1; out.z *= -1; out.w *= -1; }
      prev.copy(out);
      out.toArray(values, k * 4);
    }
    clip.tracks.push(new THREE.QuaternionKeyframeTrack(\`\${bone.name}.quaternion\`, Array.from(donor.times), Array.from(values)));
    donated.add(i);
    added++;
  }
  if (added) log("aux follow bones +", added);
  return added;
}
for (const clip of outClips) augmentClipWithAuxFollow(clip);

// --vmd-out：把 clip 序列化成 VMD motion 列表（目标骨架本地四元数 + 髋骨位置偏移）
const VMD_OUT = ${flags.vmdOut ? "true" : "false"};
if (VMD_OUT) {
  const bindPosOf = (bone) => {
    const i = target.skeleton.bones.indexOf(bone);
    return target.userData.bindPose?.[i] ?? bone.position;
  };
  window.__VMD_CLIPS = JSON.stringify(outClips.map(clip => {
    const byBone = new Map();
    for (const tr of clip.tracks) {
      const m = tr.name.match(/^(.+)\.(quaternion|position)$/);
      if (!m || !boneNameSet.has(m[1])) continue;
      // D 骨（左足首D 等）不写进 VMD：MMD 链路靠 grant 解算从主骨传播，
      // 两边都写会在 PMX 上旋转加倍。GLB 导出仍保留 D 骨轨道。
      if (/D$/.test(m[1]) && boneNameSet.has(m[1].slice(0, -1))) continue;
      const e = byBone.get(m[1]) ?? {};
      e[m[2]] = tr; byBone.set(m[1], e);
    }
    const motions = [];
    for (const [name, e] of byBone) {
      const q = e.quaternion;
      if (!q) continue;
      const bone = target.skeleton.getBoneByName(name);
      const bp = bone ? bindPosOf(bone) : { x: 0, y: 0, z: 0 };
      const p = e.position;
      let px = 0, py = 0, pz = 0, pw = 0;
      for (let i = 0; i < q.times.length; i++) {
        const qv = [q.values[4*i], q.values[4*i+1], q.values[4*i+2], q.values[4*i+3]];
        // VMD 按四元数球面插值，先保证半球连续防闪
        if (i > 0 && px*qv[0] + py*qv[1] + pz*qv[2] + pw*qv[3] < 0) { qv[0]*=-1; qv[1]*=-1; qv[2]*=-1; qv[3]*=-1; }
        [px, py, pz, pw] = qv;
        motions.push({
          boneName: name,
          frameNum: Math.round(q.times[i] * 30),
          position: p && i < p.times.length
            ? [p.values[3*i] - bp.x, p.values[3*i+1] - bp.y, p.values[3*i+2] - bp.z]
            : [0, 0, 0],
          rotation: qv,
        });
      }
    }
    return { name: clip.name, motions };
  }));
}

// Toon 材质 GLTFExporter 不认，换成 Standard 保留贴图和颜色
const matFix = new Map();
root.traverse(o => {
  if (!o.isMesh) return;
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  const conv = mats.map(m => {
    if (!m || m.isMeshStandardMaterial) return m;
    if (matFix.has(m)) return matFix.get(m);
    const s = new THREE.MeshStandardMaterial({
      map: m.map ?? null, color: m.color?.clone() ?? new THREE.Color(0xffffff),
      transparent: !!m.transparent, opacity: m.opacity ?? 1, side: m.side ?? THREE.FrontSide,
      roughness: 0.85, metalness: 0,
    });
    matFix.set(m, s); return s;
  });
  o.material = Array.isArray(o.material) ? conv : conv[0];
});

const glbBuf = await new Promise((res, rej) =>
  new GLTFExporter().parse(root, (r) => res(r), rej, { binary: true, animations: outClips }));
const bytes = new Uint8Array(glbBuf);
let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
window.__RESULT = btoa(bin);
window.__REPORT = JSON.stringify({ clips: outClips.map(c => ({ name: c.name, duration: c.duration, tracks: c.tracks.length })), bones: tBones.length });
window.__DONE = true;
</script>`);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };
const serve = (mounts) => http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const m = Object.entries(mounts).find(([k]) => url.startsWith(k));
  if (!m) { res.writeHead(404); res.end(); return; }
  const p = path.join(m[1], url.slice(m[0].length));
  if (!p.startsWith(m[1]) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[path.extname(p)] ?? "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
const server = serve({ "/nm/": nodeModules, "/f/": filesDir, "/": appDir });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));
  page.on("console", (m) => { const t = m.text(); if (t.startsWith("[rt]")) console.error(t); });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.waitForFunction(() => window.__DONE === true, null, { timeout: 300000 });
  const glb = Buffer.from(await page.evaluate(() => window.__RESULT), "base64");
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, glb);
  console.log(JSON.parse(await page.evaluate(() => window.__REPORT)));
  console.log("wrote", path.resolve(outPath), `${(glb.length / 1e6).toFixed(1)}MB`);
  if (flags.vmdOut) {
    const vmdDir = path.resolve(flags.vmdOut);
    fs.mkdirSync(vmdDir, { recursive: true });
    const modelName = path.basename(modelPath).replace(/\.[^.]+$/, "");
    for (const clip of JSON.parse(await page.evaluate(() => window.__VMD_CLIPS ?? "[]"))) {
      const f = path.join(vmdDir, `${clip.name}.vmd`);
      writeVmdFile(f, modelName, clip.motions);
      console.log("wrote", f, clip.motions.length, "keys");
    }
  }
} finally {
  await browser.close();
  server.close();
  fs.rmSync(appDir, { recursive: true, force: true });
}
