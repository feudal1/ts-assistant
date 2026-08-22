/**
 * CAXA mycaxa HTTP API 表 — 与插件 `list_commands` 及 CaxaCommandBridge.cpp 的 kApis 同步。
 * 调用时用 `name`（如 cross_center）作为 POST 的 action，不再走 CRX 命令名 execute_command。
 */

import type { CaxaCommandBridgePayload, CaxaCommandBridgeResult } from "./electronApiTypes";
import { caxaBridgeRequest } from "./caxaMcpClient";

export const CAXA_COMMANDS_MRU_CACHE_KEY = "caxa-commands-mru-v1";

export type CaxaCommandRow = {
  id: number;
  name: string;
  localizedName: string;
  tooltip: string;
};

export function parseCaxaBridgeCommands(raw: unknown): CaxaCommandRow[] {
  if (!Array.isArray(raw)) return [];
  const out: CaxaCommandRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const idRaw = o.id;
    const id =
      typeof idRaw === "number"
        ? idRaw
        : typeof idRaw === "string"
          ? Number.parseInt(idRaw, 10)
          : NaN;
    if (!Number.isFinite(id)) continue;
    out.push({
      id,
      name: typeof o.name === "string" ? o.name : "",
      localizedName:
        typeof o.localizedName === "string" ? o.localizedName : "",
      tooltip: typeof o.tooltip === "string" ? o.tooltip : "",
    });
  }
  return out;
}

export async function fetchCaxaBridgeCommands(): Promise<{
  success: boolean;
  commands: CaxaCommandRow[];
  message: string;
}> {
  const res = await caxaBridgeRequest(
    { action: "list_commands" },
    { userInitiated: true },
  );
  const commands = parseCaxaBridgeCommands(res.commands);
  return {
    success: res.success,
    commands,
    message: res.message ?? "",
  };
}

export type ExecuteCaxaApiOptions = {
  /** 可选：显式传入 CAXA 数据库句柄；省略时由桥自动读取当前选集 */
  objectIds?: string[];
};

/** 直接以 action 调用桥 API（如 cross_center、cluster_obb）。 */
export async function executeCaxaBridgeApi(
  apiAction: string,
  options?: ExecuteCaxaApiOptions,
): Promise<CaxaCommandBridgeResult> {
  const body: CaxaCommandBridgePayload = {
    action: apiAction.trim(),
  };
  if (options?.objectIds?.length) {
    body.objectIds = options.objectIds;
  }
  return caxaBridgeRequest(body, { userInitiated: true });
}

/** @deprecated 请用 executeCaxaBridgeApi(row.name) */
export async function executeCaxaRegisteredCommand(
  commandName: string,
  options?: ExecuteCaxaApiOptions,
): Promise<CaxaCommandBridgeResult> {
  const trimmed = commandName.trim();
  if (/^[a-z][a-z0-9_]*$/i.test(trimmed)) {
    return executeCaxaBridgeApi(trimmed, options);
  }
  return caxaBridgeRequest(
    {
      action: "execute_command",
      commandName: trimmed,
      ...(options?.objectIds?.length ? { objectIds: options.objectIds } : {}),
    },
    { userInitiated: true },
  );
}

export function orderCaxaCommands(
  bridgeCommands: CaxaCommandRow[],
  mruActionNames: string[],
): CaxaCommandRow[] {
  const byKey = new Map(
    bridgeCommands.map((c) => [c.name.trim().toLowerCase(), c]),
  );
  const seen = new Set<string>();
  const out: CaxaCommandRow[] = [];
  const pushIfPresent = (rawKey: string) => {
    const k = rawKey.trim().toLowerCase();
    if (!k || seen.has(k)) return;
    const c = byKey.get(k);
    if (c) {
      out.push(c);
      seen.add(k);
    }
  };
  for (const raw of mruActionNames) pushIfPresent(raw);
  for (const c of bridgeCommands) {
    const k = c.name.trim().toLowerCase();
    if (!seen.has(k)) {
      out.push(c);
      seen.add(k);
    }
  }
  return out;
}
