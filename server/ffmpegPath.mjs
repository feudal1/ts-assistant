// 解析本机 ffmpeg 可执行文件路径（skyrim 截图 / 监督代理截图共用）：
// env FFMPEG_PATH → <数据盘>\bin\ffmpeg.exe → ffmpeg-static 包（可能没下载成功）→ PATH。
// 本机 ffmpeg 不在 PATH 里，历史上监督代理的截图一直因此不可用；
// 2026-10-30 落了静态版 6.1.1 到 E:\my_data\bin\ffmpeg.exe（npmmirror 镜像下载，
// github 直连不通）。
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

let cached = "";

export function myDataRoot() {
  return (process.env.SW_DATA_DIR ?? "E:\\my_data").trim() || "E:\\my_data";
}

export function resolveFfmpegPath() {
  if (cached) return cached;
  const exe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const candidates = [];
  if (process.env.FFMPEG_PATH?.trim()) candidates.push(process.env.FFMPEG_PATH.trim());
  candidates.push(path.join(myDataRoot(), "bin", exe));
  try {
    const require = createRequire(import.meta.url);
    const fromPkg = require("ffmpeg-static");
    if (typeof fromPkg === "string" && fromPkg) candidates.push(fromPkg);
  } catch {
    // 包没装/装了但二进制没下载成功，跳过
  }
  candidates.push("ffmpeg"); // 最后兜底 PATH
  for (const c of candidates) {
    if (c === "ffmpeg" || existsSync(c)) {
      cached = c;
      return c;
    }
  }
  cached = "ffmpeg";
  return cached;
}
