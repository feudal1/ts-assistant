/**
 * 电脑监控：远程开机 / 设备信息 / 公网操作记录接口。
 * 指令链路：本页面 → 设备云 → 局域网开机盒子 → WOL 魔术包 → 电脑，
 * 云端接口 CORS 全开且无需登录，浏览器可直接调用（电脑关机时同样可用）。
 * 操作记录存在 InfinityFree feudal.ifree.page/pc-monitor/api.php，公网直连共享读写
 * （本机 chat-proxy 仍保留旧接口，桌面版已改走 ifree）。
 * 每条记录带调用电脑的名称（Electron 取系统计算机名；网页端用可编辑名称兜底）。
 */

import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi } from "./electronApi";

/** 与 infinityfree_pc_monitor/api.php 同源，不经过组网/隧道 */
export const PC_MONITOR_LOGS_API = "https://feudal.ifree.page/pc-monitor/api.php";

const API_BASE = "https://h5.saygift.cc";
const SERIAL_NUMBER = "0q5p9dIu24127BwjHwlB";
const DEVICE_MAC = "345A602F0BD9";

export type PcMonitorDevice = {
  name?: string;
  type?: string;
  mac?: string;
  buyTime?: string;
  createdTime?: string;
  [key: string]: unknown;
};

export type PcMonitorLogEntry = {
  /** 公网记录为 ISO 时间；旧本地记录可能是 locale 字符串 */
  t: string;
  ok: boolean;
  msg: string;
  computer?: string;
};

type SaygiftEnvelope = {
  flag?: boolean;
  errMessage?: string;
  data?: { errMessage?: string; [key: string]: unknown } | null;
};

async function saygiftRequest(
  path: string,
  init?: RequestInit,
  timeoutMs = 65000,
): Promise<SaygiftEnvelope> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(API_BASE + path, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      signal: controller.signal,
    });
    if (res.status === 504) {
      throw new Error("云端网关超时（开机盒子可能离线），请稍后重试");
    }
    const json = (await res.json().catch(() => null)) as SaygiftEnvelope | null;
    if (json == null) {
      throw new Error(`响应异常（HTTP ${res.status}）`);
    }
    return json;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("请求超时，请检查网络后重试");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPcMonitorDevice(): Promise<PcMonitorDevice> {
  const json = await saygiftRequest(
    `/api/dvsn/findBySerialNumber?serialNumber=${encodeURIComponent(SERIAL_NUMBER)}`,
    { method: "GET" },
  );
  if (json.flag === false || !json.data) {
    throw new Error(json.errMessage || "设备信息查询失败");
  }
  return json.data as PcMonitorDevice;
}

/** 下发远程开机指令；resolve = 成功，reject = 失败（带原因） */
export async function pcMonitorPowerOn(): Promise<void> {
  // 云端只认表单编码：发 JSON 会被后端晾 60 秒直到 nginx 504
  // （504 响应无 CORS 头，浏览器端表现为 "Failed to fetch"）
  const json = await saygiftRequest("/api/dvsn/excuteMac", {
    method: "POST",
    body: new URLSearchParams({
      serialNumber: SERIAL_NUMBER,
      mac: DEVICE_MAC,
    }).toString(),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
  if (json.flag !== false && json.data?.errMessage !== "error") {
    return;
  }
  throw new Error(json.data?.errMessage || json.errMessage || "指令被拒绝");
}

/** 绑定的电脑 MAC，格式化成 AA-BB-CC-DD-EE-FF 展示 */
export function formatPcMonitorMac(mac: string | undefined): string {
  if (!mac) return "—";
  return mac.replace(/(..)(?=.)/g, "$1-");
}

// ---------- 公网操作记录（InfinityFree 直连 API） ----------

const COMPUTER_NAME_STORAGE_KEY = "pcMonitor.computerName";
let hostnamePromise: Promise<string> | null = null;

function readSavedComputerName(): string {
  try {
    return window.localStorage.getItem(COMPUTER_NAME_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

/**
 * 调用电脑的名称：Electron 端取系统计算机名（只读，权威）；
 * 网页端拿不到主机名，用 localStorage 内名称，首次自动生成 网页端-xxxx，可编辑。
 */
export async function getPcMonitorComputerName(): Promise<string> {
  const api = getElectronApi();
  if (api?.getComputerName) {
    if (!hostnamePromise) {
      hostnamePromise = api.getComputerName().catch(() => "");
    }
    const host = (await hostnamePromise).trim();
    if (host) return host;
  }
  let saved = readSavedComputerName();
  if (!saved) {
    saved = `网页端-${Math.random().toString(16).slice(2, 6)}`;
    try {
      window.localStorage.setItem(COMPUTER_NAME_STORAGE_KEY, saved);
    } catch {
      // 存储异常时本次仍可用生成的名称
    }
  }
  return saved;
}

/** 网页端编辑本机名称（Electron 端名称固定为系统计算机名，调用无效） */
export function setPcMonitorComputerName(name: string): void {
  if (getElectronApi()?.getComputerName) return;
  try {
    window.localStorage.setItem(COMPUTER_NAME_STORAGE_KEY, name.trim());
  } catch {
    // 忽略存储异常
  }
}

/** Electron 端本机名称来自系统计算机名，不可编辑 */
export function isPcMonitorComputerNameEditable(): boolean {
  return !getElectronApi()?.getComputerName;
}

function parsePcMonitorLogs(json: unknown): PcMonitorLogEntry[] {
  const logs = (json as { logs?: unknown } | null)?.logs;
  return Array.isArray(logs) ? (logs as PcMonitorLogEntry[]) : [];
}

function proxyLogsUrl(): string {
  return `${getChatProxyOrigin()}/api/pc-monitor/logs`;
}

async function readLogsResponse(res: Response): Promise<PcMonitorLogEntry[]> {
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) throw new Error("非 JSON 响应");
  return parsePcMonitorLogs(await res.json());
}

/** 拉取公网共享的操作记录（新→旧）；ifree 优先，跨域被挑战时回落本机 chat-proxy */
export async function fetchPcMonitorLogs(): Promise<PcMonitorLogEntry[]> {
  try {
    const res = await fetch(PC_MONITOR_LOGS_API, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await readLogsResponse(res);
  } catch {
    const res = await fetch(proxyLogsUrl());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await readLogsResponse(res);
  }
}

/** 追加一条公网共享的操作记录，返回写入后的最新列表 */
export async function appendPcMonitorLog(entry: {
  ok: boolean;
  msg: string;
  computer: string;
}): Promise<PcMonitorLogEntry[]> {
  const body = JSON.stringify(entry);
  try {
    const res = await fetch(PC_MONITOR_LOGS_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await readLogsResponse(res);
  } catch {
    const res = await fetch(proxyLogsUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await readLogsResponse(res);
  }
}

/** 清空公网共享的操作记录 */
export async function clearPcMonitorLogs(): Promise<void> {
  try {
    const res = await fetch(PC_MONITOR_LOGS_API, { method: "DELETE" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return;
  } catch {
    const res = await fetch(proxyLogsUrl(), { method: "DELETE" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }
}

/** ISO / locale 两种时间来源统一成本地展示文本 */
export function formatPcMonitorLogTime(t: string): string {
  const ms = Date.parse(t);
  if (Number.isFinite(ms)) {
    return new Date(ms).toLocaleString("zh-CN", { hour12: false });
  }
  return t;
}
