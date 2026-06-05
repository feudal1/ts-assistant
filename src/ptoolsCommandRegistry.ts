/**
 * ptools Python 命令注册表 —— 与「Python 命令」页、HTTP 桥 list_commands / execute_command 一致。
 */

import type { PtoolsBridgeRequestOptions } from "./ptoolsMcpClient";
import { ptoolsBridgeRequest } from "./ptoolsMcpClient";
import type { PtoolsCommandBridgeResult } from "./electronApiTypes";

export const PTOOLS_COMMANDS_MRU_CACHE_KEY = "ptools-commands-mru-v1";

export type PtoolsCommandRow = {
  id: number;
  group: string;
  name: string;
  localizedName: string;
  tooltip: string;
  usage: string;
};

export function parsePtoolsBridgeCommands(raw: unknown): PtoolsCommandRow[] {
  if (!Array.isArray(raw)) return [];
  const out: PtoolsCommandRow[] = [];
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
      group: typeof o.group === "string" ? o.group : "",
      name: typeof o.name === "string" ? o.name : "",
      localizedName:
        typeof o.localizedName === "string" ? o.localizedName : "",
      tooltip: typeof o.tooltip === "string" ? o.tooltip : "",
      usage: typeof o.usage === "string" ? o.usage : "",
    });
  }
  return out;
}

export async function fetchPtoolsBridgeCommands(): Promise<{
  success: boolean;
  commands: PtoolsCommandRow[];
  message: string;
}> {
  const res = await ptoolsBridgeRequest(
    { action: "list_commands" },
    { userInitiated: true },
  );
  const commands = parsePtoolsBridgeCommands(res.commands);
  return {
    success: res.success,
    commands,
    message: res.message ?? "",
  };
}

export async function executePtoolsRegisteredCommand(
  commandName: string,
  options?: PtoolsBridgeRequestOptions & { argument?: string },
): Promise<PtoolsCommandBridgeResult> {
  return ptoolsBridgeRequest(
    {
      action: "execute_command",
      commandName,
      ...(options?.argument ? { argument: options.argument } : {}),
    },
    options,
  );
}

export function orderPtoolsCommands(
  commands: PtoolsCommandRow[],
  mruKeys: string[],
): PtoolsCommandRow[] {
  const byKey = new Map(
    commands.map((c) => [c.localizedName.trim().toLowerCase(), c]),
  );
  const seen = new Set<string>();
  const out: PtoolsCommandRow[] = [];
  const push = (raw: string) => {
    const k = raw.trim().toLowerCase();
    if (!k || seen.has(k)) return;
    const c = byKey.get(k);
    if (c) {
      out.push(c);
      seen.add(k);
    }
  };
  for (const k of mruKeys) push(k);
  for (const c of commands) {
    const k = c.localizedName.trim().toLowerCase();
    if (!seen.has(k)) {
      out.push(c);
      seen.add(k);
    }
  }
  return out;
}
