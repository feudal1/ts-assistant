import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEventHandler,
  type ClipboardEvent,
} from "react";
import {
  emptyProjectItem,
  emptyWorkflowOrder,
  type WorkProjectItem,
  type WorkflowOrder,
} from "./types";
import { getElectronApi, isElectron } from "./electronApi";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import { loadState, saveState } from "./storage";
import { parseWorkProjectsXml, serializeWorkProjectsXml } from "./xmlCodec";
import {
  defaultWorkflowMarkdown,
  mergeOrderFlowAtIndex,
  mergeSwProjectIntoPayload,
  parseWorkflowMarkdownOrJson,
  serializeOrderFlowMarkdown,
  serializeWorkflowMarkdown,
  type WorkflowMdPayload,
} from "./workflowMdCodec";
import {
  deleteWorkflowOrderImageFile,
  diskIdFromRef,
  migrateInlineWorkflowImagesToDisk,
  openImagePreviewWindow,
  persistWorkflowOrderImagesFromFiles,
  resolveWorkflowImageDataUrl,
  resolveWorkflowImageDisplayUrl,
} from "./workflowOrderImages";

const WORKFLOW_API_URL = import.meta.env.VITE_WORKFLOW_API_URL?.trim() ?? "";
const MAX_ORDER_IMAGE_BYTES = 8 * 1024 * 1024;

type EditorTab = "doc" | "flow";

function getWorkflowApiUrl() {
  if (WORKFLOW_API_URL) return WORKFLOW_API_URL;
  const chatApiUrl = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (!chatApiUrl) return "";
  return chatApiUrl.replace(/\/api\/chat$/i, "/api/workflow");
}

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(index, length - 1));
}

function initialPayload(): WorkflowMdPayload {
  return parseWorkflowMarkdownOrJson(defaultWorkflowMarkdown())!;
}

function buildProjectFromSwResponse(
  xmlText: string,
  assemblyPathFromRes: string | undefined,
): WorkProjectItem {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    const ap = typeof assemblyPathFromRes === "string" ? assemblyPathFromRes.trim() : "";
    return { ...emptyProjectItem("未命名项目"), ProjectAssemblyPath: ap };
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
  if (ap) base.ProjectAssemblyPath = ap;
  return base;
}

function projectsForSwSync(payload: WorkflowMdPayload): WorkProjectItem[] {
  const oi = clampIndex(payload.selectedOrderIndex, payload.orders.length);
  const order = payload.orders[oi];
  return order?.projects?.length ? order.projects : [emptyProjectItem("当前装配体")];
}

export default function WorkflowPage() {
  const remoteInitDoneRef = useRef(false);
  const localPersistReadyRef = useRef(false);
  const mdTextRef = useRef("");
  const skipRemoteSaveRef = useRef(false);
  const payloadRef = useRef<WorkflowMdPayload>(initialPayload());
  const orderImageInputRef = useRef<HTMLInputElement>(null);

  const [payload, setPayload] = useState<WorkflowMdPayload>(() => initialPayload());
  const [editorTab, setEditorTab] = useState<EditorTab>("doc");
  const [orderFlowMdText, setOrderFlowMdText] = useState(() =>
    serializeOrderFlowMarkdown(initialPayload().orders[0]!),
  );
  const [parseError, setParseError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [remoteSyncStatus, setRemoteSyncStatus] = useState("未同步");
  const [swBridgeStatus, setSwBridgeStatus] = useState("SolidWorks 插件：未检测");
  const [swBridgeReady, setSwBridgeReady] = useState(false);
  const [isReadingOrderImage, setIsReadingOrderImage] = useState(false);
  const [orderImageDisplayUrls, setOrderImageDisplayUrls] = useState<string[]>([]);

  const workflowApiUrl = getWorkflowApiUrl();
  payloadRef.current = payload;

  const selectedOrderIndex = clampIndex(payload.selectedOrderIndex, payload.orders.length);
  const currentOrder = payload.orders[selectedOrderIndex] ?? null;
  const orderImageRefs = currentOrder?.orderImages ?? [];
  const orderImagesFingerprint = orderImageRefs.join("\u0001");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const syncPayload = useCallback(
    (
      next: WorkflowMdPayload,
      options?: { skipRemote?: boolean; orderIndex?: number },
    ) => {
      if (options?.skipRemote) skipRemoteSaveRef.current = true;
      const oi = clampIndex(options?.orderIndex ?? next.selectedOrderIndex, next.orders.length);
      const withSelection: WorkflowMdPayload = { ...next, selectedOrderIndex: oi };
      setPayload(withSelection);
      payloadRef.current = withSelection;
      mdTextRef.current = serializeWorkflowMarkdown(withSelection);
      const order = withSelection.orders[oi];
      if (order) {
        setOrderFlowMdText(serializeOrderFlowMarkdown(order));
      }
      setParseError(null);
    },
    [],
  );

  const applyMdText = useCallback(
    (next: string, options?: { skipRemote?: boolean }) => {
      const parsed = parseWorkflowMarkdownOrJson(next);
      if (!parsed?.orders?.length) {
        setParseError("Markdown 格式无法解析，请检查标题与表格结构");
        return;
      }
      syncPayload(parsed, {
        skipRemote: options?.skipRemote,
        orderIndex: parsed.selectedOrderIndex,
      });
    },
    [syncPayload],
  );

  const patchCurrentOrder = useCallback(
    (patch: Partial<WorkflowOrder>) => {
      const oi = clampIndex(payloadRef.current.selectedOrderIndex, payloadRef.current.orders.length);
      const existing = payloadRef.current.orders[oi];
      if (!existing) return;
      const nextOrders = [...payloadRef.current.orders];
      nextOrders[oi] = { ...existing, ...patch };
      syncPayload({
        ...payloadRef.current,
        updatedAt: Date.now(),
        orders: nextOrders,
      });
    },
    [syncPayload],
  );

  const commitCurrentFlow = useCallback((): WorkflowMdPayload | null => {
    const merged = mergeOrderFlowAtIndex(
      payloadRef.current,
      payloadRef.current.selectedOrderIndex,
      orderFlowMdText,
    );
    if (!merged) {
      setParseError("流程 Markdown 无法解析，请检查标题与表格结构");
      return null;
    }
    payloadRef.current = merged;
    setPayload(merged);
    mdTextRef.current = serializeWorkflowMarkdown(merged);
    setParseError(null);
    return merged;
  }, [orderFlowMdText]);

  const selectOrder = useCallback(
    (index: number) => {
      if (index === payloadRef.current.selectedOrderIndex) return;
      if (editorTab === "flow") {
        const merged = commitCurrentFlow();
        if (!merged) {
          showToast("请先修正流程 Markdown 再切换订单");
          return;
        }
        syncPayload({ ...merged, selectedOrderIndex: index }, { orderIndex: index });
        return;
      }
      syncPayload({ ...payloadRef.current, selectedOrderIndex: index }, { orderIndex: index });
    },
    [commitCurrentFlow, editorTab, showToast, syncPayload],
  );

  const createOrder = useCallback(() => {
    const merged =
      editorTab === "flow" ? commitCurrentFlow() ?? payloadRef.current : payloadRef.current;
    const label = new Date().toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const newOrder = emptyWorkflowOrder(`新订单 ${label}`);
    const next: WorkflowMdPayload = {
      ...merged,
      updatedAt: Date.now(),
      orders: [...merged.orders, newOrder],
      selectedOrderIndex: merged.orders.length,
    };
    syncPayload(next);
    setEditorTab("doc");
    showToast("已创建新订单");
  }, [commitCurrentFlow, editorTab, showToast, syncPayload]);

  const deleteOrder = useCallback(
    (index: number) => {
      let merged = payloadRef.current;
      if (editorTab === "flow") {
        const committed = commitCurrentFlow();
        if (!committed) {
          showToast("请先修正流程 Markdown 再删除订单");
          return;
        }
        merged = committed;
      }
      const orders = merged.orders;
      if (index < 0 || index >= orders.length) return;
      const order = orders[index]!;
      const label = order.orderName || "（未命名订单）";
      if (
        !window.confirm(
          `确定删除订单「${label}」？\n仅从流程列表移除，不会删除磁盘上的订单文件夹。`,
        )
      ) {
        return;
      }
      for (const ref of order.orderImages ?? []) {
        void deleteWorkflowOrderImageFile(ref);
      }
      const nextOrders = orders.filter((_, i) => i !== index);
      let nextIndex = merged.selectedOrderIndex;
      if (nextOrders.length === 0) {
        nextIndex = 0;
      } else if (index === nextIndex) {
        nextIndex = Math.min(index, nextOrders.length - 1);
      } else if (index < nextIndex) {
        nextIndex -= 1;
      }
      syncPayload(
        {
          ...merged,
          updatedAt: Date.now(),
          orders: nextOrders,
          selectedOrderIndex: nextIndex,
        },
        { orderIndex: nextIndex },
      );
      showToast("已删除订单");
    },
    [commitCurrentFlow, editorTab, showToast, syncPayload],
  );

  const appendOrderImagesFromFiles = useCallback(
    async (files: ReadonlyArray<File>) => {
      const accepted: File[] = [];
      for (const f of files) {
        if (!f.type.startsWith("image/")) continue;
        if (f.size > MAX_ORDER_IMAGE_BYTES) {
          showToast(`图片过大（>${MAX_ORDER_IMAGE_BYTES / 1024 / 1024}MB）：${f.name}`);
          continue;
        }
        accepted.push(f);
      }
      if (!accepted.length) return;
      let added: string[];
      try {
        added = await persistWorkflowOrderImagesFromFiles(accepted);
      } catch {
        showToast("图片读取或保存失败");
        return;
      }
      const oi = clampIndex(payloadRef.current.selectedOrderIndex, payloadRef.current.orders.length);
      const order = payloadRef.current.orders[oi];
      if (!order) return;
      patchCurrentOrder({
        orderImages: [...(order.orderImages ?? []), ...added],
      });
    },
    [patchCurrentOrder, showToast],
  );

  const removeOrderImage = useCallback(
    (imageIndex: number) => {
      const oi = clampIndex(payloadRef.current.selectedOrderIndex, payloadRef.current.orders.length);
      const order = payloadRef.current.orders[oi];
      if (!order) return;
      const imgs = [...(order.orderImages ?? [])];
      const removed = imgs[imageIndex];
      if (removed) void deleteWorkflowOrderImageFile(removed);
      imgs.splice(imageIndex, 1);
      patchCurrentOrder({ orderImages: imgs });
    },
    [patchCurrentOrder],
  );

  const openOrderImageViewer = useCallback((ref: string) => {
    const api = getElectronApi();
    const did = diskIdFromRef(ref);
    if (did && api?.openWorkflowOrderImageFullscreen) {
      void api.openWorkflowOrderImageFullscreen(did);
      return;
    }
    void (async () => {
      const url = ref.startsWith("disk:") ? await resolveWorkflowImageDataUrl(ref) : ref;
      openImagePreviewWindow(url);
    })();
  }, []);

  const onOrderImagesPick: ChangeEventHandler<HTMLInputElement> = useCallback(
    async (e) => {
      const files = e.target.files;
      e.target.value = "";
      if (!files?.length) return;
      setIsReadingOrderImage(true);
      try {
        await appendOrderImagesFromFiles(Array.from(files));
      } finally {
        setIsReadingOrderImage(false);
      }
    },
    [appendOrderImagesFromFiles],
  );

  const handleOrderImagePaste = useCallback(
    async (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const imageItem = Array.from(event.clipboardData.items).find((item) =>
        item.type.startsWith("image/"),
      );
      if (!imageItem) return;
      const file = imageItem.getAsFile();
      if (!file) return;
      event.preventDefault();
      setIsReadingOrderImage(true);
      try {
        await appendOrderImagesFromFiles([file]);
      } catch {
        showToast("图片读取失败，请重试");
      } finally {
        setIsReadingOrderImage(false);
      }
    },
    [appendOrderImagesFromFiles, showToast],
  );

  const saveToProjectFile = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (!workflowApiUrl) {
        if (!silent) setRemoteSyncStatus("未配置流程接口");
        return;
      }
      try {
        const res = await fetch(workflowApiUrl, {
          method: "PUT",
          headers: { "Content-Type": "text/markdown; charset=utf-8" },
          body: mdTextRef.current,
        });
        const text = await res.text();
        if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
        setRemoteSyncStatus(
          silent
            ? `已同步 ${new Date().toLocaleTimeString()}`
            : `已保存 ${new Date().toLocaleTimeString()}`,
        );
      } catch (err) {
        if (!silent) {
          setRemoteSyncStatus(
            `保存失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    },
    [workflowApiUrl],
  );

  const loadFromProjectFile = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (!workflowApiUrl) {
        if (!silent) setRemoteSyncStatus("未配置流程接口");
        return false;
      }
      try {
        const res = await fetch(workflowApiUrl);
        const text = await res.text();
        if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
        if (!text.trim()) return false;
        applyMdText(text, { skipRemote: true });
        setRemoteSyncStatus(
          silent
            ? `已加载 ${new Date().toLocaleTimeString()}`
            : `已从项目文件加载 ${new Date().toLocaleTimeString()}`,
        );
        return true;
      } catch (err) {
        if (!silent) {
          setRemoteSyncStatus(
            `加载失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
        return false;
      }
    },
    [applyMdText, workflowApiUrl],
  );

  const syncToSolidWorks = useCallback(async () => {
    if (!isSwBridgeAvailable()) return;
    const current = payloadRef.current;
    if (!current.orders.length) return;
    const list = projectsForSwSync(current);
    const cur = clampIndex(current.selectedProjectIndex, list.length);
    const asm = (list[cur]?.ProjectAssemblyPath ?? "").trim();
    try {
      const ar = await swBridgeRequest({
        action: "set_bound_assembly",
        boundAssemblyPath: asm,
      });
      if (!ar.success) {
        setSwBridgeStatus(`同步绑定失败：${ar.message}`);
        return;
      }
      const wr = await swBridgeRequest({
        action: "set_work_projects_xml",
        workProjectsXml: serializeWorkProjectsXml(list),
      });
      if (!wr.success) {
        setSwBridgeStatus(`同步插件失败：${wr.message}`);
        return;
      }
      setSwBridgeStatus("SolidWorks：已同步");
    } catch (err) {
      setSwBridgeStatus(`同步失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const refreshModelAndWorkflowFromSw = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      showToast("无 SolidWorks 桥，无法刷新");
      return;
    }
    setSwBridgeStatus("正在刷新…");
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
        const base = payloadRef.current;
        const nextPayload = mergeSwProjectIntoPayload(base, merged);
        syncPayload(nextPayload, { skipRemote: true });
      }
      showToast(res.message || "已刷新");
      setSwBridgeStatus("SolidWorks：已刷新");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg);
      setSwBridgeStatus(msg);
    }
  }, [showToast, syncPayload]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const loaded = await loadState();
      if (cancelled) return;
      let initial = loaded?.workflowMarkdown?.trim() || defaultWorkflowMarkdown();
      if (workflowApiUrl) {
        const fromRemote = await loadFromProjectFile({ silent: true });
        if (fromRemote && !cancelled) {
          initial = mdTextRef.current;
        }
      }
      applyMdText(initial, { skipRemote: true });

      const parsed = parseWorkflowMarkdownOrJson(initial);
      if (parsed?.orders.length) {
        const migratedOrders = await Promise.all(
          parsed.orders.map(async (o) => ({
            ...o,
            orderImages: await migrateInlineWorkflowImagesToDisk(o.orderImages),
          })),
        );
        if (!cancelled) {
          syncPayload({ ...parsed, orders: migratedOrders }, { skipRemote: true });
        }
      }

      if (isSwBridgeAvailable()) {
        try {
          const ping = await swBridgeRequest({ action: "ping" });
          if (ping.success) {
            setSwBridgeStatus(
              isElectron()
                ? "SolidWorks：已连接（本机 HTTP）"
                : "SolidWorks：已连接（经代理）",
            );
            const xmlRes = await swBridgeRequest({ action: "get_work_projects_xml" });
            const xmlText =
              xmlRes.success && typeof xmlRes.workProjectsXml === "string"
                ? xmlRes.workProjectsXml.trim()
                : "";
            if (xmlText.length > 0 && !cancelled) {
              const boundRes = await swBridgeRequest({ action: "get_bound_assembly" });
              const bound =
                typeof boundRes.boundAssemblyPath === "string"
                  ? boundRes.boundAssemblyPath.trim()
                  : "";
              const merged = buildProjectFromSwResponse(xmlText, bound || undefined);
              const base = payloadRef.current;
              syncPayload(mergeSwProjectIntoPayload(base, merged), { skipRemote: true });
            }
          } else {
            setSwBridgeStatus(ping.message || "ping 未成功");
          }
        } catch (err) {
          setSwBridgeStatus(err instanceof Error ? err.message : String(err));
        }
      } else if (isElectron()) {
        setSwBridgeStatus("未检测到 SolidWorks 桥");
      } else {
        setSwBridgeStatus("浏览器模式：需 dev:api 或配置 VITE_CHAT_API_URL");
      }

      if (!cancelled) {
        remoteInitDoneRef.current = true;
        localPersistReadyRef.current = true;
        setSwBridgeReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅启动时引导一次
  }, []);

  useEffect(() => {
    if (!localPersistReadyRef.current) return;
    void saveState({ schemaVersion: 2, workflowMarkdown: serializeWorkflowMarkdown(payload) });
  }, [payload]);

  useEffect(() => {
    if (!workflowApiUrl || !remoteInitDoneRef.current) return;
    if (skipRemoteSaveRef.current) {
      skipRemoteSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void saveToProjectFile({ silent: true });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [payload, workflowApiUrl, saveToProjectFile]);

  useEffect(() => {
    if (!localPersistReadyRef.current || !swBridgeReady) return;
    if (!isSwBridgeAvailable()) return;
    const timer = window.setTimeout(() => {
      void syncToSolidWorks();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [payload, swBridgeReady, syncToSolidWorks]);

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

  return (
    <div className="workflow-shell workflow-shell--md-only">
      <header className="header-panel workflow-toolbar">
        {isSwBridgeAvailable() ? (
          <button type="button" onClick={() => void refreshModelAndWorkflowFromSw()}>
            刷新模型
          </button>
        ) : null}
        <span className="toolbar-muted">{remoteSyncStatus}</span>
        <span className="toolbar-muted">{swBridgeStatus}</span>
        {parseError ? (
          <span className="toolbar-muted" style={{ color: "var(--warn, #e6a23c)" }}>
            {parseError}
          </span>
        ) : null}
      </header>

      <div className="workflow-order-shell">
        <aside className="order-sidebar" aria-label="订单列表">
          <h2 className="order-sidebar-title">订单</h2>
          <button type="button" className="primary order-new-btn" onClick={createOrder}>
            新建订单
          </button>
          {payload.orders.length === 0 ? (
            <p className="toolbar-muted">暂无订单，点击「新建订单」开始。</p>
          ) : (
            <ul className="order-list" role="list">
              {payload.orders.map((order, index) => (
                <li key={order.id} className="order-list-item">
                  <button
                    type="button"
                    className={
                      index === selectedOrderIndex
                        ? "order-list-button order-list-button--active"
                        : "order-list-button"
                    }
                    onClick={() => selectOrder(index)}
                  >
                    <span className="order-list-button-title">
                      {order.orderName || "（未命名订单）"}
                    </span>
                    <span className="order-list-button-meta">
                      {order.projects.length} 个项目
                      {(order.orderImages?.length ?? 0) > 0
                        ? ` · ${order.orderImages.length} 图`
                        : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="order-delete-btn"
                    title="删除订单"
                    onClick={() => deleteOrder(index)}
                  >
                    删
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="workflow-md-panel" aria-label="订单内容">
          {payload.orders.length === 0 ? (
            <div className="order-editor-empty">
              <p>请新建订单后开始编辑。</p>
            </div>
          ) : (
            <>
              <div className="workflow-editor-tabs" role="tablist" aria-label="编辑模式">
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorTab === "doc"}
                  className={
                    editorTab === "doc"
                      ? "workflow-editor-tab workflow-editor-tab--active"
                      : "workflow-editor-tab"
                  }
                  onClick={() => setEditorTab("doc")}
                >
                  订单文档
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorTab === "flow"}
                  className={
                    editorTab === "flow"
                      ? "workflow-editor-tab workflow-editor-tab--active"
                      : "workflow-editor-tab"
                  }
                  onClick={() => setEditorTab("flow")}
                >
                  流程数据
                </button>
              </div>

              {editorTab === "doc" ? (
                <div className="workflow-doc-panel">
                  <label className="workflow-doc-label" htmlFor="workflow-order-doc">
                    说明 / 规格 / 备注
                  </label>
                  <textarea
                    id="workflow-order-doc"
                    className="workflow-doc-textarea"
                    spellCheck={false}
                    value={currentOrder?.orderDoc ?? ""}
                    onChange={(e) => patchCurrentOrder({ orderDoc: e.target.value })}
                    placeholder="在此输入订单说明、规格、备注等文字…"
                  />

                  <div className="workflow-doc-images">
                    <div className="workflow-doc-images-head">
                      <span className="workflow-doc-label">参考图</span>
                      <span className="toolbar-muted">
                        {isElectron()
                          ? "桌面版图片存于 AppData，Markdown 仅存引用"
                          : "浏览器版以 data URL 存本地"}
                        ；可粘贴或选择文件
                      </span>
                    </div>
                    <label htmlFor="workflow-order-image-paste">从剪贴板添加（点击下方框 Ctrl+V）</label>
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
                    <div className="workflow-order-images">
                      {orderImageRefs.map((ref, idx) => (
                        <div key={`${currentOrder?.id ?? "x"}-img-${idx}`} className="workflow-order-image-card">
                          <button
                            type="button"
                            className="workflow-order-image-thumb-btn"
                            title="点击查看大图"
                            onClick={() => openOrderImageViewer(ref)}
                          >
                            <img src={orderImageDisplayUrls[idx] ?? ""} alt="" />
                          </button>
                          <button type="button" onClick={() => removeOrderImage(idx)}>
                            删除
                          </button>
                        </div>
                      ))}
                    </div>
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
              ) : (
                <textarea
                  className="workflow-md-editor"
                  spellCheck={false}
                  value={orderFlowMdText}
                  onChange={(e) => {
                    const text = e.target.value;
                    setOrderFlowMdText(text);
                    const merged = mergeOrderFlowAtIndex(
                      payloadRef.current,
                      payloadRef.current.selectedOrderIndex,
                      text,
                    );
                    if (merged) {
                      setPayload(merged);
                      payloadRef.current = merged;
                      mdTextRef.current = serializeWorkflowMarkdown(merged);
                      setParseError(null);
                    } else {
                      setParseError("流程 Markdown 无法解析，请检查标题与表格结构");
                    }
                  }}
                  onBlur={() => {
                    void commitCurrentFlow();
                  }}
                  placeholder="在此编辑项目、出图路径等结构化流程数据…"
                />
              )}
            </>
          )}
        </section>
      </div>

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
