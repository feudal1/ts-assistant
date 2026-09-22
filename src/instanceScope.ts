/** 多开隔离：每个窗口/页签一个稳定实例 id（session 存活期内不变） */

const INSTANCE_ID_KEY = "app-instance-id";

export function getInstanceId(): string {
  try {
    const existing = sessionStorage.getItem(INSTANCE_ID_KEY);
    if (existing) return existing;
    const id = crypto.randomUUID();
    sessionStorage.setItem(INSTANCE_ID_KEY, id);
    return id;
  } catch {
    // 隐私模式等 sessionStorage 不可用时退化为进程内常量
    return "no-session-storage";
  }
}

/** 窗口态存储键：同一窗口复用原键，多开互不可见 */
export function scopedKey(base: string): string {
  return `${base}::${getInstanceId()}`;
}

/** 读窗口态：本实例键优先，没有则回退旧的全局键 */
export function readScopedLocal(base: string): string | null {
  try {
    const scoped = localStorage.getItem(scopedKey(base));
    if (scoped != null && scoped !== "") return scoped;
    return localStorage.getItem(base);
  } catch {
    return null;
  }
}

/** 写窗口态：本实例键 + 旧键镜像（重启后兜底仍是最近一次写入） */
export function writeScopedLocal(base: string, value: string): void {
  localStorage.setItem(scopedKey(base), value);
  localStorage.setItem(base, value);
}

export function removeScopedLocal(base: string): void {
  localStorage.removeItem(scopedKey(base));
  localStorage.removeItem(base);
}
