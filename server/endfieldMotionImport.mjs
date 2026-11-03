import { promises as fs } from "node:fs";
import path from "node:path";

export const MAX_MOTION_BYTES = 64 * 1024 * 1024;

/** Validate the sections consumed by MMDLoader before persisting a user-imported animation. */
export function validateVmd(data) {
  if (data.length > MAX_MOTION_BYTES) throw new Error("动作文件超过 64 MB 限制");
  if (data.length < 62 || data.toString("ascii", 0, 30).replace(/\0.*$/, "") !== "Vocaloid Motion Data 0002") {
    throw new Error("请导入有效的 VMD 0002 动作文件");
  }
  let offset = 50;
  for (const size of [111, 23, 61]) {
    if (offset + 4 > data.length) throw new Error("VMD 数据不完整");
    const count = data.readUInt32LE(offset);
    offset += 4 + count * size;
    if (offset > data.length) throw new Error("VMD 数据不完整");
  }
}

export async function importVmdMotion(root, requestedName, data) {
  const name = String(requestedName).replaceAll("\\", "/").split("/").pop() || "";
  const safeName = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "");
  if (!safeName.toLowerCase().endsWith(".vmd")) throw new Error("只支持 .vmd 动作文件");
  validateVmd(data);
  const stem = path.basename(safeName, path.extname(safeName)).slice(0, 160) || "动作";
  const motionsDir = path.join(root, "motions");
  await fs.mkdir(motionsDir, { recursive: true });
  let file = `${stem}.vmd`;
  for (let suffix = 2; ; suffix += 1) {
    try {
      await fs.writeFile(path.join(motionsDir, file), data, { flag: "wx" });
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      file = `${stem} (${suffix}).vmd`;
    }
  }
  const stat = await fs.stat(path.join(motionsDir, file));
  return { file, name: path.basename(file, ".vmd"), mtimeMs: stat.mtimeMs };
}
