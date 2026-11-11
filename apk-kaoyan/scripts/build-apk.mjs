/**
 * 考研数学 APK 一键打包（全量离线包）：vite build(ts-assistant) → 裁剪 www → cap sync → gradlew。
 *
 * 接口默认地址（VITE_CHAT_API_URL，烘进 web 包）按优先级取：
 * 1. 环境变量 VITE_CHAT_API_URL（手动指定后写回 android/default-server.txt 记住）
 * 2. android/default-server.txt 上次记录
 * 3. 自动探测本机局域网 IPv4，拼 http://<ip>:8787（ts-assistant 是 chat-proxy 8787，注意不是 feudal3d 的 8794）
 *
 * 默认页签：构建注入 VITE_DEFAULT_TAB=kaoyanMath，App 打开即停在考研数学页。
 * 裁剪：public 里 3D/贴图类大目录对考研页无用，删掉控制包体（InfinityFree 单文件限 10MB）。
 *
 * 用法：在 apk-kaoyan/ 下 npm run apk:debug / apk:release
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const shellRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidRoot = path.join(shellRoot, "android");
const assistantRoot = path.resolve(shellRoot, ".."); // ts-assistant 仓库根（web 源码所在）
const SERVER_FILE = path.join(androidRoot, "default-server.txt");
const mode = process.argv[2] === "release" ? "Release" : "Debug";
const PORT = 8787;

function detectLanOrigin() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family !== "IPv4" || net.internal) continue;
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(net.address)) {
        return `http://${net.address}:${PORT}`;
      }
    }
  }
  return "";
}

function resolveServerUrl() {
  const fromEnv = process.env.VITE_CHAT_API_URL?.trim();
  if (fromEnv) {
    fs.writeFileSync(SERVER_FILE, `${fromEnv}\n`, "utf8");
    return fromEnv;
  }
  try {
    const remembered = fs.readFileSync(SERVER_FILE, "utf8").trim();
    if (remembered) return remembered;
  } catch {
    /* 首次打包没有记录 */
  }
  return detectLanOrigin();
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
    ...opts,
  });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} 失败（exit ${res.status}）`);
  }
}

// JDK 21 校验（gradle 8.13 + AGP 8.13 要求 17+，本机统一用 21）
const jdkHome = "E:\\tools\\jdk-21";
if (!fs.existsSync(path.join(jdkHome, "bin", "javac.exe"))) {
  console.error(`缺 JDK21：${jdkHome}\\bin\\javac.exe 不存在`);
  process.exit(1);
}

const serverUrl = resolveServerUrl();
console.log(`[apk-kaoyan] 接口电脑：${serverUrl}`);

// 1.2) Tailscale 组网地址（家里这台电脑的 tailnet IP，稳定不漂移）：
//      手机装 Tailscale 登录同账号时，人在外面也能直连电脑，不依赖隧道 VM
function detectTailnetOrigin() {
  try {
    const res = spawnSync("tailscale", ["ip", "-4"], { encoding: "utf8", shell: process.platform === "win32" });
    const ip = (res.stdout || "").trim().split(/\r?\n/)[0];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
      console.log(`[apk-kaoyan] Tailscale 直连：http://${ip}:${PORT}`);
      return `http://${ip}:${PORT}`;
    }
  } catch {
    // 没有 tailscale CLI 就跳过
  }
  return "";
}
const tailnetOrigin = detectTailnetOrigin();

// 1.5) 直连 LLM 内置免费兜底：【默认关闭，v1.16 起】KAOYAN_BAKE_BUILTIN=1 才把
//      OpenRouter :free 模型烘进包（op key 从 ~/.zcode provider_config 读出——
//      key 只进 apk 不进仓库；包公开下载 = key 随包公开，key 泄露风险高于便利收益，
//      用户要求默认不烘、手机端用「导入文本」导 md 配置）。
//      模型基线 = 相邻 feudal3d 仓库 server/feudal3dAiChat.mjs 的 FREE_MODEL_PREFERENCE
//      （从源码抠出来，保持两处一致），构建时对照实时 :free 列表过滤已下架的、
//      再把不在偏好里的免费视觉模型追加垫底（批改必须能看图）。
//      手动配置的优先，这些是排在最后的兜底——烘包时手机开箱即有免费模型可用。
const FEUDAL_PREF_FALLBACK = [
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "dots-studio/dots-3-note-preview:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "xingchen-agi/xing4.0-29b-a4b:free",
];
// 拉不到实时列表时用的视觉标记（与 2026-11-10 实测一致）
const KNOWN_VISION = new Set([
  "nvidia/nemotron-3.5-super-vl:free",
  "dots-studio/dots-3-note-preview:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
]);

function feudal3dFreePreference() {
  try {
    const src = fs.readFileSync(
      path.join(assistantRoot, "..", "feudal3d", "server", "feudal3dAiChat.mjs"),
      "utf8",
    );
    const m = src.match(/FREE_MODEL_PREFERENCE\s*=\s*\[([\s\S]*?)\]/);
    const ids = m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
    return ids.length ? ids : FEUDAL_PREF_FALLBACK;
  } catch {
    return FEUDAL_PREF_FALLBACK;
  }
}

async function buildBuiltinConfigs() {
  try {
    const cfgPath = path.join(os.homedir(), ".zcode", "v2", "provider_config.json");
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    const rules = cfg?.config?.providerConfigRules?.providerRules ?? [];
    const op = rules.find(
      (r) => String(r?.config?.api?.baseUrl || "").includes("openrouter")
        && r?.config?.access?.apiKey,
    );
    if (!op) return "";
    const apiKey = String(op.config.access.apiKey);
    const pref = feudal3dFreePreference();
    let freeInfo = [];
    try {
      const res = await fetch("https://openrouter.ai/api/v1/models", {
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const data = await res.json();
        freeInfo = (Array.isArray(data?.data) ? data.data : [])
          .filter((m) => String(m?.id || "").endsWith(":free"))
          .map((m) => ({
            id: String(m.id),
            vision: Array.isArray(m?.architecture?.input_modalities)
              && m.architecture.input_modalities.includes("image"),
          }));
      }
    } catch {
      // 拉不到实时列表：偏好全烘 + 静态视觉表
    }
    const liveIds = new Set(freeInfo.map((m) => m.id));
    const visionOf = (id) =>
      freeInfo.length ? freeInfo.find((m) => m.id === id)?.vision === true : KNOWN_VISION.has(id);
    const models = pref.filter((id) => !freeInfo.length || liveIds.has(id));
    for (const m of freeInfo) {
      if (m.vision && !models.includes(m.id)) models.push(m.id);
    }
    const configs = models.map((id) => ({
      baseUrl: "https://openrouter.ai/api",
      apiKey,
      model: id,
      vision: visionOf(id),
    }));
    console.log(`[apk-kaoyan] 内置免费配置 ${configs.length} 个（视觉 ${configs.filter((c) => c.vision).length}）`);
    return JSON.stringify(configs);
  } catch (e) {
    console.warn(`[apk-kaoyan] 内置免费配置生成失败，本包不带：${e instanceof Error ? e.message : e}`);
    return "";
  }
}
const builtinConfigs = process.env.KAOYAN_BAKE_BUILTIN === "1"
  ? await buildBuiltinConfigs()
  : (console.log("[apk-kaoyan] 内置免费配置已关闭（KAOYAN_BAKE_BUILTIN=1 才烘）"), "");

const wwwDir = path.join(shellRoot, "www");

// 2) web 构建：ts-assistant 根目录 vite build，产物进 apk-kaoyan/www（base 走默认相对路径 ./）
run("npx", ["vite", "build", "--outDir", wwwDir, "--emptyOutDir"], {
  cwd: assistantRoot,
  env: {
    ...process.env,
    VITE_CHAT_API_URL: serverUrl,
    VITE_DEFAULT_TAB: "kaoyanMath",
    // Tailscale 直连源（fetchChatApi 第二候选）：手机 tailnet 内直达家里这台
    ...(tailnetOrigin ? { VITE_KAOYAN_TAILNET_ORIGIN: tailnetOrigin } : {}),
    // 隧道地址发现（fetchChatApi 的备源）：LAN IP 漂移时自动改走隧道，与续连页同一个 Gist
    VITE_SERVER_GIST_ID: "23062ac03eb13fccda5fdf845ec27258",
    // 内置免费直连配置（JSON 数组；空串 = 本包不带）
    VITE_KAOYAN_BUILTIN_CONFIGS: builtinConfigs,
  },
});

// 2) 裁剪 www：3D/贴图大目录与 PWA 缓存对考研包无用
const TRIM = [
  "feudalworld-stickers", // 6.1MB FeudalWorld 贴纸
  "draco", // 1.1MB 3D 压缩解码器
  "feudal3d-practice", // 0.6MB 建模练习
  "favicon.ico", // 1.1MB
  "sw.js", // Service Worker（App 内不用，避免缓存旧包）
  "manifest.webmanifest",
];
for (const name of TRIM) {
  fs.rmSync(path.join(wwwDir, name), { recursive: true, force: true });
}

// 2.5) 裁剪懒加载 chunk：App 单页固定考研数学，其他页签进不去，
//      Feudal3D/CAD/Endfield 的 3D 大件（occt wasm 7.6MB 等）白占包体（InfinityFree 限 10MB）
const ASSET_TRIM = [
  "occt-import-js-*.wasm",
  "OrbitControls-*.js",
  "Feudal3dPage-*.js",
  "EndfieldPage-*.js",
  "feudal3dSolid.worker-*.js",
  "draco_decoder-*.js",
  "draco_decoder-*.wasm",
  "draco_wasm_wrapper-*.js",
  "manifold-*.wasm",
];
const assetsDir = path.join(wwwDir, "assets");
if (fs.existsSync(assetsDir)) {
  const toRegex = (p) => new RegExp(`^${p.replace(/[.+]/g, "\\$&").replace(/\*/g, ".*")}$`);
  const patterns = ASSET_TRIM.map(toRegex);
  let trimmed = 0;
  for (const f of fs.readdirSync(assetsDir)) {
    if (patterns.some((re) => re.test(f))) {
      fs.rmSync(path.join(assetsDir, f));
      trimmed++;
    }
  }
  console.log(`[apk-kaoyan] 裁剪懒加载 chunk ${trimmed} 个`);
}

// 3) cap sync + gradle
run("npx", ["cap", "sync", "android"], { cwd: shellRoot, env: { ...process.env, JAVA_HOME: jdkHome } });
run(path.join(androidRoot, "gradlew.bat"), [`assemble${mode}`], {
  cwd: androidRoot,
  env: { ...process.env, JAVA_HOME: jdkHome },
});

const out = path.join(
  androidRoot,
  "app",
  "build",
  "outputs",
  "apk",
  mode.toLowerCase(),
  `app-${mode.toLowerCase()}.apk`,
);
console.log(`完成：${out}`);
