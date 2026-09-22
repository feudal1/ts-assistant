import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import YesterdayReviewPage from "./YesterdayReviewPage";
import ArxivReaderPage from "./ArxivReaderPage";
import DiaryPage from "./DiaryPage";
import ImageVectorPage from "./ImageVectorPage";
import DesignKnowledgeGraphPage from "./DesignKnowledgeGraphPage";
import TodoTaskPage from "./TodoTaskPage";
import PlanQuotaPage from "./PlanQuotaPage";
import ExtraPartListPage from "./ExtraPartListPage";
import PcMonitorPage from "./PcMonitorPage";
import FleetMachinesPage from "./FleetMachinesPage";
import TStartupLogPage from "./TStartupLogPage";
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
import CadCommandsPage from "./CadCommandsPage";
import CadAnnotationPage from "./CadAnnotationPage";
import CalculationCommandsPage from "./CalculationCommandsPage";
import KiraConsolePage from "./KiraConsolePage";
import KiraChatPage from "./KiraChatPage";
import SwPluginLogPage from "./SwPluginLogPage";
import MateAnnotationPage from "./MateAnnotationPage";
import MateFaceVisualPage from "./MateFaceVisualPage";
import AiWorkflowPage from "./AiWorkflowPage";
import TtsAudioPage from "./TtsAudioPage";
import TopologyRegistryPage from "./TopologyRegistryPage";
import PartFaceAnnotationPage from "./PartFaceAnnotationPage";
import VectorLabelsPage from "./VectorLabelsPage";
import DimensionChangePage from "./DimensionChangePage";
import WorkflowHallPage from "./WorkflowHallPage";
import ModelingWorkflowPage from "./ModelingWorkflowPage";
import InsertMachinePage from "./InsertMachinePage";
import Chili3dPage from "./Chili3dPage";
import Feudal3dPage from "./Feudal3dPage";
import AssemblyBomPage from "./AssemblyBomPage";
import AboutPage from "./AboutPage";
import DeepSeekSettingsPage from "./DeepSeekSettingsPage";
import GeneralSettingsPage from "./GeneralSettingsPage";
import StockPage from "./stock/StockPage";
import { installAgentPageApi, setAgentPageState } from "./agentPageApi";
import { startFeudal3dViewSync } from "./feudal3dViewSync";
import {
  DEFAULT_ROOT_TAB,
  isRootTab,
  parseRootTabFromUrl,
  readOpenTabsStorage,
  ROOT_TAB_LABELS,
  ROOT_TAB_SELECT_EVENT,
  writeOpenTabsStorage,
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
import TargetMachineSwitcher from "./TargetMachineSwitcher";
import { useRootTabDragPopout } from "./useRootTabDragPopout";
import SwBridgeToast from "./SwBridgeToast";
import { ensureSwCommandAiBatchSchedulerStarted } from "./swCommandAiBatch";
import DetachedFloatingShell from "./DetachedFloatingShell";
import GitPushHeaderButton from "./GitPushHeaderButton";
import HeaderMoreMenu from "./HeaderMoreMenu";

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
  const initialTab = parseRootTabFromUrl() ?? DEFAULT_ROOT_TAB;
  // 类浏览器的已打开页签：打开过的页面保留在菜单栏，直到用户手动关闭；
  // 「待做任务」是主页（不进页签栏），页签可以全部关空停在主页。
  // 桌面独立小窗（detached）只显示单页，不参与页签栏与持久化。
  const [tab, setTab] = useState<RootTab>(() => {
    if (detachedLayout) return initialTab;
    const stored = readOpenTabsStorage();
    return stored.active ?? initialTab;
  });
  const [openTabs, setOpenTabs] = useState<RootTab[]>(() => {
    if (detachedLayout) return initialTab === DEFAULT_ROOT_TAB ? [] : [initialTab];
    const stored = readOpenTabsStorage();
    const list = stored.tabs.filter((id) => id !== DEFAULT_ROOT_TAB);
    return initialTab === DEFAULT_ROOT_TAB || list.includes(initialTab)
      ? list
      : [...list, initialTab];
  });
  const [yesterdayAutoReview] = useState(() => readAutoReviewFlag());
  // 网页端默认收起右侧插件日志面板，避免打开工作项目助手时占用主工作区；
  // Electron 桌面版在足够宽的窗口默认展开（主窗口默认 580px 宽，窄窗口展开会把主区挤没），
  // 仍可通过「更多 → 插件日志面板」手动切换。
  const [showLogPanel, setShowLogPanel] = useState(() => {
    try {
      return (
        isElectron() &&
        window.innerWidth >= 1100 &&
        !window.matchMedia("(max-width: 767px)").matches
      );
    } catch {
      return isElectron();
    }
  });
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

  /** 打开/切换页面：首次打开的页面进入菜单栏页签，已打开的只激活；主页不进页签栏 */
  const selectTab = useCallback((next: RootTab) => {
    setTab(next);
    if (next === DEFAULT_ROOT_TAB) return;
    setOpenTabs((prev) => (prev.includes(next) ? prev : [...prev, next]));
  }, []);

  /** 关闭页签（类浏览器）：关掉当前页时激活右侧邻居，没有则左侧，全关空后停在主页 */
  const closeTab = useCallback(
    (id: RootTab) => {
      const idx = openTabs.indexOf(id);
      if (idx < 0) return;
      const rest = openTabs.filter((t) => t !== id);
      setOpenTabs(rest);
      if (tab === id) {
        setTab(rest[idx] ?? rest[rest.length - 1] ?? DEFAULT_ROOT_TAB);
      }
    },
    [openTabs, tab],
  );

  // 页签列表 + 当前页落盘：重启后恢复上次的页签栏（直到用户逐个关掉）
  useEffect(() => {
    if (detachedLayout) return;
    writeOpenTabsStorage({ tabs: openTabs, active: tab });
  }, [detachedLayout, openTabs, tab]);

  useEffect(() => {
    const onSelect = (event: Event) => {
      const id = (event as CustomEvent).detail;
      if (typeof id === "string" && isRootTab(id)) selectTab(id);
    };
    window.addEventListener(ROOT_TAB_SELECT_EVENT, onSelect);
    return () => window.removeEventListener(ROOT_TAB_SELECT_EVENT, onSelect);
  }, [selectTab]);

  useEffect(() => {
    installAgentPageApi();
  }, []);

  useEffect(() => {
    setAgentPageState(tab, window.__pageState?.view ?? "");
  }, [tab]);

  useEffect(() => startFeudal3dViewSync(), []);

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
  const isFeudal3dTab = tab === "feudal3d";

  useEffect(() => {
    ensureSwCommandAiBatchSchedulerStarted();
  }, []);

  // 「电脑状态」：本机每小时向源码机登记心跳，并取回远程下发的命令（git pull）
  useFleetHeartbeat();

  // 标记 Electron 桌面端：CSS 里手机窄屏布局（如日志面板底部横条）只对网页端生效，
  // 桌面端窗口非最大化时（系统缩放导致 CSS 宽度小于 767px）仍保持日志面板右侧栏
  useEffect(() => {
    if (isElectron()) {
      document.body.classList.add("electron");
    }
    return () => {
      document.body.classList.remove("electron");
    };
  }, []);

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
        : isFeudal3dTab
          ? "root-main root-main--feudal3d-tab"
          : "root-main";

  const tabContent =
    tab === "workflowHall" ? (
      <WorkflowHallPage />
    ) : tab === "aiWorkflow" ? (
      <AiWorkflowPage />
    ) : tab === "ttsAudio" ? (
      <TtsAudioPage />
    ) : tab === "modelingWorkflow" ? (
      <ModelingWorkflowPage />
    ) : tab === "chili3d" ? (
      <Chili3dPage />
    ) : tab === "feudal3d" ? (
      <Feudal3dPage />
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
    ) : tab === "planQuota" ? (
      <PlanQuotaPage />
    ) : tab === "extraPartList" ? (
      <ExtraPartListPage />
    ) : tab === "pcMonitor" ? (
      <PcMonitorPage />
    ) : tab === "fleetMachines" ? (
      <FleetMachinesPage />
    ) : tab === "tStartupLog" ? (
      <TStartupLogPage />
    ) : tab === "diary" ? (
      <DiaryPage />
    ) : tab === "yesterdayReview" ? (
      <YesterdayReviewPage autoSummarize={yesterdayAutoReview} />
    ) : tab === "arxivReader" ? (
      <ArxivReaderPage />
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
    ) : tab === "cadCommands" ? (
      <CadCommandsPage />
    ) : tab === "cadAnnotation" ? (
      <CadAnnotationPage />
    ) : tab === "calculationCommands" ? (
      <CalculationCommandsPage />
    ) : tab === "kiraConsole" ? (
      <KiraConsolePage />
    ) : tab === "kiraChat" ? (
      <KiraChatPage />
    ) : tab === "stock" ? (
      <StockPage />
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
        <div className="root-nav-top">
          <div className="root-brand">工作项目助手</div>
          <TargetMachineSwitcher />
          <RootNavTabs
            tab={tab}
            selectTab={selectTab}
            openTabs={openTabs}
            onCloseTab={closeTab}
            drag={drag}
          />
          <div className="root-nav-spring" aria-hidden />
          <GitPushHeaderButton />
          <HeaderMoreMenu
            tab={tab}
            showLogPanel={showLogPanel}
            onToggleLogPanel={() =>
              setShowLogPanel((v) => {
                if (!v) {
                  // 窄窗口打开面板时自动收窄，给主区留出可用宽度
                  try {
                    if (window.innerWidth < 900) {
                      const clamped = Math.max(240, Math.min(logPanelWidth, window.innerWidth - 320));
                      if (clamped !== logPanelWidth) setLogPanelWidth(clamped);
                    }
                  } catch {
                    /* ignore */
                  }
                }
                return !v;
              })
            }
            alwaysOnTop={alwaysOnTop}
            onToggleAlwaysOnTop={toggleAlwaysOnTop}
          />
        </div>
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
