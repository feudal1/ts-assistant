import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** 加速脚本在主仓库 tools/game-accel（本仓库是 code 的子模块，同级 ../tools）。 */
const DEFAULT_BAT = path.resolve(REPO_ROOT, "..", "tools", "game-accel", "GakumasAccel.bat");
const LOG_PATH = path.join(REPO_ROOT, ".local", "gakumas-accel.log");

export function gakumasBatPath() {
  return process.env.GAKUMAS_ACCEL_BAT || DEFAULT_BAT;
}

/** bat 里「记住这个游戏路径吗」存下的 game-path.txt（与 bat 同目录）。 */
export function readRememberedGameExe() {
  const file = path.join(path.dirname(gakumasBatPath()), "game-path.txt");
  try {
    const text = readFileSync(file, "utf8").trim();
    return text && existsSync(text) ? text : "";
  } catch {
    return "";
  }
}

function isProcessRunning(exePath) {
  const name = path.basename(exePath);
  if (!name) return false;
  const out = spawnSync("tasklist", ["/FI", `IMAGENAME eq ${name}`, "/NH"], {
    encoding: "utf8",
    windowsHide: true,
  }).stdout || "";
  return out.toLowerCase().includes(name.toLowerCase());
}

function log(line) {
  try {
    mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    appendFileSync(LOG_PATH, `[${new Date().toLocaleString("zh-CN", { hour12: false })}] ${line}\n`, "utf8");
  } catch {
    /* 日志写失败不影响启动 */
  }
}

/**
 * 状态查询：脚本在不在、上次记住的游戏程序、游戏是否正在跑。
 * 只读，不改任何东西。
 */
export function gakumasAccelStatus() {
  const bat = gakumasBatPath();
  const gamePath = readRememberedGameExe();
  return {
    ok: true,
    bat,
    batExists: existsSync(bat),
    gamePath,
    running: gamePath ? isProcessRunning(gamePath) : false,
    message: existsSync(bat)
      ? gamePath
        ? `脚本就绪，入口：${path.basename(gamePath)}${isProcessRunning(gamePath) ? "（正在运行）" : ""}`
        : "脚本就绪；入口默认 DMM GAME PLAYER，第一次点启动会记住"
      : `没找到加速脚本：${bat}`,
  };
}

/**
 * 拉起 GakumasAccel.bat。
 * `cmd /c start "" "bat"` 会给 bat 开一个独立控制台（本机默认终端 = Windows Terminal 新标签页），
 * 用户能看到探测端口/选游戏路径的提示，游戏进程从 bat 继承代理环境变量。
 */
export function startGakumasAccel() {
  const bat = gakumasBatPath();
  if (!existsSync(bat)) {
    const message = `没找到加速脚本：${bat}（主仓库 tools/game-accel/GakumasAccel.bat）`;
    log(message);
    return { ok: false, message, bat };
  }
  try {
    // 用内层 cmd /c 跑 bat：start 直接跑 .bat 会留一个 cmd /K 窗口不关。
    const child = spawn("cmd.exe", ["/c", "start", '""', "cmd.exe", "/c", `"${bat}"`], {
      cwd: path.dirname(bat),
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    child.on("error", (err) => log(`启动失败：${err instanceof Error ? err.message : String(err)}`));
    child.unref();
    if (!child.pid) {
      const message = "没能创建加速脚本进程。";
      log(message);
      return { ok: false, message, bat };
    }
    const gamePath = readRememberedGameExe();
    const message = gamePath
      ? `已启动加速脚本：${path.basename(gamePath)}（终端里能看到探测端口/连通性，几秒后自动关）`
      : "已启动加速脚本：终端里能看到探测端口/连通性；第一次会问你用哪个入口并记住";
    log(message);
    return { ok: true, message, bat, gamePath, pid: child.pid };
  } catch (err) {
    const message = `启动加速脚本失败：${err instanceof Error ? err.message : String(err)}`;
    log(message);
    return { ok: false, message, bat };
  }
}
