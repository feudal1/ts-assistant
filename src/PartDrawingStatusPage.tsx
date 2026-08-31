import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportAssemblyRefreshRecordsExcel } from "./assemblyRefreshRecordApi";
import { buildDefaultAssemblyRefreshExportFileName } from "./assemblyRefreshRecordPaths";
import { SW_PART_DRAWING_ROWS_MARK_DRAWN, SW_PART_DRAWING_STATUS_CACHE_UPDATED } from "./aiChatShared";
import type { SwCommandBridgeResult } from "./electronApiTypes";
import { getElectronApi, isElectron } from "./electronApi";
import { BRIDGE_ACTION_OPEN_DOCUMENT } from "./assemblyBomPaths";
import {
  BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST,
  BRIDGE_ACTION_SET_PART_DRAWING_MARK,
  BRIDGE_ACTION_CLEAR_PART_DRAWING_STATUS,
  PART_DRAWING_STATUS_RELATIVE_TO_APPDATA,
  resolvePartDrawingStatusLatestJsonPath,
} from "./partDrawingStatusPaths";
import {
  formatExpandedStatusForPartType,
  normalizePartDrawingDisplayType,
  PART_DRAWING_KNOWN_TYPES,
  type PartDrawingRow,
  type PartDrawingStatusSnapshot,
} from "./partDrawingStatusTypes";
import { cadBridgeRequest, isCadBridgeAvailable } from "./cadMcpClient";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import { RefreshPlanForm } from "./progress/RefreshPlanForm";
import { SW_TOOLBAR_REFRESH_MODEL } from "./swCommandAiBatch";
import { adjustPartInventoryItems } from "./partInventoryApi";
import {
  PART_INVENTORY_CHANGED_EVENT,
  PART_INVENTORY_OPEN_INBOUND_EVENT,
} from "./PartInventoryPage";

/**
 * 从钣金件尺寸字符串（如 "8x200x500"，已按升序排列）中解析最小边（即板厚）。
 * 解析失败返回 null。
 */
function parseMinDimensionMm(dimension: string): number | null {
  const d = dimension.trim();
  if (!d || d === "000") return null;
  const first = d.split("x")[0]?.trim();
  if (!first) return null;
  const n = Number(first);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function normalizePartDrawingRow(raw: unknown): PartDrawingRow {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const engineeringDrawing =
    typeof o.engineeringDrawing === "string"
      ? o.engineeringDrawing
      : typeof o.isDrawn === "string"
        ? o.isDrawn
        : "未出图";
  const expanded = typeof o.expanded === "string" ? o.expanded : "未展开";
  let hasSlddrw =
    typeof o.hasSlddrw === "string"
      ? o.hasSlddrw
      : typeof o.hasDrw === "string"
        ? o.hasDrw
        : "无SLDDRW";
  if (hasSlddrw === "有DRW") hasSlddrw = "有SLDDRW";
  if (hasSlddrw === "无DRW") hasSlddrw = "无SLDDRW";
  let partType = normalizePartDrawingDisplayType(
    typeof o.partType === "string" ? o.partType : "",
  );
  const dimension = typeof o.dimension === "string" ? o.dimension : "";
  // 与 BOM 一致：钣金件板厚 > 5.5mm 归入机加件（展示用尺寸串最小边近似板厚）
  if (partType === "钣金件") {
    const minDim = parseMinDimensionMm(dimension);
    if (minDim !== null && minDim > 5.5 + 1e-9) {
      partType = "机加件";
    }
  }
  return {
    partName: typeof o.partName === "string" ? o.partName : "",
    partType,
    dimension,
    engineeringDrawing,
    hasSlddrw,
    expanded,
    quantity: typeof o.quantity === "string" ? o.quantity : "",
    checkError: typeof o.checkError === "string" ? o.checkError : "",
    partPath: typeof o.partPath === "string" ? o.partPath : "",
    drawingPath: typeof o.drawingPath === "string" ? o.drawingPath : "",
    marked: o.marked === true,
  };
}

function parsePartDrawingSnapshotJson(text: string): PartDrawingStatusSnapshot | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const o = parsed as Record<string, unknown>;
    const rawParts = Array.isArray(o.parts) ? o.parts : [];
    const parts = rawParts.map((item) => normalizePartDrawingRow(item));
    return {
      assemblyPath: typeof o.assemblyPath === "string" ? o.assemblyPath : "",
      updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
      parts,
    };
  } catch {
    return null;
  }
}

function statusBadgeClass(status: string): string {
  const t = status.trim();
  if (t === "已出图" || t === "已展开" || t === "有SLDDRW") return "part-drawn-badge part-drawn-badge--done";
  return "part-drawn-badge part-drawn-badge--todo";
}

function rowHasSlddrw(r: PartDrawingRow): boolean {
  return r.hasSlddrw?.trim() === "有SLDDRW";
}

/** 解析行对应 .slddrw 路径：优先 drawingPath，否则由 partPath 同目录同名推导。 */
function resolveRowDrawingPath(r: PartDrawingRow): string {
  const fromField = (r.drawingPath ?? "").trim();
  if (fromField) return fromField;
  const partPath = (r.partPath ?? "").trim();
  if (!partPath || !rowHasSlddrw(r)) return "";
  const dot = partPath.lastIndexOf(".");
  const base = dot > 0 ? partPath.slice(0, dot) : partPath;
  return `${base}.slddrw`;
}

function rowHasCheckError(r: PartDrawingRow): boolean {
  return (r.checkError ?? "").trim().length > 0;
}

/** 批量 newdrw 板厚对不上：出图状态用蓝底展示（与 C# PlateThicknessMismatchStatusPrefix 对齐）。 */
function isPlateThicknessMismatchCheckError(checkError: string): boolean {
  return checkError.trim().startsWith("板厚对不上") || checkError.includes("板厚对不上");
}

type DiskReadApi = {
  readTextFile: (path: string) => Promise<string>;
  getPath: (name: "appData") => Promise<string>;
};

async function readSnapshotFromDisk(
  api: DiskReadApi,
): Promise<PartDrawingStatusSnapshot | null> {
  try {
    const p = await resolvePartDrawingStatusLatestJsonPath(api.getPath);
    if (!p) return null;
    const text = await api.readTextFile(p);
    return parsePartDrawingSnapshotJson(text);
  } catch {
    return null;
  }
}

async function readSnapshotFromBridge(): Promise<PartDrawingStatusSnapshot | null> {
  if (!isSwBridgeAvailable()) return null;
  try {
    const res: SwCommandBridgeResult = await swBridgeRequest(
      { action: BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST },
      {},
    );
    if (!res.success || !Array.isArray(res.partDrawingRows)) {
      return null;
    }
    return {
      assemblyPath: res.assemblyPath ?? "",
      updatedAt:
        typeof res.partDrawingSnapshotUpdatedAt === "number"
          ? res.partDrawingSnapshotUpdatedAt
          : Date.now(),
      parts: (res.partDrawingRows ?? []).map((item) => normalizePartDrawingRow(item)),
    };
  } catch {
    return null;
  }
}

function normalizePartNameLoose(name: string): string {
  return name.replace(/\s+/g, "").replace(/-/g, "").replace(/_/g, "");
}

/** 从装配体文件绝对路径得到所在目录（Windows / 混用斜杠） */
function directoryOfAssemblyPath(filePath: string): string {
  const t = filePath.trim();
  if (!t) return "";
  const i = Math.max(t.lastIndexOf("\\"), t.lastIndexOf("/"));
  if (i <= 0) return "";
  return t.slice(0, i);
}

/** 从装配体文件绝对路径得到不含扩展名的文件名（如 "E:\\a\\b.sldasm" → "b"） */
function baseNameOfAssemblyPath(filePath: string): string {
  const t = filePath.trim();
  if (!t) return "";
  const sep = Math.max(t.lastIndexOf("\\"), t.lastIndexOf("/"));
  const fileName = sep >= 0 ? t.slice(sep + 1) : t;
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      void window.prompt("复制以下路径（Ctrl+C）：", text);
      return true;
    } catch {
      return false;
    }
  }
}

function applyMarkDrawnHintsToRows(rows: PartDrawingRow[], hints: string[]): PartDrawingRow[] {
  const exact = new Set(hints.map((h) => h.trim().toLowerCase()).filter(Boolean));
  const loose = new Set(hints.map((h) => normalizePartNameLoose(h)).filter((x) => x.length > 0));
  return rows.map((r) => {
    const n = r.partName?.trim() ?? "";
    if (!n) return r;
    const match =
      exact.has(n.toLowerCase()) ||
      (loose.has(normalizePartNameLoose(n)) && normalizePartNameLoose(n).length > 0);
    if (!match) return r;
    if (r.engineeringDrawing?.trim() === "已出图") return r;
    return { ...r, engineeringDrawing: "已出图" };
  });
}

export default function PartDrawingStatusPage() {
  const [rows, setRows] = useState<PartDrawingRow[]>([]);
  const [assemblyPath, setAssemblyPath] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [bridgeHint, setBridgeHint] = useState("尚未连接 SolidWorks 插件");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState("");
  const [nameFilter, setNameFilter] = useState("");
  const [markedOnlyFilter, setMarkedOnlyFilter] = useState(false);
  /** 与 filteredRows 下标对应，点行在 SolidWorks 中选中该 BOM 零件 */
  const [activeRowIndex, setActiveRowIndex] = useState<number | null>(null);
  const [rowActionBusy, setRowActionBusy] = useState(false);
  /** 装配体一键导出 / 批量检查 / BOM 导出类命令进行中（与「刷新模型」并列） */
  const [bulkExportKind, setBulkExportKind] = useState<
    null | "step" | "asm_pipe_step" | "expand" | "newdrw" | "drw" | "kcheck" | "fix_bends" | "bom_tube" | "bom_tube_step" | "bom_machining" | "bom_sheet" | "bom_sheet_blank" | "bom_sheet_quote" | "bom_paint" | "bom_part" | "bom_material_prep" | "merge_dwg" | "roller_bom" | "pack_model"
  >(null);
  const [exportingAssemblyRecords, setExportingAssemblyRecords] = useState(false);
  /** 打包模型：询问是否同时复制钣金/方管文件夹 */
  const [packModelPrompt, setPackModelPrompt] = useState(false);
  /** 点击「有错误」时展示完整检查摘要 */
  const [checkErrorDetail, setCheckErrorDetail] = useState<{
    partName: string;
    checkError: string;
  } | null>(null);
  const checkErrorDetailIsPlateThickness =
    !!checkErrorDetail && isPlateThicknessMismatchCheckError(checkErrorDetail.checkError);
  /** 「批量入库 / 出库」二次确认：列出将变更的零件与数量，等待用户确认 */
  const [changePreview, setChangePreview] = useState<{
    direction: "inbound" | "outbound";
    rows: { partName: string; partType: string; quantity: number }[];
    skipped: { partName: string; reason: string }[];
  } | null>(null);
  const [changeBusy, setChangeBusy] = useState(false);
  /** 批量操作的目标范围：markedOnly 时只取已标记的；否则按当前筛选后的可见行 */
  const [changeScopeMarkedOnly, setChangeScopeMarkedOnly] = useState(false);
  /** 「减少库存」单行：单条出库的二次确认（按行 r 的 partName + partType + 数量） */
  const [singleOutbound, setSingleOutbound] = useState<{
    partName: string;
    partType: string;
    quantity: string;
  } | null>(null);
  const updatedAtRef = useRef<number | null>(null);
  const activeRefreshPlanRef = useRef<RefreshPlanForm | null>(null);

  const openRefreshPlanForm = useCallback((
    title: string,
    options?: { expectNewSession?: boolean },
  ) => {
    // 同一次运行中工具栏入队会再次触发本事件：已有弹窗则复用。
    // 含「已完成」：勿因延迟 drain 重建弹窗（重置 openedAt → 卡在「正在等待本次刷新进度…」）
    const existing = activeRefreshPlanRef.current;
    if (existing && existing.isOpen) {
      return existing;
    }
    activeRefreshPlanRef.current?.close();
    activeRefreshPlanRef.current = null;
    const form = new RefreshPlanForm(title, options);
    form.show();
    activeRefreshPlanRef.current = form;
    return form;
  }, []);

  useEffect(() => {
    const onToolbarRefresh = (ev: Event) => {
      const detail = String((ev as CustomEvent).detail ?? "");
      const baseName = detail.split("|")[0];
      const title =
        baseName === "asm2newdrw"
          ? "钣金批量 newdrw 执行计划"
          : baseName === "part_drawing_bulk_drw2dwg"
            ? "导出全部钣金工程图执行计划"
            : "刷新模型执行计划";
      openRefreshPlanForm(title);
    };
    window.addEventListener(SW_TOOLBAR_REFRESH_MODEL, onToolbarRefresh);
    return () => window.removeEventListener(SW_TOOLBAR_REFRESH_MODEL, onToolbarRefresh);
  }, [openRefreshPlanForm]);

  const showToast = useCallback((msg: string, kind?: "info" | "success" | "error") => {
    if (kind) {
      setToast(`[${kind}] ${msg}`);
    } else {
      setToast(msg);
    }
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  /** 首次进入：读插件落盘 JSON；若无 Electron 读盘则尝试命令桥 read_part_drawing_status_latest（与插件路径同源）。 */
  const hydrateFromPersistentSources = useCallback(async () => {
    const api = getElectronApi();
    let fromDisk: PartDrawingStatusSnapshot | null = null;
    if (api?.readTextFile != null && api.getPath != null) {
      fromDisk = await readSnapshotFromDisk(api as DiskReadApi);
    }
    if (fromDisk && (fromDisk.parts?.length ?? 0) > 0) {
      setAssemblyPath(fromDisk.assemblyPath ?? "");
      setUpdatedAt(typeof fromDisk.updatedAt === "number" ? fromDisk.updatedAt : null);
      setRows(fromDisk.parts);
      setBridgeHint(
        `已从插件落盘 ${PART_DRAWING_STATUS_RELATIVE_TO_APPDATA} 加载（无界面快照缓存）`,
      );
      return;
    }

    const fromBridge = await readSnapshotFromBridge();
    if (fromBridge && (fromBridge.parts?.length ?? 0) > 0) {
      setAssemblyPath(fromBridge.assemblyPath ?? "");
      setUpdatedAt(typeof fromBridge.updatedAt === "number" ? fromBridge.updatedAt : null);
      setRows(fromBridge.parts);
      setBridgeHint(
        `已通过命令桥 ${BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST} 加载（与 %AppData%\\${PART_DRAWING_STATUS_RELATIVE_TO_APPDATA} 同源）`,
      );
      return;
    }

    if (!isSwBridgeAvailable() && api?.readTextFile == null) {
      setBridgeHint("无法读本地文件且无插件桥，请连接插件后点「刷新模型」");
    } else {
      setBridgeHint(
        "尚无出图状态缓存：请在 SolidWorks 中打开已保存装配体后点「刷新模型」",
      );
    }
  }, []);

  /** drw2dwg 等成功后：直接从插件 JSON 刷新表格（静默）；读不到再走桥或 hydrate */
  const reloadSnapshotFromPluginJson = useCallback(async () => {
    const api = getElectronApi();
    if (api?.readTextFile != null && api.getPath != null) {
      try {
        const p = await resolvePartDrawingStatusLatestJsonPath(api.getPath);
        if (!p) {
          const b = await readSnapshotFromBridge();
          if (b && (b.parts?.length ?? 0) > 0) {
            setAssemblyPath(b.assemblyPath ?? "");
            setUpdatedAt(typeof b.updatedAt === "number" ? b.updatedAt : null);
            setRows(b.parts);
            setBridgeHint(
              `已通过命令桥 ${BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST} 刷新出图状态`,
            );
          } else {
            await hydrateFromPersistentSources();
          }
          return;
        }
        const text = await api.readTextFile(p);
        const parsed = parsePartDrawingSnapshotJson(text);
        if (parsed) {
          setAssemblyPath(parsed.assemblyPath ?? "");
          setUpdatedAt(typeof parsed.updatedAt === "number" ? parsed.updatedAt : null);
          setRows(parsed.parts ?? []);
          setBridgeHint("已从插件 JSON 刷新出图状态");
          return;
        }
      } catch {
        /* noop */
      }
    }

    const b = await readSnapshotFromBridge();
    if (b && (b.parts?.length ?? 0) > 0) {
      setAssemblyPath(b.assemblyPath ?? "");
      setUpdatedAt(typeof b.updatedAt === "number" ? b.updatedAt : null);
      setRows(b.parts);
      setBridgeHint(
        `已通过命令桥 ${BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST} 刷新出图状态`,
      );
      return;
    }

    await hydrateFromPersistentSources();
  }, [hydrateFromPersistentSources]);

  useEffect(() => {
    void hydrateFromPersistentSources();
  }, [hydrateFromPersistentSources]);

  useEffect(() => {
    updatedAtRef.current = updatedAt;
  }, [updatedAt]);

  useEffect(() => {
    const onCache = (): void => {
      void reloadSnapshotFromPluginJson();
    };
    window.addEventListener(SW_PART_DRAWING_STATUS_CACHE_UPDATED, onCache);
    const unsubElectron = getElectronApi()?.onPartDrawingStatusCacheUpdated?.(onCache);

    /** 非 Electron（浏览器 dev）：SW 右键写 JSON 时轮询桥接 updatedAt */
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    if (!isElectron() && isSwBridgeAvailable()) {
      pollTimer = setInterval(() => {
        if (document.hidden) {
          return;
        }
        void (async (): Promise<void> => {
          try {
            const res = await swBridgeRequest({
              action: BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST,
            });
            const ts = res.partDrawingSnapshotUpdatedAt;
            if (typeof ts === "number" && ts !== updatedAtRef.current) {
              void reloadSnapshotFromPluginJson();
            }
          } catch {
            /* 桥未就绪时忽略 */
          }
        })();
      }, 2000);
    }

    return (): void => {
      window.removeEventListener(SW_PART_DRAWING_STATUS_CACHE_UPDATED, onCache);
      unsubElectron?.();
      if (pollTimer) {
        clearInterval(pollTimer);
      }
    };
  }, [reloadSnapshotFromPluginJson]);

  /** drw2dwg 桥接响应带 partDrawingMarkDrawnHints：直接按名称匹配改表格，不读插件 JSON */
  useEffect(() => {
    const onMarkDrawn = (ev: Event): void => {
      const hints = (ev as CustomEvent<string[]>).detail;
      if (!Array.isArray(hints) || hints.length === 0) return;
      setRows((prev) => {
        const next = applyMarkDrawnHintsToRows(prev, hints);
        let changed = false;
        for (let i = 0; i < next.length; i++) {
          if (next[i]!.engineeringDrawing !== prev[i]!.engineeringDrawing) {
            changed = true;
            break;
          }
        }
        if (!changed) return prev;
        return next;
      });
      setUpdatedAt(Date.now());
      setBridgeHint("已按工程图名称匹配将对应行标为已出图（界面直连）");
    };
    window.addEventListener(SW_PART_DRAWING_ROWS_MARK_DRAWN, onMarkDrawn);
    return (): void => window.removeEventListener(SW_PART_DRAWING_ROWS_MARK_DRAWN, onMarkDrawn);
  }, []);

  useEffect(() => {
    setActiveRowIndex(null);
  }, [typeFilter, nameFilter, markedOnlyFilter, rows]);

  const typeCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rows) {
      const t = normalizePartDrawingDisplayType(r.partType ?? "");
      if (t) map.set(t, (map.get(t) ?? 0) + 1);
    }
    return map;
  }, [rows]);

  const typeOptions = useMemo(() => {
    const set = new Set<string>(PART_DRAWING_KNOWN_TYPES);
    for (const r of rows) {
      const t = normalizePartDrawingDisplayType(r.partType ?? "");
      if (t) set.add(t);
    }
    return ["", ...Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }, [rows]);

  const filteredRows = useMemo(() => {
    let list = rows;
    const f = typeFilter.trim();
    if (f) {
      list = list.filter(
        (r) => normalizePartDrawingDisplayType(r.partType ?? "") === f,
      );
    }
    if (markedOnlyFilter) {
      list = list.filter((r) => r.marked === true);
    }
    const nameQ = nameFilter.trim().toLowerCase();
    if (nameQ) {
      list = list.filter((r) => (r.partName ?? "").toLowerCase().includes(nameQ));
    }
    return list;
  }, [rows, typeFilter, markedOnlyFilter, nameFilter]);

  const togglePartMark = useCallback(
    async (r: PartDrawingRow, nextMarked: boolean) => {
      const partName = r.partName?.trim() ?? "";
      if (!partName) return;

      setRows((prev) =>
        prev.map((row) =>
          row.partName === r.partName && (row.partPath ?? "") === (r.partPath ?? "")
            ? { ...row, marked: nextMarked }
            : row,
        ),
      );

      if (!isSwBridgeAvailable()) {
        showToast(nextMarked ? "已标记（仅界面；连接插件后可持久化）" : "已取消标记（仅界面）");
        return;
      }

      try {
        const res = await swBridgeRequest(
          {
            action: BRIDGE_ACTION_SET_PART_DRAWING_MARK,
            partName,
            marked: nextMarked,
            ...(r.partPath?.trim() ? { partPath: r.partPath.trim() } : {}),
            ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
          },
          { userInitiated: true },
        );
        if (!res.success) {
          setRows((prev) =>
            prev.map((row) =>
              row.partName === r.partName && (row.partPath ?? "") === (r.partPath ?? "")
                ? { ...row, marked: !nextMarked }
                : row,
            ),
          );
          showToast(res.message || "标记失败");
          return;
        }
        if (Array.isArray(res.partDrawingRows)) {
          setRows((res.partDrawingRows ?? []).map((item) => normalizePartDrawingRow(item)));
          setUpdatedAt(
            typeof res.partDrawingSnapshotUpdatedAt === "number"
              ? res.partDrawingSnapshotUpdatedAt
              : Date.now(),
          );
        }
        showToast(res.message || (nextMarked ? "已标记" : "已取消标记"));
      } catch (e) {
        setRows((prev) =>
          prev.map((row) =>
            row.partName === r.partName && (row.partPath ?? "") === (r.partPath ?? "")
              ? { ...row, marked: !nextMarked }
              : row,
          ),
        );
        showToast(e instanceof Error ? e.message : String(e));
      }
    },
    [assemblyPath, showToast],
  );

  const handleSlddrwCellClick = useCallback(
    async (r: PartDrawingRow, rowIndex: number) => {
      if (!isSwBridgeAvailable()) {
        showToast("无 SolidWorks 桥。请开插件 8789 或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。");
        return;
      }

      setRowActionBusy(true);
      setActiveRowIndex(rowIndex);
      try {
        if (!r.partPath?.trim()) {
          showToast("无零件路径，请先刷新模型");
          return;
        }

        // 1. 先选中装配体中的零件组件
        const selRes = await swBridgeRequest(
          {
            action: "select_part_drawing_row",
            partName: r.partName,
            partPath: r.partPath.trim(),
            ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
          },
          { userInitiated: true },
        );
        if (!selRes.success) {
          showToast(selRes.message || "选中零件失败");
          return;
        }

        // 2. 再执行右键 newdrw（2001 new_drw_menu）；单张须弹窗（板厚/材质），勿抑制
        const res = await swBridgeRequest(
          {
            action: "execute_command",
            commandName: "new_drw_menu",
            allowSolidWorksDialogs: true,
          },
          { userInitiated: true },
        );
        if (!res.success) {
          showToast(res.message || "newdrw 失败");
          return;
        }
        const read = await swBridgeRequest(
          { action: "read_part_drawing_status_latest" },
          { userInitiated: true },
        );
        if (read.success && Array.isArray(read.partDrawingRows)) {
          setRows((read.partDrawingRows ?? []).map((item) => normalizePartDrawingRow(item)));
          setUpdatedAt(
            typeof read.partDrawingSnapshotUpdatedAt === "number"
              ? read.partDrawingSnapshotUpdatedAt
              : Date.now(),
          );
        }
        showToast(res.message || "newdrw 完成");
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setRowActionBusy(false);
      }
    },
    [assemblyPath, showToast],
  );

  /** 在 SolidWorks 中打开该行对应的 .slddrw 工程图。 */
  const openDrawingInSw = useCallback(
    async (r: PartDrawingRow, rowIndex: number) => {
      if (!isSwBridgeAvailable()) {
        showToast("无 SolidWorks 桥。请开插件 8789 或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。");
        return;
      }
      const drwPath = resolveRowDrawingPath(r);
      if (!drwPath) {
        showToast("无工程图路径（请先有 SLDDRW 并刷新模型）");
        return;
      }
      setRowActionBusy(true);
      setActiveRowIndex(rowIndex);
      try {
        const res = await swBridgeRequest(
          {
            action: BRIDGE_ACTION_OPEN_DOCUMENT,
            documentPath: drwPath,
          },
          { userInitiated: true },
        );
        if (!res.success) {
          showToast(res.message || "打开工程图失败");
          return;
        }
        showToast(res.message || "已打开工程图");
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      } finally {
        setRowActionBusy(false);
      }
    },
    [showToast],
  );

  const selectPartInSw = useCallback(
    async (r: PartDrawingRow, rowIndex: number) => {
      if (!isSwBridgeAvailable()) {
        showToast("无 SolidWorks 桥，无法选中零件。请开插件 8789 或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。");
        return;
      }
      setRowActionBusy(true);
      setActiveRowIndex(rowIndex);
      try {
        const res = await swBridgeRequest(
          {
            action: "select_part_drawing_row",
            partName: r.partName,
            ...(r.partPath?.trim() ? { partPath: r.partPath.trim() } : {}),
            ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
          },
          { userInitiated: true },
        );
        if (!res.success) {
          showToast(res.message || "选中失败");
          return;
        }
        showToast(res.message || "已在装配体中选中该零件");
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        showToast(msg);
      } finally {
        setRowActionBusy(false);
      }
    },
    [assemblyPath, showToast],
  );

  const openAssemblyFolder = useCallback(async () => {
    const asm = assemblyPath.trim();
    if (!asm) {
      showToast("暂无装配体路径，请先点「刷新模型」");
      return;
    }
    const dir = directoryOfAssemblyPath(asm);
    if (!dir) {
      showToast("无法从当前路径解析文件夹");
      return;
    }
    const api = getElectronApi();
    if (isElectron() && api?.openPath) {
      try {
        const err = await api.openPath(dir);
        showToast(err ? `打开失败：${err}` : "已打开装配体所在文件夹");
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    const ok = await copyText(dir);
    showToast(
      ok
        ? "已复制装配体所在文件夹路径到剪贴板，可在资源管理器地址栏粘贴打开"
        : "复制失败，请用 Electron 版打开本页以直接打开文件夹",
    );
  }, [assemblyPath, showToast]);

  const runPackModel = useCallback(async (copySheetAndTubeFolders: boolean) => {
    if (!isSwBridgeAvailable()) {
      showToast(
        "无 SolidWorks 桥：请启动 SolidWorks 并加载插件（本机 HTTP 8789），或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
      );
      return;
    }
    const compressToZip = window.confirm(
      "打包后是否压缩成 zip？\n\n确定 = 在装配体目录生成同名 zip（与打包文件夹并列）\n取消 = 只保留打包文件夹",
    );
    setPackModelPrompt(false);
    setBulkExportKind("pack_model");
    setBridgeHint(
      copySheetAndTubeFolders
        ? compressToZip
          ? "正在打包模型、复制钣金/方管并压缩 zip…"
          : "正在打包模型并复制钣金/方管文件夹…"
        : compressToZip
          ? "正在打包模型并压缩 zip…"
          : "正在打包模型（单一文件夹）…",
    );
    try {
      const res = await swBridgeRequest(
        {
          action: "pack_model",
          copySheetAndTubeFolders,
          compressToZip,
          ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
        },
        { userInitiated: true },
      );
      if (!res.success) {
        const failMsg = res.message || "打包模型失败";
        setBridgeHint(failMsg);
        showToast(failMsg, "error");
        window.alert(`${failMsg}\n详情已写入插件日志。`);
        return;
      }
      const dest = (res.packAndGoDestinationPath ?? "").replace(/[\\/]+$/, "");
      const zipPath = (res.zipPath ?? "").trim();
      const missing = Array.isArray(res.missingOutputFolders)
        ? res.missingOutputFolders.map((n) => String(n ?? "").trim()).filter(Boolean)
        : [];
      setBridgeHint(res.message || "打包完成");
      showToast(res.message || "打包完成", "success");
      if (copySheetAndTubeFolders && missing.length > 0) {
        const names = missing.map((n) => `「${n}」`).join("、");
        window.alert(
          `模型已打包。\n装配体目录下没有${names}文件夹，已跳过复制。\n详情已写入插件日志。`,
        );
      }
      const openTarget = zipPath || dest;
      if (openTarget) {
        const api = getElectronApi();
        if (isElectron() && api?.openPath) {
          try {
            await api.openPath(openTarget);
          } catch {
            /* ignore */
          }
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg, "error");
      window.alert(`${msg}\n详情已写入插件日志。`);
    } finally {
      setBulkExportKind(null);
    }
  }, [assemblyPath, showToast]);

  /** 清除出图状态：插件侧删除最新快照 JSON 与当前装配体持久化项目、清空绑定装配体；之后在 SolidWorks 复制工程图（copyfile）不再把 DWG 额外复制到订单文件夹。 */
  const clearDrawingStatus = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast(
        "无 SolidWorks 桥：请启动 SolidWorks 并加载插件（本机 HTTP 8789），或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
      );
      return;
    }
    const asm = assemblyPath.trim();
    const name = asm ? baseNameOfAssemblyPath(asm) : "";
    const ok = window.confirm(
      name
        ? `确定清除装配体「${name}」的出图状态？\n将清空零件列表与已标记、解除装配体绑定；之后复制工程图（copyfile）不再把 DWG 额外复制到订单文件夹。`
        : "确定清除当前出图状态？\n将清空零件列表并解除装配体绑定；之后复制工程图（copyfile）不再把 DWG 额外复制到订单文件夹。",
    );
    if (!ok) return;
    try {
      const res = await swBridgeRequest(
        { action: BRIDGE_ACTION_CLEAR_PART_DRAWING_STATUS },
        { userInitiated: true },
      );
      if (!res.success) {
        setBridgeHint(res.message || "清除出图状态失败");
        showToast(res.message || "清除出图状态失败", "error");
        return;
      }
      setRows([]);
      setAssemblyPath("");
      setUpdatedAt(null);
      setTypeFilter("");
      setNameFilter("");
      setBridgeHint(res.message || "已清除出图状态");
      showToast(res.message || "已清除出图状态", "success");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg, "error");
    }
  }, [assemblyPath, showToast]);

  const refreshFromSw = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast(
        "无 SolidWorks 桥：请启动 SolidWorks 并加载插件（本机 HTTP 8789），或运行 npm run dev:api / dev:web+sw，或设置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
      );
      return;
    }
    const planForm = openRefreshPlanForm("刷新模型执行计划", { expectNewSession: true });
    setLoading(true);
    setBridgeHint("正在通过插件刷新 BOM 与流程…");
    let succeeded = false;
    try {
      // 不传页面缓存的 assemblyPath：以 SW 当前活动装配体为准，避免上次子装配体结果把上一级总装拽回去
      const res = await swBridgeRequest(
        { action: "refresh_model_and_workflow" },
        { userInitiated: true },
      );
      if (!res.success) {
        setBridgeHint(res.message || "刷新失败");
        showToast(res.message || "刷新失败");
        return;
      }
      setBridgeHint(res.message || "已刷新");
      const snap: PartDrawingStatusSnapshot = {
        assemblyPath: res.assemblyPath ?? "",
        updatedAt: Date.now(),
        parts: (res.partDrawingRows ?? []).map((item) => normalizePartDrawingRow(item)),
      };
      setAssemblyPath(snap.assemblyPath);
      setUpdatedAt(snap.updatedAt);
      setRows(snap.parts);
      showToast(res.message || "已同步");
      succeeded = true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg);
    } finally {
      if (succeeded) {
        planForm.close();
        if (activeRefreshPlanRef.current === planForm) {
          activeRefreshPlanRef.current = null;
        }
      }
      setLoading(false);
    }
  }, [showToast, openRefreshPlanForm]);

  const runExportAssemblyRecords = useCallback(async () => {
    const api = getElectronApi();
    let excelPath: string | null = null;
    if (api?.saveFile) {
      excelPath = await api.saveFile({
        title: "导出装配体刷新记录 Excel",
        defaultPath: `E:\\my_data\\${buildDefaultAssemblyRefreshExportFileName()}`,
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
        defaultFilename: buildDefaultAssemblyRefreshExportFileName(),
      });
    }

    if (!excelPath) {
      if (!isElectron()) {
        if (!isSwBridgeAvailable()) {
          showToast("请连接 SolidWorks 插件或使用 Electron 桌面版导出");
          return;
        }
        excelPath = `E:\\my_data\\${buildDefaultAssemblyRefreshExportFileName()}`;
      } else {
        return;
      }
    }

    setExportingAssemblyRecords(true);
    try {
      const res = await exportAssemblyRefreshRecordsExcel({ excelPath, limit: 5000 });
      showToast(res.message || (res.success ? "已导出" : "导出失败"));
      if (res.success && res.excelPath && api?.showItemInFolder) {
        await api.showItemInFolder(res.excelPath);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setExportingAssemblyRecords(false);
    }
  }, [showToast]);

  /** 在 SolidWorks 当前装配体上执行已注册命令，并刷新本页出图状态表（与工具栏键名一致）。 */
  const runBulkAsmRegisteredCommand = useCallback(
    async (commandName: string, kind: "step" | "asm_pipe_step" | "expand" | "newdrw" | "drw" | "fix_bends", busyHint: string) => {
      if (!isSwBridgeAvailable()) {
        showToast(
          "无 SolidWorks 桥：请启动 SolidWorks 并加载插件，或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
        );
        return;
      }
      if (kind === "newdrw" || kind === "drw") {
        const title =
          kind === "newdrw" ? "钣金批量 newdrw 执行计划" : "导出全部钣金工程图执行计划";
        openRefreshPlanForm(title, { expectNewSession: true });
      }
      setBulkExportKind(kind);
      setBridgeHint(busyHint);
      try {
        const exec = await executeSolidWorksRegisteredCommand(commandName, {
          userInitiated: true,
          useAssemblyDwgOutput: true,
          ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
        });
        if (!exec.success) {
          setBridgeHint(exec.message || "命令失败");
          showToast(exec.message || "命令失败");
          return;
        }
        if (kind === "step") {
          setBridgeHint(exec.message || "完成");
          showToast(exec.message || "完成");
          return;
        }
        if (kind === "newdrw" || kind === "drw") {
          // 进度弹窗保留供查看每件/方法耗时，仅读落盘刷新表格，避免再跑一遍刷新模型
          const doneHint =
            kind === "newdrw"
              ? exec.message || "批量 newdrw 完成"
              : exec.message || "钣金工程图导出完成";
          setBridgeHint(doneHint);
          showToast(doneHint);
          await reloadSnapshotFromPluginJson();
          return;
        }
        const refresh = await swBridgeRequest(
          { action: "refresh_part_drawing_status" },
          { userInitiated: true },
        );
        if (refresh.success && Array.isArray(refresh.partDrawingRows)) {
          setAssemblyPath(refresh.assemblyPath ?? "");
          setUpdatedAt(
            typeof refresh.partDrawingSnapshotUpdatedAt === "number"
              ? refresh.partDrawingSnapshotUpdatedAt
              : Date.now(),
          );
          setRows((refresh.partDrawingRows ?? []).map((item) => normalizePartDrawingRow(item)));
          setBridgeHint(refresh.message || exec.message || "完成");
          showToast(refresh.message || exec.message || "完成");
        } else {
          setBridgeHint(refresh.message || exec.message || "命令已执行，但刷新出图状态失败");
          showToast(refresh.message || exec.message || "命令已执行");
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setBridgeHint(msg);
        showToast(msg);
      } finally {
        setBulkExportKind(null);
      }
    },
    [showToast, assemblyPath, reloadSnapshotFromPluginJson, openRefreshPlanForm],
  );

  /** 与 SolidWorks 菜单「装配体批量检查展开」(asm2check) 同源：执行后只读落盘 JSON 刷新表格，避免再跑一遍刷新。 */
  const runAsm2Check = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast(
        "无 SolidWorks 桥：请启动 SolidWorks 并加载插件，或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
      );
      return;
    }
    setBulkExportKind("kcheck");
    setBridgeHint("正在批量检查展开（K 因子）…");
    try {
      const exec = await executeSolidWorksRegisteredCommand("asm2check", {
        userInitiated: true,
        ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
      });
      if (!exec.success) {
        setBridgeHint(exec.message || "asm2check 失败");
        showToast(exec.message || "asm2check 失败");
        return;
      }
      const read: SwCommandBridgeResult = await swBridgeRequest(
        { action: BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST },
        { userInitiated: true },
      );
      if (!read.success || !Array.isArray(read.partDrawingRows)) {
        setBridgeHint(read.message || "检查已完成，但读取出图状态缓存失败");
        showToast(read.message || "读取出图状态失败");
        return;
      }
      setAssemblyPath(read.assemblyPath ?? "");
      setUpdatedAt(
        typeof read.partDrawingSnapshotUpdatedAt === "number"
          ? read.partDrawingSnapshotUpdatedAt
          : Date.now(),
      );
      const normRows = (read.partDrawingRows ?? []).map((item) => normalizePartDrawingRow(item));
      setRows(normRows);
      const errCount = normRows.filter((r) => (r.checkError ?? "").trim()).length;
      const tail =
        errCount > 0
          ? `；其中 ${errCount} 行存在检查错误（点击「有错误」查看详情）`
          : "；未发现检查错误";
      setBridgeHint((exec.message ?? "asm2check 已完成") + tail);
      showToast(`批量检查完成${tail}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg);
    } finally {
      setBulkExportKind(null);
    }
  }, [showToast, assemblyPath]);

  /** 与 SolidWorks 菜单「导出BOM（方管/钣金工程图/钣金下料）」一致：仅写 Excel，不刷新出图状态表。 */
  const runBomExportCommand = useCallback(
    async (
      commandName: string,
      kind:
        | "bom_tube"
        | "bom_machining"
        | "bom_sheet"
        | "bom_sheet_blank"
        | "bom_sheet_quote"
        | "bom_paint"
        | "bom_part"
        | "bom_material_prep",
      busyHint: string,
    ) => {
      if (!isSwBridgeAvailable()) {
        showToast(
          "无 SolidWorks 桥：请启动 SolidWorks 并加载插件，或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
        );
        return;
      }
      setBulkExportKind(kind);
      setBridgeHint(busyHint);
      try {
        const exec = await executeSolidWorksRegisteredCommand(commandName, { userInitiated: true });
        if (!exec.success) {
          setBridgeHint(exec.message || "命令失败");
          showToast(exec.message || "命令失败");
          return;
        }
        setBridgeHint(exec.message || "BOM 已导出");
        showToast(exec.message || "BOM 已导出");
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setBridgeHint(msg);
        showToast(msg);
      } finally {
        setBulkExportKind(null);
      }
    },
    [showToast],
  );

  /** 合并「导出BOM（方管）」+「一键导出管件STEP」：先导出方管 BOM，再导出管件 STEP（导出前插件会清空方管文件夹旧图）。 */
  const runBomTubeAndStepExport = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast(
        "无 SolidWorks 桥：请启动 SolidWorks 并加载插件，或配置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
      );
      return;
    }
    setBulkExportKind("bom_tube_step");
    try {
      // 1. 导出方管 BOM
      setBridgeHint("正在导出 BOM（方管）…");
      const bomResult = await executeSolidWorksRegisteredCommand("export_bom_tube", {
        userInitiated: true,
      });
      if (!bomResult.success) {
        setBridgeHint(bomResult.message || "方管 BOM 导出失败");
        showToast(bomResult.message || "方管 BOM 导出失败");
        return;
      }
      // 2. 导出管件 STEP（插件会先清空方管文件夹旧 STEP）
      setBridgeHint("BOM 已导出，正在导出管件 STEP…");
      const stepResult = await executeSolidWorksRegisteredCommand(
        "export_step_square_tube",
        {
          userInitiated: true,
          useAssemblyDwgOutput: true,
          ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
        },
      );
      if (!stepResult.success) {
        setBridgeHint(`BOM 已导出；STEP 导出失败：${stepResult.message || "未知错误"}`);
        showToast(`BOM 已导出；STEP 导出失败：${stepResult.message || "未知错误"}`);
        return;
      }
      const msg = stepResult.message || "方管 BOM + STEP 导出完成";
      setBridgeHint(msg);
      showToast(msg);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg);
    } finally {
      setBulkExportKind(null);
    }
  }, [showToast, assemblyPath]);

  /** 调用 CAD 插件 mergedwg：合并装配体侧「钣金」目录下全部 DWG 为单个 DWG。 */
  const runMergeSheetMetalDwg = useCallback(async () => {
    if (!isCadBridgeAvailable()) {
      showToast(
        "无 CAD 桥：请启动 AutoCAD 并加载 cad_plugin（监听 8792），或设置 VITE_CAD_BRIDGE_URL / VITE_CHAT_API_URL。",
      );
      return;
    }
    const asm = assemblyPath.trim();
    if (!asm) {
      showToast("暂无装配体路径，请先点「刷新模型」");
      return;
    }
    const asmDir = directoryOfAssemblyPath(asm);
    if (!asmDir) {
      showToast("无法从当前路径解析装配体文件夹");
      return;
    }
    const asmBase = baseNameOfAssemblyPath(asm) || "装配体";
    const sheetRoot = `${asmDir}\\钣金`;
    const mergedDwgPath = `${asmDir}\\钣金\\${asmBase}_合并.dwg`;
    setBulkExportKind("merge_dwg");
    setBridgeHint(`正在合并钣金工程图（${sheetRoot}）…`);
    try {
      const res = await cadBridgeRequest(
        {
          action: "execute_command",
          commandName: "mergedwg",
          folderPath: sheetRoot,
          outputPath: mergedDwgPath,
          keepOpen: true,
        },
        { userInitiated: true },
      );
      if (!res.success) {
        setBridgeHint(res.message || "合并失败");
        showToast(res.message || "合并失败");
        return;
      }
      setBridgeHint(`钣金工程图已合并：${mergedDwgPath}`);
      showToast(`已合并至 ${asmBase}_合并.dwg`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg);
    } finally {
      setBulkExportKind(null);
    }
  }, [assemblyPath, showToast]);

  const exportRollerBom = useCallback(async () => {
    const api = getElectronApi();
    if (!isElectron() || !api) {
      showToast("请在 Electron 桌面版中使用导出功能");
      return;
    }
    if (rows.length === 0) {
      showToast("请先刷新模型并加载零件列表");
      return;
    }
    const matches = rows.filter((r) => {
      const isWaiGou = normalizePartDrawingDisplayType(r.partType ?? "") === "外购件";
      const hasRoller = normalizePartNameLoose(r.partName)
        .toLowerCase()
        .includes(normalizePartNameLoose("滚筒08b").toLowerCase());
      return isWaiGou && hasRoller;
    });
    if (matches.length === 0) {
      showToast("当前列表中没有「外购件」且名称包含「滚筒08b」的零件");
      return;
    }

    const baseName = baseNameOfAssemblyPath(assemblyPath) || "assembly";
    const defaultDir = directoryOfAssemblyPath(assemblyPath).trim() || "E:\\my_data";
    const defaultFilename = `${baseName}_滚筒BOM.xlsx`;
    const excelPath = await api.saveFile({
      title: "导出滚筒 BOM",
      defaultPath: `${defaultDir}\\${defaultFilename}`,
      filters: [{ name: "Excel", extensions: ["xlsx"] }],
      defaultFilename,
    });
    if (!excelPath) return;

    setBulkExportKind("roller_bom");
    setBridgeHint("正在导出滚筒 BOM…");
    try {
      const res = await api.exportRollerBom({ excelPath, rows: matches });
      setBridgeHint(res.message || "导出完成");
      showToast(res.message || "导出完成");
      if (res.success && res.excelPath && api.showItemInFolder) {
        await api.showItemInFolder(res.excelPath);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg);
    } finally {
      setBulkExportKind(null);
    }
  }, [rows, assemblyPath, showToast]);

  const updatedLabel =
    updatedAt != null
      ? new Date(updatedAt).toLocaleString("zh-CN", { hour12: false })
      : "—";

  const taskRunning = loading || bulkExportKind !== null;

  const requestInterrupt = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法发送中断请求");
      return;
    }
    try {
      const res = await swBridgeRequest({ action: "cancel_current_command" }, { userInitiated: true });
      setBridgeHint(res.message || "已请求中断当前任务");
      showToast(res.message || "已请求中断当前任务");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setBridgeHint(msg);
      showToast(msg);
    }
  }, [showToast]);

  /** 「批量入库 / 出库」预览：按当前筛选（可选仅标记）把所有行按各自数量入/出库。 */
  const prepareBulkChange = useCallback(
    (direction: "inbound" | "outbound") => {
      const scope = changeScopeMarkedOnly
        ? rows.filter((r) => r.marked === true)
        : filteredRows;
      const valid: { partName: string; partType: string; quantity: number }[] = [];
      const skipped: { partName: string; reason: string }[] = [];
      for (const r of scope) {
        const partName = (r.partName ?? "").trim();
        if (!partName) {
          skipped.push({ partName: "（空）", reason: "零件名称为空" });
          continue;
        }
        const qNum = Number(String(r.quantity ?? "").trim());
        if (!Number.isFinite(qNum) || qNum <= 0) {
          skipped.push({ partName, reason: `数量「${r.quantity}」非正整数` });
          continue;
        }
        valid.push({
          partName,
          partType: normalizePartDrawingDisplayType(r.partType ?? "") || "其他",
          quantity: Math.floor(qNum),
        });
      }
      setChangePreview({ direction, rows: valid, skipped });
    },
    [filteredRows, rows, changeScopeMarkedOnly],
  );

  const confirmBulkChange = useCallback(async () => {
    if (!changePreview || changePreview.rows.length === 0) {
      setChangePreview(null);
      return;
    }
    setChangeBusy(true);
    try {
      const note = assemblyPath.trim()
        ? `来自装配体：${baseNameOfAssemblyPath(assemblyPath) || assemblyPath}`
        : "来自零件出图状态页";
      const deltaMul = changePreview.direction === "inbound" ? 1 : -1;
      const res = await adjustPartInventoryItems(
        changePreview.rows.map((r) => ({
          partName: r.partName,
          partType: r.partType,
          delta: r.quantity * deltaMul,
          note,
        })),
      );
      if (!res.success) {
        showToast(res.message || (changePreview.direction === "inbound" ? "入库失败" : "出库失败"), "error");
        return;
      }
      showToast(
        changePreview.direction === "inbound"
          ? `已批量入库 ${changePreview.rows.length} 项；受影响条目 ${res.affected}`
          : `已批量出库 ${changePreview.rows.length} 项；受影响条目 ${res.affected}`,
        "success",
      );
      // 通知「零件库存」页刷新（如已打开）
      window.dispatchEvent(new CustomEvent(PART_INVENTORY_CHANGED_EVENT));
      setChangePreview(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(msg, "error");
    } finally {
      setChangeBusy(false);
    }
  }, [changePreview, showToast, assemblyPath]);

  /** 在「零件库存」页打开单行入库对话框（带预填值）。不修改本表的 quantity。 */
  const openSingleInboundDialog = useCallback(
    (r: PartDrawingRow) => {
      const partName = (r.partName ?? "").trim();
      if (!partName) {
        showToast("零件名称为空，无法入库", "error");
        return;
      }
      const qNum = Number(String(r.quantity ?? "").trim());
      const q = Number.isFinite(qNum) && qNum > 0 ? Math.floor(qNum) : 1;
      const note = assemblyPath.trim()
        ? `来自装配体：${baseNameOfAssemblyPath(assemblyPath) || assemblyPath}`
        : "来自零件出图状态页";
      window.dispatchEvent(
        new CustomEvent(PART_INVENTORY_OPEN_INBOUND_EVENT, {
          detail: {
            defaultPartType: normalizePartDrawingDisplayType(r.partType ?? "") || "",
            defaultPartName: partName,
            defaultQuantity: q,
            note,
          },
        }),
      );
      showToast("已切换到「零件库存」页并预填该零件", "info");
    },
    [showToast, assemblyPath],
  );

  /** 单行出库：在本行右侧打开数量确认弹窗（数量默认 1，可改）。 */
  const openSingleOutboundDialog = useCallback(
    (r: PartDrawingRow) => {
      const partName = (r.partName ?? "").trim();
      if (!partName) {
        showToast("零件名称为空，无法出库", "error");
        return;
      }
      setSingleOutbound({
        partName,
        partType: normalizePartDrawingDisplayType(r.partType ?? "") || "其他",
        quantity: "1",
      });
    },
    [showToast],
  );

  const confirmSingleOutbound = useCallback(async () => {
    if (!singleOutbound) return;
    const q = Math.floor(Number(singleOutbound.quantity) || 0);
    if (q <= 0) {
      showToast("出库数量必须 > 0", "error");
      return;
    }
    const note = assemblyPath.trim()
      ? `来自装配体：${baseNameOfAssemblyPath(assemblyPath) || assemblyPath}`
      : "来自零件出图状态页";
    try {
      const res = await adjustPartInventoryItems([
        {
          partName: singleOutbound.partName,
          partType: singleOutbound.partType,
          delta: -q,
          note,
        },
      ]);
      if (!res.success) {
        showToast(res.message || "出库失败", "error");
        return;
      }
      showToast(`已出库 ${q} 个（${singleOutbound.partName}）`, "success");
      window.dispatchEvent(new CustomEvent(PART_INVENTORY_CHANGED_EVENT));
      setSingleOutbound(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(msg, "error");
    }
  }, [singleOutbound, showToast, assemblyPath]);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>零件出图状态</div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            与插件同源：从装配体 BOM
            采集 SLDDRW / DWG 与展开状态。「SLDDRW」列检查零件同目录是否存在同名 <code>.slddrw</code>；「DWG」列扫描装配体文件夹下「钣金\工程图|CNC|焊接」或「机加」等目录（不认零件目录下的
            DWG）。本页一键导出时展开与工程图 DWG 落在装配体侧「钣金\…」；在 SolidWorks
            工具栏单独执行 exportdwg / drw2dwg 时仍可能落在各零件目录，但本页状态不以零件侧为准。BOM 类别为「管件」的零件按装配体侧「方管」目录下
            STEP 是否生成判断已出图（需手动点「一键导出管件 STEP」或插件「导出STEP（方管）」）；「机加件」按装配体侧「钣金\CNC」或「机加」目录下
            DWG 判断。点击表格行可在装配体中选中零件。「刷新模型」会同步 AppData 下的流程
            XML（钣金/管件/机加进度）。每次首次「刷新模型」会记录装配体路径与时间到数据库，可通过「装配体记录查看」导出 Excel。「批量检查展开」与插件 asm2check
            同源，K 因子等问题标红对应行并在「错误」列显示「有错误」（点击查看详情）。钣金批量 newdrw
            遇板厚对不上时不中止，继续出图，并在「错误」列以蓝底显示「板厚对不上」。「批量修正折弯K」与插件 asm2fix_bends（1046）一致，按 body
            板厚写回各钣金件默认与折弯；「导出全部钣金工程图」仅将 BOM 钣金件同名 SLDDRW 转 DWG（不含展开下料，也不再前置修正折弯K）。「导出BOM（方管/机加/钣金工程图/钣金下料/钣金报价/喷漆）」与插件命令 1021/1061/1022/1044/1078/1045 一致；「导出钣金报价BOM」仅含生产记录前 11 列（日期/零件名/长宽厚/材质/重量/单价/原材费用/数量/总价），输出装配体侧「钣金\装配体名_钣金报价.xlsx」；「导出零件BOM」与喷漆 BOM 逐项对应（喷漆装配体不展开子件，1063），尺寸为包围盒，机加件与外购件默认纳入；「导出备料BOM」使用同一清单并追加手动备料数量列。
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={markedOnlyFilter}
              onChange={(e) => setMarkedOnlyFilter(e.target.checked)}
            />
            仅看标记
          </label>
          <button type="button" className="primary" disabled={loading} onClick={() => void refreshFromSw()}>
            {loading ? "刷新中…" : "刷新模型"}
          </button>
          {taskRunning ? (
            <button
              type="button"
              className="interrupt"
              title="中断当前 SolidWorks 批量任务（与 SolidWorks 内按 Esc 相同）"
              onClick={() => void requestInterrupt()}
            >
              中断
            </button>
          ) : null}
          <button
            type="button"
            disabled={loading || exportingAssemblyRecords}
            title="导出曾执行过「刷新模型」的装配体清单（每个装配体仅记录首次，含缩略图）"
            onClick={() => void runExportAssemblyRecords()}
          >
            {exportingAssemblyRecords ? "导出中…" : "装配体记录查看"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；先导出方管 BOM 到 Excel，再清空方管文件夹旧图后逐件导出 STEP，并生成 #BatchImportNestPart 导入 BOM（数量在 C 列）"
            onClick={() => void runBomTubeAndStepExport()}
          >
            {bulkExportKind === "bom_tube_step" ? "方管 BOM+STEP…" : "导出方管 BOM+STEP"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出管件装配体STEP」一致：隐藏非管件零件后将整个装配体导出为单个 STEP，输出在装配体侧「方管」目录"
            onClick={() =>
              void runBulkAsmRegisteredCommand(
                "export_pipe_assembly_step",
                "asm_pipe_step",
                "正在导出管件装配体 STEP…",
              )
            }
          >
            {bulkExportKind === "asm_pipe_step" ? "管件装配 STEP…" : "导出管件装配体STEP"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出展开」asm2export 一致：按 BOM 批量导出钣金展开"
            onClick={() =>
              void runBulkAsmRegisteredCommand("asm2export", "expand", "正在一键导出全部展开…")
            }
          >
            {bulkExportKind === "expand" ? "全部展开…" : "一键导出全部展开"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「装配体批量检查展开」asm2check 一致：刷新 BOM 并标红有 K 因子等检查错误的行"
            onClick={() => void runAsm2Check()}
          >
            {bulkExportKind === "kcheck" ? "检查展开…" : "批量检查展开"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「装配体批量修正折弯K」asm2fix_bends（1046）一致：按 body 板厚修正钣金默认与各折弯，写回各零件"
            onClick={() =>
              void runBulkAsmRegisteredCommand(
                "asm2fix_bends",
                "fix_bends",
                "正在批量修正折弯K…",
              )
            }
          >
            {bulkExportKind === "fix_bends" ? "修正折弯K…" : "批量修正折弯K"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「装配体批量新建工程图」asm2newdrw（1067）一致：对 BOM 中每个钣金件（含已有 SLDDRW）打开零件并执行 newdrw"
            onClick={() =>
              void runBulkAsmRegisteredCommand(
                "asm2newdrw",
                "newdrw",
                "正在批量新建工程图（钣金 newdrw）…",
              )
            }
          >
            {bulkExportKind === "newdrw" ? "批量 newdrw…" : "钣金批量 newdrw"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出全部钣金工程图」一致：仅 BOM 钣金件打开同名 SLDDRW 转 DWG，输出落在装配体侧钣金目录（不含展开下料）"
            onClick={() =>
              void runBulkAsmRegisteredCommand(
                "part_drawing_bulk_drw2dwg",
                "drw",
                "正在导出全部钣金工程图…",
              )
            }
          >
            {bulkExportKind === "drw" ? "钣金工程图…" : "导出全部钣金工程图"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出BOM（机加）」一致：仅导出机加件 BOM 到 Excel，文件名为「装配体名_机加.xlsx」"
            onClick={() =>
              void runBomExportCommand(
                "export_bom_machining",
                "bom_machining",
                "正在导出 BOM（机加）…",
              )
            }
          >
            {bulkExportKind === "bom_machining" ? "机加 BOM…" : "导出BOM（机加）"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出BOM（钣金工程图）」一致：一行/零件，文件名为「装配体名_工程图.xlsx」"
            onClick={() =>
              void runBomExportCommand(
                "export_bom_sheet_drawing",
                "bom_sheet",
                "正在导出 BOM（钣金工程图）…",
              )
            }
          >
            {bulkExportKind === "bom_sheet" ? "钣金工程图 BOM…" : "导出BOM（钣金工程图）"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出BOM（钣金下料）」一致：仅钣金件，一行/实体（多实体拆行），文件名为「装配体名_下料.xlsx」"
            onClick={() =>
              void runBomExportCommand(
                "export_bom_sheet_blanking",
                "bom_sheet_blank",
                "正在导出 BOM（钣金下料）…",
              )
            }
          >
            {bulkExportKind === "bom_sheet_blank" ? "钣金下料 BOM…" : "导出BOM（钣金下料）"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出BOM（钣金报价）」一致：列对齐生产记录（日期/零件名/长宽厚/材质/重量/单价/原材费用/数量/总价），输出「钣金\\装配体名_钣金报价.xlsx」"
            onClick={() =>
              void runBomExportCommand(
                "export_bom_sheet_quote",
                "bom_sheet_quote",
                "正在导出 BOM（钣金报价）…",
              )
            }
          >
            {bulkExportKind === "bom_sheet_quote" ? "钣金报价 BOM…" : "导出钣金报价BOM"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出喷漆bom」一致：钣金非不锈钢默认纳入，装配体需标注且不展开子项，输出「钣金\\装配体名_喷漆.xlsx」"
            onClick={() =>
              void runBomExportCommand(
                "export_bom_assembly_hierarchical",
                "bom_paint",
                "正在导出喷漆 BOM…",
              )
            }
          >
            {bulkExportKind === "bom_paint" ? "喷漆 BOM…" : "导出喷漆bom"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="需在 SolidWorks 中打开已保存的装配体；与插件「导出零件BOM（喷漆单位）」一致：逐项对应喷漆 BOM，尺寸为实体包围盒，钣金件（含不锈钢）、机加件与外购件默认纳入，输出「钣金\\装配体名_零件BOM.xlsx」"
            onClick={() =>
              void runBomExportCommand(
                "export_bom_paint_unit_parts",
                "bom_part",
                "正在导出零件 BOM…",
              )
            }
          >
            {bulkExportKind === "bom_part" ? "零件 BOM…" : "导出零件BOM"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="复用零件 BOM 的收集、整机分段和缩略图，在每个明细工作表末尾追加手动备料清单中的「备料数量」，输出「钣金\\装配体名_备料BOM.xlsx」"
            onClick={() =>
              void runBomExportCommand(
                "export_material_prep_bom",
                "bom_material_prep",
                "正在导出备料 BOM…",
              )
            }
          >
            {bulkExportKind === "bom_material_prep" ? "备料 BOM…" : "导出备料BOM"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isCadBridgeAvailable() || !assemblyPath.trim()}
            title="调用 CAD 插件 mergedwg：合并装配体侧「钣金」目录下全部 DWG 为单个合并 DWG（输出至钣金目录下「装配体名_合并.dwg」）。需先启动 AutoCAD 并加载 cad_plugin。"
            onClick={() => void runMergeSheetMetalDwg()}
          >
            {bulkExportKind === "merge_dwg" ? "合并钣金DWG…" : "合并钣金工程图"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isElectron()}
            title="仅导出当前列表中「类别=外购件」且零件名称包含「滚筒08b」的零件到 Excel"
            onClick={() => void exportRollerBom()}
          >
            {bulkExportKind === "roller_bom" ? "滚筒 BOM…" : "导出滚筒BOM"}
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null || !isSwBridgeAvailable()}
            title="在当前装配体所在目录创建同名子文件夹，单一文件夹模式 Pack and Go；弹窗可选是否复制钣金/方管，以及是否压缩成 zip"
            onClick={() => setPackModelPrompt(true)}
          >
            {bulkExportKind === "pack_model" ? "打包中…" : "打包模型"}
          </button>
          <button
            type="button"
            onClick={() => void openAssemblyFolder()}
            disabled={loading || !assemblyPath.trim()}
            title={assemblyPath.trim() ? directoryOfAssemblyPath(assemblyPath.trim()) : undefined}
            style={{ fontSize: 12, padding: "4px 10px" }}
          >
            打开文件夹
          </button>
          <button
            type="button"
            disabled={loading || bulkExportKind !== null}
            title="清空零件列表与已标记、解除装配体绑定；之后在 SolidWorks 中复制工程图（copyfile）不再把 DWG 额外复制到订单（装配体）文件夹"
            onClick={() => void clearDrawingStatus()}
            style={{ fontSize: 12, padding: "4px 10px", color: "#a40000" }}
          >
            清除出图状态
          </button>
          <label
            className="toolbar-muted"
            style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}
            title="勾选后「批量入库/出库」仅作用于已标记的零件"
          >
            <input
              type="checkbox"
              checked={changeScopeMarkedOnly}
              onChange={(e) => setChangeScopeMarkedOnly(e.target.checked)}
            />
            仅标记行
          </label>
          <button
            type="button"
            className="primary"
            disabled={rows.length === 0 || loading}
            onClick={() => prepareBulkChange("inbound")}
            title="按当前筛选（可勾选「仅标记行」）把所有行按各自数量入库；已存在则累加"
          >
            增加库存（批量入库）
          </button>
          <button
            type="button"
            disabled={rows.length === 0 || loading}
            onClick={() => prepareBulkChange("outbound")}
            title="按当前筛选（可勾选「仅标记行」）把所有行按各自数量出库；扣到 0 为止"
          >
            减少库存（批量出库）
          </button>
        </div>
      </header>

      <section className="detail-panel" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <div className="asm-toolbar" style={{ flexShrink: 0, gap: 12, flexWrap: "wrap" }}>
          <span className="toolbar-muted">
            装配体：<strong>{assemblyPath ? assemblyPath : "—"}</strong>
          </span>
          <span className="toolbar-muted">更新时间：{updatedLabel}</span>
          <span className="toolbar-muted">{bridgeHint}</span>
          {rows.length > 0 ? (
            <input
              type="text"
              className="form-input"
              placeholder="搜索零件名称…"
              value={nameFilter}
              onChange={(e) => setNameFilter(e.target.value)}
              title="按零件名称模糊筛选（不区分大小写）"
              style={{ minWidth: 180, maxWidth: 280, padding: "4px 8px" }}
            />
          ) : null}
          {rows.length > 0 ? (
            <span className="toolbar-muted" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span
                onClick={() => setTypeFilter("")}
                style={{
                  cursor: "pointer",
                  padding: "2px 8px",
                  borderRadius: 4,
                  background: typeFilter === "" ? "#e8f3ff" : "#f0f1f3",
                  border: typeFilter === "" ? "1px solid #1664ff" : "1px solid transparent",
                  color: typeFilter === "" ? "#1664ff" : "#333",
                  fontWeight: typeFilter === "" ? 600 : 400,
                  fontSize: 12,
                  userSelect: "none",
                }}
                title={typeFilter === "" ? "当前显示全部" : "点击查看全部"}
              >
                全部 {rows.length}
                {filteredRows.length !== rows.length ? ` · 显示 ${filteredRows.length}` : ""}
              </span>
              {typeOptions.filter(Boolean).map((opt) => {
                const count = typeCountMap.get(opt) ?? 0;
                const isActive = typeFilter === opt;
                return (
                  <span
                    key={opt}
                    onClick={() => setTypeFilter(isActive ? "" : opt)}
                    style={{
                      cursor: "pointer",
                      padding: "2px 8px",
                      borderRadius: 4,
                      background: isActive ? "#e8f3ff" : "#f0f1f3",
                      border: isActive ? "1px solid #1664ff" : "1px solid transparent",
                      color: isActive ? "#1664ff" : "#333",
                      fontWeight: isActive ? 600 : 400,
                      fontSize: 12,
                      userSelect: "none",
                    }}
                    title={isActive ? "点击取消筛选" : `点击筛选${opt}`}
                  >
                    {opt} {count}
                  </span>
                );
              })}
            </span>
          ) : null}
        </div>
        {!isSwBridgeAvailable() ? (
          <p className="toolbar-muted" style={{ padding: "12px 16px" }}>
            当前无法连接插件：请启动 SolidWorks 与插件（监听{" "}
            <code>127.0.0.1:8789</code>），并运行 <code>npm run dev:api</code> 或{" "}
            <code>npm run dev:web+sw</code>（经 8787 转发）。生产环境可设置{" "}
            <code>VITE_SW_BRIDGE_URL</code> 或 <code>VITE_CHAT_API_URL</code>。
          </p>
        ) : !isElectron() ? (
          <p className="toolbar-muted" style={{ padding: "12px 16px" }}>
            已通过本机 HTTP 代理连接 SolidWorks 插件。进入本页时会尝试从插件落盘 JSON（Electron 可读
            %AppData%\{PART_DRAWING_STATUS_RELATIVE_TO_APPDATA}
            ）或命令桥{" "}
            <code>action: &quot;{BRIDGE_ACTION_READ_PART_DRAWING_STATUS_LATEST}&quot;</code>
            加载；出图类命令成功后会自动刷新表格。「刷新模型」走{" "}
            <code>refresh_model_and_workflow</code>。
          </p>
        ) : null}
        <div className="detail-scroll" style={{ flex: 1, minHeight: 0 }}>
          <div style={{ overflow: "auto", borderRadius: 8, border: "1px solid #e5e6eb" }}>
            <table className="part-status-table">
              <thead>
                <tr>
                  <th style={{ width: 44 }} title="点击星标标记/取消标记">标记</th>
                  <th>零件名称</th>
                  <th>零件类型</th>
                  <th>展开尺寸</th>
                  <th title="点击执行 newdrw（已有 SLDDRW 时打开并更新工程图）">SLDDRW</th>
                  <th title="扫描装配体侧「钣金\…」下是否已有同名 DWG（不认零件目录）">DWG</th>
                  <th>展开</th>
                  <th>数量</th>
                  <th>错误</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="toolbar-muted" style={{ padding: "16px 12px" }}>
                      {rows.length === 0
                        ? "暂无数据。请在 SolidWorks 中打开已保存的装配体后，点击「刷新模型」。"
                        : "当前筛选无匹配零件，可清空名称搜索或切换类型筛选。"}
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((r, i) => {
                    const hasCheckError = rowHasCheckError(r);
                    const checkErrorText = (r.checkError ?? "").trim();
                    const isPlateThicknessMismatch =
                      hasCheckError && isPlateThicknessMismatchCheckError(checkErrorText);
                    const rowDrwPath = resolveRowDrawingPath(r);
                    return (
                    <tr
                      key={`${r.partName}-${r.partPath ?? ""}-${i}`}
                      className={
                        [
                          isSwBridgeAvailable() ? "part-row--selectable" : "",
                          activeRowIndex === i ? "part-row--active" : "",
                          r.marked ? "part-row--marked" : "",
                          hasCheckError
                            ? isPlateThicknessMismatch
                              ? "part-row--plate-thickness"
                              : "part-row--error"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" ") || undefined
                      }
                      onClick={() => {
                        if (!isSwBridgeAvailable() || rowActionBusy) return;
                        void selectPartInSw(r, i);
                      }}
                    >
                      <td>
                        <button
                          type="button"
                          className={`part-mark-toggle${r.marked ? " part-mark-toggle--on" : ""}`}
                          title={r.marked ? "取消标记" : "标记此零件"}
                          aria-label={r.marked ? "取消标记" : "标记此零件"}
                          onClick={(e) => {
                            e.stopPropagation();
                            void togglePartMark(r, !r.marked);
                          }}
                        >
                          {r.marked ? "★" : "☆"}
                        </button>
                      </td>
                      <td>{r.partName}</td>
                      <td>{r.partType}</td>
                      <td>{r.dimension}</td>
                      <td>
                        <div className="part-slddrw-cell">
                          {isSwBridgeAvailable() ? (
                            <button
                              type="button"
                              className={`${statusBadgeClass(r.hasSlddrw)} part-drawn-badge--clickable`}
                              title={
                                rowHasSlddrw(r)
                                  ? "执行 newdrw（已有 SLDDRW 时打开并更新工程图）"
                                  : "新建工程图 (newdrw)"
                              }
                              disabled={rowActionBusy}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleSlddrwCellClick(r, i);
                              }}
                            >
                              {r.hasSlddrw}
                            </button>
                          ) : (
                            <span className={statusBadgeClass(r.hasSlddrw)}>{r.hasSlddrw}</span>
                          )}
                          {isSwBridgeAvailable() ? (
                            <button
                              type="button"
                              className="part-open-drw-btn"
                              title={rowDrwPath ? `打开工程图：${rowDrwPath}` : "无对应 SLDDRW"}
                              aria-label="打开工程图"
                              disabled={rowActionBusy || !rowDrwPath}
                              onClick={(e) => {
                                e.stopPropagation();
                                void openDrawingInSw(r, i);
                              }}
                            >
                              开
                            </button>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <span className={statusBadgeClass(r.engineeringDrawing)}>{r.engineeringDrawing}</span>
                      </td>
                      <td>
                        <span className={statusBadgeClass(formatExpandedStatusForPartType(r.partType, r.expanded))}>
                          {formatExpandedStatusForPartType(r.partType, r.expanded)}
                        </span>
                      </td>
                      <td>
                        {r.quantity ? (
                          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                            <button
                              type="button"
                              className="part-drawn-badge part-drawn-badge--done part-drawn-badge--clickable"
                              style={{ cursor: "pointer", minWidth: 28 }}
                              title="点击将该零件按此数量入库（单条）"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSingleInboundDialog(r);
                              }}
                            >
                              +{r.quantity}
                            </button>
                            <button
                              type="button"
                              className="part-drawn-badge part-drawn-badge--todo part-drawn-badge--clickable"
                              style={{ cursor: "pointer", minWidth: 24 }}
                              title="单条出库：手动指定数量"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSingleOutboundDialog(r);
                              }}
                            >
                              −
                            </button>
                          </div>
                        ) : (
                          r.quantity
                        )}
                      </td>
                      <td>
                        {hasCheckError ? (
                          <button
                            type="button"
                            className={
                              isPlateThicknessMismatch
                                ? "part-check-error-badge part-check-error-badge--plate-thickness"
                                : "part-check-error-badge part-check-error-badge--has"
                            }
                            title={
                              isPlateThicknessMismatch
                                ? "查看板厚对不上详情"
                                : "查看检查错误详情"
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              setCheckErrorDetail({
                                partName: r.partName,
                                checkError: checkErrorText,
                              });
                            }}
                          >
                            {isPlateThicknessMismatch ? "板厚对不上" : "有错误"}
                          </button>
                        ) : (
                          <span className="part-check-error-badge toolbar-muted">—</span>
                        )}
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
      {checkErrorDetail ? (
        <div
          className="graph-image-modal"
          onClick={() => setCheckErrorDetail(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="part-check-error-title"
        >
          <div
            className={
              checkErrorDetailIsPlateThickness
                ? "workflow-excel-preview-panel part-check-error-modal part-check-error-modal--plate-thickness"
                : "workflow-excel-preview-panel part-check-error-modal"
            }
            onClick={(e) => e.stopPropagation()}
          >
            <div className="workflow-excel-preview-header">
              <div>
                <div id="part-check-error-title" style={{ fontWeight: 700 }}>
                  {checkErrorDetailIsPlateThickness ? "板厚对不上" : "检查错误"}
                </div>
                <div className="toolbar-muted" style={{ marginTop: 4 }}>
                  {checkErrorDetail.partName}
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setCheckErrorDetail(null)}
              >
                关闭
              </button>
            </div>
            <div
              className={
                checkErrorDetailIsPlateThickness
                  ? "part-check-error-modal-body part-check-error-modal-body--plate-thickness"
                  : "part-check-error-modal-body"
              }
            >
              {checkErrorDetail.checkError}
            </div>
          </div>
        </div>
      ) : null}
      {toast ? <div className="toast">{toast}</div> : null}
      {packModelPrompt ? (
        <div
          className="graph-image-modal"
          onClick={() => {
            if (bulkExportKind !== "pack_model") setPackModelPrompt(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pack-model-title"
        >
          <div
            className="workflow-excel-preview-panel"
            onClick={(e) => e.stopPropagation()}
            style={{ width: 480, maxWidth: "92vw" }}
          >
            <div className="workflow-excel-preview-header">
              <div>
                <div id="pack-model-title" style={{ fontWeight: 700 }}>
                  打包模型
                </div>
                <div className="toolbar-muted" style={{ marginTop: 4 }}>
                  将在装配体所在目录创建同名文件夹，并以单一文件夹模式打包。
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                disabled={bulkExportKind === "pack_model"}
                onClick={() => setPackModelPrompt(false)}
              >
                取消
              </button>
            </div>
            <p style={{ margin: "12px 0 16px", lineHeight: 1.5 }}>
              是否把装配体文件夹内的「钣金」和「方管」目录一起复制到这个打包子文件夹？
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={bulkExportKind === "pack_model"}
                onClick={() => void runPackModel(false)}
              >
                仅打包模型
              </button>
              <button
                type="button"
                className="primary"
                disabled={bulkExportKind === "pack_model"}
                onClick={() => void runPackModel(true)}
              >
                打包并复制钣金/方管
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {changePreview ? (
        <div
          className="graph-image-modal"
          onClick={() => {
            if (!changeBusy) setChangePreview(null);
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="part-bulk-change-title"
        >
          <div
            className="workflow-excel-preview-panel"
            onClick={(e) => e.stopPropagation()}
            style={{ width: 640, maxWidth: "92vw", maxHeight: "80vh" }}
          >
            <div className="workflow-excel-preview-header">
              <div>
                <div id="part-bulk-change-title" style={{ fontWeight: 700 }}>
                  {changePreview.direction === "inbound"
                    ? "批量入库预览（按零件自身数量）"
                    : "批量出库预览（按零件自身数量）"}
                </div>
                <div className="toolbar-muted" style={{ marginTop: 4 }}>
                  范围：
                  {changeScopeMarkedOnly ? "已标记行" : "当前筛选后可见行"}；
                  共 {changePreview.rows.length} 项将{changePreview.direction === "inbound" ? "入库" : "出库"}，
                  {changePreview.skipped.length > 0
                    ? `${changePreview.skipped.length} 项被跳过（见下方）`
                    : "无跳过项"}
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setChangePreview(null)}
                disabled={changeBusy}
              >
                关闭
              </button>
            </div>
            <div className="detail-scroll" style={{ maxHeight: "55vh" }}>
              <table className="part-status-table">
                <thead>
                  <tr>
                    <th>零件名称</th>
                    <th>零件类别</th>
                    <th style={{ width: 100 }}>
                      {changePreview.direction === "inbound" ? "入库数量" : "出库数量"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {changePreview.rows.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="toolbar-muted" style={{ padding: 16 }}>
                        没有可{changePreview.direction === "inbound" ? "入库" : "出库"}的零件（请确认是否有数量&nbsp;&gt;&nbsp;0 的可见行）。
                      </td>
                    </tr>
                  ) : (
                    changePreview.rows.map((r, i) => (
                      <tr key={`${r.partName}-${r.partType}-${i}`}>
                        <td>{r.partName}</td>
                        <td>{r.partType}</td>
                        <td style={{ textAlign: "right" }}>
                          {changePreview.direction === "inbound"
                            ? `+${r.quantity}`
                            : `-${r.quantity}`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              {changePreview.skipped.length > 0 ? (
                <div style={{ padding: "8px 12px", borderTop: "1px solid #e5e6eb" }}>
                  <div className="toolbar-muted" style={{ fontWeight: 600, marginBottom: 4 }}>
                    跳过的项
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "#a40000" }}>
                    {changePreview.skipped.map((s, i) => (
                      <li key={`${s.partName}-${i}`}>
                        {s.partName}：{s.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
            <div
              style={{
                display: "flex",
                gap: 8,
                justifyContent: "flex-end",
                padding: "10px 16px",
                borderTop: "1px solid #e5e6eb",
              }}
            >
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setChangePreview(null)}
                disabled={changeBusy}
              >
                取消
              </button>
              <button
                type="button"
                className="primary"
                disabled={changeBusy || changePreview.rows.length === 0}
                onClick={() => void confirmBulkChange()}
              >
                {changeBusy
                  ? "处理中…"
                  : changePreview.direction === "inbound"
                    ? `确认入库 ${changePreview.rows.length} 项`
                    : `确认出库 ${changePreview.rows.length} 项`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {singleOutbound ? (
        <div
          className="graph-image-modal"
          onClick={() => setSingleOutbound(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="part-single-outbound-title"
        >
          <div
            className="workflow-excel-preview-panel"
            onClick={(e) => e.stopPropagation()}
            style={{ width: 420, maxWidth: "92vw" }}
          >
            <div className="workflow-excel-preview-header">
              <div>
                <div id="part-single-outbound-title" style={{ fontWeight: 700 }}>
                  减少库存（单条出库）
                </div>
                <div className="toolbar-muted" style={{ marginTop: 4 }}>
                  {singleOutbound.partName}（{singleOutbound.partType}）
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setSingleOutbound(null)}
              >
                关闭
              </button>
            </div>
            <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span className="toolbar-muted">出库数量（&gt; 0）</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  className="form-input"
                  autoFocus
                  value={singleOutbound.quantity}
                  onChange={(e) =>
                    setSingleOutbound({ ...singleOutbound, quantity: e.target.value })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void confirmSingleOutbound();
                    }
                  }}
                  style={{ padding: "4px 8px" }}
                />
              </label>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setSingleOutbound(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => void confirmSingleOutbound()}
                >
                  确认出库
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
