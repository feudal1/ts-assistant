import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SW_PART_DRAWING_STATUS_CACHE_UPDATED } from "./aiChatShared";
import type { BridgePartBomUnitRow } from "./electronApiTypes";
import {
  getAssemblyBomItemThumbnailUrl,
  loadPartBomOrderFromDb,
  predictPaintUnitBomExcelPath,
} from "./assemblyBomApi";
import type { BomWorkflowItem } from "./bomWorkflowTypes";
import { getElectronApi, isElectron } from "./electronApi";
import { listManualPrepItems, upsertManualPrepItem } from "./manualMaterialPrepApi";
import { executeSolidWorksRegisteredCommand } from "./swCommandRegistry";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import BlankingGlbViewer from "./BlankingGlbViewer";

type MaterialRow = {
  key: string;
  partName: string;
  /** 展示类别：钣金件 / 方管 / 焊接件 / 组合件 / 机加件 / 外购件 / 其他… */
  partType: string;
  /** 钣金件 / 方管（可下料导出对象） */
  isBlankingMaterial: boolean;
  dimension: string;
  quantity: number;
  prepQuantity: number;
  sectionName: string;
  rowIndex: number;
  childCount: number;
  partPath: string;
};

function normalizePartName(name: string): string {
  return name.trim().replace(/\.(sldprt|sldasm)$/i, "").toLocaleLowerCase();
}

function parsePrepQuantity(raw: string): number {
  const n = Number((raw ?? "").trim());
  if (!Number.isFinite(n)) return NaN;
  return Math.floor(n);
}

function assemblyBaseName(assemblyPath: string): string {
  const fileName = assemblyPath.trim().split(/[/\\]/).pop() ?? "";
  return fileName.replace(/\.sldasm$/i, "") || "assembly";
}

/** 从装配体文件绝对路径得到所在目录（Windows / 混用斜杠） */
function directoryOfAssemblyPath(filePath: string): string {
  const t = filePath.trim();
  if (!t) return "";
  const i = Math.max(t.lastIndexOf("\\"), t.lastIndexOf("/"));
  if (i <= 0) return "";
  return t.slice(0, i);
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

/** 类别 → 展示类别 + 是否可下料材料（与零件 BOM 导出的 categoryGroup 口径一致） */
function displayTypeFromCategory(categoryGroup: string): { partType: string; isBlankingMaterial: boolean } {
  const category = categoryGroup.trim();
  if (category === "钣金" || category === "钣金件") return { partType: "钣金件", isBlankingMaterial: true };
  if (category === "方管" || category === "管件") return { partType: "方管", isBlankingMaterial: true };
  return { partType: category || "其他", isBlankingMaterial: false };
}

/** 人工可改写的 BOM 类别（与插件 SetPartCategoryOverrideBridge 白名单一致） */
const BOM_CATEGORY_OPTIONS = ["钣金件", "管件", "机加件", "外购件", "组合件", "其他"] as const;

/** BOM 类别 → categoryGroup（与 C# ResolvePaintUnitPartCategoryGroup / MapBomCategoryToGroup 口径一致） */
function categoryGroupFromCategory(category: string): string {
  const c = category.trim();
  if (c.includes("钣金")) return "钣金";
  if (c.includes("管件") || c.includes("方管")) return "方管";
  if (c.includes("机加")) return "机加";
  if (c.includes("外购")) return "外购";
  if (c.includes("组合") || c.includes("装配")) return "装配体";
  return c || "其他";
}

/** 焊接/组合装配体行：方管通常藏在其中，导出方管 BOM 时随选中行送插件展开为内部管件 */
function isWeldedAssemblyRow(row: MaterialRow): boolean {
  return row.childCount > 0 || /\.sldasm$/i.test(row.partPath);
}

type PartCategoryOverrideMap = Map<string, string>;

/** 读取全部零件类别覆盖（bom_workflow.db，经插件桥接）；失败时返回空表不阻断。 */
async function fetchPartCategoryOverrides(): Promise<PartCategoryOverrideMap> {
  if (!isSwBridgeAvailable()) return new Map();
  try {
    const result = await swBridgeRequest({ action: "list_part_category_overrides" });
    const overrides: PartCategoryOverrideMap = new Map();
    if (result.success && Array.isArray(result.partCategoryOverrides)) {
      for (const row of result.partCategoryOverrides) {
        const name = normalizePartName(String(row.partName ?? ""));
        const category = String(row.category ?? "").trim();
        if (name && category) overrides.set(name, category);
      }
    }
    return overrides;
  } catch {
    return new Map();
  }
}

/** 把类别覆盖合并进 BOM 明细行（覆盖行的 categoryGroup）。 */
function applyCategoryOverridesToItems(
  items: BomWorkflowItem[],
  overrides: PartCategoryOverrideMap,
): BomWorkflowItem[] {
  if (overrides.size === 0) return items;
  return items.map((item) => {
    const override = overrides.get(normalizePartName(item.partName));
    if (!override) return item;
    return { ...item, categoryGroup: categoryGroupFromCategory(override) };
  });
}

/** 外购件类别（BOM 里「外购」「外购件」两种写法都出现） */
function isPurchasedType(partType: string): boolean {
  const t = partType.trim();
  return t === "外购" || t === "外购件";
}

/** 把刷新返回的零件 BOM 粒度行一比一转成 BOM 明细行（焊接/喷漆装配体整件一行，子件数存 childCount）。 */
function partBomUnitRowsToBomItems(rows: BridgePartBomUnitRow[]): BomWorkflowItem[] {
  return rows.map((row, index) => ({
    id: -(index + 1),
    exportId: 0,
    rowIndex: index,
    partName: String(row.partName ?? "").trim(),
    quantity: Number(row.quantity) || 0,
    dimension: String(row.dimension ?? ""),
    categoryGroup: String(row.categoryGroup ?? "").trim(),
    paintStatus: String(row.paintStatus ?? ""),
    paintColor: String(row.paintColor ?? ""),
    productionStatus: "",
    sectionName: String(row.sectionName ?? ""),
    childCount: Number(row.childCount) || 0,
    partPath: String(row.partPath ?? "").trim(),
    statusHistory: [],
  }));
}

/** 缩略图加载失败后的重试间隔：chat-proxy 偶发抖动或图刚生成未及落库时自动重试，重试耗尽才显示「—」 */
const THUMBNAIL_RETRY_DELAYS_MS = [1500, 4000, 8000];

function BomPartThumbnail({
  row,
  epoch,
  onZoom,
}: {
  row: MaterialRow;
  epoch: number;
  onZoom?: (url: string, title: string) => void;
}) {
  const [failCount, setFailCount] = useState(0);
  /** 请求序号：变化即换 URL 重新请求（缓存穿透） */
  const [nonce, setNonce] = useState(0);
  /** 最近一次加载成功的完整 URL：点击放大时复用（含 cache-bust 参数，保证大图与小图同源可用） */
  const [loadedSrc, setLoadedSrc] = useState("");
  const erroredRef = useRef(false);
  const baseSrc = getAssemblyBomItemThumbnailUrl(row.partName, { partPath: row.partPath || undefined });
  const retrying = failCount > 0 && failCount <= THUMBNAIL_RETRY_DELAYS_MS.length;

  useEffect(() => {
    if (!retrying) return;
    const timer = window.setTimeout(
      () => setNonce((n) => n + 1),
      THUMBNAIL_RETRY_DELAYS_MS[failCount - 1],
    );
    return () => window.clearTimeout(timer);
  }, [retrying, failCount]);

  // 后台补图完成（epoch 递增）：仅曾失败的行重新请求一次，已显示的图不动
  const lastEpochRef = useRef(epoch);
  useEffect(() => {
    if (epoch === lastEpochRef.current) return;
    lastEpochRef.current = epoch;
    if (!erroredRef.current) return;
    erroredRef.current = false;
    setFailCount(0);
    setNonce((n) => n + 1);
  }, [epoch]);

  if (!baseSrc || retrying || failCount > THUMBNAIL_RETRY_DELAYS_MS.length) {
    return <span className="toolbar-muted">—</span>;
  }
  const src = `${baseSrc}${baseSrc.includes("?") ? "&" : "?"}r=${nonce}`;
  return (
    <img
      src={src}
      alt={`${row.partName} 缩略图`}
      loading="lazy"
      title={loadedSrc && onZoom ? "点击放大" : undefined}
      onLoad={() => setLoadedSrc(src)}
      onError={() => {
        erroredRef.current = true;
        setFailCount((n) => n + 1);
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (loadedSrc && onZoom) onZoom(loadedSrc, row.partName);
      }}
      style={{
        width: 54,
        height: 54,
        objectFit: "contain",
        background: "#f4f4f4",
        borderRadius: 4,
        cursor: loadedSrc && onZoom ? "zoom-in" : undefined,
      }}
    />
  );
}

/** 本会话内整机 GLB 导出失败过的装配体路径：自动流程跳过重试（部分 SolidWorks 版本/机器不支持），手动「重导整机 GLB」仍可强制重试 */
const assemblyGlbFailedPaths = new Set<string>();

export default function CustomBlankingBomPage() {
  const [bomItems, setBomItems] = useState<BomWorkflowItem[]>([]);
  const [assemblyPath, setAssemblyPath] = useState("");
  const [prepQuantities, setPrepQuantities] = useState<Map<string, number>>(() => new Map());
  const [nameFilter, setNameFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState<"" | "钣金件" | "管件">("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<null | "bom" | "registered_bom" | "tube_step" | "pipe_assembly" | "roller_bom">(null);
  const [bomChoice, setBomChoice] = useState<null | "part" | "paint">(null);
  const [purchasedHidden, setPurchasedHidden] = useState(false);
  const [keepVisiblePurchased, setKeepVisiblePurchased] = useState<Set<string>>(() => new Set());
  const [hidePurchasedDialog, setHidePurchasedDialog] = useState<null | { keep: Set<string> }>(null);
  const [status, setStatus] = useState("正在刷新模型并读取零件明细…");
  const [toast, setToast] = useState<string | null>(null);
  const [prepEditingKey, setPrepEditingKey] = useState<string | null>(null);
  const [prepEditingValue, setPrepEditingValue] = useState("");
  const [prepSaving, setPrepSaving] = useState(false);
  const [categoryEditingKey, setCategoryEditingKey] = useState<string | null>(null);
  const [categorySaving, setCategorySaving] = useState(false);
  /** 自动识别的 categoryGroup（按零件名归一键），清除覆盖时恢复显示 */
  const [autoCategoryGroups, setAutoCategoryGroups] = useState<Map<string, string>>(() => new Map());
  /** 3D 选件视图：整机 GLB 缓存路径 / 导出中 / 面板展开 / 悬停零件对应行 key */
  const [assemblyGlbPath, setAssemblyGlbPath] = useState("");
  const [glbBusy, setGlbBusy] = useState(false);
  const [glbViewerOpen, setGlbViewerOpen] = useState(true);
  const [glbHoverKey, setGlbHoverKey] = useState<string | null>(null);
  /** 后台补图完成序号：递增时让此前加载失败的缩略图重新请求 */
  const [thumbEpoch, setThumbEpoch] = useState(0);
  /** 缩略图大图预览：点击明细表/外购件弹窗里的缩略图放大查看 */
  const [previewThumb, setPreviewThumb] = useState<{ url: string; title: string } | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  /** 勾选/取消一行（明细表行点击、复选框与 3D 视图点零件共用同一口径） */
  const toggleRowKey = useCallback((rowKey: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  }, []);

  /** 取缓存或导出整机 GLB（SolidWorks 原生 SaveAs）供 3D 选件视图；失败不阻断页面。 */
  const ensureAssemblyGlb = useCallback(async (asmPath: string, force = false) => {
    if (!isSwBridgeAvailable() || !asmPath.trim()) return;
    // 失败过的装配体不再自动重试：SW 主线程被占住会拖慢 BOM/STEP 等命令
    if (!force && assemblyGlbFailedPaths.has(asmPath.trim())) return;
    setGlbBusy(true);
    try {
      const result = await swBridgeRequest(
        { action: "export_assembly_glb", assemblyPath: asmPath.trim() },
        { userInitiated: true },
      );
      if (result.success && result.assemblyGlbPath) {
        assemblyGlbFailedPaths.delete(asmPath.trim());
        setAssemblyGlbPath(result.assemblyGlbPath);
      } else {
        assemblyGlbFailedPaths.add(asmPath.trim());
        setAssemblyGlbPath("");
        setStatus(result.message || "整机 GLB 导出失败");
      }
    } catch (error) {
      assemblyGlbFailedPaths.add(asmPath.trim());
      setAssemblyGlbPath("");
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setGlbBusy(false);
    }
  }, []);

  /** 行渲染后的后台补图：新生成缩略图很慢（开零件 SaveBMP），不阻塞刷新；完成且确有新图时提示并重试失败图 */
  const ensureMissingThumbnails = useCallback(async (asmPath: string) => {
    if (!isSwBridgeAvailable() || !asmPath.trim()) return;
    try {
      const result = await swBridgeRequest(
        { action: "ensure_part_bom_missing_thumbnails", assemblyPath: asmPath.trim() },
        { userInitiated: true },
      );
      if (!result.success) return;
      const summary = /缩略图：(.+)$/.exec(result.message ?? "")?.[1]?.trim() ?? "";
      if (/新生成 [1-9]|同名补全 [1-9]/.test(summary)) {
        setThumbEpoch((epoch) => epoch + 1);
        showToast(`已补齐缺失缩略图（${summary}）`);
      }
    } catch {
      // 后台任务失败不打扰用户，下次刷新会再补
    }
  }, [showToast]);

  const loadData = useCallback(async (refreshModel = false) => {
    if (!isSwBridgeAvailable()) {
      setStatus("未连接 SolidWorks 插件，请启动 SolidWorks 并加载插件。");
      return;
    }
    setLoading(true);
    setStatus(refreshModel ? "正在按零件 BOM 粒度刷新模型（焊接/喷漆装配体整件一行）…" : "正在读取最近一次零件 BOM…");
    try {
      let nextAssemblyPath = "";
      let nextItems: BomWorkflowItem[] = [];
      let thumbnailSummary = "";
      if (refreshModel) {
        // 快速路径：ensureThumbnails=false 不当场补图（很慢），渲染后由 ensureMissingThumbnails 后台补
        const result = await swBridgeRequest(
          { action: "refresh_part_bom_unit_rows", ensureThumbnails: false },
          { userInitiated: true },
        );
        if (!result.success || !Array.isArray(result.partBomUnitRows)) {
          setStatus(result.message || "刷新失败");
          return;
        }
        thumbnailSummary = /缩略图：(.+)$/.exec(result.message ?? "")?.[1]?.trim() ?? "";
        nextAssemblyPath = result.assemblyPath ?? "";
        nextItems = partBomUnitRowsToBomItems(result.partBomUnitRows);
      } else {
        const latest = await swBridgeRequest({ action: "read_part_drawing_status_latest" });
        if (!latest.success) {
          setStatus(latest.message || "零件 BOM 加载失败");
          return;
        }
        nextAssemblyPath = latest.assemblyPath ?? "";
      }
      setAssemblyPath(nextAssemblyPath);

      // 刷新未取到行（或轻量重载）时，回退数据库「喷漆单位零件BOM」记录（同粒度）。
      let fromDbFallback = false;
      let dbMessage = "";
      if (nextItems.length === 0) {
        const detail = await loadPartBomOrderFromDb({
          assemblyPath: nextAssemblyPath,
          excelPath: predictPaintUnitBomExcelPath(nextAssemblyPath),
          exportType: "喷漆单位零件BOM",
        });
        dbMessage = detail.message || "";
        nextItems = detail.items ?? [];
        fromDbFallback = nextItems.length > 0;
      }

      // 应用零件类别覆盖（bom_workflow.db，自选下料页人工改类别），并记住自动识别值供「恢复自动识别」回显
      const overrides = await fetchPartCategoryOverrides();
      setAutoCategoryGroups(new Map(
        nextItems.map((item) => [normalizePartName(item.partName), item.categoryGroup] as const),
      ));
      nextItems = applyCategoryOverridesToItems(nextItems, overrides);
      setBomItems(nextItems);
      setSelected(new Set());
      setGlbHoverKey(null);
      setAssemblyGlbPath("");
      const materialCount = nextItems
        .filter((item) => displayTypeFromCategory(item.categoryGroup).isBlankingMaterial)
        .length;
      const baseStatus = nextItems.length === 0
        ? (dbMessage || "当前装配体没有采集到零件明细，请确认装配体已保存并包含 BOM 表。")
        : fromDbFallback
          ? `模型刷新明细为空，已按数据库零件 BOM 记录显示 ${nextItems.length} 行，其中可下料钣金/方管 ${materialCount} 行。`
          : refreshModel
            ? `已按零件 BOM 粒度刷新 ${nextItems.length} 行（焊接/喷漆装配体整件一行），其中可下料钣金/方管 ${materialCount} 行。`
            : `已按最近一次零件 BOM 加载 ${nextItems.length} 行，其中可下料钣金/方管 ${materialCount} 行。`;
      setStatus(thumbnailSummary ? `${baseStatus}；缩略图：${thumbnailSummary}` : baseStatus);

      const prep = await listManualPrepItems();
      const nextPrep = new Map<string, number>();
      for (const item of prep.items) {
        const key = normalizePartName(item.partName);
        if (key) nextPrep.set(key, item.quantity);
      }
      setPrepQuantities(nextPrep);
      if (!prep.success) showToast(`备料数量加载失败，未建记录按 0：${prep.message}`);

      // 行数据就绪后加载 3D 选件视图（首次导出整机 GLB 约半分钟，之后走缓存）
      void ensureAssemblyGlb(nextAssemblyPath);
      // 后台补缺失缩略图（不阻塞页面）：补完自动重试此前失败的缩略图
      if (refreshModel) void ensureMissingThumbnails(nextAssemblyPath);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [showToast, ensureAssemblyGlb, ensureMissingThumbnails]);

  useEffect(() => {
    // 打开页面只读最近一次缓存的零件 BOM，不自动刷新模型；需要最新数据时手动点「刷新零件 BOM」。
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    const reload = () => void loadData(false);
    window.addEventListener(SW_PART_DRAWING_STATUS_CACHE_UPDATED, reload);
    return () => window.removeEventListener(SW_PART_DRAWING_STATUS_CACHE_UPDATED, reload);
  }, [loadData]);

  const materialRows = useMemo(() => {
    const rows: MaterialRow[] = [];
    for (let index = 0; index < bomItems.length; index++) {
      const item = bomItems[index]!;
      const partName = item.partName.trim();
      const key = normalizePartName(partName);
      if (!key) continue;
      const { partType, isBlankingMaterial } = displayTypeFromCategory(item.categoryGroup);
      rows.push({
        key: `${item.exportId}-${item.sectionName ?? ""}-${item.rowIndex}-${index}-${key}`,
        partName,
        partType,
        isBlankingMaterial,
        dimension: item.dimension ?? "",
        quantity: Number(item.quantity) || 0,
        prepQuantity: prepQuantities.get(key) ?? 0,
        sectionName: item.sectionName?.trim() || "全部",
        rowIndex: item.rowIndex,
        childCount: item.childCount ?? 0,
        partPath: item.partPath ?? "",
      });
    }
    return rows;
  }, [bomItems, prepQuantities]);

  const purchasedRows = useMemo(
    () => materialRows.filter((row) => isPurchasedType(row.partType)),
    [materialRows],
  );
  const purchasedHiddenCount = useMemo(
    () => purchasedRows.filter((row) => !keepVisiblePurchased.has(normalizePartName(row.partName))).length,
    [purchasedRows, keepVisiblePurchased],
  );
  const hiddenByPurchasedFilter = useCallback(
    (row: MaterialRow) =>
      purchasedHidden
        && isPurchasedType(row.partType)
        && !keepVisiblePurchased.has(normalizePartName(row.partName)),
    [purchasedHidden, keepVisiblePurchased],
  );

  const visibleRows = useMemo(() => {
    const query = nameFilter.trim().toLocaleLowerCase();
    return materialRows.filter((row) => {
      if (hiddenByPurchasedFilter(row)) return false;
      if (typeFilter && row.partType !== typeFilter) return false;
      return !query || row.partName.toLocaleLowerCase().includes(query);
    });
  }, [materialRows, nameFilter, typeFilter, hiddenByPurchasedFilter]);

  const selectedRows = useMemo(
    () => materialRows.filter((row) => selected.has(row.key)),
    [materialRows, selected],
  );
  const selectedSheetCount = selectedRows.filter((row) => row.partType === "钣金件").length;
  const selectedTubeCount = selectedRows.filter((row) => row.partType === "方管").length;
  const selectedAssemblyCount = selectedRows.filter(isWeldedAssemblyRow).length;

  const updateVisibleSelection = useCallback((add: boolean) => {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const row of visibleRows) {
        if (add) next.add(row.key);
        else next.delete(row.key);
      }
      return next;
    });
  }, [visibleRows]);

  const selectZeroPrepRows = useCallback(() => {
    const zeroPrepKeys = materialRows
      .filter((row) => row.prepQuantity === 0 && !hiddenByPurchasedFilter(row))
      .map((row) => row.key);
    setSelected(new Set(zeroPrepKeys));
    showToast(`已选择 ${zeroPrepKeys.length} 个零备料项目，非零备料项目已取消选择`);
  }, [materialRows, hiddenByPurchasedFilter, showToast]);

  const openHidePurchasedDialog = useCallback(() => {
    if (purchasedRows.length === 0) {
      showToast("当前零件明细中没有外购件");
      return;
    }
    setHidePurchasedDialog({ keep: new Set(keepVisiblePurchased) });
  }, [purchasedRows.length, keepVisiblePurchased, showToast]);

  const toggleDialogKeepVisible = useCallback((nameKey: string) => {
    setHidePurchasedDialog((previous) => {
      if (!previous) return previous;
      const keep = new Set(previous.keep);
      if (keep.has(nameKey)) keep.delete(nameKey);
      else keep.add(nameKey);
      return { keep };
    });
  }, []);

  const applyHidePurchased = useCallback(() => {
    if (!hidePurchasedDialog) return;
    const keep = hidePurchasedDialog.keep;
    const hideCount = Math.max(0, purchasedRows.filter((row) => !keep.has(normalizePartName(row.partName))).length);
    setPurchasedHidden(true);
    setKeepVisiblePurchased(new Set(keep));
    setHidePurchasedDialog(null);
    showToast(`已隐藏 ${hideCount} 个外购件，${purchasedRows.length - hideCount} 个继续显示`);
  }, [hidePurchasedDialog, purchasedRows, showToast]);

  const restorePurchased = useCallback(() => {
    setPurchasedHidden(false);
    setKeepVisiblePurchased(new Set());
    setHidePurchasedDialog(null);
    showToast("已恢复显示全部外购件");
  }, [showToast]);

  const startPrepEdit = useCallback((row: MaterialRow) => {
    setPrepEditingKey(row.key);
    setPrepEditingValue(String(row.prepQuantity));
  }, []);

  const cancelPrepEdit = useCallback(() => {
    setPrepEditingKey(null);
    setPrepEditingValue("");
  }, []);

  const commitPrepEdit = useCallback(async (row: MaterialRow) => {
    const n = parsePrepQuantity(prepEditingValue);
    if (!Number.isFinite(n) || n < 0) {
      showToast("备料数量必须是 ≥ 0 的整数");
      return;
    }
    if (n === row.prepQuantity) {
      cancelPrepEdit();
      return;
    }
    setPrepSaving(true);
    try {
      const result = await upsertManualPrepItem({
        partName: row.partName,
        partType: row.partType,
        quantity: n,
        source: "manual",
        mode: "set",
        partPath: row.partPath || undefined,
      });
      if (result.success) {
        setPrepQuantities((previous) => {
          const next = new Map(previous);
          next.set(normalizePartName(row.partName), n);
          return next;
        });
        showToast(result.message || `已修改 ${row.partName} 备料数量为 ${n}`);
      } else {
        showToast(result.message || "备料数量修改失败");
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
    } finally {
      setPrepSaving(false);
      cancelPrepEdit();
    }
  }, [prepEditingValue, cancelPrepEdit, showToast]);

  const cancelCategoryEdit = useCallback(() => {
    setCategoryEditingKey(null);
  }, []);

  /** 行内改类别：写入 bom_workflow.db 类别覆盖，并同步更新本页该零件全部行的类别。 */
  const commitCategoryEdit = useCallback(async (row: MaterialRow, category: string) => {
    const nameKey = normalizePartName(row.partName);
    if (!nameKey) {
      cancelCategoryEdit();
      return;
    }
    setCategorySaving(true);
    try {
      const result = await swBridgeRequest(
        {
          action: "set_part_category_override",
          partName: row.partName,
          partPath: row.partPath || "",
          category,
        },
        { userInitiated: true },
      );
      if (result.success) {
        setBomItems((previous) => previous.map((item) => {
          if (normalizePartName(item.partName) !== nameKey) return item;
          if (!category) {
            // 清除覆盖：恢复自动识别的类别（未知时保留当前显示）
            const auto = autoCategoryGroups.get(nameKey);
            return auto != null ? { ...item, categoryGroup: auto } : item;
          }
          return { ...item, categoryGroup: categoryGroupFromCategory(category) };
        }));
        showToast(result.message || `已把 ${row.partName} 类别改为「${category}」，已同步到数据库`);
      } else {
        showToast(result.message || "类别修改失败");
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
    } finally {
      setCategorySaving(false);
      cancelCategoryEdit();
    }
  }, [autoCategoryGroups, cancelCategoryEdit, showToast]);

  const exportSelected = useCallback(async (requestedKinds: Array<"sheet" | "tube" | "paint">) => {
    // 各类别的候选行：sheet=钣金件；tube=方管＋焊接整体（插件把整体展开为内部方管）；paint=全部选中行
    const sheetRows = selectedRows.filter((row) => row.partType === "钣金件");
    const tubeRows = selectedRows.filter((row) => row.partType === "方管" || isWeldedAssemblyRow(row));
    const actualKinds = requestedKinds.filter((kind) =>
      kind === "sheet"
        ? sheetRows.length > 0
        : kind === "tube"
          ? tubeRows.length > 0
          : selectedRows.length > 0,
    );
    if (actualKinds.length === 0 || selectedRows.length === 0) {
      showToast("当前导出类别中没有已选择的零件");
      return;
    }
    const wantedNames = new Set<string>();
    for (const kind of actualKinds) {
      for (const row of kind === "sheet" ? sheetRows : kind === "tube" ? tubeRows : selectedRows) {
        wantedNames.add(row.partName);
      }
    }
    setBusy("bom");
    setStatus(`正在按选择的 ${wantedNames.size} 个零件导出 BOM…`);
    try {
      const result = await swBridgeRequest(
        {
          action: "export_selected_material_bom",
          bomKinds: actualKinds,
          selectedPartNames: [...wantedNames],
          // 插件侧解析装配体优先用该路径，避免活动窗口停在零件/工程图时命令空跑
          ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
        },
        { userInitiated: true },
      );
      setStatus(result.message || (result.success ? "自选 BOM 已导出" : "自选 BOM 导出失败"));
      showToast(result.message || (result.success ? "自选 BOM 已导出" : "自选 BOM 导出失败"));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(message);
      showToast(message);
    } finally {
      setBusy(null);
    }
  }, [selectedRows, assemblyPath, showToast]);

  const exportTubeBomStep = useCallback(async (zeroPrepOnly: boolean) => {
    setBusy("tube_step");
    setStatus(zeroPrepOnly ? "正在导出零备料方管 BOM+STEP（约 1-2 分钟，请勿切换装配体窗口）…" : "正在导出全部方管 BOM+STEP（约 1-2 分钟，请勿切换装配体窗口）…");
    try {
      const result = await executeSolidWorksRegisteredCommand(
        zeroPrepOnly ? "export_tube_bom_step_prep_zero" : "export_bom_tube",
        {
          userInitiated: true,
          // 插件侧解析装配体优先用该路径，避免活动窗口停在零件/工程图时命令空跑
          ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
        },
      );
      if (!result.success) {
        setStatus(result.message || "方管导出失败");
        showToast(result.message || "方管导出失败");
        return;
      }
      if (zeroPrepOnly) {
        setStatus(result.message || "零备料方管 BOM+STEP 已导出");
        showToast(result.message || "零备料方管 BOM+STEP 已导出");
        return;
      }
      const step = await executeSolidWorksRegisteredCommand("export_step_square_tube", {
        userInitiated: true,
        useAssemblyDwgOutput: true,
        ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
      });
      setStatus(step.message || (step.success ? "方管 BOM+STEP 已导出" : "BOM 已导出，但 STEP 失败"));
      showToast(step.message || "方管 BOM+STEP 导出完成");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(message);
      showToast(message);
    } finally {
      setBusy(null);
    }
  }, [assemblyPath, showToast]);

  const exportPipeAssemblyStep = useCallback(async () => {
    setBusy("pipe_assembly");
    try {
      const result = await executeSolidWorksRegisteredCommand("export_pipe_assembly_step", {
        userInitiated: true,
        useAssemblyDwgOutput: true,
        ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
      });
      setStatus(result.message || (result.success ? "管件装配体 STEP 已导出" : "导出失败"));
      showToast(result.message || "管件装配体 STEP 导出完成");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(message);
      showToast(message);
    } finally {
      setBusy(null);
    }
  }, [assemblyPath, showToast]);

  const runRegisteredBomExport = useCallback(async (
    commandName: string,
    label: string,
    reloadPartBom = false,
  ) => {
    setBusy("registered_bom");
    setStatus(`正在${label}…`);
    try {
      const result = await executeSolidWorksRegisteredCommand(commandName, { userInitiated: true });
      const message = result.message || (result.success ? `${label}完成` : `${label}失败`);
      setStatus(message);
      showToast(message);
      if (result.success && reloadPartBom) await loadData(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(message);
      showToast(message);
    } finally {
      setBusy(null);
    }
  }, [loadData, showToast]);

  const openAssemblyFolder = useCallback(async () => {
    const asm = assemblyPath.trim();
    if (!asm) {
      showToast("暂无装配体路径，请先刷新零件 BOM");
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

  const exportRollerBom = useCallback(async () => {
    const api = getElectronApi();
    if (!isElectron() || !api) {
      showToast("请在 Electron 桌面版中使用滚筒 BOM 导出");
      return;
    }
    if (!isSwBridgeAvailable()) {
      showToast("未连接 SolidWorks 插件，请启动 SolidWorks 并加载插件。");
      return;
    }
    setBusy("roller_bom");
    try {
      // 不依赖页面缓存：与「刷新零件 BOM」同链路直接刷新模型；ensureThumbnails=true
      // 走零件 BOM 同款补图（C# EnsureMissingThumbnails 入库，随后缩略图接口才取得到图）。
      setStatus("正在按零件 BOM 粒度刷新模型并补齐缩略图（缺失图需开零件生成，请稍候）…");
      const refresh = await swBridgeRequest(
        {
          action: "refresh_part_bom_unit_rows",
          ensureThumbnails: true,
          // 插件侧解析装配体优先用该路径，避免活动窗口停在零件/工程图时刷新到别的装配体
          ...(assemblyPath.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
        },
        { userInitiated: true },
      );
      if (!refresh.success || !Array.isArray(refresh.partBomUnitRows)) {
        const message = refresh.message || "刷新零件 BOM 失败";
        setStatus(message);
        showToast(message);
        return;
      }
      const refreshedAsmPath = String(refresh.assemblyPath ?? "").trim() || assemblyPath.trim();
      // 与明细表同口径：套用类别覆盖（bom_workflow.db）后再按「外购/其他 + 名称含滚筒」过滤
      const overrides = await fetchPartCategoryOverrides();
      const freshItems = applyCategoryOverridesToItems(
        partBomUnitRowsToBomItems(refresh.partBomUnitRows),
        overrides,
      );
      const matches = freshItems.filter((item) => {
        const category = item.categoryGroup.trim();
        return (category === "外购" || category === "外购件" || category === "其他")
          && normalizePartName(item.partName).includes("滚筒");
      });
      if (matches.length === 0) {
        showToast("当前零件 BOM 中没有类别为外购/其他且名称包含“滚筒”的零件");
        return;
      }
      const defaultDir = refreshedAsmPath.replace(/[\\/][^\\/]+$/, "") || "E:\\my_data";
      const defaultFilename = `${assemblyBaseName(refreshedAsmPath)}_滚筒BOM.xlsx`;
      const excelPath = await api.saveFile({
        title: "导出滚筒 BOM",
        defaultPath: `${defaultDir}\\${defaultFilename}`,
        defaultFilename,
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
      });
      if (!excelPath) return;
      setStatus("正在收集滚筒缩略图…");
      // 缩略图 PNG → base64（经 chat-proxy 缩略图接口；失败留空，不阻断导出）
      const fetchThumbnailBase64 = async (partName: string, partPath?: string): Promise<string> => {
        try {
          const url = getAssemblyBomItemThumbnailUrl(partName, { partPath: partPath || undefined });
          if (!url) return "";
          const res = await fetch(url);
          if (!res.ok) return "";
          const bytes = new Uint8Array(await res.arrayBuffer());
          let binary = "";
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
          }
          return binary ? btoa(binary) : "";
        } catch {
          return "";
        }
      };
      const rows = await Promise.all(matches.map(async (item) => ({
        partName: item.partName,
        partType: item.categoryGroup.trim() || "外购件",
        dimension: item.dimension,
        quantity: String(item.quantity),
        sectionName: (item.sectionName ?? "").trim(),
        thumbnailBase64: await fetchThumbnailBase64(item.partName, item.partPath || undefined),
      })));
      const result = await api.exportRollerBom({
        excelPath,
        assemblyName: assemblyBaseName(refreshedAsmPath),
        rows,
      });
      setStatus(result.message || "滚筒 BOM 已导出");
      showToast(result.message || "滚筒 BOM 已导出");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(message);
      showToast(message);
    } finally {
      setBusy(null);
    }
  }, [assemblyPath, showToast]);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar blanking-topbar">
        <div style={{ fontWeight: 700, whiteSpace: "nowrap" }}>自选下料（导出 BOM）</div>
        <div
          className="toolbar-muted blanking-topbar-hint"
          title="左侧明细表勾选，右侧 3D 视图点零件选下料（选中变橙、双向同步）；类别点击可改（写入数据库），备料数量点击可改，可一键选零备料、隐藏外购件。"
        >
          左侧明细表勾选，右侧 3D 视图点零件选下料（选中变橙、双向同步）；类别、备料数量点击可改。
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="primary" disabled={loading || busy !== null || !isSwBridgeAvailable()} onClick={() => void loadData(true)}>
            {loading ? "加载中…" : "刷新零件 BOM"}
          </button>
          <button type="button" disabled={loading || busy !== null || !isSwBridgeAvailable()} onClick={() => void exportTubeBomStep(false)}>全部方管 BOM+STEP</button>
          <button type="button" disabled={loading || busy !== null || !isSwBridgeAvailable()} onClick={() => void exportTubeBomStep(true)}>零备料方管 BOM+STEP</button>
          <button type="button" disabled={loading || busy !== null || !isSwBridgeAvailable()} onClick={() => void exportPipeAssemblyStep()}>管件装配体 STEP</button>
          <button
            type="button"
            onClick={() => void openAssemblyFolder()}
            disabled={loading || !assemblyPath.trim()}
            title={assemblyPath.trim() ? directoryOfAssemblyPath(assemblyPath.trim()) : undefined}
            style={{ fontSize: 12, padding: "4px 10px" }}
          >
            打开文件夹
          </button>
        </div>
      </header>

      <section className="content-panel blanking-split-panel">
        {/* 左：明细表（勾选即下料选择） */}
        <div className="blanking-left-col">
        <div className="toolbar-muted" style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 8 }}>
          <span>{status}</span>
          {assemblyPath ? <span>装配体：<strong>{assemblyPath}</strong></span> : null}
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
          <input value={nameFilter} onChange={(event) => setNameFilter(event.target.value)} placeholder="筛选零件名称" style={{ minWidth: 200, flex: "1 1 220px" }} />
          <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as "" | "钣金件" | "管件")}>
            <option value="">全部类别</option>
            <option value="钣金件">钣金件</option>
            <option value="管件">方管</option>
          </select>
          <span className="toolbar-muted">当前筛选 {visibleRows.length} 项</span>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <button type="button" className="primary" disabled={visibleRows.length === 0 || busy !== null} onClick={() => updateVisibleSelection(true)}>＋ 全选当前筛选</button>
          <button type="button" disabled={visibleRows.length === 0 || busy !== null} onClick={() => updateVisibleSelection(false)}>－ 移除当前筛选</button>
          <button type="button" disabled={materialRows.length === 0 || busy !== null} onClick={selectZeroPrepRows}>选择0备料</button>
          <button
            type="button"
            disabled={loading || busy !== null}
            onClick={openHidePurchasedDialog}
            title="弹窗列出全部外购件（带缩略图），默认全部隐藏，可勾选哪些继续显示"
          >
            {purchasedHidden ? `外购件显示设置（隐藏 ${purchasedHiddenCount}/${purchasedRows.length}）` : "隐藏全部外购件"}
          </button>
          {purchasedHidden ? (
            <button type="button" disabled={busy !== null} onClick={restorePurchased}>恢复显示外购件</button>
          ) : null}
          <button type="button" disabled={selected.size === 0 || busy !== null} onClick={() => setSelected(new Set())}>清空选择</button>
          <span className="toolbar-muted" style={{ alignSelf: "center" }}>已选 {selectedRows.length} 项（钣金 {selectedSheetCount}，方管 {selectedTubeCount}）</span>
        </div>

        <div style={{ overflow: "auto", flex: 1, minHeight: 140, border: "1px solid var(--border-color, #d8dde6)" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead style={{ position: "sticky", top: 0, zIndex: 1, background: "var(--panel-bg, #fff)" }}>
              <tr><th style={{ width: 58 }}>选择</th><th style={{ width: 72 }}>缩略图</th><th style={{ width: 88 }}>类别</th><th>零件名称</th><th style={{ minWidth: 120 }}>零件 BOM 页</th><th>规格</th><th style={{ width: 90 }}>BOM 数量</th><th style={{ width: 90 }}>备料数量</th></tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr><td colSpan={8} style={{ padding: 28, textAlign: "center" }} className="toolbar-muted">没有符合当前筛选的零件明细</td></tr>
              ) : visibleRows.map((row) => (
                <tr
                  key={row.key}
                  onClick={() => toggleRowKey(row.key)}
                  style={{ cursor: "pointer", ...(glbHoverKey === row.key ? { background: "#e8f3ff" } : {}) }}
                >
                  <td style={{ textAlign: "center" }}><input type="checkbox" checked={selected.has(row.key)} onClick={(event) => event.stopPropagation()} onChange={() => toggleRowKey(row.key)} /></td>
                  <td style={{ textAlign: "center" }}><BomPartThumbnail row={row} epoch={thumbEpoch} onZoom={(url, title) => setPreviewThumb({ url, title })} /></td>
                  <td
                    style={{ cursor: categoryEditingKey === row.key ? "default" : "pointer" }}
                    title={categoryEditingKey === row.key ? undefined : "点击修改类别（写入数据库）"}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (categoryEditingKey !== row.key && !categorySaving) setCategoryEditingKey(row.key);
                    }}
                  >
                    {categoryEditingKey === row.key ? (
                      <select
                        autoFocus
                        defaultValue="__keep__"
                        disabled={categorySaving}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (value === "__keep__") {
                            cancelCategoryEdit();
                            return;
                          }
                          void commitCategoryEdit(row, value);
                        }}
                        onBlur={cancelCategoryEdit}
                        style={{ maxWidth: 110 }}
                      >
                        <option value="__keep__" disabled>{row.partType}（当前）</option>
                        {BOM_CATEGORY_OPTIONS.map((option) => (
                          <option key={option} value={option}>{option === "管件" ? "管件（方管）" : option}</option>
                        ))}
                        <option value="">恢复自动识别</option>
                      </select>
                    ) : (
                      row.partType
                    )}
                  </td>
                  <td>{row.partName}{row.childCount > 0 ? <span className="toolbar-muted">（含 {row.childCount} 子件）</span> : null}</td><td>{row.sectionName}</td><td>{row.dimension || "—"}</td><td style={{ textAlign: "center" }}>{row.quantity || "—"}</td>
                  <td
                    style={{ textAlign: "center", cursor: prepEditingKey === row.key ? "default" : "pointer" }}
                    title={prepEditingKey === row.key ? undefined : "点击修改备料数量"}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (prepEditingKey !== row.key && !prepSaving) startPrepEdit(row);
                    }}
                  >
                    {prepEditingKey === row.key ? (
                      <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }} onClick={(event) => event.stopPropagation()}>
                        <input
                          autoFocus
                          type="number"
                          min={0}
                          step={1}
                          value={prepEditingValue}
                          disabled={prepSaving}
                          onChange={(event) => setPrepEditingValue(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") void commitPrepEdit(row);
                            else if (event.key === "Escape") cancelPrepEdit();
                          }}
                          style={{ width: 64 }}
                        />
                        <button type="button" disabled={prepSaving} onClick={() => void commitPrepEdit(row)}>✓</button>
                        <button type="button" disabled={prepSaving} onClick={cancelPrepEdit}>✕</button>
                      </span>
                    ) : (
                      <span style={row.prepQuantity === 0 ? { color: "#b42318" } : undefined}>{row.prepQuantity}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
          <button type="button" disabled={selectedSheetCount === 0 || busy !== null || !isSwBridgeAvailable()} onClick={() => void exportSelected(["sheet"])}>导出钣金下料 BOM</button>
          <button
            type="button"
            disabled={selectedTubeCount + selectedAssemblyCount === 0 || busy !== null || !isSwBridgeAvailable()}
            title="可只勾选焊接整体：插件会展开其中的方管一并导出"
            onClick={() => void exportSelected(["tube"])}
          >
            导出方管 BOM
          </button>
          <button
            type="button"
            disabled={selectedRows.length === 0 || busy !== null || !isSwBridgeAvailable()}
            title="按选中的行导出喷漆 BOM（与零件 BOM 同粒度），写 钣金\装配体名_自选喷漆.xlsx"
            onClick={() => void exportSelected(["paint"])}
          >
            导出喷漆 BOM
          </button>
          <button
            type="button"
            className="primary"
            disabled={selectedSheetCount + selectedTubeCount + selectedAssemblyCount === 0 || busy !== null || !isSwBridgeAvailable()}
            onClick={() => void exportSelected(["sheet", "tube"])}
          >
            {busy === "bom" ? "正在导出…" : "全部导出（钣金＋方管）"}
          </button>
        </div>
        </div>

        {/* 右：3D 选件视图（点零件＝勾选下料） */}
        <div className="blanking-right-col" style={glbViewerOpen ? undefined : { flex: "0 0 auto" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
            <div style={{ fontWeight: 700 }}>3D 选件视图</div>
            {glbBusy ? <span className="toolbar-muted">整机 GLB 导出中…</span> : null}
            <span style={{ flex: 1 }} />
            <button
              type="button"
              disabled={glbBusy || loading || !assemblyPath.trim()}
              title="重新导出整机 GLB（模型改动后使用；平时自动走缓存；此前失败过时点击可强制重试）"
              onClick={() => void ensureAssemblyGlb(assemblyPath, true)}
            >
              {glbBusy ? "导出中…" : "重导整机 GLB"}
            </button>
            {assemblyGlbPath ? (
              <button type="button" onClick={() => setGlbViewerOpen((open) => !open)}>
                {glbViewerOpen ? "收起" : "展开"}
              </button>
            ) : null}
          </div>
          {glbViewerOpen ? (
            assemblyGlbPath ? (
              <BlankingGlbViewer
                glbPath={assemblyGlbPath}
                rows={materialRows}
                selectedKeys={selected}
                onToggleRowKey={toggleRowKey}
                onHoverRowKey={setGlbHoverKey}
              />
            ) : (
              <div
                className="toolbar-muted"
                style={{ flex: 1, minHeight: 280, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", padding: 20, border: "1px dashed #d8dde6", borderRadius: 6 }}
              >
                {glbBusy
                  ? "正在导出整机 GLB（首次约半分钟，之后走缓存秒开）…"
                  : "暂无整机 GLB。刷新零件 BOM 后会自动生成，也可点「重导整机 GLB」。"}
              </div>
            )
          ) : null}
        </div>
      </section>

      <section className="content-panel blanking-bottombar">
        <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>整机 BOM 导出</span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" disabled={busy !== null || !isSwBridgeAvailable()} onClick={() => void runRegisteredBomExport("export_bom_machining", "导出机加 BOM")}>导出BOM（机加）</button>
          <button type="button" disabled={busy !== null || !isSwBridgeAvailable()} onClick={() => void runRegisteredBomExport("export_bom_sheet_drawing", "导出钣金重量喷漆面积 BOM")}>导出BOM（钣金重量喷漆面积）</button>
          <button type="button" disabled={busy !== null || !isSwBridgeAvailable()} onClick={() => void runRegisteredBomExport("export_bom_sheet_quote", "导出钣金报价 BOM")}>导出钣金报价BOM</button>
          <button type="button" disabled={busy !== null || !isSwBridgeAvailable()} onClick={() => setBomChoice("paint")}>导出喷漆BOM</button>
          <button type="button" disabled={busy !== null || !isSwBridgeAvailable()} onClick={() => setBomChoice("part")}>导出零件BOM</button>
          <button type="button" disabled={busy !== null || !isElectron()} onClick={() => void exportRollerBom()}>导出滚筒BOM</button>
        </div>
      </section>
      {bomChoice ? (
        <div className="graph-image-modal" role="dialog" aria-modal="true" onClick={() => setBomChoice(null)}>
          <div className="workflow-excel-preview-panel" style={{ width: 520, maxWidth: "92vw" }} onClick={(event) => event.stopPropagation()}>
            <div className="workflow-excel-preview-header">
              <div>
                <div style={{ fontWeight: 700 }}>{bomChoice === "part" ? "导出零件 BOM" : "导出喷漆 BOM"}</div>
                <div className="toolbar-muted" style={{ marginTop: 4 }}>选择普通清单、带备料数量，或只导出零备料项目。</div>
              </div>
              <button type="button" onClick={() => setBomChoice(null)}>取消</button>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", marginTop: 18 }}>
              <button type="button" onClick={() => {
                const choice = bomChoice;
                setBomChoice(null);
                void runRegisteredBomExport(
                  choice === "part" ? "export_bom_paint_unit_parts" : "export_bom_assembly_hierarchical",
                  choice === "part" ? "导出零件 BOM" : "导出喷漆 BOM",
                  choice === "part",
                );
              }}>普通导出</button>
              <button type="button" onClick={() => {
                const choice = bomChoice;
                setBomChoice(null);
                void runRegisteredBomExport(
                  choice === "part" ? "export_material_prep_bom" : "export_bom_assembly_hierarchical_material_prep",
                  choice === "part" ? "导出带备料数量的零件 BOM" : "导出带备料数量的喷漆 BOM",
                );
              }}>添加备料列</button>
              <button type="button" className="primary" onClick={() => {
                const choice = bomChoice;
                setBomChoice(null);
                void runRegisteredBomExport(
                  choice === "part" ? "export_material_prep_zero_bom" : "export_paint_material_prep_zero_bom",
                  choice === "part" ? "导出零备料零件 BOM" : "导出零备料喷漆 BOM",
                );
              }}>只导出零备料</button>
            </div>
          </div>
        </div>
      ) : null}
      {hidePurchasedDialog ? (
        <div className="graph-image-modal" role="dialog" aria-modal="true" onClick={() => setHidePurchasedDialog(null)}>
          <div className="workflow-excel-preview-panel" style={{ width: 680, maxWidth: "94vw" }} onClick={(event) => event.stopPropagation()}>
            <div className="workflow-excel-preview-header">
              <div>
                <div style={{ fontWeight: 700 }}>隐藏全部外购件</div>
                <div className="toolbar-muted" style={{ marginTop: 4 }}>
                  共 {purchasedRows.length} 个外购件，应用后默认全部隐藏；勾选「继续显示」的项会保留在明细列表中。
                </div>
              </div>
              <button type="button" onClick={() => setHidePurchasedDialog(null)}>取消</button>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "10px 0" }}>
              <button
                type="button"
                onClick={() => setHidePurchasedDialog({ keep: new Set(purchasedRows.map((row) => normalizePartName(row.partName))) })}
              >
                全部继续显示
              </button>
              <button type="button" onClick={() => setHidePurchasedDialog({ keep: new Set() })}>全部隐藏</button>
              <span className="toolbar-muted">
                继续显示 {hidePurchasedDialog.keep.size} 个，隐藏 {Math.max(0, purchasedRows.length - hidePurchasedDialog.keep.size)} 个
              </span>
            </div>
            <div style={{ overflow: "auto", maxHeight: "50vh", border: "1px solid var(--border-color, #d8dde6)" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead style={{ position: "sticky", top: 0, zIndex: 1, background: "var(--panel-bg, #fff)" }}>
                  <tr><th style={{ width: 86 }}>继续显示</th><th style={{ width: 72 }}>缩略图</th><th>零件名称</th><th>规格</th><th style={{ width: 80 }}>BOM 数量</th></tr>
                </thead>
                <tbody>
                  {purchasedRows.map((row) => {
                    const nameKey = normalizePartName(row.partName);
                    return (
                      <tr
                        key={row.key}
                        onClick={() => toggleDialogKeepVisible(nameKey)}
                        style={{ cursor: "pointer" }}
                      >
                        <td style={{ textAlign: "center" }}>
                          <input
                            type="checkbox"
                            checked={hidePurchasedDialog.keep.has(nameKey)}
                            onClick={(event) => event.stopPropagation()}
                            onChange={() => toggleDialogKeepVisible(nameKey)}
                          />
                        </td>
                        <td style={{ textAlign: "center" }}><BomPartThumbnail row={row} epoch={thumbEpoch} onZoom={(url, title) => setPreviewThumb({ url, title })} /></td>
                        <td>{row.partName}</td>
                        <td>{row.dimension || "—"}</td>
                        <td style={{ textAlign: "center" }}>{row.quantity || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
              {purchasedHidden ? <button type="button" onClick={restorePurchased}>恢复全部显示</button> : null}
              <button type="button" className="primary" onClick={applyHidePurchased}>
                {purchasedHidden
                  ? "应用"
                  : `隐藏其余 ${Math.max(0, purchasedRows.length - hidePurchasedDialog.keep.size)} 个外购件`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {previewThumb ? (
        <div className="graph-image-modal" role="dialog" aria-modal="true" onClick={() => setPreviewThumb(null)}>
          <div
            className="graph-image-modal-inner"
            style={{ width: "auto", maxWidth: "92vw" }}
            onClick={(event) => event.stopPropagation()}
          >
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <div style={{ fontWeight: 700, wordBreak: "break-all" }}>{previewThumb.title}</div>
              <span style={{ flex: 1 }} />
              <button type="button" className="graph-image-close" onClick={() => setPreviewThumb(null)}>关闭</button>
            </div>
            <img
              src={previewThumb.url}
              alt={`${previewThumb.title} 大图`}
              style={{ width: "auto", maxWidth: "100%", height: "auto", maxHeight: "76vh", objectFit: "contain" }}
            />
          </div>
        </div>
      ) : null}
      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
