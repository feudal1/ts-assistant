/** 与主进程 `mkdirUniqueChild` 中文件夹名规则保持一致 */
export const DEFAULT_ORDER_ROOT_DIR = "E:\\cqh\\图纸\\订单";

/** 昨日复盘等场景：只统计绝对路径中含以下标记的业务目录（订单 / 散件 / 打包机） */
export const ORDER_SCOPE_PATH_MARKERS = ["订单", "散件", "打包机"] as const;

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

function isOrderScopeAnchorSegment(segment: string): boolean {
  const seg = String(segment ?? "");
  return ORDER_SCOPE_PATH_MARKERS.some((marker) => seg === marker || seg.includes(marker));
}

/** 绝对路径是否落在「订单 / 散件 / 打包机」业务目录树下 */
export function isOrderScopedAbsolutePath(fullPath: string): boolean {
  const p = String(fullPath ?? "").trim();
  if (!p) return false;
  return ORDER_SCOPE_PATH_MARKERS.some((marker) => p.includes(marker));
}

/** 绝对路径是否落在「散件」业务目录树下（出图尺寸记录页仅展示此类） */
export function isSanjianScopedAbsolutePath(fullPath: string): boolean {
  const p = String(fullPath ?? "").trim();
  if (!p) return false;
  return p.includes("散件");
}

/**
 * 从零件/Excel 等绝对路径解析业务项目文件夹（锚点「订单|散件|打包机」的下一级目录）。
 * 例：E:\\cqh-图纸\\订单\\项目A\\part.SLDPRT → E:\\cqh-图纸\\订单\\项目A
 */
export function resolveOrderFolderFromAbsolutePath(fullPath: string): string | null {
  const raw = String(fullPath ?? "").trim();
  if (!isOrderScopedAbsolutePath(raw)) return null;

  const sep = raw.includes("\\") ? "\\" : "/";
  const parts = raw.replace(/[/\\]+$/, "").split(/[/\\]/).filter(Boolean);
  if (!parts.length) return null;

  for (let i = 0; i < parts.length; i++) {
    if (!isOrderScopeAnchorSegment(parts[i])) continue;
    if (i + 1 < parts.length) {
      return parts.slice(0, i + 2).join(sep);
    }
    return parts.slice(0, i + 1).join(sep);
  }
  return null;
}

export function resolveOrderFolderForPartPaths(
  filePath: string,
  assemblyPath?: string,
): string | null {
  return (
    resolveOrderFolderFromAbsolutePath(filePath) ??
    (assemblyPath ? resolveOrderFolderFromAbsolutePath(assemblyPath) : null)
  );
}

export function isOrderScopedPartPaths(filePath: string, assemblyPath?: string): boolean {
  return (
    isOrderScopedAbsolutePath(filePath) || isOrderScopedAbsolutePath(assemblyPath ?? "")
  );
}

export function groupRowsByOrderFolder<T extends { orderFolder: string }>(
  rows: T[],
): Array<{ orderFolder: string; items: T[] }> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.orderFolder.trim() || "—";
    const bucket = map.get(key);
    if (bucket) {
      bucket.push(row);
    } else {
      map.set(key, [row]);
    }
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "zh-CN"))
    .map(([orderFolder, items]) => ({ orderFolder, items }));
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
