import type { CadCommandBridgePayload, CadCommandBridgeResult } from "./electronApiTypes";
import { cadBridgeRequest } from "./cadMcpClient";

export const CAD_COMMANDS_MRU_CACHE_KEY = "cad-commands-mru-v1";

export type CadCommandRow = {
  id: number;
  name: string;
  localizedName: string;
  tooltip: string;
};

export function parseCadBridgeCommands(raw: unknown): CadCommandRow[] {
  if (!Array.isArray(raw)) return [];
  const out: CadCommandRow[] = [];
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

export async function fetchCadBridgeCommands(): Promise<{
  success: boolean;
  commands: CadCommandRow[];
  message: string;
}> {
  const res = await cadBridgeRequest(
    { action: "list_commands" },
    { userInitiated: true },
  );
  const commands = parseCadBridgeCommands(res.commands);
  return {
    success: res.success,
    commands,
    message: res.message ?? "",
  };
}

export type ExecuteCadCommandOptions = {
  folderPath?: string;
  documentPath?: string;
};

export async function executeCadBridgeCommand(
  commandName: string,
  options?: ExecuteCadCommandOptions,
): Promise<CadCommandBridgeResult> {
  const body: CadCommandBridgePayload = {
    action: "execute_command",
    commandName: commandName.trim(),
  };
  if (options?.folderPath?.trim()) {
    body.folderPath = options.folderPath.trim();
  }
  if (options?.documentPath?.trim()) {
    body.documentPath = options.documentPath.trim();
  }
  return cadBridgeRequest(body, { userInitiated: true });
}

export function orderCadCommands(
  bridgeCommands: CadCommandRow[],
  mruActionNames: string[],
): CadCommandRow[] {
  const byKey = new Map(
    bridgeCommands.map((c) => [c.name.trim().toLowerCase(), c]),
  );
  const seen = new Set<string>();
  const out: CadCommandRow[] = [];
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
