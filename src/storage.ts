import { readAppCache, writeAppCache } from "./appLocalCache";
import { DEFAULT_ORDER_ROOT_DIR } from "./orderFolderUtils";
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
  orders: WorkflowOrder[];
  selectedOrderIndex: number;
  selectedProjectIndex: number;
  addressReadMode: boolean;
  /** 每个订单文件夹的父目录，默认 `E:\\cqh\\图纸\\订单` */
  orderRootDir: string;
  /** 新建项目时在项目子文件夹下预填「文件夹名.SLDASM」 */
  prefillAssemblyOnNewProject: boolean;
}

function clampIdx(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(index, length - 1));
}

function parsePersistedJson(raw: string): PersistedUiState | null {
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (data.schemaVersion === 2 && Array.isArray(data.orders)) {
      const orders = (data.orders as unknown[]).map((o) =>
        coerceWorkflowOrder(o as Partial<WorkflowOrder>),
      );
      if (!orders.length) {
        return {
          schemaVersion: 2,
          orders: [emptyWorkflowOrder("默认订单")],
          selectedOrderIndex: 0,
          selectedProjectIndex: 0,
          addressReadMode: Boolean(data.addressReadMode),
          orderRootDir:
            typeof data.orderRootDir === "string" && data.orderRootDir.trim()
              ? data.orderRootDir.trim()
              : DEFAULT_ORDER_ROOT_DIR,
          prefillAssemblyOnNewProject: data.prefillAssemblyOnNewProject !== false,
        };
      }
      const oi = clampIdx(Number(data.selectedOrderIndex) || 0, orders.length);
      const pi = clampIdx(
        Number(data.selectedProjectIndex) || 0,
        orders[oi]!.projects.length,
      );
      return {
        schemaVersion: 2,
        orders,
        selectedOrderIndex: oi,
        selectedProjectIndex: pi,
        addressReadMode: Boolean(data.addressReadMode),
        orderRootDir:
          typeof data.orderRootDir === "string" && data.orderRootDir.trim()
            ? data.orderRootDir.trim()
            : DEFAULT_ORDER_ROOT_DIR,
        prefillAssemblyOnNewProject: data.prefillAssemblyOnNewProject !== false,
      };
    }
    if (Array.isArray(data.projects)) {
      const migrated = migrateLegacyProjectsToOrders(
        data.projects as Partial<WorkProjectItem>[],
        Number(data.selectedIndex) || 0,
      );
      return {
        schemaVersion: 2,
        orders: migrated.orders,
        selectedOrderIndex: migrated.selectedOrderIndex,
        selectedProjectIndex: migrated.selectedProjectIndex,
        addressReadMode: Boolean(data.addressReadMode),
        orderRootDir:
          typeof data.orderRootDir === "string" && data.orderRootDir.trim()
            ? data.orderRootDir.trim()
            : DEFAULT_ORDER_ROOT_DIR,
        prefillAssemblyOnNewProject: data.prefillAssemblyOnNewProject !== false,
      };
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
