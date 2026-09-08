import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import YesterdayReviewPage from "./YesterdayReviewPage";
import DiaryPage from "./DiaryPage";
import ImageVectorPage from "./ImageVectorPage";
import DesignKnowledgeGraphPage from "./DesignKnowledgeGraphPage";
import TodoTaskPage from "./TodoTaskPage";
import ExtraPartListPage from "./ExtraPartListPage";
import PcMonitorPage from "./PcMonitorPage";
import FleetMachinesPage from "./FleetMachinesPage";
import { useFleetHeartbeat } from "./fleetMachinesApi";
import PartDrawingStatusPage from "./PartDrawingStatusPage";
import CustomBlankingBomPage from "./CustomBlankingBomPage";
import PartDrawingDimensionPage from "./PartDrawingDimensionPage";
import DrawingTolerancePage from "./DrawingTolerancePage";
import BenddimVisualsPage from "./BenddimVisualsPage";
import OrderPage from "./OrderPage";
import PartInventoryPage from "./PartInventoryPage";
import ManualMaterialPrepPage from "./ManualMaterialPrepPage";
import MaterialPrepCalcPage from "./MaterialPrepCalcPage";
import PartVersionTreePage from "./PartVersionTreePage";
import SolidWorksCommandsPage from "./SolidWorksCommandsPage";
import PythonCommandsPage from "./PythonCommandsPage";
import ShellCommandsPage from "./ShellCommandsPage";
import CaxaCommandsPage from "./CaxaCommandsPage";
import CaxaAnnotationPage from "./CaxaAnnotationPage";
import CadCommandsPage from "./CadCommandsPage";
import CadAnnotationPage from "./CadAnnotationPage";
import CalculationCommandsPage from "./CalculationCommandsPage";
import KiraConsolePage from "./KiraConsolePage";
import SwPluginLogPage from "./SwPluginLogPage";
import MateAnnotationPage from "./MateAnnotationPage";
import MateFaceVisualPage from "./MateFaceVisualPage";
import AiWorkflowPage from "./AiWorkflowPage";
import TopologyRegistryPage from "./TopologyRegistryPage";
import PartFaceAnnotationPage from "./PartFaceAnnotationPage";
import VectorLabelsPage from "./VectorLabelsPage";
import DimensionChangePage from "./DimensionChangePage";
import WorkflowHallPage from "./WorkflowHallPage";
import ModelingWorkflowPage from "./ModelingWorkflowPage";
import InsertMachinePage from "./InsertMachinePage";
import AssemblyBomPage from "./AssemblyBomPage";
import AboutPage from "./AboutPage";
import DeepSeekSettingsPage from "./DeepSeekSettingsPage";
import GeneralSettingsPage from "./GeneralSettingsPage";
import {
  isRootTab,
  parseRootTabFromUrl,
  ROOT_TAB_LABELS,
  ROOT_TAB_SELECT_EVENT,
  type RootTab,
} from "./rootTabs";
import {
  APP_DISPLAY_NAME,
  fetchAccessInfo,
  formatCodeVersionShort,
  joinWindowTitle,
  type GitCodeVersion,
} from "./aboutAccessInfo";
import RootTabLabel from "./RootTabLabel";
import RootNavTabs from "./RootNavTabs";
import { useRootTabDragPopout } from "./useRootTabDragPopout";
import SwBridgeToast from "./SwBridgeToast";
import { ensureSwCommandAiBatchSchedulerStarted } from "./swCommandAiBatch";
import DetachedFloatingShell from "./DetachedFloatingShell";
import DetachedWindowToggle from "./DetachedWindowToggle";
import GitPushHeaderButton from "./GitPushHeaderButton";
import GitPullHeaderButton from "./GitPullHeaderButton";
import GitBehindBadge from "./GitBehindBadge";
import DistributionBuildButton from "./DistributionBuildButton";
import CodeSyncHeaderButton from "./CodeSyncHeaderButton";
import BuildWebHeaderButton from "./BuildWebHeaderButton";

function readDetachedWindowFlag(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("detached") === "1";
  } catch {
    return false;
  }
}

function readAutoReviewFlag(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("autoReview") === "1";
  } catch {
    return false;
  }
}

export default function App() {
  const [detachedLayout] = useState(() => readDetachedWindowFlag());
  const [tab, setTab] = useState<RootTab>(() => parseRootTabFromUrl() ?? "todoTask");
  const [yesterdayAutoReview] = useState(() => readAutoReviewFlag());
  // 网页端默认收起右侧插件日志面板，避免打开工作项目助手时占用主工作区；
  // Electron 桌面版保留原来的桌面默认展开行为，仍可通过顶部按钮手动切换。
  const [showLogPanel, setShowLogPanel] = useState(() => {
    try {
      return isElectron() && !window.matchMedia("(max-width: 767px)").matches;
    } catch {
      return isElectron();
    }
  });
  /** 顶部导航「工作项目助手」行收起状态：收起后只留标题与页签，git push / 更新网页等按钮隐藏 */
  const [navCollapsed, setNavCollapsed] = useState(false);
  /** 窗口置顶状态（仅 Electron；启动时读一次主进程真实状态） */
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  useEffect(() => {
    const api = getElectronApi();
    if (!api?.getWindowAlwaysOnTop) return;
    api
      .getWindowAlwaysOnTop()
      .then(setAlwaysOnTop)
      .catch(() => {});
  }, []);
  const toggleAlwaysOnTop = useCallback(() => {
    const api = getElectronApi();
    if (!api?.setWindowAlwaysOnTop) return;
    api
      .setWindowAlwaysOnTop(!alwaysOnTop)
      .then(setAlwaysOnTop)
      .catch(() => {});
  }, [alwaysOnTop]);
  const [logPanelWidth, setLogPanelWidth] = useState(360);
  const [codeVersion, setCodeVersion] = useState<GitCodeVersion | null>(null);
  const logResizeRef = useRef<{ startX: number; startW: number } | null>(null);
  const drag = useRootTabDragPopout();
  const { ghost } = drag;
  const codeVersionShort = formatCodeVersionShort(codeVersion);

  useEffect(() => {
    let cancelled = false;
    void fetchAccessInfo().then((info) => {
      if (!cancelled) setCodeVersion(info?.codeVersion ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (detachedLayout) return;
    document.title = joinWindowTitle(
      APP_DISPLAY_NAME,
      codeVersionShort,
      ROOT_TAB_LABELS[tab],
    );
  }, [detachedLayout, codeVersionShort, tab]);

  const selectTab = useCallback((next: RootTab) => setTab(next), []);

  useEffect(() => {
    const onSelect = (event: Event) => {
      const id = (event as CustomEvent).detail;
      if (typeof id === "string" && isRootTab(id)) setTab(id);
    };
    window.addEventListener(ROOT_TAB_SELECT_EVENT, onSelect);
    return () => window.removeEventListener(ROOT_TAB_SELECT_EVENT, onSelect);
  }, []);

  const blurFocusedRootTab = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && active.classList.contains("root-tab")) {
      active.blur();
    }
  }, []);

  const onLogResizePointerDown = useCallback(
    (event: React.PointerEvent) => {
      event.preventDefault();
      (event.target as HTMLElement).setPointerCapture(event.pointerId);
      logResizeRef.current = { startX: event.clientX, startW: logPanelWidth };
    },
    [logPanelWidth],
  );
  const onLogResizePointerMove = useCallback((event: React.PointerEvent) => {
    const r = logResizeRef.current;
    if (!r) return;
    const dx = r.startX - event.clientX;
    setLogPanelWidth(Math.max(240, Math.min(900, r.startW + dx)));
  }, []);
  const onLogResizePointerUp = useCallback(() => {
    logResizeRef.current = null;
  }, []);

  const onMainPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.target instanceof HTMLElement && event.target.closest(".root-nav")) {
        return;
      }
      blurFocusedRootTab();
    },
    [blurFocusedRootTab],
  );

  const isGraphTab = tab === "knowledgeGraph";

  useEffect(() => {
    ensureSwCommandAiBatchSchedulerStarted();
  }, []);

  // 「电脑状态」：本机每 20 秒向源码机登记心跳，并取回远程下发的命令（git pull）
  useFleetHeartbeat();

  useEffect(() => {
    const className = "graph-image-modal-open";
    let locked = false;
    const lockedScrollers: { el: HTMLElement; prop: "overflow" | "overflowY"; original: string }[] = [];

    const lockScrollers = () => {
      const modal = document.querySelector(".graph-image-modal");
      if (!modal) return;

      [document.documentElement, document.body].forEach((el) => {
        if (!lockedScrollers.some((l) => l.el === el)) {
          lockedScrollers.push({ el, prop: "overflow", original: el.style.overflow });
          el.style.overflow = "hidden";
        }
      });

      let parent: HTMLElement | null = modal.parentElement as HTMLElement | null;
      while (parent) {
        const computed = window.getComputedStyle(parent).overflowY;
        if ((computed === "auto" || computed === "scroll") && !lockedScrollers.some((l) => l.el === parent)) {
          lockedScrollers.push({ el: parent, prop: "overflowY", original: parent.style.overflowY });
          parent.style.overflowY = "hidden";
        }
        parent = parent.parentElement as HTMLElement | null;
      }
    };

    const unlockScrollers = () => {
      lockedScrollers.splice(0).forEach(({ el, prop, original }) => {
        el.style[prop] = original;
      });
    };

    const update = () => {
      const hasModal = document.querySelector(".graph-image-modal") !== null;
      if (hasModal === locked) return;
      locked = hasModal;
      document.body.classList.toggle(className, hasModal);
      if (hasModal) lockScrollers();
      else unlockScrollers();
    };

    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      unlockScrollers();
      document.body.classList.remove(className);
    };
  }, []);

  useEffect(() => {
    if (!isGraphTab) {
      document.documentElement.classList.remove("root-tab-graph");
      return;
    }
    document.documentElement.classList.add("root-tab-graph");
    return () => document.documentElement.classList.remove("root-tab-graph");
  }, [isGraphTab]);

  const tabMainClass =
    tab === "chat"
      ? "root-main root-main--chat-tab"
      : isGraphTab
        ? "root-main root-main--graph-tab"
        : "root-main";

  const tabContent =
    tab === "workflowHall" ? (
      <WorkflowHallPage />
    ) : tab === "aiWorkflow" ? (
      <AiWorkflowPage />
    ) : tab === "modelingWorkflow" ? (
      <ModelingWorkflowPage />
    ) : tab === "assemblyBom" ? (
      <AssemblyBomPage />
    ) : tab === "partDrawing" ? (
      <PartDrawingStatusPage />
    ) : tab === "customBlankingBom" ? (
      <CustomBlankingBomPage />
    ) : tab === "partDrawingDimensions" ? (
      <PartDrawingDimensionPage />
    ) : tab === "drawingTolerance" ? (
      <DrawingTolerancePage />
    ) : tab === "benddimVisuals" ? (
      <BenddimVisualsPage />
    ) : tab === "mateAnnotation" ? (
      <MateAnnotationPage />
    ) : tab === "mateFaceVisual" ? (
      <MateFaceVisualPage />
    ) : tab === "topologyRegistry" ? (
      <TopologyRegistryPage />
    ) : tab === "partFaceAnnotation" ? (
      <PartFaceAnnotationPage />
    ) : tab === "vectorLabels" ? (
      <VectorLabelsPage />
    ) : tab === "dimensionChange" ? (
      <DimensionChangePage />
    ) : tab === "partVersionTree" ? (
      <PartVersionTreePage />
    ) : tab === "knowledgeGraph" ? (
      <DesignKnowledgeGraphPage />
    ) : tab === "todoTask" ? (
      <TodoTaskPage />
    ) : tab === "extraPartList" ? (
      <ExtraPartListPage />
    ) : tab === "pcMonitor" ? (
      <PcMonitorPage />
    ) : tab === "fleetMachines" ? (
      <FleetMachinesPage />
    ) : tab === "diary" ? (
      <DiaryPage />
    ) : tab === "yesterdayReview" ? (
      <YesterdayReviewPage autoSummarize={yesterdayAutoReview} />
    ) : tab === "imageVector" ? (
      <ImageVectorPage />
    ) : tab === "orders" ? (
      <OrderPage />
    ) : tab === "partInventory" ? (
      <PartInventoryPage />
    ) : tab === "manualMaterialPrep" ? (
      <ManualMaterialPrepPage />
    ) : tab === "materialPrepCalc" ? (
      <MaterialPrepCalcPage />
    ) : tab === "insertMachine" ? (
      <InsertMachinePage />
    ) : tab === "swCommands" ? (
      <SolidWorksCommandsPage />
    ) : tab === "pythonCommands" ? (
      <PythonCommandsPage />
    ) : tab === "shellCommands" ? (
      <ShellCommandsPage />
    ) : tab === "caxaCommands" ? (
      <CaxaCommandsPage />
    ) : tab === "caxaAnnotation" ? (
      <CaxaAnnotationPage />
    ) : tab === "cadCommands" ? (
      <CadCommandsPage />
    ) : tab === "cadAnnotation" ? (
      <CadAnnotationPage />
    ) : tab === "calculationCommands" ? (
      <CalculationCommandsPage />
    ) : tab === "kiraConsole" ? (
      <KiraConsolePage />
    ) : tab === "about" ? (
      <AboutPage />
    ) : tab === "deepseekSettings" ? (
      <DeepSeekSettingsPage />
    ) : tab === "generalSettings" ? (
      <GeneralSettingsPage />
    ) : null;

  if (detachedLayout) {
    return (
      <DetachedFloatingShell tab={tab} codeVersion={codeVersion}>
        <main className={tabMainClass}>{tabContent}</main>
      </DetachedFloatingShell>
    );
  }

  return (
    <div
      className={
        isGraphTab
          ? "app-shell app-shell--graph-tab"
          : showLogPanel
            ? "app-shell app-shell--with-log"
            : "app-shell"
      }
    >
      <div className="app-main-col">
      <nav className="root-nav" aria-label="主导航">
        <div className="root-brand-row">
          <div className="root-brand">工作项目助手</div>
          {!navCollapsed ? (
            <>
              <button
                type="button"
                className="app-log-header-toggle"
                title={showLogPanel ? "收起插件日志面板" : "显示插件日志面板"}
                aria-pressed={showLogPanel}
                onClick={() => setShowLogPanel((v) => !v)}
              >
                {showLogPanel ? "收起日志" : "插件日志"}
              </button>
              <GitBehindBadge />
              <GitPushHeaderButton />
              <GitPullHeaderButton />
              <CodeSyncHeaderButton />
              <BuildWebHeaderButton />
              <DistributionBuildButton />
              <DetachedWindowToggle tab={tab} />
              {isElectron() ? (
                <button
                  type="button"
                  className="app-log-header-toggle"
                  title={
                    alwaysOnTop
                      ? "取消置顶：恢复窗口常规层级"
                      : "窗口置顶：工作项目助手始终显示在其他窗口之上"
                  }
                  aria-pressed={alwaysOnTop}
                  onClick={toggleAlwaysOnTop}
                >
                  {alwaysOnTop ? "已置顶" : "窗口置顶"}
                </button>
              ) : null}
            </>
          ) : null}
          <button
            type="button"
            className="app-log-header-toggle"
            title={
              navCollapsed
                ? "展开顶部工具栏（插件日志 / git push / 更新网页 等）"
                : "收起顶部工具栏（插件日志 / git push / 更新网页 等），只留标题与页签"
            }
            aria-pressed={navCollapsed}
            onClick={() => setNavCollapsed((v) => !v)}
            style={{ marginLeft: "auto" }}
          >
            {navCollapsed ? "展开顶栏 ▼" : "收起顶栏 ▲"}
          </button>
        </div>
        {!navCollapsed ? <RootNavTabs tab={tab} selectTab={selectTab} drag={drag} /> : null}
      </nav>

      {ghost ? (
        <div
          className="root-tab-drag-ghost"
          style={{
            left: ghost.x,
            top: ghost.y,
          }}
          aria-hidden
        >
          <RootTabLabel tab={ghost.tab} />
        </div>
      ) : null}

      <main className={tabMainClass} onPointerDown={onMainPointerDown}>
        {tabContent}
      </main>
      </div>
      {showLogPanel ? (
        <aside className="app-log-panel" style={{ width: logPanelWidth }}>
          <div
            className="app-log-resize-handle"
            onPointerDown={onLogResizePointerDown}
            onPointerMove={onLogResizePointerMove}
            onPointerUp={onLogResizePointerUp}
          />
          <div className="app-log-panel-head">
            <span style={{ fontWeight: 700, fontSize: 13 }}>插件日志</span>
            <button type="button" className="app-log-panel-toggle" title="收起" onClick={() => setShowLogPanel(false)}>✕</button>
          </div>
          <div className="app-log-panel-body">
            <SwPluginLogPage />
          </div>
        </aside>
      ) : null}
      <SwBridgeToast />
    </div>
  );
}
