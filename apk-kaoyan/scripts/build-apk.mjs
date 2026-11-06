/**
 * 考研数学壳 APK 一键打包：cap sync → gradlew assembleDebug/Release。
 * 与 feudal3d 不同：无本地 web 构建（www 只是占位），server.url 固定指 PWA 外壳。
 * 需要 JDK 21（E:\tools\jdk-21，脚本自动校验）+ Android SDK（%LOCALAPPDATA%\Android\Sdk）。
 * 用法：node scripts/build-apk.mjs debug|release（npm run apk:debug / apk:release）
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidRoot = path.join(repoRoot, "android");
const mode = process.argv[2] === "release" ? "Release" : "Debug";

// JDK 21 校验（gradle 8.13 + AGP 8.13 要求 17+，本机统一用 21）
const jdkHome = "E:\\tools\\jdk-21";
if (!fs.existsSync(path.join(jdkHome, "bin", "javac.exe"))) {
  console.error(`缺 JDK21：${jdkHome}\\bin\\javac.exe 不存在`);
  process.exit(1);
}

function run(cmd, args, extraEnv = {}, cwd = repoRoot) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, ...extraEnv },
  });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} 失败（exit ${res.status}）`);
  }
}

run("npx", ["cap", "sync", "android"], { JAVA_HOME: jdkHome });
const gradlew = path.join(androidRoot, "gradlew.bat");
run(gradlew, [`assemble${mode}`], { JAVA_HOME: jdkHome }, androidRoot);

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
