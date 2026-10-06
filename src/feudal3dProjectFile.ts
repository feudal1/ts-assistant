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
  if (p) rememberFeudal3dRecentProject(p);
}

const RECENT_KEY = "feudal3d-recent-projects";
const RECENT_MAX = 40;
/** 项目文件常驻目录；窗口里和「最近打开」合并，按修改时间补上没记进列表的文件 */
const PROJECT_DIRS = ["C:\\my_data\\feudal3d_projects", "E:\\my_data\\feudal3d_projects"];

export type Feudal3dRecentEntry = { path: string; openedAt: number };

export type Feudal3dProjectPick = {
  path: string;
  name: string;
  openedAt: number;
  mtimeMs: number;
  exists: boolean;
};

/** Windows 路径统一成反斜杠；Linux/macOS 主机（如盒子上的 chat-proxy）的 /abs/path 保持正斜杠，否则服务端读不到 */
function normalizeProjectPath(filePath: string): string {
  const t = filePath.trim();
  if (t.startsWith("/") && !t.startsWith("//")) return t.replace(/\/+/g, "/");
  return t.replace(/\//g, "\\").replace(/\\+/g, "\\");
}

function isF3dProjectPath(filePath: string): boolean {
  return /\.f3d\.json$/i.test(filePath);
}

export function projectDisplayName(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() || filePath;
  return base.replace(/\.f3d\.json$/i, "");
}

export function readFeudal3dRecentProjects(): Feudal3dRecentEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: Feudal3dRecentEntry[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== "object") continue;
      const path = normalizeProjectPath(String((row as { path?: unknown }).path ?? ""));
      const openedAt = Number((row as { openedAt?: unknown }).openedAt);
      if (!isF3dProjectPath(path) || !Number.isFinite(openedAt)) continue;
      out.push({ path, openedAt });
    }
    return out;
  } catch {
    return [];
  }
}

/** 打开或保存 .f3d.json 时记入最近项目（全局，多窗口共用） */
export function rememberFeudal3dRecentProject(filePath: string, openedAt = Date.now()): void {
  const path = normalizeProjectPath(filePath);
  if (!isF3dProjectPath(path)) return;
  const key = path.toLowerCase();
  const next = [
    { path, openedAt },
    ...readFeudal3dRecentProjects().filter((row) => row.path.toLowerCase() !== key),
  ].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* quota */
  }
  void fetch(`${getChatProxyDefaultOrigin()}/api/feudal3d-projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, openedAt }),
  }).catch(() => {
    /* chat-proxy 未启动时仍保留本机记录 */
  });
}

/** 最近打开记录 + 项目目录里的 .f3d.json，按打开时间（没有则用修改时间）新的在前 */
export async function loadFeudal3dProjectPicks(): Promise<Feudal3dProjectPick[]> {
  const byKey = new Map<string, Feudal3dProjectPick>();
  const put = (path: string, patch: Partial<Feudal3dProjectPick>) => {
    const norm = normalizeProjectPath(path);
    if (!isF3dProjectPath(norm)) return;
    const key = norm.toLowerCase();
    const prev = byKey.get(key);
    byKey.set(key, {
      path: prev?.path || norm,
      name: projectDisplayName(norm),
      openedAt: Math.max(prev?.openedAt ?? 0, patch.openedAt ?? 0),
      mtimeMs: Math.max(prev?.mtimeMs ?? 0, patch.mtimeMs ?? 0),
      exists: patch.exists ?? prev?.exists ?? true,
    });
  };

  for (const row of readFeudal3dRecentProjects()) put(row.path, { openedAt: row.openedAt });

  const api = getElectronApi();
  let listedFromRecord = false;
  try {
    const res = await fetch(`${getChatProxyDefaultOrigin()}/api/feudal3d-projects`);
    const data = (await res.json()) as {
      success?: boolean;
      projects?: Array<{ path?: string; openedAt?: number; mtimeMs?: number; exists?: boolean }>;
    };
    if (res.ok && data.success && Array.isArray(data.projects)) {
      listedFromRecord = true;
      for (const row of data.projects) {
        const p = String(row.path ?? "");
        const mtimeMs = Number(row.mtimeMs);
        const openedAt = Number(row.openedAt);
        if (!p) continue;
        put(p, {
          openedAt: Number.isFinite(openedAt) ? openedAt : 0,
          mtimeMs: Number.isFinite(mtimeMs) ? mtimeMs : 0,
          exists: row.exists !== false,
        });
      }
    }
  } catch {
    /* chat-proxy 未启动时退回直接扫项目目录 */
  }

  if (!listedFromRecord && api?.readdir) {
    const found: string[] = [];
    for (const dir of PROJECT_DIRS) {
      try {
        const listed = await api.readdir(dir, { extension: ".f3d.json" });
        if (!listed.success) continue;
        for (const name of listed.names) {
          if (!isF3dProjectPath(name)) continue;
          found.push(joinDir(dir, name));
        }
      } catch {
        /* 目录不存在 */
      }
    }
    const capped = found.slice(0, 300);
    if (api.statFile) {
      const chunk = 24;
      for (let i = 0; i < capped.length; i += chunk) {
        const slice = capped.slice(i, i + chunk);
        await Promise.all(slice.map(async (p) => {
          try {
            const st = await api.statFile(p);
            put(p, { mtimeMs: st.exists ? st.mtimeMs : 0, exists: st.exists });
          } catch {
            put(p, { exists: false });
          }
        }));
      }
    } else {
      for (const p of capped) put(p, { exists: true });
    }
  }

  if (api?.statFile) {
    const missing = [...byKey.values()].filter((row) => row.mtimeMs === 0);
    await Promise.all(missing.map(async (row) => {
      try {
        const st = await api.statFile(row.path);
        put(row.path, { mtimeMs: st.exists ? st.mtimeMs : 0, exists: st.exists });
      } catch {
        put(row.path, { exists: false });
      }
    }));
  } else {
    const missing = [...byKey.values()].filter((row) => row.mtimeMs === 0);
    await Promise.all(missing.map(async (row) => {
      const st = await probeFeudal3dFileViaProxy(row.path);
      put(row.path, { mtimeMs: st?.mtimeMs ?? 0, exists: Boolean(st) });
    }));
  }

  return [...byKey.values()].sort((a, b) => {
    const ta = a.openedAt || a.mtimeMs;
    const tb = b.openedAt || b.mtimeMs;
    return tb - ta;
  });
}

async function probeFeudal3dFileViaProxy(filePath: string): Promise<{ mtimeMs: number; size: number } | null> {
  try {
    const res = await fetch(`${getChatProxyDefaultOrigin()}/api/chat-artifact?probe=1&path=${encodeURIComponent(filePath)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; mtimeMs?: number; size?: number };
    if (!data.ok) return null;
    return { mtimeMs: Number(data.mtimeMs) || 0, size: Number(data.size) || 0 };
  } catch {
    return null;
  }
}

/** Electron 直接读；浏览器经 chat-proxy 的文件接口读同一份 .f3d.json */
export async function readFeudal3dProjectText(filePath: string): Promise<string> {
  const api = getElectronApi();
  if (api?.readTextFile) return api.readTextFile(filePath);
  const res = await fetch(`${getChatProxyDefaultOrigin()}/api/chat-artifact?path=${encodeURIComponent(filePath)}`);
  if (!res.ok) throw new Error(`读取项目失败 HTTP ${res.status}`);
  return res.text();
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
  const t = filePath.startsWith("/") && !filePath.startsWith("//") ? filePath.replace(/\/+$/, "") : filePath.replace(/\//g, "\\").replace(/\\+$/, "");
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
