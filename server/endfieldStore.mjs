import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import { request as httpRequest } from "node:http";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readAssemblyBomItemThumbnailPng } from "./assemblyBomDb.mjs";
import { importVmdMotion, MAX_MOTION_BYTES } from "./endfieldMotionImport.mjs";

/**
 * 终末地页（EndfieldPage）模型/动作的存储与静态服务。
 * 目录约定：<my_data>/endfield_mods/models/<mod名>/…（PMX + 贴图，整包原样放）
 *          <my_data>/endfield_mods/motions/*.vmd（MMD 动作）。
 * 模型整包几十 MB，按仓库约定放 my_data 不入 git，页面经 /api/endfield/* 读取。
 * my_data 可能挂 C 盘或 E 盘（与 dailyScheduleStore 同一套候选约定）。
 */

const ROOT_CANDIDATES = ["C:\\my_data\\endfield_mods", "E:\\my_data\\endfield_mods"];

async function isDirectory(dir) {
  try {
    return (await fs.stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/** 取第一个真实存在的候选根目录；都不存在时返回第一个（用到时再补建） */
export async function resolveEndfieldRoot() {
  for (const dir of ROOT_CANDIDATES) {
    if (await isDirectory(dir)) return dir;
  }
  return ROOT_CANDIDATES[0];
}

/** 路径守卫：拼出的目标必须仍在 base 内，防 ../ 穿越 */
function safeResolve(base, relative) {
  const target = path.resolve(base, relative);
  if (target !== base && !target.startsWith(base + path.sep)) return null;
  return target;
}

const EXT_MIME = new Map([
  [".png", "image/png"],
  [".bmp", "image/bmp"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".txt", "text/plain; charset=utf-8"],
  [".obj", "text/plain; charset=utf-8"],
]);

/** spa/sph/spa 贴图多为改了扩展名的 png/bmp/tga，按魔数嗅探真实类型（浏览器按内容解码，给准 MIME 更稳） */
async function sniffImageMime(filePath) {
  try {
    const head = Buffer.alloc(8);
    const fh = await fs.open(filePath, "r");
    try {
      await fh.read(head, 0, 8, 0);
    } finally {
      await fh.close();
    }
    if (head[0] === 0x89 && head[1] === 0x50) return "image/png";
    if (head[0] === 0x42 && head[1] === 0x4d) return "image/bmp";
    if (head[0] === 0x49 && head[1] === 0x49) return "image/tiff"; // tga 的 IDX 变体/带版本头
  } catch {
    // 读不到就按未知二进制
  }
  return "application/octet-stream";
}

async function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (EXT_MIME.has(ext)) return EXT_MIME.get(ext);
  if (ext === ".spa" || ext === ".sph" || ext === ".tga") return sniffImageMime(filePath);
  return "application/octet-stream";
}

async function serveFile(req, res, filePath) {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8", ...CORS });
    res.end(JSON.stringify({ message: "文件不存在" }));
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8", ...CORS });
    res.end(JSON.stringify({ message: "不是文件" }));
    return;
  }
  const mime = await mimeFor(filePath);
  // ETag 协商缓存：浏览器刷新时 304，不再重下 38MB 贴图
  const etag = `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  const ifNoneMatch = req.headers["if-none-match"];
  if (ifNoneMatch && ifNoneMatch === etag) {
    res.writeHead(304, { ETag: etag, ...CORS });
    res.end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": stat.size,
    "Cache-Control": "no-cache",
    ETag: etag,
    "Last-Modified": stat.mtime.toUTCString(),
    ...CORS,
  });
  const stream = createReadStream(filePath);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

/** 递归收集 root 下所有文件（相对路径，POSIX 分隔） */
async function walkFiles(dir, current = dir, out = []) {
  let entries;
  try {
    entries = await fs.readdir(current, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(dir, full, out);
    } else if (entry.isFile()) {
      out.push(path.relative(dir, full).replace(/\\/g, "/"));
    }
  }
  return out;
}

/**
 * models/ 下每个子目录一份。
 * 人物：目录里有 .pmx，或目录名带「游戏模型」（角色的游戏网格）。
 * 其余只有 .obj 的目录是物品（如息壤龙泡泡），不进人物列表。
 */
async function readModelDirs(root) {
  const modelsDir = path.join(root, "models");
  if (!(await isDirectory(modelsDir))) return [];
  let entries;
  try {
    entries = await fs.readdir(modelsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const rows = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const files = await walkFiles(modelsDir, path.join(modelsDir, entry.name));
    const meshFiles = files.filter((f) => {
      const low = f.toLowerCase();
      return low.endsWith(".pmx") || low.endsWith(".pmd") || low.endsWith(".obj");
    });
    if (meshFiles.length === 0) continue;
    const character =
      entry.name.includes("游戏模型") || meshFiles.some((f) => /\.(pmx|pmd)$/i.test(f));
    rows.push({ name: entry.name, meshFiles, fileCount: files.length, character });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return rows;
}

async function listModels(root) {
  return (await readModelDirs(root))
    .filter((row) => row.character)
    .map((row) => ({ name: row.name, pmxFiles: row.meshFiles, fileCount: row.fileCount }));
}

/** 物品网格：models/ 里不是人物的 .obj。同一目录有多档时只留 lod0。 */
async function listProps(root) {
  const props = [];
  for (const row of await readModelDirs(root)) {
    if (row.character) continue;
    const objs = row.meshFiles.filter((f) => f.toLowerCase().endsWith(".obj"));
    const lod0 = objs.filter((f) => /lod0/i.test(f));
    for (const file of lod0.length ? lod0 : objs) {
      props.push({ name: row.name, file });
    }
  }
  return props;
}

/** scenes/ 下每个子目录一份场景：根目录 .obj（地形）或 .pmx（MMD 舞台）；vegetation/ 另加载。 */
async function listScenes(root) {
  const scenes = [{ name: "河湾小镇（轻量）", files: [], kind: "builtin", hasVegetation: false }];
  const dir = path.join(root, "scenes");
  if (!(await isDirectory(dir))) return scenes;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return scenes;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sceneDir = path.join(dir, entry.name);
    let files = [];
    try {
      files = (await fs.readdir(sceneDir, { withFileTypes: true }))
        .filter((item) => {
          if (!item.isFile()) return false;
          const lower = item.name.toLowerCase();
          return lower.endsWith(".obj") || lower.endsWith(".pmx") || lower.endsWith(".glb") || lower.endsWith(".gltf");
        })
        .map((item) => `${entry.name}/${item.name}`);
    } catch {
      files = [];
    }
    files.sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    if (files.length === 0) continue;
    const hasVegetation = await isDirectory(path.join(sceneDir, "vegetation"));
    const kind = files.some((f) => /\.glb$|\.gltf$/i.test(f))
      ? "glb"
      : files.some((f) => /\.(pmx|pmd)$/i.test(f))
        ? "pmx"
        : "obj";
    // 可选 scene.json：{"scale": 20} 覆盖 GLB 场景的米→场景单位缩放（默认 12.5）
    let scale;
    try {
      const conf = JSON.parse(await fs.readFile(path.join(sceneDir, "scene.json"), "utf8"));
      if (Number.isFinite(conf?.scale) && conf.scale > 0) scale = conf.scale;
    } catch { /* 没有配置文件就用默认 */ }
    scenes.push({ name: entry.name, files, kind, hasVegetation, ...(scale != null ? { scale } : {}) });
  }
  scenes.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return scenes;
}

function firstCharacterFile(rows) {
  for (const row of rows) {
    if (!row.character) continue;
    const pmx = row.meshFiles.find((f) => /\.(pmx|pmd)$/i.test(f));
    if (pmx) return pmx;
  }
  return rows.find((row) => row.character)?.meshFiles[0] ?? "";
}

/** motions/ 下的 .vmd 清单（带 mtimeMs 供前端做缓存版本号） */
async function listMotions(root) {
  const motionsDir = path.join(root, "motions");
  if (!(await isDirectory(motionsDir))) return [];
  let entries;
  try {
    entries = await fs.readdir(motionsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const motions = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith(".vmd")) continue;
    let mtimeMs = 0;
    try {
      mtimeMs = (await fs.stat(path.join(motionsDir, e.name))).mtimeMs;
    } catch {
      // 读不到 mtime 就当 0
    }
    motions.push({ name: e.name.replace(/\.vmd$/i, ""), file: e.name, mtimeMs });
  }
  motions.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return motions;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...CORS,
  });
  res.end(JSON.stringify(body));
}

// ---- Feudal3D 物品栏：直接读工程 f3d.json（零件自带量化网格，无需转换） ----

const FEUDAL3D_DIR_CANDIDATES = ["C:/my_data/feudal3d_models", "E:/my_data/feudal3d_models"];
let f3dCache = null; // { file, mtimeMs, dir, proj }

async function resolveFeudal3dDir() {
  for (const dir of FEUDAL3D_DIR_CANDIDATES) {
    if (await isDirectory(dir)) return dir;
  }
  return FEUDAL3D_DIR_CANDIDATES[0];
}

async function loadF3dProject() {
  const dir = await resolveFeudal3dDir();
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  let newest = null;
  for (const e of entries) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith(".f3d.json")) continue;
    const mtimeMs = (await fs.stat(path.join(dir, e.name))).mtimeMs;
    if (!newest || mtimeMs > newest.mtimeMs) newest = { name: e.name, mtimeMs };
  }
  if (!newest) return null;
  if (f3dCache && f3dCache.file === newest.name && f3dCache.mtimeMs === newest.mtimeMs) return f3dCache;
  const proj = JSON.parse(await fs.readFile(path.join(dir, newest.name), "utf-8"));
  f3dCache = { file: newest.name, mtimeMs: newest.mtimeMs, dir, proj };
  return f3dCache;
}

function f3dPartName(key) {
  const file = String(key || "").split("|")[0] || "";
  const backslash = String.fromCharCode(92);
  const stem = file.split(backslash).join("/").split("/").pop().replace(/\.[^.]+$/, "");
  return stem || key;
}

/** 物品清单：工程 parts 去重列表（键=源文件|配置） */
async function listFeudal3dItems() {
  const loaded = await loadF3dProject();
  if (!loaded) return { items: [], project: "", projectPath: "" };
  const items = Object.entries(loaded.proj.parts ?? {}).map(([key, value], i) => ({
    id: String(i),
    key,
    name: f3dPartName(key) || `零件${i + 1}`,
    hasMesh: Boolean(value?.mesh),
  }));
  items.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return { items, project: loaded.file, projectPath: path.join(loaded.dir, loaded.file) };
}

/** 终末地武器：weapons/*.obj（游戏里解出来的网格） */
async function listWeapons(root) {
  const dir = path.join(root, "weapons");
  if (!(await isDirectory(dir))) return [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const weapons = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith(".obj")) continue;
    weapons.push({ name: e.name.replace(/\.obj$/i, ""), file: e.name });
  }
  weapons.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return weapons;
}

const SW_BRIDGE_URL = (process.env.SW_PLUGIN_BRIDGE_URL || "http://127.0.0.1:8789").replace(/\/$/, "");
/** 本进程内已经让 SolidWorks 打开过的零件，避免每次开物品栏都再开一遍。 */
const swThumbAttempted = new Set();

function thumbCacheKey(kind, id) {
  return `${kind}:${id}`;
}

function thumbCacheFile(root, cacheKey) {
  const hash = crypto.createHash("sha1").update(cacheKey).digest("hex");
  return path.join(root, "thumbs", `${hash}.png`);
}

async function readCachedThumb(root, cacheKey) {
  try {
    const buf = await fs.readFile(thumbCacheFile(root, cacheKey));
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

function partPathOfKey(key) {
  return String(key || "").split("|")[0].trim();
}

function isCadPath(filePath) {
  return /\.(sldprt|sldasm)$/i.test(filePath);
}

async function officialThumb(name, partPath) {
  try {
    const png = await readAssemblyBomItemThumbnailPng({ partName: name, partPath });
    return png && png.length ? png : null;
  } catch {
    return null;
  }
}

async function resolveItemPng(root, { weapon, part, prop }) {
  if (prop) return readCachedThumb(root, thumbCacheKey("prop", prop));
  if (weapon) return readCachedThumb(root, thumbCacheKey("weapon", weapon));
  if (!part) return null;
  const official = await officialThumb(f3dPartName(part), partPathOfKey(part));
  if (official) return official;
  return readCachedThumb(root, thumbCacheKey("part", part));
}

function postSwBridge(body, timeoutMs) {
  const raw = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const target = new URL(`${SW_BRIDGE_URL}/`);
    const req = httpRequest(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: "/",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": raw.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve(text ? JSON.parse(text) : {});
          } catch {
            reject(new Error(text.slice(0, 180) || "SolidWorks 桥返回非 JSON"));
          }
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("SolidWorks 生成缩略图超时")));
    req.write(raw);
    req.end();
  });
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}

async function readBinaryBody(req, limitBytes = MAX_MOTION_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new Error("动作文件超过 64 MB 限制");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const VIEW_FILE = "view.json";

async function readView(root) {
  let model = "";
  let scene = "";
  let updatedAt = "";
  let legacyPlaced = [];
  let rawPlacedByScene = null;
  try {
    const parsed = JSON.parse(await fs.readFile(path.join(root, VIEW_FILE), "utf8"));
    model = typeof parsed.model === "string" ? parsed.model : "";
    scene = typeof parsed.scene === "string" ? parsed.scene : "";
    updatedAt = parsed.updatedAt || "";
    if (Array.isArray(parsed.placed)) legacyPlaced = parsed.placed;
    if (parsed.placedByScene && typeof parsed.placedByScene === "object" && !Array.isArray(parsed.placedByScene)) {
      rawPlacedByScene = parsed.placedByScene;
    }
  } catch {
    return { model: "", scene: "", updatedAt: "", placed: [], placedByScene: {} };
  }
  const placedByScene = sanitizePlacedByScene(rawPlacedByScene, scene, legacyPlaced);
  if (model && (await isPropModelPath(root, model))) {
    const fallback = firstCharacterFile(await readModelDirs(root));
    if (fallback && fallback !== model) return writeView(root, { model: fallback, scene });
    return { model: "", scene, updatedAt, placed: placedByScene[scene] ?? [], placedByScene };
  }
  if (scene && !(await isSceneName(root, scene))) {
    scene = "";
  }
  return { model, scene, updatedAt, placed: placedByScene[scene] ?? [], placedByScene };
}

/** view.json 里的摆放物字段：只收白名单键，位置必须是 [x,z] 数对 */
function sanitizePlacedItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 500)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const pos = Array.isArray(item.position) && item.position.length === 2
      ? [Number(item.position[0]) || 0, Number(item.position[1]) || 0]
      : null;
    if (!pos) continue;
    const row = {
      name: String(item.name ?? "").slice(0, 80),
      source: ["weapon", "prop", "project", "part", "eng", "lazy"].includes(item.source) ? item.source : "part",
      position: pos,
      rotY: Number(item.rotY) || 0,
    };
    if (item.key != null) row.key = String(item.key).slice(0, 200);
    if (item.projectPath) row.projectPath = String(item.projectPath).slice(0, 400);
    if (Number.isFinite(item.posY)) row.posY = Math.max(0, Math.min(160, Number(item.posY)));
    if (Number.isFinite(item.liftH)) row.liftH = Math.max(8, Math.min(96, Number(item.liftH)));
    if (Number.isFinite(item.boardW)) row.boardW = Math.max(8, Math.min(200, Number(item.boardW)));
    if (Number.isFinite(item.boardL)) row.boardL = Math.max(8, Math.min(200, Number(item.boardL)));
    if (Number.isInteger(item.partIndex) && item.partIndex >= 0 && item.partIndex < 500) row.partIndex = item.partIndex;
    if (typeof item.assemblyId === "string" && item.assemblyId.trim()) row.assemblyId = item.assemblyId.slice(0, 160);
    if (item.ramp && typeof item.ramp === "object" && !Array.isArray(item.ramp)) row.ramp = item.ramp;
    if (item.pickup === "chicken" || item.pickup === "duck") row.pickup = item.pickup;
    // 弹痕记录墙：保留最近 64 个命中点（墙局部坐标+法线+时间戳）
    if (Array.isArray(item.impacts)) {
      const impacts = [];
      for (const rawImpact of item.impacts.slice(-64)) {
        if (!rawImpact || typeof rawImpact !== "object" || Array.isArray(rawImpact)) continue;
        const nums = [rawImpact.x, rawImpact.y, rawImpact.z, rawImpact.nx, rawImpact.ny, rawImpact.nz, rawImpact.at].map((v) => Number(v));
        if (!nums.every(Number.isFinite)) continue;
        impacts.push({ x: nums[0], y: nums[1], z: nums[2], nx: nums[3], ny: nums[4], nz: nums[5], at: nums[6] });
      }
      if (impacts.length) row.impacts = impacts;
    }
    // 装配体子件显隐/透明状态：{ "序号": {h,t} }
    if (item.partVis && typeof item.partVis === "object" && !Array.isArray(item.partVis)) {
      const vis = {};
      for (const [k, v] of Object.entries(item.partVis).slice(0, 128)) {
        if (/^\d{1,3}$/.test(k) && v && typeof v === "object") {
          const flag = {};
          if (v.h) flag.h = true;
          if (v.t) flag.t = true;
          if (Object.keys(flag).length) vis[k] = flag;
        }
      }
      if (Object.keys(vis).length) row.partVis = vis;
    }
    // 驾驶台吸附四足的局部安装位：白名单里没有它会被吃掉，刷新后椅子脱钩
    if (item.quadMount && typeof item.quadMount === 'object' && !Array.isArray(item.quadMount)
      && Array.isArray(item.quadMount.localPosition) && item.quadMount.localPosition.length === 3
      && item.quadMount.localPosition.every((v) => Number.isFinite(Number(v)))) {
      row.quadMount = {
        localPosition: item.quadMount.localPosition.map((v) => Number(v)),
        localRotY: Number(item.quadMount.localRotY) || 0,
      };
    }
    out.push(row);
  }
  return out;
}

/** 按场景分桶的摆放存档。旧版只有全局 placed：迁移时归到当时选中的场景，别的场景不再共用/互相覆盖。 */
function sanitizePlacedByScene(raw, fallbackScene = "", fallbackPlaced = []) {
  const out = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [rawName, rows] of Object.entries(raw).slice(0, 100)) {
      const name = String(rawName || "").trim().slice(0, 120);
      if (!name) continue;
      out[name] = sanitizePlacedItems(rows);
    }
  }
  const legacy = sanitizePlacedItems(fallbackPlaced);
  const fallback = String(fallbackScene || "").trim().slice(0, 120);
  if (fallback && legacy.length && !out[fallback]) out[fallback] = legacy;
  return out;
}

async function isPropModelPath(root, rel) {
  const folder = String(rel || "").replace(/\\/g, "/").split("/")[0];
  if (!folder) return false;
  const row = (await readModelDirs(root)).find((item) => item.name === folder);
  return Boolean(row && !row.character);
}

async function isSceneName(root, name) {
  // 内置场景白名单：与前端 villageWorld.ts VILLAGE_SCENE / minecraft/scene.ts MINECRAFT_SCENE / stairGym.ts GYM_SCENE / shootingRange.ts SHOOTING_RANGE_SCENE 同源
  if (name === "河湾小镇（轻量）" || name === "方块世界（我的世界）" || name === "四足爬梯试验场" || name === "机械射击厂") return true;
  const clean = String(name || "").replace(/\\/g, "/").split("/").filter(Boolean)[0] || "";
  if (!clean || clean.includes("..")) return false;
  return isDirectory(path.join(root, "scenes", clean));
}

/** body 可只带 model 或 scene，未传的字段保留原值。 */
async function writeView(root, body = {}) {
  const current = await readView(root);
  const nextModel =
    body.model !== undefined ? String(body.model || "").replace(/\\/g, "/") : current.model;
  const nextScene =
    body.scene !== undefined ? String(body.scene || "").replace(/\\/g, "/") : current.scene;

  if (nextModel && nextModel !== "builtin:riverbend-traveler") {
    if (await isPropModelPath(root, nextModel)) throw new Error("这是物品，不能当作人物");
    const target = safeResolve(path.join(root, "models"), nextModel);
    if (!target) throw new Error("非法路径");
    const stat = await fs.stat(target).catch(() => null);
    if (!stat?.isFile()) throw new Error("模型不存在");
  }
  if (nextScene && !(await isSceneName(root, nextScene))) {
    throw new Error("场景不存在");
  }

  const placedByScene = { ...(current.placedByScene ?? {}) };
  // placedByScene 逐场景合并（不是整表替换）：多页面/迟到请求不会把别的场景存档抹掉。
  if (body.placedByScene && typeof body.placedByScene === "object" && !Array.isArray(body.placedByScene)) {
    for (const [rawName, rows] of Object.entries(body.placedByScene).slice(0, 100)) {
      const name = String(rawName || "").trim().slice(0, 120);
      if (!name) continue;
      placedByScene[name] = sanitizePlacedItems(rows);
    }
  }
  if (body.placed !== undefined) {
    // placedScene 显式指明这包摆放属于哪个场景；旧客户端没传时退回当前场景，保持兼容。
    const placedScene = String(body.placedScene || nextScene || "").trim().slice(0, 120);
    if (placedScene) placedByScene[placedScene] = sanitizePlacedItems(body.placed);
  }
  const placed = placedByScene[nextScene] ?? [];
  const out = { model: nextModel, scene: nextScene, updatedAt: new Date().toISOString(), placed, placedByScene };
  // 覆盖前留一版滚动备份——placed 曾因为「读档失败→空档水合→自动写回」被清空过
  const viewPath = path.join(root, VIEW_FILE);
  const prev = await fs.readFile(viewPath).catch(() => null);
  if (prev?.length && !prev.equals(Buffer.from(JSON.stringify(out)))) {
    await fs.writeFile(path.join(root, "view.bak.json"), prev).catch(() => {});
  }
  await fs.writeFile(viewPath, JSON.stringify(out));
  return out;
}

// view.json 是读-改-写：PUT 并发时串行化，避免场景切换和摆放保存互相覆盖
let viewWriteQueue = Promise.resolve();
function enqueueWriteView(root, body) {
  const run = viewWriteQueue.then(() => writeView(root, body));
  viewWriteQueue = run.catch(() => {});
  return run;
}

function sendPng(res, buf) {
  res.writeHead(200, {
    "Content-Type": "image/png",
    "Content-Length": buf.length,
    "Cache-Control": "no-cache",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(buf);
}

/**
 * 缺缩略图的零件交给 SolidWorks 打开并生成；武器和仍没有图的零件交给前端渲染。
 */
async function ensureItemThumbnails(root, items) {
  const list = Array.isArray(items) ? items : [];
  const needRender = [];
  const cadPaths = [];
  const cadItems = [];

  for (const raw of list) {
    const key = String(raw?.key ?? "").trim();
    if (!key) continue;
    const source = raw?.source === "weapon" ? "weapon" : raw?.source === "prop" ? "prop" : "part";
    const name = String(raw?.name ?? "").trim() || f3dPartName(key);
    if (source === "weapon" || source === "prop") {
      const cached = await readCachedThumb(root, thumbCacheKey("weapon", key));
      if (!cached) needRender.push({ key, name, source });
      continue;
    }
    const partPath = partPathOfKey(key);
    if (await officialThumb(name, partPath)) continue;
    if (await readCachedThumb(root, thumbCacheKey("part", key))) continue;
    if (isCadPath(partPath) && !swThumbAttempted.has(partPath.toLowerCase())) {
      swThumbAttempted.add(partPath.toLowerCase());
      cadPaths.push(partPath);
      cadItems.push({ key, name, source, partPath });
      continue;
    }
    needRender.push({ key, name, source });
  }

  let message = "";
  if (cadPaths.length) {
    try {
      const bridge = await postSwBridge(
        {
          action: "ensure_document_thumbnails",
          documentPaths: cadPaths,
          suppressUserDialogs: true,
        },
        600_000,
      );
      message = String(bridge?.message || bridge?.Message || "");
      const ok = bridge?.success !== false && bridge?.Success !== false;
      if (!ok && !message) message = "SolidWorks 未生成缩略图";
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    for (const item of cadItems) {
      if (await officialThumb(item.name, item.partPath)) continue;
      if (await readCachedThumb(root, thumbCacheKey("part", item.key))) continue;
      needRender.push({ key: item.key, name: item.name, source: item.source });
    }
  }

  return { ok: true, message, tried: cadPaths.length, needRender };
}

async function saveItemThumbnail(root, body) {
  const key = String(body?.key ?? "").trim();
  const source = body?.source === "weapon" ? "weapon" : body?.source === "prop" ? "prop" : "part";
  const b64 = String(body?.pngBase64 ?? "").replace(/^data:image\/png;base64,/, "").trim();
  if (!key || !b64) throw new Error("缺少 key 或 pngBase64");
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 32 || buf.length > 2_000_000 || buf[0] !== 0x89 || buf[1] !== 0x50) {
    throw new Error("缩略图不是有效 PNG");
  }
  const file = thumbCacheFile(root, thumbCacheKey(source, key));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buf);
  return { ok: true };
}

/** 单个零件的量化网格（原样透传给前端解码） */
async function feudal3dItemMesh(key) {
  const loaded = await loadF3dProject();
  if (!loaded) throw new Error("找不到 Feudal3D 工程（feudal3d_models 下没有 .f3d.json）");
  const part = loaded.proj.parts?.[key];
  if (!part?.mesh) throw new Error("该零件没有内嵌网格");
  // 实体定义一起回传，客户端按体重建才能把 body.color 带上；
  // operations 有 evaluated 时根本用不到，剥掉省体积。
  const nativeBodies = (part.nativeBodies ?? []).map(({ operations, ...body }) => body);
  return {
    name: f3dPartName(key),
    mesh: part.mesh,
    nativeBodies,
    sheet: part.sheet ?? null,
    bodyMeshes: part.bodyMeshes ?? [],
  };
}

/**
 * /api/endfield/* 路由；未命中返回 false 交回主路由。
 * GET /api/endfield/models            → [{name, pmxFiles, fileCount}]
 * GET /api/endfield/models/<name>/…   → 模型包内文件（pmx/png/bmp/spa/toon…）
 * GET /api/endfield/motions           → [{name, file}]
 * GET /api/endfield/motions/<file>    → vmd
 */
export async function handleEndfield(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "POST" && method !== "PUT" && method !== "OPTIONS") return false;
  const rawPath = String(req.url || "").split(/[?#]/)[0];
  let pathname;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    pathname = rawPath;
  }
  if (!pathname.startsWith("/api/endfield/")) return false;

  if (method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
    return true;
  }

  const root = await resolveEndfieldRoot();

  // 懒石3D 提取 GLB 缓存：FeudalWorld 物品栏「懒石3D」页 iframe 抓取查看器导出后存这里，恢复时直接读
  if (pathname === "/api/endfield/lazy-glb") {
    const params = new URL(req.url, "http://localhost").searchParams;
    const id = String(params.get("id") || "").trim();
    if (!/^\d{3,12}$/.test(id)) {
      sendJson(res, 400, { message: "bad id" });
      return true;
    }
    const dir = path.join(root, "lazy_glb");
    const file = path.join(dir, `${id}.glb`);
    if (method === "GET") {
      const buf = await fs.readFile(file).catch(() => null);
      if (!buf) {
        sendJson(res, 404, { message: "no lazy glb cache" });
        return true;
      }
      res.writeHead(200, {
        "Content-Type": "model/gltf-binary",
        "Content-Length": buf.length,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-cache",
      });
      res.end(buf);
      return true;
    }
    if (method === "POST") {
      try {
        const data = await readBinaryBody(req, 320 * 1024 * 1024);
        if (data.length < 20 || data.readUInt32LE(0) !== 0x46546c67) {
          sendJson(res, 400, { message: "not a glb" });
          return true;
        }
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(file, data);
        sendJson(res, 200, { ok: true, bytes: data.length });
      } catch (error) {
        sendJson(res, 400, { message: error instanceof Error ? error.message : String(error) });
      }
      return true;
    }
  }

  if (pathname === "/api/endfield/view" && method === "GET") {
    sendJson(res, 200, await readView(root));
    return true;
  }
  if (pathname === "/api/endfield/view" && method === "PUT") {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await enqueueWriteView(root, body ?? {}));
    } catch (error) {
      sendJson(res, 400, { message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  if (pathname === "/api/endfield/motions" && method === "POST") {
    try {
      const params = new URL(req.url, "http://localhost").searchParams;
      const data = await readBinaryBody(req);
      sendJson(res, 201, await importVmdMotion(root, params.get("name") || "", data));
    } catch (error) {
      sendJson(res, 400, { message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  if (pathname === "/api/endfield/item-thumbnail" && method === "GET") {
    const params = new URL(req.url, "http://localhost").searchParams;
    const weapon = (params.get("weapon") || "").trim();
    const part = (params.get("part") || "").trim();
    const prop = (params.get("prop") || "").trim();
    if (!weapon && !part && !prop) {
      sendJson(res, 400, { message: "缺少 part、weapon 或 prop" });
      return true;
    }
    try {
      const png = await resolveItemPng(root, { weapon, part, prop });
      if (!png) {
        sendJson(res, 404, { message: "无缩略图" });
        return true;
      }
      sendPng(res, png);
    } catch (error) {
      sendJson(res, 500, { message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  if (pathname === "/api/endfield/item-thumbnail" && method === "POST") {
    try {
      sendJson(res, 200, await saveItemThumbnail(root, await readJsonBody(req)));
    } catch (error) {
      sendJson(res, 400, { message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  if (pathname === "/api/endfield/ensure-thumbnails" && method === "POST") {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await ensureItemThumbnails(root, body?.items));
    } catch (error) {
      sendJson(res, 500, { message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  if (method !== "GET") {
    sendJson(res, 404, { message: "未知 endfield 接口" });
    return true;
  }

  if (pathname === "/api/endfield/models") {
    sendJson(res, 200, { models: await listModels(root) });
    return true;
  }
  if (pathname === "/api/endfield/motions") {
    sendJson(res, 200, { motions: await listMotions(root) });
    return true;
  }
  if (pathname === "/api/endfield/rest-pose") {
    const rpDir = await resolveEndfieldRoot();
    try {
      sendJson(res, 200, JSON.parse(await fs.readFile(path.join(rpDir, "motions", "rest_pose.json"), "utf-8")));
    } catch {
      sendJson(res, 200, {});
    }
    return true;
  }
  if (pathname === "/api/endfield/weapons") {
    sendJson(res, 200, { weapons: await listWeapons(root), props: await listProps(root) });
    return true;
  }
  if (pathname === "/api/endfield/scenes") {
    sendJson(res, 200, { scenes: await listScenes(root) });
    return true;
  }
  if (pathname === "/api/endfield/feudal3d-items") {
    try {
      sendJson(res, 200, await listFeudal3dItems());
    } catch (error) {
      sendJson(res, 500, { message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  const modelsPrefix = "/api/endfield/models/";
  if (pathname === "/api/endfield/feudal3d-item-mesh") {
    const part = (new URL(req.url, "http://localhost").searchParams.get("part") || "").trim();
    try {
      sendJson(res, 200, await feudal3dItemMesh(part));
    } catch (error) {
      sendJson(res, 500, { message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  const motionsPrefix = "/api/endfield/motions/";
  const weaponsPrefix = "/api/endfield/weapons/";
  const scenesPrefix = "/api/endfield/scenes/";
  if (pathname.startsWith(scenesPrefix)) {
    const target = safeResolve(path.join(root, "scenes"), pathname.slice(scenesPrefix.length));
    if (!target) {
      sendJson(res, 400, { message: "非法路径" });
      return true;
    }
    await serveFile(req, res, target);
    return true;
  }
  if (pathname.startsWith(weaponsPrefix)) {
    const target = safeResolve(path.join(root, "weapons"), pathname.slice(weaponsPrefix.length));
    if (!target) {
      sendJson(res, 400, { message: "非法路径" });
      return true;
    }
    await serveFile(req, res, target);
    return true;
  }
  if (pathname.startsWith(modelsPrefix)) {
    const target = safeResolve(path.join(root, "models"), pathname.slice(modelsPrefix.length));
    if (!target) {
      sendJson(res, 400, { message: "非法路径" });
      return true;
    }
    await serveFile(req, res, target);
    return true;
  }
  if (pathname.startsWith(motionsPrefix)) {
    const target = safeResolve(path.join(root, "motions"), pathname.slice(motionsPrefix.length));
    if (!target) {
      sendJson(res, 400, { message: "非法路径" });
      return true;
    }
    await serveFile(req, res, target);
    return true;
  }

  sendJson(res, 404, { message: "未知 endfield 接口" });
  return true;
}
