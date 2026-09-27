import { getElectronApi } from "./electronApi";
import type { PaAgentStatus, ShellRunResult, TStartupLogReadResult } from "./electronApiTypes";

type PaAgentLogResult = TStartupLogReadResult & { path?: string };

/** 桌面版走主进程 IPC；纯浏览器（局域网/隧道访问 Vite）走 chat-proxy 的 /api/pa-agent/* */
export function paAgentControlAvailable(): boolean {
  return Boolean(getElectronApi()?.paAgentStart) || !getElectronApi();
}

async function paAgentHttpPost<T>(route: string): Promise<T> {
  const res = await fetch(`/api/pa-agent/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  return (await res.json()) as T;
}

export async function paAgentStart(): Promise<ShellRunResult> {
  const api = getElectronApi();
  if (api?.paAgentStart) return api.paAgentStart();
  return paAgentHttpPost<ShellRunResult>("start");
}

export async function paAgentStop(): Promise<ShellRunResult> {
  const api = getElectronApi();
  if (api?.paAgentStop) return api.paAgentStop();
  return paAgentHttpPost<ShellRunResult>("stop");
}

export async function paAgentStatus(): Promise<PaAgentStatus> {
  const api = getElectronApi();
  if (api?.paAgentStatus) return api.paAgentStatus();
  const res = await fetch("/api/pa-agent/status", { cache: "no-store" });
  return (await res.json()) as PaAgentStatus;
}

export async function paAgentReadLog(): Promise<PaAgentLogResult> {
  const api = getElectronApi();
  if (api?.paAgentReadLog) return api.paAgentReadLog();
  const res = await fetch("/api/pa-agent/log", { cache: "no-store" });
  return (await res.json()) as PaAgentLogResult;
}

export async function paAgentClearLog(): Promise<{ ok: boolean; error?: string }> {
  const api = getElectronApi();
  if (api?.paAgentClearLog) return api.paAgentClearLog();
  return paAgentHttpPost<{ ok: boolean; error?: string }>("log/clear");
}
