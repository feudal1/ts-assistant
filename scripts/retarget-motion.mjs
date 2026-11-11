// 跨骨架动作重定向烘焙：任意人物模型 + 任意来源动作 → 单文件带动画 GLB。
//   node scripts/retarget-motion.mjs <模型.{pmx,fbx,glb,gltf}> <输出.glb> <动作1.{vmd,fbx,glb}> [动作2...]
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

const args = process.argv.slice(2);
const flags = { inPlace: args.includes("--in-place"), report: args.includes("--report") };
const mapIdx = args.indexOf("--map");
flags.mapFile = mapIdx >= 0 ? args[mapIdx + 1] : null;
const positional = args.filter((a, i) => !a.startsWith("--") && a !== flags.mapFile);
const [modelPath, outPath, ...motionPaths] = positional;
if (!modelPath || !outPath || !motionPaths.length) {
  console.error("usage: node scripts/retarget-motion.mjs <model.{pmx,fbx,glb}> <out.glb> <motion...> [--in-place] [--map m.json] [--report]");
  process.exit(2);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const nodeModules = path.join(scriptDir, "..", "node_modules");
const repoRoot = path.join(scriptDir, "..");
const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "retarget-"));
const filesDir = path.join(appDir, "files");

// 模型整目录拷贝（PMX 贴图按相对路径找）；动作只拷文件本体。
const modelDir = path.dirname(path.resolve(modelPath));
const modelName = path.basename(modelPath);
fs.mkdirSync(path.join(filesDir, "model"), { recursive: true });
for (const entry of fs.readdirSync(modelDir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const src = path.join(entry.parentPath ?? entry.path, entry.name);
  const rel = path.relative(modelDir, src);
  const dst = path.join(filesDir, "model", rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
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
  // PMX 的 D 骨（蒙皮实际绑的形变骨）继承旋转
  const grants = skinned.geometry?.userData?.MMD?.grants ?? [];
  for (const [actual, s] of [...picked]) {
    const dName = actual + "D";
    const si = bones.findIndex(b => b.name === actual);
    const di = bones.findIndex(b => b.name === dName);
    const inherits = grants.some(g => g.index === di && g.parentIndex === si && g.affectRotation && g.ratio !== 0);
    if (/^(upperleg|lowerleg|foot)[LR]$/.test(normalizeBoneKey(actual)) && boneNames.has(dName) && !picked.has(dName) && !inherits)
      picked.set(dName, s);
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

const outClips = [];
for (const url of MOTIONS) {
  const ext = url.toLowerCase().split(".").pop();
  const clipName = decodeURIComponent(url.split("/").pop()).replace(/\\.[^.]+$/, "");
  if (ext === "vmd") {
    const vmd = await new Promise((res, rej) => new MMDLoader().loadVMD(url, res, undefined, rej));
    const { vmd: bound, matched, unmatched } = bindVmdToTarget(vmd, target);
    log(clipName, "vmd matched", matched, unmatched.length ? "unmatched:" + unmatched.slice(0, 5).join(",") : "");
    const bindPose = target.userData.bindPose;
    const bindingMesh = {
      skeleton: {
        bones: target.skeleton.bones.map((b, i) => ({
          name: b.name, position: bindPose?.[i] ?? b.position,
        })),
        getBoneByName: (n) => bindingMesh.skeleton.bones.find(b => b.name === n),
      },
    };
    const clip = new MMDLoader().animationBuilder.build(bound, bindingMesh);
    clip.name = clipName;
    outClips.push(clip);
    continue;
  }
  // FBX/GLB：源骨架 + 源 clip → retargetClip
  const src = await loadAny(url);
  const sBones = bonesOf(src.skinned ?? src.root);
  if (!sBones.length) { log(clipName, "no source bones, skipped"); continue; }
  const sByKey = new Map(sBones.map(b => [normalizeBoneKey(b.name), b]));
  // names: 目标骨名 → 源骨名（按标准键对齐；--map 可手动补键名）
  const names = {}, missed = [];
  for (const tb of tBones) {
    const key = normalizeBoneKey(tb.name);
    const override = MAP_OVERRIDE[key];
    const sb = override ? sBones.find(b => b.name === override) : sByKey.get(key);
    if (sb) names[tb.name] = sb.name; else missed.push(\`\${tb.name}(\${key})\`);
  }
  const sHipKey = hipKeyFor(new Set(sByKey.keys())) ?? "hips";
  const sHipBone = sByKey.get(sHipKey);
  src.root.updateMatrixWorld(true);
  const sHipY = sHipBone ? sHipBone.getWorldPosition(new THREE.Vector3()).y : 1;
  const scale = sHipY !== 0 ? tHipY / sHipY : 1;
  log(clipName, "mapped", Object.keys(names).length, "/", tBones.length, "bones; hip", sHipBone?.name, "scale", scale.toFixed(3));
  if (missed.length) log("unmatched target bones:", missed.slice(0, 12).join(", "));
  if (REPORT) log("name map:", JSON.stringify(names));
  // mixer 绑在含骨架根的对象上（PropertyBinding 会经 root.skeleton 解析骨骼轨迹），
  // 无蒙皮的纯骨骼 FBX 就把 skeleton 挂到 root 上。
  const srcObj = src.skinned ?? src.root;
  srcObj.skeleton ??= new THREE.Skeleton(sBones);
  for (const clip of src.animations ?? []) {
    const rc = retargetClip(target, srcObj, clip, {
      names, hip: sHipBone?.name ?? "hips", scale, fps: 30, useTargetMatrix: true,
    });
    rc.name = src.animations.length > 1 ? \`\${clipName}·\${clip.name}\` : clipName;
    outClips.push(rc);
    log("retargeted", rc.name, rc.duration.toFixed(2) + "s", rc.tracks.length, "tracks");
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
} finally {
  await browser.close();
  server.close();
  fs.rmSync(appDir, { recursive: true, force: true });
}
