import { spawn } from "node:child_process";
import { createReadStream, promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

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
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ message: "文件不存在" }));
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ message: "不是文件" }));
    return;
  }
  const mime = await mimeFor(filePath);
  // ETag 协商缓存：浏览器刷新时 304，不再重下 38MB 贴图
  const etag = `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  const ifNoneMatch = req.headers["if-none-match"];
  if (ifNoneMatch && ifNoneMatch === etag) {
    res.writeHead(304, { ETag: etag });
    res.end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": stat.size,
    "Cache-Control": "no-cache",
    ETag: etag,
    "Last-Modified": stat.mtime.toUTCString(),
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

/** models/ 下的 mod 清单：一个子目录一个 mod，列出其中的 .pmx */
async function listModels(root) {
  const modelsDir = path.join(root, "models");
  if (!(await isDirectory(modelsDir))) return [];
  let entries;
  try {
    entries = await fs.readdir(modelsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const models = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const files = await walkFiles(modelsDir, path.join(modelsDir, entry.name));
    const pmxFiles = files.filter((f) => {
      const low = f.toLowerCase();
      return low.endsWith(".pmx") || low.endsWith(".obj");
    });
    if (pmxFiles.length === 0) continue;
    models.push({ name: entry.name, pmxFiles, fileCount: files.length });
  }
  models.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return models;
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

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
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
  if (!loaded) return { items: [], project: "" };
  const items = Object.entries(loaded.proj.parts ?? {}).map(([key, value], i) => ({
    id: String(i),
    key,
    name: f3dPartName(key) || `零件${i + 1}`,
    hasMesh: Boolean(value?.mesh),
  }));
  items.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return { items, project: loaded.file };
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

/** 单个零件的量化网格（原样透传给前端解码） */
async function feudal3dItemMesh(key) {
  const loaded = await loadF3dProject();
  if (!loaded) throw new Error("找不到 Feudal3D 工程（feudal3d_models 下没有 .f3d.json）");
  const part = loaded.proj.parts?.[key];
  if (!part?.mesh) throw new Error("该零件没有内嵌网格");
  return { name: f3dPartName(key), mesh: part.mesh };
}

/**
 * /api/endfield/* 路由；未命中返回 false 交回主路由。
 * GET /api/endfield/models            → [{name, pmxFiles, fileCount}]
 * GET /api/endfield/models/<name>/…   → 模型包内文件（pmx/png/bmp/spa/toon…）
 * GET /api/endfield/motions           → [{name, file}]
 * GET /api/endfield/motions/<file>    → vmd
 */
export async function handleEndfield(req, res) {
  if (req.method !== "GET") return false;
  const rawPath = String(req.url || "").split(/[?#]/)[0];
  let pathname;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    pathname = rawPath;
  }
  if (!pathname.startsWith("/api/endfield/")) return false;

  const root = await resolveEndfieldRoot();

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
    sendJson(res, 200, { weapons: await listWeapons(root) });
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
