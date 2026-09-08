/**
 * 「电脑状态」fleet：每台运行工作项目助手的电脑（Electron 端）每小时向 chat-proxy
 * 上报一次心跳（电脑名 + git 快照 + 最近执行的 AI 工作流命令），chat-proxy 统一登记在
 * 源码机（所有电脑的 chat-proxy origin 都指向它，见 chatProxyUrl 的地址发现）。
 * 心跳响应顺路捎回远程下发的命令（目前仅 git-pull），本机执行后把结果随下次心跳回报。
 * 「电脑状态」页只读注册表 + 下发命令，任何端（含浏览器）都能打开。
 */

import { useEffect } from "react";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi, isDetachedRenderer, isElectron } from "./electronApi";
import type {
  FleetCommand,
  FleetCommandResult,
  FleetHeartbeatStatus,
} from "./electronApiTypes";

/** 与 chat-proxy 的 FLEET_ONLINE_WINDOW_MS（3 小时）对齐：3 次心跳未到即离线 */
const HEARTBEAT_INTERVAL_MS = 3_600_000;

export type FleetMachineRow = {
  id: string;
  name: string;
  online: boolean;
  lastSeen: number;
  pendingCommands: number;
  lastCommand: FleetCommandResult | null;
  status: FleetHeartbeatStatus | null;
};

async function postFleetHeartbeat(payload: {
  id: string;
  status?: FleetHeartbeatStatus;
  result?: FleetCommandResult;
}): Promise<{ commands?: FleetCommand[] }> {
  const res = await fetch(`${getChatProxyOrigin()}/api/fleet/heartbeat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`心跳失败 HTTP ${res.status}`);
  return (await res.json()) as { commands?: FleetCommand[] };
}

/**
 * 心跳循环（仅 Electron 主窗口；附属弹窗与浏览器端不上报，避免同一台电脑重复登记）。
 * 上报与命令执行互斥（inFlight），源码机不在线时静默重试。
 * 命令回报先挂进 pendingResults，每轮心跳重发直到服务端确认——防止结果恰逢
 * chat-proxy 重启等瞬时失败而永久丢失。
 */
export function useFleetHeartbeat(): void {
  useEffect(() => {
    if (!isElectron() || isDetachedRenderer()) return;
    const api = getElectronApi();
    if (!api?.collectFleetHeartbeat || !api.fleetExecuteCommand) return;
    let stopped = false;
    let inFlight = false;
    const pendingResults: FleetCommandResult[] = [];

    const postResult = async (id: string, result: FleetCommandResult): Promise<void> => {
      await postFleetHeartbeat({ id, result });
    };

    const beat = async (): Promise<void> => {
      if (stopped || inFlight) return;
      inFlight = true;
      try {
        const status = await api.collectFleetHeartbeat();
        const data = await postFleetHeartbeat({ id: status.name, status });
        for (const cmd of data.commands ?? []) {
          if (pendingResults.some((r) => r.cmdId === cmd.cmdId)) continue;
          let result: FleetCommandResult;
          try {
            result = await api.fleetExecuteCommand(cmd);
          } catch (e) {
            result = {
              cmdId: cmd.cmdId,
              cmd: cmd.cmd,
              ok: false,
              message: e instanceof Error ? e.message : String(e),
              finishedAt: Date.now(),
            };
          }
          pendingResults.push(result);
        }
        for (let i = pendingResults.length - 1; i >= 0; i -= 1) {
          try {
            await postResult(status.name, pendingResults[i]);
            pendingResults.splice(i, 1);
          } catch {
            // 本轮回报失败，留在 pendingResults 下轮心跳重发
          }
        }
      } catch {
        // 服务端不可达 / 采集失败：本轮放弃，下个周期再试
      } finally {
        inFlight = false;
      }
    };

    void beat();
    const timer = setInterval(() => void beat(), HEARTBEAT_INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);
}

/** 拉取全部已登记电脑（含离线；online 由 lastSeen 推算） */
export async function fetchFleetMachines(): Promise<FleetMachineRow[]> {
  const res = await fetch(`${getChatProxyOrigin()}/api/fleet/machines`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { machines?: FleetMachineRow[] };
  return Array.isArray(data.machines) ? data.machines : [];
}

/** 远程下发 git pull；命令排队后由目标电脑心跳取走执行 */
export async function sendFleetGitPull(
  id: string,
): Promise<{ queued: boolean; message: string }> {
  const res = await fetch(`${getChatProxyOrigin()}/api/fleet/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, cmd: "git-pull" }),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    queued?: boolean;
    message?: string;
  } | null;
  if (!data?.ok) {
    throw new Error(data?.message || `下发失败 HTTP ${res.status}`);
  }
  return { queued: data.queued !== false, message: data.message || "已下发" };
}

/** epoch ms → 「x 秒/分钟/小时前」；空值返回 — */
export function formatFleetRelativeTime(ms: number | null | undefined): string {
  if (!ms) return "—";
  const diff = Date.now() - ms;
  if (!Number.isFinite(diff) || diff < 0) return "刚刚";
  if (diff < 60_000) return `${Math.max(1, Math.floor(diff / 1000))} 秒前`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}
