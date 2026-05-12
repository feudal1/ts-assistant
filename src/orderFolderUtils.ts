/** 与主进程 `mkdirUniqueChild` 中文件夹名规则保持一致 */
export const DEFAULT_ORDER_ROOT_DIR = "E:\\cqh\\图纸\\订单";

const INVALID_WIN_FILE_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;

/** 用作订单/项目子文件夹名（及装配体文件名基底） */
export function sanitizeFsDirBase(raw: string): string {
  let s = String(raw ?? "")
    .replace(INVALID_WIN_FILE_CHARS, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!s) s = "未命名";
  if (s.length > 180) s = s.slice(0, 180).trim() || "未命名";
  return s;
}

export function pathLeafName(fullPath: string): string {
  const t = String(fullPath ?? "").replace(/[\\/]+$/, "");
  const parts = t.split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}

/** 若 fullPath 位于 oldRoot 下，则换挂到 newRoot，保持相对子路径不变 */
export function rehomeAbsolutePath(oldRoot: string, newRoot: string, fullPath: string): string {
  const o = String(oldRoot ?? "").trim().replace(/[/\\]+$/, "");
  const n = String(newRoot ?? "").trim().replace(/[/\\]+$/, "");
  const f = String(fullPath ?? "").trim();
  if (!o || !n || !f) return f;
  const norm = (s: string) => s.replace(/\\/g, "/").toLowerCase();
  const fo = norm(f);
  const ro = norm(o);
  if (fo !== ro && !fo.startsWith(`${ro}/`)) return f;
  const origSep = f.includes("\\") ? "\\" : "/";
  const rel =
    f.length <= o.length ? "" : f.slice(o.length).replace(/^[/\\]+/, "");
  const nNorm = n.replace(/\\/g, "/");
  if (!rel) return nNorm.replace(/\//g, origSep);
  const parts = rel.split(/[/\\]/).filter(Boolean);
  return [nNorm.replace(/\//g, origSep), ...parts].join(origSep);
}
