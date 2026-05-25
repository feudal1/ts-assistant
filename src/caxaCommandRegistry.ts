/**
 * CAXA mycaxa CRX 命令注册表 — 与插件 HTTP 桥 `list_commands` 及 CaxaCommandBridge.cpp 同步。
 */

import type { CaxaCommandBridgeResult } from "./electronApiTypes";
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

export async function executeCaxaRegisteredCommand(
  commandName: string,
): Promise<CaxaCommandBridgeResult> {
  return caxaBridgeRequest(
    { action: "execute_command", commandName },
    { userInitiated: true },
  );
}

export function orderCaxaCommands(
  bridgeCommands: CaxaCommandRow[],
  mruLocalizedNames: string[],
): CaxaCommandRow[] {
  const byKey = new Map(
    bridgeCommands.map((c) => [c.localizedName.trim().toLowerCase(), c]),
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
  for (const raw of mruLocalizedNames) pushIfPresent(raw);
  for (const c of bridgeCommands) {
    const k = c.localizedName.trim().toLowerCase();
    if (!seen.has(k)) {
      out.push(c);
      seen.add(k);
    }
  }
  return out;
}
