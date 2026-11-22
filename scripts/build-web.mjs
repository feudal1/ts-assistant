// 打包 dist-web（npm run build:web / chat-proxy 自动重打共用）。
// 先打到 node_modules/.cache/dist-web/build-<pid>，成功后整体换名：
// 构建中途被杀或失败不会把正在给组网/隧道用的旧产物清成空壳
//（vite --outDir 第一步就 emptyOutDir）。暂存与回滚目录都放
// node_modules 下——dev server watcher 不盯那里，否则目录句柄被占
// 会 rename 失败（EPERM），在仓库根会被 chokidar 锁住。
import { spawn } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist-web");
const cacheDir = path.join(root, "node_modules", ".cache", "dist-web");
const stageName = `build-${process.pid}`;
const stageDir = path.join(cacheDir, stageName);
const viteJs = path.join(root, "node_modules", "vite", "bin", "vite.js");

/** Windows 上杀软/索引会短暂锁住刚写的文件，rename 撞 EPERM/EBUSY 重试几拍。 */
async function renameWithRetry(from, to, tries = 8) {
  for (let i = 0; ; i++) {
    try {
      return await fs.rename(from, to);
    } catch (e) {
      const code = e && typeof e === "object" ? e.code : "";
      if (i >= tries - 1 || !["EPERM", "EBUSY", "EACCES"].includes(code)) throw e;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
}

/** 崩溃残留的暂存/回滚目录，以及仓库根早期版本的 dist-web.* 残留，超 1 小时就删。 */
async function cleanStaleDirs() {
  for (const name of await fs.readdir(cacheDir).catch(() => [])) {
    if (!name.startsWith("build-") && !name.startsWith("old-")) continue;
    try {
      const p = path.join(cacheDir, name);
      const st = await fs.stat(p);
      if (Date.now() - st.mtimeMs > 3600_000) await fs.rm(p, { recursive: true, force: true });
    } catch {}
  }
  for (const name of await fs.readdir(root).catch(() => [])) {
    if (!name.startsWith("dist-web.build-") && !name.startsWith("dist-web.old-")) continue;
    try {
      const p = path.join(root, name);
      const st = await fs.stat(p);
      if (Date.now() - st.mtimeMs > 3600_000) await fs.rm(p, { recursive: true, force: true });
    } catch {}
  }
}

/** staging 整体换名成 dist-web；换名失败回滚旧产物。 */
async function swapIn() {
  const oldDir = path.join(cacheDir, `old-${process.pid}`);
  await fs.rm(oldDir, { recursive: true, force: true }).catch(() => {});
  const hadOld = existsSync(distDir);
  if (hadOld) await renameWithRetry(distDir, oldDir);
  try {
    await renameWithRetry(stageDir, distDir);
  } catch (e) {
    if (hadOld) await renameWithRetry(oldDir, distDir).catch(() => {});
    throw e;
  }
  fs.rm(oldDir, { recursive: true, force: true }).catch(() => {});
}

if (!existsSync(viteJs)) {
  console.error(`找不到 ${viteJs}，请先在项目目录执行 npm install`);
  process.exit(1);
}

await cleanStaleDirs();

const child = spawn(process.execPath, [viteJs, "build", "--mode", "web", "--outDir", stageDir], {
  cwd: root,
  stdio: "inherit",
  windowsHide: true,
});

const code = await new Promise((resolve, reject) => {
  child.on("error", reject);
  child.on("exit", (c, signal) => resolve(c ?? (signal ? 1 : 0)));
});

if (code !== 0) {
  await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
  process.exit(code || 1);
}

try {
  await swapIn();
} catch (e) {
  console.error(`dist-web 换名失败：${e instanceof Error ? e.message : e}`);
  await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
  process.exit(1);
}
