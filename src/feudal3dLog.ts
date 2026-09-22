/**
 * Feudal3D 日志：建模操作与「生成到 SolidWorks」结果的历史记录。
 * 内存 + localStorage 持久化（上限 300 条，最新在前），日志页通过订阅刷新。
 */
import { notifyDocChanged, onDocChanged } from "./docBus";
import { withWebLock } from "./webLock";

export type Feudal3dLogKind = "ok" | "error" | "info";

export type Feudal3dLogRecord = {
  id: number;
  /** 本地时间戳 ms */
  time: number;
  kind: Feudal3dLogKind;
  /** 一行标题（列表展示） */
  title: string;
  /** 完整内容（详情弹窗展示，可多行） */
  content: string;
};

const STORE_KEY = "feudal3d_log_v1";
const MAX_RECORDS = 300;

function allocLogId(): number {
  return Date.now() * 1000 + Math.floor(Math.random() * 1000);
}

function load(): Feudal3dLogRecord[] {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is Feudal3dLogRecord =>
        !!r &&
        typeof r === "object" &&
        typeof (r as Feudal3dLogRecord).id === "number" &&
        typeof (r as Feudal3dLogRecord).time === "number" &&
        typeof (r as Feudal3dLogRecord).title === "string",
    );
  } catch {
    return [];
  }
}

let records: Feudal3dLogRecord[] = load();
const listeners = new Set<() => void>();

async function persist() {
  await withWebLock(STORE_KEY, async () => {
    const disk = load();
    const byId = new Map<number, Feudal3dLogRecord>();
    for (const row of disk) byId.set(row.id, row);
    for (const row of records) byId.set(row.id, row);
    records = [...byId.values()].sort((a, b) => b.time - a.time).slice(0, MAX_RECORDS);
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(records));
      notifyDocChanged(STORE_KEY);
    } catch {
      /* 存储满/不可用时只保留内存日志 */
    }
  });
}

function notify() {
  for (const cb of listeners) cb();
}

export function getFeudal3dLog(): Feudal3dLogRecord[] {
  return records;
}

export function subscribeFeudal3dLog(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** 追加一条日志（最新在前） */
export function appendFeudal3dLog(kind: Feudal3dLogKind, title: string, content = "") {
  records = [{ id: allocLogId(), time: Date.now(), kind, title, content }, ...records].slice(
    0,
    MAX_RECORDS,
  );
  void persist().then(() => notify());
}

export function clearFeudal3dLog() {
  records = [];
  void withWebLock(STORE_KEY, async () => {
    records = [];
    try {
      window.localStorage.setItem(STORE_KEY, "[]");
      notifyDocChanged(STORE_KEY);
    } catch {
      /* ignore */
    }
  }).then(() => notify());
}

if (typeof window !== "undefined") {
  onDocChanged((id) => {
    if (id !== STORE_KEY) return;
    records = load();
    notify();
  });
}

/** 日志时间显示：今天只显示时分秒，跨天带日期 */
export function feLogTimeText(time: number): string {
  const d = new Date(time);
  const hm = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const today = new Date();
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  if (sameDay) return hm;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}`;
}

/** 复制文本到剪贴板（clipboard API 失败时退回隐藏 textarea），Feudal3D 各页共用 */
export async function copyFeudal3dText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** 装配树组件显示名（零件名-N 实例号）→ 零件名；有零件文件路径时优先取文件名 */
export function feudal3dPartNameOf(name: string, path?: string): string {
  if (path) {
    const noExt = (path.split(/[\\/]/).pop() ?? "").replace(/\.(sldprt|sldasm|step|stp)$/i, "");
    if (noExt) return noExt;
  }
  return name.replace(/-\d+$/, "").trim();
}
