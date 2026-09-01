/**
 * 电脑监控：远程开机 / 设备信息接口。
 * 指令链路：本页面 → 设备云 → 局域网开机盒子 → WOL 魔术包 → 电脑，
 * 云端接口 CORS 全开且无需登录，浏览器可直接调用（电脑关机时同样可用）。
 */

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
  const json = await saygiftRequest("/api/dvsn/excuteMac", {
    method: "POST",
    body: JSON.stringify({ serialNumber: SERIAL_NUMBER, mac: DEVICE_MAC }),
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
