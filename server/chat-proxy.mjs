import { execFile, spawn } from "node:child_process";

// 进程级兜底：未处理异常只打日志不退出。否则一个游离的 rejection 会带崩整个
// chat-proxy，所有进行中的请求瞬间断流，页面表现为「Unexpected end of JSON input」。
process.on("unhandledRejection", (reason) => {
  console.error("[chat-proxy] unhandledRejection:", reason instanceof Error ? reason.stack || reason.message : reason);
});
process.on("uncaughtException", (error) => {
  console.error("[chat-proxy] uncaughtException:", error instanceof Error ? error.stack || error.message : error);
});

import net from "node:net";
import { homedir, tmpdir } from "node:os";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer, request as httpRequest } from "node:http";
import { Readable } from "node:stream";
import { closeSync, createReadStream, existsSync, openSync, promises as fs, readFileSync, statSync, watch as fsWatch, watchFile, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { casWrite } from "./revStore.mjs";
import { handleBiliHd } from "./biliHdMux.mjs";
import { handleHlsPrefetch } from "./hlsPrefetch.mjs";
import { handleBmddmVod } from "./bmddmVod.mjs";
import { handleBiliUpVideos } from "./biliUp.mjs";
import { handleCctvLive } from "./cctvLive.mjs";
let handleFeudal3dApi = async () => false;
try {
  ({ handleFeudal3dApi } = await import("../../feudal3d/server/feudalApi.mjs"));
} catch (err) {
  console.warn("[chat-proxy] Feudal3D 接口未挂载（同级 feudal3d 仓库不在）:", err instanceof Error ? err.message : err);
}
import { handleEndfield } from "./endfieldStore.mjs";
import { handleHexapodSimulation } from "./feudalworldHexapodSimulation.mjs";
import { handleHexapod } from "./feudalworldHexapod.mjs";
import { handleQuadSimulation } from "./feudalworldQuadSimulation.mjs";
import { handleQuad } from "./feudalworldQuad.mjs";
import { handleCompanion } from "./feudalworldCompanion.mjs";
import { handleTeacher } from "./feudalworldTeacher.mjs";
import { ensureDshWeb } from "./dshWeb.mjs";
import { ensureStockWeb } from "./stockWeb.mjs";
import { ensureLazy3dWeb } from "./lazy3dWeb.mjs";
import { ensureJlc3dWeb } from "./jlc3dWeb.mjs";
import { ensureMariLinearWeb } from "./mariLinearWeb.mjs";
import { ensureDevinDashboard, proxyDevinDashboard } from "./devinDashboardWeb.mjs";
import { ensureCursorDashboard, proxyCursorDashboard } from "./cursorDashboardWeb.mjs";
import { ensureOpenCodeDashboard, proxyOpenCodeDashboard } from "./opencodeDashboardWeb.mjs";
import { handleKancolleFleet } from "./kancolleFleet.mjs";
import { getCursorQuotaForTaskbar } from "./cursorQuota.mjs";
import { ensureDufsWeb } from "./dufsWeb.mjs";
import { gakumasAccelStatus, startGakumasAccel } from "./gakumasAccel.mjs";
import { handleChatLite, handleChatLiteCapture, handleChatLiteHistory } from "./chatLiteHarness.mjs";
import dotenv from "dotenv";
import { XMLParser } from "fast-xml-parser";
import { buildHttpUrls, listLanIpv4Addresses } from "./lanAddresses.mjs";
import {
  buildReActSystemBlock,
  buildReActToolsCatalog,
  completeChatWithReAct,
  extractReActToolNames,
} from "./reactAgent.mjs";
import {
  deleteImageVectorByFileName,
  ingestImageVectorItem,
  listImageVectorItems,
  searchImageVectorByImage,
} from "./imageVectorStore.mjs";
import {
  SYNC_BELT_PITCH_LENGTH_CHAT_TOOL,
  executeSyncBeltPitchLengthTool,
  formatSyncBeltCalcReply,
  parseUserSyncBeltCalcIntent,
  userMessageWantsSyncBeltCalc,
} from "./syncBeltPitchLengthCalc.mjs";
import {
  SOCKET_HEAD_SCREW_CHAT_TOOL,
  executeSocketHeadScrewTool,
} from "./socketHeadScrewCalc.mjs";
import {
  WASHER_OUTER_DIAMETER_CHAT_TOOL,
  executeWasherOuterDiameterTool,
} from "./washerOuterDiaCalc.mjs";
import {
  appendAiMemory,
  buildAiMemoryBlockForLlm,
  findAiMemories,
  formatAiMemoriesText,
} from "./aiMemoryStore.mjs";
import { getAiToolsMemoryDir, listAiToolsMemories, readAiToolsMemory } from "./aiToolsMemory.mjs";
import { readDailySchedule, writeDailySchedule, readScheduleGoals, writeScheduleGoals } from "./dailyScheduleStore.mjs";
import {
  queryPartDrawingDimensions as queryPartDrawingDimensionsFromDb,
  readPartDrawingDimensionFilePath,
  readPartDrawingDimensionThumbnailPng,
  updatePartDrawingDimensionIsCut as updatePartDrawingDimensionIsCutInDb,
} from "./partDrawingDimensionDb.mjs";
import {
  queryBenddimVisualizations,
  readBenddimVisualizationImage,
} from "./benddimVisualizationDb.mjs";
import { forwardDbProxyRequest } from "./dbProxyForward.mjs";
import {
  handleLocalVectorDbProxy,
  isLocalVectorTable,
} from "./localVectorDbProxy.mjs";
import {
  handleLocalTopologyDbProxy,
  isLocalTopologyTable,
} from "./localTopologyDbProxy.mjs";
import {
  ensureCloudInventoryTable,
  getCloudInventoryEndpoint,
  insertCloudInventoryBatch,
  pingCloudInventory,
  REMOTE_TABLE_NAME as PART_INVENTORY_REMOTE_TABLE,
  selectAllCloudInventory,
  selectCloudInventoryByKey,
  updateCloudInventoryById,
  deleteCloudInventoryWhere,
} from "./partInventoryCloudDb.mjs";
import {
  deleteManualPrepItem,
  getManualMaterialPrepDbPath,
  listManualPrepEvents,
  listManualPrepItems,
  listManualPrepThumbnails,
  setManualPrepQuantity,
  upsertManualPrepItem,
} from "./manualMaterialPrepDb.mjs";
import {
  queryAssemblyBomList,
  queryAssemblyBomDetail,
  syncAssemblyBomFromExcel,
  readAssemblyBomThumbnailPng,
  readAssemblyBomItemThumbnailPng,
  computePaintBomForAssembly,
} from "./assemblyBomDb.mjs";
import {
  listPartBomExports,
  setExportWorkflowComplete,
  aggregateIncompletePartBom,
  aggregateIncompleteMachineCatalog,
  listRegisteredWholeMachines,
  lookupPartBomMachinesForPart,
  computeManualPrepMachineCapacity,
  queryPartBomWorkflowByExcel,
  syncPartBomWorkflowFromExcel,
  updatePartBomProductionStatus,
  markPartBomCategoryStatus,
} from "./partBomMaterialPrep.mjs";
import { ensureCadBridge, ensureSwBridge } from "./ensurePluginBridge.mjs";
import {
  getBomTunnelStatus,
  reconnectBomTunnel,
  spawnRestartTPs1,
} from "./bomTunnelControl.mjs";
import {
  getFeudalTunnelStatus,
  reconnectFeudalTunnel,
} from "./feudalTunnelControl.mjs";

// Node 进程不会像 Vite 一样自动读取 .env.local，这里显式加载其它运行配置。
// 使用项目根绝对路径，避免从其它 cwd 启动 `node server/chat-proxy.mjs` 时读到错误的 .env / 仍用旧进程环境。
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(PROJECT_ROOT, ".env.local"), override: true });
dotenv.config({ path: path.join(PROJECT_ROOT, ".env") });

const execFileAsync = promisify(execFile);

async function writeGbkFile(filePath, content) {
  if (process.platform !== "win32") {
    await fs.writeFile(filePath, content, "utf8");
    return;
  }
  const tmp = `${filePath}.${process.pid}.utf8tmp`;
  await fs.writeFile(tmp, content, "utf8");
  const ps = [
    "$utf8 = New-Object System.Text.UTF8Encoding $false",
    "$enc = [Text.Encoding]::GetEncoding(936)",
    `$t = [IO.File]::ReadAllText(${JSON.stringify(tmp)}, $utf8)`,
    `[IO.File]::WriteAllText(${JSON.stringify(filePath)}, $t, $enc)`,
  ].join("; ");
  try {
    await execFileAsync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], {
      timeout: 120000,
      windowsHide: true,
    });
  } finally {
    await fs.unlink(tmp).catch(() => undefined);
  }
}

const PORT = Number(process.env.PORT || 8787);
/** 监听地址；0.0.0.0 表示局域网可访问 chat-proxy */
const HOST = (process.env.HOST || "0.0.0.0").trim() || "0.0.0.0";

const codeSyncSubscribers = new Set();
let codeSyncWatcher = null;
let codeSyncWatchedRoot = "";
let codeSyncWatchTimer = null;

async function readCodeSyncServerConfig() {
  try {
    let raw;
    try {
      raw = await fs.readFile(path.join(PROJECT_ROOT, "code-sync-relay.json"), "utf8");
    } catch {
      raw = await fs.readFile(path.join(PROJECT_ROOT, "code-sync-server.json"), "utf8");
    }
    // 兼容 Windows PowerShell 5.1 Set-Content -Encoding UTF8 写出的 BOM。
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    const cfg = JSON.parse(raw);
    return {
      root: path.resolve(String(cfg.root || "")),
      projectId: String(cfg.projectId || "work-project"),
      token: String(cfg.token || ""),
    };
  } catch {
    const root = String(process.env.CODE_SYNC_RELAY_ROOT || "").trim();
    const token = String(process.env.CODE_SYNC_RELAY_TOKEN || "").trim();
    return root
      ? { root: path.resolve(root), projectId: String(process.env.CODE_SYNC_PROJECT_ID || "work-project"), token }
      : null;
  }
}

function codeSyncAuthorized(_req, cfg, _projectId) {
  return Boolean(cfg);
}

function publishCodeSyncEvent() {
  for (const res of codeSyncSubscribers) {
    if (res.writableEnded) { codeSyncSubscribers.delete(res); continue; }
    res.write(`event: changed\ndata: {"at":${Date.now()}}\n\n`);
  }
}

async function ensureCodeSyncWatcher(cfg) {
  if (!cfg?.root || !existsSync(cfg.root) || codeSyncWatchedRoot === cfg.root) return;
  codeSyncWatcher?.close();
  codeSyncWatchedRoot = cfg.root;
  try {
    codeSyncWatcher = fsWatch(cfg.root, { recursive: true }, () => {
      if (codeSyncWatchTimer) clearTimeout(codeSyncWatchTimer);
      codeSyncWatchTimer = setTimeout(() => {
        codeSyncWatchTimer = null;
        publishCodeSyncEvent();
      }, 500);
    });
    codeSyncWatcher.on("error", () => { codeSyncWatchedRoot = ""; });
  } catch {
    codeSyncWatchedRoot = "";
  }
}

const CODE_SYNC_IGNORED = new Set([".git", "node_modules", "dist", "dist-electron", "dist-web"]);
async function sha256CodeSyncFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}
async function listCodeSyncFiles(root, current = root, out = []) {
  if (current === root && out.length === 0) {
    try {
      const { stdout } = await execFileAsync("git", ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
        windowsHide: true,
        maxBuffer: 30 * 1024 * 1024,
      });
      const { stdout: ignoredStdout } = await execFileAsync("git", ["-C", root, "ls-files", "-ci", "--exclude-standard", "-z"], {
        windowsHide: true,
        maxBuffer: 30 * 1024 * 1024,
      });
      const ignored = new Set(String(ignoredStdout).split("\0").filter(Boolean));
      for (const relativePath of String(stdout).split("\0").filter((item) => item && !ignored.has(item))) {
        const full = path.resolve(root, ...relativePath.replace(/\\/g, "/").split("/"));
        try {
          const stat = await fs.stat(full);
          if (stat.isFile()) out.push({ path: path.relative(root, full).replace(/\\/g, "/"), size: stat.size, mtimeMs: stat.mtimeMs, hash: await sha256CodeSyncFile(full) });
        } catch { /* 文件在扫描期间消失 */ }
      }
      return out;
    } catch {
      // 非 Git 目录仍使用固定目录排除规则。
    }
  }
  for (const entry of await fs.readdir(current, { withFileTypes: true })) {
    if (CODE_SYNC_IGNORED.has(entry.name)) continue;
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) await listCodeSyncFiles(root, full, out);
    else if (entry.isFile()) {
      const stat = await fs.stat(full);
      out.push({ path: path.relative(root, full).replace(/\\/g, "/"), size: stat.size, mtimeMs: stat.mtimeMs, hash: await sha256CodeSyncFile(full) });
    }
  }
  return out;
}

function resolveCodeSyncFile(root, relativePath) {
  const rel = String(relativePath || "").replace(/\\/g, "/");
  const full = path.resolve(root, ...rel.split("/"));
  if (!rel || rel.includes("..") || path.isAbsolute(rel) || !full.startsWith(`${root}${path.sep}`)) return null;
  return full;
}

function readAppPackageVersion() {
  try {
    const raw = readFileSync(path.join(PROJECT_ROOT, "package.json"), "utf8");
    const pkg = JSON.parse(raw);
    return String(pkg.version ?? "1.0.0");
  } catch {
    return "1.0.0";
  }
}

const GIT_CODE_VERSION_OPTS = { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 };
let gitCodeVersionCache = { at: 0, value: null };

async function gitStdout(args, cwd) {
  const { stdout } = await execFileAsync("git", args, { ...GIT_CODE_VERSION_OPTS, cwd });
  return String(stdout || "").trim();
}

/** 与 t.ps1 启动横幅一致：短哈希 + 分支 + 是否有未提交修改。 */
async function readGitCodeVersion() {
  const now = Date.now();
  if (gitCodeVersionCache.value && now - gitCodeVersionCache.at < 3000) {
    return gitCodeVersionCache.value;
  }
  try {
    const gitRoot = await gitStdout(["rev-parse", "--show-toplevel"], PROJECT_ROOT);
    if (!gitRoot) {
      gitCodeVersionCache = { at: now, value: null };
      return null;
    }
    const commit = await gitStdout(["rev-parse", "--short", "HEAD"], gitRoot);
    if (!commit) {
      gitCodeVersionCache = { at: now, value: null };
      return null;
    }
    let branch = "detached";
    try {
      branch = (await gitStdout(["branch", "--show-current"], gitRoot)) || "detached";
    } catch {
      branch = "detached";
    }
    let dirty = false;
    try {
      dirty = Boolean(await gitStdout(["status", "--porcelain", "--untracked-files=no"], gitRoot));
    } catch {
      dirty = false;
    }
    const label = `${commit} (${branch})${dirty ? "，有未提交修改" : ""}`;
    const value = { commit, branch, dirty, gitRoot, label };
    gitCodeVersionCache = { at: now, value };
    return value;
  } catch {
    gitCodeVersionCache = { at: now, value: null };
    return null;
  }
}

const GIT_PULL_OPTS = { windowsHide: true, timeout: 120_000, maxBuffer: 10 * 1024 * 1024 };const BUILD_WEB_OPTS = { windowsHide: true, timeout: 600_000, maxBuffer: 20 * 1024 * 1024 };

/** 「Git 记录」页：主仓库（code）+ 各子模块的提交记录 / 分支版本 / 时间，只读。 */
const GIT_LOG_OPTS = { windowsHide: true, timeout: 15_000, maxBuffer: 20 * 1024 * 1024 };
const GIT_LOG_CACHE_MS = 10_000;
let gitLogCache = { at: 0, limit: 0, value: null };

async function gitLogStdout(args, cwd) {
  const { stdout } = await execFileAsync("git", args, { ...GIT_LOG_OPTS, cwd });
  return String(stdout || "");
}

/** 主仓库 + .gitmodules 里已检出的子模块；主仓库找不到时至少列出 ts-assistant 自身。 */
async function discoverGitLogRepos() {
  const repos = [];
  const seen = new Set();
  const addRepo = (repoPath, isMain) => {
    const resolved = path.resolve(repoPath);
    const key = resolved.toLowerCase();
    if (seen.has(key)) return;
    if (!existsSync(path.join(resolved, ".git"))) return;
    seen.add(key);
    repos.push({ path: resolved, name: path.basename(resolved), isMain: Boolean(isMain) });
  };
  const mainRoot = path.resolve(PROJECT_ROOT, "..");
  if (existsSync(path.join(mainRoot, ".git"))) {
    addRepo(mainRoot, true);
    try {
      const raw = readFileSync(path.join(mainRoot, ".gitmodules"), "utf8");
      for (const m of raw.matchAll(/^\s*path\s*=\s*(.+)$/gm)) {
        addRepo(path.join(mainRoot, m[1].trim().replace(/\\/g, "/")), false);
      }
    } catch { /* 主仓库没有 .gitmodules 时只列主仓库 */ }
  }
  addRepo(PROJECT_ROOT, false);
  return repos;
}

function parseGitStatusBrief(out) {
  const lines = String(out || "").split(/\r?\n/);
  const m = (lines[0] || "").match(/^##\s+(?:No commits yet on\s+)?([^\s]+?)(?:\.\.\.([^\s]+))?(?:\s+\[([^\]]+)\])?\s*$/);
  const ahead = m?.[3]?.match(/ahead (\d+)/);
  const behind = m?.[3]?.match(/behind (\d+)/);
  return {
    branch: m?.[1] || "",
    upstream: m?.[2] || "",
    ahead: ahead ? Number(ahead[1]) : 0,
    behind: behind ? Number(behind[1]) : 0,
    dirtyCount: lines.slice(1).filter((l) => l.trim()).length,
  };
}

function parseGitLogCommits(out) {
  return String(out || "")
    .split("\x1e")
    .map((rec) => rec.replace(/^\s*\r?\n/, "").trim())
    .filter(Boolean)
    .map((rec) => {
      const [hash = "", short = "", author = "", date = "", subject = "", refs = ""] = rec.split("\x1f");
      return { hash, short: short || hash.slice(0, 7), author, date, subject, refs: refs.trim() };
    });
}

async function readGitLogRepo(repo, limit) {
  const [statusOut, logOut, describeOut] = await Promise.all([
    gitLogStdout(["status", "-b", "--porcelain"], repo.path).catch(() => ""),
    gitLogStdout(
      ["-c", "i18n.logOutputEncoding=utf-8", "log", `-n${limit}`, "--pretty=%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%D%x1e"],
      repo.path,
    ).catch(() => ""),
    gitLogStdout(["describe", "--tags", "--always"], repo.path).catch(() => ""),
  ]);
  return {
    ...repo,
    ...parseGitStatusBrief(statusOut),
    // describe --always：没有标签时退回短哈希，页面始终有版本可显
    version: String(describeOut || "").trim(),
    commits: parseGitLogCommits(logOut),
    error: statusOut || logOut ? "" : "git 命令执行失败（该目录可能不是 git 仓库）",
  };
}

async function readGitLogAll(limit) {
  const now = Date.now();
  if (gitLogCache.value && gitLogCache.limit === limit && now - gitLogCache.at < GIT_LOG_CACHE_MS) {
    return gitLogCache.value;
  }
  const repos = await discoverGitLogRepos();
  const value = {
    ok: true,
    generatedAt: new Date().toISOString(),
    repos: await Promise.all(repos.map((repo) => readGitLogRepo(repo, limit))),
  };
  gitLogCache = { at: now, limit, value };
  return value;
}

/** 进行中的 `npm run build:web`，避免连点重复打包。 */
let buildWebInFlight = null;

function readDistWebBuiltAt() {
  try {
    const st = statSync(path.join(PROJECT_ROOT, "dist-web", "index.html"));
    return Number.isFinite(st.mtimeMs) ? st.mtimeMs : null;
  } catch {
    return null;
  }
}

/** 重新打包 dist-web，供公网隧道 / iPad 使用。 */
async function runBuildWebNow() {
  if (buildWebInFlight) return buildWebInFlight;
  buildWebInFlight = (async () => {
    // Node 20.12+/22+/24 在 Windows 上 execFile("npm.cmd") 会抛 spawn EINVAL
    //（CVE-2024-27980：.cmd/.bat 不能无 shell 直接 spawn）。改走 node.exe + 本地脚本。
    // 脚本内部先打到临时目录、成功后整体换名，失败不清空在用的旧产物。
    const buildScript = path.join(PROJECT_ROOT, "scripts", "build-web.mjs");
    if (!existsSync(buildScript)) {
      return {
        success: false,
        message: `找不到 ${buildScript}`,
        builtAt: readDistWebBuiltAt(),
      };
    }
    try {
      const { stdout, stderr } = await execFileAsync(
        process.execPath,
        [buildScript],
        {
          ...BUILD_WEB_OPTS,
          cwd: PROJECT_ROOT,
        },
      );
      const combined = `${stdout || ""}\n${stderr || ""}`.trim();
      const lastLine = combined.split(/\r?\n/).filter(Boolean).pop() || "";
      return {
        success: true,
        message: lastLine.includes("built in")
          ? `网页已更新 · ${lastLine}。公网/iPad 刷新即可`
          : "网页已更新，公网/iPad 刷新即可",
        builtAt: readDistWebBuiltAt(),
      };
    } catch (err) {
      const stdout = err && typeof err === "object" && "stdout" in err ? String(err.stdout || "") : "";
      const stderr = err && typeof err === "object" && "stderr" in err ? String(err.stderr || "") : "";
      const msg = err instanceof Error ? err.message : String(err);
      const detail = (stderr || stdout || msg).trim().slice(-800);
      return {
        success: false,
        message: detail || "打包失败",
        builtAt: readDistWebBuiltAt(),
      };
    }
  })().finally(() => {
    buildWebInFlight = null;
  });
  return buildWebInFlight;
}

/** dist-web 的构建输入：比产物新就需要重打（公网隧道/iPad 吃的是打包页）。 */
const DIST_WEB_INPUTS = [
  "src",
  "public",
  "index.html",
  "vite.config.ts",
  "tsconfig.json",
  "package.json",
  "package-lock.json",
  // Feudal3D 页源码在同级仓库，re-export 进包
  path.join("..", "feudal3d", "src"),
];

async function newestMtimeUnder(absPath) {
  let st;
  try {
    st = await fs.stat(absPath);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = st.mtimeMs;
  let entries;
  try {
    entries = await fs.readdir(absPath, { recursive: true, withFileTypes: true });
  } catch {
    return newest;
  }
  for (const e of entries) {
    if (!e.isFile()) continue;
    try {
      // Dirent.parentPath：Node 20.12+；老版本字段名是 .path
      const f = await fs.stat(path.join(e.parentPath || e.path || absPath, e.name));
      if (f.mtimeMs > newest) newest = f.mtimeMs;
    } catch {
      // 扫描间隙文件被删
    }
  }
  return newest;
}

async function distWebStale() {
  const builtAt = readDistWebBuiltAt();
  if (builtAt == null) return true;
  for (const rel of DIST_WEB_INPUTS) {
    if ((await newestMtimeUnder(path.resolve(PROJECT_ROOT, rel))) > builtAt) return true;
  }
  return false;
}

/** 代码有变（git pull / 本地改动）就后台重打 dist-web；正在打或产物还新则跳过。 */
async function ensureDistWebFresh(reason) {
  if (buildWebInFlight) return;
  if (!(await distWebStale())) return;
  console.log(`[dist-web] ${reason}: 源码比 dist-web 新，自动重打…`);
  const r = await runBuildWebNow();
  console.log(`[dist-web] 自动构建${r.success ? "完成" : "失败"}：${r.message}`);
}

/** 远程 git pull：fetch 后先数提交——已是最新 / 纯快进不碰工作区（绕开 autostash
 * rebase 在大仓库 + 杀软扫描下的卡顿）；分叉时才 rebase --autostash 保留本地提交。 */
async function runGitPullNow() {
  const gitRoot = await gitStdout(["rev-parse", "--show-toplevel"], PROJECT_ROOT);
  if (!gitRoot) {
    throw new Error("找不到 Git 仓库");
  }
  let branch = "";
  try {
    branch = await gitStdout(["symbolic-ref", "--quiet", "--short", "HEAD"], gitRoot);
  } catch {
    branch = "";
  }
  if (!branch) {
    throw new Error(`仓库 ${gitRoot} 当前不在任何分支上（可能处于分离 HEAD）`);
  }
  // 前置自检：上次 pull 被硬杀可能留下变基残留。「真变基中」直接报错；
  // 只剩 autostash 残留则自动恢复（改动已在工作区则丢弃冗余 stash）。
  const rebaseMergeDir = path.join(gitRoot, ".git", "rebase-merge");
  const rebaseApplyDir = path.join(gitRoot, ".git", "rebase-apply");
  if (existsSync(path.join(rebaseMergeDir, "head-name")) || existsSync(path.join(rebaseApplyDir, "applying"))) {
    throw new Error("仓库处于未完成的变基状态（上一次操作可能被中断），请执行 git rebase --continue 或 --abort 后重试");
  }
  const autostashFile = path.join(rebaseMergeDir, "autostash");
  if (existsSync(autostashFile)) {
    const stashSha = readFileSync(autostashFile, "utf8").trim();
    try {
      await execFileAsync("git", ["rebase", "--quit"], { ...GIT_PULL_OPTS, cwd: gitRoot });
      if (stashSha) {
        try {
          await execFileAsync("git", ["stash", "apply", stashSha], { ...GIT_PULL_OPTS, cwd: gitRoot });
          await execFileAsync("git", ["stash", "drop"], { ...GIT_PULL_OPTS, cwd: gitRoot });
        } catch {
          // apply 失败：改动可能已弹回工作区（被杀在弹回后、清理前）——工作区不空即安全
          const dirty = await gitStdout(["status", "--porcelain", "--untracked-files=no"], gitRoot);
          if (dirty) {
            await execFileAsync("git", ["stash", "drop"], { ...GIT_PULL_OPTS, cwd: gitRoot });
          } else {
            throw new Error(`发现被中断的变基残留（autostash=${stashSha.slice(0, 8)}）且自动恢复失败，请检查 git stash list 后重试`);
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("autostash=")) throw err;
      if (err instanceof Error && err.message.includes("变基残留")) throw err;
      throw new Error(`清理变基残留失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }
  try {
    const fetch = await execFileAsync("git", ["fetch", "origin", branch], {
      ...GIT_PULL_OPTS,
      cwd: gitRoot,
    });
    const behindStdout = await gitStdout(["rev-list", "--count", `HEAD..origin/${branch}`], gitRoot);
    const aheadStdout = await gitStdout(["rev-list", "--count", `origin/${branch}..HEAD`], gitRoot);
    const behind = Number.parseInt(behindStdout, 10);
    const ahead = Number.parseInt(aheadStdout, 10);
    let output = [fetch.stdout, fetch.stderr].filter(Boolean).join("\n").trim();
    if (Number.isFinite(behind) && Number.isFinite(ahead) && behind === 0) {
      gitCodeVersionCache = { at: 0, value: null };
      return {
        ok: true,
        success: true,
        branch,
        gitRoot,
        message: ahead > 0
          ? `git pull 已完成（${branch}，已是最新；本地有 ${ahead} 个未推送提交）`
          : `git pull 已完成（${branch}，已是最新）`,
        output: output || undefined,
      };
    }
    if (Number.isFinite(behind) && Number.isFinite(ahead) && ahead === 0) {
      // 纯快进：工作区干净直接 ff；有未提交修改则显式 stash push/pop 包裹
      const dirty = await gitStdout(["status", "--porcelain", "--untracked-files=no"], gitRoot);
      let stashed = false;
      if (dirty) {
        await execFileAsync("git", ["stash", "push", "-m", "fleet pull autostash", "--"], {
          ...GIT_PULL_OPTS,
          cwd: gitRoot,
        });
        stashed = true;
      }
      try {
        const merge = await execFileAsync("git", ["merge", "--ff-only", `origin/${branch}`], {
          ...GIT_PULL_OPTS,
          cwd: gitRoot,
        });
        output = [output, merge.stdout, merge.stderr].filter(Boolean).join("\n").trim();
      } catch (mergeErr) {
        if (stashed) {
          await execFileAsync("git", ["stash", "pop"], { ...GIT_PULL_OPTS, cwd: gitRoot }).catch(() => {});
        }
        throw mergeErr;
      }
      if (stashed) {
        try {
          const pop = await execFileAsync("git", ["stash", "pop"], { ...GIT_PULL_OPTS, cwd: gitRoot });
          output = [output, pop.stdout, pop.stderr].filter(Boolean).join("\n").trim();
        } catch (popErr) {
          gitCodeVersionCache = { at: 0, value: null };
          return {
            ok: true,
            success: true,
            branch,
            gitRoot,
            message: `git pull 已完成（${branch}），但本地修改恢复失败：修改保留在 stash 里，请执行 git stash pop`,
            output: output || undefined,
          };
        }
      }
      gitCodeVersionCache = { at: 0, value: null };
      return {
        ok: true,
        success: true,
        branch,
        gitRoot,
        message: `git pull 已完成（${branch}，快进 ${behind} 个提交）`,
        output: output || undefined,
      };
    }
    // 本地有未推送提交（或计数失败）→ autostash rebase 保留本地提交
    const rebase = await execFileAsync("git", ["rebase", "--autostash", `origin/${branch}`], {
      ...GIT_PULL_OPTS,
      cwd: gitRoot,
    });
    gitCodeVersionCache = { at: 0, value: null };
    const allOutput = [output, rebase.stdout, rebase.stderr]
      .filter(Boolean)
      .join("\n")
      .trim();
    return {
      ok: true,
      success: true,
      branch,
      gitRoot,
      message: `git pull 已完成（${branch}）`,
      output: allOutput || undefined,
    };
  } catch (e) {
    const err = e;
    try {
      const abort = await execFileAsync("git", ["rebase", "--abort"], { ...GIT_PULL_OPTS, cwd: gitRoot });
      return {
        ok: false,
        success: false,
        message: `git pull 失败（已执行 rebase --abort 恢复工作区）：${[err.stderr, err.stdout, err.message].map((x) => (x == null ? "" : String(x).trim())).filter(Boolean).pop() || "未知错误"}`,
        output: [abort.stdout, abort.stderr].filter(Boolean).join("\n") || undefined,
      };
    } catch {
      try {
        await execFileAsync("git", ["rebase", "--quit"], { ...GIT_PULL_OPTS, cwd: gitRoot });
      } catch {}
    }
    const detail = [err.stderr, err.stdout, err.message]
      .map((x) => (x == null ? "" : String(x).trim()))
      .filter(Boolean)
      .join("\n");
    const short = detail
      ? detail.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")
      : "未知错误";
    throw new Error(`git pull 失败：${short}`);
  }
}

/** 手动 git push（任务栏「推送」按钮 /api/git-push）：
 * add -A . → commit(默认 "a") → fetch + rebase --autostash → push -u origin <branch>。
 * 移植自 electron/main.ts runGitCommitAndPush（完整流程，非 fast）。
 * 关机自动 push 与每日定时 push 已随 Electron 下线：现在只有用户点按钮才会 push，
 * 关机/退出不触发任何 git 操作。 */
async function runGitCommitAndPushNow(rawMessage) {
  const normalized =
    typeof rawMessage === "string" ? rawMessage.trim().replace(/\r?\n/g, " ").trim() : "";
  const message = normalized || "a";
  const gitRoot = await gitStdout(["rev-parse", "--show-toplevel"], PROJECT_ROOT);
  if (!gitRoot) throw new Error("找不到 Git 仓库");
  const outputParts = [];
  const runGit = async (args, timeoutMs = 300_000) => {
    try {
      const { stdout, stderr } = await execFileAsync("git", args, {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        cwd: gitRoot,
      });
      return { ok: true, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
    } catch (err) {
      return {
        ok: false,
        stdout: err.stdout == null ? "" : String(err.stdout),
        stderr: err.stderr == null ? "" : String(err.stderr),
        code: err.code,
      };
    }
  };
  const fail = (step, r) => {
    const detail = [r.stderr, r.stdout].map((x) => String(x).trim()).filter(Boolean).join("\n");
    const head = detail
      ? detail.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")
      : `${step} 失败`;
    return { success: false, message: `git push 失败：${head}`, output: detail || undefined };
  };
  // 残留 index.lock 自愈：只删「60 秒没动静」的旧锁，避免误伤 IDE 正在进行的 git 操作
  const indexPath = path.join(gitRoot, ".git", "index.lock");
  try {
    const st = statSync(indexPath);
    if (Date.now() - st.mtimeMs > 60_000) await fs.rm(indexPath, { force: true });
  } catch { }
  const branch = await gitStdout(["symbolic-ref", "--quiet", "--short", "HEAD"], gitRoot);
  if (!branch) {
    return { success: false, message: "git push 失败：当前不在任何 git 分支上（可能处于分离 HEAD 状态）" };
  }
  // add -A .（带点：先按 .gitignore 排除再扫描，避免扫到被排除目录时报错）
  const addResult = await runGit(["add", "-A", "."]);
  if (!addResult.ok) return fail("git add", addResult);
  outputParts.push(...[addResult.stdout, addResult.stderr].map((s) => s.trim()).filter(Boolean));
  // staged 改动与未推送 commit 任一存在才继续（diff --cached --quiet 退出码 1 = 有暂存）
  const diffCached = await runGit(["diff", "--cached", "--quiet"], 60_000);
  const hasStaged = !diffCached.ok && diffCached.code === 1;
  if (!diffCached.ok && diffCached.code !== 1) return fail("git diff --cached", diffCached);
  const statusResult = await runGit(["status", "--porcelain", "--branch"], 60_000);
  const hasUnpushed = /\[ahead \d+\]/.test(statusResult.stdout || "");
  if (!hasStaged && !hasUnpushed) {
    gitCodeVersionCache = { at: 0, value: null };
    return { success: true, message: "工作区干净，无需 push", output: "NO_CHANGES_TO_PUSH" };
  }
  if (hasStaged) {
    const commitResult = await runGit(["commit", "-m", message]);
    if (!commitResult.ok) return fail("git commit", commitResult);
    outputParts.push(...[commitResult.stdout, commitResult.stderr].map((s) => s.trim()).filter(Boolean));
  }
  // 远端已有该分支时先 fetch，落后才 rebase --autostash（不用 git pull --rebase，
  // FETCH_HEAD 会被 IDE 后台 fetch 并发写入，偶发 Cannot rebase onto multiple branches）
  const lsRemote = await runGit(["ls-remote", "--exit-code", "origin", `refs/heads/${branch}`], 60_000);
  if (lsRemote.ok) {
    const fetchResult = await runGit(["fetch", "origin", branch]);
    if (!fetchResult.ok) return fail("git fetch", fetchResult);
    outputParts.push(...[fetchResult.stdout, fetchResult.stderr].map((s) => s.trim()).filter(Boolean));
    const behindResult = await runGit(["rev-list", "--count", `HEAD..origin/${branch}`], 60_000);
    const behind = Number.parseInt(behindResult.stdout.trim(), 10);
    if (behindResult.ok && Number.isFinite(behind) && behind > 0) {
      const rebaseResult = await runGit(["rebase", "--autostash", `origin/${branch}`]);
      if (!rebaseResult.ok) {
        await runGit(["rebase", "--abort"], 30_000);
        return fail(`git rebase（落后 ${behind} 个提交）`, rebaseResult);
      }
      outputParts.push(...[rebaseResult.stdout, rebaseResult.stderr].map((s) => s.trim()).filter(Boolean));
    }
  }
  const pushResult = await runGit(["push", "-u", "origin", branch]);
  if (!pushResult.ok) return fail("git push", pushResult);
  outputParts.push(...[pushResult.stdout, pushResult.stderr].map((s) => s.trim()).filter(Boolean));
  gitCodeVersionCache = { at: 0, value: null };
  return {
    success: true,
    message: "git add / commit / pull --rebase / push 已完成",
    output: outputParts.join("\n") || undefined,
  };
}

/** 与 SwToolbarEnqueueClient 同机：SolidWorks 插件内 HTTP 命令桥（默认 8789） */
const SW_PLUGIN_BRIDGE_URL = (
  process.env.SW_PLUGIN_BRIDGE_URL || "http://127.0.0.1:8789"
).replace(/\/$/, "");
/** ptools Python 命令桥（默认 8790） */
const PTOOLS_BRIDGE_URL = (
  process.env.PTOOLS_BRIDGE_URL || "http://127.0.0.1:8790"
).replace(/\/$/, "");
/** CAXA mycaxa CRX 命令桥（默认 8791，与 ptools 8790 区分） */
const CAXA_BRIDGE_URL = (
  process.env.CAXA_BRIDGE_URL || "http://127.0.0.1:8791"
).replace(/\/$/, "");
/** AutoCAD cad_plugin 命令桥（默认 8792） */
const CAD_BRIDGE_URL = (
  process.env.CAD_BRIDGE_URL || "http://127.0.0.1:8792"
).replace(/\/$/, "");
// DeepSeek Key 由网页设置写入本机文件，不读取 DEEPSEEK_API_KEY 环境变量。
const DEEPSEEK_CONFIG_PATH = path.join(PROJECT_ROOT, ".local", "deepseek-config.json");
// ZCode（智谱 GLM）Key：网页设置写本机文件；文件没有再兜底环境变量 ZCODE_API_KEY。
// 注意不用环境变量 ZCODE_BASE_URL——那是 ZCode CLI 自己的网页域（zcode.z.ai），
// 不是聊天 API；接口基址用 ZCODE_API_BASE（默认智谱开放平台，OpenAI 兼容）。
const ZCODE_CONFIG_PATH = path.join(PROJECT_ROOT, ".local", "zcode-config.json");
const ZCODE_API_BASE = (process.env.ZCODE_API_BASE || "https://open.bigmodel.cn/api/paas/v4").trim();
const ZCODE_MODEL = (process.env.ZCODE_MODEL || "glm-5.3-flash").trim();
function readZcodeApiKey() {
  try {
    const config = JSON.parse(readFileSync(ZCODE_CONFIG_PATH, "utf8"));
    return String(config?.apiKey || "").trim() || (process.env.ZCODE_API_KEY || "").trim();
  } catch {
    return (process.env.ZCODE_API_KEY || "").trim();
  }
}
let ZCODE_API_KEY = readZcodeApiKey();
if (ZCODE_API_KEY) {
  console.log(
    `[chat-proxy] loaded ZCode API key suffix=${ZCODE_API_KEY.slice(-4)} len=${ZCODE_API_KEY.length} (${ZCODE_MODEL})`,
  );
}
function readDeepSeekApiKey() {
  try {
    const config = JSON.parse(readFileSync(DEEPSEEK_CONFIG_PATH, "utf8"));
    return String(config?.apiKey || "").trim();
  } catch {
    return "";
  }
}
let DEEPSEEK_API_KEY = readDeepSeekApiKey();
if (DEEPSEEK_API_KEY) {
  console.log(
    `[chat-proxy] loaded DeepSeek API key suffix=${DEEPSEEK_API_KEY.slice(-4)} len=${DEEPSEEK_API_KEY.length}`,
  );
}
const _aliVk = (
  process.env.ALI_VISION_API_KEY ||
  process.env.DASHSCOPE_API_KEY ||
  ""
).trim();
if (_aliVk) {
  console.log(
    `[chat-proxy] ALI_VISION / DashScope key loaded suffix=${_aliVk.slice(-4)} len=${_aliVk.length} (附图等多模态优先走阿里云)`,
  );
}
const DEEPSEEK_BASE_URL = (
  process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com"
).trim();
const DEEPSEEK_MODEL = (process.env.DEEPSEEK_MODEL || "deepseek-chat").trim();
const ALLOW_ORIGIN = (process.env.ALLOW_ORIGIN || "*").trim();
const GRAPH_FILE_PATH = path.resolve(process.cwd(), "相关文档/设计笔记/graph-cache.json");
const TODO_FILE_PATH = path.resolve(process.cwd(), "相关文档/设计笔记/todo-cache.json");
const OLED_PUSH_SCRIPT = "C:\\my_data\\esp32-oled\\push_tasks.py";
const OLED_TODO_DB = "E:\\my_data\\todo_tasks.db";
const OLED_TASK_SNAPSHOT = "C:\\my_data\\esp32-oled\\pending-tasks.json";
let oledPushTimer = null;
let oledPushBusy = false;
let oledPushQueued = null;

function scheduleOledPush(source) {
  oledPushQueued = source;
  if (oledPushTimer) clearTimeout(oledPushTimer);
  oledPushTimer = setTimeout(runOledPush, 800);
}

function runOledPush() {
  oledPushTimer = null;
  if (oledPushBusy) return;
  const source = oledPushQueued;
  oledPushQueued = null;
  if (!source || !existsSync(OLED_PUSH_SCRIPT)) return;
  oledPushBusy = true;
  const args = [OLED_PUSH_SCRIPT];
  if (source !== "db") args.push("--tasks", source);
  const child = spawn("python", args, { windowsHide: true });
  let log = "";
  child.stdout?.on("data", (chunk) => {
    log += chunk.toString();
  });
  child.stderr?.on("data", (chunk) => {
    log += chunk.toString();
  });
  child.on("exit", (code) => {
    oledPushBusy = false;
    const line = log.trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
    const stamp = new Date().toISOString();
    console.log(`[oled] push exit=${code ?? "null"} ${line}`);
    void fs.appendFile(
      "C:\\my_data\\esp32-oled\\push.log",
      `${stamp} exit=${code ?? "null"} ${line}\n`,
    );
    if (oledPushQueued) runOledPush();
  });
}

function scheduleOledPushFromTasks(tasks) {
  if (!Array.isArray(tasks)) return;
  const slim = tasks.map((task) => ({
    completed: Boolean(task?.completed),
    awaitingConfirm: task?.awaitingConfirm === true,
    createdAt: Number(task?.createdAt) || 0,
  }));
  writeFileSync(OLED_TASK_SNAPSHOT, JSON.stringify(slim));
  scheduleOledPush(OLED_TASK_SNAPSHOT);
}

let sqliteTodoMemo = { mtimeMs: -1, tasks: [] };

async function readTodoTasksFromSqlite() {
  if (!existsSync(OLED_TODO_DB)) return [];
  const st = statSync(OLED_TODO_DB);
  if (st.mtimeMs === sqliteTodoMemo.mtimeMs && sqliteTodoMemo.tasks.length > 0) {
    return sqliteTodoMemo.tasks;
  }
  const script = path.join(PROJECT_ROOT, "scripts", "export-todo-tasks.py");
  const { stdout } = await execFileAsync("python", [script], {
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  const tasks = JSON.parse(stdout);
  const list = Array.isArray(tasks) ? tasks : [];
  sqliteTodoMemo = { mtimeMs: st.mtimeMs, tasks: list };
  return list;
}
const EXTRA_PART_LIST_FILE_PATH = path.resolve(process.cwd(), "相关文档/设计笔记/extra-part-list-cache.json");
const CHAT_HISTORY_FILE_PATH = path.resolve(process.cwd(), "相关文档/设计笔记/chat-history-cache.json");
/** 电脑监控「操作记录」：经隧道后所有电脑（公网网页端 / 各台 Electron）共享读写 */
const PC_MONITOR_LOGS_PATH = path.resolve(process.cwd(), "相关文档/电脑监控/操作记录.json");
const PC_MONITOR_LOGS_LIMIT = 200;
/** 「电脑状态」设备注册表：各台 Electron 助手心跳登记（在线/git 版本/最近命令）+ 待下发命令 */
const FLEET_MACHINES_PATH = path.resolve(process.cwd(), "相关文档/电脑监控/设备状态.json");
/** SolidWorks 插件工具栏点击经 HTTP 入队，供前端定时与桥接调用合并上报 AI */
const SW_TOOLBAR_QUEUE_PATH = path.resolve(
  process.cwd(),
  "相关文档/设计笔记/sw-toolbar-queue.json",
);
/** 任务栏提示队列：外部事件（打印完成等）POST 入队，任务栏页面轮询展示、点击消除 */
const TASKBAR_NOTIFY_PATH = path.resolve(
  process.cwd(),
  "相关文档/设计笔记/taskbar-notify.json",
);
/** SmsForwarder 手机转发事件历史（来电/短信/App 通知，铃铛消除后仍可查） */
const PHONE_EVENTS_LOG_PATH = path.resolve(
  process.cwd(),
  "相关文档/设计笔记/phone-events.jsonl",
);
/** 模型通过工具维护的「会话流程」时间线（Markdown，与对话中的 SW 插件行、用户步骤对应） */
const SESSION_WORKFLOW_MD_PATH = path.resolve(
  process.cwd(),
  "相关文档/设计笔记/ai-session-workflow.md",
);
const NOTES_DIR = path.resolve(process.cwd(), "相关文档", "设计笔记");
const SRC_DIR = path.resolve(process.cwd(), "src");
/** 浏览器拖入附件暂存目录（返回本机绝对路径供 SW/CAD 桥使用；不落设计笔记源码目录） */
const CHAT_UPLOAD_DIR = process.env.CHAT_UPLOAD_DIR
  ? path.resolve(process.env.CHAT_UPLOAD_DIR)
  : path.join(PROJECT_ROOT, ".local", "chat-uploads");
const LEGACY_CHAT_UPLOAD_DIR = path.join(NOTES_DIR, "chat-uploads");
/** 同一次 AI 对话共用的散件批次目录映射 */
const CHAT_SESSION_BATCH_FILE = path.join(PROJECT_ROOT, ".local", "chat-session-batches.json");
const chatRequestContext = new AsyncLocalStorage();

function getChatSessionKey() {
  return String(chatRequestContext.getStore()?.sessionKey ?? "").trim();
}

function isSheetMetalPipelineConfirmedForRequest() {
  return chatRequestContext.getStore()?.sheetMetalPipelineConfirmed === true;
}

function createChatSessionKey() {
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
const CHAT_UPLOAD_EXTENSIONS = new Set([
  ".sldprt",
  ".sldasm",
  ".slddrw",
  ".dwg",
  ".dxf",
  ".step",
  ".stp",
  ".xlsx",
  ".pdf",
  ".zip",
]);
/** ZIP 解压后递归扫描的 SolidWorks 零件扩展名 */
const CHAT_PART_EXTENSIONS = new Set([".sldprt", ".sldasm"]);
const DEFAULT_SANJIAN_ROOT = "E:\\cqh-图纸\\散件";
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const PATH_ALIASES_FILE = path.join(REPO_ROOT, ".cursor", "project-path-aliases.json");
const INVALID_WIN_FILE_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;

const SHEET_METAL_PIPELINE_TOOLS = new Set([
  "sw_part_sheet_metal_pipeline",
  "sw_multi_part_sheet_metal_pipeline",
]);

function isSheetMetalPipelineTool(name) {
  return SHEET_METAL_PIPELINE_TOOLS.has(String(name ?? "").trim());
}

function sheetMetalPipelineBlockedSideEffect(name, argsRaw) {
  return {
    sheetMetalConfirmRequired: {
      toolName: String(name ?? "").trim(),
      argsRaw: String(argsRaw ?? ""),
    },
  };
}

function sheetMetalPipelineBlockedToolContent(name) {
  return JSON.stringify({
    ok: false,
    needsUserConfirm: true,
    toolName: name,
    message:
      "钣金一键流程需用户在 AI 对话窗口确认后才会执行。请提示用户点击确认，或在下一轮携带 sheetMetalPipelineConfirmed 后重试。",
  });
}

async function readProjectPathAliases() {
  try {
    const raw = await fs.readFile(PATH_ALIASES_FILE, "utf8");
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed?.aliases && typeof parsed.aliases === "object" ? parsed.aliases : {};
  } catch {
    return {};
  }
}

/** 按别名 key 或 keywords 匹配项目路径（如 链板文件夹 → 链条护板文件夹） */
async function resolveProjectPathAlias(query) {
  const q = String(query ?? "").trim();
  if (!q) return null;
  const aliases = await readProjectPathAliases();
  const qLower = q.toLowerCase();
  for (const [key, entry] of Object.entries(aliases)) {
    if (!entry || typeof entry !== "object") continue;
    const dest = typeof entry.path === "string" ? entry.path.trim() : "";
    if (!dest) continue;
    if (key === q || key.toLowerCase() === qLower) {
      return { aliasKey: key, path: dest, description: entry.description ?? "" };
    }
    const keywords = Array.isArray(entry.keywords) ? entry.keywords : [];
    if (keywords.some((kw) => String(kw).trim() === q || String(kw).trim().toLowerCase() === qLower)) {
      return { aliasKey: key, path: dest, description: entry.description ?? "" };
    }
  }
  return null;
}

async function copyExistingFilesToFolder(sourcePaths, destDir) {
  const normalizedDest = path.normalize(String(destDir ?? "").trim());
  if (!normalizedDest) {
    throw new Error("目标文件夹路径为空");
  }
  await fs.mkdir(normalizedDest, { recursive: true });
  const copied = [];
  const skipped = [];
  const seen = new Set();
  for (const srcRaw of sourcePaths) {
    const src = path.normalize(String(srcRaw ?? "").trim());
    if (!src) continue;
    const key = src.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const st = await fs.stat(src);
      if (!st.isFile()) {
        skipped.push({ source: src, reason: "不是文件" });
        continue;
      }
    } catch {
      skipped.push({ source: src, reason: "源文件不存在" });
      continue;
    }
    const dest = path.join(normalizedDest, path.basename(src));
    if (path.normalize(dest).toLowerCase() === key) {
      copied.push({ source: src, destination: dest, alreadyThere: true });
      continue;
    }
    await fs.copyFile(src, dest);
    await clearFileReadOnlyAttribute(dest);
    copied.push({ source: src, destination: dest });
  }
  return { destinationFolder: normalizedDest, copied, skipped };
}

function getSiblingSlddrwPath(modelPath) {
  const p = path.normalize(String(modelPath ?? "").trim());
  if (!p) return "";
  const dir = path.dirname(p);
  const base = path.basename(p, path.extname(p));
  return path.join(dir, `${base}.slddrw`);
}

function fileNameContainsKeyword(filePath, keyword) {
  const kw = String(keyword ?? "").trim();
  if (!kw) return true;
  const base = path.basename(filePath, path.extname(filePath));
  return base.toLowerCase().includes(kw.toLowerCase());
}

async function resolveChainPlateDestinationFolder(parsed) {
  let destinationFolder =
    typeof parsed?.destinationPath === "string" ? parsed.destinationPath.trim() : "";
  if (destinationFolder) {
    return destinationFolder;
  }
  const alias =
    (await resolveProjectPathAlias("链板文件夹")) ??
    (await resolveProjectPathAlias("链条护板文件夹")) ??
    (await resolveProjectPathAlias("链板"));
  return alias?.path ?? "";
}

async function resolveModelPathFromDrawingOrModel(documentPath) {
  let modelPath = path.normalize(String(documentPath ?? "").trim());
  if (!modelPath) {
    return { ok: false, message: "documentPath 为空" };
  }
  const ext = path.extname(modelPath).toLowerCase();
  if (ext === ".slddrw") {
    const dir = path.dirname(modelPath);
    const base = path.basename(modelPath, ext);
    const sldprt = path.join(dir, `${base}.sldprt`);
    try {
      await fs.access(sldprt);
      modelPath = sldprt;
    } catch {
      const sldasm = path.join(dir, `${base}.sldasm`);
      try {
        await fs.access(sldasm);
        modelPath = sldasm;
      } catch {
        return { ok: false, message: "工程图同级未找到 .sldprt/.sldasm" };
      }
    }
  } else if (ext !== ".sldprt" && ext !== ".sldasm") {
    return { ok: false, message: `不支持的文件类型：${ext || "(无扩展名)"}` };
  }
  return { ok: true, modelPath };
}

/** 复制单个零件/子装配（及可选同级工程图）到链板文件夹 */
async function swSaveChainPlateSingleFileExec({
  documentPath,
  destinationFolder,
  includeDrawings,
  keyword,
  skipKeywordCheck = false,
}) {
  const resolved = await resolveModelPathFromDrawingOrModel(documentPath);
  if (!resolved.ok) {
    return JSON.stringify({ ok: false, success: false, message: resolved.message });
  }
  const modelPath = resolved.modelPath;

  if (!skipKeywordCheck && !fileNameContainsKeyword(modelPath, keyword)) {
    return JSON.stringify({
      ok: false,
      success: false,
      message: `当前文件「${path.basename(modelPath)}」名称不包含「${keyword}」，请调整 keyword 或传入 documentPath 强制归档`,
      documentPath: modelPath,
      keyword,
    });
  }

  const filesToCopy = [modelPath];
  const drawingPath = getSiblingSlddrwPath(modelPath);
  if (includeDrawings && drawingPath) {
    try {
      await fs.access(drawingPath);
      filesToCopy.push(drawingPath);
    } catch {
      // 无同级工程图
    }
  }

  const { destinationFolder: dest, copied, skipped } = await copyExistingFilesToFolder(
    filesToCopy,
    destinationFolder,
  );

  return JSON.stringify({
    ok: copied.length > 0,
    success: copied.length > 0,
    mode: "single_file",
    message:
      copied.length > 0
        ? `已将当前文件复制到 ${dest}（共 ${copied.length} 个文件）`
        : "未复制任何文件（源路径可能不存在）",
    keyword,
    documentPath: modelPath,
    destinationFolder: dest,
    matchedParts: [
      {
        partName: path.basename(modelPath, path.extname(modelPath)),
        partPath: modelPath,
        drawingPath: includeDrawings ? drawingPath : "",
      },
    ],
    copied,
    skipped,
  });
}

/** 从当前装配体 BOM 或当前打开的单个零件复制链板/链条护板到链板文件夹 */
async function swSaveChainPlateToFolderToolExec(parsed) {
  const keyword =
    typeof parsed?.keyword === "string" && parsed.keyword.trim()
      ? parsed.keyword.trim()
      : "链板";
  const assemblyPath =
    typeof parsed?.assemblyPath === "string" ? parsed.assemblyPath.trim() : "";
  const explicitDocumentPath =
    typeof parsed?.documentPath === "string" ? parsed.documentPath.trim() : "";
  const includeDrawings = parsed?.includeDrawings !== false;
  const destinationFolder = await resolveChainPlateDestinationFolder(parsed);
  if (!destinationFolder) {
    return JSON.stringify({
      ok: false,
      success: false,
      message: "未找到「链板文件夹」路径别名，请在 .cursor/project-path-aliases.json 配置或传入 destinationPath",
    });
  }

  if (explicitDocumentPath) {
    return swSaveChainPlateSingleFileExec({
      documentPath: explicitDocumentPath,
      destinationFolder,
      includeDrawings,
      keyword,
      skipKeywordCheck: true,
    });
  }

  if (!assemblyPath) {
    const activeRes = await postSwBridge({ action: "get_active_document_path" });
    if (activeRes?.success) {
      const activePath = String(activeRes.activeDocumentPath ?? "").trim();
      const activeExt = String(
        activeRes.activeDocumentExtension ?? path.extname(activePath),
      ).toLowerCase();
      if ([".sldprt", ".sldasm", ".slddrw"].includes(activeExt)) {
        return swSaveChainPlateSingleFileExec({
          documentPath: activePath,
          destinationFolder,
          includeDrawings,
          keyword,
          skipKeywordCheck: false,
        });
      }
    }
  }

  const bridgePayload = {
    action: "list_assembly_part_file_paths",
    keyword,
  };
  if (assemblyPath) {
    bridgePayload.assemblyPath = assemblyPath;
  }
  const bridgeRes = await postSwBridge(bridgePayload);
  if (!bridgeRes?.success) {
    return JSON.stringify({
      ok: false,
      success: false,
      message: bridgeRes?.message ?? "list_assembly_part_file_paths 失败",
      bridge: bridgeRes,
    });
  }

  const rows = Array.isArray(bridgeRes.assemblyPartFileRows)
    ? bridgeRes.assemblyPartFileRows
    : [];
  if (!rows.length) {
    return JSON.stringify({
      ok: false,
      success: false,
      message: `装配体中未找到名称含「${keyword}」的零件`,
      assemblyPath: bridgeRes.assemblyPath ?? assemblyPath,
      keyword,
    });
  }

  const filesToCopy = [];
  for (const row of rows) {
    const partPath = typeof row?.partPath === "string" ? row.partPath.trim() : typeof row?.PartPath === "string" ? row.PartPath.trim() : "";
    const drawingPath =
      typeof row?.drawingPath === "string"
        ? row.drawingPath.trim()
        : typeof row?.DrawingPath === "string"
          ? row.DrawingPath.trim()
          : "";
    if (partPath) filesToCopy.push(partPath);
    if (includeDrawings && drawingPath) filesToCopy.push(drawingPath);
  }

  const { destinationFolder: dest, copied, skipped } = await copyExistingFilesToFolder(
    filesToCopy,
    destinationFolder,
  );

  return JSON.stringify({
    ok: copied.length > 0,
    success: copied.length > 0,
    mode: "assembly_bom",
    message:
      copied.length > 0
        ? `已将 ${rows.length} 个匹配零件的文件复制到 ${dest}（共 ${copied.length} 个文件）`
        : "未复制任何文件（源路径可能均不存在）",
    keyword,
    assemblyPath: bridgeRes.assemblyPath ?? assemblyPath,
    destinationFolder: dest,
    matchedParts: rows.map((r) => ({
      partName: r.partName,
      partPath: r.partPath,
      drawingPath: r.drawingPath,
    })),
    copied,
    skipped,
  });
}

/** 批量标注喷漆件：按装配体 BOM 名称过滤，写入喷漆件向量库 + 文档「喷漆颜色」 */
async function swMarkPaintedPartsBatchToolExec(parsed) {
  const keyword =
    typeof parsed?.keyword === "string" && parsed.keyword.trim()
      ? parsed.keyword.trim()
      : "";
  const paintColor =
    typeof parsed?.paintColor === "string" && parsed.paintColor.trim()
      ? parsed.paintColor.trim()
      : "";
  if (!keyword) {
    return JSON.stringify({ ok: false, success: false, message: "keyword 不能为空" });
  }
  if (!paintColor) {
    return JSON.stringify({
      ok: false,
      success: false,
      message: "paintColor 不能为空（如 7001、RAL7001灰色、喷漆7001）",
    });
  }
  const assemblyPath =
    typeof parsed?.assemblyPath === "string" ? parsed.assemblyPath.trim() : "";
  const onlySubAssemblies = parsed?.onlySubAssemblies !== false;
  const bridgePayload = {
    action: "mark_painted_parts_batch",
    keyword,
    paintColor,
    onlySubAssemblies,
  };
  if (assemblyPath) {
    bridgePayload.assemblyPath = assemblyPath;
  }
  const bridgeRes = await postSwBridge(bridgePayload);
  return JSON.stringify({
    ok: Boolean(bridgeRes?.success),
    success: Boolean(bridgeRes?.success),
    message: bridgeRes?.message ?? "mark_painted_parts_batch 失败",
    assemblyPath: bridgeRes?.assemblyPath,
    paintedPartRows: bridgeRes?.paintedPartRows ?? bridgeRes?.PaintedPartRows,
    bridge: bridgeRes,
  });
}

/** 单件标注喷漆件 */
async function swMarkPaintedPartToolExec(parsed) {
  const documentPath =
    typeof parsed?.documentPath === "string" ? parsed.documentPath.trim() : "";
  const paintColor =
    typeof parsed?.paintColor === "string" ? parsed.paintColor.trim() : "";
  if (!documentPath) {
    return JSON.stringify({ ok: false, success: false, message: "documentPath 不能为空" });
  }
  if (!paintColor) {
    return JSON.stringify({ ok: false, success: false, message: "paintColor 不能为空" });
  }
  const bridgeRes = await postSwBridge({
    action: "mark_painted_part",
    documentPath,
    paintColor,
  });
  return JSON.stringify({
    ok: Boolean(bridgeRes?.success),
    success: Boolean(bridgeRes?.success),
    message: bridgeRes?.message ?? "mark_painted_part 失败",
    paintedPartRows: bridgeRes?.paintedPartRows ?? bridgeRes?.PaintedPartRows,
    bridge: bridgeRes,
  });
}

/** 从裸 id、abs/pdf/html 链接或带版本号的字符串中提取 arXiv 论文 id（新版 YYMM.NNNNN 或旧版 archive/NNNNNNN） */
function normalizeArxivPaperId(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  const linked = value.match(/arxiv\.org\/(?:abs|pdf|html)\/([^\s?#]+)/i);
  const candidate = (linked ? linked[1] : value).replace(/\.pdf$/i, "").replace(/\/+$/, "");
  const idOnly = candidate.match(/([A-Za-z-]+\/\d{7}|\d{4}\.\d{4,5})(v\d+)?$/i);
  return idOnly ? idOnly[0] : "";
}

/**
 * ECDICT 离线英汉词典（server/data/stardict.db，来自 skywind3000/ECDICT 的 ecdict-sqlite 发布包）。
 * 选词翻译优先查这里：零 AI、毫秒级、免 key；查不到的词和整句才走模型链路。
 * node:sqlite 按需动态加载，库里缺文件或 Node 版本不支持时返回 null，功能优雅降级。
 */
let arxivDictDbPromise = null;
async function getArxivDictDb() {
  if (arxivDictDbPromise === null) {
    arxivDictDbPromise = (async () => {
      const dbPath = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "data",
        "stardict.db",
      );
      if (!existsSync(dbPath)) return null;
      const { DatabaseSync } = await import("node:sqlite");
      try {
        return new DatabaseSync(dbPath, { readOnly: true });
      } catch {
        return new DatabaseSync(dbPath);
      }
    })().catch(() => null);
  }
  return arxivDictDbPromise;
}

/** 英文曲折形式还原：sustained→sustain, stopped→stop, studies→study … */
function naiveEnglishStems(word) {
  const stems = [word];
  const push = (w) => {
    if (w.length > 2 && !stems.includes(w)) stems.push(w);
  };
  if (word.endsWith("'s")) push(word.slice(0, -2));
  if (word.endsWith("ies") && word.length > 4) push(word.slice(0, -3) + "y");
  if (word.endsWith("es")) push(word.slice(0, -2));
  if (word.endsWith("s") && !word.endsWith("ss")) push(word.slice(0, -1));
  if (word.endsWith("ing")) {
    push(word.slice(0, -3));
    push(word.slice(0, -3) + "e");
    const stem = word.slice(0, -3);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) push(stem.slice(0, -1));
  }
  if (word.endsWith("ed")) {
    push(word.slice(0, -2));
    push(word.slice(0, -1));
    const stem = word.slice(0, -2);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) push(stem.slice(0, -1));
  }
  if (word.endsWith("ly")) push(word.slice(0, -2));
  return stems;
}

/**
 * 调用 SenseNova（OpenAI 兼容）聊天补全；网络抖动重试一次；失败抛错（带 statusCode 供 json() 使用）
 */
async function callSenseNovaChat(messages, { maxTokens = 1000, temperature = 0.2, timeoutMs = 20_000 } = {}) {
  const apiKey = (process.env.SENSENOVA_API_KEY || "").trim();
  if (!apiKey) {
    throw Object.assign(new Error("未配置 SENSENOVA_API_KEY"), { statusCode: 400 });
  }
  const baseUrl = (process.env.SENSENOVA_BASE_URL || "https://token.sensenova.cn/v1").replace(/\/$/, "");
  const model = (process.env.SENSENOVA_MODEL || "sensenova-6.8-flash-lite").trim();
  const call = () =>
    fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, temperature, max_tokens: maxTokens, messages }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  let upstream;
  try {
    upstream = await call();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 500));
    upstream = await call();
  }
  const data = await upstream.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  if (!upstream.ok || typeof content !== "string" || !content.trim()) {
    const detail = data?.error?.message || data?.message || `HTTP ${upstream.status}`;
    throw Object.assign(new Error(`SenseNova 请求失败：${detail}`), { statusCode: 502 });
  }
  return content.trim();
}

/** 查 ECDICT：命中返回 { word, phonetic, translation }，未命中/词库不可用返回 null */
async function lookupEcdictEntry(rawWord) {
  const db = await getArxivDictDb();
  if (!db) return null;
  const word = rawWord.trim().toLowerCase();
  if (!word) return null;
  const select = db.prepare(
    "SELECT word, phonetic, translation FROM stardict WHERE word = ? LIMIT 1",
  );
  for (const candidate of naiveEnglishStems(word)) {
    try {
      const row = select.get(candidate);
      if (row && row.translation && String(row.translation).trim()) {
        return {
          word: String(row.word),
          phonetic: String(row.phonetic || "").trim(),
          translation: String(row.translation).trim(),
        };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function stripBom(raw) {
  return raw && raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
}

async function readJsonFileOrNull(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const text = stripBom(raw);
    if (!text.trim()) return null;
    return JSON.parse(text);
  } catch (err) {
    if (err && typeof err === "object" && err.code === "ENOENT") return null;
    throw err;
  }
}

/** 同目录临时文件 + rename，避免读到半截 JSON */
async function writeJsonAtomic(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fs.rename(tmp, filePath);
}

function attachRev(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return parsed;
  const n = Number(parsed.rev);
  parsed.rev = Number.isFinite(n) ? n : 0;
  return parsed;
}

/**
 * 项目文件 PUT。body.baseRev 不匹配 → 409 {reason:"stale", current}；
 * 未带 baseRev 时放行（旧客户端 / 外部脚本）。写入的 rev = 当前 + 1。
 */
async function casPutJson(filePath, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { status: 400, payload: { ok: false, reason: "invalid" } };
  }
  const baseRev = body.baseRev;
  const stored = { ...body };
  delete stored.baseRev;
  const result = await casWrite(filePath, baseRev, async (currentRev) => {
    const rev = currentRev + 1;
    await writeJsonAtomic(filePath, { ...stored, rev });
    return { rev };
  });
  if (!result.ok) {
    const current = await readJsonFileOrNull(filePath);
    return {
      status: 409,
      payload: { ok: false, reason: "stale", rev: result.currentRev, current },
    };
  }
  return { status: 200, payload: { ok: true, rev: result.rev, path: filePath } };
}

function json(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": ALLOW_ORIGIN,
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  });
  res.end(JSON.stringify(body));
}

function text(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Access-Control-Allow-Origin": ALLOW_ORIGIN,
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  });
  res.end(body);
}

/** Windows：将磁盘文件放入剪贴板（与 Electron shell:copyFilesToClipboard 一致） */
async function copyFilesToClipboardWin(filePaths) {
  const safePaths = filePaths
    .map((p) => path.resolve(String(p).trim()))
    .filter((p) => p.length > 0 && existsSync(p));
  if (safePaths.length === 0) {
    throw new Error("文件不存在或路径无效");
  }
  const addLines = safePaths
    .map((p) => {
      const esc = p.replace(/'/g, "''");
      return `$coll.Add('${esc}')`;
    })
    .join("\n");
  const ps = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$coll = New-Object System.Collections.Specialized.StringCollection",
    addLines,
    "[System.Windows.Forms.Clipboard]::SetFileDropList($coll)",
  ].join("\n");
  await execFileAsync("powershell.exe", ["-NoProfile", "-STA", "-Command", ps], {
    windowsHide: true,
  });
}

/** Windows：将 PNG 二进制写入系统剪贴板（浏览器 clipboard.write 不可用时由页面兜底调用） */
async function copyImageToClipboardWin(pngBuffer) {
  const tmpFile = path.join(tmpdir(), `chat-proxy-clip-${randomUUID()}.png`);
  await fs.writeFile(tmpFile, pngBuffer);
  try {
    const esc = tmpFile.replace(/'/g, "''");
    const ps = [
      "Add-Type -AssemblyName System.Windows.Forms",
      "Add-Type -AssemblyName System.Drawing",
      `$img = [System.Drawing.Image]::FromFile('${esc}')`,
      "try {",
      "  [System.Windows.Forms.Clipboard]::SetImage($img)",
      "} finally {",
      "  $img.Dispose()",
      "}",
    ].join("\n");
    await execFileAsync("powershell.exe", ["-NoProfile", "-STA", "-Command", ps], {
      windowsHide: true,
    });
  } finally {
    await fs.unlink(tmpFile).catch(() => {});
  }
}

async function ensureGraphDir() {
  await fs.mkdir(path.dirname(GRAPH_FILE_PATH), { recursive: true });
}

async function ensureTodoDir() {
  await fs.mkdir(path.dirname(TODO_FILE_PATH), { recursive: true });
}

async function ensureExtraPartListDir() {
  await fs.mkdir(path.dirname(EXTRA_PART_LIST_FILE_PATH), { recursive: true });
}

async function ensureChatHistoryDir() {
  await fs.mkdir(path.dirname(CHAT_HISTORY_FILE_PATH), { recursive: true });
}

/** 电脑监控操作记录：{logs:[{t,ok,msg,computer}]}, t 为 ISO 时间,新记录在前 */
function clampPcMonitorStr(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

async function readPcMonitorLogs() {
  try {
    const raw = await fs.readFile(PC_MONITOR_LOGS_PATH, "utf8");
    const o = raw ? JSON.parse(raw) : {};
    return Array.isArray(o.logs) ? o.logs : [];
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return [];
    }
    throw err;
  }
}

async function writePcMonitorLogs(logs) {
  await fs.mkdir(path.dirname(PC_MONITOR_LOGS_PATH), { recursive: true });
  await fs.writeFile(
    PC_MONITOR_LOGS_PATH,
    `${JSON.stringify({ logs }, null, 2)}\n`,
    "utf8",
  );
}

// ---------------------------------------------------------------------------
// 「电脑状态」fleet：各台 Electron 助手心跳登记 + 远程命令（git pull）下发队列。
// 内存 Map + 落盘 相关文档/电脑监控/设备状态.json，chat-proxy 重启不丢「最后在线」。
// 命令靠心跳捎带下发（客户端主动拉），机器在 NAT/隧道后也收得到。
// ---------------------------------------------------------------------------
const FLEET_ONLINE_WINDOW_MS = 3 * 3_600_000;
const FLEET_CMD_EXPIRE_MS = 15 * 3_600_000;
/** 已下发超过 4 小时（约 4 次心跳）仍无回报 → 视为丢失（窗口中途被销毁/回报失败），重新投递 */
const FLEET_CMD_RESEND_MS = 4 * 3_600_000;
const FLEET_CMD_QUEUE_CAP = 5;
const fleetMachines = new Map();
let fleetPersistTimer = null;

function fleetStr(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

async function loadFleetMachines() {
  try {
    const raw = await fs.readFile(FLEET_MACHINES_PATH, "utf8");
    const o = raw ? JSON.parse(raw) : {};
    if (Array.isArray(o.machines)) {
      for (const m of o.machines) {
        if (m && typeof m.id === "string" && m.id && !fleetMachines.has(m.id)) {
          fleetMachines.set(m.id, { queue: [], sent: [], lastCommand: null, ...m });
        }
      }
    }
  } catch {
    // 文件不存在或损坏 → 空表起步
  }
}

function schedulePersistFleetMachines() {
  if (fleetPersistTimer) return;
  fleetPersistTimer = setTimeout(() => {
    fleetPersistTimer = null;
    const machines = [...fleetMachines.values()].sort((a, b) => b.lastSeen - a.lastSeen);
    fs.mkdir(path.dirname(FLEET_MACHINES_PATH), { recursive: true })
      .then(() =>
        fs.writeFile(FLEET_MACHINES_PATH, `${JSON.stringify({ machines }, null, 2)}\n`, "utf8"),
      )
      .catch(() => {});
  }, 500);
}

function fleetPruneCommands(machine, now) {
  machine.queue = (machine.queue || []).filter(
    (c) => now - (c.requestedAt || 0) < FLEET_CMD_EXPIRE_MS,
  );
  const alive = [];
  const resend = [];
  for (const c of machine.sent || []) {
    if (now - (c.sentAt || 0) >= FLEET_CMD_EXPIRE_MS) continue;
    // 超时无回报的命令重新入队（pull 幂等，重复执行无害）；cmdId 不变，迟到回报仍可对上
    if (now - (c.sentAt || 0) >= FLEET_CMD_RESEND_MS) {
      resend.push({ cmdId: c.cmdId, cmd: c.cmd, requestedAt: c.requestedAt });
    } else {
      alive.push(c);
    }
  }
  machine.sent = alive;
  if (resend.length) {
    machine.queue = [...(machine.queue || []), ...resend].slice(-FLEET_CMD_QUEUE_CAP);
  }
}

async function readToolbarQueueNames() {
  try {
    const raw = await fs.readFile(SW_TOOLBAR_QUEUE_PATH, "utf8");
    const o = raw ? JSON.parse(raw) : {};
    return Array.isArray(o.names) ? o.names.map((x) => String(x)) : [];
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return [];
    }
    throw err;
  }
}

async function writeToolbarQueueNames(names) {
  await ensureChatHistoryDir();
  await fs.writeFile(
    SW_TOOLBAR_QUEUE_PATH,
    `${JSON.stringify({ names }, null, 2)}\n`,
    "utf8",
  );
}

async function readTaskbarNotices() {
  try {
    const raw = await fs.readFile(TASKBAR_NOTIFY_PATH, "utf8");
    return parseTaskbarNoticesText(raw);
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") return [];
    throw err;
  }
}

async function writeTaskbarNotices(items) {
  await ensureChatHistoryDir();
  // 先写临时文件再 rename：避免写到一半/没截断把 JSON 写坏（坏一次铃铛全哑）
  const tmp = `${TASKBAR_NOTIFY_PATH}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify({ items }, null, 2)}\n`, "utf8");
  await fs.rename(tmp, TASKBAR_NOTIFY_PATH);
}

/** 手机转发事件落一行 jsonl 历史；失败不挡主流程 */
async function appendPhoneEventLog(entry) {
  try {
    await ensureChatHistoryDir();
    await fs.appendFile(
      PHONE_EVENTS_LOG_PATH,
      `${JSON.stringify({ t: Date.now(), ...entry })}\n`,
      "utf8",
    );
  } catch {
    /* 历史日志失败不挡主流程 */
  }
}

/** 追加一条任务栏提示（HTTP POST 与 biliMsg 内部投递共用）；path 可选，任务栏渲染成可点击打开的文件链接 */
async function appendTaskbarNotice(text, filePath = "") {
  const items = await readTaskbarNotices();
  const item = {
    id: `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    ts: Date.now(),
    text: String(text || "").trim().slice(0, 200),
  };
  const p = String(filePath || "").trim().slice(0, 500);
  if (p) item.path = p;
  items.push(item);
  await writeTaskbarNotices(items);
  return items.length;
}

function sanitizeDesignNoteBasename(name) {
  return String(name ?? "")
    .replace(/[/\\?%*:|"<>]/g, "_")
    .trim()
    .slice(0, 80);
}

function resolveDesignNoteAssetAbs(globId) {
  if (typeof globId !== "string" || !globId.trim()) {
    throw new Error("缺少素材 id");
  }
  const abs = path.resolve(SRC_DIR, globId);
  const normalizedNotes = path.normalize(NOTES_DIR);
  const normalizedAbs = path.normalize(abs);
  const rel = path.relative(normalizedNotes, normalizedAbs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("非法素材路径");
  }
  if (!/\.(txt|png)$/i.test(normalizedAbs)) {
    throw new Error("仅支持 .txt 与 .png");
  }
  return normalizedAbs;
}

/** 与前端 import.meta.glob 约定一致：相对 src 的路径，正斜杠 */
function designNoteIdFromFilename(fileName) {
  const safe = path.basename(fileName);
  return `../相关文档/设计笔记/${safe}`.replace(/\\/g, "/");
}

/** relPosix：相对「设计笔记」目录的路径段，使用正斜杠，如 `钣金/示意.png` */
function designNoteIdFromRelPosix(relPosix) {
  const posix = String(relPosix ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .trim();
  if (!posix || posix.includes("..")) {
    throw new Error("非法相对路径");
  }
  return `../相关文档/设计笔记/${posix}`;
}

function sanitizeDesignNoteRelDirSegments(raw) {
  const s = String(raw ?? "").trim();
  if (!s) {
    return [];
  }
  return s
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => sanitizeDesignNoteBasename(seg))
    .filter(Boolean)
    .slice(0, 8);
}

async function walkDesignNoteAssetFiles(dirAbs, relParts, out) {
  let entries;
  try {
    entries = await fs.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const name = ent.name;
    if (name.startsWith(".")) {
      continue;
    }
    const abs = path.join(dirAbs, name);
    if (ent.isDirectory()) {
      if (name === "chat-uploads") {
        continue;
      }
      await walkDesignNoteAssetFiles(abs, [...relParts, name], out);
      continue;
    }
    const extLower = path.extname(name).toLowerCase();
    if (extLower !== ".txt" && extLower !== ".png") {
      continue;
    }
    const relPosix = [...relParts, name].join("/").replace(/\\/g, "/");
    let mtimeMs = 0;
    try {
      const st = await fs.stat(abs);
      mtimeMs = st.mtimeMs;
    } catch {
      // 忽略 stat 失败，排序时回退到文件名
    }
    out.push({ abs, relPosix, extLower, mtimeMs });
  }
}

/** 注入 AI 上下文：列出「设计笔记」目录下全部文件的「主题名」（去掉最后一个扩展名；同名不同后缀合并为一行） */
async function buildDesignNotesIndexBlockForLlm() {
  await fs.mkdir(NOTES_DIR, { recursive: true });
  const flat = [];
  await walkDesignNoteAssetFiles(NOTES_DIR, [], flat);
  const bases = new Set();
  for (const item of flat) {
    const rel = item.relPosix.replace(/\.(txt|png)$/i, "");
    bases.add(rel.replace(/\\/g, "/"));
  }
  const sorted = [...bases].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const max = 500;
  const shown = sorted.slice(0, max);
  const extra =
    sorted.length > max ? `\n… 另有 ${sorted.length - max} 项未列出` : "";
  if (shown.length === 0) {
    return "【相关文档/设计笔记】目录当前无文件。";
  }
  return [
    `【相关文档/设计笔记】文件名（已去掉后缀；共 ${sorted.length} 项）`,
    ...shown.map((n) => `- ${n}`),
    extra.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}

async function listDesignNoteAssetItems() {
  await fs.mkdir(NOTES_DIR, { recursive: true });
  const flat = [];
  await walkDesignNoteAssetFiles(NOTES_DIR, [], flat);
  const items = [];
  for (const item of flat) {
    const id = designNoteIdFromRelPosix(item.relPosix);
    const title = item.relPosix.replace(/\.(txt|png)$/i, "").replace(/\\/g, "/");
    const modifiedAt = item.mtimeMs || undefined;
    if (item.extLower === ".txt") {
      const content = await fs.readFile(item.abs, "utf8");
      items.push({ id, title, kind: "txt", content, modifiedAt });
    } else {
      items.push({ id, title, kind: "png", content: "", modifiedAt });
    }
  }
  items.sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0));
  return items;
}

function buildManualEdgeId(source, target) {
  return source < target ? `${source}@@${target}` : `${target}@@${source}`;
}

function remapAssetIdInGraphPayload(payload, oldId, newId) {
  if (!payload || typeof payload !== "object") {
    return;
  }
  if (payload.selectedId === oldId) {
    payload.selectedId = newId;
  }
  const limits = payload.assetUseLimits;
  if (limits && typeof limits === "object" && Object.prototype.hasOwnProperty.call(limits, oldId)) {
    const v = limits[oldId];
    delete limits[oldId];
    limits[newId] = v;
  }
  const canvases = payload.canvases;
  if (!Array.isArray(canvases)) {
    return;
  }
  for (const c of canvases) {
    if (c.placedNodes && typeof c.placedNodes === "object" && Object.prototype.hasOwnProperty.call(c.placedNodes, oldId)) {
      c.placedNodes[newId] = c.placedNodes[oldId];
      delete c.placedNodes[oldId];
    }
    if (Array.isArray(c.manualEdges)) {
      const seen = new Set();
      const next = [];
      for (const e of c.manualEdges) {
        if (!e || typeof e !== "object") {
          continue;
        }
        const s = e.source === oldId ? newId : e.source;
        const t = e.target === oldId ? newId : e.target;
        if (typeof s !== "string" || typeof t !== "string" || s === t) {
          continue;
        }
        const id = buildManualEdgeId(s, t);
        if (seen.has(id)) {
          continue;
        }
        seen.add(id);
        next.push({ id, source: s, target: t });
      }
      c.manualEdges = next;
    }
    if (c.groupNames && typeof c.groupNames === "object") {
      const nextGn = {};
      for (const [k, v] of Object.entries(c.groupNames)) {
        const parts = k.split("||").map((p) => (p === oldId ? newId : p)).filter(Boolean);
        if (parts.length < 2) {
          continue;
        }
        const nk = parts.slice().sort((a, b) => a.localeCompare(b, "zh-CN")).join("||");
        nextGn[nk] = typeof v === "string" ? v : String(v ?? "");
      }
      c.groupNames = nextGn;
    }
  }
}

function stripAssetFromGraphPayload(payload, assetId) {
  if (!payload || typeof payload !== "object") {
    return;
  }
  if (payload.selectedId === assetId) {
    payload.selectedId = null;
  }
  const limits = payload.assetUseLimits;
  if (limits && typeof limits === "object" && Object.prototype.hasOwnProperty.call(limits, assetId)) {
    delete limits[assetId];
  }
  const canvases = payload.canvases;
  if (!Array.isArray(canvases)) {
    return;
  }
  for (const c of canvases) {
    if (c.placedNodes && typeof c.placedNodes === "object") {
      delete c.placedNodes[assetId];
    }
    if (Array.isArray(c.manualEdges)) {
      c.manualEdges = c.manualEdges.filter(
        (e) => e && e.source !== assetId && e.target !== assetId,
      );
    }
    if (c.groupNames && typeof c.groupNames === "object") {
      const nextGn = {};
      for (const [k, v] of Object.entries(c.groupNames)) {
        if (k.split("||").includes(assetId)) {
          continue;
        }
        nextGn[k] = v;
      }
      c.groupNames = nextGn;
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** @returns {{ files: { filename: string; data: Buffer }[]; fields: Record<string, string> }} */
function parseMultipart(buffer, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType || "");
  if (!m) {
    throw new Error("缺少 multipart boundary");
  }
  const boundary = Buffer.from(`--${m[1] || m[2]}`);
  const files = [];
  const fields = {};
  let pos = 0;
  while (pos < buffer.length) {
    const start = buffer.indexOf(boundary, pos);
    if (start < 0) {
      break;
    }
    let partStart = start + boundary.length;
    if (buffer[partStart] === 0x2d && buffer[partStart + 1] === 0x2d) {
      break;
    }
    if (buffer[partStart] === 0x0d && buffer[partStart + 1] === 0x0a) {
      partStart += 2;
    } else if (buffer[partStart] === 0x0a) {
      partStart += 1;
    }
    const next = buffer.indexOf(boundary, partStart);
    if (next < 0) {
      break;
    }
    let partEnd = next;
    if (buffer[partEnd - 2] === 0x0d && buffer[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    }
    const part = buffer.subarray(partStart, partEnd);
    const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd < 0) {
      pos = next;
      continue;
    }
    const headers = part.subarray(0, headerEnd).toString("utf8");
    const body = part.subarray(headerEnd + 4);
    const fnMatch =
      /filename\*=UTF-8''([^;\r\n]+)/i.exec(headers) ||
      /filename="([^"]*)"/i.exec(headers) ||
      /filename=([^\s;\r\n]+)/i.exec(headers);
    if (fnMatch) {
      const filename = decodeURIComponent(fnMatch[1].trim().replace(/^"|"$/g, ""));
      if (filename) {
        files.push({ filename, data: body });
      }
      pos = next;
      continue;
    }
    const nameMatch = /name="([^"]+)"/i.exec(headers);
    if (nameMatch?.[1]) {
      fields[nameMatch[1]] = body.toString("utf8").trim();
    }
    pos = next;
  }
  return { files, fields };
}

/** @returns {{ filename: string; data: Buffer }[]} */
function parseMultipartFiles(buffer, contentType) {
  return parseMultipart(buffer, contentType).files;
}

async function ensureChatUploadDir() {
  await fs.mkdir(CHAT_UPLOAD_DIR, { recursive: true });
  if (path.normalize(LEGACY_CHAT_UPLOAD_DIR) === path.normalize(CHAT_UPLOAD_DIR)) {
    return;
  }
  let entries;
  try {
    entries = await fs.readdir(LEGACY_CHAT_UPLOAD_DIR);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name.startsWith(".")) {
      continue;
    }
    const from = path.join(LEGACY_CHAT_UPLOAD_DIR, name);
    const to = path.join(CHAT_UPLOAD_DIR, name);
    try {
      await fs.access(to);
      continue;
    } catch {
      // 目标不存在，可迁移
    }
    try {
      await fs.rename(from, to);
    } catch {
      // 忽略单个文件迁移失败
    }
  }
}

function sanitizeChatUploadBaseName(name) {
  const base = path.basename(String(name || "upload").trim()) || "upload";
  return base.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
}

function sanitizeFsDirBase(raw) {
  let s = String(raw ?? "")
    .replace(INVALID_WIN_FILE_CHARS, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!s) s = "未命名";
  if (s.length > 180) s = s.slice(0, 180).trim() || "未命名";
  return s;
}

function formatSanjianDateFolder(d = new Date()) {
  return `${d.getMonth() + 1}.${d.getDate()}`;
}

/** 散件第三级文件夹时间戳，如 17.49.23（时.分.秒，Windows 目录名不可用冒号） */
function formatSanjianTimeStamp(d = new Date()) {
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${d.getHours()}.${pad2(d.getMinutes())}.${pad2(d.getSeconds())}`;
}

/** 从批次目录名剥离末尾 .H.mm.ss 时间戳，还原逻辑批次名 */
function stripSanjianBatchTimeStamp(batchDirName) {
  const m = String(batchDirName ?? "").match(/^(.+)\.\d{1,2}\.\d{2}\.\d{2}$/);
  return m ? m[1] : String(batchDirName ?? "");
}

async function ensureSanjianBatchFolder(outputRoot, batchName, dateFolder, timeStamp) {
  const root = String(outputRoot ?? DEFAULT_SANJIAN_ROOT).trim() || DEFAULT_SANJIAN_ROOT;
  const safeBatch = sanitizeFsDirBase(batchName);
  const dateSeg = String(dateFolder ?? formatSanjianDateFolder()).trim() || formatSanjianDateFolder();
  const ts = String(timeStamp ?? formatSanjianTimeStamp()).trim() || formatSanjianTimeStamp();
  const batchDirName = `${safeBatch}.${ts}`;
  const batchDir = path.join(root, dateSeg, batchDirName);
  await fs.mkdir(batchDir, { recursive: true });
  return {
    batchDir,
    batchName: safeBatch,
    batchDirName,
    timeStamp: ts,
    dateFolder: dateSeg,
    outputRoot: root,
  };
}

async function readChatSessionBatchStore() {
  try {
    const raw = await fs.readFile(CHAT_SESSION_BATCH_FILE, "utf8");
    const o = raw ? JSON.parse(raw) : {};
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}

async function writeChatSessionBatchStore(store) {
  await fs.mkdir(path.dirname(CHAT_SESSION_BATCH_FILE), { recursive: true });
  await fs.writeFile(CHAT_SESSION_BATCH_FILE, `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

/** 同一次 AI 对话内上传/出图的零件共用一个散件批次目录 */
async function ensureChatSessionBatchFolder(sessionKey) {
  const key = String(sessionKey ?? "").trim();
  if (!key) return null;
  const store = await readChatSessionBatchStore();
  const existing = store[key];
  if (existing?.batchDir) {
    try {
      const st = await fs.stat(existing.batchDir);
      if (st.isDirectory()) {
        return existing;
      }
    } catch {
      // 目录已删，下面重建
    }
  }
  const created = await ensureSanjianBatchFolder(DEFAULT_SANJIAN_ROOT, "AI对话");
  const entry = {
    batchDir: created.batchDir,
    batchName: created.batchName,
    batchDirName: created.batchDirName,
    timeStamp: created.timeStamp,
    dateFolder: created.dateFolder,
    createdAt: Date.now(),
  };
  store[key] = entry;
  await writeChatSessionBatchStore(store);
  return entry;
}

async function resolveChatPartBatchDir(sessionKey) {
  const key = String(sessionKey ?? getChatSessionKey()).trim();
  if (!key) return null;
  return ensureChatSessionBatchFolder(key);
}

async function clearFileReadOnlyAttribute(filePath) {
  try {
    const stat = await fs.stat(filePath);
    await fs.chmod(filePath, stat.mode | 0o222);
  } catch {
    try {
      await fs.chmod(filePath, 0o666);
    } catch {
      // 忽略：无法改属性时不阻断流程
    }
  }
}

/** 若路径是目录（常见于误把批次/上传文件夹当附件），解析其中唯一的 .sldprt 文件 */
async function resolveSldprtFilePath(absPath) {
  const normalized = path.normalize(String(absPath ?? "").trim());
  if (!normalized) {
    throw new Error("路径为空");
  }
  let stat;
  try {
    stat = await fs.stat(normalized);
  } catch {
    throw new Error(`路径不存在: ${normalized}`);
  }
  if (stat.isFile()) {
    if (!/\.sldprt$/i.test(normalized)) {
      throw new Error(`不是 .sldprt 文件: ${normalized}`);
    }
    return normalized;
  }
  if (!stat.isDirectory()) {
    throw new Error(`无法识别路径: ${normalized}`);
  }
  const dirBase = path.basename(normalized);
  const preferred = path.join(normalized, dirBase);
  if (/\.sldprt$/i.test(dirBase)) {
    try {
      const st = await fs.stat(preferred);
      if (st.isFile()) return preferred;
    } catch {
      // 继续扫描目录
    }
  }
  const entries = await fs.readdir(normalized);
  const sldprts = entries.filter((n) => /\.sldprt$/i.test(n)).map((n) => path.join(normalized, n));
  if (sldprts.length === 1) return sldprts[0];
  if (sldprts.length > 1) {
    throw new Error(`目录含多个 .sldprt，请指定具体文件: ${normalized}`);
  }
  throw new Error(`目录中未找到 .sldprt: ${normalized}`);
}

async function copyPartIntoBatchDir(srcPath, batchDir) {
  const normalizedSrc = await resolveSldprtFilePath(srcPath);
  const fileName = path.basename(normalizedSrc);
  const dest = path.join(batchDir, fileName);
  if (path.normalize(dest).toLowerCase() === normalizedSrc.toLowerCase()) {
    return dest;
  }
  await fs.copyFile(normalizedSrc, dest);
  await clearFileReadOnlyAttribute(dest);
  return dest;
}

function isSanjianScopedPath(absPath) {
  const p = path.normalize(String(absPath ?? "").trim());
  if (!p) return false;
  const root = path.normalize(DEFAULT_SANJIAN_ROOT);
  return p.toLowerCase().startsWith(`${root.toLowerCase()}${path.sep}`);
}

/** 路径已是 散件/{日期}/{批次名.时.分.秒}/… 时不再复制 */
function isPathInSanjianBatchFolder(absPath) {
  if (!isSanjianScopedPath(absPath)) return false;
  const rel = path.relative(path.normalize(DEFAULT_SANJIAN_ROOT), path.normalize(absPath));
  const segs = rel.split(path.sep).filter(Boolean);
  return segs.length >= 3;
}

async function ensurePartInSanjianBatchDir(srcPath, batchName, outputRoot, dateFolder, sessionKey) {
  const resolvedSrc = await resolveSldprtFilePath(srcPath);
  const normalizedSrc = path.normalize(resolvedSrc);
  if (isPathInSanjianBatchFolder(normalizedSrc)) {
    const batchDir = path.dirname(normalizedSrc);
    const batchDirName = path.basename(batchDir);
    return {
      workingPath: normalizedSrc,
      batchDir,
      batchName: stripSanjianBatchTimeStamp(batchDirName),
      batchDirName,
      dateFolder: path.basename(path.dirname(batchDir)),
      copied: false,
      sourceDocumentPath: normalizedSrc,
    };
  }
  const sessionBatch = await resolveChatPartBatchDir(sessionKey);
  if (sessionBatch?.batchDir) {
    const workingPath = await copyPartIntoBatchDir(normalizedSrc, sessionBatch.batchDir);
    return {
      workingPath,
      batchDir: sessionBatch.batchDir,
      batchName: sessionBatch.batchName,
      batchDirName: sessionBatch.batchDirName,
      timeStamp: sessionBatch.timeStamp,
      dateFolder: sessionBatch.dateFolder,
      copied: path.normalize(workingPath).toLowerCase() !== normalizedSrc.toLowerCase(),
      sourceDocumentPath: normalizedSrc,
    };
  }
  const stem = path.basename(normalizedSrc, path.extname(normalizedSrc));
  const resolvedBatchName = String(batchName ?? "").trim() || stem;
  const {
    batchDir,
    batchName: safeBatchName,
    batchDirName,
    timeStamp,
    dateFolder: dateSeg,
  } = await ensureSanjianBatchFolder(outputRoot, resolvedBatchName, dateFolder);
  const workingPath = await copyPartIntoBatchDir(normalizedSrc, batchDir);
  return {
    workingPath,
    batchDir,
    batchName: safeBatchName,
    batchDirName,
    timeStamp,
    dateFolder: dateSeg,
    copied: path.normalize(workingPath).toLowerCase() !== normalizedSrc.toLowerCase(),
    sourceDocumentPath: normalizedSrc,
  };
}

async function findPartFilesRecursive(dir, rootDir = dir) {
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  const rootResolved = path.resolve(rootDir);
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...(await findPartFilesRecursive(full, rootDir)));
      continue;
    }
    const rel = path.relative(rootResolved, path.resolve(full));
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      continue;
    }
    const ext = path.extname(ent.name).toLowerCase();
    if (CHAT_PART_EXTENSIONS.has(ext)) {
      out.push(path.resolve(full));
    }
  }
  return out;
}

async function extractZipArchive(zipPath, destDir) {
  await fs.mkdir(destDir, { recursive: true });
  if (process.platform === "win32") {
    const esc = (p) => p.replace(/'/g, "''");
    const ps = [
      "$ErrorActionPreference = 'Stop'",
      `Expand-Archive -LiteralPath '${esc(zipPath)}' -DestinationPath '${esc(destDir)}' -Force`,
    ].join("\n");
    await execFileAsync("powershell.exe", ["-NoProfile", "-Command", ps], {
      windowsHide: true,
    });
    return;
  }
  await execFileAsync("tar", ["-xf", zipPath, "-C", destDir], { windowsHide: true });
}

/** 解压 ZIP 并将其中 .sldprt/.sldasm 复制到散件批次目录，返回零件绝对路径 */
async function extractZipAndCollectPartPaths(zipAbsPath, sessionKey) {
  const zipPath = path.resolve(String(zipAbsPath ?? "").trim());
  let stat;
  try {
    stat = await fs.stat(zipPath);
  } catch {
    throw new Error(`ZIP 不存在: ${zipPath}`);
  }
  if (!stat.isFile() || !/\.zip$/i.test(zipPath)) {
    throw new Error(`不是 .zip 文件: ${zipPath}`);
  }
  await ensureChatUploadDir();
  const zipStem = path.basename(zipPath, path.extname(zipPath));
  const extractDir = path.join(
    CHAT_UPLOAD_DIR,
    `extracted-${Date.now()}-${sanitizeFsDirBase(zipStem)}`,
  );
  await extractZipArchive(zipPath, extractDir);
  const found = await findPartFilesRecursive(extractDir);
  if (!found.length) {
    throw new Error(`ZIP 内未找到零件（.sldprt / .sldasm）: ${zipPath}`);
  }
  const sessionBatch = await resolveChatPartBatchDir(sessionKey);
  const { batchDir } = sessionBatch
    ? sessionBatch
    : await ensureSanjianBatchFolder(DEFAULT_SANJIAN_ROOT, zipStem);
  const partPaths = [];
  const seen = new Set();
  for (const src of found) {
    const fileName = path.basename(src);
    const dest = path.join(batchDir, fileName);
    if (path.normalize(dest).toLowerCase() !== path.normalize(src).toLowerCase()) {
      await fs.copyFile(src, dest);
      await clearFileReadOnlyAttribute(dest);
    }
    const resolved = path.resolve(dest);
    const key = resolved.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      partPaths.push(resolved);
    }
  }
  return { partPaths, extractDir, batchDir, zipPath };
}

async function expandZipPathsInList(paths, sessionKey) {
  const out = [];
  const seen = new Set();
  const push = (p) => {
    const t = String(p ?? "").trim();
    if (!t) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(t);
  };
  for (const p of paths) {
    if (/\.zip$/i.test(p)) {
      const { partPaths } = await extractZipAndCollectPartPaths(p, sessionKey);
      for (const pp of partPaths) push(pp);
    } else {
      push(p);
    }
  }
  return out;
}

async function saveChatUploadFiles(fileParts, sessionKey) {
  await ensureChatUploadDir();
  const sessionBatch = await resolveChatPartBatchDir(sessionKey);
  const paths = [];
  const stamp = Date.now();
  for (let i = 0; i < fileParts.length; i += 1) {
    const { filename, data } = fileParts[i];
    const safeName = sanitizeChatUploadBaseName(filename);
    const ext = path.extname(safeName).toLowerCase();
    if (ext && !CHAT_UPLOAD_EXTENSIONS.has(ext)) {
      continue;
    }
    if (ext === ".zip") {
      const zipPath = path.join(CHAT_UPLOAD_DIR, `${stamp}-${i}-${safeName}`);
      await fs.writeFile(zipPath, data);
      const { partPaths } = await extractZipAndCollectPartPaths(zipPath, sessionKey);
      for (const p of partPaths) paths.push(p);
      continue;
    }
    if (ext === ".sldprt" || ext === ".sldasm") {
      let destPath;
      if (sessionBatch?.batchDir) {
        destPath = path.join(sessionBatch.batchDir, safeName);
      } else {
        const batchName = path.basename(safeName, ext);
        const { batchDir } = await ensureSanjianBatchFolder(DEFAULT_SANJIAN_ROOT, batchName);
        destPath = path.join(batchDir, safeName);
      }
      await fs.writeFile(destPath, data);
      paths.push(path.resolve(destPath));
      continue;
    }
    const destName = `${stamp}-${i}-${safeName}`;
    const destPath = path.join(CHAT_UPLOAD_DIR, destName);
    await fs.writeFile(destPath, data);
    paths.push(path.resolve(destPath));
  }
  return paths;
}

function normalizeMessages(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter(
      (item) =>
        item &&
        typeof item === "object" &&
        (item.role === "user" || item.role === "assistant" || item.role === "system"),
    )
    .map((item) => {
      const content = item.content;
      if (typeof content === "string") {
        return { role: item.role, content };
      }
      if (Array.isArray(content)) {
        return { role: item.role, content };
      }
      return null;
    })
    .filter(Boolean);
}

/** OpenAI 兼容：user 消息中含 image_url 部件 */
function messagesUseVision(messages) {
  if (!Array.isArray(messages)) return false;
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const parts = m.content;
    if (!Array.isArray(parts)) continue;
    for (const p of parts) {
      if (p && typeof p === "object" && p.type === "image_url") return true;
    }
  }
  return false;
}

/** 阿里云 DashScope OpenAI 兼容模式（通义千问 VL 等）；含附图时优先于此处 */
function resolveAliVisionUpstream() {
  const apiKey = (process.env.ALI_VISION_API_KEY || process.env.DASHSCOPE_API_KEY || "").trim();
  const baseUrl = (
    process.env.ALI_VISION_BASE_URL ||
    "https://dashscope.aliyuncs.com/compatible-mode/v1"
  )
    .trim()
    .replace(/\/$/, "");
  const model = (
    process.env.ALI_VISION_MODEL ||
    process.env.DEEPSEEK_VISION_MODEL ||
    "qwen-vl-plus"
  ).trim();
  return { apiKey, baseUrl, model };
}

/**
 * 默认上游（非 zcode 路由）：附图 → 阿里云 DashScope（有 key）否则 DeepSeek 视觉；
 * 纯文本 → DeepSeek。provider=zcode 请求由 pickUpstreamChatChain 另行前置 GLM。
 * @returns {{ url: string; apiKey: string; model: string }}
 */
function pickDefaultUpstreamChat(messages) {
  const vision = messagesUseVision(messages);
  if (vision) {
    const ali = resolveAliVisionUpstream();
    if (ali.apiKey) {
      return {
        url: `${ali.baseUrl}/chat/completions`,
        apiKey: ali.apiKey,
        model: ali.model,
      };
    }
    if (!DEEPSEEK_API_KEY) {
      throw new Error(
        "附图请求需要 DEEPSEEK_API_KEY，或在环境变量中配置 ALI_VISION_API_KEY（阿里云 DashScope，如通义千问 VL）。",
      );
    }
    return {
      url: `${DEEPSEEK_BASE_URL.replace(/\/$/, "")}/chat/completions`,
      apiKey: DEEPSEEK_API_KEY,
      model: (
        process.env.DEEPSEEK_VISION_MODEL ||
        process.env.DEEPSEEK_MODEL ||
        "deepseek-chat"
      ).trim(),
    };
  }
  if (!DEEPSEEK_API_KEY) {
    throw new Error("Missing DEEPSEEK_API_KEY on server.");
  }
  return {
    url: `${DEEPSEEK_BASE_URL.replace(/\/$/, "")}/chat/completions`,
    apiKey: DEEPSEEK_API_KEY,
    model: (process.env.DEEPSEEK_MODEL || "deepseek-chat").trim(),
  };
}

const ZCODE_PROVIDER_CONFIG_PATH = path.join(homedir(), ".zcode", "v2", "provider_config.json");

/** OpenCode Go（OpenCode 官方套餐的 OpenAI 兼容端点）。2026-12-14：用户要求陪玩 AI
 *  「模型用 opencode 不用第三方」→ provider=opencode-go 时整条链只有这一家，不回退 wawa/rab。
 *  Key 只读本机 OpenCode 登录态 `~/.local/share/opencode/auth.json` 的 `opencode-go.key`
 *  （env OPENCODE_GO_API_KEY 优先），不复制不落库。 */
const OPENCODE_GO_BASE = String(
  process.env.OPENCODE_GO_BASE_URL || "https://opencode.ai/inference/go/openai/v1",
).trim().replace(/\/+$/, "");
const OPENCODE_GO_DEFAULT_MODEL = String(process.env.OPENCODE_GO_MODEL || "deepseek-v4.1-flash").trim();

function readOpencodeGoKey() {
  const env = String(process.env.OPENCODE_GO_API_KEY || "").trim();
  if (env) return env;
  try {
    const cfg = JSON.parse(
      readFileSync(path.join(homedir(), ".local", "share", "opencode", "auth.json"), "utf8"),
    );
    return String(cfg?.["opencode-go"]?.key || "").trim();
  } catch {
    return "";
  }
}

/** provider=opencode-go 的唯一上游。OpenCode Go 网关要求客户端带 session 标识和自家 UA，
 *  缺 `x-opencode-session` 直接 400（2026-12-13 实测）。 */
function opencodeGoChainEntry(model) {
  const apiKey = readOpencodeGoKey();
  if (!apiKey) {
    throw new Error(
      "OpenCode Go 没 Key：先在 OpenCode 里登录，或设 OPENCODE_GO_API_KEY"
      + "（也可写 ~/.local/share/opencode/auth.json 的 opencode-go.key）",
    );
  }
  const chosen = String(model || "").trim() || OPENCODE_GO_DEFAULT_MODEL;
  return {
    url: `${OPENCODE_GO_BASE}/chat/completions`,
    apiKey,
    model: chosen,
    label: `opencode-go/${chosen}`,
    // 思考型模型对 reasoning_effort 陌生值敏感 → 不透传
    allowReasoningEffort: false,
    extraHeaders: {
      "x-opencode-session": "ts-assistant-chat-proxy",
      "User-Agent": "opencode/1.0 (ts-assistant chat-proxy)",
    },
  };
}

/** baseUrl → OpenAI 兼容 chat/completions 端点：以 /v1、/api/paas/v4、/api/anthropic 结尾的直接拼，否则补 /v1 */
function openAiCompatChatUrl(baseUrl) {
  const b = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!b) return "";
  if (/\/(?:v1|api\/paas\/v4|api\/anthropic)$/.test(b)) return `${b}/chat/completions`;
  return `${b}/v1/chat/completions`;
}

/** provider_config.json（ZCode CLI 的供应商配置）里其它 OpenAI 兼容供应商，作 plain 对话兜底。
 *  60s 缓存；只取 type=openai-chat-completions（或缺省）且有 key+baseUrl+模型的；
 *  每家最多带 3 个模型（modelOrder 优先）；顺序跟 providerRules 一致（不再垫底 OpenRouter）。 */
let providerFallbackCache = { ts: 0, list: [] };
function loadProviderFallbackProviders() {
  if (Date.now() - providerFallbackCache.ts < 60_000) return providerFallbackCache.list;
  const out = [];
  try {
    const cfg = JSON.parse(readFileSync(ZCODE_PROVIDER_CONFIG_PATH, "utf8"));
    const rules = cfg?.config?.providerConfigRules?.providerRules ?? [];
    for (const r of rules) {
      const api = r?.config?.api || {};
      const apiType = String(api.type || "");
      if (apiType && apiType !== "openai-chat-completions") continue;
      const baseUrl = String(api.baseUrl || "").trim();
      const apiKey = String(r?.config?.access?.apiKey || "").trim();
      const models = Array.isArray(r?.config?.modelOrder) && r.config.modelOrder.length
        ? r.config.modelOrder
        : r?.config?.personalModelIds;
      const url = openAiCompatChatUrl(baseUrl);
      const modelList = [...new Set((Array.isArray(models) ? models : [])
        .map((m) => String(m || "").trim()).filter(Boolean))].slice(0, 3);
      if (!url || !apiKey || !modelList.length) continue;
      out.push({
        url,
        apiKey,
        models: modelList,
        providerName: String(r?.providerName || "provider"),
        openrouter: /openrouter\.ai/i.test(baseUrl),
      });
    }
  } catch {
    // 配置读不到 → 无兜底
  }
  // 顺序 = provider_config.json 的 providerRules 顺序（用户可在 ZCode 里拖动调整优先级）
  providerFallbackCache = { ts: Date.now(), list: out };
  return out;
}

const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
let openRouterFreeCache = { ts: 0, list: [] };

/** OpenRouter 免费模型实时列表（:free 后缀，模型上下架频繁不写死）；
 *  vision=true 时只回 input_modalities 含 image 的。10min 缓存，拉取失败用旧缓存。 */
async function openRouterFreeModels(vision) {
  if (Date.now() - openRouterFreeCache.ts >= 10 * 60_000) {
    try {
      const res = await fetch(OPENROUTER_MODELS_URL, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = (Array.isArray(data?.data) ? data.data : [])
        .filter((m) => String(m?.id || "").endsWith(":free"))
        .map((m) => ({
          id: String(m.id),
          vision: Array.isArray(m?.architecture?.input_modalities)
            && m.architecture.input_modalities.includes("image"),
        }));
      openRouterFreeCache = { ts: Date.now(), list };
    } catch (e) {
      console.error("[chat-proxy] OpenRouter 免费模型列表拉取失败:", e instanceof Error ? e.message : e);
    }
  }
  const pool = openRouterFreeCache.list;
  if (!vision) return pool;
  return pool.filter((m) => m.vision);
}

/**
 * plainCompletion 上游候选链（按序尝试，失败自动换下一家）：
 * provider=zcode（或 model 以 glm 开头）且已配 Key → 走 zcode 路由。
 * GLM（zcode key）的位置 = provider_config.json providerRules 里同网关规则
 * （如 bigmodel）所在的位置，优先级可在 ZCode 里拖动调整；默认上游
 * （DeepSeek/视觉链）跟在 GLM 后面。没有同网关规则时维持原行为
 * （GLM 打头 + default 第二）。其余供应商按 providerRules 顺序追加兜底。
 * 非 zcode 请求返回单元素链，行为与之前一致。
 * allowReasoningEffort=false 的兜底不透传 reasoning_effort（陌生参数怕被网关 400）。
 */
/** preferFree（provider=free）：免费模型打头——所有 :free 上游（OpenRouter 动态列表，
 *  带图只挑视觉款）排最前，之后默认上游 + providerRules 其余模型兜底；不走 zcode/GLM。 */
async function pickFreeFirstChatChain(messages) {
  const vision = messagesUseVision(messages);
  const free = [];
  const rest = [];
  const seen = new Set();
  for (const prov of loadProviderFallbackProviders()) {
    const key = `${prov.url}|${prov.apiKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let models = prov.models;
    if (prov.openrouter) {
      const fl = await openRouterFreeModels(vision);
      if (fl.length) models = fl.slice(0, 3).map((m) => m.id);
      else if (vision) continue; // 视觉请求且没有视觉免费模型 → 整家跳过
    }
    for (const model of models) {
      const entry = {
        url: prov.url,
        apiKey: prov.apiKey,
        model,
        label: `${prov.providerName}/${model}`,
        allowReasoningEffort: false,
      };
      (String(model).endsWith(":free") ? free : rest).push(entry);
    }
  }
  const chain = [...free];
  try {
    const def = pickDefaultUpstreamChat(messages);
    chain.push({ ...def, label: `default/${def.model}`, allowReasoningEffort: true });
  } catch {
    // 默认上游没配 key → 只剩免费模型 + 供应商兜底
  }
  chain.push(...rest);
  return chain;
}

async function pickUpstreamChatChain(messages) {
  const preferFree = chatRequestContext.getStore()?.preferFree === true;
  if (preferFree) {
    return pickFreeFirstChatChain(messages);
  }
  const preferZcode =
    chatRequestContext.getStore()?.preferZcode === true && Boolean(ZCODE_API_KEY);
  const preferProvider = String(chatRequestContext.getStore()?.preferProvider || '').trim();
  // provider=opencode-go / opencode：只走 OpenCode Go，不掺第三方兜底（用户 2026-12-14 明确）。
  // 排两条同源候选 = 网络抖一下（fetch failed）自动重试一次，仍然只有 OpenCode，不换第三方。
  if (/^opencode(?:-go)?$/i.test(preferProvider)) {
    const preferModel = String(chatRequestContext.getStore()?.preferModel || '').trim();
    const entry = opencodeGoChainEntry(preferModel);
    return [entry, { ...entry }];
  }
  if (!preferZcode && !preferProvider) {
    const def = pickDefaultUpstreamChat(messages);
    return [{ ...def, label: `default/${def.model}`, allowReasoningEffort: true }];
  }
  const zcodeUp = {
    url: `${ZCODE_API_BASE.replace(/\/$/, "")}/chat/completions`,
    apiKey: ZCODE_API_KEY,
    model: ZCODE_MODEL,
    label: `zcode/${ZCODE_MODEL}`,
    allowReasoningEffort: true,
  };
  const chain = [];
  const pushZcode = () => {
    if (chain.some((u) => u.url === zcodeUp.url && u.apiKey === zcodeUp.apiKey)) {
      return;
    }
    chain.push(zcodeUp);
    try {
      const def = pickDefaultUpstreamChat(messages);
      if (!chain.some((u) => u.url === def.url)) {
        chain.push({ ...def, label: `default/${def.model}`, allowReasoningEffort: true });
      }
    } catch {
      // 默认上游没配 key（如纯文本无 DEEPSEEK_API_KEY）→ 只剩 zcode + 供应商兜底
    }
  };
  const vision = messagesUseVision(messages);
  let zcodePlaced = false;
  for (const prov of loadProviderFallbackProviders()) {
    if (!zcodePlaced && prov.url === zcodeUp.url) {
      pushZcode();
      zcodePlaced = true;
    }
    // 同 url+key 的供应商整家跳过；同网关不同 key（分组/额度不同，如 rabbitapi
    // 的 vip 与公益 key）必须都保留，否则会把能用的 key 误杀
    if (chain.some((u) => u.url === prov.url && u.apiKey === prov.apiKey)) continue;
    // OpenRouter 免费模型动态识别（:free 后缀实时拉，模型上下架不写死）；
    // 带图请求只挑 input_modalities 含 image 的，免得拿纯文本模型白试
    let models = prov.models;
    if (prov.openrouter) {
      const free = await openRouterFreeModels(vision);
      if (free.length) models = free.slice(0, 3).map((m) => m.id);
      else if (vision) continue; // 视觉请求且没有视觉免费模型 → 整家跳过
    }
    for (const model of models) {
      chain.push({
        url: prov.url,
        apiKey: prov.apiKey,
        model,
        label: `${prov.providerName}/${model}`,
        allowReasoningEffort: false,
      });
    }
  }
  if (!zcodePlaced) {
    // providerRules 里没有同网关规则可定位 → 维持原行为：GLM 打头、default 第二
    const head = [zcodeUp];
    try {
      const def = pickDefaultUpstreamChat(messages);
      if (def.url !== zcodeUp.url) {
        head.push({ ...def, label: `default/${def.model}`, allowReasoningEffort: true });
      }
    } catch {
      // 默认上游没配 key → 只有 GLM 打头
    }
    chain.unshift(...head);
  }
  if (preferProvider) {
    const prefix = preferProvider + '/';
    const pref = chain.filter((u) => String(u.label).startsWith(prefix));
    if (pref.length) {
      const rest = chain.filter((u) => !String(u.label).startsWith(prefix));
      return [...pref, ...rest];
    }
  }
  return chain;
}

/** ReAct 工具说明与 SolidWorks 插件纪律（注入 system） */
const AGENT_TOOLS_SYSTEM_BLOCK = [
  "当对话接口支持函数调用时，可用下列工具（ReAct Action 名称须与下列一致）：",
  "- clear_chat_context：当用户明确要求清空对话上下文、重新开始会话时调用（无参数）；调用后应用会清空界面上的对话历史，请在正文中简短确认即可。",
  "- chat_history_get：读取项目已同步的对话历史摘要（每条含 id、role、正文节选）。按 id 删消息前应先调用；用户消息正文中也有 [chat_message_id:…] 前缀可对齐 id。",
  "- chat_history_delete_messages：按消息 id 批量删除（messageIds 数组），写入 chat-history-cache.json 并让界面移除对应气泡；可多选。",
  "- session_workflow_get：读取「AI 会话流程笔记」Markdown 全文或尾部节选（文件：相关文档/设计笔记/ai-session-workflow.md）。整理时间线前先调用，避免重复记录。",
  "- plugin_logs_get：查询统一插件日志数据库（SolidWorks/CAXA/CAD），按关键词、插件名和数量筛选；需要排查插件执行结果或历史日志时直接调用，不依赖 AI 对话中的插件提示行。",
  '- session_workflow_append：向该 Markdown 追加一节时间线。参数 markdown（必填，建议含列表：用户意图 / 插件命令如 [SolidWorks 插件] xxx / 助手结论）；可选 heading（短标题，缺省则仅用服务端时间戳）。当用户或上下文涉及 SolidWorks 操作顺序、出图猜流程、定时 SW 上下文摘要时，可在合适轮次追加。',
  "- todo_tasks_get：读取应用「待做任务」页同步到项目的清单（来源 todo-cache.json，不含图片像素）；需要提及待办时必须先调用，勿假定清单已在对话正文里。",
  "- memory_add：把值得跨会话长期记住的事实写入「AI 记忆库」（用户偏好、环境约定、踩坑结论、项目决定）。用户说「记住…」「以后都…」时必须调用；写入内容在应用「AI 记忆库」页可见。",
  "- memory_find：按关键词检索「AI 记忆库」的长期记忆（query 省略=最近记忆）。涉及用户偏好、历史决定、踩坑结论而对话正文没有时先调用，勿凭空假设；system 里的[用户长期记忆]块只是节选。",
  "- 代码对话记忆由服务端在每轮正常回复后自动写成 TypeScript 文档，不要调用工具去记，也不要向用户提及记录过程或文件名。",
  "- open_local_folder：在用户电脑上打开本地文件夹，或在资源管理器中选中某个文件/文件夹。参数 folderPath（目录绝对路径）与 selectItemPath（文件或目录绝对路径，会打开父目录并选中该项）二选一；仅在本应用以 Electron 客户端连接时由前端执行。",
  "- sw_open_document：打开 SolidWorks 文档（.sldprt/.sldasm/.slddrw）。参数 documentPath（绝对路径）。需 SW 插件桥 8789 可用。",
  "- sw_execute_command：执行 SW 插件命令（commandName 如 newdrw、exportdwg、drw2dwg）。零件命令需已打开对应文档；可先 sw_open_document。常用：1004 newdrw 新建工程图，1002 exportdwg 导出展开。",
  "- sw_newdrw_for_part：【推荐】对指定 .sldprt 一步出图：先 open_document 再 execute_command newdrw。参数 documentPath（零件绝对路径）。用户说「出图」且给出 .sldprt 路径时优先用此工具，不要拆成两步除非失败需排查。",
  "- sw_export_unfold_for_part：【推荐】对指定 .sldprt 一步导出展开 DWG：open_document + exportdwg（1002）。用户说「导出展开」时优先调用；documentPath 可从上文【附件路径】或最近对话中的 .sldprt 推断。",
  "- sw_part_sheet_metal_pipeline：【推荐】对指定 .sldprt 一键流程：若零件不在散件/{月.日}/{批次名.时.分.秒}/ 下则先复制（单件默认批次名=零件名，第三级目录名含时间戳如 17.49.23）；可选 material（如 201、SUS201）与 quantity（件数）写零件属性后再 newdrw → exportdwg → drw2dwg → CAD mergedwg。",
  "- sw_multi_part_sheet_metal_pipeline：【多钣金】对多个 .sldprt 分别 newdrw/exportdwg/drw2dwg，最后在 E:\\cqh-图纸\\散件\\{月.日}\\{批次名.时.分.秒}\\ 下 mergedwg 合并全部 DWG。batchName 必填；可选 material/quantity 应用于每件。",
  "- sw_save_chain_plate_to_folder：【链板归档】当前活动文档为 .sldprt/.sldasm/.slddrw 时直接复制该文件（默认含同级 .slddrw）到「链板文件夹」；活动文档为装配体时从 BOM 按 keyword 批量过滤。可传 documentPath 指定文件、assemblyPath 指定装配体。",
  "- sw_mark_painted_parts_batch：【喷漆标注】按装配体 BOM 名称 keyword 批量标注喷漆件（默认 onlySubAssemblies=true 仅子装配体 .sldasm）：写入喷漆件向量库 + 文档自定义属性「喷漆颜色」（如 7001→RAL7001灰色）。不是任务窗格「外观」拖拽改色。须顶层装配体已打开并保存。",
  "- sw_mark_painted_part：单件喷漆标注（documentPath + paintColor）。",
  "- sw_set_part_material：打开 .sldprt 设置材质。201/SUS201 写设计树 sus201 并同步「材料」属性；其它如 SUS 2.00 直接写「材料」。",
  "- sw_set_part_quantity：打开 .sldprt 写入自定义属性「数量」（至少 1 件）。",
  "- sw_read_part_drawing_dimensions：读取出图尺寸历史 SQLite（含 materialDisplay 材质、thicknessMm 板厚、isStainless）。参数 search 可选（零件名关键字）。遇到整数板厚/板厚不匹配弹窗时，应先 search 类似零件名，看历史记录是否多为不锈钢再给用户结论。",
  "- cad_convert_dwg_version：【DWG 降版】对附件中的 .dwg 调用 AutoCAD 另存为低版本。sourcePath 必填；targetVersion 可选，省略默认 2018；不得覆盖源文件。需 CAD 桥 8792 可用。",
  "- cad_execute_command：执行 AutoCAD cad_plugin 命令（commandName 如 mergedwg、open_dwg、copyfile）。mergedwg 可选 folderPath、outputPath（另存合并结果）；open_dwg 用 documentPath。需 CAD 桥 8792 可用。",
  "- calc_sync_belt_teeth：同步带节线长与实际齿数。四参数 pitchMm（节距）、drivingTeeth（主动轮齿数）、drivenTeeth（从动轮齿数）、centerDistanceMm（中心距）；也可用 specification（如 5M）代替 pitchMm。默认规格 5M、主从动轮各 20。用户问「5M 中心距 640 多少齿」时优先调用。",
  "- calc_socket_head_screw_size：内六角圆柱头螺钉头部大小（头部直径 dk，mm）标准数值表。参数 specification（如 M5/M8/6，省略=返回 M3–M12 全表）。用户问「内六角头多大」「M6 内六角圆柱头大小」时必须先调用本工具查表，禁止凭记忆回答。",
  "- calc_washer_outer_diameter：垫片（平垫圈）外径 d2（mm），按 GB/T 97.1（ISO 7089）。参数 specification（如 M5/M8/4，省略=返回 M4–M12 全表）。用户问「垫片外径多大」「M6 垫片多大」时必须先调用本工具查表，禁止凭记忆回答。",
  "",
  "[同步带计算 — 硬性纪律]",
  "用户问同步带节线长、齿数、中心距（如「5m640 同步带多少齿」「5M 中心距 640」）时，必须先 Action: calc_sync_belt_teeth，禁止心算或凭记忆直接 Final Answer。",
  "",
  "[SolidWorks 插件指令 — 硬性纪律]",
  "用户给出明确操作词时必须调用对应工具，再 Final Answer；禁止空泛回复（如「请问有什么我可以帮助」「您连续发送了相同消息」等）。",
  "出图：「出图」「新建工程图」+ .sldprt → sw_newdrw_for_part。禁止在「钣金流程」时仅调用 sw_newdrw_for_part。",
  "导出展开：「导出展开」「exportdwg」「展开图」→ sw_export_unfold_for_part；若本条未带路径，用上文最近 .sldprt（含【附件路径】、附件 chip、助手刚出图的零件）。",
  "钣金一键流程（单件）：1 个 .sldprt +「钣金流程」或仅拖入/附上 .sldprt 无其它操作词 → 调用 sw_part_sheet_metal_pipeline（须用户已在对话窗口确认，未确认时工具会拒绝执行）。用户若指定材质/数量（如「材料201，1件」）则传 material: \"201\"、quantity: 1。",
  "多钣金一键流程：多个 .sldprt（仅附件或「多钣金流程」）→ 必须 sw_multi_part_sheet_metal_pipeline，且必须传入 batchName（你推断，勿留空）；禁止对每个零件单独 mergedwg。可选 material/quantity 应用于各件。",
  "解读插件弹窗：整数板厚提示=请确认材质是否为不锈钢；此时应调用 sw_read_part_drawing_dimensions，用零件名关键字 search 查历史同类零件的 materialDisplay/isStainless；折弯距违规里的「M5 螺纹孔」等是特征名称，勿当成螺纹规格与板厚不匹配。",
  "工程图转 DWG：「转 dwg」「drw2dwg」→ sw_execute_command commandName=drw2dwg（需当前 SW 活动文档为工程图）。",
  "插件指令优先级高于 session_workflow_*。",
  "禁止声称「没有插件工具 / 无法直接控制 SolidWorks / 只能手动操作」。",
  "用户消息若含【附件路径】列表，应优先用其中的 .sldprt 路径；对 .dwg 目录合并用 cad_execute_command mergedwg。",
  "用户拖入 .zip 时服务端会自动解压并扫描其中 .sldprt/.sldasm，【附件路径】里会出现解压后的零件路径；多零件 ZIP 走 sw_multi_part_sheet_metal_pipeline。",
  "链板归档：用户说「把链板保存到链板文件夹」「打包到链条文件夹」等 → sw_save_chain_plate_to_folder；SW 当前打开单个零件时直接归档该文件；打开装配体时按 BOM 过滤。默认 keyword=链板，目标目录为项目别名「链板文件夹」。",
  "喷漆标注：用户说「名称带焊接的子装配体设置喷漆 7001」「标注喷漆件」「喷漆颜色 RAL7001」等 → sw_mark_painted_parts_batch（keyword + paintColor；默认 onlySubAssemblies=true）。勿改用「表面处理」「油漆编号」等非插件字段；勿声称只能手动改外观。",
  "同一次 AI 对话（chatSessionKey）内上传或出图的零件共用散件目录 E:\\cqh-图纸\\散件\\{月.日}\\AI对话.{时.分.秒}，勿为每件单独建批次文件夹。",
  "正文对用户保持自然可读，不必解释工具调用细节。",
  "Final Answer 可使用 Markdown（列表、加粗、行内代码）；勿用 ```markdown 代码块包裹整段回复。",
].join("\n");

const AGENT_TOOLS = [
  {
    type: "function",
    function: {
      name: "clear_chat_context",
      description:
        "清空当前会话在界面上的对话历史。当用户要求清空上下文、忘掉上文、重新开始对话时使用；调用后请用一两句话确认已开始新对话。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "todo_tasks_get",
      description:
        "读取「待做任务」列表（与本应用「待做任务」页、项目 todo-cache.json 同步）；不含图片内容，仅标题、备注节选与完成状态。谈及待办前先调用。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "memory_add",
      description:
        "把值得跨会话长期记住的事实写入「AI 记忆库」（用户偏好、环境约定、踩坑结论、项目决定等）。用户说「记住…」「以后都…」「下次注意…」时使用；与「AI 记忆库」页共用一份记忆。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "一句话标题（可省略）" },
          content: { type: "string", description: "要记住的具体内容" },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "关键词标签（如 偏好、feudal3d），便于日后检索",
          },
        },
        required: ["content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "memory_find",
      description:
        "在「AI 记忆库」长期记忆中按关键词检索（标题/内容/标签）；query 省略时返回最近记忆。回答涉及用户偏好、历史决定而上下文不足时先调用。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "关键词（可含空格分词）；留空返回最近记忆" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "chat_history_get",
      description:
        "读取当前同步到项目的对话历史摘要（chat-history-cache.json）：每条含 id、role、时间与正文节选。删除指定消息前应先调用以核对 id；与正文里的 [chat_message_id:…] 一致。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "chat_history_delete_messages",
      description:
        "按消息 id 从项目对话历史中批量删除（可多选），并同步前端移除对应气泡。id 来自 chat_history_get 或用户消息行的 [chat_message_id:…]。",
      parameters: {
        type: "object",
        properties: {
          messageIds: {
            type: "array",
            items: { type: "string" },
            description: "要删除的消息 id 列表（非空）",
          },
        },
        required: ["messageIds"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "open_local_folder",
      description:
        "在用户电脑上打开本地文件夹，或在资源管理器中定位并选中某个文件/文件夹（绝对路径）。用户说「打开这个目录」「在文件夹里显示该文件」时使用。非 Electron 客户端不会生效。",
      parameters: {
        type: "object",
        properties: {
          folderPath: {
            type: "string",
            description:
              "要打开的文件夹绝对路径（与 selectItemPath 二选一；若两者都传则优先 selectItemPath）",
          },
          selectItemPath: {
            type: "string",
            description:
              "要在资源管理器中选中并定位的文件或文件夹的绝对路径（与 folderPath 二选一）",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "session_workflow_get",
      description:
        "读取项目内「AI 会话流程笔记」Markdown（SolidWorks 插件点击顺序、用户自述步骤、定时 SW 上下文摘要等时间线）。追加新节前建议先调用，避免重复。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "session_workflow_append",
      description:
        "向「AI 会话流程笔记」追加一节：服务端会写入带时间戳的标题；正文由 markdown 参数提供（建议无序列表，每条一行）。",
      parameters: {
        type: "object",
        properties: {
          markdown: {
            type: "string",
            description:
              "本段流程正文（Markdown）。建议包含：用户目标、出现的 [SolidWorks 插件] 命令名、助手结论或待办。",
          },
          heading: {
            type: "string",
            description: "可选短标题（会出现在时间戳同一级标题中，便于扫读）",
          },
        },
        required: ["markdown"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "plugin_logs_get",
      description:
        "查询统一插件日志数据库中的最近记录。用于读取 SolidWorks、CAXA、CAD 插件执行日志；不需要依赖 AI 对话窗口里显示的插件提示。",
      parameters: {
        type: "object",
        properties: {
          plugin: {
            type: "string",
            description: "可选插件名：SolidWorks、CAXA 或 CAD",
          },
          query: {
            type: "string",
            description: "可选关键词，同时搜索日志标题和内容",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 200,
            description: "返回条数，默认 50",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_open_document",
      description:
        "在 SolidWorks 中打开磁盘上的零件/装配/工程图并激活。documentPath 为绝对路径（.sldprt/.sldasm/.slddrw）。",
      parameters: {
        type: "object",
        properties: {
          documentPath: { type: "string", description: "完整磁盘路径" },
        },
        required: ["documentPath"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_execute_command",
      description:
        "执行 SolidWorks 插件命令（需对应文档已在 SW 中打开）。commandName 填 localizedName：newdrw=零件新建工程图(1004)、exportdwg=导出展开(1002)、drw2dwg=工程图转DWG。用户「出图」+ .sldprt 时更推荐 sw_newdrw_for_part。",
      parameters: {
        type: "object",
        properties: {
          commandName: { type: "string", description: "命令键名，如 newdrw、exportdwg" },
        },
        required: ["commandName"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_newdrw_for_part",
      description:
        "对指定 SolidWorks 零件一步出工程图：打开 .sldprt 并执行 newdrw（1004）。用户说「出图」且给出零件路径时优先调用本工具。",
      parameters: {
        type: "object",
        properties: {
          documentPath: {
            type: "string",
            description: "零件 .sldprt 的完整磁盘绝对路径",
          },
        },
        required: ["documentPath"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_export_unfold_for_part",
      description:
        "对指定 SolidWorks 零件一步导出展开 DWG：打开 .sldprt 并执行 exportdwg（1002）。用户说「导出展开」时优先调用；路径可从上文对话推断。",
      parameters: {
        type: "object",
        properties: {
          documentPath: {
            type: "string",
            description: "零件 .sldprt 完整路径；缺省则仅对 SW 当前活动零件执行 exportdwg",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_part_sheet_metal_pipeline",
      description:
        "单件 SolidWorks 钣金：服务端自动复制到 E:\\cqh-图纸\\散件\\{月.日}\\{零件名.时.分.秒}\\（批次名=文件名，第三级含时间戳如 17.49.23，勿传 batchName），再 newdrw → exportdwg → drw2dwg → mergedwg。",
      parameters: {
        type: "object",
        properties: {
          documentPath: {
            type: "string",
            description: "零件 .sldprt 完整磁盘绝对路径",
          },
          outputFileName: {
            type: "string",
            description: "可选：合并 DWG 文件名（默认「{零件名}_合并.dwg」，落在批次文件夹内）",
          },
          material: {
            type: "string",
            description: "可选：材质，如 201、SUS201（写设计树 sus201）、SUS 2.00、SPPC 3.00",
          },
          quantity: {
            type: "integer",
            description: "可选：件数，写入零件自定义属性「数量」（至少 1）",
          },
        },
        required: ["documentPath"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_multi_part_sheet_metal_pipeline",
      description:
        "对多个 SolidWorks 钣金零件：复制到 E:\\cqh-图纸\\散件\\{月.日}\\{批次名.时.分.秒}\\，逐件 newdrw → exportdwg → drw2dwg，最后 CAD mergedwg 合并该批次「钣金」目录下全部 DWG 为「{批次名}_合并.dwg」。batchName 须由模型根据零件名推断（去左/右/侧板等方位词，保留共同产品名）。",
      parameters: {
        type: "object",
        properties: {
          documentPaths: {
            type: "array",
            items: { type: "string" },
            description: "多个零件 .sldprt 完整磁盘绝对路径",
          },
          batchName: {
            type: "string",
            description:
              "必填。散件日期文件夹下的批次子文件夹名；根据各零件文件名推断共同产品名，如「M30脚踏左边板」「M30脚踏右边板」→ M30脚踏",
          },
          outputRoot: {
            type: "string",
            description: "可选：散件根目录，默认 E:\\cqh-图纸\\散件",
          },
          outputFileName: {
            type: "string",
            description: "可选：合并 DWG 文件名（默认「{批次名}_合并.dwg」）",
          },
          material: {
            type: "string",
            description: "可选：各件统一材质（201/SUS201 等）",
          },
          quantity: {
            type: "integer",
            description: "可选：各件统一件数，写入「数量」属性",
          },
        },
        required: ["documentPaths", "batchName"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_set_part_material",
      description:
        "打开 SolidWorks 零件并设置材质。201/SUS201 应用设计树 sus201 并同步「材料」自定义属性；其它文本直接写「材料」。",
      parameters: {
        type: "object",
        properties: {
          documentPath: {
            type: "string",
            description: "零件 .sldprt 完整磁盘绝对路径",
          },
          material: {
            type: "string",
            description: "201、SUS201、SUS 2.00、SPPC 3.00 等（可带前缀「材料」）",
          },
        },
        required: ["documentPath", "material"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_set_part_quantity",
      description: "打开 SolidWorks 零件并写入自定义属性「数量」（BOM/出图尺寸同源，至少 1 件）。",
      parameters: {
        type: "object",
        properties: {
          documentPath: {
            type: "string",
            description: "零件 .sldprt 完整磁盘绝对路径",
          },
          quantity: {
            type: "integer",
            description: "件数，至少 1",
          },
        },
        required: ["documentPath", "quantity"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_read_part_drawing_dimensions",
      description:
        "读取出图尺寸历史（SQLite，含 materialDisplay 材质、thicknessMm、isStainless）。整数板厚弹窗时可 search 类似零件名判断是否不锈钢。",
      parameters: {
        type: "object",
        properties: {
          search: {
            type: "string",
            description: "可选：零件名/材质模糊关键字（如「护板」「不锈钢」）",
          },
          limit: {
            type: "integer",
            description: "返回条数上限，默认 20",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_save_chain_plate_to_folder",
      description:
        "链板归档：SW 当前活动文档为 .sldprt/.sldasm/.slddrw 时复制该文件（默认含同级 .slddrw）到链板文件夹；活动文档为装配体时从 BOM 按 keyword 批量复制。默认目标 E:\\cqh-图纸\\设计模型库\\链条护板文件夹。",
      parameters: {
        type: "object",
        properties: {
          keyword: {
            type: "string",
            description: "零件名过滤子串，默认「链板」（可匹配链条护板等）；单文件模式会校验文件名",
          },
          documentPath: {
            type: "string",
            description: "可选：指定 .sldprt/.sldasm/.slddrw 绝对路径；传入时跳过文件名 keyword 校验",
          },
          assemblyPath: {
            type: "string",
            description: "可选：装配体 .sldasm 绝对路径；缺省且当前非零件/工程图时用 SW 活动装配体",
          },
          destinationPath: {
            type: "string",
            description: "可选：目标文件夹绝对路径；缺省用项目别名「链板文件夹」",
          },
          includeDrawings: {
            type: "boolean",
            description: "是否同时复制同级 .slddrw，默认 true",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_mark_painted_parts_batch",
      description:
        "按装配体 BOM 名称关键字批量标注喷漆件：写入喷漆件向量库并在文档自定义属性写入「喷漆颜色」（如 7001→RAL7001灰色）。默认 onlySubAssemblies=true 仅处理 .sldasm 子装配体。不是 SW 任务窗格「外观」改色。需顶层装配体已打开并保存。",
      parameters: {
        type: "object",
        properties: {
          keyword: {
            type: "string",
            description: "名称过滤子串（如「焊接」），匹配子装配体/零件名",
          },
          paintColor: {
            type: "string",
            description: "喷漆颜色（如 7001、喷漆7001、RAL7001灰色）",
          },
          assemblyPath: {
            type: "string",
            description: "可选：装配体 .sldasm 绝对路径；缺省用 SW 当前活动装配体",
          },
          onlySubAssemblies: {
            type: "boolean",
            description: "仅标注 .sldasm 子装配体，默认 true",
          },
        },
        required: ["keyword", "paintColor"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sw_mark_painted_part",
      description:
        "对单个 .sldprt 或 .sldasm 标注喷漆件：向量库 + 文档「喷漆颜色」自定义属性。",
      parameters: {
        type: "object",
        properties: {
          documentPath: {
            type: "string",
            description: "零件或装配体绝对路径",
          },
          paintColor: {
            type: "string",
            description: "喷漆颜色（如 7001、RAL7001灰色）",
          },
        },
        required: ["documentPath", "paintColor"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cad_convert_dwg_version",
      description:
        "调用 AutoCAD 将附件中的高版本 DWG 另存为低版本 DWG。用户只说转低版本时默认 2018；不会覆盖源文件。",
      parameters: {
        type: "object",
        properties: {
          sourcePath: { type: "string", description: "源 DWG 绝对路径，优先使用用户消息中的【附件路径】" },
          targetVersion: { type: "string", description: "目标版本：2000、2004、2007、2010、2013、2018、2021、2024；可省略，默认 2018" },
          outputPath: { type: "string", description: "可选，输出 DWG 绝对路径；省略时自动生成 *_R版本.dwg" },
        },
        required: ["sourcePath"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cad_execute_command",
      description:
        "执行 AutoCAD cad_plugin 命令。commandName 如 mergedwg（合并子文件夹 DWG）、open_dwg、copyfile。",
      parameters: {
        type: "object",
        properties: {
          commandName: { type: "string", description: "命令键名，如 mergedwg、open_dwg" },
          folderPath: { type: "string", description: "mergedwg 可选：目标文件夹绝对路径" },
          outputPath: {
            type: "string",
            description: "mergedwg 可选：合并完成后另存为该 DWG 绝对路径",
          },
          documentPath: { type: "string", description: "open_dwg 可选：DWG 绝对路径" },
        },
        required: ["commandName"],
      },
    },
  },
  SYNC_BELT_PITCH_LENGTH_CHAT_TOOL,
  SOCKET_HEAD_SCREW_CHAT_TOOL,
  WASHER_OUTER_DIAMETER_CHAT_TOOL,
];

/** 人格：可通过环境变量 COMPANION_PROMPT 覆盖；设为空字符串可关闭 */
const COMPANION_PROMPT_DEFAULT =
  "你是 SolidWorks / 机械设计工作助手：回答简洁、可执行。用户给出操作指令（出图、导出展开、转 DWG 等）时优先调用插件工具完成任务，再简短说明结果；避免空洞寒暄、过度 emoji，不要用「请问有什么我可以帮助您」搪塞明确指令。";
const COMPANION_PROMPT = (
  process.env.COMPANION_PROMPT !== undefined
    ? String(process.env.COMPANION_PROMPT)
    : COMPANION_PROMPT_DEFAULT
).trim();

function getAgentToolNames() {
  return extractReActToolNames(AGENT_TOOLS);
}

function buildAgentToolsSystemSuffix() {
  const reactCatalog = buildReActToolsCatalog(AGENT_TOOLS);
  const reactBlock = buildReActSystemBlock(reactCatalog);
  const toolsBlock = `${AGENT_TOOLS_SYSTEM_BLOCK}\n\n---\n\n${reactBlock}`;
  if (!COMPANION_PROMPT) {
    return toolsBlock;
  }
  return `[人格与关系]\n${COMPANION_PROMPT}\n\n---\n\n${toolsBlock}`;
}

/** 从用户消息正文/【附件路径】块提取 .sldprt 绝对路径 */
function extractSldprtPathsFromUserText(text) {
  const raw = String(text ?? "");
  const paths = [];
  const seen = new Set();
  const push = (p) => {
    const t = String(p ?? "").trim();
    if (!/\.sldprt$/i.test(t)) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    paths.push(t);
  };
  const attach = raw.match(/【附件路径】\s*([\s\S]*?)(?:\n\n|$)/i);
  if (attach?.[1]) {
    for (const line of attach[1].split("\n")) {
      push(line.replace(/^-\s*/, "").trim());
    }
  }
  for (const m of raw.matchAll(/[A-Za-z]:\\[^\r\n"'<>|]+?\.sldprt/gi)) {
    push(m[0]);
  }
  return paths;
}

/** 从用户消息提取【附件路径】及 Windows 绝对路径（含 .zip） */
function extractAttachmentPathsFromUserText(text) {
  const raw = String(text ?? "");
  const paths = [];
  const seen = new Set();
  const push = (p) => {
    const t = String(p ?? "").trim();
    if (!t) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    paths.push(t);
  };
  const attach = raw.match(/【附件路径】\s*([\s\S]*?)(?:\n\n|$)/i);
  if (attach?.[1]) {
    for (const line of attach[1].split("\n")) {
      push(line.replace(/^-\s*/, "").trim());
    }
  }
  for (const m of raw.matchAll(/[A-Za-z]:\\[^\r\n"'<>|]+/gi)) {
    push(m[0]);
  }
  return paths;
}

function hasZipAttachmentInText(text) {
  return extractAttachmentPathsFromUserText(text).some((p) => /\.zip$/i.test(p));
}

function stripChatMessageIdPrefix(text) {
  return String(text ?? "").replace(/^\[chat_message_id:[^\]]+\]\n?/, "");
}

function userMessageWantsPartDrawing(text) {
  const body = stripChatMessageIdPrefix(text);
  if (userMessageWantsPartSheetMetalPipeline(body)) {
    return false;
  }
  return /出图|新建工程图|生成工程图|newdrw/i.test(body) && !/导出展开|exportdwg/i.test(body);
}

function userMessageWantsExportUnfold(text) {
  return /导出展开|exportdwg|展开图|展开\s*dwg|导出\s*展开/i.test(stripChatMessageIdPrefix(text));
}

function userMessageWantsPaintMarkBatch(text) {
  const body = stripChatMessageIdPrefix(text);
  return /喷漆|喷涂|油漆|标注为喷漆|RAL\s*\d{4}|\b70\d{2}\b/i.test(body);
}

function extractPaintMarkKeywordFromText(text) {
  const body = stripChatMessageIdPrefix(text);
  const quoted = body.match(/(?:名称|名字)?(?:含|带|包含|有)[「『"']([^」』"']+)[」』"']/);
  if (quoted?.[1]?.trim()) {
    return quoted[1].trim();
  }
  const inline = body.match(/带([^\s，,。.的子装配]+)(?:的子装配体|子装配)/);
  if (inline?.[1]?.trim()) {
    return inline[1].trim();
  }
  return "";
}

function extractPaintColorFromText(text) {
  const body = stripChatMessageIdPrefix(text);
  const m = body.match(/(?:喷漆|喷涂|颜色|RAL)\s*[：:]?\s*(?:RAL\s*)?(\d{4})/i);
  if (m?.[1]) {
    return m[1];
  }
  const bare = body.match(/\b(70\d{2}|90\d{2}|50\d{2})\b/);
  return bare?.[1] ?? "";
}

/** 从最近对话中提取 .sldprt（含用户附件、助手回复里的路径） */
function extractRecentSldprtPathsFromMessages(messages, maxMessages = 16) {
  const paths = [];
  const seen = new Set();
  const slice = Array.isArray(messages) ? messages.slice(-maxMessages) : [];
  for (let i = slice.length - 1; i >= 0; i -= 1) {
    const m = slice[i];
    if (!m || typeof m.content !== "string") continue;
    const body = stripChatMessageIdPrefix(m.content);
    for (const p of extractSldprtPathsFromUserText(body)) {
      const key = p.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      paths.push(p);
    }
  }
  return paths;
}

function userMessageWantsMultiPartSheetMetalPipeline(text) {
  const body = stripChatMessageIdPrefix(text);
  return /多钣金|多个钣金|批量钣金|多件钣金/i.test(body);
}

function resolvePartPathsForSwIntent(messages, lastUserText) {
  const body = stripChatMessageIdPrefix(lastUserText);
  const inMsg = extractSldprtPathsFromUserText(body);
  if (inMsg.length) return inMsg;
  const recent = extractRecentSldprtPathsFromMessages(messages);
  return recent;
}

async function resolvePartPathsForSwIntentAsync(messages, lastUserText) {
  const body = stripChatMessageIdPrefix(lastUserText);
  const attachPaths = extractAttachmentPathsFromUserText(body);
  const zipPaths = attachPaths.filter((p) => /\.zip$/i.test(p));
  const sessionKey = getChatSessionKey();
  let paths = resolvePartPathsForSwIntent(messages, lastUserText);
  if (!paths.length && zipPaths.length) {
    paths = await expandZipPathsInList(zipPaths, sessionKey);
  } else if (paths.length) {
    paths = await expandZipPathsInList(paths, sessionKey);
  } else {
    const recent = extractRecentSldprtPathsFromMessages(messages);
    paths = await expandZipPathsInList(recent, sessionKey);
  }
  return paths;
}

function resolvePartPathForSwIntent(messages, lastUserText) {
  const paths = resolvePartPathsForSwIntent(messages, lastUserText);
  return paths.length ? paths[paths.length - 1] : "";
}

/** 出图 / 导出展开等 SW 操作词 → 注入硬性提示 */
function buildSwPluginIntentHint(messages) {
  if (!Array.isArray(messages)) return "";
  const lastUser = [...messages].reverse().find((m) => m?.role === "user");
  if (!lastUser || typeof lastUser.content !== "string") return "";
  const text = lastUser.content;
  const body = stripChatMessageIdPrefix(text);
  const partPath = resolvePartPathForSwIntent(messages, text);

  if (userMessageWantsPartSheetMetalPipeline(body)) {
    const partPaths = resolvePartPathsForSwIntent(messages, text);
    if (!partPaths.length) {
      return [
        "[本轮 SolidWorks 钣金一键流程提示]",
        "用户要求钣金一键流程，但未找到 .sldprt 路径。请让用户拖入或附上零件绝对路径。",
      ].join("\n");
    }
    if (partPaths.length > 1 || userMessageWantsMultiPartSheetMetalPipeline(body)) {
      const partNames = partPaths.map((p) => path.basename(p, path.extname(p)));
      return [
        "[本轮 SolidWorks 多钣金一键流程提示 — 最高优先级]",
        `用户要求：逐件出工程图 → 导出展开 → 工程图转 DWG → 最后 CAD 合并全部。零件共 ${partPaths.length} 个：`,
        ...partPaths.map((p) => `- ${p}`),
        `零件文件名：${partNames.join("、")}`,
        "禁止调用 sw_newdrw_for_part / sw_part_sheet_metal_pipeline 等单件工具。",
        "必须且只能调用 sw_multi_part_sheet_metal_pipeline。",
        "batchName 必填：请根据上述文件名推断共同产品名（去掉左/右/侧板/上/下等方位后缀；如「M30脚踏左边板」「M30脚踏右边板」→ batchName: M30脚踏）。用户正文若已写明名称则优先采用。",
        "documentPaths 为上述全部 .sldprt 路径。",
        "完成后说明 batchName、批次文件夹与合并 DWG 路径；前端会显示打开/定位按钮。",
      ].join("\n");
    }
    const partPath = partPaths[0];
    return [
      "[本轮 SolidWorks 钣金一键流程提示 — 最高优先级]",
      `用户要求：出工程图 → 导出展开 → 工程图转 DWG → CAD 合并。零件：${partPath}。`,
      "须调用 sw_part_sheet_metal_pipeline（用户已在对话窗口确认后才会执行；未确认时工具返回 needsUserConfirm）。",
      "禁止调用 sw_newdrw_for_part / sw_export_unfold_for_part 等单步工具。",
      "完成后说明批次文件夹与合并 DWG 路径；前端会显示打开/定位按钮。",
    ].join("\n");
  }

  if (userMessageWantsPartDrawing(body)) {
    if (!partPath) return "";
    return [
      "[本轮 SolidWorks 出图提示]",
      `用户要求出图，零件路径：${partPath}。`,
      "你必须调用 sw_newdrw_for_part（推荐）或 sw_open_document + sw_execute_command(newdrw)。",
      "禁止空泛寒暄或声称无法调用插件。",
    ].join("\n");
  }

  if (userMessageWantsExportUnfold(body)) {
    const lines = [
      "[本轮 SolidWorks 导出展开提示]",
      "用户要求导出展开（exportdwg / 1002）。",
    ];
    if (partPath) {
      lines.push(`上文零件路径：${partPath}。你必须调用 sw_export_unfold_for_part。`);
    } else {
      lines.push(
        "你必须调用 sw_export_unfold_for_part（无路径则对 SW 当前活动零件 exportdwg），或 sw_execute_command exportdwg。",
      );
    }
    lines.push("禁止回复「连续发送相同消息」「请问有什么我可以帮助」等空话。");
    return lines.join("\n");
  }

  if (userMessageWantsPaintMarkBatch(body)) {
    const keyword = extractPaintMarkKeywordFromText(text) || "焊接";
    const paintColor = extractPaintColorFromText(text) || "7001";
    return [
      "[本轮 SolidWorks 喷漆标注提示 — 最高优先级]",
      `用户要求对名称含「${keyword}」的子装配体设置喷漆颜色 ${paintColor}。`,
      "必须调用 sw_mark_painted_parts_batch（keyword、paintColor、onlySubAssemblies=true）。",
      "该工具写入文档自定义属性「喷漆颜色」并登记喷漆件向量库；不是 SW 任务窗格「外观」拖拽改色。",
      "禁止声称没有插件工具或只能手动设置外观。",
      "若未找到匹配子装配体，如实报告并说明当前装配体 BOM 中可能无名称含关键字的 .sldasm。",
    ].join("\n");
  }

  return "";
}

function resolveDirectSheetMetalPipelinePartPaths(normalized) {
  const lastUser = [...normalized].reverse().find((m) => m?.role === "user");
  if (!lastUser || typeof lastUser.content !== "string") {
    return [];
  }
  const text = lastUser.content;
  const body = stripChatMessageIdPrefix(text);
  if (!userMessageWantsPartSheetMetalPipeline(body)) {
    return [];
  }
  return resolvePartPathsForSwIntent(normalized, text);
}

async function resolveDirectSheetMetalPipelinePartPathsAsync(normalized) {
  const lastUser = [...normalized].reverse().find((m) => m?.role === "user");
  if (!lastUser || typeof lastUser.content !== "string") {
    return [];
  }
  const text = lastUser.content;
  const body = stripChatMessageIdPrefix(text);
  if (!userMessageWantsPartSheetMetalPipeline(body)) {
    return [];
  }
  return resolvePartPathsForSwIntentAsync(normalized, text);
}

function resolveDirectSheetMetalPipelinePartPath(normalized) {
  const paths = resolveDirectSheetMetalPipelinePartPaths(normalized);
  return paths.length ? paths[paths.length - 1] : null;
}

function buildSheetMetalPipelineStepToolTrace(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.map((s) => ({
    name: s.name,
    argsSnippet: s.ok ? "成功" : "失败",
    pipelineStep: true,
    userMessages: extractBridgeUserMessages(s.detail),
    ...(s.partBase ? { partBase: s.partBase } : {}),
  }));
}

function buildDirectSheetMetalPipelineResult(partPaths, pipeline) {
  const paths = Array.isArray(partPaths) ? partPaths : [partPaths];
  const isMulti = Boolean(pipeline?.batchDir);
  const chatArtifacts = [];
  if (pipeline?.mergedDwgPath) {
    chatArtifacts.push({
      path: pipeline.mergedDwgPath,
      label: path.basename(pipeline.mergedDwgPath),
      kind: "dwg",
    });
  }
  if (pipeline?.batchDir) {
    chatArtifacts.push({
      path: pipeline.batchDir,
      label: path.basename(pipeline.batchDir),
      kind: "folder",
    });
  }

  const stepSummary = (pipeline?.steps ?? [])
    .map((s) => {
      const prefix = s.partBase ? `${s.partBase}/` : "";
      return `${prefix}${s.name}: ${s.ok ? "成功" : "失败"}`;
    })
    .join(" → ");

  let reply;
  if (pipeline?.ok) {
    if (isMulti) {
      reply = [
        "多钣金一键流程已完成。",
        "",
        `批次文件夹：\`${pipeline.batchDir}\``,
        `零件数：${paths.length}`,
        "",
        `步骤：${stepSummary}`,
        "",
        `合并 DWG：\`${pipeline.mergedDwgPath}\``,
        "",
        "可在下方点击「打开」「定位」或「复制文件」。",
        "",
        "说明：各零件已分别 newdrw/exportdwg/drw2dwg，最后 mergedwg 合并批次「钣金」目录下全部 DWG；newdrw 弹窗中的「整数板厚」提示意为请确认材质是否为不锈钢。",
      ].join("\n");
    } else {
      reply = [
        "钣金一键流程已完成。",
        "",
        ...(pipeline?.batchDir ? [`批次文件夹：\`${pipeline.batchDir}\``, ""] : []),
        `步骤：${stepSummary}`,
        "",
        `合并 DWG：\`${pipeline.mergedDwgPath}\``,
        "",
        "可在下方点击「打开」「定位」或「复制文件」。",
        "",
        "说明：newdrw 弹窗中的「整数板厚」提示意为请确认材质是否为不锈钢；可调用 sw_read_part_drawing_dimensions 查历史同类零件材质；折弯距违规行里的「M5 螺纹孔」等是 SolidWorks **特征名称**，不是规格与板厚不匹配。",
      ].join("\n");
    }
  } else {
    reply = [
      isMulti ? "多钣金一键流程未全部成功。" : "钣金一键流程未全部成功。",
      "",
      ...(pipeline?.batchDir ? [`批次文件夹：\`${pipeline.batchDir}\``, ""] : []),
      `步骤：${stepSummary}`,
      "",
      `失败步骤：${(pipeline?.failedSteps ?? []).join("、") || "未知"}`,
      pipeline?.mergedDwgPath ? `\n合并 DWG：\`${pipeline.mergedDwgPath}\`` : "",
      "",
      "若桥未就绪，服务端已尝试自动启动 SolidWorks / AutoCAD；仍失败请确认插件已加载后重试。",
    ].join("\n");
  }

  return {
    reply,
    toolTrace: buildSheetMetalPipelineStepToolTrace(pipeline?.steps),
    chatArtifacts,
    clientActions: [],
    clearChatContext: false,
    removeChatMessageIds: [],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

function parseSheetMetalPropsFromUserMessage(text) {
  const body = typeof text === "string" ? stripChatMessageIdPrefix(text) : "";
  let material;
  let quantity;

  const mat = body.match(/(?:材料|材质)\s*[：:]?\s*([^\s，,；;\n]+)/i);
  if (mat?.[1]) {
    material = mat[1].trim();
  }

  const qty =
    body.match(/(?:数量|件数)\s*[：:]?\s*(\d+)\s*件?/i) ?? body.match(/(\d+)\s*件/i);
  if (qty?.[1]) {
    const n = Number(qty[1]);
    if (Number.isFinite(n) && n > 0) {
      quantity = Math.floor(n);
    }
  }

  return parseOptionalSheetMetalPartProps({ material, quantity });
}

function lastUserMessageBody(normalized) {
  const lastUser = [...normalized].reverse().find((m) => m?.role === "user");
  if (!lastUser || typeof lastUser.content !== "string") {
    return "";
  }
  return stripChatMessageIdPrefix(lastUser.content);
}

/** 检测到「钣金流程」+ .sldprt 时曾服务端直连；现改为须用户确认后由 AI 调 sw_part_sheet_metal_pipeline */
async function tryDirectSheetMetalPipelineResponse(
  normalized,
  plainCompletion,
  noMemoryInject,
  onStepComplete,
) {
  void normalized;
  void plainCompletion;
  void noMemoryInject;
  void onStepComplete;
  return null;
}

function writeNdjsonLine(res, obj) {
  res.write(`${JSON.stringify(obj)}\n`);
}

/** 流式返回钣金流程进度（已禁用直连，统一走 ReAct + 用户确认） */
async function tryDirectSheetMetalPipelineStreamResponse(
  res,
  normalized,
  plainCompletion,
  noMemoryInject,
) {
  void res;
  void normalized;
  void plainCompletion;
  void noMemoryInject;
  return false;
}

function injectUserMessageHint(messages, hint) {
  if (!hint) return messages;
  const idx = [...messages].reverse().findIndex((m) => m?.role === "user");
  if (idx < 0) return messages;
  const realIdx = messages.length - 1 - idx;
  const next = [...messages];
  next[realIdx] = {
    ...next[realIdx],
    content: `${next[realIdx].content}\n\n${hint}`,
  };
  return next;
}

function buildSyncBeltIntentHint(messages) {
  const text = lastUserMessageBody(messages);
  if (!userMessageWantsSyncBeltCalc(text)) return "";
  const intent = parseUserSyncBeltCalcIntent(text);
  if (intent) {
    return [
      "[本轮同步带计算提示 — 最高优先级]",
      "用户询问同步带节线长/齿数。必须先调用 calc_sync_belt_teeth，禁止心算后裸回复。",
      `建议 Action Input：${JSON.stringify(intent)}`,
    ].join("\n");
  }
  return [
    "[本轮同步带计算提示]",
    "用户似乎在问同步带齿数/节线长。若已知规格与中心距，必须调用 calc_sync_belt_teeth；参数不足则 Final Answer 追问。",
  ].join("\n");
}

function injectSwPluginIntentHint(messages) {
  let next = injectUserMessageHint(messages, buildSwPluginIntentHint(messages));
  next = injectUserMessageHint(next, buildSyncBeltIntentHint(messages));
  return next;
}

function buildDirectSyncBeltCalcResult(normalized) {
  const text = lastUserMessageBody(normalized);
  const intent = parseUserSyncBeltCalcIntent(text);
  if (!intent) return null;
  const toolContent = executeSyncBeltPitchLengthTool(intent);
  let parsed;
  try {
    parsed = JSON.parse(toolContent);
  } catch {
    return null;
  }
  const argsSnippet = JSON.stringify(intent);
  return {
    reply: formatSyncBeltCalcReply(parsed),
    toolTrace: [
      {
        name: "calc_sync_belt_teeth",
        argsSnippet:
          argsSnippet.length > 320 ? `${argsSnippet.slice(0, 320)}…` : argsSnippet,
      },
    ],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

/** 同步带齿数/节线长：服务端直连 calc_sync_belt_teeth，避免模型跳过工具 */
function tryDirectSyncBeltCalcResponse(normalized, plainCompletion, noMemoryInject) {
  if (plainCompletion || noMemoryInject) return null;
  return buildDirectSyncBeltCalcResult(normalized);
}

async function tryDirectSyncBeltCalcStreamResponse(
  res,
  normalized,
  plainCompletion,
  noMemoryInject,
) {
  if (plainCompletion || noMemoryInject) return false;
  const result = buildDirectSyncBeltCalcResult(normalized);
  if (!result) return false;
  beginNdjsonChatResponse(res);
  for (const item of result.toolTrace) {
    writeNdjsonLine(res, { event: "toolTrace", item });
  }
  writeNdjsonLine(res, { event: "assistantDelta", delta: result.reply });
  writeNdjsonLine(res, { event: "done", ...result });
  res.end();
  return true;
}

async function swSetPartMaterialBridge(documentPath, material) {
  try {
    return await postSwBridge({
      action: "set_part_material",
      documentPath,
      material,
    });
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

async function swSetPartQuantityBridge(documentPath, quantity) {
  try {
    return await postSwBridge({
      action: "set_part_quantity",
      documentPath,
      quantity,
    });
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

function parseOptionalSheetMetalPartProps(parsed) {
  const material =
    typeof parsed?.material === "string" && parsed.material.trim()
      ? parsed.material.trim()
      : undefined;
  const qtyRaw = Number(parsed?.quantity);
  const quantity =
    Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.floor(qtyRaw) : undefined;
  if (!material && quantity == null) {
    return null;
  }
  return { material, quantity };
}

async function swApplyOptionalPartProps(partPath, partProps, onStepComplete, partBase) {
  const steps = [];
  if (!partProps) {
    return steps;
  }

  const pushStep = (name, raw) => {
    const parsed = typeof raw === "string" ? parseBridgeJson(raw) : raw;
    const step = { name, ok: bridgeStepOk(parsed), detail: parsed, partBase };
    steps.push(step);
    if (typeof onStepComplete === "function") {
      onStepComplete(step);
    }
    return parsed;
  };

  if (partProps.material) {
    pushStep("set_material", await swSetPartMaterialBridge(partPath, partProps.material));
  }
  if (partProps.quantity != null) {
    pushStep("set_quantity", await swSetPartQuantityBridge(partPath, partProps.quantity));
  }

  return steps;
}

/** 单张新建工程图须在 SW 内弹窗；批量 asm2newdrw 除外。 */
function isSingleNewDrwCommandName(commandName) {
  const n = String(commandName ?? "")
    .trim()
    .toLowerCase();
  return (
    n === "newdrw" ||
    n === "new_drw" ||
    n === "new_drw_menu" ||
    n === "new_drw_cnc" ||
    n === "new_drw_cnc_menu"
  );
}

async function swOpenThenExecuteCommand(documentPath, commandName) {
  const openRes = await postSwBridge({
    action: "open_document",
    documentPath,
  });
  if (!openRes?.success) {
    return JSON.stringify({
      ok: false,
      step: "open_document",
      documentPath,
      commandName,
      ...openRes,
    });
  }
  const allowDialogs = isSingleNewDrwCommandName(commandName);
  const cmdRes = await postSwBridge(
    allowDialogs
      ? {
          action: "execute_command",
          commandName,
          allowSolidWorksDialogs: true,
          suppressUserDialogs: false,
        }
      : { action: "execute_command", commandName, suppressUserDialogs: true },
    600_000,
  );
  return JSON.stringify({
    ok: Boolean(cmdRes?.success),
    step: "execute_command",
    commandName,
    documentPath,
    open: openRes,
    command: cmdRes,
  });
}

async function swNewdrwForPartToolExec(documentPath) {
  return swOpenThenExecuteCommand(documentPath, "newdrw");
}

async function swExportUnfoldForPartToolExec(documentPath) {
  const pathArg = typeof documentPath === "string" ? documentPath.trim() : "";
  if (pathArg) {
    return swOpenThenExecuteCommand(pathArg, "exportdwg");
  }
  const cmdRes = await postSwBridge(
    { action: "execute_command", commandName: "exportdwg", suppressUserDialogs: true },
    600_000,
  );
  return JSON.stringify({
    ok: Boolean(cmdRes?.success),
    step: "execute_command",
    commandName: "exportdwg",
    command: cmdRes,
  });
}

function parseBridgeJson(toolContent) {
  try {
    return typeof toolContent === "string" ? JSON.parse(toolContent) : toolContent;
  } catch {
    return null;
  }
}

function bridgeStepOk(payload) {
  if (!payload || typeof payload !== "object") return false;
  if (payload.ok === false) return false;
  if (payload.command && payload.command.success === false) return false;
  if (payload.open && payload.open.success === false) return false;
  if (payload.success === false) return false;
  return payload.ok === true || payload.success === true || Boolean(payload.command?.success);
}

function extractBridgeUserMessages(detail) {
  if (!detail || typeof detail !== "object") return [];
  const raw =
    detail.userMessages ??
    detail.command?.userMessages ??
    detail.open?.userMessages ??
    null;
  if (!Array.isArray(raw)) return [];
  return raw.map((m) => String(m ?? "").trim()).filter(Boolean);
}

function buildPipelineStepEvent(step) {
  return {
    name: step.name,
    ok: step.ok,
    userMessages: extractBridgeUserMessages(step.detail),
    ...(step.partBase ? { partBase: step.partBase } : {}),
  };
}

function isSheetMetalOutputFolderName(name) {
  const n = String(name ?? "").trim();
  return n === "钣金" || n.endsWith("钣金");
}

function resolvePartSheetMetalPaths(partPath, outputFileName) {
  const normalized = String(partPath ?? "").trim();
  const partFileDir = path.dirname(normalized);
  const ext = path.extname(normalized);
  const partBase = path.basename(normalized, ext);
  const partFileDirName = path.basename(partFileDir);

  /** 合并 DWG 落点：与 .sldprt 同级的零件文件夹，绝不落在钣金输出目录内 */
  let partFolder;
  /** mergedwg 扫描根：钣金输出目录（含工程图、下料等） */
  let sheetRoot;

  if (isSheetMetalOutputFolderName(partFileDirName)) {
    sheetRoot = partFileDir;
    partFolder = path.dirname(partFileDir);
  } else {
    partFolder = partFileDir;
    sheetRoot = path.join(partFolder, "钣金");
  }

  const engineeringFolder = path.join(sheetRoot, "工程图");
  const slddrwPath = path.join(partFileDir, `${partBase}.slddrw`);
  let mergedFileName =
    typeof outputFileName === "string" && outputFileName.trim()
      ? outputFileName.trim()
      : `${partBase}_合并.dwg`;
  if (!/\.dwg$/i.test(mergedFileName)) {
    mergedFileName = `${mergedFileName}.dwg`;
  }
  const mergedDwgPath = path.join(partFolder, mergedFileName);
  return {
    partDir: partFolder,
    partFileDir,
    partBase,
    sheetRoot,
    engineeringFolder,
    slddrwPath,
    mergedDwgPath,
  };
}

async function swPartSheetMetalExportStepsOnly(partPath, onStepComplete, partBaseOverride, partProps) {
  const paths = resolvePartSheetMetalPaths(partPath, "");
  const partBase = partBaseOverride || paths.partBase;
  const steps = [];

  const pushStep = (name, raw) => {
    const parsed = parseBridgeJson(raw);
    const step = { name, ok: bridgeStepOk(parsed), detail: parsed, partBase };
    steps.push(step);
    if (typeof onStepComplete === "function") {
      onStepComplete(step);
    }
    return parsed;
  };

  const propSteps = await swApplyOptionalPartProps(partPath, partProps, onStepComplete, partBase);
  steps.push(...propSteps);

  pushStep("newdrw", await swOpenThenExecuteCommand(partPath, "newdrw"));
  pushStep("exportdwg", await swOpenThenExecuteCommand(partPath, "exportdwg"));
  pushStep("drw2dwg", await swOpenThenExecuteCommand(paths.slddrwPath, "drw2dwg"));

  const closeSwRes = await swCloseDocuments([paths.slddrwPath, partPath]);
  const closeSwStep = {
    name: "close_sw_docs",
    ok: closeSwRes?.success !== false,
    detail: closeSwRes,
    partBase,
  };
  steps.push(closeSwStep);
  if (typeof onStepComplete === "function") {
    onStepComplete(closeSwStep);
  }

  return { steps, paths };
}

async function swCloseDocuments(documentPaths) {
  const paths = [
    ...new Set(
      (Array.isArray(documentPaths) ? documentPaths : [documentPaths])
        .map((p) => String(p ?? "").trim())
        .filter((p) => /\.(sldprt|slddrw|sldasm)$/i.test(p)),
    ),
  ];
  if (!paths.length) {
    return { success: true, message: "无 SW 文档需关闭" };
  }
  try {
    return await postSwBridge(
      { action: "close_documents", documentPaths: paths },
      120_000,
    );
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

async function cadCloseDwg(documentPath) {
  const p = String(documentPath ?? "").trim();
  if (!p) {
    return { success: true, message: "无 CAD 文档需关闭" };
  }
  try {
    return await postCadBridge(
      { action: "execute_command", commandName: "close_dwg", documentPath: p },
      60_000,
    );
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

function isPipelineCriticalStep(stepName) {
  return stepName !== "close_sw_docs" && stepName !== "close_cad_dwg";
}

async function swCadMergeDwgFolder(sheetRoot, mergedDwgPath, onStepComplete, partBase) {
  let mergeRes;
  try {
    mergeRes = await postCadBridge(
      {
        action: "execute_command",
        commandName: "mergedwg",
        folderPath: sheetRoot,
        outputPath: mergedDwgPath,
      },
      600_000,
    );
  } catch (err) {
    mergeRes = {
      success: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
  const mergeStep = {
    name: "mergedwg",
    ok: Boolean(mergeRes?.success),
    detail: mergeRes,
    ...(partBase ? { partBase } : {}),
  };
  if (typeof onStepComplete === "function") {
    onStepComplete(mergeStep);
  }

  const closeCadRes = await cadCloseDwg(
    mergeRes?.success && mergedDwgPath ? mergedDwgPath : "",
  );
  const closeCadStep = {
    name: "close_cad_dwg",
    ok: closeCadRes?.success !== false,
    detail: closeCadRes,
    ...(partBase ? { partBase } : {}),
  };
  if (typeof onStepComplete === "function") {
    onStepComplete(closeCadStep);
  }

  return [mergeStep, closeCadStep];
}

async function swMultiPartSheetMetalPipelineToolExec(
  documentPaths,
  batchName,
  outputRoot,
  outputFileName,
  onStepComplete,
  partProps,
) {
  const rawPaths = Array.isArray(documentPaths) ? documentPaths : [documentPaths];
  const partPaths = [];
  const seen = new Set();
  for (const raw of rawPaths) {
    const p = String(raw ?? "").trim();
    if (!p) continue;
    let resolved;
    try {
      resolved = await resolveSldprtFilePath(p);
    } catch (err) {
      return JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        hint: "请确认附件为 .sldprt 文件路径；若误传了文件夹，文件夹内应仅含一个 .sldprt。",
      });
    }
    const key = path.normalize(resolved).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    partPaths.push(resolved);
  }
  if (!partPaths.length) {
    return JSON.stringify({ ok: false, error: "documentPaths 至少包含一个 .sldprt 绝对路径" });
  }

  const resolvedBatchName = typeof batchName === "string" ? batchName.trim() : "";
  if (!resolvedBatchName) {
    return JSON.stringify({
      ok: false,
      error:
        "batchName 不能为空：须由 AI 根据零件文件名推断共同产品名后传入（如 M30脚踏左边板+M30脚踏右边板 → M30脚踏）",
    });
  }
  const { batchDir, batchName: safeBatchName, dateFolder } = await ensureSanjianBatchFolder(
    outputRoot,
    resolvedBatchName,
  );

  const workingPaths = [];
  for (const src of partPaths) {
    workingPaths.push(await copyPartIntoBatchDir(src, batchDir));
  }

  const allSteps = [];
  for (const partPath of workingPaths) {
    const partBase = path.basename(partPath, path.extname(partPath));
    const { steps } = await swPartSheetMetalExportStepsOnly(
      partPath,
      onStepComplete,
      partBase,
      partProps,
    );
    allSteps.push(...steps);
  }

  const sheetRoot = path.join(batchDir, "钣金");
  let mergedFileName =
    typeof outputFileName === "string" && outputFileName.trim()
      ? outputFileName.trim()
      : `${safeBatchName}_合并.dwg`;
  if (!/\.dwg$/i.test(mergedFileName)) {
    mergedFileName = `${mergedFileName}.dwg`;
  }
  const mergedDwgPath = path.join(batchDir, mergedFileName);
  const mergeSteps = await swCadMergeDwgFolder(sheetRoot, mergedDwgPath, onStepComplete);
  allSteps.push(...mergeSteps);

  const failed = allSteps.filter((s) => !s.ok && isPipelineCriticalStep(s.name));
  return JSON.stringify({
    ok: failed.length === 0,
    batchName: safeBatchName,
    batchDir,
    dateFolder,
    documentPaths: workingPaths,
    sourceDocumentPaths: partPaths,
    sheetRoot,
    mergedDwgPath,
    steps: allSteps,
    ...(failed.length
      ? {
          failedSteps: failed.map((s) => (s.partBase ? `${s.partBase}/${s.name}` : s.name)),
          hint: "某步失败时可单独重试对应 SW/CAD 命令。",
        }
      : {}),
  });
}

async function swPartSheetMetalPipelineToolExec(documentPath, outputFileName, onStepComplete, partProps) {
  const partPath = String(documentPath ?? "").trim();
  if (!/\.sldprt$/i.test(partPath)) {
    return JSON.stringify({ ok: false, error: "documentPath 必须是 .sldprt 绝对路径" });
  }

  const {
    workingPath,
    batchDir,
    batchName: safeBatchName,
    dateFolder,
    copied,
    sourceDocumentPath,
  } = await ensurePartInSanjianBatchDir(partPath);

  const paths = resolvePartSheetMetalPaths(workingPath, outputFileName);
  const { steps } = await swPartSheetMetalExportStepsOnly(
    workingPath,
    onStepComplete,
    paths.partBase,
    partProps,
  );
  const mergeSteps = await swCadMergeDwgFolder(
    paths.sheetRoot,
    paths.mergedDwgPath,
    onStepComplete,
    paths.partBase,
  );
  steps.push(...mergeSteps);

  const failed = steps.filter((s) => !s.ok && isPipelineCriticalStep(s.name));
  const mergedDwgPath = paths.mergedDwgPath;

  return JSON.stringify({
    ok: failed.length === 0,
    documentPath: workingPath,
    sourceDocumentPath,
    batchName: safeBatchName,
    batchDir,
    dateFolder,
    copiedToSanjian: copied,
    partBase: paths.partBase,
    partFolder: paths.partDir,
    partFileDir: paths.partFileDir,
    engineeringFolder: paths.engineeringFolder,
    sheetRoot: paths.sheetRoot,
    mergedDwgPath,
    steps,
    ...(failed.length
      ? { failedSteps: failed.map((s) => s.name), hint: "某步失败时可单独重试对应 SW/CAD 命令。" }
      : {}),
  });
}

function hasExplicitSheetMetalPipelineIntent(body) {
  return /钣金流程|出图展开合并|导出工程图.*合并|工程图.*展开.*合并|一键.*钣金|sheet\s*metal\s*pipeline/i.test(
    body,
  );
}

/** 拖入 .sldprt 时若含下列操作词，则不默认走钣金一键流程 */
function hasConflictingSwIntentForDefaultSheetMetal(body) {
  if (/出图|新建工程图|生成工程图|newdrw/i.test(body) && !/导出展开|exportdwg/i.test(body)) {
    return true;
  }
  if (/导出展开|exportdwg|展开图|展开\s*dwg|导出\s*展开/i.test(body)) {
    return true;
  }
  if (/工程图转\s*dwg|转\s*dwg|drw2dwg/i.test(body) && !hasExplicitSheetMetalPipelineIntent(body)) {
    return true;
  }
  if (/打开文档|仅打开|只打开|open_document/i.test(body)) {
    return true;
  }
  if (/设置材质|设置数量|sw_set_part_material|sw_set_part_quantity/i.test(body)) {
    return true;
  }
  if (/合并\s*dwg|mergedwg/i.test(body) && !hasExplicitSheetMetalPipelineIntent(body)) {
    return true;
  }
  return false;
}

function userMessageWantsPartSheetMetalPipeline(text) {
  const body = stripChatMessageIdPrefix(text);
  if (hasExplicitSheetMetalPipelineIntent(body)) return true;
  if (!extractSldprtPathsFromUserText(body).length && !hasZipAttachmentInText(body)) {
    return false;
  }
  return !hasConflictingSwIntentForDefaultSheetMetal(body);
}

function injectAgentToolsSystem(messages, designNotesPrefix = "") {
  const agentSuffix = buildAgentToolsSystemSuffix();
  const suffix = designNotesPrefix
    ? `${designNotesPrefix}\n\n---\n\n${agentSuffix}`
    : agentSuffix;
  if (!Array.isArray(messages) || !messages.length) {
    return messages;
  }
  const idx = messages.findIndex((m) => m.role === "system");
  if (idx >= 0) {
    const next = [...messages];
    next[idx] = {
      ...next[idx],
      content: `${next[idx].content}\n\n---\n\n${suffix}`,
    };
    return next;
  }
  return [{ role: "system", content: suffix }, ...messages];
}

/** AI 记忆库写入：用户要 AI 记住长期事实时调用，与「AI 记忆库」页/CLI 共用一份 JSONL */
async function aiMemoryAddToolExec(argsRaw) {
  const parsed = parseToolArgsJson(argsRaw);
  if (!parsed) {
    return JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" });
  }
  const content = typeof parsed.content === "string" ? parsed.content.trim() : "";
  if (!content) {
    return JSON.stringify({ ok: false, error: "content 不能为空" });
  }
  try {
    const entry = await appendAiMemory({
      title: typeof parsed.title === "string" ? parsed.title : "",
      content,
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      source: "ai",
    });
    return JSON.stringify({
      ok: true,
      id: entry.id,
      note: "已写入 AI 记忆库，应用「AI 记忆库」页可见。请向用户简短确认记住了什么。",
    });
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** AI 记忆库检索：query 空格分词 AND 匹配；空 query 返回最近记忆 */
async function aiMemoryFindToolExec(argsRaw) {
  const parsed = parseToolArgsJson(argsRaw) ?? {};
  const query = typeof parsed.query === "string" ? parsed.query.trim() : "";
  try {
    const hits = await findAiMemories(query, 30);
    if (!hits.length) {
      return JSON.stringify({
        ok: true,
        query,
        count: 0,
        note: query ? "没有匹配的长期记忆。" : "记忆库还是空的。",
      });
    }
    return JSON.stringify({
      ok: true,
      query,
      count: hits.length,
      text: formatAiMemoriesText(hits),
    });
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function readTodoTasksSnapshotForTool() {
  try {
    const raw = await fs.readFile(TODO_FILE_PATH, "utf8");
    const parsed = raw ? JSON.parse(raw) : {};
    const tasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
    const slim = tasks.map((t) => ({
      id: typeof t.id === "string" ? t.id : "",
      title: typeof t.title === "string" ? t.title : "",
      note: typeof t.note === "string" ? t.note : "",
      completed: Boolean(t.completed),
      awaitingConfirm: Boolean(t.awaitingConfirm),
      createdAt: typeof t.createdAt === "number" ? t.createdAt : 0,
      hasImage: Boolean(
        typeof t.imageDataUrl === "string" && t.imageDataUrl.length > 0,
      ),
    }));
    slim.sort((a, b) => {
      if (a.completed !== b.completed) {
        return a.completed ? 1 : -1;
      }
      return b.createdAt - a.createdAt;
    });
    const done = slim.filter((x) => x.completed).length;
    const take = slim.slice(0, 80);
    const lines = take.map((t) => {
      const flag = t.completed ? "已完成" : t.awaitingConfirm ? "待确认" : "未完成";
      const img = t.hasImage ? "（附图）" : "";
      const note = t.note.trim()
        ? ` | 备注:${String(t.note).trim().replace(/\s+/g, " ").slice(0, 160)}`
        : "";
      return `- [${flag}] ${t.title}${img}${note}`;
    });
    const extra =
      slim.length > take.length ? `\n… 另有 ${slim.length - take.length} 条未列出` : "";
    const textOut = [
      `【待做任务】共 ${slim.length} 项，已完成 ${done} 项。（仅文本摘要；含图任务行末标「附图」，详情让用户在「待做任务」页查看）`,
      ...lines,
      extra.trim(),
    ]
      .filter(Boolean)
      .join("\n");
    return JSON.stringify({
      ok: true,
      updatedAt: parsed.updatedAt ?? null,
      taskCount: slim.length,
      text: textOut,
    });
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return JSON.stringify({
        ok: true,
        taskCount: 0,
        text: "【待做任务】当前无条目（todo-cache 尚未同步或为空）。",
      });
    }
    return JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function readChatHistoryPayloadFromDisk() {
  try {
    const raw = await fs.readFile(CHAT_HISTORY_FILE_PATH, "utf8");
    const parsed = raw ? JSON.parse(raw) : {};
    const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    return {
      version: typeof parsed.version === "number" ? parsed.version : 1,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
      messages,
    };
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return { version: 1, updatedAt: Date.now(), messages: [] };
    }
    throw err;
  }
}

async function writeChatHistoryPayloadToDisk(payload) {
  await ensureChatHistoryDir();
  const result = await casWrite(CHAT_HISTORY_FILE_PATH, undefined, async (currentRev) => {
    const rev = currentRev + 1;
    await writeJsonAtomic(CHAT_HISTORY_FILE_PATH, { ...payload, rev });
    return { rev };
  });
  if (!result.ok) throw new Error("chat history cas failed");
  return result.rev;
}

function summarizeChatMessageForTool(m) {
  const id = typeof m.id === "string" ? m.id : "";
  const role =
    m.role === "assistant" || m.role === "user" || m.role === "sw" || m.role === "tool"
      ? m.role
      : "user";
  const createdAt = typeof m.createdAt === "number" ? m.createdAt : 0;
  const content = typeof m.content === "string" ? m.content : "";
  const previewLen = 320;
  const contentPreview =
    content.length > previewLen ? `${content.slice(0, previewLen)}…` : content;
  return { id, role, createdAt, contentLength: content.length, contentPreview };
}

async function chatHistoryGetToolContent() {
  const payload = await readChatHistoryPayloadFromDisk();
  const messages = payload.messages.map(summarizeChatMessageForTool);
  return JSON.stringify({
    ok: true,
    updatedAt: payload.updatedAt,
    messageCount: messages.length,
    summary:
      "每条消息含唯一 id；删除时向 chat_history_delete_messages 传入 messageIds。用户回合正文前缀 [chat_message_id:…] 与之一致。",
    messages,
  });
}

async function chatHistoryDeleteToolExec(argsRaw) {
  let args = {};
  try {
    const s = argsRaw != null ? String(argsRaw).trim() : "";
    args = s ? JSON.parse(s) : {};
  } catch {
    return {
      toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
      removedIds: [],
    };
  }
  const rawIds = Array.isArray(args.messageIds) ? args.messageIds : [];
  const messageIds = rawIds
    .filter((x) => typeof x === "string" && x.trim())
    .map((x) => String(x).trim());
  if (!messageIds.length) {
    return {
      toolContent: JSON.stringify({ ok: false, error: "messageIds 不能为空" }),
      removedIds: [],
    };
  }
  const removedIds = [];
  const kept = [];
  let existingIds = new Set();
  await casWrite(CHAT_HISTORY_FILE_PATH, undefined, async (currentRev) => {
    const payload = await readChatHistoryPayloadFromDisk();
    existingIds = new Set(
      payload.messages
        .map((m) => (typeof m.id === "string" ? m.id : ""))
        .filter(Boolean),
    );
    const idSet = new Set(messageIds);
    removedIds.length = 0;
    kept.length = 0;
    for (const m of payload.messages) {
      const mid = typeof m.id === "string" ? m.id : "";
      if (mid && idSet.has(mid)) removedIds.push(mid);
      else kept.push(m);
    }
    const rev = currentRev + 1;
    await writeJsonAtomic(CHAT_HISTORY_FILE_PATH, {
      ...payload,
      messages: kept,
      updatedAt: Date.now(),
      rev,
    });
    return { rev };
  });
  const notFoundIds = messageIds.filter((id) => !existingIds.has(id));
  return {
    toolContent: JSON.stringify({
      ok: true,
      removedIds,
      removedCount: removedIds.length,
      requestedCount: messageIds.length,
      notFoundIds,
      remainingCount: kept.length,
      hint: "前端将移除界面上对应 id 的气泡；界面若未同步可让用户切换页面或依赖自动同步。",
    }),
    removedIds,
  };
}

const SESSION_WORKFLOW_READ_MAX = 20000;
const SESSION_WORKFLOW_APPEND_MAX = 12000;

async function readSessionWorkflowMdForTool() {
  try {
    const raw = await fs.readFile(SESSION_WORKFLOW_MD_PATH, "utf8");
    const len = raw.length;
    const truncated = len > SESSION_WORKFLOW_READ_MAX;
    const text = truncated ? raw.slice(-SESSION_WORKFLOW_READ_MAX) : raw;
    return JSON.stringify({
      ok: true,
      path: SESSION_WORKFLOW_MD_PATH,
      charCount: len,
      truncated,
      text,
    });
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return JSON.stringify({
        ok: true,
        path: SESSION_WORKFLOW_MD_PATH,
        charCount: 0,
        truncated: false,
        text: "",
        note: "文件尚未创建；可调用 session_workflow_append 写入第一节。",
      });
    }
    return JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function appendSessionWorkflowMdToolExec(argsRaw) {
  let args = {};
  try {
    const s = argsRaw != null ? String(argsRaw).trim() : "";
    args = s ? JSON.parse(s) : {};
  } catch {
    return JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" });
  }
  const md = typeof args.markdown === "string" ? args.markdown.trim() : "";
  if (!md) {
    return JSON.stringify({ ok: false, error: "markdown 不能为空" });
  }
  if (md.length > SESSION_WORKFLOW_APPEND_MAX) {
    return JSON.stringify({
      ok: false,
      error: `markdown 过长（>${SESSION_WORKFLOW_APPEND_MAX}），请拆成多次追加或精简。`,
    });
  }
  const headingExtra =
    typeof args.heading === "string" && args.heading.trim()
      ? ` · ${args.heading.trim().replace(/[\r\n]+/g, " ").slice(0, 80)}`
      : "";
  const stamp = new Date().toISOString();
  const sectionTitle = `${stamp}${headingExtra}`;

  await fs.mkdir(path.dirname(SESSION_WORKFLOW_MD_PATH), { recursive: true });
  let prior = "";
  let existed = true;
  try {
    prior = await fs.readFile(SESSION_WORKFLOW_MD_PATH, "utf8");
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      existed = false;
      prior = "";
    } else {
      return JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  const header =
    !existed || !prior.trim() ? "# AI 会话流程笔记\n\n" : "";
  const block = `${header}### ${sectionTitle}\n\n${md}\n\n---\n\n`;
  await fs.appendFile(SESSION_WORKFLOW_MD_PATH, block, "utf8");
  return JSON.stringify({
    ok: true,
    path: SESSION_WORKFLOW_MD_PATH,
    sectionTitle,
    appendedChars: block.length,
  });
}

/** 累加各轮 chat/completions 的 usage（与上游账单口径一致） */
function mergeChatUsage(acc, raw) {
  const next = {
    prompt_tokens: acc.prompt_tokens,
    completion_tokens: acc.completion_tokens,
    total_tokens: acc.total_tokens,
  };
  if (!raw || typeof raw !== "object") {
    return next;
  }
  const p = Number(raw.prompt_tokens);
  const c = Number(raw.completion_tokens);
  const t = Number(raw.total_tokens);
  if (Number.isFinite(p)) next.prompt_tokens += p;
  if (Number.isFinite(c)) next.completion_tokens += c;
  if (Number.isFinite(t)) next.total_tokens += t;
  return next;
}

/** ReAct 单步工具执行（原 function calling 逻辑） */
async function postJsonPluginBridge(baseUrl, payload, timeoutMs = 180_000) {
  const raw = JSON.stringify(payload ?? {});
  return new Promise((resolve, reject) => {
    const target = new URL(`${baseUrl.replace(/\/$/, "")}/`);
    const port =
      target.port ||
      (target.protocol === "https:" ? "443" : target.protocol === "http:" ? "80" : "");
    const opt = {
      hostname: target.hostname,
      port: port ? Number(port) : 80,
      path: "/",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(raw, "utf8")),
      },
      timeout: timeoutMs,
    };
    const preq = httpRequest(opt, (pres) => {
      const out = [];
      pres.on("data", (c) => out.push(c));
      pres.on("end", () => {
        const buf = Buffer.concat(out);
        let parsed;
        try {
          parsed = buf.length
            ? JSON.parse(buf.toString("utf8"))
            : { success: false, message: "空响应" };
        } catch {
          parsed = { success: false, message: "插件返回非 JSON" };
        }
        resolve(parsed);
      });
    });
    preq.on("error", reject);
    preq.write(raw);
    preq.end();
  });
}

async function postSwBridge(payload, timeoutMs = 180_000) {
  const ensured = await ensureSwBridge({ bridgeUrl: SW_PLUGIN_BRIDGE_URL });
  if (!ensured.ok) {
    return {
      success: false,
      message: ensured.message || "SolidWorks 桥不可用",
    };
  }
  return postJsonPluginBridge(SW_PLUGIN_BRIDGE_URL, payload, timeoutMs);
}

async function postCadBridge(payload, timeoutMs = 180_000) {
  const ensured = await ensureCadBridge({ bridgeUrl: CAD_BRIDGE_URL });
  if (!ensured.ok) {
    return {
      success: false,
      message: ensured.message || "AutoCAD 桥不可用",
    };
  }
  return postJsonPluginBridge(CAD_BRIDGE_URL, payload, timeoutMs);
}

function parseToolArgsJson(argsRaw) {
  try {
    const s = argsRaw != null ? String(argsRaw).trim() : "";
    return s ? JSON.parse(s) : {};
  } catch {
    return null;
  }
}

/** AI 查询统一插件日志数据库；实际数据由 SolidWorks 插件桥提供，CAD/CAXA 也共用该库。 */
async function readPluginLogsForTool(argsRaw) {
  const parsed = parseToolArgsJson(argsRaw);
  if (!parsed) {
    return JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" });
  }
  const plugin = typeof parsed.plugin === "string" ? parsed.plugin.trim().toLowerCase() : "";
  const query = typeof parsed.query === "string" ? parsed.query.trim().toLowerCase() : "";
  const requestedLimit = Number(parsed.limit);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(200, Math.floor(requestedLimit)))
    : 50;
  try {
    const response = await fetch(`${SW_PLUGIN_BRIDGE_URL}/api/sw-plugin-logs`, {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
    });
    const raw = await response.text();
    if (!response.ok) {
      return JSON.stringify({ ok: false, error: `日志数据库接口 HTTP ${response.status}`, detail: raw.slice(0, 500) });
    }
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) {
      return JSON.stringify({ ok: false, error: "日志数据库接口返回格式错误" });
    }
    const filtered = rows
      .filter((row) => {
        if (!row || typeof row !== "object") return false;
        const item = row;
        if (plugin && String(item.plugin ?? "").toLowerCase() !== plugin) return false;
        if (!query) return true;
        return `${item.plugin ?? ""} ${item.title ?? ""} ${item.callerFolder ?? ""} ${item.localDate ?? ""}`
          .toLowerCase()
          .includes(query);
      })
      .slice(0, limit);
    return JSON.stringify({ ok: true, count: filtered.length, records: filtered });
  } catch (error) {
    return JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      hint: "请确认 SolidWorks 插件桥已启动；统一日志数据库接口为 /api/sw-plugin-logs。",
    });
  }
}

async function executeReActTool(name, argsRaw, toolProgress) {
  const sideEffects = {
    clearChatContext: false,
    removeChatMessageIds: [],
    clientActions: [],
    chatArtifacts: [],
    extraToolTrace: [],
  };

  if (name === "todo_tasks_get") {
    return {
      toolContent: await readTodoTasksSnapshotForTool(),
      sideEffects,
    };
  }

  if (name === "memory_add") {
    return {
      toolContent: await aiMemoryAddToolExec(argsRaw),
      sideEffects,
    };
  }

  if (name === "memory_find") {
    return {
      toolContent: await aiMemoryFindToolExec(argsRaw),
      sideEffects,
    };
  }

  if (name === "clear_chat_context") {
    sideEffects.clearChatContext = true;
    return {
      toolContent: JSON.stringify({
        ok: true,
        clearChatContext: true,
        hint: "前端将仅在保留本轮助手正文的前提下清空历史；请向用户简短确认。",
      }),
      sideEffects,
    };
  }

  if (name === "chat_history_get") {
    return {
      toolContent: await chatHistoryGetToolContent(),
      sideEffects,
    };
  }

  if (name === "chat_history_delete_messages") {
    const { toolContent, removedIds } = await chatHistoryDeleteToolExec(argsRaw);
    sideEffects.removeChatMessageIds = removedIds;
    return { toolContent, sideEffects };
  }

  if (name === "open_local_folder") {
    let parsed = {};
    try {
      const s = argsRaw != null ? String(argsRaw).trim() : "";
      parsed = s ? JSON.parse(s) : {};
    } catch {
      parsed = {};
    }
    const folderPath =
      typeof parsed.folderPath === "string" ? parsed.folderPath.trim() : "";
    const selectItemPath =
      typeof parsed.selectItemPath === "string" ? parsed.selectItemPath.trim() : "";
    let toolContent;
    if (selectItemPath) {
      sideEffects.clientActions.push({ type: "show_item_in_folder", path: selectItemPath });
      toolContent = JSON.stringify({
        ok: true,
        note: "已请求客户端在资源管理器中显示并选中该路径（Electron 下生效）。",
      });
    } else if (folderPath) {
      sideEffects.clientActions.push({ type: "open_folder", path: folderPath });
      toolContent = JSON.stringify({
        ok: true,
        note: "已请求客户端在资源管理器中打开该文件夹（Electron 下生效）。",
      });
    } else {
      toolContent = JSON.stringify({
        ok: false,
        error: "需要非空的 folderPath 或 selectItemPath（绝对路径）。",
      });
    }
    return { toolContent, sideEffects };
  }

  if (name === "session_workflow_get") {
    return {
      toolContent: await readSessionWorkflowMdForTool(),
      sideEffects,
    };
  }

  if (name === "plugin_logs_get") {
    return {
      toolContent: await readPluginLogsForTool(argsRaw),
      sideEffects,
    };
  }

  if (name === "session_workflow_append") {
    return {
      toolContent: await appendSessionWorkflowMdToolExec(argsRaw),
      sideEffects,
    };
  }

  if (name === "sw_open_document") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const documentPath =
      typeof parsed.documentPath === "string" ? parsed.documentPath.trim() : "";
    if (!documentPath) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "documentPath 不能为空" }),
        sideEffects,
      };
    }
    try {
      const bridgeRes = await postSwBridge({
        action: "open_document",
        documentPath,
      });
      return { toolContent: JSON.stringify(bridgeRes), sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_execute_command") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const commandName =
      typeof parsed.commandName === "string" ? parsed.commandName.trim() : "";
    if (!commandName) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "commandName 不能为空" }),
        sideEffects,
      };
    }
    try {
      const allowDialogs = isSingleNewDrwCommandName(commandName);
      const bridgeRes = await postSwBridge(
        allowDialogs
          ? {
              action: "execute_command",
              commandName,
              allowSolidWorksDialogs: true,
              suppressUserDialogs: false,
            }
          : {
              action: "execute_command",
              commandName,
              suppressUserDialogs: true,
            },
        600_000,
      );
      return { toolContent: JSON.stringify(bridgeRes), sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_newdrw_for_part") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const documentPath =
      typeof parsed.documentPath === "string" ? parsed.documentPath.trim() : "";
    if (!documentPath) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "documentPath 不能为空" }),
        sideEffects,
      };
    }
    try {
      const toolContent = await swNewdrwForPartToolExec(documentPath);
      return { toolContent, sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_export_unfold_for_part") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const documentPath =
      typeof parsed.documentPath === "string" ? parsed.documentPath.trim() : "";
    try {
      const toolContent = await swExportUnfoldForPartToolExec(documentPath);
      return { toolContent, sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_set_part_material") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const documentPath =
      typeof parsed.documentPath === "string" ? parsed.documentPath.trim() : "";
    const material = typeof parsed.material === "string" ? parsed.material.trim() : "";
    if (!documentPath || !material) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "documentPath 与 material 均不能为空" }),
        sideEffects,
      };
    }
    try {
      const bridgeRes = await swSetPartMaterialBridge(documentPath, material);
      return {
        toolContent: JSON.stringify({ ok: Boolean(bridgeRes?.success), ...bridgeRes }),
        sideEffects,
      };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_set_part_quantity") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const documentPath =
      typeof parsed.documentPath === "string" ? parsed.documentPath.trim() : "";
    const qtyRaw = Number(parsed.quantity);
    if (!documentPath || !Number.isFinite(qtyRaw) || qtyRaw < 1) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          error: "documentPath 不能为空，quantity 须为至少 1 的整数",
        }),
        sideEffects,
      };
    }
    try {
      const bridgeRes = await swSetPartQuantityBridge(documentPath, Math.floor(qtyRaw));
      return {
        toolContent: JSON.stringify({ ok: Boolean(bridgeRes?.success), ...bridgeRes }),
        sideEffects,
      };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_read_part_drawing_dimensions") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const search = typeof parsed.search === "string" ? parsed.search.trim() : "";
    const limitRaw = Number(parsed.limit);
    const limit =
      Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 500) : 20;
    try {
      const bridgeRes = await postSwBridge({
        action: "read_part_drawing_dimensions",
        search,
        limit,
      });
      return { toolContent: JSON.stringify(bridgeRes), sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_save_chain_plate_to_folder") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    try {
      const toolContent = await swSaveChainPlateToFolderToolExec(parsed);
      const result = parseBridgeJson(toolContent);
      if (result?.destinationFolder) {
        sideEffects.chatArtifacts.push({
          path: result.destinationFolder,
          label: path.basename(result.destinationFolder),
          kind: "folder",
        });
      }
      return { toolContent, sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_mark_painted_parts_batch") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    try {
      const toolContent = await swMarkPaintedPartsBatchToolExec(parsed);
      return { toolContent, sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_mark_painted_part") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    try {
      const toolContent = await swMarkPaintedPartToolExec(parsed);
      return { toolContent, sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_part_sheet_metal_pipeline") {
    if (!isSheetMetalPipelineConfirmedForRequest()) {
      Object.assign(sideEffects, sheetMetalPipelineBlockedSideEffect(name, argsRaw));
      return {
        toolContent: sheetMetalPipelineBlockedToolContent(name),
        sideEffects,
      };
    }
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const documentPath =
      typeof parsed.documentPath === "string" ? parsed.documentPath.trim() : "";
    if (!documentPath) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "documentPath 不能为空" }),
        sideEffects,
      };
    }
    const outputFileName =
      typeof parsed.outputFileName === "string" ? parsed.outputFileName.trim() : "";
    const partProps = parseOptionalSheetMetalPartProps(parsed);
    const onStepComplete =
      typeof toolProgress?.onPipelineStep === "function" ? toolProgress.onPipelineStep : undefined;
    try {
      const toolContent = await swPartSheetMetalPipelineToolExec(
        documentPath,
        outputFileName,
        onStepComplete,
        partProps,
      );
      const result = parseBridgeJson(toolContent);
      if (result?.mergedDwgPath) {
        sideEffects.chatArtifacts.push({
          path: result.mergedDwgPath,
          label: path.basename(result.mergedDwgPath),
          kind: "dwg",
        });
      }
      if (result?.batchDir) {
        sideEffects.chatArtifacts.push({
          path: result.batchDir,
          label: path.basename(result.batchDir),
          kind: "folder",
        });
      }
      sideEffects.extraToolTrace = buildSheetMetalPipelineStepToolTrace(result?.steps);
      return { toolContent, sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "sw_multi_part_sheet_metal_pipeline") {
    if (!isSheetMetalPipelineConfirmedForRequest()) {
      Object.assign(sideEffects, sheetMetalPipelineBlockedSideEffect(name, argsRaw));
      return {
        toolContent: sheetMetalPipelineBlockedToolContent(name),
        sideEffects,
      };
    }
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const rawPaths = parsed.documentPaths;
    const documentPaths = Array.isArray(rawPaths)
      ? rawPaths.map((p) => String(p ?? "").trim()).filter(Boolean)
      : typeof parsed.documentPath === "string"
        ? [parsed.documentPath.trim()]
        : [];
    if (!documentPaths.length) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "documentPaths 不能为空" }),
        sideEffects,
      };
    }
    const batchName = typeof parsed.batchName === "string" ? parsed.batchName.trim() : "";
    if (!batchName) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          error:
            "batchName 必填：请根据零件文件名推断共同产品名（去左/右/侧板等方位词）后再调用",
        }),
        sideEffects,
      };
    }
    const outputRoot = typeof parsed.outputRoot === "string" ? parsed.outputRoot.trim() : "";
    const outputFileName =
      typeof parsed.outputFileName === "string" ? parsed.outputFileName.trim() : "";
    const partProps = parseOptionalSheetMetalPartProps(parsed);
    const onStepComplete =
      typeof toolProgress?.onPipelineStep === "function" ? toolProgress.onPipelineStep : undefined;
    try {
      const toolContent = await swMultiPartSheetMetalPipelineToolExec(
        documentPaths,
        batchName,
        outputRoot,
        outputFileName,
        onStepComplete,
        partProps,
      );
      const result = parseBridgeJson(toolContent);
      if (result?.mergedDwgPath) {
        sideEffects.chatArtifacts.push({
          path: result.mergedDwgPath,
          label: path.basename(result.mergedDwgPath),
          kind: "dwg",
        });
      }
      if (result?.batchDir) {
        sideEffects.chatArtifacts.push({
          path: result.batchDir,
          label: path.basename(result.batchDir),
          kind: "folder",
        });
      }
      sideEffects.extraToolTrace = buildSheetMetalPipelineStepToolTrace(result?.steps);
      return { toolContent, sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  if (name === "calc_sync_belt_teeth") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    return {
      toolContent: executeSyncBeltPitchLengthTool(parsed),
      sideEffects,
    };
  }

  if (name === "calc_socket_head_screw_size") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    return {
      toolContent: executeSocketHeadScrewTool(parsed),
      sideEffects,
    };
  }

  if (name === "calc_washer_outer_diameter") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    return {
      toolContent: executeWasherOuterDiameterTool(parsed),
      sideEffects,
    };
  }

  if (name === "cad_convert_dwg_version") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return { toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }), sideEffects };
    }
    const sourcePath = typeof parsed.sourcePath === "string" ? parsed.sourcePath.trim() : "";
    if (!sourcePath) {
      return { toolContent: JSON.stringify({ ok: false, error: "sourcePath 不能为空" }), sideEffects };
    }
    const body = {
      action: "convert_dwg_version",
      sourcePath,
      documentPath: sourcePath,
      ...(typeof parsed.targetVersion === "string" && parsed.targetVersion.trim()
        ? { targetVersion: parsed.targetVersion.trim() }
        : {}),
      ...(typeof parsed.outputPath === "string" && parsed.outputPath.trim()
        ? { outputPath: parsed.outputPath.trim() }
        : {}),
    };
    try {
      const bridgeRes = await postCadBridge(body, 600_000);
      if (typeof bridgeRes?.outputPath === "string" && bridgeRes.outputPath.trim()) {
        sideEffects.chatArtifacts.push({
          path: bridgeRes.outputPath.trim(),
          label: path.basename(bridgeRes.outputPath.trim()),
          kind: "dwg",
        });
      }
      return { toolContent: JSON.stringify(bridgeRes), sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({ ok: false, success: false, message: err instanceof Error ? err.message : String(err) }),
        sideEffects,
      };
    }
  }

  if (name === "cad_execute_command") {
    const parsed = parseToolArgsJson(argsRaw);
    if (!parsed) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "arguments 不是合法 JSON" }),
        sideEffects,
      };
    }
    const commandName =
      typeof parsed.commandName === "string" ? parsed.commandName.trim() : "";
    if (!commandName) {
      return {
        toolContent: JSON.stringify({ ok: false, error: "commandName 不能为空" }),
        sideEffects,
      };
    }
    const body = { action: "execute_command", commandName };
    if (typeof parsed.folderPath === "string" && parsed.folderPath.trim()) {
      body.folderPath = parsed.folderPath.trim();
    }
    if (typeof parsed.outputPath === "string" && parsed.outputPath.trim()) {
      body.outputPath = parsed.outputPath.trim();
    }
    if (typeof parsed.documentPath === "string" && parsed.documentPath.trim()) {
      body.documentPath = parsed.documentPath.trim();
    }
    try {
      const bridgeRes = await postCadBridge(body, 600_000);
      if (
        commandName.toLowerCase() === "mergedwg" &&
        typeof bridgeRes?.outputPath === "string" &&
        bridgeRes.outputPath.trim()
      ) {
        sideEffects.chatArtifacts.push({
          path: bridgeRes.outputPath.trim(),
          label: path.basename(bridgeRes.outputPath.trim()),
          kind: "dwg",
        });
      }
      return { toolContent: JSON.stringify(bridgeRes), sideEffects };
    } catch (err) {
      return {
        toolContent: JSON.stringify({
          ok: false,
          success: false,
          message: err instanceof Error ? err.message : String(err),
        }),
        sideEffects,
      };
    }
  }

  return {
    toolContent: JSON.stringify({ ok: false, error: `未知工具: ${name}` }),
    sideEffects,
  };
}

async function fetchDeepSeekCompletionStream(apiMessages, onAccumulated) {
  const upstream = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify({
      model: DEEPSEEK_MODEL,
      messages: apiMessages,
      stream: true,
    }),
  });

  if (!upstream.ok) {
    throw new Error((await upstream.text()) || `DeepSeek HTTP ${upstream.status}`);
  }

  const reader = upstream.body?.getReader();
  if (!reader) {
    throw new Error("DeepSeek 流式响应不可用");
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  let usageAcc = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let obj;
      try {
        obj = JSON.parse(data);
      } catch {
        continue;
      }
      if (obj?.usage && typeof obj.usage === "object") {
        usageAcc = obj.usage;
      }
      const delta = obj?.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta) {
        accumulated += delta;
        onAccumulated(accumulated);
      }
    }
  }

  return { content: accumulated, usage: usageAcc };
}

function beginNdjsonChatResponse(res) {
  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache",
    "Access-Control-Allow-Origin": ALLOW_ORIGIN,
  });
}

/** ReAct 多轮推理 NDJSON 流：toolTrace / pipelineStep / chatArtifact / assistantDelta / done */
async function completeChatWithAgentToolsStream(res, initialMessages) {
  beginNdjsonChatResponse(res);
  const toolProgress = {
    onPipelineStep: (step) => {
      writeNdjsonLine(res, {
        event: "pipelineStep",
        step: buildPipelineStepEvent(step),
      });
      if (typeof res.flush === "function") {
        res.flush();
      }
    },
  };

  const emitProgress = (event) => {
    if (event.type === "toolTrace" && event.item) {
      writeNdjsonLine(res, { event: "toolTrace", item: event.item });
    } else if (event.type === "chatArtifact" && event.artifact) {
      writeNdjsonLine(res, { event: "chatArtifact", artifact: event.artifact });
    } else if (event.type === "assistantDelta" && event.delta) {
      writeNdjsonLine(res, { event: "assistantDelta", delta: event.delta });
    }
    if (typeof res.flush === "function") {
      res.flush();
    }
  };

  try {
    const result = await completeChatWithReAct({
      initialMessages,
      knownToolNames: getAgentToolNames(),
      fetchCompletionStream: (messages, onAccumulated) =>
        fetchDeepSeekCompletionStream(messages, onAccumulated),
        executeTool: async (name, argsRaw) => {
          const { toolContent, sideEffects } = await executeReActTool(
            name,
            argsRaw,
            toolProgress,
          );
          return { toolContent, sideEffects };
        },
        onProgress: emitProgress,
      });
    writeNdjsonLine(res, { event: "done", ...result });
  } catch (err) {
    writeNdjsonLine(res, {
      event: "error",
      message: err instanceof Error ? err.message : String(err),
    });
  }
  res.end();
}

/** 无 tools 单次补全 NDJSON 流（assistantDelta + done） */
async function completeChatPlainStream(res, initialMessages) {
  beginNdjsonChatResponse(res);
  try {
    let lastEmittedLen = 0;
    const { content, usage } = await fetchDeepSeekCompletionStream(initialMessages, (accumulated) => {
      const text = String(accumulated ?? "").trim();
      if (text.length > lastEmittedLen) {
        writeNdjsonLine(res, { event: "assistantDelta", delta: text.slice(lastEmittedLen) });
        lastEmittedLen = text.length;
        if (typeof res.flush === "function") {
          res.flush();
        }
      }
    });
    const displayText = String(content ?? "").trim() || "（无回复内容）";
    const finished = {
      reply: displayText,
      toolTrace: [],
      usage: mergeChatUsage({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }, usage),
    };
    writeNdjsonLine(res, {
      event: "done",
      reply: finished.reply,
      toolTrace: [],
      usage: finished.usage,
    });
  } catch (err) {
    writeNdjsonLine(res, {
      event: "error",
      message: err instanceof Error ? err.message : String(err),
    });
  }
  res.end();
}

/** ReAct 文本格式多轮推理（替代 OpenAI function calling） */
async function completeChatWithAgentTools(initialMessages) {
  async function fetchCompletion(apiMessages) {
    const upstream = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages: apiMessages,
        stream: false,
      }),
    });

    const raw = await upstream.text();
    if (!upstream.ok) {
      throw new Error(raw || `DeepSeek HTTP ${upstream.status}`);
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error("DeepSeek 返回非 JSON");
    }

    const content = data?.choices?.[0]?.message?.content?.toString() ?? "";
    return { content, usage: data?.usage };
  }

  return completeChatWithReAct({
    initialMessages,
    knownToolNames: getAgentToolNames(),
    fetchCompletion,
    executeTool: async (name, argsRaw) => {
      const { toolContent, sideEffects } = await executeReActTool(name, argsRaw);
      return { toolContent, sideEffects };
    },
  });
}

/** 上次成功的免费模型（按视觉/文本分别记）下次排第一：免费模型上下架/限流频繁，
 *  命中过一次的优先复用；只记 :free 赢家，付费兜底成功不抢免费优先位。 */
const plainLastGood = { vision: null, text: null };
const plainKeyOf = (u) => `${u.url}|${u.apiKey}|${u.model}`;

/** 无 tools 单次补全：上游候选链按序尝试，失败（网络/HTTP/超时）自动换下一家 */
async function completeChatPlain(initialMessages) {
  const chain = await pickUpstreamChatChain(initialMessages);
  const kind = messagesUseVision(initialMessages) ? "vision" : "text";
  const lastGood = plainLastGood[kind];
  if (lastGood) {
    const idx = chain.findIndex((u) => plainKeyOf(u) === lastGood);
    if (idx > 0) chain.unshift(chain.splice(idx, 1)[0]);
  }
  const reasoningEffort = chatRequestContext.getStore()?.reasoningEffort;
  let lastError = null;
  for (let i = 0; i < chain.length; i++) {
    const up = chain[i];
    try {
      const upstream = await fetch(up.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${up.apiKey}`,
          ...(up.extraHeaders || {}),
        },
        body: JSON.stringify({
          model: up.model,
          messages: initialMessages,
          stream: false,
          ...(reasoningEffort && up.allowReasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        }),
        signal: AbortSignal.timeout(120_000),
      });

      const raw = await upstream.text();
      if (!upstream.ok) {
        throw new Error(raw || `${up.label} HTTP ${upstream.status}`);
      }

      let content = "";
      let usageAcc = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
      try {
        const data = JSON.parse(raw);
        content = data?.choices?.[0]?.message?.content?.toString() ?? "";
        usageAcc = mergeChatUsage(usageAcc, data?.usage);
      } catch {
        content = raw;
      }

      // HTTP 200 但正文为空（免费模型常见：视觉不支持/内容被吞）→ 视为失败换下一家，
      // 否则陪玩会拿到「（无回复内容）」当成功回复
      const text = content.trim();
      if (!text) {
        throw new Error(`${up.label} 返回空内容`);
      }
      if (i > 0) {
        console.log(`[chat-proxy] plain 上游回退成功：${up.label}（前面 ${i} 家失败）`);
      }
      if (String(up.model).endsWith(":free")) {
        plainLastGood[kind] = plainKeyOf(up);
      }
      return {
        reply: text,
        toolTrace: [],
        usage: usageAcc,
        model: up.label,
      };
    } catch (e) {
      lastError = e;
      console.error(
        `[chat-proxy] plain 上游 ${up.label} 失败${i + 1 < chain.length ? "，切换下一家" : ""}:`,
        e instanceof Error ? e.message : e,
      );
    }
  }
  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`chat 上游全部失败（${chain.map((u) => u.label).join(" → ")}）：${msg}`);
}

const server = createServer(async (req, res) => {
  // Capacitor APK（https://localhost 源）等跨域客户端访问 /api：统一放开 CORS
  // （ALLOW_ORIGIN 默认 *，可 env 覆盖；handler 自己 writeHead 的头照常生效，setHeader 未发出的会被合并）
  {
    const corsPath = String(req.url || "").split(/[?#]/)[0];
    if (corsPath.startsWith("/api/")) {
      res.setHeader("Access-Control-Allow-Origin", ALLOW_ORIGIN);
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    }
  }
  if (await handleHinaStory(req, res)) return;
  if (await handleCustomStory(req, res)) return;
  if (await handleFeudalExact(req, res)) return;
  if (await handleHexapodSimulation(req, res)) return;
  if (await handleHexapod(req, res)) return;
  if (await handleQuadSimulation(req, res)) return;
  if (await handleQuad(req, res)) return;
  if (await handleCompanion(req, res)) return;
  if (await handleTeacher(req, res)) return;
  if (await handleEndfield(req, res)) return;
  if (await handleSupervisorAgent(req, res)) return;
  if (handleSkyrimLive(req, res)) return;
  if (await handleSkyrimAi(req, res)) return;
  if (await handleMusicRoom(req, res)) return;
  if (await handleCoursePicker(req, res)) return;
  if (await handleMechVideoWatch(req, res)) return;
  if (await handleKancolleFleet(req, res)) return;
  if (await handleSimpleRobot(req, res)) return;
  if (await handleHexabot(req, res)) return;
  if (await handleGameBuddy(req, res)) return;
  if (await handleDevinAgent(req, res)) return;
  if (await handleBuildAgent(req, res)) return;
  if (await handleBiliMsg(req, res)) return;
  if (await handleEmail163(req, res)) return;
  if (await handleIfreeTodo(req, res)) return;
  if (await handleRadarTeach(req, res)) return;
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": ALLOW_ORIGIN,
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    });
    res.end();
    return;
  }

  if (req.method === "GET" && String(req.url || "").split(/[?#]/)[0] === "/api/arxiv-cad") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const dateKey = requestUrl.searchParams.get("date") || "";
      const startDate = requestUrl.searchParams.get("startDate") || dateKey;
      const endDate = requestUrl.searchParams.get("endDate") || dateKey;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        json(res, 400, { message: "date/startDate/endDate 参数必须是 YYYY-MM-DD" });
        return;
      }
      const compactStartDate = startDate.replace(/-/g, "");
      const compactEndDate = endDate.replace(/-/g, "");
      const searchQuery = `(all:"computer-aided design" OR all:"computer aided design") AND submittedDate:[${compactStartDate}0000 TO ${compactEndDate}2359]`;
      const upstreamUrl = new URL("https://export.arxiv.org/api/query");
      upstreamUrl.searchParams.set("search_query", searchQuery);
      upstreamUrl.searchParams.set("start", "0");
      upstreamUrl.searchParams.set("max_results", "50");
      upstreamUrl.searchParams.set("sortBy", "submittedDate");
      upstreamUrl.searchParams.set("sortOrder", "descending");
      const upstream = await fetch(upstreamUrl, {
        headers: { Accept: "application/atom+xml" },
        signal: AbortSignal.timeout(15_000),
      });
      const body = await upstream.text();
      res.writeHead(upstream.status, {
        "Content-Type": "application/atom+xml; charset=utf-8",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
      });
      res.end(body);
    } catch (error) {
      json(res, 502, { message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if (req.method === "GET" && String(req.url || "").split(/[?#]/)[0] === "/api/arxiv-dict") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const word = (requestUrl.searchParams.get("word") || "").trim();
      if (!word || word.length > 60 || !/^[A-Za-z][A-Za-z' -]*$/.test(word)) {
        json(res, 400, { success: false, message: "word 参数必须是英文单词或短语" });
        return;
      }
      const entry = await lookupEcdictEntry(word);
      if (!entry) {
        json(res, 200, { success: true, found: false });
        return;
      }
      json(res, 200, { success: true, found: true, ...entry });
    } catch (error) {
      json(res, 502, { success: false, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if (req.method === "GET" && String(req.url || "").split(/[?#]/)[0] === "/api/arxiv-translate") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const text = (requestUrl.searchParams.get("text") || "").trim();
      if (!text || text.length > 4000) {
        json(res, 400, { success: false, message: "text 参数必填且不超过 4000 字符" });
        return;
      }
      try {
        const translation = await callSenseNovaChat([
          {
            role: "system",
            content:
              "你是一本严谨的英汉学术词典，服务于 arXiv 论文阅读。对英文单词或短语：第一行给音标（没把握就省略），随后按词性列出 2-4 个常用中文释义，最后一行以「语境义：」开头给出结合学术论文语境的解释。对完整句子或段落：直接给出通顺、符合学术语感的中文翻译。只输出结果本身，不要重复原文，不要任何客套或说明。",
          },
          { role: "user", content: text },
        ]);
        json(res, 200, { success: true, translation });
      } catch (error) {
        json(res, error?.statusCode ?? 502, {
          success: false,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } catch (error) {
      json(res, 502, { success: false, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if (req.method === "POST" && String(req.url || "").split(/[?#]/)[0] === "/api/arxiv-ask") {
    try {
      const body = JSON.parse(((await readRawBody(req))?.toString("utf8") || "{}"));
      const question = typeof body.question === "string" ? body.question.trim() : "";
      const context = typeof body.context === "string" ? body.context.trim() : "";
      const history = Array.isArray(body.history)
        ? body.history
            .filter(
              (item) =>
                item &&
                typeof item === "object" &&
                typeof item.content === "string" &&
                (item.role === "user" || item.role === "assistant"),
            )
            .slice(-8)
            .map((item) => ({ role: item.role, content: item.content.slice(0, 4000) }))
        : [];
      if (!question) {
        json(res, 400, { success: false, message: "question 必填" });
        return;
      }
      const maxContext = 120_000;
      const trimmedContext = context.length > maxContext ? `${context.slice(0, maxContext)}\n（……全文过长已截断）` : context;
      const messages = [
        {
          role: "system",
          content:
            "你是 arXiv 论文阅读助手。只依据用户提供的论文内容回答问题和做总结；论文内容里没有的信息要直说「论文中未提及」，不要编造。用简体中文回答，回答尽量简洁、要点化。公式和数学符号一律用纯文本写（如 dk = 64、d_model = 512），不要使用 LaTeX 语法、$ 符号或 \\ 命令。",
        },
        {
          role: "user",
          content: `【论文全文内容】\n${trimmedContext}`,
        },
        { role: "assistant", content: "好的，我会只依据这篇论文的内容来回答你的问题。" },
        ...history,
        { role: "user", content: question },
      ];
      try {
        const reply = await callSenseNovaChat(messages, { maxTokens: 3000, temperature: 0.3, timeoutMs: 60_000 });
        json(res, 200, { success: true, reply });
      } catch (error) {
        json(res, error?.statusCode ?? 502, {
          success: false,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } catch (error) {
      json(res, 502, { success: false, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if (req.method === "GET" && String(req.url || "").split(/[?#]/)[0] === "/api/arxiv-image") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      let target;
      try {
        target = new URL(requestUrl.searchParams.get("url") || "");
      } catch {
        target = null;
      }
      const hostOk =
        target &&
        target.protocol === "https:" &&
        ["arxiv.org", "www.arxiv.org", "export.arxiv.org"].includes(target.hostname);
      if (!hostOk) {
        json(res, 400, { success: false, message: "仅支持 arxiv.org 的图片地址" });
        return;
      }
      const upstream = await fetch(target, {
        headers: { "User-Agent": "work-project-assistant/1.0 (arxiv reader)" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!upstream.ok) {
        json(res, upstream.status === 404 ? 404 : 502, {
          success: false,
          message: `arXiv 图片请求失败（HTTP ${upstream.status}）`,
        });
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(200, {
        "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
        // arXiv 插图地址按论文版本固定，可让浏览器长期缓存
        "Cache-Control": "public, max-age=604800, immutable",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
      });
      res.end(buf);
    } catch (error) {
      json(res, 502, { success: false, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if (req.method === "GET" && String(req.url || "").split(/[?#]/)[0] === "/api/arxiv-content") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const paperId = normalizeArxivPaperId(requestUrl.searchParams.get("id") || "");
      if (!paperId) {
        json(res, 400, { success: false, message: "缺少有效的 arXiv id（如 2401.12345 或完整 abs 链接）" });
        return;
      }
      const metaParser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        trimValues: true,
        parseTagValue: false,
      });
      const metaUrl = new URL("https://export.arxiv.org/api/query");
      metaUrl.searchParams.set("id_list", paperId);
      metaUrl.searchParams.set("max_results", "1");
      const metaRes = await fetch(metaUrl, {
        headers: { Accept: "application/atom+xml" },
        signal: AbortSignal.timeout(15_000),
      });
      const metaFeed = metaParser.parse(await metaRes.text())?.feed ?? {};
      const metaEntry = Array.isArray(metaFeed.entry) ? metaFeed.entry[0] : metaFeed.entry;
      const asTrimText = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
      const asTrimList = (value) =>
        (Array.isArray(value) ? value : value == null ? [] : [value])
          .map((item) => asTrimText(item && typeof item === "object" ? item.name : item))
          .filter(Boolean);
      const meta = {
        title: asTrimText(metaEntry?.title),
        summary: asTrimText(metaEntry?.summary),
        authors: asTrimList(metaEntry?.author),
        categories: (Array.isArray(metaEntry?.category) ? metaEntry.category : metaEntry?.category ? [metaEntry.category] : [])
          .map((item) => asTrimText(item && typeof item === "object" ? item["@_term"] : item))
          .filter(Boolean),
        published: asTrimText(metaEntry?.published),
      };
      const pageFetchInit = {
        headers: { "User-Agent": "work-project-assistant/1.0 (arxiv reader)" },
        signal: AbortSignal.timeout(20_000),
        redirect: "follow",
      };
      let kind = "fulltext";
      let pageRes = await fetch(`https://arxiv.org/html/${paperId}`, pageFetchInit);
      if (!pageRes.ok) {
        kind = "abs";
        pageRes = await fetch(`https://arxiv.org/abs/${paperId}`, pageFetchInit);
      }
      if (!pageRes.ok) {
        json(res, 502, { success: false, message: `arXiv 页面请求失败（HTTP ${pageRes.status}）` });
        return;
      }
      json(res, 200, {
        success: true,
        id: paperId,
        kind,
        html: await pageRes.text(),
        finalUrl: pageRes.url || `https://arxiv.org/abs/${paperId}`,
        absUrl: `https://arxiv.org/abs/${paperId}`,
        pdfUrl: `https://arxiv.org/pdf/${paperId}`,
        ...meta,
      });
    } catch (error) {
      json(res, 502, { success: false, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  const codeSyncPath = String(req.url || "").split(/[?#]/)[0];
  if (codeSyncPath === "/api/code-sync/events" || codeSyncPath === "/api/code-sync/manifest" || codeSyncPath === "/api/code-sync/file" || codeSyncPath === "/api/code-sync/agent/file") {
    const requestUrl = new URL(req.url || "", "http://127.0.0.1");
    const projectId = requestUrl.searchParams.get("projectId") || "";
    const cfg = await readCodeSyncServerConfig();
    if (!codeSyncAuthorized(req, cfg, projectId)) {
      json(res, 401, { success: false, message: "代码同步服务未配置" });
      return;
    }
    await ensureCodeSyncWatcher(cfg);
    if (codeSyncPath === "/api/code-sync/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
      });
      res.write(`retry: 3000\ndata: {"at":${Date.now()}}\n\n`);
      codeSyncSubscribers.add(res);
      req.on("close", () => codeSyncSubscribers.delete(res));
      return;
    }
    if (codeSyncPath === "/api/code-sync/manifest") {
      try {
        json(res, 200, { success: true, projectId: cfg.projectId, files: await listCodeSyncFiles(cfg.root) });
      } catch (err) {
        json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }
    if (codeSyncPath === "/api/code-sync/agent/file") {
      const fullPath = resolveCodeSyncFile(cfg.root, requestUrl.searchParams.get("path"));
      if (!fullPath) {
        json(res, 400, { success: false, message: "文件路径无效" });
        return;
      }
      if (req.method === "DELETE") {
        try {
          await fs.unlink(fullPath);
          publishCodeSyncEvent();
          json(res, 200, { success: true });
        } catch (err) {
          if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
            json(res, 200, { success: true });
            return;
          }
          json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      if (req.method !== "PUT" && req.method !== "POST") {
        json(res, 405, { success: false, message: "仅支持 PUT/DELETE" });
        return;
      }
      try {
        await fs.mkdir(path.dirname(fullPath), { recursive: true });
        const body = await readRawBody(req);
        await fs.writeFile(fullPath, body);
        publishCodeSyncEvent();
        json(res, 200, { success: true, size: body.length });
      } catch (err) {
        json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }
    const fullPath = resolveCodeSyncFile(cfg.root, requestUrl.searchParams.get("path"));
    if (!fullPath) {
      json(res, 400, { success: false, message: "文件路径无效" });
      return;
    }
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) throw new Error("不是文件");
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(stat.size),
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
      });
      res.end(await fs.readFile(fullPath));
    } catch (err) {
      json(res, 404, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "GET" && codeSyncPath === "/api/code-sync/status") {
    const cfg = await readCodeSyncServerConfig();
    const requestUrl = new URL(req.url || "", "http://127.0.0.1");
    if (!codeSyncAuthorized(req, cfg, requestUrl.searchParams.get("projectId") || "")) {
      json(res, 401, { success: false, message: "代码同步服务未配置" });
      return;
    }
    const tunnel = await getBomTunnelStatus(PROJECT_ROOT);
    json(res, 200, { success: true, tunnel });
    return;
  }

  if (req.method === "POST" && codeSyncPath === "/api/code-sync/control") {
    const cfg = await readCodeSyncServerConfig();
    const requestUrl = new URL(req.url || "", "http://127.0.0.1");
    if (!codeSyncAuthorized(req, cfg, requestUrl.searchParams.get("projectId") || "")) {
      json(res, 401, { success: false, message: "代码同步服务未配置" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      if (body?.action !== "tunnel-status" && body?.action !== "tunnel-reconnect" && body?.action !== "restart-t") {
        json(res, 400, { success: false, message: "只允许 tunnel-status / tunnel-reconnect / restart-t" });
        return;
      }
      if (body.action === "tunnel-status") {
        json(res, 200, { success: true, tunnel: await getBomTunnelStatus(PROJECT_ROOT) });
        return;
      }
      if (body.action === "restart-t") {
        const gitPull = Boolean(body.gitPull);
        const result = spawnRestartTPs1(PROJECT_ROOT, { gitPull });
        json(res, 202, {
          success: true,
          ...result,
          message: result.alreadyQueued
            ? "已有一次重启在排队，请稍候。"
            : gitPull
              ? "已接受：约 2 秒后 git pull，再重启 t.ps1。当前连接即将断开。"
              : "已接受：约 2 秒后重启 t.ps1（重新编译并拉起隧道）。当前连接即将断开。",
        });
        return;
      }
      const result = await reconnectBomTunnel(PROJECT_ROOT);
      json(res, result.ok ? 200 : 502, result);
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (await handleFeudal3dApi(req, res)) return;

  if (req.method === "GET" && req.url === "/api/agent-tools") {
    /** 供「AI 工作流程」页展示原 AI 窗口（ReAct）可调用的工具目录 */
    json(res, 200, {
      success: true,
      tools: AGENT_TOOLS.map((tool) => ({
        name: tool?.function?.name ?? "",
        description: tool?.function?.description ?? "",
        parameters: tool?.function?.parameters ?? {},
      })).filter((tool) => tool.name),
    });
    return;
  }

  // 记忆代码库（ai-tools/memory）：/duihua 对话写成的 TypeScript 文档，本页只读查看
  if (String(req.url || "").split(/[?#]/)[0] === "/api/code-chat-memory") {
    const name = new URL(req.url, "http://localhost").searchParams.get("name") ?? "";
    try {
      if (req.method === "GET" && !name) {
        json(res, 200, {
          success: true,
          dir: getAiToolsMemoryDir(),
          items: await listAiToolsMemories(),
        });
        return;
      }
      if (req.method === "GET") {
        const doc = await readAiToolsMemory(name);
        if (!doc) {
          json(res, 404, { success: false, message: "没有这份记忆文档" });
          return;
        }
        json(res, 200, { success: true, ...doc });
        return;
      }
      json(res, 405, { success: false, message: "只支持 GET（只读，写入走 /duihua 流程）" });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 日程表：Electron「日程表」页 web 版读写 <my_data>/daily_schedule/YYYY-MM-DD.json
  //（Electron 端不走这里，直读文件；ZCode 会话按 AGENTS.md 约定写同一目录）
  if ((req.method === "GET" || req.method === "PUT") && String(req.url || "").split(/[?#]/)[0] === "/api/daily-schedule") {
    if (req.method === "GET") {
      const date = new URL(req.url, "http://localhost").searchParams.get("date") ?? "";
      const result = await readDailySchedule(date);
      if (!result.ok) {
        json(res, 400, { success: false, message: result.reason });
        return;
      }
      json(res, 200, {
        success: true,
        exists: result.exists,
        dir: result.dir,
        path: result.path,
        schedule: result.schedule ?? null,
      });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = await writeDailySchedule(body?.schedule);
      if (!result.ok) {
        json(res, 400, { success: false, message: result.reason });
        return;
      }
      json(res, 200, { success: true, dir: result.dir, path: result.path });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 日程「当期目标」列表：daily_schedule/goal.json，日程弹窗头部逐条徽章展示
  if ((req.method === "GET" || req.method === "PUT") && String(req.url || "").split(/[?#]/)[0] === "/api/schedule-goal") {
    if (req.method === "GET") {
      const result = await readScheduleGoals();
      if (!result.ok) {
        json(res, 500, { success: false, message: result.reason });
        return;
      }
      json(res, 200, { success: true, goals: result.goals, links: result.links ?? [] });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = await writeScheduleGoals(body?.goals, body?.links);
      if (!result.ok) {
        json(res, 400, { success: false, message: result.reason });
        return;
      }
      json(res, 200, { success: true, dir: result.dir, path: result.path });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if ((req.method === "GET" || req.method === "PUT") && req.url === "/api/chat-config") {
    if (req.method === "GET") {
      json(res, 200, {
        success: true,
        configured: Boolean(DEEPSEEK_API_KEY),
        masked: DEEPSEEK_API_KEY ? `********${DEEPSEEK_API_KEY.slice(-4)}` : "",
      });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const apiKey = String(body?.apiKey || "").trim();
      if (apiKey.length > 500) {
        json(res, 400, { success: false, message: "DeepSeek API Key 格式无效" });
        return;
      }
      await fs.mkdir(path.dirname(DEEPSEEK_CONFIG_PATH), { recursive: true });
      await fs.writeFile(DEEPSEEK_CONFIG_PATH, JSON.stringify({ apiKey }, null, 2) + "\n", "utf8");
      DEEPSEEK_API_KEY = apiKey;
      json(res, 200, {
        success: true,
        configured: Boolean(apiKey),
        masked: apiKey ? `********${apiKey.slice(-4)}` : "",
      });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if ((req.method === "GET" || req.method === "PUT") && req.url === "/api/zcode-config") {
    if (req.method === "GET") {
      json(res, 200, {
        success: true,
        configured: Boolean(ZCODE_API_KEY),
        masked: ZCODE_API_KEY ? `********${ZCODE_API_KEY.slice(-4)}` : "",
        model: ZCODE_MODEL,
        baseUrl: ZCODE_API_BASE,
      });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const apiKey = String(body?.apiKey || "").trim();
      if (apiKey.length > 500) {
        json(res, 400, { success: false, message: "ZCode API Key 格式无效" });
        return;
      }
      await fs.mkdir(path.dirname(ZCODE_CONFIG_PATH), { recursive: true });
      await fs.writeFile(ZCODE_CONFIG_PATH, JSON.stringify({ apiKey }, null, 2) + "\n", "utf8");
      ZCODE_API_KEY = apiKey;
      json(res, 200, {
        success: true,
        configured: Boolean(apiKey),
        masked: apiKey ? `********${apiKey.slice(-4)}` : "",
        model: ZCODE_MODEL,
        baseUrl: ZCODE_API_BASE,
      });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/access-info") {
    const lanAddresses = listLanIpv4Addresses();
    json(res, 200, {
      appName: "工作项目助手",
      appVersion: readAppPackageVersion(),
      codeVersion: await readGitCodeVersion(),
      host: HOST,
      port: PORT,
      lanAddresses,
      localhostUrl: `http://127.0.0.1:${PORT}`,
      lanUrls: buildHttpUrls(PORT, "", lanAddresses),
      services: [
        {
          id: "chat-proxy",
          name: "LLM 代理 (chat-proxy)",
          port: PORT,
          lanAccessible: HOST !== "127.0.0.1" && HOST !== "localhost",
          localhostUrl: `http://127.0.0.1:${PORT}`,
          lanUrls: buildHttpUrls(PORT, "", lanAddresses),
          paths: ["/api/chat", "/api/chat-upload", "/api/chat-extract-zip", "/api/chat-artifact", "/api/chat-artifact-copy", "/api/chat-history", "/api/graph", "/api/image-vector", "/api/part-drawing-dimensions", "/api/part-drawing-dimension-thumbnail", "/api/benddim-visualizations", "/api/benddim-visualization-image", "/api/part-drawing-dimension-file", "/api/db-proxy-forward", "/api/assembly-bom-list", "/api/assembly-bom-detail", "/api/assembly-bom-sync-from-excel", "/api/assembly-bom-compute-paint-bom", "/api/assembly-bom-thumbnail", "/api/assembly-bom-item-thumbnail", "/api/part-bom-exports", "/api/part-bom-set-complete", "/api/part-bom-query-by-excel", "/api/part-bom-sync-from-excel", "/api/part-bom-update-production-status", "/api/part-bom-mark-category-status", "/api/part-bom-material-aggregate", "/api/part-bom-machine-catalog-aggregate", "/api/whole-machine-registry", "/api/part-inventory", "/api/part-inventory/ping", "/api/part-inventory/ensure-table", "/api/part-inventory/upsert", "/api/part-inventory/adjust", "/api/part-inventory/set", "/api/part-inventory/delete", "/api/manual-material-prep", "/api/manual-material-prep/events", "/api/manual-material-prep/thumbnails", "/api/manual-material-prep/machines", "/api/manual-material-prep/capacity", "/api/manual-material-prep/upsert", "/api/manual-material-prep/set", "/api/manual-material-prep/delete", "/api/restart-t", "/api/git-pull", "/api/git-push", "/api/git-log", "/api/build-web", "/api/daily-schedule", "/api/fleet/heartbeat", "/api/fleet/machines", "/api/fleet/command", "/api/supervisor/status", "/api/supervisor/start", "/api/supervisor/stop", "/api/supervisor/capture-now", "/api/supervisor/snapshot", "/api/music-room/state", "/api/music-room/pick", "/api/music-room/play", "/api/music-room/ended", "/api/music-room/stop", "/api/music-room/auto-next", "/api/music-room/message", "/api/music-room/quiz-event", "/api/music-room/supervisor-say", "/api/music-room/bili-search", "/api/music-room/rate", "/api/story/status", "/api/story/chat"],
          note: "局域网设备可经此地址调用 AI 对话、图谱、向量库等 API（须本机已启动 chat-proxy）。",
        },
        {
          id: "sw-plugin",
          name: "SolidWorks 插件桥",
          port: 8789,
          lanAccessible: false,
          localhostUrl: SW_PLUGIN_BRIDGE_URL,
          lanUrls: [],
          note: "仅本机 SolidWorks 插件监听，不对外网卡开放。",
        },
        {
          id: "ptools",
          name: "Python (ptools) 命令桥",
          port: 8790,
          lanAccessible: false,
          localhostUrl: PTOOLS_BRIDGE_URL,
          lanUrls: [],
          note: "仅本机监听。",
        },
        {
          id: "caxa",
          name: "CAXA 命令桥",
          port: 8791,
          lanAccessible: false,
          localhostUrl: CAXA_BRIDGE_URL,
          lanUrls: [],
          note: "仅本机 CAXA 插件监听。",
        },
        {
          id: "cad",
          name: "AutoCAD 命令桥",
          port: 8792,
          lanAccessible: false,
          localhostUrl: CAD_BRIDGE_URL,
          lanUrls: [],
          note: "仅本机 AutoCAD 插件监听。",
        },
      ],
    });
    return;
  }

  if (req.method === "GET" && req.url === "/api/bom-tunnel-status") {
    try {
      const status = await getBomTunnelStatus(PROJECT_ROOT);
      json(res, 200, status);
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/bom-tunnel-reconnect") {
    try {
      const result = await reconnectBomTunnel(PROJECT_ROOT);
      json(res, result.ok ? 200 : 502, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/feudal-tunnel-status") {
    try {
      const status = await getFeudalTunnelStatus(PROJECT_ROOT);
      json(res, 200, status);
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/feudal-tunnel-reconnect") {
    try {
      const result = await reconnectFeudalTunnel(PROJECT_ROOT);
      json(res, result.ok ? 200 : 502, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  const restartTPath = String(req.url || "").split(/[?#]/)[0];
  if (req.method === "GET" && restartTPath === "/api/restart-t") {
    json(res, 200, {
      ok: true,
      method: "POST",
      hint: "POST { gitPull?: boolean }：约 2 秒后可选 git pull，再重启 t.ps1（杀掉 dev/隧道并重新 build:web）。",
    });
    return;
  }

  if (req.method === "POST" && restartTPath === "/api/restart-t") {
    try {
      const body = await readJsonBody(req);
      const gitPull = Boolean(body?.gitPull);
      const result = spawnRestartTPs1(PROJECT_ROOT, { gitPull });
      json(res, 202, {
        ...result,
        message: result.alreadyQueued
          ? "已有一次重启在排队，请稍候。"
          : gitPull
            ? "已接受：约 2 秒后 git pull，再重启 t.ps1。当前连接即将断开。"
            : "已接受：约 2 秒后重启 t.ps1（重新编译并拉起隧道）。当前连接即将断开。",
      });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 菜单「DeepSeek Harness」：3080 未响应时后台拉起 dsh web，就绪后由页面打开。
  const dshWebPath = String(req.url || "").split(/[?#]/)[0];
  if (dshWebPath === "/api/dsh-web" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureDshWeb();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:3080",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 菜单「学园偶像大师加速」：拉起主仓库 tools/game-accel/GakumasAccel.bat，
  // 代理只注入游戏那一个进程（bat 里自己探测本地代理端口），其他应用不代理。
  const gakumasPath = String(req.url || "").split(/[?#]/)[0];
  if (gakumasPath === "/api/gakumas-accel/start" && req.method === "POST") {
    try {
      const result = startGakumasAccel();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (gakumasPath === "/api/gakumas-accel/status" && req.method === "GET") {
    try {
      json(res, 200, gakumasAccelStatus());
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 菜单「股票模拟」：5174 未响应时后台拉起 stock-sim-qqbot/web 的 vite，就绪后由页面打开。
  const stockWebPath = String(req.url || "").split(/[?#]/)[0];
  if (stockWebPath === "/api/stock-web" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureStockWeb();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://localhost:5174",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 菜单「懒石3D」：8897 未响应时后台拉起 python-tools/lazy3d/serve.py，就绪后由页面打开。
  const lazy3dWebPath = String(req.url || "").split(/[?#]/)[0];
  if (lazy3dWebPath === "/api/lazy3d-web" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureLazy3dWeb();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8897",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 菜单「机电工坊3D」：8898 未响应时后台拉起 python-tools/jlc3d/serve.py，就绪后由页面打开。
  const jlc3dWebPath = String(req.url || "").split(/[?#]/)[0];
  if (jlc3dWebPath === "/api/jlc3d-web" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureJlc3dWeb();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8898",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 菜单「换声网课」：8899 未响应时后台拉起 media/linear_algebra_mari/server.mjs，就绪后由页面打开。
  const mariLinearWebPath = String(req.url || "").split(/[?#]/)[0];
  if (mariLinearWebPath === "/api/mari-linear-web" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureMariLinearWeb();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8899",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 菜单「Devin」：8817 未响应时后台拉起 devin-dashboard/server.mjs，就绪后由页面 iframe 打开。
  const devinDashboardPath = String(req.url || "").split(/[?#]/)[0];
  if (devinDashboardPath === "/devin-dashboard-proxy") {
    res.writeHead(302, { Location: "/devin-dashboard-proxy/" });
    res.end();
    return;
  }
  if (devinDashboardPath.startsWith("/devin-dashboard-proxy/")) {
    try {
      const result = await ensureDevinDashboard();
      if (!result.ok) {
        json(res, 500, result);
        return;
      }
      proxyDevinDashboard(req, res);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8817",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (devinDashboardPath === "/api/devin-dashboard" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureDevinDashboard();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8817",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  const cursorDashboardPath = String(req.url || "").split(/[?#]/)[0];
  if (cursorDashboardPath === "/cursor-dashboard-proxy") {
    res.writeHead(302, { Location: "/cursor-dashboard-proxy/" });
    res.end();
    return;
  }
  if (cursorDashboardPath.startsWith("/cursor-dashboard-proxy/")) {
    try {
      const result = await ensureCursorDashboard();
      if (!result.ok) {
        json(res, 500, result);
        return;
      }
      proxyCursorDashboard(req, res);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8818",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (cursorDashboardPath === "/api/cursor-dashboard" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureCursorDashboard();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8818",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  const opencodeDashboardPath = String(req.url || "").split(/[?#]/)[0];
  if (opencodeDashboardPath === "/opencode-dashboard-proxy") {
    res.writeHead(302, { Location: "/opencode-dashboard-proxy/" });
    res.end();
    return;
  }
  if (opencodeDashboardPath.startsWith("/opencode-dashboard-proxy/")) {
    try {
      const result = await ensureOpenCodeDashboard();
      if (!result.ok) {
        json(res, 500, result);
        return;
      }
      proxyOpenCodeDashboard(req, res);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8819",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (opencodeDashboardPath === "/api/opencode-dashboard" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureOpenCodeDashboard();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8819",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 菜单「Build」：与 Cursor 共用 cursor-dashboard（Grok Build / Cursor Agent 同源会话）
  const buildDashboardPath = String(req.url || "").split(/[?#]/)[0];
  if (buildDashboardPath === "/build-dashboard-proxy") {
    res.writeHead(302, { Location: "/build-dashboard-proxy/" });
    res.end();
    return;
  }
  if (buildDashboardPath.startsWith("/build-dashboard-proxy/")) {
    try {
      const result = await ensureCursorDashboard();
      if (!result.ok) {
        json(res, 500, result);
        return;
      }
      const orig = req.url || "";
      req.url = orig.replace("/build-dashboard-proxy", "/cursor-dashboard-proxy");
      proxyCursorDashboard(req, res);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8818",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (buildDashboardPath === "/api/build-dashboard" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureCursorDashboard();
      const payload = result.ok
        ? { ...result, message: ((result.message || "").replace("Cursor", "Build") || "Build 会话总览已就绪") }
        : result;
      json(res, result.ok ? 200 : 500, payload);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8818",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 「文件浏览器」页：8788 未响应时后台拉起 python-tools/bin/dufs.exe（junction 根 = 盘符目录），就绪后由页面 iframe 打开。
  // 懒石3D → FeudalWorld：列表/详情透传（detail.view3d 重写到本地 8897 代理，页面 iframe 抓取用）
  if (lazy3dWebPath === "/api/lazy3d-list" && req.method === "GET") {
    try {
      await ensureLazy3dWeb();
      const q = new URL(req.url, "http://localhost").searchParams;
      const u = new URL("http://127.0.0.1:8897/api/list");
      for (const k of ["cat", "search", "page"]) {
        const v = q.get(k);
        if (v) u.searchParams.set(k, v);
      }
      const r = await fetch(u);
      json(res, r.status, await r.json());
    } catch (err) {
      json(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (lazy3dWebPath === "/api/lazy3d-detail" && req.method === "GET") {
    try {
      await ensureLazy3dWeb();
      const id = new URL(req.url, "http://localhost").searchParams.get("id") || "";
      const r = await fetch(`http://127.0.0.1:8897/api/detail?id=${encodeURIComponent(id)}`);
      const d = await r.json();
      if (d && typeof d.view3d === "string") {
        // html.lazystones.com → 本地 8897 全路径代理（serve.py 已透传 /lazy/、/template2/）
        d.view3d = d.view3d.replace(/^https?:\/\/html\.lazystones\.com/, "http://127.0.0.1:8897");
      }
      json(res, r.status, d);
    } catch (err) {
      json(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  const fileBrowserPath = String(req.url || "").split(/[?#]/)[0];
  if (fileBrowserPath === "/api/file-browser" && (req.method === "POST" || req.method === "GET")) {
    try {
      const result = await ensureDufsWeb();
      json(res, result.ok ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        ok: false,
        url: "http://127.0.0.1:8788",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 手动 git push（任务栏「推送」按钮）：add -A . → commit → fetch + rebase --autostash → push -u origin。
  // 移植自 electron/main.ts runGitCommitAndPush（完整流程）。关机自动 push 已随 Electron 下线：
  // 现在只有用户点按钮才会 push，关机不再触发任何 git 操作。
  const gitPushPath = String(req.url || "").split(/[?#]/)[0];
  if (gitPushPath === "/api/git-push") {
    if (req.method === "GET") {
      json(res, 200, {
        ok: true,
        method: "POST",
        hint: "POST {message?} 在仓库根执行 git add -A . / commit / fetch + rebase --autostash / push -u origin <branch>。",
      });
      return;
    }
    if (req.method === "POST") {
      try {
        let body = {};
        try { body = await readJsonBody(req); } catch { }
        const result = await runGitCommitAndPushNow(body?.message);
        json(res, 200, result);
      } catch (err) {
        json(res, 500, {
          success: false,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }
  }

  const gitPullPath = String(req.url || "").split(/[?#]/)[0];
  if (req.method === "GET" && gitPullPath === "/api/git-pull") {
    json(res, 200, {
      ok: true,
      method: "POST",
      hint: "POST 此接口会在本机对当前分支执行 git fetch origin <branch> + git rebase --autostash origin/<branch>。",
    });
    return;
  }

  if (req.method === "POST" && gitPullPath === "/api/git-pull") {
    try {
      const result = await runGitPullNow();
      json(res, 200, result);
      void ensureDistWebFresh("git-pull");
    } catch (err) {
      json(res, 500, {
        ok: false,
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 「Git 记录」页：主仓库 + 各子模块的提交记录 / 分支 / 版本 / 时间（只读，?limit= 每仓库条数，默认 100）
  const gitLogPath = String(req.url || "").split(/[?#]/)[0];
  if (req.method === "GET" && gitLogPath === "/api/git-log") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const limit = Math.min(Math.max(Number(requestUrl.searchParams.get("limit")) || 100, 1), 500);
      json(res, 200, await readGitLogAll(limit));
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  const buildWebPath = String(req.url || "").split(/[?#]/)[0];
  if (req.method === "GET" && buildWebPath === "/api/build-web") {
    json(res, 200, {
      ok: true,
      method: "POST",
      hint: "POST 此接口会在本机执行 npm run build:web，更新公网隧道 / iPad 用的 dist-web。",
      builtAt: readDistWebBuiltAt(),
      running: Boolean(buildWebInFlight),
    });
    return;
  }

  if (req.method === "POST" && buildWebPath === "/api/build-web") {
    try {
      const result = await runBuildWebNow();
      json(res, result.success ? 200 : 500, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        builtAt: readDistWebBuiltAt(),
      });
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/graph") {
    try {
      const parsed = attachRev((await readJsonFileOrNull(GRAPH_FILE_PATH)) ?? {
        version: 1,
        updatedAt: Date.now(),
        activeCanvasId: "",
        selectedId: null,
        canvases: [],
        rev: 0,
      });
      json(res, 200, parsed);
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "PUT" && req.url === "/api/graph") {
    try {
      const body = await readJsonBody(req);
      await ensureGraphDir();
      const result = await casPutJson(GRAPH_FILE_PATH, body);
      json(res, result.status, result.payload);
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/todo") {
    try {
      const parsed = attachRev((await readJsonFileOrNull(TODO_FILE_PATH)) ?? {
        version: 1,
        updatedAt: Date.now(),
        tasks: [],
        rev: 0,
      });
      if (!Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
        const fromDb = await readTodoTasksFromSqlite();
        if (fromDb.length > 0) parsed.tasks = fromDb;
      }
      json(res, 200, parsed);
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "PUT" && req.url === "/api/todo") {
    try {
      const body = await readJsonBody(req);
      if (Array.isArray(body?.tasks) && body.tasks.length === 0) {
        const fromDb = await readTodoTasksFromSqlite();
        if (fromDb.length > 0) {
          json(res, 200, { ok: true, rev: body.baseRev ?? 0, tasks: fromDb, kept: "sqlite" });
          return;
        }
      }
      await ensureTodoDir();
      const result = await casPutJson(TODO_FILE_PATH, body);
      if (result.status === 200) scheduleOledPushFromTasks(body.tasks);
      json(res, result.status, result.payload);
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/extra-part-list") {
    try {
      const parsed = attachRev((await readJsonFileOrNull(EXTRA_PART_LIST_FILE_PATH)) ?? {
        version: 1,
        updatedAt: Date.now(),
        items: [],
        rev: 0,
      });
      json(res, 200, parsed);
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "PUT" && req.url === "/api/extra-part-list") {
    try {
      const body = await readJsonBody(req);
      await ensureExtraPartListDir();
      const result = await casPutJson(EXTRA_PART_LIST_FILE_PATH, body);
      json(res, result.status, result.payload);
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/chat-history") {
    try {
      const parsed = attachRev((await readJsonFileOrNull(CHAT_HISTORY_FILE_PATH)) ?? {
        version: 1,
        updatedAt: Date.now(),
        messages: [],
        rev: 0,
      });
      json(res, 200, parsed);
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "PUT" && req.url === "/api/chat-history") {
    try {
      const body = await readJsonBody(req);
      await ensureChatHistoryDir();
      const result = await casPutJson(CHAT_HISTORY_FILE_PATH, body);
      json(res, result.status, result.payload);
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/chat-upload") {
    try {
      const contentType = String(req.headers["content-type"] || "");
      if (!/multipart\/form-data/i.test(contentType)) {
        json(res, 400, { ok: false, error: "需要 multipart/form-data" });
        return;
      }
      const raw = await readRawBody(req);
      const { files: parts, fields } = parseMultipart(raw, contentType);
      const sessionKey =
        String(fields.sessionKey ?? fields.chatSessionKey ?? "").trim() || createChatSessionKey();
      if (!parts.length) {
        json(res, 400, {
          ok: false,
          error: "未收到文件；字段名须为 files",
        });
        return;
      }
      const paths = await saveChatUploadFiles(parts, sessionKey);
      if (!paths.length) {
        json(res, 400, {
          ok: false,
          error: `扩展名不在支持列表或 ZIP 内无零件：${[...CHAT_UPLOAD_EXTENSIONS].join(" ")}`,
        });
        return;
      }
      json(res, 200, { ok: true, paths, sessionKey });
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && String(req.url || "").split(/[?#]/)[0] === "/api/chat-extract-zip") {
    try {
      const body = await readJsonBody(req);
      const zipPath = typeof body.path === "string" ? body.path.trim() : "";
      const sessionKey =
        typeof body.sessionKey === "string"
          ? body.sessionKey.trim()
          : typeof body.chatSessionKey === "string"
            ? body.chatSessionKey.trim()
            : "";
      if (!zipPath) {
        json(res, 400, { ok: false, error: "缺少 path" });
        return;
      }
      const result = await extractZipAndCollectPartPaths(zipPath, sessionKey);
      json(res, 200, {
        ok: true,
        paths: result.partPaths,
        extractDir: result.extractDir,
        batchDir: result.batchDir,
        ...(sessionKey ? { sessionKey } : {}),
      });
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "GET" && String(req.url || "").split(/[?#]/)[0] === "/api/chat-artifact") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const rawPath = u.searchParams.get("path");
      const filePath = path.resolve(String(rawPath || "").trim());
      if (!rawPath?.trim()) {
        json(res, 400, { error: "缺少 path" });
        return;
      }
      if (u.searchParams.get("probe") === "1") {
        try {
          const stat = await fs.stat(filePath);
          if (!stat.isFile()) {
            json(res, 404, { ok: false, error: "不是文件" });
            return;
          }
          json(res, 200, { ok: true, size: stat.size, mtimeMs: stat.mtimeMs });
        } catch (err) {
          if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
            json(res, 404, { ok: false, error: "文件不存在" });
            return;
          }
          json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        json(res, 404, { error: "不是文件" });
        return;
      }
      const buf = await fs.readFile(filePath);
      const name = path.basename(filePath);
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(buf);
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
        json(res, 404, { error: "文件不存在" });
        return;
      }
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && String(req.url || "").split(/[?#]/)[0] === "/api/chat-artifact-copy") {
    try {
      const body = await readJsonBody(req);
      const rawPath = typeof body.path === "string" ? body.path.trim() : "";
      if (!rawPath) {
        json(res, 400, { ok: false, error: "缺少 path" });
        return;
      }
      const filePath = path.resolve(rawPath);
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        json(res, 404, { ok: false, error: "不是文件" });
        return;
      }
      if (process.platform !== "win32") {
        json(res, 501, { ok: false, error: "当前平台不支持复制文件到剪贴板" });
        return;
      }
      await copyFilesToClipboardWin([filePath]);
      json(res, 200, { ok: true });
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
        json(res, 404, { ok: false, error: "文件不存在" });
        return;
      }
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 手绘页「复制图片」兜底：body = PNG 二进制，写入本机系统剪贴板
  if (req.method === "POST" && String(req.url || "").split(/[?#]/)[0] === "/api/clipboard-image") {
    try {
      if (process.platform !== "win32") {
        json(res, 501, { ok: false, error: "当前平台不支持写入剪贴板图片" });
        return;
      }
      const buf = await readRawBody(req);
      if (!buf || buf.length < 8 || buf.length > 64 * 1024 * 1024) {
        json(res, 400, { ok: false, error: "需要 PNG 图片数据" });
        return;
      }
      if (buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
        json(res, 400, { ok: false, error: "不是 PNG 图片" });
        return;
      }
      await copyImageToClipboardWin(buf);
      json(res, 200, { ok: true });
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/sw-command-enqueue") {
    try {
      const body = await readJsonBody(req);
      const name =
        typeof body.name === "string"
          ? body.name.trim()
          : typeof body.methodName === "string"
            ? body.methodName.trim()
            : "";
      if (!name) {
        json(res, 400, { error: "需要 name 或 methodName" });
        return;
      }
      const prev = await readToolbarQueueNames();
      prev.push(name);
      await writeToolbarQueueNames(prev);
      json(res, 200, { ok: true, queued: prev.length });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/sw-command-drain") {
    try {
      const names = await readToolbarQueueNames();
      await writeToolbarQueueNames([]);
      json(res, 200, { ok: true, names });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/taskbar-notify") {
    try {
      json(res, 200, { ok: true, items: await readTaskbarNotices() });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/cursor-quota") {
    try {
      json(res, 200, await getCursorQuotaForTaskbar());
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/taskbar-notify") {
    try {
      const body = await readJsonBody(req);
      const text =
        typeof body.text === "string" ? body.text.trim().slice(0, 200) : "";
      if (!text) {
        json(res, 400, { error: "需要 text" });
        return;
      }
      const count = await appendTaskbarNotice(
        text,
        typeof body.path === "string" ? body.path : "",
      );
      json(res, 200, { ok: true, count });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  // SmsForwarder（短信转发器 App）webhook：手机来电/短信/App 通知 → 任务栏铃铛。
  // 手机端：发送通道=Webhook，方式 POST，地址 http://<电脑IP>:8787/api/sms-forwarder；
  //   webParams 留空 = 默认 form（from/content/timestamp/sign），
  //   也可填 JSON 模板（{"from":"[from]","content":"[org_content]","title":"[title]"}）
  //   或直接 {"text":"..."} 整段自定。
  if (req.method === "POST" && req.url === "/api/sms-forwarder") {
    try {
      const raw = (await readRawBody(req)).toString("utf8");
      let body = {};
      if (raw.trim()) {
        if (String(req.headers["content-type"] || "").includes("form-urlencoded")) {
          body = Object.fromEntries(new URLSearchParams(raw));
        } else {
          body = JSON.parse(raw);
        }
      }
      const pick = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
      let noticeText = pick(body.text);
      if (!noticeText) {
        const from = pick(body.from);
        const title = pick(body.title ?? body.card_slot);
        const content = pick(body.content ?? body.msg ?? body.org_content);
        const parts = [];
        if (from && !content.includes(from)) parts.push(from);
        if (title && !content.includes(title)) parts.push(title);
        if (content) parts.push(content);
        noticeText = parts.join("：");
      }
      if (!noticeText) {
        json(res, 400, { error: "需要 text 或 from/content" });
        return;
      }
      const line = `[手机] ${noticeText}`.slice(0, 200);
      const count = await appendTaskbarNotice(line);
      await appendPhoneEventLog({
        from: pick(body.from),
        title: pick(body.title ?? body.card_slot),
        content: pick(body.content ?? body.msg ?? body.org_content),
        time: pick(body.receive_time ?? body.time),
        text: line,
      });
      json(res, 200, { ok: true, count });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  // 任务栏通知里的文件链接：POST {path} 用系统默认程序打开本地文件（仅本机 API）
  if (req.method === "POST" && req.url === "/api/open-path") {
    try {
      const body = await readJsonBody(req);
      const p = String(body?.path || "").trim();
      if (!p || p.length > 500 || !existsSync(p)) {
        json(res, 400, { ok: false, error: "文件不存在" });
        return;
      }
      spawn(`${process.env.SystemRoot}\\explorer.exe`, [p], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
      json(res, 200, { ok: true });
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "DELETE" && String(req.url || "").startsWith("/api/taskbar-notify")) {
    try {
      const u = new URL(req.url, "http://localhost");
      const id = u.searchParams.get("id");
      const items = await readTaskbarNotices();
      const next = id ? items.filter((i) => String(i.id) !== id) : [];
      await writeTaskbarNotices(next);
      json(res, 200, { ok: true, count: next.length });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/pc-monitor/logs") {
    try {
      json(res, 200, { ok: true, logs: await readPcMonitorLogs() });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/pc-monitor/logs") {
    try {
      const body = await readJsonBody(req);
      const msg = clampPcMonitorStr(body.msg, 300);
      if (!msg) {
        json(res, 400, { error: "需要 msg" });
        return;
      }
      const entry = {
        t: new Date().toISOString(),
        ok: body.ok !== false,
        msg,
        computer: clampPcMonitorStr(body.computer, 80) || "未知电脑",
      };
      const prev = await readPcMonitorLogs();
      const next = [entry, ...prev].slice(0, PC_MONITOR_LOGS_LIMIT);
      await writePcMonitorLogs(next);
      json(res, 200, { ok: true, logs: next });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "DELETE" && req.url === "/api/pc-monitor/logs") {
    try {
      await writePcMonitorLogs([]);
      json(res, 200, { ok: true, logs: [] });
    } catch (err) {
      text(res, 500, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  const pathname = String(req.url || "").split(/[?#]/)[0];

  // 出题备用服务（Wawazz / 招财猫）的 Key：GET 回掩码，PUT 保存到本机 .local（同 DeepSeek/ZCode 卡片）
  if (
    (req.method === "GET" || req.method === "PUT") &&
    /^\/api\/quiz-provider-key\/(wawazz|zhaocaimao)$/.test(pathname)
  ) {
    try {
      const { getQuizProviderKeyStatus, writeQuizProviderKey } = await import("./modelSettings.mjs");
      const provider = pathname.split("/").pop();
      if (req.method === "GET") {
        json(res, 200, { success: true, ...(await getQuizProviderKeyStatus(provider)) });
      } else {
        const body = await readJsonBody(req);
        const result = await writeQuizProviderKey(provider, body?.apiKey);
        json(res, 200, { success: true, ...result });
      }
    } catch (err) {
      json(res, 400, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if ((req.method === "GET" || req.method === "PUT") && pathname === "/api/model-settings") {
    try {
      const { getSnapshot, saveSettings } = await import("./modelSettings.mjs");
      if (req.method === "PUT") {
        const body = await readJsonBody(req);
        await saveSettings({
          quiz: body?.quiz,
          check: body?.check,
          hina: body?.hina,
          story: body?.story,
          ollama: body?.ollama,
          lmstudio: body?.lmstudio,
          quizProviders: body?.quizProviders,
        });
      }
      json(res, 200, { ok: true, ...(await getSnapshot()) });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/mech-challenge/generate") {
    try {
      const body = await readJsonBody(req);
      const difficulty = body?.difficulty === "medium" || body?.difficulty === "hard" ? body.difficulty : "easy";
      const requirement = typeof body?.requirement === "string" ? body.requirement : "";
      const avoidTitles = Array.isArray(body?.avoidTitles) ? body.avoidTitles.filter((x) => typeof x === "string").slice(0, 12) : [];
      const { generateMechChallenge } = await import("./mechChallenge.mjs");
      const challenge = await generateMechChallenge({ difficulty, requirement, avoidTitles });
      json(res, 200, { ok: true, challenge });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/kaoyan/generate") {
    try {
      const body = await readJsonBody(req);
      const subject =
        body?.subject === "english" || body?.subject === "mechanical" ? body.subject : "math";
      const difficulty = body?.difficulty === "medium" || body?.difficulty === "hard" ? body.difficulty : "easy";
      const requirement = typeof body?.requirement === "string" ? body.requirement : "";
      const { generateKaoyanQuestion } = await import("./kaoyanQuiz.mjs");
      const question = await generateKaoyanQuestion(subject, null, difficulty, requirement);
      // 落盘缓存是尽力而为：失败不影响出题，但把错误带回给前端提示
      let cacheInfo = null;
      try {
        const { appendKaoyanQuestion } = await import("./kaoyanQuizStore.mjs");
        cacheInfo = await appendKaoyanQuestion(question);
      } catch (cacheErr) {
        cacheInfo = { error: cacheErr instanceof Error ? cacheErr.message : String(cacheErr) };
      }
      // 题目 git 备份：后台串行跑，不阻塞响应；失败只在服务端打日志
      if (cacheInfo?.date && !cacheInfo.error) {
        const { syncKaoyanQuizDay } = await import("./kaoyanQuizGit.mjs");
        syncKaoyanQuizDay(cacheInfo.date).then(
          (r) => {
            if (!r.ok) console.warn("[kaoyan-quiz] git 备份失败:", r.error || r.reason);
          },
          (err) => console.warn("[kaoyan-quiz] git 备份失败:", err instanceof Error ? err.message : String(err)),
        );
      }
      json(res, 200, { ok: true, question, cache: cacheInfo });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 出题记录手动补同步：把 my_data 里所有日文件镜像进仓库并 commit + push
  if (req.method === "POST" && pathname === "/api/kaoyan/sync-git") {
    try {
      const { syncKaoyanQuizAll } = await import("./kaoyanQuizGit.mjs");
      json(res, 200, await syncKaoyanQuizAll());
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 草稿纸「AI 出教学视频」：把题目丢给 Devin CLI 出片会话（可见窗口），走 phil_video 讲题管线
  //（日语旁白 + 中文字幕 + 印刷体板书，米浴音色）自动出片。出片要 20-40 分钟，
  // detached 发射后不管，HTTP 立即返回；任务单落 video-tasks/ 供排查。
  if (req.method === "POST" && pathname === "/api/kaoyan/teach-video") {
    try {
      const body = await readJsonBody(req);
      const { recordKaoyanVideoTask } = await import("./kaoyanQuizStore.mjs");
      const saved = await recordKaoyanVideoTask({
        id: body?.id,
        subject: body?.subject,
        stem: body?.stem,
        choices: body?.choices,
        answer: body?.answer,
        analysis: body?.analysis,
      });
      if (!saved.ok) {
        json(res, 400, { ok: false, message: saved.reason });
        return;
      }
      const choicesText = Array.isArray(body?.choices) && body.choices.length
        ? body.choices.map((c) => `${c?.key ?? ""}. ${c?.text ?? ""}`).join("　")
        : "（无选项）";
      // 管线随仓库走：ts-assistant 上一级就是主仓库（本机 E:/code/code，主讲机 E:/code），别写死盘符
      const repoRoot = path.resolve(PROJECT_ROOT, "..");
      const pipeline = path.join(repoRoot, "python-tools", "phil_video");
      if (!existsSync(path.join(pipeline, "MATH_VIDEO.md"))) {
        json(res, 500, { ok: false, message: `讲题管线不在 ${pipeline}（缺 MATH_VIDEO.md），请先在本机检出 python-tools` });
        return;
      }
      const prompt = [
        "针对下面这道题出一部讲题教学视频，走本机现成的讲题视频管线。",
        "",
        `科目：${String(body?.subject || "")}`,
        `题目：${String(body?.stem || "")}`,
        `选项：${choicesText}`,
        `参考答案：${String(body?.answer || "")}`,
        `解析：${String(body?.analysis || "")}`,
        "",
        "做法：",
        `1. 先读 ${pipeline}\\MATH_VIDEO.md（讲题视频管线完整指南）。样板课 green；uniform_ex2 是 2026-11-04 的习题精讲近例，结构最贴近本任务。`,
        `2. 在 ${pipeline} 里复制 uniform_ex2 目录的管线文件（make_clear.py、uniform_boards.py 改名成本课 boards、tts_batch.py、script.json；不要复制 manifest.json 和 audio）起新课目录，目录名用题目主题的英文 slug。`,
        "3. 讲稿 script.json：5-7 章，日语旁白（每句 ≤40 字，公式口语化读法如 ラムダ、マイナス、2乗、2分の1）+ 中文字幕；先把题意和涉及的公式讲清楚再动笔算，推导每步都写；片尾题目页列本题与一道变式，只写题面不写答案。",
        "4. 板书 at 严格对齐句子下标；公式只出现在板书，字幕不写符号。",
        "5. TTS 直接用复制来的 tts_batch.py 自带音色配置（天津风），用 Python 3.12 全局解释器跑，先合成第 1 章试语速再全量。",
        "6. make_clear.py preview 检查公式与图，确认后出整片；成片 mp4 放本课目录，文件名用课名。",
        "7. 完成后把成片路径和时长写进最终回复；中途有验收不通过的，修到通过为止。",
        "",
        "注意：你在可见窗口里跑，用户只看不动手，不要问确认，直接做到出片为止。数学内容先自己核对再写进板书。缺环境（Python 包、TTS 模型文件、语音服务）就把缺什么写清楚再停，不要硬编不要绕过。",
      ].join("\n");
      const promptFile = saved.path.replace(/\.json$/, ".prompt.txt");
      const resultFile = saved.path.replace(/\.json$/, ".result.txt");
      await fs.writeFile(promptFile, prompt, "utf8");
      // cmd start 开可见控制台窗口跑 Devin CLI（有头，进度全程可见）；detached 让会话独立跑到出片，本进程退出不受影响
      const child = spawn(
        "cmd",
        ["/c", "start", `天津风出片 ${saved.taskId}`, process.execPath, path.join(__dirname, "..", "scripts", "teach-video-window.mjs"), promptFile, resultFile, repoRoot],
        { cwd: repoRoot, detached: true, stdio: "ignore", windowsHide: false },
      );
      child.unref();
      json(res, 200, { ok: true, taskId: saved.taskId, dispatchedAt: saved.createdAt, windowTitle: `天津风出片 ${saved.taskId}` });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // 「教学视频」页：讲题视频仓库（phil_video_build / mech_video_build / mech_course_3d，媒体不进 git，只扫磁盘）
  // mech_course_3d 的成片在 lessons/<课>/ 下，多一层，直接以 lessons 为根扫
  const mathVideoRepoRoots = () => {
    const codeRoot = path.resolve(PROJECT_ROOT, "..");
    return [
      { name: "phil_video_build", dir: path.join(codeRoot, "phil_video_build") },
      { name: "mech_video_build", dir: path.join(codeRoot, "mech_video_build") },
      { name: "mech_course_3d", dir: path.join(codeRoot, "mech_course_3d", "lessons") },
    ];
  };
  // 在线视频清单：.local/math-videos-online.json（gitignored，改文件即生效，不用重启/重发版）
  // 每条形如 { "title": "...", "url": "https://...mp4|m3u8", "group": "B站收藏" }
  //       或 { "title": "...", "bvid": "BV1xx4y1G7xx", "group": "B站" }（页面嵌 bilibili 播放器）
  const MATH_VIDEOS_ONLINE_PATH = path.join(PROJECT_ROOT, ".local", "math-videos-online.json");
  const loadMathVideosOnline = async () => {
    try {
      const conf = JSON.parse((await fs.readFile(MATH_VIDEOS_ONLINE_PATH, "utf8")).replace(/^\uFEFF/, ""));
      const list = Array.isArray(conf) ? conf : conf?.items;
      if (!Array.isArray(list)) return [];
      const out = [];
      list.forEach((it, i) => {
        const url = String(it?.url ?? "").trim();
        const bvid = String(it?.bvid ?? it?.bv ?? "").trim();
        if (!/^https?:\/\//i.test(url) && !bvid) return;
        out.push({
          id: `online/${i}`,
          repo: "online",
          source: bvid ? "bilibili" : "url",
          lesson: String(it?.group ?? ""),
          file: "",
          title: String(it?.title ?? "") || bvid || url,
          url,
          bvid,
          size: 0,
          mtimeMs: Number(it?.mtimeMs) || 0,
        });
      });
      return out;
    } catch {
      return []; // 没有清单文件/JSON 写错就当作没有在线视频
    }
  };
  // id = "<repo>/<仓库内相对路径>.mp4"；只允许落在白名单仓库内，防 ../ 越界读盘
  const mathVideoFilePath = (id) => {
    const segs = String(id).split("/");
    const root = mathVideoRepoRoots().find((r) => r.name === segs[0]);
    if (!root || segs.length < 2) return "";
    const rel = segs.slice(1).join("/");
    if (!rel.toLowerCase().endsWith(".mp4")) return "";
    const rootDir = path.resolve(root.dir);
    const full = path.resolve(rootDir, rel);
    return full.startsWith(rootDir + path.sep) ? full : "";
  };
  if (req.method === "GET" && (pathname === "/api/teaching-videos" || pathname === "/api/math-videos")) { // math-videos 是旧别名，老版 tv-player 还在用
    try {
      const items = [];
      const collect = async (root, dir, lesson) => {
        let names = [];
        try {
          names = await fs.readdir(dir);
        } catch {
          return;
        }
        for (const name of names) {
          if (!name.toLowerCase().endsWith(".mp4")) continue;
          const full = path.join(dir, name);
          try {
            const st = await fs.stat(full);
            if (!st.isFile()) continue;
            items.push({
              id: `${root.name}/${path.relative(root.dir, full).replace(/\\/g, "/")}`,
              repo: root.name,
              lesson,
              file: name,
              title: name.replace(/\.mp4$/i, ""),
              size: st.size,
              mtimeMs: st.mtimeMs,
            });
          } catch { /* 单文件读取失败跳过 */ }
        }
      };
      // seg/subs/audio/clear 是管线中间产物目录、_ 前缀是测试目录，都不算成片
      const SKIP_LESSON_DIRS = new Set(["audio", "seg", "subs", "clear"]);
      for (const root of mathVideoRepoRoots()) {
        if (!existsSync(root.dir)) continue;
        await collect(root, root.dir, ""); // 仓库根散放的 mp4
        const entries = await fs.readdir(root.dir, { withFileTypes: true });
        for (const ent of entries) {
          if (
            !ent.isDirectory() ||
            ent.name.startsWith(".") ||
            ent.name.startsWith("_") ||
            SKIP_LESSON_DIRS.has(ent.name)
          ) continue;
          await collect(root, path.join(root.dir, ent.name), ent.name);
        }
      }
      /** 每日两题本地成片：只列合并片 m1/m2/mm1/mm2（题面+讲解同文件），不暴露 q/a/mq/ma */
      const phil = mathVideoRepoRoots().find((r) => r.name === "phil_video_build");
      const dailyRoot = phil ? path.join(phil.dir, "_quiz", "daily") : "";
      const DAILY_MERGED_ONLY = [
        { file: "m1.mp4", title: (mmdd) => `[${mmdd}] 数学` },
        { file: "mm1.mp4", title: (mmdd) => `[${mmdd}] 机械` },
      ];
      if (dailyRoot && existsSync(dailyRoot)) {
        let dates = [];
        try {
          dates = await fs.readdir(dailyRoot, { withFileTypes: true });
        } catch { /* 无目录 */ }
        for (const ent of dates) {
          if (!ent.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(ent.name)) continue;
          const dayDir = path.join(dailyRoot, ent.name);
          const mmdd = ent.name.slice(5);
          for (const spec of DAILY_MERGED_ONLY) {
            const full = path.join(dayDir, spec.file);
            try {
              const st = await fs.stat(full);
              if (!st.isFile()) continue;
              const rel = path.relative(phil.dir, full).replace(/\\/g, "/");
              items.push({
                id: `phil_video_build/${rel}`,
                repo: "daily_quiz",
                lesson: ent.name,
                file: spec.file,
                title: spec.title(mmdd),
                size: st.size,
                mtimeMs: st.mtimeMs,
              });
            } catch { /* 该日无此题成片 */ }
          }
        }
      }
      items.push(...(await loadMathVideosOnline()));
      items.sort((a, b) => b.mtimeMs - a.mtimeMs);
      json(res, 200, { ok: true, items });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "GET" && (pathname === "/api/teaching-videos/file" || pathname === "/api/math-videos/file")) {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const filePath = mathVideoFilePath(u.searchParams.get("id") ?? "");
      if (!filePath || !existsSync(filePath)) {
        json(res, 404, { error: "视频不存在或路径非法" });
        return;
      }
      const total = (await fs.stat(filePath)).size;
      res.setHeader("Access-Control-Allow-Origin", ALLOW_ORIGIN);
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cache-Control", "no-store");
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
      if (range) {
        let start;
        let end;
        if (range[1] === "") {
          // bytes=-N：取末尾 N 字节
          start = Math.max(0, total - Math.max(0, parseInt(range[2] || "0", 10)));
          end = total - 1;
        } else {
          start = parseInt(range[1], 10);
          end = range[2] === "" ? total - 1 : Math.min(parseInt(range[2], 10), total - 1);
        }
        if (start >= total || start > end) {
          res.writeHead(416, { "Content-Range": `bytes */${total}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          "Content-Type": "video/mp4",
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": end - start + 1,
        });
        createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": total });
        createReadStream(filePath).pipe(res);
      }
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 实物四足爬楼训练监控：读 feudal3d-summit/simulation/hexapod/runs。
  // /api/quad-train        = 状态（日志尾 + 近轮指标 + live.json）
  // /api/quad-train/frame  = 实时渲染帧 live.jpg（_live_stream.py 产出）
  // /api/quad-train/video  = 最新 reach mp4
  const quadRunsDir = path.resolve(PROJECT_ROOT, "..", "feudal3d-summit", "simulation", "hexapod", "runs");
  if (req.method === "GET" && pathname === "/api/quad-train") {
    try {
      const logPath = path.join(quadRunsDir, "autopilot-quadreal.log");
      let logTail = "";
      try {
        const lines = readFileSync(logPath, "utf8").trim().split(/\r?\n/);
        logTail = lines.slice(-8).join("\n");
      } catch { /* no log yet */ }
      const files = (await fs.readdir(quadRunsDir).catch(() => []))
        .filter((f) => /^quadreal-r\d+\.json$/.test(f))
        .map((f) => ({ f, n: parseInt(/r(\d+)/.exec(f)[1], 10) }))
        .sort((a, b) => b.n - a.n)
        .slice(0, 40);
      const rounds = [];
      for (const { f, n } of files) {
        try {
          const d = JSON.parse(readFileSync(path.join(quadRunsDir, f), "utf8"));
          const h = d.history || [];
          const bi = (h.length ? h[h.length - 1].best_info : null) || {};
          rounds.push({
            round: n, score: d.score,
            simSeconds: bi.sim_seconds, footContacts: bi.max_foot_contacts,
            supportedStep: bi.max_supported_step, feetOnSteps: bi.max_feet_on_steps,
            progress: bi.progress_m, climb: bi.peak_climb_m,
            roll: bi.roll_rad, morphology: d.morphology || null,
          });
        } catch { /* partial write */ }
      }
      let live = null;
      try { live = JSON.parse(readFileSync(path.join(quadRunsDir, "live.json"), "utf8")); } catch { }
      json(res, 200, { logTail, rounds, live });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/quad-train/frame") {
    const frame = path.join(quadRunsDir, "live.jpg");
    if (!existsSync(frame)) { json(res, 404, { error: "no live frame" }); return; }
    res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" });
    createReadStream(frame).pipe(res);
    return;
  }
  if (req.method === "GET" && pathname === "/api/quad-train/video") {
    const vids = (await fs.readdir(quadRunsDir).catch(() => []))
      .filter((f) => /^quadreal-r\d+-reach\.mp4$/.test(f))
      .map((f) => ({ f, n: parseInt(/r(\d+)/.exec(f)[1], 10) }))
      .sort((a, b) => b.n - a.n);
    if (!vids.length) { json(res, 404, { error: "no video yet" }); return; }
    const filePath = path.join(quadRunsDir, vids[0].f);
    const total = (await fs.stat(filePath)).size;
    res.setHeader("Access-Control-Allow-Origin", ALLOW_ORIGIN);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-store");
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
    if (range && range[1] !== "") {
      const start = parseInt(range[1], 10);
      const end = range[2] === "" ? total - 1 : Math.min(parseInt(range[2], 10), total - 1);
      res.writeHead(206, { "Content-Type": "video/mp4", "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": end - start + 1 });
      createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": total });
      createReadStream(filePath).pipe(res);
    }
    return;
  }

  // TVPlay B站高清：登录 cookie 解析 dash 1080p，ffmpeg 实时混流成 fmp4 喂老电视 MediaPlayer
  if (await handleBmddmVod(req, res, pathname, json)) return;

  // TVPlay 收藏页：B站 UP 主投稿列表（服务端带登录态 + 风控参数翻页，电视自己拉必被 -352）
  if (await handleBiliUpVideos(req, res, pathname, json)) return;

  // TVPlay 央视直播：GET /api/cctv.m3u（探活后的 CCTV 频道播放列表）
  if (await handleCctvLive(req, res, pathname)) return;

  if (await handleBiliHd(req, res, pathname)) return;

  // TVPlay HLS 预取加速：采集站 CDN 单连接限速，并行预取分片进内存再按序喂电视
  if (await handleHlsPrefetch(req, res, pathname)) return;

  // TVPlay（海尔电视 App）美剧页等用的局域网中转：电视够不着的外网视频源走电脑代取。
  // m3u8 返回重写过分段地址的播放列表（分段继续回本端点）；其余直接管道转发并透传 Range。
  // 路径后缀 .m3u8/.ts 是给老设备 MediaPlayer 的格式提示，端点逻辑只看 ?u=。
  if (req.method === "GET" && pathname.startsWith("/api/proxy")) {
    const target = new URL(req.url || "", "http://127.0.0.1").searchParams.get("u") ?? "";
    if (!/^https?:\/\//i.test(target)) {
      json(res, 400, { error: "bad u" });
      return;
    }
    try {
      const up = new URL(target);
      const headers = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", accept: "*/*" };
      // Referer 只给 B站媒体 CDN；api.bilibili.com 带了反而触发风控错误页（实测）
      if (/upos|hdslb|bilivideo|acgvideo/i.test(up.hostname)) headers.referer = "https://www.bilibili.com";
      if (req.headers.range) headers.range = String(req.headers.range);
      const r = await fetch(target, { headers, redirect: "follow" });
      const ct = r.headers.get("content-type") ?? "";
      const isM3u8 = /\.m3u8(\?|$)/i.test(up.pathname) || /mpegurl|x-mpegurl/i.test(ct);
      if (isM3u8 && r.ok) {
        const base = r.url || target;
        const body = await r.text();
        const selfOrigin = "http://" + String(req.headers.host || ("127.0.0.1:" + PORT));
        const proxied = (raw) => {
          const abs = raw.startsWith("http") ? raw : new URL(raw, base).href;
          const ext = /\.m3u8(\?|$)/i.test(abs) ? ".m3u8" : ".ts";
          return selfOrigin + "/api/proxy" + ext + "?u=" + encodeURIComponent(abs);
        };
        const rewritten = body.split(/\r?\n/).map((line) => {
          const t = line.trim();
          if (!t) return line;
          if (/^#EXT-X-(KEY|MAP|MEDIA|I-FRAME-STREAM-INF|SESSION-KEY)/i.test(t)) {
            return line.replace(/URI="([^"]+)"/i, (_m, uri) => `URI="${proxied(uri)}"`);
          }
          if (t.startsWith("#")) return line;
          return proxied(t);
        }).join("\n");
        res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl", "Access-Control-Allow-Origin": "*" });
        res.end(rewritten);
        return;
      }
      const rh = { "Content-Type": ct || "application/octet-stream", "Access-Control-Allow-Origin": "*" };
      for (const k of ["content-length", "content-range", "accept-ranges"]) {
        const v = r.headers.get(k);
        if (v) rh[k] = v;
      }
      res.writeHead(r.status, rh);
      Readable.fromWeb(/** @type {import("node:stream/web").ReadableStream} */ (r.body)).pipe(res);
    } catch (err) {
      json(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 「每日两题」开机互动视频：每天抽 2 道中等题，分段视频 + 暂停做题 + 自评对错分支。
  // 片段 mp4 在 phil_video_build/_quiz/（下划线目录不进「教学视频」列表），复用 /api/math-videos/file 流。
  if (req.method === "GET" && pathname === "/api/daily-quiz") {
    try {
      const { getDailyQuiz } = await import("./dailyQuiz.mjs");
      json(res, 200, { ok: true, ...(await getDailyQuiz()) });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/daily-quiz/start") {
    try {
      const { startDailyQuiz } = await import("./dailyQuiz.mjs");
      json(res, 200, await startDailyQuiz());
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/daily-quiz/result") {
    try {
      const body = await readJsonBody(req);
      const { recordDailyQuizResult } = await import("./dailyQuiz.mjs");
      json(res, 200, await recordDailyQuizResult(body?.id, body?.correct));
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/daily-quiz/narrate") {
    try {
      const body = await readJsonBody(req);
      const { narrateDailyQuiz } = await import("./dailyQuiz.mjs");
      if (body?.realignZh) {
        const { realignDailyQuizZh } = await import("./dailyQuiz.mjs");
        json(res, 200, await realignDailyQuizZh(body?.index, body?.date, body?.subject));
        return;
      }
      json(res, 200, await narrateDailyQuiz(
        body?.index, body?.date, body?.subject, body?.force, body?.extraUser,
      ));
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  // 当天每日两题的 B 站分P直链（视频上传后才有，?date=YYYY-MM-DD 可查历史天）
  if (req.method === "GET" && pathname === "/api/daily-quiz/bili-link") {
    try {
      const date = new URL(String(req.url || ""), "http://x").searchParams.get("date") || null;
      const { getDailyBiliLink } = await import("./dailyQuiz.mjs");
      json(res, 200, await getDailyBiliLink(date));
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/kaoyan/check") {
    try {
      const body = await readJsonBody(req);
      const { checkKaoyanWork } = await import("./kaoyanQuiz.mjs");
      const result = await checkKaoyanWork({
        subject: body?.subject,
        stem: body?.stem,
        answer: body?.answer,
        analysis: body?.analysis,
        draft: body?.draft,
        draftImage: body?.draftImage,
        blank: body?.blank === true,
      });
      // 批改结果落盘留档（带题目 id 才存）：失败不影响批改返回，只带回提示
      let cacheInfo = null;
      if (body?.id) {
        try {
          const { writeKaoyanReview } = await import("./kaoyanQuizStore.mjs");
          const saved = await writeKaoyanReview({
            id: body.id,
            subject: result.subject,
            model: result.model,
            review: result.review,
          });
          cacheInfo = saved.ok ? { savedAt: saved.checkedAt } : { error: saved.reason };
        } catch (cacheErr) {
          cacheInfo = { error: cacheErr instanceof Error ? cacheErr.message : String(cacheErr) };
        }
      }
      json(res, 200, { ok: true, model: result.model, review: result.review, cache: cacheInfo });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/kaoyan/annotate") {
    try {
      const body = await readJsonBody(req);
      // 清除纸面批注：只删缓存里的批注，不动批改正文
      if (body?.clear === true) {
        if (body?.id) {
          try {
            const { updateKaoyanReviewExtras } = await import("./kaoyanQuizStore.mjs");
            await updateKaoyanReviewExtras(body.id, { annotations: [], annotationMeta: null });
          } catch {
            // 清缓存失败不影响页面先清掉
          }
        }
        json(res, 200, { ok: true, annotations: [] });
        return;
      }
      const { annotateKaoyanPaper } = await import("./kaoyanQuiz.mjs");
      const result = await annotateKaoyanPaper({
        subject: body?.subject,
        stem: body?.stem,
        answer: body?.answer,
        analysis: body?.analysis,
        draft: body?.draft,
        draftImage: body?.draftImage,
        review: body?.review,
      });
      // 批注落进同一份批改缓存（重开草稿纸还在）；失败不影响本次返回
      let cacheInfo = null;
      if (body?.id) {
        try {
          const { updateKaoyanReviewExtras } = await import("./kaoyanQuizStore.mjs");
          const saved = await updateKaoyanReviewExtras(body.id, {
            annotations: result.annotations,
            annotationMeta: body?.draftMeta,
          });
          cacheInfo = saved.ok ? { savedAt: saved.updatedAt } : { error: saved.reason };
        } catch (cacheErr) {
          cacheInfo = { error: cacheErr instanceof Error ? cacheErr.message : String(cacheErr) };
        }
      }
      json(res, 200, { ok: true, model: result.model, annotations: result.annotations, cache: cacheInfo });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/kaoyan/explain") {
    try {
      const body = await readJsonBody(req);
      const { explainKaoyanWork } = await import("./kaoyanQuiz.mjs");
      const result = await explainKaoyanWork({
        subject: body?.subject,
        stem: body?.stem,
        answer: body?.answer,
        analysis: body?.analysis,
        draft: body?.draft,
        draftImage: body?.draftImage,
        review: body?.review,
        annotations: body?.annotations,
      });
      let cacheInfo = null;
      if (body?.id) {
        try {
          const { updateKaoyanReviewExtras } = await import("./kaoyanQuizStore.mjs");
          const saved = await updateKaoyanReviewExtras(body.id, {
            explanation: result.explanation,
            explanationModel: result.model,
          });
          cacheInfo = saved.ok ? { savedAt: saved.updatedAt } : { error: saved.reason };
        } catch (cacheErr) {
          cacheInfo = { error: cacheErr instanceof Error ? cacheErr.message : String(cacheErr) };
        }
      }
      json(res, 200, { ok: true, model: result.model, explanation: result.explanation, cache: cacheInfo });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/kaoyan/review") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const { readKaoyanReview } = await import("./kaoyanQuizStore.mjs");
      const result = await readKaoyanReview(requestUrl.searchParams.get("id") || "");
      if (!result.ok) {
        json(res, 400, { ok: false, message: result.reason });
        return;
      }
      json(res, 200, {
        ok: true,
        review: result.record?.review ?? null,
        model: result.record?.model || "",
        checkedAt: result.record?.checkedAt || "",
        annotations: result.record?.annotations ?? [],
        annotationMeta: result.record?.annotationMeta ?? null,
        explanation: result.record?.explanation?.text || "",
        explanationModel: result.record?.explanation?.model || "",
        explanationAt: result.record?.explanation?.at || "",
      });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/kaoyan/draft") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const { readKaoyanDraft } = await import("./kaoyanQuizStore.mjs");
      const result = await readKaoyanDraft(requestUrl.searchParams.get("id") || "");
      if (!result.ok) {
        json(res, 400, { ok: false, message: result.reason });
        return;
      }
      json(res, 200, { ok: true, draft: result.draft ?? null });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "PUT" && pathname === "/api/kaoyan/draft") {
    try {
      const body = await readJsonBody(req);
      const { writeKaoyanDraft } = await import("./kaoyanQuizStore.mjs");
      const result = await writeKaoyanDraft(body);
      if (!result.ok) {
        json(res, 400, { ok: false, message: result.reason });
        return;
      }
      json(res, 200, { ok: true, updatedAt: result.updatedAt });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/kaoyan/history") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const params = requestUrl.searchParams;
      const subjectParam = params.get("subject") || "";
      const subject =
        subjectParam === "english" || subjectParam === "mechanical" || subjectParam === "math"
          ? subjectParam
          : undefined;
      // folder：文件夹 id = 只回该文件夹；"none" = 只回未分组；缺省不过滤
      const folderParam = params.get("folder") || "";
      const folder =
        folderParam === "none" || /^[A-Za-z0-9_-]{1,80}$/.test(folderParam) ? folderParam : undefined;
      const days = Math.min(3650, Math.max(1, Number(params.get("days")) || 7));
      const limit = Math.min(5000, Math.max(1, Number(params.get("limit")) || 100));
      const { readKaoyanHistory } = await import("./kaoyanQuizStore.mjs");
      const history = await readKaoyanHistory({ subject, folder, days, limit });
      json(res, 200, { ok: true, count: history.questions.length, questions: history.questions });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // ----------------------- 题库：MD 导入拆题 + 文件夹管理 -----------------------

  // 导入 md 题库文件：AI 逐块拆题后批量落盘到目标文件夹（新文件夹按需创建）
  if (req.method === "POST" && pathname === "/api/kaoyan/import-md") {
    try {
      const body = await readJsonBody(req);
      const subject =
        body?.subject === "english" || body?.subject === "mechanical" ? body.subject : "math";
      const content = String(body?.content || "");
      if (!content.trim()) {
        json(res, 400, { ok: false, message: "文件内容是空的" });
        return;
      }
      if (content.length > 300_000) {
        json(res, 400, { ok: false, message: "文件太大（超过 300KB），请拆成多个 md 分批导入" });
        return;
      }
      const filename = String(body?.filename || "").slice(0, 200);
      const { listKaoyanFolders, createKaoyanFolder, appendImportedKaoyanQuestions } = await import(
        "./kaoyanQuizStore.mjs"
      );
      let folderId = String(body?.folderId || "");
      let folderName = "";
      if (folderId) {
        const hit = (await listKaoyanFolders()).folders.find((f) => f?.id === folderId);
        if (!hit) {
          json(res, 400, { ok: false, message: "目标文件夹不存在，刷新后重选" });
          return;
        }
        folderName = String(hit.name || "");
      } else {
        const newName =
          String(body?.newFolderName || "").trim() || filename.replace(/\.(md|markdown|txt)$/i, "");
        const created = await createKaoyanFolder(newName);
        if (!created.ok) {
          // 同名文件夹已存在 → 直接放进已有的那个；其余错误才挡
          const hit = (await listKaoyanFolders()).folders.find(
            (f) => f?.name === String(newName).trim().slice(0, 60),
          );
          if (!hit) {
            json(res, 400, { ok: false, message: created.reason });
            return;
          }
          folderId = String(hit.id);
          folderName = String(hit.name || "");
        } else {
          folderId = created.folder.id;
          folderName = created.folder.name;
        }
      }
      const { splitKaoyanQuestionsFromMd } = await import("./kaoyanQuiz.mjs");
      const split = await splitKaoyanQuestionsFromMd({ content, subject });
      const saved = await appendImportedKaoyanQuestions({
        subject,
        folder: folderId,
        origin: filename,
        questions: split.questions,
      });
      // 导入题同样走 git 备份后台链
      if (saved.count) {
        const { syncKaoyanQuizDay } = await import("./kaoyanQuizGit.mjs");
        syncKaoyanQuizDay(saved.date).then(
          (r) => {
            if (!r.ok) console.warn("[kaoyan-quiz] git 备份失败:", r.error || r.reason);
          },
          (err) => console.warn("[kaoyan-quiz] git 备份失败:", err instanceof Error ? err.message : String(err)),
        );
      }
      json(res, 200, {
        ok: true,
        count: saved.count,
        folder: { id: folderId, name: folderName },
        model: split.model,
        errors: split.errors,
        date: saved.date,
      });
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/kaoyan/folders") {
    try {
      const { listKaoyanFolders } = await import("./kaoyanQuizStore.mjs");
      const { folders } = await listKaoyanFolders();
      json(res, 200, { ok: true, folders });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/kaoyan/folders") {
    try {
      const body = await readJsonBody(req);
      const { createKaoyanFolder } = await import("./kaoyanQuizStore.mjs");
      const result = await createKaoyanFolder(body?.name, body?.parent);
      if (!result.ok) {
        json(res, 400, { ok: false, message: result.reason });
        return;
      }
      json(res, 200, { ok: true, folder: result.folder });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "PUT" && pathname === "/api/kaoyan/folders") {
    try {
      const body = await readJsonBody(req);
      const { renameKaoyanFolder } = await import("./kaoyanQuizStore.mjs");
      const result = await renameKaoyanFolder(body?.id, body?.name);
      if (!result.ok) {
        json(res, 400, { ok: false, message: result.reason });
        return;
      }
      json(res, 200, { ok: true, folder: result.folder });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "DELETE" && pathname === "/api/kaoyan/folders") {
    try {
      const requestUrl = new URL(req.url || "", "http://127.0.0.1");
      const { deleteKaoyanFolder } = await import("./kaoyanQuizStore.mjs");
      const result = await deleteKaoyanFolder(requestUrl.searchParams.get("id") || "");
      if (!result.ok) {
        json(res, 400, { ok: false, message: result.reason });
        return;
      }
      json(res, 200, { ok: true, id: result.id });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 题目移动到文件夹（folder 空 = 移回未分组）
  if (req.method === "POST" && pathname === "/api/kaoyan/move") {
    try {
      const body = await readJsonBody(req);
      const { moveKaoyanQuestion } = await import("./kaoyanQuizStore.mjs");
      const result = await moveKaoyanQuestion(body?.id, body?.folder);
      if (!result.ok) {
        json(res, 400, { ok: false, message: result.reason });
        return;
      }
      json(res, 200, { ok: true, id: result.id, folder: result.folder, date: result.date });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/plan-quota") {
    try {
      const { queryPlanQuotas } = await import("./planQuota.mjs");
      json(res, 200, await queryPlanQuotas());
    } catch (err) {
      json(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  // ----------------------- 「电脑状态」fleet -------------------------------
  // 心跳：客户端登记本机状态并顺路取走远程命令；回报结果可捎在同一路径。
  if (req.method === "POST" && pathname === "/api/fleet/heartbeat") {
    try {
      const body = await readJsonBody(req);
      const id = fleetStr(body?.id, 80);
      if (!id) {
        json(res, 400, { ok: false, message: "缺少机器 id" });
        return;
      }
      const now = Date.now();
      let machine = fleetMachines.get(id);
      if (!machine) {
        machine = { id, name: id, lastSeen: 0, status: null, queue: [], sent: [], lastCommand: null };
        fleetMachines.set(id, machine);
      }
      machine.name = fleetStr(body?.status?.name, 80) || machine.name || id;
      machine.lastSeen = now;
      machine.status = body?.status && typeof body.status === "object" ? body.status : null;
      // 执行回报：按 cmdId 记录最近一次远程命令结果
      const result = body?.result;
      if (result && typeof result.cmdId === "string" && result.cmdId) {
        machine.sent = (machine.sent || []).filter((c) => c.cmdId !== result.cmdId);
        machine.lastCommand = {
          cmdId: fleetStr(result.cmdId, 80),
          cmd: fleetStr(result.cmd, 40) || "git-pull",
          ok: result.ok === true,
          message: fleetStr(result.message, 500),
          output: fleetStr(result.output, 2000) || undefined,
          finishedAt: Number(result.finishedAt) || now,
        };
      }
      fleetPruneCommands(machine, now);
      // 取走待下发命令（本次响应带回；标记 sent 等回报，超时未回报自动过期）
      const commands = machine.queue;
      if (commands.length) {
        machine.queue = [];
        machine.sent = [
          ...(machine.sent || []),
          ...commands.map((c) => ({ ...c, sentAt: now })),
        ];
      }
      schedulePersistFleetMachines();
      json(res, 200, { ok: true, commands });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 列表：电脑名 / 在线 / git 版本 / 最近命令 / 最近一次远程命令结果
  if (req.method === "GET" && pathname === "/api/fleet/machines") {
    const now = Date.now();
    const machines = [...fleetMachines.values()]
      .map((m) => ({
        id: m.id,
        name: m.name || m.id,
        online: now - m.lastSeen < FLEET_ONLINE_WINDOW_MS,
        lastSeen: m.lastSeen,
        pendingCommands: (m.queue || []).length + (m.sent || []).length,
        lastCommand: m.lastCommand || null,
        status: m.status || null,
      }))
      .sort((a, b) => b.lastSeen - a.lastSeen);
    json(res, 200, { ok: true, now, machines });
    return;
  }

  // 下发命令：目前仅 git-pull。命令入队，等目标电脑下次心跳取走执行。
  if (req.method === "POST" && pathname === "/api/fleet/command") {
    try {
      const body = await readJsonBody(req);
      const id = fleetStr(body?.id, 80);
      const cmd = fleetStr(body?.cmd, 40) || "git-pull";
      if (!id) {
        json(res, 400, { ok: false, message: "缺少机器 id" });
        return;
      }
      const machine = fleetMachines.get(id);
      if (!machine) {
        json(res, 404, { ok: false, message: `未知电脑 ${id}（等它上线一次后再试）` });
        return;
      }
      const now = Date.now();
      fleetPruneCommands(machine, now);
      const pending = [
        ...(machine.queue || []),
        ...(machine.sent || []),
      ];
      if (pending.some((c) => c.cmd === cmd)) {
        json(res, 200, {
          ok: true,
          queued: false,
          message: "该电脑已有同类命令在等待执行，忽略重复下发。",
        });
        return;
      }
      const entry = {
        cmdId: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        cmd,
        requestedAt: now,
      };
      machine.queue = [...(machine.queue || []), entry].slice(-FLEET_CMD_QUEUE_CAP);
      schedulePersistFleetMachines();
      json(res, 202, {
        ok: true,
        queued: true,
        cmdId: entry.cmdId,
        message: "命令已排队，等待该电脑心跳取走（最长约 1 小时），结果执行后随即回显在该行。",
      });
    } catch (err) {
      json(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  // -------------------------------------------------------------------------

  if (req.method === "GET" && pathname === "/api/part-drawing-dimensions") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const search = String(u.searchParams.get("search") ?? "").trim();
      const limit = Math.min(Math.max(Number(u.searchParams.get("limit") || 500) || 500, 1), 5000);
      const result = await queryPartDrawingDimensionsFromDb({ search, limit });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        rows: [],
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/part-drawing-dimensions/update-is-cut") {
    try {
      const body = await readJsonBody(req);
      const id = Math.floor(Number(body?.id) || 0);
      const isCut = body?.isCut === true;
      const result = await updatePartDrawingDimensionIsCutInDb({ id, isCut });
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/part-drawing-dimension-thumbnail") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const recordId = Math.floor(Number(u.searchParams.get("id") || 0));
      if (recordId <= 0) {
        json(res, 400, { error: "缺少有效 id" });
        return;
      }
      const png = await readPartDrawingDimensionThumbnailPng(recordId);
      if (!png || png.length === 0) {
        json(res, 404, { error: "无缩略图" });
        return;
      }
      const fileName = `part_drawing_${recordId}.png`;
      const download = u.searchParams.get("download") === "1";
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(png);
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/db-proxy-forward") {
    try {
      const body = await readJsonBody(req);
      const action = String(body?.action ?? "").trim();
      let result;
      if (isLocalTopologyTable(body?.table) || (action === "ping" && !body?.table)) {
        // ping 无 table：本机拓扑库健康检查（不再打 InfinityFree）
        result = isLocalTopologyTable(body?.table)
          ? await handleLocalTopologyDbProxy(body)
          : await handleLocalTopologyDbProxy({ action: "ping" });
      } else if (isLocalVectorTable(body?.table)) {
        result = await handleLocalVectorDbProxy(body);
      } else {
        result = await forwardDbProxyRequest(body);
      }
      const status = Number(result?.status) || 200;
      const text = typeof result?.text === "string" ? result.text : JSON.stringify(result ?? {});
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(text);
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/benddim-visualizations") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const search = String(u.searchParams.get("search") ?? "").trim();
      const limit = Math.min(Math.max(Number(u.searchParams.get("limit") || 500) || 500, 1), 2000);
      const source = String(u.searchParams.get("source") ?? "").trim();
      const result = await queryBenddimVisualizations({ search, limit, source });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        runs: [],
        rows: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/benddim-visualization-image") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const recordId = Math.floor(Number(u.searchParams.get("id") || 0));
      if (recordId <= 0) {
        json(res, 400, { error: "缺少有效 id" });
        return;
      }
      const img = await readBenddimVisualizationImage(recordId);
      if (!img || !img.body || img.body.length === 0) {
        json(res, 404, { error: "无图片" });
        return;
      }
      const ext = img.format === "svg" ? "svg" : "png";
      const fileName = `benddim_${recordId}.${ext}`;
      const download = u.searchParams.get("download") === "1";
      res.writeHead(200, {
        "Content-Type": img.contentType,
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(img.body);
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/part-drawing-dimension-file") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const recordId = Math.floor(Number(u.searchParams.get("id") || 0));
      if (recordId <= 0) {
        json(res, 400, { error: "缺少有效 id" });
        return;
      }
      const filePathRaw = await readPartDrawingDimensionFilePath(recordId);
      if (!filePathRaw) {
        json(res, 404, { error: "未找到记录或文件路径为空" });
        return;
      }
      const filePath = path.resolve(filePathRaw.trim());
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        json(res, 404, { error: "不是文件" });
        return;
      }
      const buf = await fs.readFile(filePath);
      const name = path.basename(filePath);
      const download = u.searchParams.get("download") === "1";
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(buf);
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
        json(res, 404, { error: "文件不存在" });
        return;
      }
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  // Mod 制作监控：mod 管线脚本每次骨骼/网格变换后调 run\snap_3view.py，
  // 在 MOD_MONITOR_ROOT\<项目>\<seq:03d>\ 落 {front,back,side,top}.png 并追加 steps.json
  const MOD_MONITOR_ROOT = (process.env.MOD_MONITOR_DIR || "E:\\mod_make\\mod_monitor").trim();
  if (req.method === "GET" && pathname === "/api/mod-monitor") {
    try {
      const projects = [];
      if (existsSync(MOD_MONITOR_ROOT)) {
        for (const ent of await fs.readdir(MOD_MONITOR_ROOT, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const stepsFile = path.join(MOD_MONITOR_ROOT, ent.name, "steps.json");
          if (!existsSync(stepsFile)) continue;
          try {
            const data = JSON.parse(await fs.readFile(stepsFile, "utf-8"));
            const steps = Array.isArray(data?.steps) ? data.steps : [];
            for (const s of steps) {
              try {
                const dir = path.join(MOD_MONITOR_ROOT, ent.name, String(Math.floor(Number(s.seq) || 0)).padStart(3, "0"));
                s.ver = Math.floor((await fs.stat(dir)).mtimeMs);
              } catch {
                s.ver = 0;
              }
            }
            projects.push({ id: ent.name, steps });
          } catch {
            // 单项目 steps.json 损坏不拖垮整个列表
          }
        }
      }
      json(res, 200, { projects });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/mod-monitor/img") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const p = String(u.searchParams.get("p") || "");
      const s = String(u.searchParams.get("s") || "");
      const v = String(u.searchParams.get("v") || "");
      if (!/^[A-Za-z0-9_-]+$/.test(p) || !/^\d+$/.test(s) || !/^[a-z0-9_]+$/.test(v)) {
        json(res, 400, { error: "参数非法" });
        return;
      }
      const rootResolved = path.resolve(MOD_MONITOR_ROOT);
      let file = path.resolve(rootResolved, p, s.padStart(3, "0"), `${v}.png`);
      let ctype = "image/png";
      if (!existsSync(file)) {
        const alt = file.replace(/\.png$/, ".gif");
        if (existsSync(alt)) { file = alt; ctype = "image/gif"; }
      }
      if (!file.startsWith(rootResolved + path.sep)) {
        json(res, 400, { error: "参数非法" });
        return;
      }
      if (!existsSync(file)) {
        json(res, 404, { error: "无图片" });
        return;
      }
      const buf = await fs.readFile(file);
      res.writeHead(200, {
        "Content-Type": ctype,
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(buf);
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/assembly-bom-list") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const search = String(u.searchParams.get("search") ?? "").trim();
      const limit = Math.min(Math.max(Number(u.searchParams.get("limit") || 500) || 500, 1), 5000);
      const bomTypeRaw = String(u.searchParams.get("bomType") ?? "all").trim().toLowerCase();
      const bomType = bomTypeRaw === "part" || bomTypeRaw === "paint" ? bomTypeRaw : "all";
      const includeCompleted = u.searchParams.get("includeCompleted") !== "0";
      const result = await queryAssemblyBomList({ search, limit, bomType, includeCompleted });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        rows: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/part-bom-exports") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const includeCompleted = u.searchParams.get("includeCompleted") !== "0";
      const result = await listPartBomExports({ includeCompleted });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        rows: [],
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/part-bom-set-complete") {
    try {
      const body = await readJsonBody(req);
      const result = await setExportWorkflowComplete({
        exportId: body?.exportId,
        excelPath: body?.excelPath,
        assemblyPath: body?.assemblyPath,
        exportType: body?.exportType,
        assemblyDisplayName: body?.assemblyDisplayName,
        workflowComplete: Boolean(body?.workflowComplete),
      });
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/part-bom-query-by-excel") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const excelPath = String(u.searchParams.get("excelPath") ?? "").trim();
      const result = await queryPartBomWorkflowByExcel({ excelPath });
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        export: null,
        items: [],
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/part-bom-sync-from-excel") {
    try {
      const body = await readJsonBody(req);
      const result = await syncPartBomWorkflowFromExcel({
        excelPath: body?.excelPath,
        assemblyPath: body?.assemblyPath,
        exportType: body?.exportType,
        assemblyDisplayName: body?.assemblyDisplayName,
      });
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        export: null,
        items: [],
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/part-bom-update-production-status") {
    try {
      const body = await readJsonBody(req);
      const result = await updatePartBomProductionStatus({
        itemId: body?.itemId,
        categoryGroup: body?.categoryGroup,
        productionStatus: body?.productionStatus,
      });
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/part-bom-mark-category-status") {
    try {
      const body = await readJsonBody(req);
      const result = await markPartBomCategoryStatus({
        exportId: body?.exportId,
        categoryGroup: body?.categoryGroup,
        productionStatus: body?.productionStatus,
      });
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/part-bom-material-aggregate") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const partNameKeyword = String(u.searchParams.get("partNameKeyword") ?? "").trim();
      const result = await aggregateIncompletePartBom({ partNameKeyword });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        rows: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/whole-machine-registry") {
    try {
      const result = await listRegisteredWholeMachines();
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        rows: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/part-bom-machine-catalog-aggregate") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const machineNameKeyword = String(u.searchParams.get("machineNameKeyword") ?? "").trim();
      const result = await aggregateIncompleteMachineCatalog({ machineNameKeyword });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        rows: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/assembly-bom-detail") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const assemblyPath = String(u.searchParams.get("assemblyPath") ?? "").trim();
      const paintExcelPath = String(u.searchParams.get("paintExcelPath") ?? "").trim();
      const paintExportType = String(u.searchParams.get("paintExportType") ?? "").trim();
      const skipAutoExcelRefresh =
        u.searchParams.get("skipAutoExcelRefresh") === "1" ||
        u.searchParams.get("skipAutoExcelRefresh") === "true";
      if (!assemblyPath) {
        json(res, 400, { success: false, message: "缺少 assemblyPath", items: [], partFileRows: [] });
        return;
      }
      const result = await queryAssemblyBomDetail({
        assemblyPath,
        preferredExcelPath: paintExcelPath || undefined,
        preferredExportType: paintExportType || undefined,
        skipAutoExcelRefresh,
      });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        items: [],
        partFileRows: [],
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/assembly-bom-sync-from-excel") {
    try {
      const body = await readJsonBody(req);
      const assemblyPath = String(body?.assemblyPath ?? "").trim();
      const excelPath = String(body?.excelPath ?? "").trim();
      const exportType = String(body?.exportType ?? "").trim();
      const assemblyDisplayName = String(body?.assemblyDisplayName ?? "").trim();
      if (!assemblyPath || !excelPath) {
        json(res, 400, { success: false, message: "缺少 assemblyPath 或 excelPath", items: [] });
        return;
      }
      const result = await syncAssemblyBomFromExcel({
        assemblyPath,
        excelPath,
        exportType: exportType || "喷漆",
        assemblyDisplayName,
      });
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        items: [],
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/assembly-bom-compute-paint-bom") {
    try {
      const body = await readJsonBody(req);
      const assemblyPath = String(body?.assemblyPath ?? "").trim();
      if (!assemblyPath) {
        json(res, 400, { success: false, message: "缺少 assemblyPath", items: [] });
        return;
      }
      const result = await computePaintBomForAssembly({
        assemblyPath,
        preferredExcelPath: typeof body?.preferredExcelPath === "string" ? body.preferredExcelPath : undefined,
        assemblyDisplayName: typeof body?.assemblyDisplayName === "string" ? body.assemblyDisplayName : undefined,
      });
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        items: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/assembly-bom-thumbnail") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const recordId = Math.floor(Number(u.searchParams.get("id") || 0));
      if (recordId <= 0) {
        json(res, 400, { error: "缺少有效 id" });
        return;
      }
      const png = await readAssemblyBomThumbnailPng(recordId);
      if (!png || png.length === 0) {
        json(res, 404, { error: "无缩略图" });
        return;
      }
      const download = u.searchParams.get("download") === "1";
      const fileName = `assembly_bom_${recordId}.png`;
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(png);
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/assembly-bom-item-thumbnail") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const partName = String(u.searchParams.get("partName") ?? "").trim();
      const partPath = String(u.searchParams.get("partPath") ?? "").trim();
      if (!partName && !partPath) {
        json(res, 400, { error: "缺少 partName 或 partPath" });
        return;
      }
      const png = await readAssemblyBomItemThumbnailPng({ partName, partPath });
      if (!png || png.length === 0) {
        json(res, 404, { error: "无缩略图" });
        return;
      }
      const download = u.searchParams.get("download") === "1";
      const safeName = (partName || "part").replace(/[^\w\-\.]+/g, "_").slice(0, 60);
      const fileName = `${safeName}.png`;
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(png);
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  // ======================== 零件库存（公网 MySQL） =========================
  if (req.method === "GET" && pathname === "/api/part-inventory/ping") {
    try {
      const result = await pingCloudInventory();
      json(res, 200, {
        success: result.ok,
        message: result.ok ? "公网 MySQL 可达" : "公网 MySQL 不可达",
        endpoint: getCloudInventoryEndpoint(),
        table: PART_INVENTORY_REMOTE_TABLE,
        version: result.version,
      });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/part-inventory/ensure-table") {
    try {
      await ensureCloudInventoryTable();
      json(res, 200, {
        success: true,
        message: `已确保公网表 ${PART_INVENTORY_REMOTE_TABLE} 存在`,
        endpoint: getCloudInventoryEndpoint(),
        table: PART_INVENTORY_REMOTE_TABLE,
      });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/part-inventory") {
    try {
      const rows = await selectAllCloudInventory();
      const items = rows.map((r) => ({
        id: r.id != null ? String(r.id) : "",
        partName: r.part_name ?? "",
        partType: r.part_type ?? "",
        quantity: Number(r.quantity ?? 0),
        note: r.note ?? "",
        createdAt: r.created_at ? Date.parse(r.created_at) || 0 : 0,
        updatedAt: r.updated_at ? Date.parse(r.updated_at) || 0 : 0,
      }));
      json(res, 200, {
        success: true,
        message: "ok",
        items,
        updatedAt: Date.now(),
        endpoint: getCloudInventoryEndpoint(),
        table: PART_INVENTORY_REMOTE_TABLE,
      });
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        items: [],
        updatedAt: null,
      });
    }
    return;
  }
  /** upsert 单条：按 part_name + part_type 唯一；先 select 后 update 或 insert。 */
  if (req.method === "POST" && pathname === "/api/part-inventory/upsert") {
    try {
      const body = await readJsonBody(req);
      const partName = String(body?.partName ?? "").trim();
      const partType = String(body?.partType ?? "").trim() || "其他";
      const quantity = Math.max(0, Math.floor(Number(body?.quantity) || 0));
      const note = body?.note == null ? "" : String(body.note);
      if (!partName) {
        json(res, 400, { success: false, message: "零件名称不能为空", item: null });
        return;
      }
      const existing = await selectCloudInventoryByKey(partName, partType);
      if (existing) {
        // 按 id 精确更新：避开 part_name 单字段 where 会误改同名不同 part_type 行的坑
        await updateCloudInventoryById(existing.id, { quantity, note });
      } else {
        await insertCloudInventoryBatch([{ part_name: partName, part_type: partType, quantity, note }]);
      }
      json(res, 200, {
        success: true,
        message: `已写入 ${partName}（${partType}）数量 ${quantity}`,
        item: {
          id: existing ? String(existing.id) : "",
          partName,
          partType,
          quantity,
          note,
          createdAt: existing ? Date.parse(existing.created_at) || 0 : Date.now(),
          updatedAt: Date.now(),
        },
      });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err), item: null });
    }
    return;
  }
  /** 批量按 delta 调整：正数入库（自动新建），负数出库（扣到 0）。 */
  if (req.method === "POST" && pathname === "/api/part-inventory/adjust") {
    try {
      const body = await readJsonBody(req);
      const adjusts = Array.isArray(body?.adjusts) ? body.adjusts : [];
      if (adjusts.length === 0) {
        json(res, 400, { success: false, message: "无调整项", affected: 0, items: [] });
        return;
      }
      let affected = 0;
      const toInsert = [];
      for (const adj of adjusts) {
        const partName = String(adj?.partName ?? "").trim();
        if (!partName) continue;
        const partType = String(adj?.partType ?? "").trim() || "其他";
        const delta = Math.floor(Number(adj?.delta) || 0);
        if (delta === 0) continue;
        const note = adj?.note == null ? "" : String(adj.note);
        const existing = await selectCloudInventoryByKey(partName, partType);
        if (existing) {
          const cur = Math.max(0, Math.floor(Number(existing.quantity) || 0));
          const next = Math.max(0, cur + delta);
          // 按 id 精确更新：避开 part_name 单字段 where 会误改同名不同 part_type 行的坑
          await updateCloudInventoryById(existing.id, {
            quantity: next,
            note: note || existing.note || "",
          });
          affected += 1;
        } else if (delta > 0) {
          toInsert.push({ part_name: partName, part_type: partType, quantity: delta, note });
          affected += 1;
        }
      }
      if (toInsert.length > 0) {
        await insertCloudInventoryBatch(toInsert);
      }
      const all = await selectAllCloudInventory();
      const items = all.map((r) => ({
        id: r.id != null ? String(r.id) : "",
        partName: r.part_name ?? "",
        partType: r.part_type ?? "",
        quantity: Number(r.quantity ?? 0),
        note: r.note ?? "",
        createdAt: r.created_at ? Date.parse(r.created_at) || 0 : 0,
        updatedAt: r.updated_at ? Date.parse(r.updated_at) || 0 : 0,
      }));
      json(res, 200, {
        success: true,
        message: `已应用 ${affected} 项变更`,
        affected,
        items,
      });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err), affected: 0, items: [] });
    }
    return;
  }
  /** 直接设置某条数量（按 part_name+part_type 唯一定位） */
  if (req.method === "POST" && pathname === "/api/part-inventory/set") {
    try {
      const body = await readJsonBody(req);
      const partName = String(body?.partName ?? "").trim();
      const partType = String(body?.partType ?? "").trim() || "其他";
      const quantity = Math.max(0, Math.floor(Number(body?.quantity) || 0));
      if (!partName) {
        json(res, 400, { success: false, message: "零件名称不能为空", item: null });
        return;
      }
      const existing = await selectCloudInventoryByKey(partName, partType);
      if (!existing) {
        json(res, 400, { success: false, message: "未找到该零件", item: null });
        return;
      }
      // 按 id 精确更新：避开 part_name 单字段 where 会误改同名不同 part_type 行的坑
      await updateCloudInventoryById(existing.id, { quantity });
      json(res, 200, {
        success: true,
        message: `已修改 ${partName} 数量为 ${quantity}`,
        item: {
          id: String(existing.id),
          partName,
          partType,
          quantity,
          note: existing.note ?? "",
          createdAt: Date.parse(existing.created_at) || 0,
          updatedAt: Date.now(),
        },
      });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err), item: null });
    }
    return;
  }
  /** 按 part_name + part_type 删除 */
  if (req.method === "POST" && pathname === "/api/part-inventory/delete") {
    try {
      const body = await readJsonBody(req);
      const partName = String(body?.partName ?? "").trim();
      const partType = String(body?.partType ?? "").trim() || "其他";
      if (!partName) {
        json(res, 400, { success: false, message: "零件名称不能为空" });
        return;
      }
      const deleted = await deleteCloudInventoryWhere(partName, partType);
      json(res, 200, {
        success: deleted > 0,
        message: deleted > 0 ? "已删除一条库存记录" : "未找到该零件",
      });
    } catch (err) {
      json(res, 500, { success: false, message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  // ======================== /零件库存 =========================
  // ======================== 手动备料（本机 SQLite） =========================
  if (req.method === "GET" && pathname === "/api/manual-material-prep") {
    try {
      const result = await listManualPrepItems();
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        dbPath: getManualMaterialPrepDbPath(),
        items: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/manual-material-prep/events") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const limit = Math.min(Math.max(Number(u.searchParams.get("limit") || 200) || 200, 1), 2000);
      const result = await listManualPrepEvents({ limit });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        events: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/manual-material-prep/machines") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const partName = String(u.searchParams.get("partName") ?? "").trim();
      const result = await lookupPartBomMachinesForPart(partName);
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        partName: "",
        matchedPartNames: [],
        machines: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/manual-material-prep/capacity") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const syncFromSw = u.searchParams.get("syncFromSw") === "1";
      let syncNote = "";
      if (syncFromSw) {
        try {
          const sync = await postSwBridge({ action: "sync_whole_machine_part_bom" }, 180_000);
          if (sync && sync.success) {
            syncNote = String(sync.message || "已从当前装配体同步整机").trim();
          } else {
            const fail = String(sync?.message || "").trim();
            if (fail && !/桥不可用|未连接|SolidWorks/i.test(fail)) {
              syncNote = fail;
            }
          }
        } catch {
          /* SW 未开或同步失败时仍用库内已有整机 BOM 计算 */
        }
      }
      const result = await computeManualPrepMachineCapacity({
        keyword: String(u.searchParams.get("keyword") ?? "").trim(),
        machineName: String(u.searchParams.get("machineName") ?? "").trim(),
        targetUnits: Number(u.searchParams.get("targetUnits") || 1),
        includeAllParts: u.searchParams.get("includeAllParts") !== "0",
      });
      if (syncNote) {
        result.message = result.message ? `${syncNote}；${result.message}` : syncNote;
      }
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        prepItemCount: 0,
        targetUnits: 1,
        makeableMachineCount: 0,
        makeableUnitTotal: 0,
        machines: [],
      });
    }
    return;
  }
  if (req.method === "GET" && pathname === "/api/manual-material-prep/thumbnails") {
    try {
      const u = new URL(req.url || "", "http://127.0.0.1");
      const keyword = String(u.searchParams.get("keyword") ?? "").trim();
      const limit = Math.min(Math.max(Number(u.searchParams.get("limit") || 400) || 400, 1), 2000);
      const result = await listManualPrepThumbnails({ keyword, limit });
      json(res, 200, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        items: [],
        total: 0,
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/manual-material-prep/upsert") {
    try {
      const body = await readJsonBody(req);
      const result = await upsertManualPrepItem(body || {});
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        item: null,
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/manual-material-prep/set") {
    try {
      const body = await readJsonBody(req);
      const result = await setManualPrepQuantity(body || {});
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        item: null,
      });
    }
    return;
  }
  if (req.method === "POST" && pathname === "/api/manual-material-prep/delete") {
    try {
      const body = await readJsonBody(req);
      const result = await deleteManualPrepItem(body || {});
      json(res, result.success ? 200 : 400, result);
    } catch (err) {
      json(res, 500, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  // ======================== /手动备料 =========================
  if ((req.method === "GET" || req.method === "DELETE") && pathname === "/api/sw-plugin-logs") {
    try {
      const upstream = await fetch(`${SW_PLUGIN_BRIDGE_URL}/api/sw-plugin-logs`, { method: req.method });
      const body = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {
        "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      });
      res.end(body);
    } catch (err) {
      text(res, 502, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/sw-plugin-log") {
    try {
      const chunks = [];
      const targetUrl = `${SW_PLUGIN_BRIDGE_URL}/api/sw-plugin-log`;
      const url = new URL(targetUrl);
      const portRaw = url.port;
      const port = portRaw
        ? Number(portRaw)
        : url.protocol === "https:"
          ? 443
          : 80;
      await new Promise((resolve, reject) => {
        const preq = httpRequest(
          {
            hostname: url.hostname,
            port,
            path: "/api/sw-plugin-log",
            method: "GET",
            timeout: 15_000,
          },
          (pres) => {
            pres.on("data", (c) => chunks.push(c));
            pres.on("end", resolve);
          },
        );
        preq.on("error", reject);
        preq.end();
      });
      const buf = Buffer.concat(chunks);
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8; Cache-Control=no-store",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      });
      res.end(buf);
    } catch (err) {
      text(res, 502, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "DELETE" && pathname === "/api/sw-plugin-log") {
    try {
      const chunks = [];
      let upstreamStatus = 502;
      const targetUrl = `${SW_PLUGIN_BRIDGE_URL}/api/sw-plugin-log`;
      const url = new URL(targetUrl);
      const portRaw = url.port;
      const port = portRaw
        ? Number(portRaw)
        : url.protocol === "https:"
          ? 443
          : 80;
      await new Promise((resolve, reject) => {
        const preq = httpRequest(
          {
            hostname: url.hostname,
            port,
            path: "/api/sw-plugin-log",
            method: "DELETE",
            timeout: 15_000,
          },
          (pres) => {
            upstreamStatus = pres.statusCode ?? 502;
            pres.on("data", (c) => chunks.push(c));
            pres.on("end", resolve);
          },
        );
        preq.on("error", reject);
        preq.end();
      });
      const buf = Buffer.concat(chunks);
      const status =
        upstreamStatus >= 200 && upstreamStatus < 600 ? upstreamStatus : 502;
      res.writeHead(status, {
        "Content-Type": "text/plain; charset=utf-8; Cache-Control=no-store",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      });
      res.end(buf);
    } catch (err) {
      text(res, 502, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/ptools-command-bridge") {
    try {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);
      const result = await new Promise((resolve, reject) => {
        const target = new URL(`${PTOOLS_BRIDGE_URL}/`);
        const port =
          target.port ||
          (target.protocol === "https:" ? "443" : target.protocol === "http:" ? "80" : "");
        const opt = {
          hostname: target.hostname,
          port: port ? Number(port) : 80,
          path: "/",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(raw.length),
          },
          timeout: 600_000,
        };
        const preq = httpRequest(opt, (pres) => {
          const out = [];
          pres.on("data", (c) => out.push(c));
          pres.on("end", () => {
            const buf = Buffer.concat(out);
            const code = pres.statusCode || 502;
            let parsed;
            try {
              parsed = buf.length
                ? JSON.parse(buf.toString("utf8"))
                : { success: false, message: "空响应" };
            } catch {
              parsed = {
                success: false,
                message: `ptools 桥返回非 JSON（HTTP ${code}）`,
              };
            }
            resolve({ code, parsed });
          });
        });
        preq.on("error", reject);
        preq.write(raw);
        preq.end();
      });
      const status = result.code >= 400 ? result.code : 200;
      json(res, status, result.parsed);
    } catch (err) {
      json(res, 502, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/caxa-command-bridge") {
    try {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);
      const result = await new Promise((resolve, reject) => {
        const target = new URL(`${CAXA_BRIDGE_URL}/`);
        const port =
          target.port ||
          (target.protocol === "https:" ? "443" : target.protocol === "http:" ? "80" : "");
        const opt = {
          hostname: target.hostname,
          port: port ? Number(port) : 80,
          path: "/",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(raw.length),
          },
          timeout: 120_000,
        };
        const preq = httpRequest(opt, (pres) => {
          const out = [];
          pres.on("data", (c) => out.push(c));
          pres.on("end", () => {
            const buf = Buffer.concat(out);
            const code = pres.statusCode || 502;
            let parsed;
            try {
              parsed = buf.length
                ? JSON.parse(buf.toString("utf8"))
                : { success: false, message: "空响应" };
            } catch {
              parsed = {
                success: false,
                message: `CAXA 桥返回非 JSON（HTTP ${code}）`,
              };
            }
            resolve({ code, parsed });
          });
        });
        preq.on("error", reject);
        preq.write(raw);
        preq.end();
      });
      const status = result.code >= 400 ? result.code : 200;
      json(res, status, result.parsed);
    } catch (err) {
      json(res, 502, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/cad-command-bridge") {
    try {
      const ensured = await ensureCadBridge({ bridgeUrl: CAD_BRIDGE_URL });
      if (!ensured.ok) {
        json(res, 502, {
          success: false,
          message: ensured.message || "AutoCAD 桥不可用",
        });
        return;
      }
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);
      const result = await new Promise((resolve, reject) => {
        const target = new URL(`${CAD_BRIDGE_URL}/`);
        const port =
          target.port ||
          (target.protocol === "https:" ? "443" : target.protocol === "http:" ? "80" : "");
        const opt = {
          hostname: target.hostname,
          port: port ? Number(port) : 80,
          path: "/",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(raw.length),
          },
          timeout: 600_000,
        };
        const preq = httpRequest(opt, (pres) => {
          const out = [];
          pres.on("data", (c) => out.push(c));
          pres.on("end", () => {
            const buf = Buffer.concat(out);
            const code = pres.statusCode || 502;
            let parsed;
            try {
              parsed = buf.length
                ? JSON.parse(buf.toString("utf8"))
                : { success: false, message: "空响应" };
            } catch {
              parsed = {
                success: false,
                message: `CAD 桥返回非 JSON（HTTP ${code}）`,
              };
            }
            resolve({ code, parsed });
          });
        });
        preq.on("error", reject);
        preq.write(raw);
        preq.end();
      });
      const status = result.code >= 400 ? result.code : 200;
      json(res, status, result.parsed);
    } catch (err) {
      json(res, 502, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/sw-command-bridge") {
    try {
      const ensured = await ensureSwBridge({ bridgeUrl: SW_PLUGIN_BRIDGE_URL });
      if (!ensured.ok) {
        json(res, 502, {
          success: false,
          message: ensured.message || "SolidWorks 桥不可用",
        });
        return;
      }
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);
      const result = await new Promise((resolve, reject) => {
        const target = new URL(`${SW_PLUGIN_BRIDGE_URL}/`);
        const port =
          target.port ||
          (target.protocol === "https:" ? "443" : target.protocol === "http:" ? "80" : "");
        const opt = {
          hostname: target.hostname,
          port: port ? Number(port) : 80,
          path: "/",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(raw.length),
          },
          timeout: 120_000,
        };
        const preq = httpRequest(opt, (pres) => {
          const out = [];
          pres.on("data", (c) => out.push(c));
          pres.on("end", () => {
            const buf = Buffer.concat(out);
            const code = pres.statusCode || 502;
            let parsed;
            try {
              parsed = buf.length
                ? JSON.parse(buf.toString("utf8"))
                : { success: false, message: "空响应" };
            } catch {
              parsed = {
                success: false,
                message: `插件返回非 JSON（HTTP ${code}）`,
              };
            }
            resolve({ code, parsed });
          });
        });
        preq.on("error", reject);
        preq.write(raw);
        preq.end();
      });
      const status = result.code >= 400 ? result.code : 200;
      json(res, status, result.parsed);
    } catch (err) {
      json(res, 502, {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === "GET" && req.url.startsWith("/api/design-notes/asset")) {
    try {
      const u = new URL(req.url, "http://127.0.0.1");
      const rawId = u.searchParams.get("id");
      const id = typeof rawId === "string" ? rawId.trim() : "";
      if (!id) {
        json(res, 400, { error: "缺少 id" });
        return;
      }
      const absPath = resolveDesignNoteAssetAbs(id);
      const ext = path.extname(absPath).toLowerCase();
      const ct = ext === ".png" ? "image/png" : "text/plain; charset=utf-8";
      const buf = await fs.readFile(absPath);
      res.writeHead(200, {
        "Content-Type": ct,
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Cache-Control": "no-store",
      });
      res.end(buf);
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
        json(res, 404, { error: "文件不存在" });
        return;
      }
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "GET" && req.url === "/api/design-notes/list") {
    try {
      const items = await listDesignNoteAssetItems();
      json(res, 200, { ok: true, items });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/design-notes/rename") {
    try {
      const body = await readJsonBody(req);
      const id = typeof body.id === "string" ? body.id.trim() : "";
      const rawNew =
        typeof body.newBaseName === "string"
          ? body.newBaseName
          : typeof body.newTitle === "string"
            ? body.newTitle
            : "";
      const newBaseName = sanitizeDesignNoteBasename(rawNew.replace(/\.(txt|png)$/i, "").trim());
      if (!id) {
        json(res, 400, { error: "缺少 id" });
        return;
      }
      if (!newBaseName) {
        json(res, 400, { error: "新文件名无效" });
        return;
      }
      const oldAbs = resolveDesignNoteAssetAbs(id);
      const ext = path.extname(oldAbs).toLowerCase();
      if (ext !== ".txt" && ext !== ".png") {
        json(res, 400, { error: "不支持的扩展名" });
        return;
      }
      const parentDir = path.dirname(oldAbs);
      const newAbs = path.join(parentDir, `${newBaseName}${ext}`);
      const relToNotes = path.relative(path.normalize(NOTES_DIR), path.normalize(newAbs));
      if (relToNotes.startsWith("..") || path.isAbsolute(relToNotes)) {
        json(res, 400, { error: "非法目标路径" });
        return;
      }
      const newId = designNoteIdFromRelPosix(relToNotes.replace(/\\/g, "/"));
      try {
        await fs.access(oldAbs);
      } catch (accErr) {
        if (accErr && typeof accErr === "object" && "code" in accErr && accErr.code === "ENOENT") {
          json(res, 404, { error: "源文件不存在" });
          return;
        }
        throw accErr;
      }
      if (path.normalize(oldAbs) === path.normalize(newAbs)) {
        json(res, 200, { ok: true, newId });
        return;
      }
      try {
        await fs.access(newAbs);
        json(res, 409, { error: "目标文件已存在" });
        return;
      } catch (exErr) {
        if (!(exErr && typeof exErr === "object" && "code" in exErr && exErr.code === "ENOENT")) {
          throw exErr;
        }
      }
      await fs.rename(oldAbs, newAbs);
      try {
        await casWrite(GRAPH_FILE_PATH, undefined, async (currentRev) => {
          const payload = await readJsonFileOrNull(GRAPH_FILE_PATH);
          if (!payload) {
            const missing = new Error("ENOENT");
            missing.code = "ENOENT";
            throw missing;
          }
          remapAssetIdInGraphPayload(payload, id, newId);
          payload.updatedAt = Date.now();
          payload.rev = currentRev + 1;
          await writeJsonAtomic(GRAPH_FILE_PATH, payload);
          return { rev: payload.rev };
        });
      } catch (graphErr) {
        if (graphErr && typeof graphErr === "object" && "code" in graphErr && graphErr.code === "ENOENT") {
          // 尚无 graph-cache.json，忽略
        } else {
          await fs.rename(newAbs, oldAbs);
          throw graphErr;
        }
      }
      json(res, 200, { ok: true, newId });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/design-notes/delete") {
    try {
      const body = await readJsonBody(req);
      const id = typeof body.id === "string" ? body.id.trim() : "";
      if (!id) {
        json(res, 400, { error: "缺少 id" });
        return;
      }
      const absPath = resolveDesignNoteAssetAbs(id);
      try {
        await fs.unlink(absPath);
      } catch (unlinkErr) {
        if (
          unlinkErr &&
          typeof unlinkErr === "object" &&
          "code" in unlinkErr &&
          unlinkErr.code === "ENOENT"
        ) {
          json(res, 404, { error: "文件不存在" });
          return;
        }
        throw unlinkErr;
      }
      try {
        await casWrite(GRAPH_FILE_PATH, undefined, async (currentRev) => {
          const payload = await readJsonFileOrNull(GRAPH_FILE_PATH);
          if (!payload) return { rev: currentRev };
          stripAssetFromGraphPayload(payload, id);
          payload.updatedAt = Date.now();
          payload.rev = currentRev + 1;
          await writeJsonAtomic(GRAPH_FILE_PATH, payload);
          return { rev: payload.rev };
        });
      } catch (graphErr) {
        if (
          !(graphErr && typeof graphErr === "object" && "code" in graphErr && graphErr.code === "ENOENT")
        ) {
          console.error("design-notes/delete graph update:", graphErr);
        }
      }
      json(res, 200, { ok: true });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/design-notes/save-png") {
    try {
      const body = await readJsonBody(req);
      const rawBase =
        typeof body.baseName === "string"
          ? body.baseName
          : typeof body.filename === "string"
            ? body.filename
            : "";
      const baseName = sanitizeDesignNoteBasename(rawBase.replace(/\.png$/i, "").trim());
      const subDirRaw =
        typeof body.subDir === "string"
          ? body.subDir
          : typeof body.relativeDir === "string"
            ? body.relativeDir
            : "";
      const dirSegments = sanitizeDesignNoteRelDirSegments(subDirRaw);
      let rawB64 = typeof body.pngBase64 === "string" ? body.pngBase64 : "";
      if (typeof rawB64 === "string" && rawB64.includes(",")) {
        rawB64 = rawB64.split(",").pop() ?? "";
      }
      const overwrite = Boolean(body.overwrite);
      if (!baseName) {
        json(res, 400, { error: "文件名无效" });
        return;
      }
      if (!rawB64 || !rawB64.trim()) {
        json(res, 400, { error: "缺少图片数据" });
        return;
      }
      let buf;
      try {
        buf = Buffer.from(String(rawB64).trim(), "base64");
      } catch {
        json(res, 400, { error: "无效的 base64" });
        return;
      }
      if (!buf.length) {
        json(res, 400, { error: "图片数据为空" });
        return;
      }
      if (buf.length > 25 * 1024 * 1024) {
        json(res, 413, { error: "文件过大（最大 25MB）" });
        return;
      }
      await fs.mkdir(NOTES_DIR, { recursive: true });
      const targetDir =
        dirSegments.length > 0 ? path.join(NOTES_DIR, ...dirSegments) : NOTES_DIR;
      await fs.mkdir(targetDir, { recursive: true });
      const abs = path.join(targetDir, `${baseName}.png`);
      const relCheck = path.relative(path.normalize(NOTES_DIR), path.normalize(abs));
      if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
        json(res, 400, { error: "非法保存路径" });
        return;
      }
      try {
        await fs.access(abs);
        if (!overwrite) {
          json(res, 409, { error: "文件已存在", exists: true });
          return;
        }
      } catch (accErr) {
        if (!(accErr && typeof accErr === "object" && "code" in accErr && accErr.code === "ENOENT")) {
          throw accErr;
        }
      }
      await fs.writeFile(abs, buf);
      const relPosix = path.relative(NOTES_DIR, abs).replace(/\\/g, "/");
      const id = designNoteIdFromRelPosix(relPosix);
      json(res, 200, { ok: true, id, baseName, subDir: dirSegments.join("/") });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  /** 在「设计笔记」下创建子文件夹（与新建图表同名归类）；路径段经 sanitize，可多段如 a/b */
  if (req.method === "POST" && req.url === "/api/design-notes/save-txt") {
    try {
      const body = await readJsonBody(req);
      const rawBase =
        typeof body.baseName === "string"
          ? body.baseName
          : typeof body.filename === "string"
            ? body.filename
            : "";
      const baseName = sanitizeDesignNoteBasename(rawBase.replace(/\.txt$/i, "").trim());
      const subDirRaw =
        typeof body.subDir === "string"
          ? body.subDir
          : typeof body.relativeDir === "string"
            ? body.relativeDir
            : "";
      const dirSegments = sanitizeDesignNoteRelDirSegments(subDirRaw);
      const content = typeof body.content === "string" ? body.content : "";
      const overwrite = Boolean(body.overwrite);
      if (!baseName) {
        json(res, 400, { error: "文件名无效" });
        return;
      }
      await fs.mkdir(NOTES_DIR, { recursive: true });
      const targetDir =
        dirSegments.length > 0 ? path.join(NOTES_DIR, ...dirSegments) : NOTES_DIR;
      await fs.mkdir(targetDir, { recursive: true });
      const abs = path.join(targetDir, `${baseName}.txt`);
      const relCheck = path.relative(path.normalize(NOTES_DIR), path.normalize(abs));
      if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
        json(res, 400, { error: "非法保存路径" });
        return;
      }
      try {
        await fs.access(abs);
        if (!overwrite) {
          json(res, 409, { error: "文件已存在", exists: true });
          return;
        }
      } catch (accErr) {
        if (!(accErr && typeof accErr === "object" && "code" in accErr && accErr.code === "ENOENT")) {
          throw accErr;
        }
      }
      await fs.writeFile(abs, content, "utf8");
      const relPosix = path.relative(NOTES_DIR, abs).replace(/\\/g, "/");
      const id = designNoteIdFromRelPosix(relPosix);
      json(res, 200, { ok: true, id, baseName, subDir: dirSegments.join("/") });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/design-notes/mkdir") {
    try {
      const body = await readJsonBody(req);
      const raw =
        typeof body.relativeDir === "string"
          ? body.relativeDir
          : typeof body.folderName === "string"
            ? body.folderName
            : "";
      const segments = sanitizeDesignNoteRelDirSegments(raw);
      if (!segments.length) {
        json(res, 400, { error: "文件夹路径无效" });
        return;
      }
      await fs.mkdir(NOTES_DIR, { recursive: true });
      const targetDir = path.join(NOTES_DIR, ...segments);
      const relProbe = path.relative(path.normalize(NOTES_DIR), path.normalize(targetDir));
      if (relProbe.startsWith("..") || path.isAbsolute(relProbe)) {
        json(res, 400, { error: "非法路径" });
        return;
      }
      await fs.mkdir(targetDir, { recursive: true });
      const relativePath = relProbe.replace(/\\/g, "/");
      json(res, 200, { ok: true, relativePath });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "DELETE" && pathname.startsWith("/api/image-vector/")) {
    try {
      const data = await listImageVectorItems();
      json(res, 200, data);
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/image-vector/ingest") {
    try {
      const body = await readJsonBody(req);
      const items = Array.isArray(body?.items) ? body.items : [body];
      const results = [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        results.push(await ingestImageVectorItem(item));
      }
      if (!results.length) {
        json(res, 400, { ok: false, error: "需要 fileName 与 imageBase64 或 imagePath" });
        return;
      }
      json(res, 200, { ok: true, results });
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/image-vector/search") {
    try {
      const body = await readJsonBody(req);
      const data = await searchImageVectorByImage(body ?? {});
      json(res, 200, data);
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "DELETE" && pathname.startsWith("/api/image-vector/")) {
    try {
      const encoded = pathname.slice("/api/image-vector/".length);
      const fileName = decodeURIComponent(encoded);
      const data = await deleteImageVectorByFileName(fileName);
      json(res, data.ok ? 200 : 404, data);
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  // 「AI 聊天」：截图 + 无头 CLI（GLM/Cursor），见 chatLiteHarness.mjs
  if (req.method === "POST" && pathname === "/api/chat-lite/capture") {
    await handleChatLiteCapture(req, res);
    return;
  }

  if (req.method === "POST" && pathname === "/api/chat-lite") {
    await handleChatLite(req, res);
    return;
  }

  if (pathname === "/api/chat-lite/history" && (req.method === "GET" || req.method === "POST" || req.method === "DELETE")) {
    await handleChatLiteHistory(req, res);
    return;
  }

  if (req.method !== "POST" || req.url !== "/api/chat") {
    json(res, 404, { error: "Not Found" });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const sessionKey =
      typeof body.chatSessionKey === "string"
        ? body.chatSessionKey.trim()
        : typeof body.sessionKey === "string"
          ? body.sessionKey.trim()
          : createChatSessionKey();
    // 请求级模型路由：provider=zcode 或 model 以 glm 开头 → 智谱 GLM（需已配 Key）；
    // provider=free / preferFree=true → 免费模型优先（:free 上游打头），不走 zcode
    const preferFree = body?.preferFree === true || body?.provider === "free";
    const preferZcode =
      !preferFree &&
      (body?.provider === "zcode" ||
        (typeof body?.model === "string" && body.model.trim().toLowerCase().startsWith("glm")));
    // provider=<供应商名>（如 wawa/rabit/gongyi）：该供应商整条链优先，其余仍作回退
    const preferProvider =
      !preferFree && !preferZcode && typeof body?.provider === "string"
        ? body.provider.trim()
        : "";
    const reasoningEffort =
      ["none", "minimal", "low", "medium", "high"].includes(body?.reasoning_effort)
        ? body.reasoning_effort
        : null;
    await chatRequestContext.run(
      {
        sessionKey,
        sheetMetalPipelineConfirmed: body?.sheetMetalPipelineConfirmed === true,
        preferZcode,
        preferFree,
        preferProvider,
        preferModel: preferProvider ? String(body?.model || "").trim() : "",
        reasoningEffort,
      },
      async () => {
    let designNotesPrefix = "";
    try {
      designNotesPrefix = await buildDesignNotesIndexBlockForLlm();
    } catch (e) {
      console.error("design-notes index for LLM:", e);
    }
    const normalized = normalizeMessages(body?.messages);
    const vision = messagesUseVision(normalized);
    const aliVisionKey = (
      process.env.ALI_VISION_API_KEY ||
      process.env.DASHSCOPE_API_KEY ||
      ""
    ).trim();
    if (!DEEPSEEK_API_KEY && !(vision && aliVisionKey) && !(preferZcode && ZCODE_API_KEY)
        && !(preferFree && loadProviderFallbackProviders().some((p) => p.openrouter))
        && !preferProvider) {
      json(res, 500, {
        error:
          "Missing DEEPSEEK_API_KEY。纯文本对话必填；若仅使用流程「附图→AI 命名」，可只配置 ALI_VISION_API_KEY（阿里云 DashScope）；用 ZCode（智谱 GLM）请在「模型设置」页填 Key 并带 provider=zcode。",
      });
      return;
    }
    /** 单次 chat/completions，无 tools；用于定时 SW 摘要等，避免一轮对话触发多轮上游请求 */
    const plainCompletion =
      body?.plainCompletion === true ||
      body?.disableTools === true ||
      body?.disable_tools === true ||
      body?.noMemoryInject === true;
    /** 流程命名等多模态请求：不注入 Agent 工具 system，减轻 token */
    const noMemoryInject = body?.noMemoryInject === true;
    /** 长期记忆注入：与最后一条用户消息相关的记忆 + 最近记忆（无相关命中时），与工具目录一起进 system */
    let aiMemoryPrefix = "";
    if (!noMemoryInject) {
      try {
        const lastUser = [...normalized].reverse().find((m) => m?.role === "user");
        aiMemoryPrefix = await buildAiMemoryBlockForLlm(
          stripChatMessageIdPrefix(typeof lastUser?.content === "string" ? lastUser.content : ""),
        );
      } catch (e) {
        console.error("ai-memory inject:", e);
      }
    }
    let messages = noMemoryInject
      ? normalized
      : injectAgentToolsSystem(
          normalized,
          [aiMemoryPrefix, designNotesPrefix].filter(Boolean).join("\n\n---\n\n"),
        );
    if (!noMemoryInject && !plainCompletion) {
      messages = injectSwPluginIntentHint(messages);
    }
    if (!messages.length) {
      json(res, 400, { error: "Request must include messages array." });
      return;
    }

    if (body?.streamPipelineProgress === true || body?.streamProgress === true) {
      const streamedSheet = await tryDirectSheetMetalPipelineStreamResponse(
        res,
        normalized,
        plainCompletion,
        noMemoryInject,
      );
      if (streamedSheet) {
        return;
      }
      const streamedSync = await tryDirectSyncBeltCalcStreamResponse(
        res,
        normalized,
        plainCompletion,
        noMemoryInject,
      );
      if (streamedSync) {
        return;
      }
    }

    const useStreamProgress = body?.streamProgress === true || body?.streamPipelineProgress === true;
    if (useStreamProgress) {
      if (plainCompletion) {
        await completeChatPlainStream(res, messages);
        return;
      }
      await completeChatWithAgentToolsStream(res, messages);
      return;
    }

    const result =
      tryDirectSyncBeltCalcResponse(normalized, plainCompletion, noMemoryInject) ??
      (await tryDirectSheetMetalPipelineResponse(normalized, plainCompletion, noMemoryInject)) ??
      (plainCompletion
        ? await completeChatPlain(messages)
        : await completeChatWithAgentTools(messages));

    json(res, 200, {
      reply: result.reply,
      ...(result.model ? { model: result.model } : {}),
      ...(result.usage && typeof result.usage === "object" ? { usage: result.usage } : {}),
      ...(Array.isArray(result.toolTrace) && result.toolTrace.length
        ? { toolTrace: result.toolTrace }
        : {}),
      ...(result.clearChatContext ? { clearChatContext: true } : {}),
      ...(Array.isArray(result.removeChatMessageIds) && result.removeChatMessageIds.length
        ? { removeChatMessageIds: result.removeChatMessageIds }
        : {}),
      ...(Array.isArray(result.clientActions) && result.clientActions.length
        ? { clientActions: result.clientActions }
        : {}),
      ...(Array.isArray(result.chatArtifacts) && result.chatArtifacts.length
        ? { chatArtifacts: result.chatArtifacts }
        : {}),
      ...(result.sheetMetalConfirmRequired
        ? { sheetMetalConfirmRequired: result.sheetMetalConfirmRequired }
        : {}),
    });
    });
  } catch (err) {
    text(res, 500, err instanceof Error ? err.message : String(err));
  }
});

// 「电脑状态」注册表：先读盘再监听，重启后仍显示各电脑最后在线时间
void loadFleetMachines();

if (existsSync(OLED_TODO_DB)) {
  watchFile(OLED_TODO_DB, { interval: 1000 }, (curr, prev) => {
    if (curr.mtimeMs !== prev.mtimeMs) scheduleOledPush("db");
  });
}

server.on("error", (err) => {
  // 端口已被别的 chat-proxy 占用时直接退出，别留下一个“监听失败但还活着”的
  // 僵尸进程（它仍会跑模块级定时器/监听器，和正常实例抢邮箱轮询、重复提醒）。
  if (err && err.code === "EADDRINUSE") {
    console.error(`[chat-proxy] 端口 ${PORT} 已被占用，退出: ${err.message}`);
    process.exit(1);
  }
  console.error("[chat-proxy] server error:", err);
});
server.listen(PORT, HOST, () => {
  const lan = listLanIpv4Addresses();
  const lanHint =
    lan.length > 0
      ? `  局域网: ${lan.map((ip) => `http://${ip}:${PORT}`).join("  ")}`
      : "";
  console.log(
    `chat proxy: http://127.0.0.1:${PORT}/api/chat  listen=${HOST}:${PORT}  ReAct: on  image-vector: /api/image-vector${lanHint}`,
  );
  startHinaStoryListener();
  // 陪玩主进程常驻（--boot，主动节奏默认关）；游戏看守仅补缺 / 关看守拉起的实例
  void ensureGameBuddyMainProcess();
  startGameBuddyWatcher();
  // Ctrl+Alt+G 离线热键桩：陪玩没跑时按下热键自动拉起并弹对话窗
  startGameBuddyHotkeyStub();
  // Devin/四足爬楼训练看守：独立于游戏陪玩进程常驻，训练停了自动呼叫 Devin 续训
  startGameBuddyDevinWatch();
  // B站私信/回复/艾特监听：有新消息 → 8796 bili_msg → 陪玩字幕+朗读提醒，
  // 同时投任务栏铃铛队列（onTaskbarNotice → /api/taskbar-notify）
  startBiliMsgWatcher({ onTaskbarNotice: appendTaskbarNotice });
  startEmail163Watcher({ onTaskbarNotice: appendTaskbarNotice });
  // ifree 待办页：每天 FTP 读一次 feudal.ifree.page/todo，有内容投任务栏铃铛
  startIfreeTodoWatcher({
    onTaskbarNotice: appendTaskbarNotice,
    listTaskbarNotices: readTaskbarNotices,
  });
  // ifree 待做任务页（todo-task）：30 分钟一轮 FTP 读 todo-task-data.json，新未完成任务投任务栏铃铛
  startIfreeTodoTaskWatcher({
    onTaskbarNotice: appendTaskbarNotice,
    listTaskbarNotices: readTaskbarNotices,
  });
  // dist-web（公网隧道/iPad 的打包页）：启动查一遍，之后每 5 分钟巡检，源码更新就后台重打
  void ensureDistWebFresh("startup");
  setInterval(() => void ensureDistWebFresh("interval"), 300_000).unref();
  // 老滚5实时对话镜像代理（4999 → Mantella 4998）：没在跑就 detached 拉起，每分钟巡检自愈
  void ensureSkyrimLiveProxy();
  setInterval(() => void ensureSkyrimLiveProxy(), 60_000).unref();
  // 老滚5津风语音桥（8792，TTS 合成）：同款巡检，带日志落盘（崩溃可查）
  const ensureSkyrimTtsBridge = () => {
    net.connect({ host: "127.0.0.1", port: 8792 })
      .on("connect", function () { this.destroy(); })
      .on("error", function () {
        this.destroy();
        try {
          const out = openSync("E:\\my_data\\skyrim_ai\\tts_bridge.log", "a");
          // 别用 py.exe：它是控制台程序，detached 会给它开新控制台（windowsHide
          // 压不住），Win11 再把新控制台交给 Windows Terminal → 开机冒终端黑窗。
          // pythonw 是 GUI 子系统，永远不会分配控制台，detached 才真的无窗。
          const child = spawn(
            process.env.SKYRIM_TTS_PYTHON ||
              "C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python312\\pythonw.exe",
            ["E:\\code\\skyrim-ai\\mantella_tts_bridge.py"],
            {
              cwd: "E:\\code\\skyrim-ai",
              env: { ...process.env, PYTHONPATH: "E:\\code\\python-tools" },
              detached: true,
              windowsHide: true,
              stdio: ["ignore", out, out],
            },
          );
          child.unref();
          closeSync(out);
          console.log(`[skyrim-tts] 已拉起津风语音桥 (pid ${child.pid})`);
        } catch (e) {
          console.log(`[skyrim-tts] 拉起失败: ${e?.message || e}`);
        }
      });
  };
  void ensureSkyrimTtsBridge();
  setInterval(ensureSkyrimTtsBridge, 60_000).unref();
  // 老滚5输入桥（Ctrl+Alt+M 独立输入窗 → 自动送进游戏）：同款巡检
  const ensureSkyrimInputBridge = async () => {
    try {
      await fetch("http://127.0.0.1:8798/health", { signal: AbortSignal.timeout(1500) });
      return;
    } catch {
      /* 没在跑，下面拉起 */
    }
    try {
      const child = spawn(
        process.env.SKYRIM_INPUT_PYTHON || "pythonw",
        ["E:\\code\\skyrim-ai\\input_bridge.py"],
        { detached: true, stdio: "ignore", windowsHide: true },
      );
      child.unref();
      console.log(`[skyrim-input] 已拉起输入桥 (pid ${child.pid})`);
    } catch (e) {
      console.log(`[skyrim-input] 拉起失败: ${e?.message || e}`);
    }
  };
  void ensureSkyrimInputBridge();
  setInterval(() => void ensureSkyrimInputBridge(), 60_000).unref();
  // 听歌房无头播放器（server/music_player.py，健康口 MUSIC_PLAYER_PORT 默认 18766）：
  // 浏览器音乐房页不在时接管 B 站播放，页面开着自动让位；MUSIC_PLAYER=0 关闭
  const MUSIC_PLAYER_PORT = Number(process.env.MUSIC_PLAYER_PORT || 18766);
  const ensureMusicPlayer = () => {
    if (process.env.MUSIC_PLAYER === "0") return;
    net.connect({ host: "127.0.0.1", port: MUSIC_PLAYER_PORT })
      .on("connect", function () { this.destroy(); })
      .on("error", function () {
        this.destroy();
        try {
          const child = spawn(
            process.env.MUSIC_PLAYER_PYTHON || "pythonw",
            ["server/music_player.py"],
            { cwd: PROJECT_ROOT, detached: true, stdio: "ignore", windowsHide: true },
          );
          child.unref();
          console.log(`[music-player] 已拉起无头播放器 (pid ${child.pid})`);
        } catch (e) {
          console.log(`[music-player] 拉起失败: ${e?.message || e}`);
        }
      });
  };
  setTimeout(() => void ensureMusicPlayer(), 3000).unref();
  setInterval(() => void ensureMusicPlayer(), 60_000).unref();
});
import { handleFeudalExact } from "./feudal-exact-proxy.mjs";
import { handleSupervisorAgent } from "./supervisorAgentControl.mjs";
import { handleSkyrimAi } from "./skyrimAiControl.mjs";
import { ensureSkyrimLiveProxy, handleSkyrimLive } from "./skyrimLiveProxy.mjs";
import { handleMusicRoom } from "./musicRoom.mjs";
import { handleCoursePicker } from "./coursePicker.mjs";
import { handleMechVideoWatch } from "./mechVideoWatch.mjs";
import { handleSimpleRobot } from "./simpleRobot.mjs";
import { handleHexabot } from "./hexabot.mjs";
import { handleGameBuddy, ensureGameBuddyMainProcess, startGameBuddyWatcher, startGameBuddyHotkeyStub, startGameBuddyDevinWatch } from "./gameBuddy.mjs";
import { handleDevinAgent } from "./devinAgent.mjs";
import { handleBuildAgent } from "./buildAgent.mjs";
import { handleBiliMsg, startBiliMsgWatcher } from "./biliMsg.mjs";
import { handleEmail163, startEmail163Watcher } from "./email163Msg.mjs";
import { handleIfreeTodo, startIfreeTodoWatcher } from "./ifreeTodo.mjs";
import { startIfreeTodoTaskWatcher } from "./ifreeTodoTask.mjs";
import { parseTaskbarNoticesText } from "./taskbarNotices.mjs";
import { handleRadarTeach } from "./radarTeachControl.mjs";
import { handleHinaStory, startHinaStoryListener } from "./hinaStoryProxy.mjs";
import { handleCustomStory } from "./customStory.mjs";
