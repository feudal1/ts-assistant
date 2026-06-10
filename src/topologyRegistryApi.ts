import type { SwCommandBridgeResult } from "./electronApiTypes";
import { BRIDGE_ACTION_LIST_TOPOLOGY_REGISTERED_PARTS } from "./mateAnnotationPaths";
import type { TopologyRegisteredPartRow } from "./mateAnnotationTypes";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";

function normalizeRegisteredPartRow(raw: unknown): TopologyRegisteredPartRow | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const partName = typeof o.partName === "string" ? o.partName.trim() : "";
  if (!partName) return null;
  return {
    partName,
    filePath: typeof o.filePath === "string" ? o.filePath.trim() : "",
    functionalComponentType:
      typeof o.functionalComponentType === "string" ? o.functionalComponentType.trim() : "",
    baseProfileType: typeof o.baseProfileType === "string" ? o.baseProfileType.trim() : "",
  };
}

export async function listTopologyRegisteredParts(): Promise<{
  success: boolean;
  message: string;
  parts: TopologyRegisteredPartRow[];
}> {
  if (!isSwBridgeAvailable()) {
    return { success: false, message: "无 SolidWorks 命令桥", parts: [] };
  }
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_LIST_TOPOLOGY_REGISTERED_PARTS },
      {},
    );
    if (!res.success) {
      return { success: false, message: res.message || "读取失败", parts: [] };
    }
    const parts = (res.topologyRegisteredParts ?? [])
      .map((row) => normalizeRegisteredPartRow(row))
      .filter((row): row is TopologyRegisteredPartRow => row != null);
    return { success: true, message: res.message || "ok", parts };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      parts: [],
    };
  }
}
