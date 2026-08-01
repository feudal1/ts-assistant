/**
 * SolidWorks「命令注册表」程序化接口 —— 与「SolidWorks 命令」页同一数据源与约定：
 *
 * - **列表**：插件 `list_commands`（与当前已加载 DLL 一致）。
 * - **执行**：桥 `execute_command`，`commandName` 填表中的「键名」即 **`localizedName`**（与插件 `CommandAttribute.LocalizedName` 一致；也可用 `name`，插件侧忽略大小写）。
 * - **置顶顺序**：当前收藏夹里的键（小写，按 MRU 最近执行在前）→ 其余 MRU → 其余按插件原始顺序。
 * - **收藏 / MRU**：键名为 **`localizedName` 的小写**；持久化键见 {@link SW_COMMANDS_MRU_CACHE_KEY}、{@link SW_COMMANDS_FAVORITES_CACHE_KEY}（经 {@link readAppCache} / {@link writeAppCache}，Electron 下为本地磁盘）。
 */

import type { SwBridgeRequestOptions } from "./swMcpClient";
import { swBridgeRequest } from "./swMcpClient";
import type { SwCommandBridgeResult } from "./electronApiTypes";

/** MRU / 执行日志（与 SolidWorksCommandsPage 共用） */
export const SW_COMMANDS_MRU_CACHE_KEY = "sw-commands-mru-v1";

/** 收藏夹多文件夹（与 SolidWorksCommandsPage 共用） */
export const SW_COMMANDS_FAVORITES_CACHE_KEY = "sw-commands-favorites-v1";

export type BridgeCommandRow = {
  id: number;
  name: string;
  localizedName: string;
  tooltip: string;
};

/** 将插件 `list_commands` 响应里的 `commands` 数组规范化为行数据 */
export function parseBridgeCommands(raw: unknown): BridgeCommandRow[] {
  if (!Array.isArray(raw)) return [];
  const out: BridgeCommandRow[] = [];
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

/**
 * 拉取插件命令注册表（HTTP 桥 `list_commands`）。
 */
export async function fetchSolidWorksBridgeCommands(): Promise<{
  success: boolean;
  commands: BridgeCommandRow[];
  message: string;
}> {
  const res = await swBridgeRequest(
    { action: "list_commands" },
    { userInitiated: true },
  );
  const commands = parseBridgeCommands(res.commands);
  return {
    success: res.success,
    commands,
    message: res.message ?? "",
  };
}

/**
 * 执行一条已注册命令：`commandName` 推荐使用表中「键名」{@link BridgeCommandRow.localizedName}。
 */
export async function executeSolidWorksRegisteredCommand(
  commandName: string,
  options?: SwBridgeRequestOptions & {
    useAssemblyDwgOutput?: boolean;
    templateId?: string;
    assemblyPath?: string;
    /** 重建配合时仅处理这些 mate 名 */
    mateNames?: string[];
  },
): Promise<SwCommandBridgeResult> {
  const assemblyPath = options?.assemblyPath?.trim();
  const mateNames = (options?.mateNames ?? [])
    .map((n) => n.trim())
    .filter((n) => n.length > 0);
  return swBridgeRequest(
    {
      action: "execute_command",
      commandName,
      ...(options?.useAssemblyDwgOutput ? { useAssemblyDwgOutput: true } : {}),
      ...(options?.templateId?.trim() ? { templateId: options.templateId.trim() } : {}),
      ...(assemblyPath ? { assemblyPath } : {}),
      ...(mateNames.length > 0 ? { mateNames } : {}),
    },
    options,
  );
}

/**
 * 按 MRU 对键名排序：最近执行在前；未出现在 MRU 中的键保持原数组先后。
 */
export function sortCommandKeysByMru(
  keys: string[],
  mruLocalizedNames: string[],
): string[] {
  const mruOrder = new Map<string, number>();
  for (let i = 0; i < mruLocalizedNames.length; i++) {
    const k = mruLocalizedNames[i]!.trim().toLowerCase();
    if (k && !mruOrder.has(k)) mruOrder.set(k, i);
  }
  const addOrder = new Map<string, number>();
  const normalized: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!.trim().toLowerCase();
    if (!k || addOrder.has(k)) continue;
    addOrder.set(k, normalized.length);
    normalized.push(k);
  }
  return [...normalized].sort((a, b) => {
    const ma = mruOrder.get(a);
    const mb = mruOrder.get(b);
    if (ma !== undefined && mb !== undefined) return ma - mb;
    if (ma !== undefined) return -1;
    if (mb !== undefined) return 1;
    return (addOrder.get(a) ?? 0) - (addOrder.get(b) ?? 0);
  });
}

/**
 * 与 UI 一致：收藏夹（按 MRU）→ 其余 MRU → 其余插件顺序。
 *
 * @param favoriteKeys 当前收藏夹 `keys`（已为小写 localizedName）
 * @param mruLocalizedNames MRU 列表（索引 0 为最近执行；可为混合大小写）
 */
export function orderRegisteredCommands(
  bridgeCommands: BridgeCommandRow[],
  favoriteKeys: string[],
  mruLocalizedNames: string[],
): BridgeCommandRow[] {
  const byKey = new Map(
    bridgeCommands.map((c) => [c.localizedName.trim().toLowerCase(), c]),
  );
  const seen = new Set<string>();
  const out: BridgeCommandRow[] = [];
  const pushIfPresent = (rawKey: string) => {
    const k = rawKey.trim().toLowerCase();
    if (!k || seen.has(k)) return;
    const c = byKey.get(k);
    if (c) {
      out.push(c);
      seen.add(k);
    }
  };
  for (const k of sortCommandKeysByMru(favoriteKeys, mruLocalizedNames)) {
    pushIfPresent(k);
  }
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
