/** FeudalWorld 打成 Windows 桌面 exe：WebView2 壳跑完整 ts-assistant web 应用（Endfield 页签）。
 * 用法：npm run build:web 之后跑 node scripts/build-feudalworld-exe.mjs
 * 产物：dist-feudalworld-exe/ = FeudalWorld.exe + WebView2 三个 dll + game/（整份 dist-web） */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, cpSync, copyFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const gameSrc = join(root, "dist-web");
const out = join(root, "dist-feudalworld-exe");
const wvDir = join(root, ".local", "webview2");
const WV_VERSION = "1.0.4370.26";
const CSC = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";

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
execFileSync(CSC, [
  "/target:winexe", "/optimize+", "/platform:x64",
  `/out:${join(out, "FeudalWorld.exe")}`,
  `/r:${winFormsDll}`, `/r:${coreDll}`,
  "/r:System.Net.Http.dll",
  join(root, "feudalworld-exe", "FeudalWorldHost.cs"),
], { stdio: "inherit" });
copyFileSync(winFormsDll, join(out, "Microsoft.Web.WebView2.WinForms.dll"));
copyFileSync(coreDll, join(out, "Microsoft.Web.WebView2.Core.dll"));
copyFileSync(loaderDll, join(out, "WebView2Loader.dll"));

// ---- 3. 游戏资源 ----
cpSync(gameSrc, join(out, "game"), { recursive: true });
console.log(`完成：${out}\\FeudalWorld.exe（同目录 game/ 是游戏资源，整个文件夹拷走即可）`);
