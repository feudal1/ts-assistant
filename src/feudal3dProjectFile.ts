import { getChatProxyDefaultOrigin } from "./chatProxyUrl";
import { getElectronApi, getFilePathFromDrag } from "./electronApi";
import { readScopedLocal, removeScopedLocal, writeScopedLocal } from "./instanceScope";

const LS_KEY = "feudal3d-project-file-path";

type FileStamp = { mtimeMs: number; size: number };
const fileStamps = new Map<string, FileStamp>();

/** 当前已打开/已保存的 .f3d.json 绝对路径（工程图 DXF 写到同一文件夹） */
export function getFeudal3dProjectFilePath(): string {
  try {
    return (readScopedLocal(LS_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

export function setFeudal3dProjectFilePath(filePath: string): void {
  const p = filePath.trim();
  try {
    if (p) writeScopedLocal(LS_KEY, p);
    else removeScopedLocal(LS_KEY);
  } catch {
    /* quota */
  }
}

/** 打开或成功写入后记下 mtime/size，供下次保存做磁盘 CAS */
export async function noteFeudal3dFileStat(filePath: string): Promise<void> {
  const api = getElectronApi();
  if (!filePath || !api?.statFile) return;
  try {
    const st = await api.statFile(filePath);
    if (st.exists) fileStamps.set(filePath, { mtimeMs: st.mtimeMs, size: st.size });
    else fileStamps.delete(filePath);
  } catch {
    /* 无 stat 时退化为直接写 */
  }
}

/** 写 .f3d.json。磁盘 mtime/size 与打开时不一致则拒绝覆盖。 */
export async function writeFeudal3dProjectJson(filePath: string, content: string): Promise<void> {
  const api = getElectronApi();
  if (!api?.writeTextFile) throw new Error("当前环境不能写项目文件");
  const known = fileStamps.get(filePath);
  if (known && api.statFile) {
    const st = await api.statFile(filePath);
    if (st.exists && (st.mtimeMs !== known.mtimeMs || st.size !== known.size)) {
      throw new Error("磁盘文件已被其他窗口修改，未覆盖");
    }
  }
  await api.writeTextFile(filePath, content);
  await noteFeudal3dFileStat(filePath);
}

export function rememberFeudal3dProjectFileFromInput(file: File): string {
  const disk = getFilePathFromDrag(file).trim();
  if (disk) setFeudal3dProjectFilePath(disk);
  return disk;
}

export function feudal3dProjectDir(filePath: string): string {
  const t = filePath.replace(/\//g, "\\").replace(/\\+$/, "");
  const i = Math.max(t.lastIndexOf("\\"), t.lastIndexOf("/"));
  return i >= 0 ? t.slice(0, i) : t;
}

function joinDir(dir: string, name: string): string {
  const d = dir.replace(/[\\/]+$/, "");
  return `${d}\\${name}`;
}

function safeFileStem(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").replace(/\.f3d\.json$/i, "").trim();
}

async function pathExists(p: string): Promise<boolean> {
  const api = getElectronApi();
  if (!p || !api?.pathExists) return false;
  try {
    return await api.pathExists(p);
  } catch {
    return false;
  }
}

/** 解析 DXF 落盘目录：已打开的项目 → 同名 .f3d.json → feudal3d_last.json 所在目录 */
export async function resolveFeudal3dDxfAnchor(hintName?: string): Promise<string> {
  const remembered = getFeudal3dProjectFilePath();
  if (remembered && (await pathExists(remembered))) return remembered;
  if (remembered) return remembered;

  const stem = safeFileStem(hintName ?? "");
  const probes: string[] = [];
  if (stem && stem !== "钣金件" && stem !== "Feudal3D 零件" && stem !== "项目零件") {
    probes.push(`C:\\my_data\\feudal3d_projects\\${stem}.f3d.json`);
    probes.push(`E:\\my_data\\feudal3d_projects\\${stem}.f3d.json`);
  }
  probes.push("C:\\my_data\\feudal3d_last.json", "E:\\my_data\\feudal3d_last.json");
  for (const p of probes) {
    if (await pathExists(p)) {
      setFeudal3dProjectFilePath(p);
      return p;
    }
  }

  try {
    const res = await fetch(`${getChatProxyDefaultOrigin()}/api/feudal3d-document`);
    const data = (await res.json()) as { path?: string };
    const p = typeof data.path === "string" ? data.path.trim() : "";
    if (p) {
      setFeudal3dProjectFilePath(p);
      return p;
    }
  } catch {
    /* chat-proxy 未启动时落到下面默认目录 */
  }

  const fallback = "E:\\my_data\\feudal3d_last.json";
  setFeudal3dProjectFilePath(fallback);
  return fallback;
}

export type Feudal3dDxfFile = { fileName: string; content: string };

/** 把 DXF 写到当前 f3d 文档同目录，并用 acad.exe/COM 打开一次（冷启动不走文件关联 DDE） */
export async function writeAndOpenFeudal3dDxfs(
  files: Feudal3dDxfFile[],
  openFileName?: string,
  hintName?: string,
): Promise<{ dir: string; paths: string[] }> {
  if (!files.length) throw new Error("没有可写出的 DXF");
  for (const f of files) {
    if (!f.fileName || /[\\/]/.test(f.fileName) || !/\.dxf$/i.test(f.fileName)) {
      throw new Error(`非法 DXF 文件名：${f.fileName}`);
    }
  }
  const project = await resolveFeudal3dDxfAnchor(hintName);
  const dir = feudal3dProjectDir(project);
  const paths = files.map((f) => joinDir(dir, f.fileName));
  const api = getElectronApi();
  if (api?.writeTextFile) {
    for (let i = 0; i < files.length; i++) {
      await api.writeTextFile(paths[i], files[i].content, "gbk");
    }
    const toOpen = openFileName ? joinDir(dir, openFileName) : paths[0];
    if (api.openCadDxfCentered) {
      const err = await api.openCadDxfCentered(toOpen);
      if (err) throw new Error(`已保存到 ${toOpen}，但无法打开：${err}`);
    } else if (api.openPath) {
      const err = await api.openPath(toOpen);
      if (err) throw new Error(`已保存到 ${toOpen}，但无法打开：${err}`);
    }
    return { dir, paths };
  }
  const res = await fetch(`${getChatProxyDefaultOrigin()}/api/feudal3d-export-dxf`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      projectPath: project,
      files,
      open: openFileName ?? files[0].fileName,
    }),
  });
  const data = (await res.json()) as { success?: boolean; message?: string; dir?: string; paths?: string[] };
  if (!res.ok || !data.success) {
    throw new Error(data.message || `写出 DXF 失败 HTTP ${res.status}`);
  }
  return { dir: data.dir || dir, paths: Array.isArray(data.paths) ? data.paths : paths };
}
