/** FeudalWorld 打成 Windows 桌面 exe：WebView2 壳跑完整 ts-assistant web 应用（Endfield 页签）。
 * 用法：npm run build:web 之后跑 node scripts/build-feudalworld-exe.mjs
 * 产物：dist-feudalworld-exe/ = FeudalWorld.exe + WebView2 三个 dll + game/（整份 dist-web）+ data/
 *
 * data/ 是「chat-proxy 不在时」的离线物品快照：最新 f3d 工程（零件自带量化网格）、
 * 武器/道具网格、物品缩略图、当前 view.json。人物 PMX/动作/场景太大不烘——
 * 离线时页面自动回落内置旅人 + 河湾小镇。缩略图优先拷 my_data 已有缓存，
 * 缺的趁 chat-proxy 在跑时经 /api/endfield/item-thumbnail 预取补齐（官方 BOM 图也走这里）。 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, cpSync, copyFileSync, rmSync, writeFileSync, readdirSync, statSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const gameSrc = join(root, "dist-web");
const out = join(root, "dist-feudalworld-exe");
const wvDir = join(root, ".local", "webview2");
const WV_VERSION = "1.0.4370.26";
const CSC_CANDIDATES = [
  // VS BuildTools 的 Roslyn csc（支持新语法）；老 framework csc 只到 C# 5 做兜底
  "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\MSBuild\\Current\\Bin\\Roslyn\\csc.exe",
  "C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\MSBuild\\Current\\Bin\\Roslyn\\csc.exe",
  "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe",
];
const CSC = CSC_CANDIDATES.find((p) => existsSync(p));

if (!existsSync(join(gameSrc, "index.html"))) {
  console.error("先跑 npm run build:web 生成 dist-web/");
  process.exit(1);
}

// ---- 1. WebView2 SDK（nupkg = zip，tar 直接解） ----
const nupkg = join(wvDir, `wv2-${WV_VERSION}.nupkg`);
const unpack = join(wvDir, "pkg");
if (!existsSync(join(unpack, "build"))) {
  mkdirSync(wvDir, { recursive: true });
  if (!existsSync(nupkg)) {
    const url = `https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/${WV_VERSION}`;
    console.log(`下载 WebView2 SDK ${WV_VERSION}…`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`NuGet 下载失败 HTTP ${res.status}`);
    writeFileSync(nupkg, Buffer.from(await res.arrayBuffer()));
  }
  rmSync(unpack, { recursive: true, force: true });
  mkdirSync(unpack, { recursive: true });
  execFileSync("tar", ["-xf", nupkg, "-C", unpack]);
}

const coreDll = join(unpack, "lib", "net462", "Microsoft.Web.WebView2.Core.dll");
const winFormsDll = join(unpack, "lib", "net462", "Microsoft.Web.WebView2.WinForms.dll");
const loaderDll = join(unpack, "runtimes", "win-x64", "native", "WebView2Loader.dll");
for (const [name, p] of [["Core", coreDll], ["WinForms", winFormsDll], ["Loader", loaderDll]]) {
  if (!existsSync(p)) { console.error(`nupkg 里没找到 ${name} dll：${p}`); process.exit(1); }
}

// ---- 2. 编译宿主 ----
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const iconPath = join(root, "feudalworld-exe", "icon.ico");
execFileSync(CSC, [
  "/target:winexe", "/optimize+", "/platform:x64",
  ...(existsSync(iconPath) ? [`/win32icon:${iconPath}`] : []),
  `/out:${join(out, "FeudalWorld.exe")}`,
  `/r:${winFormsDll}`, `/r:${coreDll}`,
  "/r:System.Net.Http.dll",
  "/r:System.Drawing.dll",
  "/r:System.Web.dll",
  "/r:System.Web.Extensions.dll",
  "/r:Microsoft.CSharp.dll",
  join(root, "feudalworld-exe", "FeudalWorldHost.cs"),
], { stdio: "inherit" });
copyFileSync(winFormsDll, join(out, "Microsoft.Web.WebView2.WinForms.dll"));
copyFileSync(coreDll, join(out, "Microsoft.Web.WebView2.Core.dll"));
copyFileSync(loaderDll, join(out, "WebView2Loader.dll"));

// ---- 3. 游戏资源 ----
cpSync(gameSrc, join(out, "game"), { recursive: true });

// ---- 4. 物品数据快照（data/） ----
const data = join(out, "data");
const ENDFIELD_ROOTS = ["C:\\my_data\\endfield_mods", "E:\\my_data\\endfield_mods"];
const F3D_DIRS = ["C:\\my_data\\feudal3d_models", "E:\\my_data\\feudal3d_models"];
const endfieldRoot = ENDFIELD_ROOTS.find((d) => existsSync(d));
const sha1 = (s) => createHash("sha1").update(s, "utf8").digest("hex");

function walk(dir) {
  const outFiles = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) outFiles.push(...walk(full));
    else if (ent.isFile()) outFiles.push(full);
  }
  return outFiles;
}

function isCharacterModelDir(dir) {
  if (dir.split(/[\\/]/).pop().includes("游戏模型")) return true;
  return walk(dir).some((f) => /\.(pmx|pmd)$/i.test(f));
}

// 最新 f3d 工程（零件网格都在 json 里，几 MB 内）
let f3dNewest = null;
for (const dir of F3D_DIRS) {
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir)) {
    if (!/\.f3d\.json$/i.test(f)) continue;
    const full = join(dir, f);
    const mtime = statSync(full).mtimeMs;
    if (!f3dNewest || mtime > f3dNewest.mtime) f3dNewest = { file: full, mtime };
  }
}
if (f3dNewest) {
  mkdirSync(join(data, "f3d"), { recursive: true });
  copyFileSync(f3dNewest.file, join(data, "f3d", f3dNewest.file.split(/[\\/]/).pop()));
  console.log(`快照 f3d 工程：${f3dNewest.file}`);
}

if (endfieldRoot) {
  // 武器（obj+贴图）
  const weaponsDir = join(endfieldRoot, "weapons");
  if (existsSync(weaponsDir)) cpSync(weaponsDir, join(data, "weapons"), { recursive: true });
  // 道具：models/ 下非人物目录（obj 网格+贴图，通常 <2MB）
  const modelsDir = join(endfieldRoot, "models");
  if (existsSync(modelsDir)) {
    for (const sub of readdirSync(modelsDir, { withFileTypes: true })) {
      if (!sub.isDirectory()) continue;
      const src = join(modelsDir, sub.name);
      if (isCharacterModelDir(src)) continue;
      cpSync(src, join(data, "models", sub.name), { recursive: true });
      console.log(`快照道具：${sub.name}`);
    }
  }
  // 缩略图缓存 + 当前视角
  const thumbsDir = join(endfieldRoot, "thumbs");
  if (existsSync(thumbsDir)) cpSync(thumbsDir, join(data, "thumbs"), { recursive: true });
  const viewJson = join(endfieldRoot, "view.json");
  if (existsSync(viewJson)) copyFileSync(viewJson, join(data, "view.json"));
}

// 考研题库快照：kaoyan_quiz 日文件 + folders.json + drafts/reviews（约 6MB）。
// exe 搬走时首启复制到 AppData 覆盖目录再读写，草稿/批改缓存随身。
const KAOYAN_DIRS = ["C:\\my_data\\kaoyan_quiz", "E:\\my_data\\kaoyan_quiz"];
const kaoyanSrc = KAOYAN_DIRS.find((d) => existsSync(d));
if (kaoyanSrc) {
  cpSync(kaoyanSrc, join(data, "kaoyan_quiz"), { recursive: true });
  console.log(`快照考研题库：${kaoyanSrc}`);
}

// 缺的缩略图趁 chat-proxy 在跑时预取（官方 BOM 图只存在于它的数据库里）
async function prefetchThumbs() {
  const thumbs = join(data, "thumbs");
  mkdirSync(thumbs, { recursive: true });
  const want = [];
  if (f3dNewest) {
    try {
      const proj = JSON.parse(readFileSync(f3dNewest.file, "utf8"));
      for (const key of Object.keys(proj.parts ?? {})) want.push(["part", key]);
    } catch { /* 工程坏了就跳过补图 */ }
  }
  const weaponsData = join(data, "weapons");
  if (existsSync(weaponsData)) {
    for (const f of readdirSync(weaponsData)) if (/\.obj$/i.test(f)) want.push(["weapon", f]);
  }
  const modelsData = join(data, "models");
  if (existsSync(modelsData)) {
    for (const dir of readdirSync(modelsData)) {
      const objs = walk(join(modelsData, dir)).filter((f) => /\.obj$/i.test(f));
      const lod0 = objs.filter((f) => /lod0/i.test(f));
      for (const f of lod0.length ? lod0 : objs)
        want.push(["prop", f.slice(modelsData.length + 1).replace(/\\/g, "/")]);
    }
  }
  let fetched = 0;
  for (const [kind, id] of want) {
    const file = join(thumbs, `${sha1(`${kind}:${id}`)}.png`);
    if (existsSync(file)) continue;
    try {
      const res = await fetch(
        `http://127.0.0.1:8787/api/endfield/item-thumbnail?${kind}=${encodeURIComponent(id)}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 32 && buf[0] === 0x89 && buf[1] === 0x50) {
        writeFileSync(file, buf);
        fetched++;
      }
    } catch { /* chat-proxy 没在跑就不补了 */ }
  }
  if (fetched) console.log(`预取缩略图 ${fetched} 张`);
}
await prefetchThumbs();

const dataSize = existsSync(data)
  ? Math.round(walk(data).reduce((n, f) => n + statSync(f).size, 0) / 1024 / 1024)
  : 0;
console.log(`完成：${out}\\FeudalWorld.exe（game/ 页面 + data/ 物品快照 ${dataSize}MB，整个文件夹拷走即可）`);
