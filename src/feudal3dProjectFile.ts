import { getChatProxyDefaultOrigin } from "./chatProxyUrl";
import { getElectronApi, getFilePathFromDrag } from "./electronApi";

const LS_KEY = "feudal3d-project-file-path";

/** 当前已打开/已保存的 .f3d.json 绝对路径（工程图 DXF 写到同一文件夹） */
export function getFeudal3dProjectFilePath(): string {
  try {
    return (window.localStorage.getItem(LS_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

export function setFeudal3dProjectFilePath(filePath: string): void {
  const p = filePath.trim();
  try {
    if (p) window.localStorage.setItem(LS_KEY, p);
    else window.localStorage.removeItem(LS_KEY);
  } catch {
    /* quota */
  }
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
