/**
 * 配合面历史 GLB 离屏渲染（面片预览同款效果，输出 PNG 图片）。
 *
 * 单件模式：
 *   npx electron scripts/render-mate-face-visual.mjs <historyJson> [零件名关键字...]
 *     每个带 GLB 外形且命中过滤的零件出一张「灰色零件外形 + 彩色配合/拟用面」PNG。
 *
 * 合成模式（多张合一张，便于打印对照）：
 *   npx electron scripts/render-mate-face-visual.mjs --combine <outPng> [--title 标题]
 *     [--labels 行1,行2] <json>[|零件1,零件2][|配合名] <json2>[...] ...
 *     每个历史 JSON 一行，行内每个命中零件一格；格内只画过滤后的配合面。
 *   例：
 *     npx electron scripts/render-mate-face-visual.mjs --combine out.png \
 *       --title "重合配合对照" --labels "对照·现有重合158","新建·拟用配合" \
 *       "E:/my_data/mate_face_visuals/xxx.json|滚筒08A-1-双塔-17,11齿26节-21|重合158" \
 *       "E:/my_data/mate_face_visuals/yyy.json"
 *
 * 渲染与页面「面片预览」同一管线：three + DRACOLoader + 装配位姿矩阵对齐，
 * 灰色零件外形 + 彩色配合/拟用面（depthTest 关闭保证任何角度可见）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain } from "electron";

const WIDTH = 1400;
const HEIGHT = 1050;

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const nodeModules = path.join(scriptDir, "..", "node_modules");

function parseArgv(argv) {
  const rest = [];
  const opts = { combine: false, title: "", labels: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--combine") opts.combine = argv[++i] ?? true;
    else if (a === "--title") opts.title = argv[++i] ?? "";
    else if (a === "--labels") opts.labels = String(argv[++i] ?? "").split(",").map((s) => s.trim());
    else rest.push(a);
  }
  return { opts, rest };
}

function parseSpec(arg) {
  if (typeof arg !== "string") return { jsonPath: "", components: [], mateName: "" };
  // <json路径>[|零件名1,零件名2][|配合名]
  const parts = String(arg).split("|");
  const components = (parts[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const mateName = (parts[2] ?? "").trim();
  return { jsonPath: parts[0].trim(), components, mateName };
}

function safeFileName(name) {
  const cleaned = String(name || "part").replace(/[\\/:*?"<>|]/g, "_").trim();
  return cleaned.length > 64 ? cleaned.slice(0, 64) : cleaned || "part";
}

function flattenVertices(raw) {
  const out = [];
  for (const v of raw || []) {
    if (Array.isArray(v) && v.length >= 3) out.push(Number(v[0]), Number(v[1]), Number(v[2]));
  }
  return out;
}

function buildJobs(hist, filters) {
  const rows = (hist.Rows || []).filter((r) => (r.MeshVertices || []).length >= 3);
  const jobs = [];
  for (const bg of hist.Backgrounds || []) {
    if (!bg.GlbPath || !fs.existsSync(bg.GlbPath)) continue;
    if (filters.components.length > 0
      && !filters.components.some((f) => (bg.ComponentName || "").toLowerCase().includes(f.toLowerCase()))) {
      continue;
    }
    const faces = rows
      .filter((r) => (r.ComponentName || "") === (bg.ComponentName || ""))
      .filter((r) => !filters.mateName || String(r.MateName || "").includes(filters.mateName))
      .map((r) => ({
        label: `${r.EntityType || "面"} · ${r.MateType || ""} ${r.MateName || ""}`.trim(),
        color: r.ColorHex || "#2563eb",
        vertices: flattenVertices(r.MeshVertices),
        indices: (r.MeshIndices || []).map((i) => Math.trunc(Number(i))),
      }))
      .filter((f) => f.vertices.length >= 9);
    if (faces.length === 0) continue;
    jobs.push({
      title: `${bg.ComponentName} · 配合${filters.mateName ? "" : "前拟用"}面`,
      componentName: bg.ComponentName,
      glbDataUrl: "data:model/gltf-binary;base64," + fs.readFileSync(bg.GlbPath).toString("base64"),
      faces,
    });
  }
  return jobs;
}

function writeRenderApp(specs, combine) {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "mate-face-render-"));
  const vendor = (rel) => fs.copyFileSync(path.join(nodeModules, rel), path.join(appDir, path.basename(rel)));
  vendor("three/build/three.module.js");
  vendor("three/build/three.core.js");
  fs.mkdirSync(path.join(appDir, "loaders"));
  fs.mkdirSync(path.join(appDir, "utils"));
  fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/loaders/GLTFLoader.js"), path.join(appDir, "loaders/GLTFLoader.js"));
  fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/loaders/DRACOLoader.js"), path.join(appDir, "loaders/DRACOLoader.js"));
  fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/utils/BufferGeometryUtils.js"), path.join(appDir, "utils/BufferGeometryUtils.js"));
  fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/utils/SkeletonUtils.js"), path.join(appDir, "utils/SkeletonUtils.js"));

  const dracoDir = path.join(scriptDir, "..", "public", "draco");
  const payload = {
    specs: specs.map((s) => ({
      historyId: s.hist.Meta?.Id ?? "",
      label: s.label ?? "",
      jobs: s.jobs,
    })),
    combine,
    draco: {
      wrapper: fs.readFileSync(path.join(dracoDir, "draco_wasm_wrapper.js"), "utf8"),
      wasm: fs.readFileSync(path.join(dracoDir, "draco_decoder.wasm")).toString("base64"),
    },
  };
  const inline = JSON.stringify(payload).replace(/</g, "\\u003c");
  fs.writeFileSync(path.join(appDir, "jobs.js"), `window.__RENDER_PAYLOAD=${inline};\n`);
  fs.writeFileSync(
    path.join(appDir, "index.html"),
    `<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"./three.module.js"}}</script>
<script src="./jobs.js"></script>
<script type="module" src="./renderer.js"></script>`,
  );
  fs.writeFileSync(
    path.join(appDir, "renderer.js"),
    `import * as THREE from "three";
import { GLTFLoader } from "./loaders/GLTFLoader.js";
import { DRACOLoader } from "./loaders/DRACOLoader.js";

const W = ${WIDTH}, H = ${HEIGHT};
// ES 模块作用域没有裸 require，走 nodeIntegration 注入的 window.require
const { ipcRenderer } = window.require("electron");
const payload = window.__RENDER_PAYLOAD;
const cellResults = [];

function toBlobUrl(bytes, mime) {
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

async function makeGltfLoader() {
  const wasmBytes = Uint8Array.from(atob(payload.draco.wasm), (c) => c.charCodeAt(0));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.endsWith("draco_wasm_wrapper.js")) return toBlobUrl(payload.draco.wrapper, "text/javascript");
    if (url.endsWith("draco_decoder.wasm")) return toBlobUrl(wasmBytes, "application/wasm");
    return url;
  });
  const draco = new DRACOLoader(manager);
  draco.setDecoderPath("");
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  return loader;
}

function faceBoxAndNormal(face, matrix) {
  const p = face.vertices;
  const box = new THREE.Box3();
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cr = new THREE.Vector3();
  const n = new THREE.Vector3();
  let bestArea = 0;
  const hasIndex = face.indices && face.indices.length >= 3;
  const triCount = hasIndex ? face.indices.length / 3 : p.length / 9;
  for (let t = 0; t < triCount; t++) {
    const o = t * 3;
    va.fromArray(p, hasIndex ? face.indices[o] * 3 : o * 3).applyMatrix4(matrix);
    vb.fromArray(p, hasIndex ? face.indices[o + 1] * 3 : o * 3 + 3).applyMatrix4(matrix);
    vc.fromArray(p, hasIndex ? face.indices[o + 2] * 3 : o * 3 + 6).applyMatrix4(matrix);
    box.expandByPoint(va); box.expandByPoint(vb); box.expandByPoint(vc);
    ab.subVectors(vb, va); ac.subVectors(vc, va);
    cr.crossVectors(ab, ac);
    const area = cr.length() / 2;
    if (area > bestArea) { bestArea = area; n.copy(cr).normalize(); }
  }
  return { box, normal: n };
}

function drawLegend(ctx, job) {
  ctx.fillStyle = "#0f172a";
  ctx.font = "700 26px 'Microsoft YaHei', 'Segoe UI', sans-serif";
  ctx.fillText(job.title, 16, 38);
  ctx.font = "16px 'Microsoft YaHei', 'Segoe UI', sans-serif";
  let y = 68;
  for (const face of job.faces) {
    ctx.fillStyle = face.color;
    ctx.fillRect(18, y - 11, 14, 14);
    ctx.fillStyle = "#334155";
    ctx.fillText(face.label, 40, y + 2);
    y += 24;
  }
}

async function renderCell(job, loader) {
  const gltf = await loader.loadAsync(job.glbDataUrl);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#f8fafc");
  scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.4));
  const light = new THREE.DirectionalLight(0xffffff, 2.2);
  light.position.set(3, 4, 5);
  scene.add(light);

  const model = gltf.scene.clone(true);
  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.material = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72, metalness: 0.04 });
  });
  scene.add(model);
  model.updateMatrixWorld(true);
  // 与页面 MateFaceGlbViewer 一致：覆盖层必须用首个网格的位姿矩阵（XR 导出节点带装配位姿）
  let overlayMatrix = null;
  model.traverse((node) => {
    if (!overlayMatrix && node.isMesh) overlayMatrix = node.matrixWorld.clone();
  });
  overlayMatrix = overlayMatrix ?? new THREE.Matrix4();

  const overlay = new THREE.Group();
  overlay.matrixAutoUpdate = false;
  overlay.matrix.copy(overlayMatrix);
  for (const face of job.faces) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(face.vertices, 3));
    if (face.indices.length >= 3) geometry.setIndex(face.indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: new THREE.Color(face.color || "#2563eb"),
      transparent: true,
      opacity: 0.5,
      // 拟用面可能被零件自身完全遮住（如相切条/端面），必须任何角度可见
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }));
    mesh.renderOrder = 3;
    overlay.add(mesh);
  }
  scene.add(overlay);

  // 相机对焦配合/拟用面：沿面法线方向斜视，面片放大且保留零件外形上下文。
  const fov = THREE.MathUtils.degToRad(38);
  const camera = new THREE.PerspectiveCamera(38, W / H, 0.001, 100);
  const first = job.faces[0];
  const { box, normal } = faceBoxAndNormal(first, overlayMatrix);
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-4);
  const dir = normal.lengthSq() > 1e-9 ? normal.clone() : new THREE.Vector3(0.6, 0.5, 1);
  dir.add(new THREE.Vector3(0, 0.42, 0.86)).normalize();
  if (Math.abs(dir.y) > 0.95) { dir.y = dir.y > 0 ? 0.95 : -0.95; dir.normalize(); }
  const dist = (radius / Math.sin(fov / 2)) * 1.45;
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.lookAt(center);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H);
  renderer.setPixelRatio(1);
  document.body.appendChild(renderer.domElement);
  renderer.render(scene, camera);

  const out = document.createElement("canvas");
  out.width = W; out.height = H;
  const ctx = out.getContext("2d");
  ctx.drawImage(renderer.domElement, 0, 0);
  drawLegend(ctx, job);
  const dataUrl = out.toDataURL("image/png");

  renderer.dispose();
  renderer.forceContextLoss();
  renderer.domElement.remove();
  return dataUrl;
}

async function composeCombined(cells, groups) {
  // cells: [{specIndex, componentName, caption, dataUrl}] 按行分组
  const CW = 1100, CH = 825, pad = 28, titleH = 76, rowLabelH = 48, captionH = 40;
  const rows = groups.map((g) => ({
    label: g.label,
    cells: cells.filter((c) => c.specIndex === g.specIndex && c.dataUrl),
  }));
  const cols = Math.max(1, ...rows.map((r) => r.cells.length));
  const canvas = document.createElement("canvas");
  canvas.width = pad + cols * (CW + pad);
  canvas.height = titleH + rows.length * (rowLabelH + CH + captionH + pad) + pad;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0f172a";
  ctx.font = "700 40px 'Microsoft YaHei', 'Segoe UI', sans-serif";
  ctx.fillText(payload.combine.title || "配合面对照", pad, titleH - 20);
  let y = titleH;
  for (const row of rows) {
    ctx.fillStyle = "#1e293b";
    ctx.font = "700 30px 'Microsoft YaHei', 'Segoe UI', sans-serif";
    ctx.fillText(row.label, pad, y + rowLabelH - 12);
    let x = pad;
    for (const cell of row.cells) {
      // 必须等图加载完再画，否则 drawImage 静默画白
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error("格图加载失败"));
        img.src = cell.dataUrl;
      });
      ctx.drawImage(img, 0, 0, img.width, img.height, x, y, CW, CH);
      ctx.strokeStyle = "#cbd5e1";
      ctx.strokeRect(x + 0.5, y + 0.5, CW - 1, CH - 1);
      ctx.fillStyle = "#475569";
      ctx.font = "22px 'Microsoft YaHei', 'Segoe UI', sans-serif";
      ctx.fillText(cell.caption, x + 4, y + CH + captionH - 12);
      x += CW + pad;
    }
    y += rowLabelH + CH + captionH + pad;
  }
  return canvas.toDataURL("image/png");
}

(async () => {
  const loader = await makeGltfLoader();
  const cells = [];
  for (const spec of payload.specs) {
    for (const job of spec.jobs) {
      try {
        cells.push({
          specIndex: payload.specs.indexOf(spec),
          componentName: job.componentName,
          caption: job.componentName + " · " + job.faces.map((f) => f.label).join(" / "),
          dataUrl: await renderCell(job, loader),
        });
      } catch (err) {
        cells.push({ componentName: job.componentName, error: String(err && err.message || err) });
      }
    }
  }

  if (payload.combine) {
    const groups = payload.specs.map((spec, i) => ({
      specIndex: i,
      label: spec.label || (i === 0 ? "对照 · 现有配合" : "新建 · 拟用配合"),
    }));
    const dataUrl = await composeCombined(cells, groups);
    ipcRenderer.send("render-finished", JSON.stringify({ combined: true, dataUrl, cells }));
    return;
  }

  ipcRenderer.send("render-finished", JSON.stringify({ combined: false, cells }));
})();
`,
  );
  return appDir;
}

app.whenReady().then(async () => {
  const timeout = setTimeout(() => {
    console.error("渲染超时（120s）");
    app.exit(1);
  }, 120_000);
  try {
    const { opts, rest } = parseArgv(process.argv.slice(2));
    const specs = [];
    if (opts.combine) {
      if (rest.length < 1) {
        console.error("用法: --combine <outPng> [--title 标题] [--labels 行1,行2] <json>[|零件,零件][|配合名] ...");
        app.exit(1);
        return;
      }
      for (const arg of rest) {
        const spec = parseSpec(arg);
        if (!fs.existsSync(spec.jsonPath)) {
          console.error("历史 JSON 不存在: " + spec.jsonPath);
          app.exit(1);
          return;
        }
        const hist = JSON.parse(fs.readFileSync(spec.jsonPath, "utf8"));
        const jobs = buildJobs(hist, spec);
        specs.push({ hist, jobs, label: opts.labels[specs.length] ?? "" });
      }
    } else {
      const historyJsonPath = rest[0];
      if (!historyJsonPath || !fs.existsSync(historyJsonPath)) {
        console.error("用法: npx electron scripts/render-mate-face-visual.mjs <historyJson> [零件名关键字...]");
        app.exit(1);
        return;
      }
      const hist = JSON.parse(fs.readFileSync(historyJsonPath, "utf8"));
      const filters = { components: rest.slice(1), mateName: "" };
      specs.push({ hist, jobs: buildJobs(hist, filters), label: "" });
    }

    if (specs.every((s) => s.jobs.length === 0)) {
      console.log(JSON.stringify({ ok: false, error: "没有可渲染的零件（缺 GLB 或面网格，或过滤条件过严）" }));
      clearTimeout(timeout);
      app.exit(1);
      return;
    }

    const appDir = writeRenderApp(specs, opts.combine ? { title: opts.title } : null);
    const win = new BrowserWindow({
      show: false,
      width: WIDTH,
      height: HEIGHT,
      useContentSize: true,
      webPreferences: {
        contextIsolation: false,
        nodeIntegration: true,
        sandbox: false,
        webSecurity: false,
        offscreen: true,
      },
    });
    await win.loadFile(path.join(appDir, "index.html"));

    const payload = await new Promise((resolve) => {
      ipcMain.once("render-finished", (_event, json) => resolve(JSON.parse(json)));
    });

    const outputs = [];
    if (payload.combined) {
      fs.writeFileSync(opts.combine, Buffer.from(String(payload.dataUrl).split(",")[1], "base64"));
      outputs.push({ combined: true, pngPath: opts.combine });
    }
    const outDir = path.dirname(specs[0].hist.Meta?.JsonPath ?? process.cwd());
    let index = 0;
    for (const item of payload.cells) {
      if (item.error || !item.dataUrl) {
        outputs.push({ componentName: item.componentName, error: item.error || "无图像数据" });
        continue;
      }
      if (payload.combined) {
        // 单格图也一并落盘，便于单独查看
        const pngPath = path.join(
          path.dirname(opts.combine),
          path.basename(opts.combine, ".png") + `__${index}_${safeFileName(item.componentName)}.png`);
        fs.writeFileSync(pngPath, Buffer.from(String(item.dataUrl).split(",")[1], "base64"));
        outputs.push({ componentName: item.componentName, pngPath });
        index++;
      } else {
        const historyId = specs[0].hist.Meta?.Id ?? String(Date.now());
        const pngPath = path.join(outDir, `${historyId}_planned__${index}_${safeFileName(item.componentName)}.png`);
        fs.writeFileSync(pngPath, Buffer.from(String(item.dataUrl).split(",")[1], "base64"));
        outputs.push({ componentName: item.componentName, pngPath });
        index++;
      }
    }

    fs.rmSync(appDir, { recursive: true, force: true });
    console.log(JSON.stringify({ ok: outputs.some((o) => o.pngPath), outputs }, null, 1));
    clearTimeout(timeout);
    app.exit(0);
  } catch (err) {
    console.error("渲染失败:", err && err.stack || err);
    clearTimeout(timeout);
    app.exit(1);
  }
});
