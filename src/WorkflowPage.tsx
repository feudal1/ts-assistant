import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEventHandler,
  type ClipboardEvent,
} from "react";
import {
  DEFAULT_ORDER_ROOT_DIR,
  pathLeafName,
  rehomeAbsolutePath,
  sanitizeFsDirBase,
} from "./orderFolderUtils";
import {
  CATEGORIES,
  coerceWorkflowOrder,
  emptyProjectItem,
  emptyWorkflowOrder,
  migrateLegacyProjectsToOrders,
  type WorkProjectItem,
  type WorkflowOrder,
} from "./types";
import { getChatApiUrl } from "./chatAssistantReply";
import { getElectronApi, isElectron } from "./electronApi";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import { loadState, saveState } from "./storage";
import { parseWorkProjectsXml, serializeWorkProjectsXml } from "./xmlCodec";
import {
  deleteWorkflowOrderImageFile,
  diskIdFromRef,
  migrateInlineWorkflowImagesToDisk,
  openImagePreviewWindow,
  persistWorkflowOrderImagesFromFiles,
  resolveWorkflowImageDataUrl,
  resolveWorkflowImageDisplayUrl,
} from "./workflowOrderImages";
import { requestWorkflowNamesFromImages } from "./workflowAiNameGenerate";

const DEFAULT_XML_FILENAME = "work_projects.xml";
const WORKFLOW_APPDATA_HINT = "AppData\\SolidWorksAddinStudy\\workflow_by_assembly";
const WORKFLOW_API_URL = import.meta.env.VITE_WORKFLOW_API_URL?.trim() ?? "";

type WorkflowRemotePayloadV1 = {
  version: 1;
  updatedAt: number;
  selectedIndex: number;
  addressReadMode: boolean;
  projects: WorkProjectItem[];
};

type WorkflowRemotePayloadV2 = {
  version: 2;
  updatedAt: number;
  selectedOrderIndex: number;
  selectedProjectIndex: number;
  addressReadMode: boolean;
  orders: WorkflowOrder[];
};

type WorkflowRemotePayload = WorkflowRemotePayloadV1 | WorkflowRemotePayloadV2;

function getWorkflowApiUrl() {
  if (WORKFLOW_API_URL) {
    return WORKFLOW_API_URL;
  }
  const chatApiUrl = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (!chatApiUrl) {
    return "";
  }
  return chatApiUrl.replace(/\/api\/chat$/i, "/api/workflow");
}

function clampProjectIndex(index: number, length: number): number {
  if (length <= 0) return -1;
  return Math.max(0, Math.min(index, length - 1));
}

/** SW 合并 workflow 时保留用户已填的项目名（与装配体文件名无关） */
function withProjectNamePreserved(
  merged: WorkProjectItem,
  previous: WorkProjectItem | undefined,
): WorkProjectItem {
  const prevName = (previous?.ProjectName ?? "").trim();
  if (prevName) {
    return { ...merged, ProjectName: prevName };
  }
  return merged;
}

/** 从插件返回的 XML + 刷新结果合并出一条项目记录（用于写入当前选中行） */
function buildProjectFromSwResponse(
  xmlText: string,
  assemblyPathFromRes: string | undefined,
): WorkProjectItem {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    const ap = typeof assemblyPathFromRes === "string" ? assemblyPathFromRes.trim() : "";
    return {
      ...emptyProjectItem("未命名项目"),
      ProjectAssemblyPath: ap,
    };
  }
  const list = parseWorkProjectsXml(trimmed);
  const base =
    list.length > 0
      ? {
          ...list[0]!,
          ProjectAssemblyPath:
            (list[0]!.ProjectAssemblyPath ?? "").trim() ||
            (typeof assemblyPathFromRes === "string" ? assemblyPathFromRes.trim() : ""),
        }
      : emptyProjectItem("未命名项目");
  const ap =
    (base.ProjectAssemblyPath ?? "").trim() ||
    (typeof assemblyPathFromRes === "string" ? assemblyPathFromRes.trim() : "");
  if (ap) {
    base.ProjectAssemblyPath = ap;
  }
  return base;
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

const MAX_ORDER_IMAGE_BYTES = 8 * 1024 * 1024;

export default function WorkflowPage() {
  const remoteInitDoneRef = useRef(false);
  const localPersistReadyRef = useRef(false);
  const [orders, setOrders] = useState<WorkflowOrder[]>(() => [
    emptyWorkflowOrder("默认订单"),
  ]);
  const [selectedOrderIndex, setSelectedOrderIndex] = useState(0);
  const [selectedProjectIndex, setSelectedProjectIndex] = useState(0);
  const [addressReadMode, setAddressReadMode] = useState(false);
  const [orderRootDir, setOrderRootDir] = useState(DEFAULT_ORDER_ROOT_DIR);
  const [prefillAssemblyOnNewProject, setPrefillAssemblyOnNewProject] =
    useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [remoteSyncStatus, setRemoteSyncStatus] = useState("未同步到项目文件");
  const [swBridgeStatus, setSwBridgeStatus] = useState(
    "SolidWorks 插件 HTTP：未检测",
  );
  const [swBridgeReady, setSwBridgeReady] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const orderImageInputRef = useRef<HTMLInputElement>(null);
  const [isReadingOrderImage, setIsReadingOrderImage] = useState(false);
  const [orderImageDisplayUrls, setOrderImageDisplayUrls] = useState<string[]>(
    [],
  );
  const [aiNamingBusy, setAiNamingBusy] = useState(false);
  const workflowApiUrl = getWorkflowApiUrl();
  const chatApiUrlForAi = getChatApiUrl();
  const ordersRef = useRef(orders);
  ordersRef.current = orders;

  const safeOrderIdx = clampProjectIndex(selectedOrderIndex, orders.length);
  const currentOrder =
    safeOrderIdx >= 0 && orders[safeOrderIdx] ? orders[safeOrderIdx]! : null;
  const projects =
    currentOrder?.projects?.length ? currentOrder.projects : [emptyProjectItem("当前装配体")];
  const safeIdx = clampProjectIndex(selectedProjectIndex, projects.length);
  const current = safeIdx >= 0 ? projects[safeIdx]! : null;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    if (!localPersistReadyRef.current) return;
    const oi = clampProjectIndex(selectedOrderIndex, orders.length);
    const projs =
      oi >= 0 && orders[oi]?.projects?.length
        ? orders[oi]!.projects
        : [emptyProjectItem("当前装配体")];
    const pi = clampProjectIndex(selectedProjectIndex, projs.length);
    void saveState({
      schemaVersion: 2,
      orders,
      selectedOrderIndex: oi,
      selectedProjectIndex: pi,
      addressReadMode,
      orderRootDir,
      prefillAssemblyOnNewProject,
    });
  }, [
    orders,
    selectedOrderIndex,
    selectedProjectIndex,
    addressReadMode,
    orderRootDir,
    prefillAssemblyOnNewProject,
  ]);

  const patchCurrent = useCallback((patch: Partial<WorkProjectItem>) => {
    setOrders((prev) => {
      const oi = clampProjectIndex(selectedOrderIndex, prev.length);
      if (oi < 0) return prev;
      const order = prev[oi]!;
      const pi = clampProjectIndex(selectedProjectIndex, order.projects.length);
      if (pi < 0) return prev;
      const nextProjects = [...order.projects];
      nextProjects[pi] = { ...nextProjects[pi]!, ...patch };
      const nextOrders = [...prev];
      nextOrders[oi] = { ...order, projects: nextProjects };
      return nextOrders;
    });
  }, [selectedOrderIndex, selectedProjectIndex]);

  const onImportXml: ChangeEventHandler<HTMLInputElement> = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const text = await f.text();
      const list = parseWorkProjectsXml(text);
      if (!list.length) {
        showToast("XML 中未解析到项目");
        return;
      }
      const normalized = list.map((one, i) => ({
        ...one,
        ProjectName: (one.ProjectName || "").trim() || `项目 ${i + 1}`,
      }));
      setOrders((prev) => {
        const oi = clampProjectIndex(selectedOrderIndex, prev.length);
        if (oi < 0) return prev;
        const next = [...prev];
        const ord = next[oi]!;
        next[oi] = { ...ord, projects: normalized };
        return next;
      });
      setSelectedProjectIndex(0);
      showToast(`已导入 XML 到当前订单（${normalized.length} 个项目）`);
    } catch (err) {
      showToast(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const exportXml = () => {
    try {
      const list = projects.length ? projects : [emptyProjectItem("当前装配体")];
      const xml = serializeWorkProjectsXml(list);
      const blob = new Blob([xml], { type: "application/xml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = DEFAULT_XML_FILENAME;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`已下载 ${DEFAULT_XML_FILENAME}`);
    } catch (err) {
      showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const refreshModelAndWorkflowFromSw = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法刷新。请启动插件或配置 VITE_SW_BRIDGE_URL。");
      return;
    }
    setSwBridgeStatus("正在刷新 BOM 与流程…");
    try {
      const res = await swBridgeRequest(
        { action: "refresh_model_and_workflow" },
        { userInitiated: true },
      );
      if (!res.success) {
        showToast(res.message || "刷新失败");
        setSwBridgeStatus(res.message || "刷新失败");
        return;
      }
      const xmlRes = await swBridgeRequest({ action: "get_work_projects_xml" });
      const xmlText =
        xmlRes.success && typeof xmlRes.workProjectsXml === "string"
          ? xmlRes.workProjectsXml.trim()
          : "";
      if (xmlText.length > 0) {
        const merged = buildProjectFromSwResponse(
          xmlText,
          typeof res.assemblyPath === "string" ? res.assemblyPath : undefined,
        );
        setOrders((prev) => {
          const oi = clampProjectIndex(selectedOrderIndex, prev.length);
          if (oi < 0) return prev;
          const order = prev[oi]!;
          const pi = clampProjectIndex(selectedProjectIndex, order.projects.length);
          const nextProjects = [...order.projects];
          if (nextProjects.length === 0) {
            return prev;
          }
          nextProjects[pi] = withProjectNamePreserved(merged, nextProjects[pi]);
          const nextOrders = [...prev];
          nextOrders[oi] = { ...order, projects: nextProjects };
          return nextOrders;
        });
      }
      showToast(res.message || "已刷新模型并更新流程");
      setSwBridgeStatus("SolidWorks 插件：已刷新出图与流程");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg);
      setSwBridgeStatus(msg);
    }
  }, [selectedOrderIndex, selectedProjectIndex, showToast]);

  const pullActiveAssemblyFromSw = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast(
        "无 SolidWorks 桥：请启动 SolidWorks 插件（HTTP 8789）或运行 npm run dev:api / dev:web+sw。",
      );
      return;
    }
    try {
      const res = await swBridgeRequest({ action: "get_active_assembly_path" });
      if (!res.success) {
        showToast(res.message || "读取失败");
        return;
      }
      const p =
        typeof res.assemblyPath === "string" ? res.assemblyPath.trim() : "";
      if (!p) {
        showToast(res.message || "未获取到装配体路径");
        return;
      }
      patchCurrent({ ProjectAssemblyPath: p });
      setSwBridgeStatus("SolidWorks 插件：已连接并已读取当前装配体路径");
      showToast("已从 SolidWorks 填入当前装配体路径");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  }, [patchCurrent, showToast]);

  const addProject = useCallback(async () => {
    const api = getElectronApi();
    const root = orderRootDir.trim();
    const disk = Boolean(isElectron() && api?.mkdirUniqueChild && root);
    const oi = clampProjectIndex(selectedOrderIndex, ordersRef.current.length);
    if (oi < 0) return;
    let order = { ...ordersRef.current[oi]! };
    const newProjIndex = order.projects.length;
    const projLabel = `新项目 ${newProjIndex + 1}`;

    if (disk) {
      if (!api) return;
      if (!order.orderDiskPath?.trim()) {
        const resO = await api.mkdirUniqueChild(root, order.orderName);
        if (!resO.ok || !resO.path) {
          showToast(!resO.ok ? resO.error : "无法创建订单文件夹");
          return;
        }
        order = { ...order, orderDiskPath: resO.path };
      }
      const basePath = order.orderDiskPath!.trim();
      const resP = await api.mkdirUniqueChild(basePath, projLabel);
      if (!resP.ok || !resP.path) {
        showToast(!resP.ok ? resP.error : "无法创建项目文件夹");
        return;
      }
      const newItem = emptyProjectItem(projLabel);
      newItem.projectDiskPath = resP.path;
      if (prefillAssemblyOnNewProject && api.pathJoin) {
        const leaf =
          pathLeafName(resP.path) || sanitizeFsDirBase(projLabel);
        newItem.ProjectAssemblyPath = await api.pathJoin(
          resP.path,
          `${leaf}.SLDASM`,
        );
      }
      setOrders((prev) => {
        const i = prev.findIndex((o) => o.id === order.id);
        if (i < 0) return prev;
        const ord = {
          ...prev[i]!,
          ...order,
          projects: [...prev[i]!.projects, newItem],
        };
        const next = [...prev];
        next[i] = ord;
        return next;
      });
      setSelectedProjectIndex(newProjIndex);
      return;
    }

    setOrders((prev) => {
      const idx = clampProjectIndex(selectedOrderIndex, prev.length);
      if (idx < 0) return prev;
      const ord = prev[idx]!;
      const nextProjects = [...ord.projects, emptyProjectItem(projLabel)];
      const nextOrders = [...prev];
      nextOrders[idx] = { ...ord, projects: nextProjects };
      return nextOrders;
    });
    setSelectedProjectIndex(newProjIndex);
  }, [
    orderRootDir,
    prefillAssemblyOnNewProject,
    selectedOrderIndex,
    showToast,
  ]);

  const removeCurrentProject = useCallback(() => {
    if (projects.length <= 1) {
      showToast("至少保留一个项目");
      return;
    }
    setOrders((prev) => {
      const oi = clampProjectIndex(selectedOrderIndex, prev.length);
      if (oi < 0) return prev;
      const order = prev[oi]!;
      if (order.projects.length <= 1) return prev;
      const idx = clampProjectIndex(selectedProjectIndex, order.projects.length);
      const nextProjects = order.projects.filter((_, i) => i !== idx);
      const nextOrders = [...prev];
      nextOrders[oi] = { ...order, projects: nextProjects };
      setSelectedProjectIndex(Math.max(0, Math.min(idx, nextProjects.length - 1)));
      return nextOrders;
    });
  }, [projects.length, selectedOrderIndex, selectedProjectIndex, showToast]);

  const addOrder = useCallback(async () => {
    const prev = ordersRef.current;
    const label = `新订单 ${prev.length + 1}`;
    let newOrder = emptyWorkflowOrder(label);
    const api = getElectronApi();
    const root = orderRootDir.trim();
    if (isElectron() && api?.mkdirUniqueChild && root) {
      const res = await api.mkdirUniqueChild(root, newOrder.orderName);
      if (res.ok && res.path) {
        newOrder = { ...newOrder, orderDiskPath: res.path };
      } else if (!res.ok) {
        showToast(res.error || "创建订单文件夹失败");
      }
    }
    const newIdx = prev.length;
    setOrders((p) => [...p, newOrder]);
    setSelectedOrderIndex(newIdx);
    setSelectedProjectIndex(0);
  }, [orderRootDir, showToast]);

  const removeCurrentOrder = useCallback(() => {
    if (orders.length <= 1) {
      showToast("至少保留一个订单");
      return;
    }
    const oi = clampProjectIndex(selectedOrderIndex, orders.length);
    const doomed = orders[oi];
    if (doomed?.orderImages?.length) {
      for (const ref of doomed.orderImages) {
        void deleteWorkflowOrderImageFile(ref);
      }
    }
    setOrders((prev) => {
      if (prev.length <= 1) return prev;
      const idx = clampProjectIndex(selectedOrderIndex, prev.length);
      const next = prev.filter((_, i) => i !== idx);
      setSelectedOrderIndex(Math.max(0, Math.min(idx, next.length - 1)));
      setSelectedProjectIndex(0);
      return next;
    });
  }, [orders, selectedOrderIndex, showToast]);

  const patchCurrentOrderName = useCallback((orderName: string) => {
    setOrders((prev) => {
      const oi = clampProjectIndex(selectedOrderIndex, prev.length);
      if (oi < 0) return prev;
      const next = [...prev];
      next[oi] = { ...next[oi]!, orderName };
      return next;
    });
  }, [selectedOrderIndex]);

  const renameOrderDiskFolderToMatchName = useCallback(
    async (orderId: string, orderNameForFolder: string) => {
      const api = getElectronApi();
      if (!isElectron() || !api?.renameOrderDirectory) return;
      const ord = ordersRef.current.find((o) => o.id === orderId);
      const disk = ord?.orderDiskPath?.trim();
      if (!disk) return;
      const res = await api.renameOrderDirectory(disk, orderNameForFolder);
      if (!res.ok) {
        showToast(res.error || "重命名订单文件夹失败");
        return;
      }
      if (res.path && res.path !== disk) {
        setOrders((prev) => {
          const i = prev.findIndex((o) => o.id === orderId);
          if (i < 0) return prev;
          const next = [...prev];
          next[i] = { ...next[i]!, orderDiskPath: res.path };
          return next;
        });
      }
    },
    [showToast],
  );

  const renameProjectDiskFolderToMatchName = useCallback(
    async (orderId: string, projectIndex: number, projectNameForFolder: string) => {
      const api = getElectronApi();
      if (!isElectron() || !api?.renameOrderDirectory) return;
      const order = ordersRef.current.find((o) => o.id === orderId);
      const proj = order?.projects[projectIndex];
      const oldDisk = proj?.projectDiskPath?.trim();
      if (!oldDisk) return;
      const res = await api.renameOrderDirectory(oldDisk, projectNameForFolder);
      if (!res.ok) {
        showToast(res.error || "重命名项目文件夹失败");
        return;
      }
      const newDisk = res.path;
      const asmIn =
        typeof proj?.ProjectAssemblyPath === "string"
          ? proj.ProjectAssemblyPath.trim()
          : "";
      const newAsm = rehomeAbsolutePath(oldDisk, newDisk, asmIn);
      setOrders((prev) => {
        const oi = prev.findIndex((o) => o.id === orderId);
        if (oi < 0) return prev;
        const ord = prev[oi]!;
        if (!ord.projects[projectIndex]) return prev;
        const nextProjs = [...ord.projects];
        nextProjs[projectIndex] = {
          ...nextProjs[projectIndex]!,
          projectDiskPath: newDisk,
          ProjectAssemblyPath: newAsm,
        };
        const next = [...prev];
        next[oi] = { ...ord, projects: nextProjs };
        return next;
      });
    },
    [showToast],
  );

  const removeOrderImage = useCallback(
    (imageIndex: number) => {
      setOrders((prev) => {
        const oi = clampProjectIndex(selectedOrderIndex, prev.length);
        if (oi < 0) return prev;
        const order = prev[oi]!;
        const imgs = [...(order.orderImages ?? [])];
        const removed = imgs[imageIndex];
        if (removed) void deleteWorkflowOrderImageFile(removed);
        imgs.splice(imageIndex, 1);
        const next = [...prev];
        next[oi] = { ...order, orderImages: imgs };
        return next;
      });
    },
    [selectedOrderIndex],
  );

  const appendOrderImagesFromFiles = useCallback(
    async (files: ReadonlyArray<File>, targetOi: number) => {
      const accepted: File[] = [];
      for (const f of files) {
        if (f.size > MAX_ORDER_IMAGE_BYTES) {
          showToast(
            `跳过过大文件（>${Math.round(MAX_ORDER_IMAGE_BYTES / 1024 / 1024)}MB）：${f.name || "未命名"}`,
          );
          continue;
        }
        accepted.push(f);
      }
      if (!accepted.length) return;
      let added: string[] = [];
      try {
        added = await persistWorkflowOrderImagesFromFiles(accepted);
      } catch {
        showToast("图片读取或保存失败");
        return;
      }
      if (!added.length) return;
      setOrders((prev) => {
        const oi = clampProjectIndex(targetOi, prev.length);
        if (oi < 0) return prev;
        const order = prev[oi]!;
        const next = [...prev];
        next[oi] = {
          ...order,
          orderImages: [...(order.orderImages ?? []), ...added],
        };
        return next;
      });
      showToast(`已添加 ${added.length} 张图片`);
    },
    [showToast],
  );

  const orderImageRefs = currentOrder?.orderImages ?? [];
  const orderImagesFingerprint = orderImageRefs.join("\u0001");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const urls = await Promise.all(
        orderImageRefs.map((r) => resolveWorkflowImageDisplayUrl(r)),
      );
      if (!cancelled) setOrderImageDisplayUrls(urls);
    })();
    return () => {
      cancelled = true;
    };
  }, [currentOrder?.id, orderImagesFingerprint]);

  const openOrderImageViewer = useCallback((ref: string) => {
    const api = getElectronApi();
    const did = diskIdFromRef(ref);
    if (did && api?.openWorkflowOrderImageFullscreen) {
      void api.openWorkflowOrderImageFullscreen(did);
      return;
    }
    void (async () => {
      const url = await resolveWorkflowImageDisplayUrl(ref);
      openImagePreviewWindow(url);
    })();
  }, []);

  const generateNamesFromAi = useCallback(async () => {
    const refs = currentOrder?.orderImages ?? [];
    if (!refs.length) {
      showToast("请先添加订单附图");
      return;
    }
    if (!getChatApiUrl()) {
      showToast("未配置 VITE_CHAT_API_URL");
      return;
    }
    setAiNamingBusy(true);
    try {
      const dataUrls: string[] = [];
      for (const ref of refs.slice(0, 8)) {
        dataUrls.push(await resolveWorkflowImageDataUrl(ref));
      }
      const { orderName, projectName } =
        await requestWorkflowNamesFromImages(dataUrls);
      if (orderName.trim()) {
        const oid = currentOrder?.id;
        patchCurrentOrderName(orderName);
        if (oid) void renameOrderDiskFolderToMatchName(oid, orderName.trim());
      }
      if (projectName.trim() && current && currentOrder?.id) {
        const pi = selectedProjectIndex;
        patchCurrent({ ProjectName: projectName.trim() } as Partial<WorkProjectItem>);
        void renameProjectDiskFolderToMatchName(
          currentOrder.id,
          pi,
          projectName.trim(),
        );
      }
      if (!orderName.trim() && !projectName.trim()) {
        showToast("AI 未返回有效的订单名称或项目名称");
      } else {
        showToast("已填入 AI 生成的名称（可在上方修改）");
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setAiNamingBusy(false);
    }
  }, [
    current,
    currentOrder?.id,
    currentOrder?.orderImages,
    patchCurrent,
    patchCurrentOrderName,
    renameOrderDiskFolderToMatchName,
    renameProjectDiskFolderToMatchName,
    selectedProjectIndex,
    showToast,
  ]);

  const onOrderImagesPick: ChangeEventHandler<HTMLInputElement> = useCallback(
    async (e) => {
      const files = e.target.files;
      e.target.value = "";
      if (!files?.length || !currentOrder) return;
      const targetOi = clampProjectIndex(selectedOrderIndex, orders.length);
      await appendOrderImagesFromFiles(Array.from(files), targetOi);
    },
    [
      appendOrderImagesFromFiles,
      currentOrder,
      orders.length,
      selectedOrderIndex,
    ],
  );

  /** 与「待做任务」页相同的剪贴板解析：按 image/* 取第一项 */
  const handleOrderImagePaste = useCallback(
    async (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const imageItem = Array.from(event.clipboardData.items).find((item) =>
        item.type.startsWith("image/"),
      );
      if (!imageItem) {
        return;
      }
      const file = imageItem.getAsFile();
      if (!file) {
        return;
      }
      event.preventDefault();
      if (!currentOrder) return;
      const targetOi = clampProjectIndex(selectedOrderIndex, orders.length);
      if (targetOi < 0) return;
      try {
        setIsReadingOrderImage(true);
        await appendOrderImagesFromFiles([file], targetOi);
      } catch {
        showToast("图片读取失败，请重试");
      } finally {
        setIsReadingOrderImage(false);
      }
    },
    [
      appendOrderImagesFromFiles,
      currentOrder,
      orders.length,
      selectedOrderIndex,
      showToast,
    ],
  );

  const handlePathActivate = useCallback(
    async (field: keyof WorkProjectItem, pathKind: "file" | "folder") => {
      const raw = current?.[field];
      const path = typeof raw === "string" ? raw.trim() : "";
      if (addressReadMode) {
        if (!path) {
          showToast("请先填写路径");
          return;
        }
        const api = getElectronApi();
        if (isElectron() && api) {
          try {
            if (pathKind === "file") {
              api.showItemInFolder(path);
              showToast("已在资源管理器中定位");
            } else {
              const err = await api.openPath(path);
              showToast(err ? `打开失败：${err}` : "已打开文件夹");
            }
          } catch (err) {
            showToast(
              `打开失败：${err instanceof Error ? err.message : String(err)}`,
            );
          }
          return;
        }
        void copyText(path).then((ok) =>
          showToast(
            ok ? "已复制路径到剪贴板，可在资源管理器地址栏粘贴打开" : "复制失败",
          ),
        );
        return;
      }
      const api = getElectronApi();
      if (isElectron() && api) {
        try {
          if (pathKind === "file") {
            const picked = await api.openFile({
              title: "选择文件",
              filters: [{ name: "所有文件", extensions: ["*"] }],
            });
            if (picked) {
              patchCurrent({ [field]: picked } as Partial<WorkProjectItem>);
            }
          } else {
            const picked = await api.openDirectory({ title: "选择文件夹" });
            if (picked) {
              patchCurrent({ [field]: picked } as Partial<WorkProjectItem>);
            }
          }
        } catch (err) {
          showToast(
            `选择路径失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
        return;
      }
      const suggestion =
        pathKind === "file"
          ? "请输入文件完整路径（浏览器无法像插件那样弹出系统文件框）。可从资源管理器地址栏复制。"
          : "请输入文件夹完整路径，可从资源管理器地址栏复制。";
      showToast(suggestion);
    },
    [addressReadMode, current, patchCurrent, showToast],
  );

  const statusRight = !current
    ? "请先在 SolidWorks 打开已保存的装配体并同步绑定路径"
    : addressReadMode
      ? "地址模式: 读取（点击地址框可复制路径）"
      : "地址模式: 写入（点击地址框查看填写说明）";

  function buildRemotePayload(): WorkflowRemotePayloadV2 {
    const oi = clampProjectIndex(selectedOrderIndex, orders.length);
    const projs =
      oi >= 0 && orders[oi]?.projects?.length
        ? orders[oi]!.projects
        : [emptyProjectItem("当前装配体")];
    const pi = clampProjectIndex(selectedProjectIndex, projs.length);
    return {
      version: 2,
      updatedAt: Date.now(),
      selectedOrderIndex: orders.length ? oi : 0,
      selectedProjectIndex: projs.length ? pi : 0,
      addressReadMode,
      orders,
    };
  }

  async function saveToProjectFile(options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;
    if (!workflowApiUrl) {
      if (!silent) {
        setRemoteSyncStatus("未配置流程接口地址");
      }
      return;
    }
    try {
      const payload = buildRemotePayload();
      const res = await fetch(workflowApiUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || `HTTP ${res.status}`);
      }
      setRemoteSyncStatus(
        silent
          ? `已自动同步（${new Date().toLocaleTimeString()}）`
          : `已保存到项目文件（${new Date().toLocaleTimeString()}）`,
      );
    } catch (error) {
      if (!silent) {
        setRemoteSyncStatus(`保存失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  async function loadFromProjectFile(options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;
    if (!workflowApiUrl) {
      if (!silent) {
        setRemoteSyncStatus("未配置流程接口地址");
      }
      return;
    }
    try {
      const res = await fetch(workflowApiUrl);
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || `HTTP ${res.status}`);
      }
      const payload = JSON.parse(text) as WorkflowRemotePayload;
      if (payload.version === 2 && Array.isArray(payload.orders)) {
        const list = payload.orders.map((o) => coerceWorkflowOrder(o as Partial<WorkflowOrder>));
        if (list.length) {
          const oi = clampProjectIndex(payload.selectedOrderIndex ?? 0, list.length);
          const pi = clampProjectIndex(
            payload.selectedProjectIndex ?? 0,
            list[oi]!.projects.length,
          );
          setOrders(list);
          setSelectedOrderIndex(oi);
          setSelectedProjectIndex(pi);
        } else {
          setOrders([emptyWorkflowOrder("默认订单")]);
          setSelectedOrderIndex(0);
          setSelectedProjectIndex(0);
        }
      } else if (Array.isArray((payload as WorkflowRemotePayloadV1).projects)) {
        const v1 = payload as WorkflowRemotePayloadV1;
        const migrated = migrateLegacyProjectsToOrders(
          v1.projects as Partial<WorkProjectItem>[],
          v1.selectedIndex ?? 0,
        );
        setOrders(migrated.orders);
        setSelectedOrderIndex(migrated.selectedOrderIndex);
        setSelectedProjectIndex(migrated.selectedProjectIndex);
      } else {
        setOrders([emptyWorkflowOrder("默认订单")]);
        setSelectedOrderIndex(0);
        setSelectedProjectIndex(0);
      }
      setAddressReadMode(Boolean(payload.addressReadMode));
      setRemoteSyncStatus(
        silent
          ? `已自动加载项目文件（${new Date().toLocaleTimeString()}）`
          : `已从项目文件加载（${new Date().toLocaleTimeString()}）`,
      );
    } catch (error) {
      if (!silent) {
        setRemoteSyncStatus(`加载失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      const loaded = await loadState();
      if (cancelled) return;
      let restoredOrder = 0;
      let restoredProject = 0;
      if (loaded?.orders?.length) {
        restoredOrder = clampProjectIndex(
          loaded.selectedOrderIndex ?? 0,
          loaded.orders.length,
        );
        restoredProject = clampProjectIndex(
          loaded.selectedProjectIndex ?? 0,
          loaded.orders[restoredOrder]!.projects.length,
        );
        const coerced = loaded.orders.map((o) => coerceWorkflowOrder(o));
        const migrated = await Promise.all(
          coerced.map(async (o) => ({
            ...o,
            orderImages: await migrateInlineWorkflowImagesToDisk(o.orderImages),
          })),
        );
        setOrders(migrated);
        setSelectedOrderIndex(restoredOrder);
        setSelectedProjectIndex(restoredProject);
        setAddressReadMode(!!loaded.addressReadMode);
        setOrderRootDir(loaded.orderRootDir ?? DEFAULT_ORDER_ROOT_DIR);
        setPrefillAssemblyOnNewProject(loaded.prefillAssemblyOnNewProject !== false);
      }

      let loadedFromSw = false;
      if (isSwBridgeAvailable()) {
        try {
          const ping = await swBridgeRequest({ action: "ping" });
          if (ping.success) {
            setSwBridgeStatus(
              isElectron()
                ? "SolidWorks 插件：已连接（本机 HTTP）"
                : "SolidWorks 插件：已连接（经 chat-proxy → 插件 HTTP）",
            );
            const boundRes = await swBridgeRequest({
              action: "get_bound_assembly",
            });
            const bound =
              typeof boundRes.boundAssemblyPath === "string"
                ? boundRes.boundAssemblyPath.trim()
                : "";

            const xmlRes = await swBridgeRequest({
              action: "get_work_projects_xml",
            });
            const xmlText =
              xmlRes.success && typeof xmlRes.workProjectsXml === "string"
                ? xmlRes.workProjectsXml.trim()
                : "";

            if (xmlText.length > 0) {
              const merged = buildProjectFromSwResponse(xmlText, bound || undefined);
              setOrders((prev) => {
                const base =
                  prev.length > 0
                    ? prev.map((o) => ({
                        ...o,
                        projects: o.projects.map((p) => ({ ...p })),
                      }))
                    : [emptyWorkflowOrder("默认订单")];
                const oi = clampProjectIndex(restoredOrder, base.length);
                const order = base[oi]!;
                let nextProjects = [...order.projects];
                if (nextProjects.length === 0) {
                  nextProjects = [emptyProjectItem("当前装配体")];
                }
                const pi = clampProjectIndex(restoredProject, nextProjects.length);
                nextProjects[pi] = withProjectNamePreserved(merged, nextProjects[pi]);
                const nextOrders = [...base];
                nextOrders[oi] = { ...order, projects: nextProjects };
                return nextOrders;
              });
              loadedFromSw = true;
            } else if (bound) {
              const item = {
                ...emptyProjectItem("未命名项目"),
                ProjectAssemblyPath: bound,
              };
              setOrders((prev) => {
                const base =
                  prev.length > 0
                    ? prev.map((o) => ({
                        ...o,
                        projects: o.projects.map((p) => ({ ...p })),
                      }))
                    : [emptyWorkflowOrder("默认订单")];
                const oi = clampProjectIndex(restoredOrder, base.length);
                const order = base[oi]!;
                let nextProjects = [...order.projects];
                if (nextProjects.length === 0) {
                  nextProjects = [emptyProjectItem("当前装配体")];
                }
                const pi = clampProjectIndex(restoredProject, nextProjects.length);
                nextProjects[pi] = withProjectNamePreserved(item, nextProjects[pi]);
                const nextOrders = [...base];
                nextOrders[oi] = { ...order, projects: nextProjects };
                return nextOrders;
              });
              loadedFromSw = true;
            }
          } else {
            setSwBridgeStatus(
              `SolidWorks 插件：${ping.message || "ping 未成功"}`,
            );
          }
        } catch (err) {
          setSwBridgeStatus(
            `SolidWorks：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } else if (isElectron()) {
        setSwBridgeStatus(
          "Electron 未暴露 swCommandBridge，且未配置可用的本机 HTTP 代理（VITE_SW_BRIDGE_URL）",
        );
      } else {
        setSwBridgeStatus(
          "浏览器模式：请运行 npm run dev:api 或设置 VITE_CHAT_API_URL / VITE_SW_BRIDGE_URL；亦可手动导出/导入 XML",
        );
      }

      if (!loadedFromSw && workflowApiUrl) {
        await loadFromProjectFile({ silent: true });
      }
      if (!cancelled) {
        remoteInitDoneRef.current = true;
        localPersistReadyRef.current = true;
        setSwBridgeReady(true);
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [workflowApiUrl]);

  useEffect(() => {
    if (!workflowApiUrl || !remoteInitDoneRef.current) {
      return;
    }
    void saveToProjectFile({ silent: true });
  }, [orders, selectedOrderIndex, selectedProjectIndex, addressReadMode, workflowApiUrl]);

  useEffect(() => {
    if (!localPersistReadyRef.current || !swBridgeReady) return;
    if (!isSwBridgeAvailable()) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const oi = clampProjectIndex(selectedOrderIndex, orders.length);
          const ord = oi >= 0 ? orders[oi] : null;
          const list =
            ord?.projects?.length ? ord.projects : [emptyProjectItem("当前装配体")];
          const cur = clampProjectIndex(selectedProjectIndex, list.length);
          const asm = (list[cur]?.ProjectAssemblyPath ?? "").trim();
          const ar = await swBridgeRequest({
            action: "set_bound_assembly",
            boundAssemblyPath: asm,
          });
          if (!ar.success) {
            setSwBridgeStatus(`同步绑定装配体失败：${ar.message}`);
            return;
          }
          const xml = serializeWorkProjectsXml(list);
          const wr = await swBridgeRequest({
            action: "set_work_projects_xml",
            workProjectsXml: xml,
          });
          if (!wr.success) {
            setSwBridgeStatus(`同步插件失败：${wr.message}`);
            return;
          }
          setSwBridgeStatus("SolidWorks 插件：已连接并已同步当前数据");
        } catch (err) {
          setSwBridgeStatus(
            `同步失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [orders, selectedOrderIndex, selectedProjectIndex, swBridgeReady]);

  return (
    <div className="workflow-shell workflow-shell--page-scroll">
      <header className="header-panel workflow-toolbar">
        <button type="button" onClick={() => fileRef.current?.click()}>
          导入 XML
        </button>
        <button type="button" onClick={exportXml}>
          导出 {DEFAULT_XML_FILENAME}
        </button>
        {isSwBridgeAvailable() ? (
          <button
            type="button"
            onClick={() => void refreshModelAndWorkflowFromSw()}
          >
            刷新模型
          </button>
        ) : null}
        <span className="toolbar-muted">{statusRight}</span>
        <span className="toolbar-muted">{remoteSyncStatus}</span>
        <span className="toolbar-muted">{swBridgeStatus}</span>
        <input
          ref={fileRef}
          className="hidden-input"
          type="file"
          accept=".xml,application/xml,text/xml"
          onChange={onImportXml}
        />
      </header>

      <section
        className="workflow-disk-settings"
        style={{
          padding: "8px 12px",
          borderBottom: "1px solid var(--border-subtle, #2a2a2a)",
          display: "flex",
          flexWrap: "wrap",
          gap: "10px 16px",
          alignItems: "center",
        }}
      >
        <span className="caption" style={{ fontWeight: 600 }}>
          订单磁盘
        </span>
        <label
          className="caption"
          style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: 0 }}
        >
          订单根目录
          <input
            type="text"
            spellCheck={false}
            value={orderRootDir}
            onChange={(e) => setOrderRootDir(e.target.value)}
            placeholder={DEFAULT_ORDER_ROOT_DIR}
            style={{ minWidth: 280 }}
            title="新建订单时在此路径下创建子文件夹；留空则仅记录订单不写磁盘"
          />
        </label>
        {isElectron() ? (
          <button
            type="button"
            onClick={() =>
              void (async () => {
                const api = getElectronApi();
                if (!api?.openDirectory) return;
                const picked = await api.openDirectory({
                  title: "选择订单根目录",
                  defaultPath: orderRootDir.trim() || DEFAULT_ORDER_ROOT_DIR,
                });
                if (picked) setOrderRootDir(picked);
              })()
            }
          >
            浏览…
          </button>
        ) : null}
        <label
          className="caption"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0 }}
        >
          <input
            type="checkbox"
            checked={prefillAssemblyOnNewProject}
            onChange={(e) => setPrefillAssemblyOnNewProject(e.target.checked)}
          />
          新建项目时预填装配体路径（项目文件夹内「文件夹名.SLDASM」）
        </label>
        {currentOrder?.orderDiskPath ? (
          <span className="toolbar-muted" title={currentOrder.orderDiskPath}>
            当前订单文件夹：{currentOrder.orderDiskPath}
          </span>
        ) : isElectron() && orderRootDir.trim() ? (
          <span className="toolbar-muted">
            当前订单尚无磁盘根文件夹（保存订单名称后点「新建项目」将按需创建）
          </span>
        ) : null}
      </section>

      <div className="main-split workflow-single-column">
        <section className="detail-panel" style={{ gridColumn: "1 / -1" }}>
          <div
            className="asm-toolbar"
            style={{ flexWrap: "wrap", gap: 8, alignItems: "center" }}
          >
            <label
              className="caption"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                margin: 0,
              }}
            >
              订单名称
              <input
                type="text"
                disabled={!currentOrder}
                placeholder="如客户单号或内部编号"
                value={currentOrder?.orderName ?? ""}
                onChange={(e) => patchCurrentOrderName(e.target.value)}
                onBlur={() => {
                  if (!currentOrder?.id) return;
                  void renameOrderDiskFolderToMatchName(
                    currentOrder.id,
                    currentOrder.orderName ?? "",
                  );
                }}
                style={{ minWidth: 140 }}
              />
            </label>
            <label
              className="caption"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                margin: 0,
              }}
            >
              切换订单
              <select
                value={safeOrderIdx >= 0 ? safeOrderIdx : 0}
                onChange={(e) => {
                  setSelectedOrderIndex(Number(e.target.value));
                  setSelectedProjectIndex(0);
                }}
              >
                {orders.map((o, i) => (
                  <option key={o.id} value={i}>
                    {(o.orderName || "").trim() || `订单 ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => void addOrder()}>
              新建订单
            </button>
            <button
              type="button"
              disabled={orders.length <= 1}
              onClick={() => void removeCurrentOrder()}
            >
              删除当前订单
            </button>
            <label
              className="caption"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                margin: 0,
              }}
            >
              项目名称
              <input
                type="text"
                disabled={!current}
                placeholder="自定义名称（与装配体无关）"
                value={current?.ProjectName ?? ""}
                onChange={(e) =>
                  current &&
                  patchCurrent({
                    ProjectName: e.target.value,
                  } as Partial<WorkProjectItem>)
                }
                onBlur={() => {
                  if (!currentOrder?.id || !current) return;
                  void renameProjectDiskFolderToMatchName(
                    currentOrder.id,
                    selectedProjectIndex,
                    current.ProjectName ?? "",
                  );
                }}
                style={{ minWidth: 160 }}
              />
            </label>
            <label
              className="caption"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                margin: 0,
              }}
            >
              是否完成
              <select
                disabled={!current}
                value={current?.ProjectCompleted ? "1" : "0"}
                onChange={(e) =>
                  current &&
                  patchCurrent({
                    ProjectCompleted: e.target.value === "1",
                  } as Partial<WorkProjectItem>)
                }
              >
                <option value="0">未完成</option>
                <option value="1">已完成</option>
              </select>
            </label>
            <label
              className="caption"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                margin: 0,
              }}
            >
              切换项目
              <select
                value={safeIdx >= 0 ? safeIdx : 0}
                onChange={(e) => setSelectedProjectIndex(Number(e.target.value))}
              >
                {projects.map((p, i) => (
                  <option key={i} value={i}>
                    {(p.ProjectName || "").trim() || `项目 ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => void addProject()}>
              新建项目
            </button>
            <button
              type="button"
              disabled={projects.length <= 1}
              onClick={() => void removeCurrentProject()}
            >
              删除当前项目
            </button>
            <button
              type="button"
              onClick={() => {
                setAddressReadMode((v) => !v);
              }}
            >
              {addressReadMode ? "模式: 读取" : "模式: 写入"}
            </button>
          </div>

          <div className="detail-scroll">
            <div className="category-block">
              <h3>订单附图</h3>
              <p className="toolbar-muted" style={{ marginTop: 0 }}>
                附在当前订单上，便于留存合同截图、技术要求等；不写入 SolidWorks XML。
                {isElectron()
                  ? " 桌面版附图落在本机 AppData（应用缓存/workflow-order-images），JSON 仅存 disk: 引用，体积小、不进仓库。"
                  : " 浏览器版仍以 data URL 存在本地存储。"}
                粘贴：点击下方框后 Ctrl+V。点击查看缩略图可在较大新窗口预览（桌面版）。
              </p>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  alignItems: "center",
                  marginBottom: 8,
                }}
              >
                <button
                  type="button"
                  disabled={
                    !currentOrder?.orderImages?.length ||
                    aiNamingBusy ||
                    !chatApiUrlForAi
                  }
                  onClick={() => void generateNamesFromAi()}
                >
                  {aiNamingBusy ? "AI 分析附图中…" : "AI 根据附图生成名称"}
                </button>
                {!chatApiUrlForAi ? (
                  <span className="toolbar-muted">
                    需配置 VITE_CHAT_API_URL；附图识别建议在服务端配置阿里云 DashScope（ALI_VISION_API_KEY
                    等），见 .env.example。
                  </span>
                ) : null}
              </div>
              <div className="todo-image-row">
                <label htmlFor="workflow-order-image-paste">
                  从剪贴板添加（在下方文本框粘贴）：
                </label>
                <textarea
                  id="workflow-order-image-paste"
                  className="todo-paste-box"
                  placeholder="点击这里后，按 Ctrl+V 粘贴图片"
                  disabled={!currentOrder || isReadingOrderImage}
                  onPaste={handleOrderImagePaste}
                />
                {isReadingOrderImage ? (
                  <span className="toolbar-muted">读取图片中…</span>
                ) : null}
              </div>
              <div className="workflow-order-images">
                {(currentOrder?.orderImages ?? []).map((_, idx) => (
                  <div
                    key={`order-${currentOrder?.id ?? "x"}-img-${idx}`}
                    className="workflow-order-image-card"
                  >
                    <button
                      type="button"
                      className="workflow-order-image-thumb-btn"
                      title="点击查看大图（桌面版新开较大窗口）"
                      onClick={() =>
                        openOrderImageViewer(
                          (currentOrder?.orderImages ?? [])[idx] ?? "",
                        )
                      }
                    >
                      <img
                        src={orderImageDisplayUrls[idx] ?? ""}
                        alt=""
                      />
                    </button>
                    <button
                      type="button"
                      disabled={!currentOrder}
                      onClick={() => removeOrderImage(idx)}
                    >
                      删除
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  disabled={!currentOrder || isReadingOrderImage}
                  onClick={() => orderImageInputRef.current?.click()}
                >
                  添加图片
                </button>
                <input
                  ref={orderImageInputRef}
                  className="hidden-input"
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={onOrderImagesPick}
                />
              </div>
            </div>

            <div className="category-block">
              <h3>当前订单 — 当前项目的装配体（SolidWorks 同步当前订单下的项目列表）</h3>
              <div className="field-grid">
                <label className="caption">装配体路径</label>
                <input
                  type="text"
                  disabled={!current}
                  value={current?.ProjectAssemblyPath ?? ""}
                  onChange={(e) =>
                    current &&
                    patchCurrent({
                      ProjectAssemblyPath: e.target.value,
                    } as Partial<WorkProjectItem>)
                  }
                  onClick={() =>
                    void handlePathActivate("ProjectAssemblyPath", "file")
                  }
                  onDoubleClick={() =>
                    void handlePathActivate("ProjectAssemblyPath", "file")
                  }
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter") {
                      ev.preventDefault();
                      void handlePathActivate("ProjectAssemblyPath", "file");
                    }
                  }}
                />
                {current ? (
                  <span
                    style={{
                      gridColumn: "1 / -1",
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 8,
                      alignItems: "center",
                    }}
                  >
                    {isElectron() ? (
                      <button
                        type="button"
                        onClick={() =>
                          void handlePathActivate("ProjectAssemblyPath", "file")
                        }
                      >
                        选择 .sldasm
                      </button>
                    ) : null}
                    {isSwBridgeAvailable() ? (
                      <button
                        type="button"
                        onClick={() => void pullActiveAssemblyFromSw()}
                      >
                        从 SW 读取当前装配体
                      </button>
                    ) : null}
                    {isElectron() ? (
                      <button
                        type="button"
                        onClick={() => {
                          const p = (current.ProjectAssemblyPath ?? "").trim();
                          if (!p) {
                            showToast("请先填写装配体路径");
                            return;
                          }
                          void getElectronApi()?.showItemInFolder(p);
                        }}
                      >
                        在资源管理器中显示
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </div>
            </div>

            <p className="toolbar-muted" style={{ marginTop: 0 }}>
              可先建多个「订单」，每个订单下再建多个「项目」。切换订单后，SolidWorks
              插件会同步当前订单内的整份项目 XML。同一订单内切换「当前项目」可分别填写装配体与各分类出图地址。Electron
              下可在上方设置「订单根目录」；新建订单时在该目录下创建唯一子文件夹（重名自动加
              (2)、(3)…），新建项目时在订单文件夹              下再建子文件夹，并可按选项预填装配体路径。修改订单名称后，在订单名称输入框失焦时会将磁盘上的订单文件夹同步重命名（目标名被占用则自动加后缀）。修改项目名称失焦时，若该项目有磁盘目录（由本应用新建），则同步重命名项目文件夹，并更新位于该目录下的装配体路径前缀。流程文件保存在插件 AppData（
              <code>{WORKFLOW_APPDATA_HINT}</code>）下的 <code>{DEFAULT_XML_FILENAME}</code>
              ，不再在零件/装配体目录旁创建「日志」文件夹。旧版仅项目列表的缓存会自动迁入为单订单。远程流程接口使用 version 2 载荷（含
              orders）。
            </p>
            {CATEGORIES.map((cat) => {
              const pathKey = cat.pathFields.path;
              const followKey = cat.pathFields.followUp;
              const pathVal = current?.[pathKey];
              const followVal = current?.[followKey];
              const pathStr = typeof pathVal === "string" ? pathVal : "";
              const followStr = typeof followVal === "string" ? followVal : "";
              const kind = cat.pathIsFile ? "file" : "folder";

              return (
                <div key={cat.key} className="category-block">
                  <h3>{cat.title}</h3>
                  <div className="field-grid">
                    <label className="caption">地址</label>
                    <input
                      type="text"
                      disabled={!current}
                      value={pathStr}
                      onChange={(e) =>
                        current &&
                        patchCurrent({ [pathKey]: e.target.value } as Partial<WorkProjectItem>)
                      }
                      onClick={() => void handlePathActivate(pathKey, kind)}
                      onDoubleClick={() => void handlePathActivate(pathKey, kind)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter") {
                          ev.preventDefault();
                          void handlePathActivate(pathKey, kind);
                        }
                      }}
                    />
                    <label className="caption">跟进</label>
                    <textarea
                      disabled={!current}
                      value={followStr}
                      onChange={(e) =>
                        current &&
                        patchCurrent({ [followKey]: e.target.value } as Partial<WorkProjectItem>)
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
