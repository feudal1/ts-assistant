import { readAppCache, writeAppCache } from "./appLocalCache";
import { DEFAULT_ORDER_ROOT_DIR } from "./orderFolderUtils";
import {
  defaultWorkflowMarkdown,
  serializeWorkflowMarkdown,
  type WorkflowMdPayload,
} from "./workflowMdCodec";
import type { WorkflowOrder } from "./types";
import {
  coerceWorkflowOrder,
  emptyWorkflowOrder,
  migrateLegacyProjectsToOrders,
  type WorkProjectItem,
} from "./types";

const KEY_V2 = "work_project_flow_state_v2";
const KEY_V1 = "work_project_flow_state_v1";

export interface PersistedUiState {
  schemaVersion: 2;
  workflowMarkdown: string;
}

function legacyOrdersToMarkdown(data: Record<string, unknown>): string | null {
  if (data.schemaVersion === 2 && Array.isArray(data.orders)) {
    const orders = (data.orders as unknown[]).map((o) =>
      coerceWorkflowOrder(o as Partial<WorkflowOrder>),
    );
    if (!orders.length) return null;
    const oi = Math.max(0, Math.min(Number(data.selectedOrderIndex) || 0, orders.length - 1));
    const pi = Math.max(
      0,
      Math.min(Number(data.selectedProjectIndex) || 0, orders[oi]!.projects.length - 1),
    );
    const payload: WorkflowMdPayload = {
      version: 2,
      updatedAt: Date.now(),
      selectedOrderIndex: oi,
      selectedProjectIndex: pi,
      addressReadMode: Boolean(data.addressReadMode),
      orderRootDir:
        typeof data.orderRootDir === "string" && data.orderRootDir.trim()
          ? data.orderRootDir.trim()
          : DEFAULT_ORDER_ROOT_DIR,
      prefillAssemblyOnNewProject: data.prefillAssemblyOnNewProject !== false,
      orders,
    };
    return serializeWorkflowMarkdown(payload);
  }
  if (Array.isArray(data.projects)) {
    const migrated = migrateLegacyProjectsToOrders(
      data.projects as Partial<WorkProjectItem>[],
      Number(data.selectedIndex) || 0,
    );
    return serializeWorkflowMarkdown({
      version: 2,
      updatedAt: Date.now(),
      selectedOrderIndex: migrated.selectedOrderIndex,
      selectedProjectIndex: migrated.selectedProjectIndex,
      addressReadMode: Boolean(data.addressReadMode),
      orderRootDir: DEFAULT_ORDER_ROOT_DIR,
      prefillAssemblyOnNewProject: true,
      orders: migrated.orders.length
        ? migrated.orders
        : [emptyWorkflowOrder("默认订单")],
    });
  }
  return null;
}

function parsePersistedJson(raw: string): PersistedUiState | null {
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (typeof data.workflowMarkdown === "string" && data.workflowMarkdown.trim()) {
      return { schemaVersion: 2, workflowMarkdown: data.workflowMarkdown };
    }
    const fromLegacy = legacyOrdersToMarkdown(data);
    if (fromLegacy) {
      return { schemaVersion: 2, workflowMarkdown: fromLegacy };
    }
  } catch {
    return null;
  }
  return null;
}

export async function loadState(): Promise<PersistedUiState | null> {
  try {
    const rawV2 = await readAppCache(KEY_V2);
    if (rawV2) {
      const parsed = parsePersistedJson(rawV2);
      if (parsed) return parsed;
    }
    const rawV1 = await readAppCache(KEY_V1);
    if (rawV1) {
      const parsed = parsePersistedJson(rawV1);
      if (parsed) return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

export async function saveState(state: PersistedUiState): Promise<void> {
  try {
    await writeAppCache(KEY_V2, JSON.stringify(state));
  } catch {
    // ignore
  }
}

export function defaultPersistedState(): PersistedUiState {
  return { schemaVersion: 2, workflowMarkdown: defaultWorkflowMarkdown() };
}
