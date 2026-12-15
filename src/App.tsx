import { lazy, Suspense, useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { isElectron } from "./electronApi";
import { useFleetHeartbeat } from "./fleetMachinesApi";

const AiChatLitePage = lazy(() => import("./AiChatLitePage"));
const DevinDashboardPage = lazy(() => import("./DevinDashboardPage"));
const CursorDashboardPage = lazy(() => import("./CursorDashboardPage"));
const OpenCodeDashboardPage = lazy(() => import("./OpenCodeDashboardPage"));
const BuildDashboardPage = lazy(() => import("./BuildDashboardPage"));
const BuildCliPage = lazy(() => import("./BuildCliPage"));
const DevinCliPage = lazy(() => import("./DevinCliPage"));
const YesterdayReviewPage = lazy(() => import("./YesterdayReviewPage"));
const ArxivReaderPage = lazy(() => import("./ArxivReaderPage"));
const EhentaiPage = lazy(() => import("./EhentaiPage"));
const EhMangaPage = lazy(() => import("./EhMangaPage"));
const CosplayPage = lazy(() => import("./CosplayPage"));
const HinaStoryPage = lazy(() => import("./HinaStoryPage"));
const CustomStoryPage = lazy(() => import("./CustomStoryPage"));
const KagurataisenPage = lazy(() => import("./KagurataisenPage"));
const GithubPage = lazy(() => import("./GithubPage"));
const DiaryPage = lazy(() => import("./DiaryPage"));
const DailyNotesPage = lazy(() => import("./DailyNotesPage"));
const ImageVectorPage = lazy(() => import("./ImageVectorPage"));
const DesignNotesPage = lazy(() => import("./DesignNotesPage"));
const TodoTaskPage = lazy(() => import("./TodoTaskPage"));
const DailySchedulePage = lazy(() => import("./DailySchedulePage"));
const PlanCardsPage = lazy(() => import("./PlanCardsPage"));
const PlanQuotaPage = lazy(() => import("./PlanQuotaPage"));
const ExtraPartListPage = lazy(() => import("./ExtraPartListPage"));
const PcMonitorPage = lazy(() => import("./PcMonitorPage"));
const ServiceMonitorPage = lazy(() => import("./ServiceMonitorPage"));
const FleetMachinesPage = lazy(() => import("./FleetMachinesPage"));
const TStartupLogPage = lazy(() => import("./TStartupLogPage"));
const GitLogPage = lazy(() => import("./GitLogPage"));
const PartDrawingStatusPage = lazy(() => import("./PartDrawingStatusPage"));
const CustomBlankingBomPage = lazy(() => import("./CustomBlankingBomPage"));
const PartDrawingDimensionPage = lazy(() => import("./PartDrawingDimensionPage"));
const DrawingTolerancePage = lazy(() => import("./DrawingTolerancePage"));
const BenddimVisualsPage = lazy(() => import("./BenddimVisualsPage"));
const OrderPage = lazy(() => import("./OrderPage"));
const PartInventoryPage = lazy(() => import("./PartInventoryPage"));
const ManualMaterialPrepPage = lazy(() => import("./ManualMaterialPrepPage"));
const MaterialPrepCalcPage = lazy(() => import("./MaterialPrepCalcPage"));
const PartVersionTreePage = lazy(() => import("./PartVersionTreePage"));
const PythonCommandsPage = lazy(() => import("./PythonCommandsPage"));
const ShellCommandsPage = lazy(() => import("./ShellCommandsPage"));
const CadCommandsPage = lazy(() => import("./CadCommandsPage"));
const CadAnnotationPage = lazy(() => import("./CadAnnotationPage"));
const CalculationCommandsPage = lazy(() => import("./CalculationCommandsPage"));
const SwPluginLogPage = lazy(() => import("./SwPluginLogPage"));
const MateAnnotationPage = lazy(() => import("./MateAnnotationPage"));
const MateFaceVisualPage = lazy(() => import("./MateFaceVisualPage"));
const AiWorkflowPage = lazy(() => import("./AiWorkflowPage"));
const AiMemoryPage = lazy(() => import("./AiMemoryPage"));
const CodeChatMemoryPage = lazy(() => import("./CodeChatMemoryPage"));
const TtsAudioPage = lazy(() => import("./TtsAudioPage"));
const TopologyRegistryPage = lazy(() => import("./TopologyRegistryPage"));
const PartFaceAnnotationPage = lazy(() => import("./PartFaceAnnotationPage"));
const VectorLabelsPage = lazy(() => import("./VectorLabelsPage"));
const DimensionChangePage = lazy(() => import("./DimensionChangePage"));
const WorkflowHallPage = lazy(() => import("./WorkflowHallPage"));
const ModelingWorkflowPage = lazy(() => import("./ModelingWorkflowPage"));
const InsertMachinePage = lazy(() => import("./InsertMachinePage"));
const Chili3dPage = lazy(() => import("./Chili3dPage"));
const Feudal3dPage = lazy(() => import("./Feudal3dPage"));
const MechAssemblyPage = lazy(() => import("./MechAssemblyPage"));
const SimpleRobotPage = lazy(() => import("./SimpleRobotPage"));
const RadarTeachPage = lazy(() => import("./RadarTeachPage"));
const KancolleFleetPage = lazy(() => import("./KancolleFleetPage"));
const HexabotPage = lazy(() => import("./HexabotPage"));
const EndfieldPage = lazy(() => import("./EndfieldPage"));
const SkyrimAiPage = lazy(() => import("./SkyrimAiPage"));
const GtaBuddyPage = lazy(() => import("./GtaBuddyPage"));
const AssemblyBomPage = lazy(() => import("./AssemblyBomPage"));
const AboutPage = lazy(() => import("./AboutPage"));
const ModelSettingsPage = lazy(() => import("./ModelSettingsPage"));
const GeneralSettingsPage = lazy(() => import("./GeneralSettingsPage"));

const SupervisorAgentPage = lazy(() => import("./SupervisorAgentPage"));
const SketchPage = lazy(() => import("./SketchPage"));
const KaoyanQuizPage = lazy(() => import("./KaoyanQuizPage"));
const KaoyanFormulaPage = lazy(() => import("./KaoyanFormulaPage"));
const MechChallengePage = lazy(() => import("./MechChallengePage"));
const MusicRoomPage = lazy(() => import("./MusicRoomPage"));
const CoursePickerPage = lazy(() => import("./CoursePickerPage"));
const MechVideoWatchPage = lazy(() => import("./MechVideoWatchPage"));
const AiMonitorRoomPage = lazy(() => import("./AiMonitorRoomPage"));
const MathVideosPage = lazy(() => import("./MathVideosPage"));
const DailyQuizPage = lazy(() => import("./DailyQuizPage"));
const ModMonitorPage = lazy(() => import("./ModMonitorPage"));
const FileBrowserPage = lazy(() => import("./FileBrowserPage"));
const AiModelPricePage = lazy(() => import("./AiModelPricePage"));
const QuadTrainPage = lazy(() => import("./QuadTrainPage"));
import { installAgentPageApi, setAgentPageState } from "./agentPageApi";
import { startFeudal3dViewSync } from "./feudal3dViewSync";
import {
  DEFAULT_ROOT_TAB,
  isRootTab,
  parseRootTabFromUrl,
  readOpenTabsStorage,
  ROOT_TAB_LABELS,
  ROOT_TAB_SELECT_EVENT,
  rootTabPath,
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
import MenuHomePage from "./MenuHomePage";
import { pageIconUrl } from "./pageIcons";
import SwBridgeToast from "./SwBridgeToast";
import { ensureSwCommandAiBatchSchedulerStarted } from "./swCommandAiBatch";
import DetachedFloatingShell from "./DetachedFloatingShell";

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
  // URL 的 initialTab 优先于 localStorage；识别不到时走根路径的菜单主页。
  const urlTab = parseRootTabFromUrl();
  const initialTab = urlTab ?? DEFAULT_ROOT_TAB;
  // 「菜单」是主页（根路径 /，整页菜单，不进页签栏），页签可以全部关空停在主页。
  // 桌面独立小窗（detached）或带 initialTab 的外壳只显示单页，不参与页签栏与持久化。
  // 根路径固定进菜单主页：刷新/收藏 localhost:5173/ 永远是菜单页。
  const [tab, setTab] = useState<RootTab>(() => {
    if (detachedLayout || urlTab) return initialTab;
    return DEFAULT_ROOT_TAB;
  });
  const [openTabs, setOpenTabs] = useState<RootTab[]>(() => {
    // detached / PWA 外壳：只挂当前 URL 指定页，避免恢复出 ehentai 等其它页签
    if (detachedLayout || urlTab) {
      return initialTab === DEFAULT_ROOT_TAB ? [] : [initialTab];
    }
    const stored = readOpenTabsStorage();
    return stored.tabs.filter((id) => id !== DEFAULT_ROOT_TAB);
  });
  const [yesterdayAutoReview] = useState(() => readAutoReviewFlag());
  // 听歌页一旦打开就常驻（隐藏不卸载）：切到别的页面音乐照常播、听完自动连播不断
  const [musicRoomEverOpened, setMusicRoomEverOpened] = useState(false);
  useEffect(() => {
    if (tab === "musicRoom") setMusicRoomEverOpened(true);
  }, [tab]);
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
  const [logPanelWidth, setLogPanelWidth] = useState(360);
  const [codeVersion, setCodeVersion] = useState<GitCodeVersion | null>(null);
  const logResizeRef = useRef<{ startX: number; startW: number } | null>(null);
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

  // 手机「添加到主屏幕/安装应用」：manifest 跟当前页签走（vite-pwa-manifest 插件按页签发），
  // 在哪页安装就固定直达哪页，桌面图标 = 该页专属头像
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (link) link.href = `/pwa/manifest-${tab}.webmanifest`;
    const appleTitle = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle) appleTitle.content = tab === DEFAULT_ROOT_TAB ? APP_DISPLAY_NAME : ROOT_TAB_LABELS[tab];
  }, [tab]);

  // 遗留公网隧道宿主：健康探测连续失败时引导到 feudal.ifree.page 组网页（不碰 localhost / Tailscale）
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isElectron()) return;
    const host = window.location.hostname.toLowerCase();
    const isLocal =
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host.endsWith(".local");
    if (isLocal) return;
    const isTunnel =
      host.endsWith(".shares.zrok.io") ||
      host.endsWith(".share.zrok.io") ||
      host.endsWith(".zrok.io") ||
      host.endsWith(".ngrok-free.dev") ||
      host.endsWith(".ngrok-free.app") ||
      host.endsWith(".ngrok.app") ||
      host.endsWith(".ngrok.io") ||
      host.endsWith(".trycloudflare.com") ||
      host.endsWith(".loclx.io") ||
      host.endsWith(".lhr.life");
    if (!isTunnel) return;

    let fails = 0;
    let firstFailAt = 0;
    let busy = false;
    let stopped = false;
    let lastDismissAt = 0;
    const RECONNECT = "https://feudal.ifree.page/?reconnect=1";
    const PROBE_TIMEOUT = 15000;
    const MIN_FAILS = 3;
    const MIN_FAIL_SPAN = 60000;
    const DL_QUIET = 5 * 60000;
    const DISMISS_QUIET = 10 * 60000;

    const stripBusy = () => {
      const at = (window as unknown as { __feudalStripDlAt?: number }).__feudalStripDlAt ?? 0;
      return at > 0 && Date.now() - at < DL_QUIET;
    };
    const shouldSkip = () =>
      stopped || busy || document.hidden || stripBusy() ||
      (lastDismissAt > 0 && Date.now() - lastDismissAt < DISMISS_QUIET);

    const probe = async (): Promise<boolean> => {
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), PROBE_TIMEOUT);
      try {
        const r = await fetch(`${window.location.origin}/?__feudal_health=${Date.now()}`, {
          method: "GET",
          cache: "no-store",
          signal: ctrl.signal,
        });
        return r.ok;
      } catch {
        return false;
      } finally {
        window.clearTimeout(t);
      }
    };
    const reset = () => {
      fails = 0;
      firstFailAt = 0;
    };

    const tick = async () => {
      if (shouldSkip()) {
        if (document.hidden || stripBusy()) reset();
        return;
      }
      busy = true;
      try {
        const ok = await probe();
        if (ok) {
          reset();
          return;
        }
        // 下载中或切到后台期间的失败不算
        if (document.hidden || stripBusy()) {
          reset();
          return;
        }
        fails += 1;
        if (!firstFailAt) firstFailAt = Date.now();
        if (fails < MIN_FAILS || Date.now() - firstFailAt < MIN_FAIL_SPAN) return;
        // 弹窗前最后再确认一次
        const ok2 = await probe();
        if (ok2 || document.hidden || stripBusy() || stopped) {
          reset();
          return;
        }
        if (window.confirm("公网隧道似乎已断开。是否跳转到续连页？")) {
          stopped = true;
          window.location.href = RECONNECT;
        } else {
          lastDismissAt = Date.now();
          reset();
        }
      } finally {
        busy = false;
      }
    };
    const onVis = () => {
      if (document.hidden) reset();
    };
    document.addEventListener("visibilitychange", onVis);

    const id = window.setInterval(() => void tick(), 20000);
    // first probe after a short delay so initial load is not counted as fail
    const first = window.setTimeout(() => void tick(), 8000);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(id);
      window.clearTimeout(first);
    };
  }, []);

  useEffect(() => {
    if (detachedLayout) return;
    // 页面名放最前：浏览器多开标签时靠标题分清是哪个页，应用名/版本跟在后面
    document.title = joinWindowTitle(
      ROOT_TAB_LABELS[tab],
      APP_DISPLAY_NAME,
      codeVersionShort,
    );
  }, [detachedLayout, codeVersionShort, tab]);

  // 切页换网页图标：每页一只赛马娘头像（public/page-icons/，映射见 src/pageIcons.ts）
  useEffect(() => {
    if (detachedLayout) return;
    document
      .querySelectorAll('link[rel="icon"]:not([data-page-icon])')
      .forEach((el) => el.remove());
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-page-icon]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      link.type = "image/png";
      link.dataset.pageIcon = "1";
      document.head.appendChild(link);
    }
    link.href = pageIconUrl(tab);
  }, [detachedLayout, tab]);

  /** 浏览器 http(s) 顶层窗口才同步地址栏；Electron file://、iframe 内嵌外壳不动地址 */
  const canSyncPageUrl = () => {
    try {
      return window.location.protocol.startsWith("http") && window.top === window;
    } catch {
      return false;
    }
  };

  /** 打开/切换页面：在当前窗口内切换；地址栏同步成当前页的独立地址 */
  const selectTab = useCallback(
    (next: RootTab) => {
      setTab(next);
      if (next !== DEFAULT_ROOT_TAB) {
        setOpenTabs((prev) => (prev.includes(next) ? prev : [...prev, next]));
      }
      // 主页地址固定根路径 /，其余页换成各自路径；刷新/复制链接都停在当前页
      if (!detachedLayout && canSyncPageUrl()) {
        try {
          window.history.replaceState(null, "", rootTabPath(next));
        } catch {
          /* ignore */
        }
      }
    },
    [detachedLayout],
  );

  // 当前页落盘：刷新后回到上次页面（带 initialTab / detached 的外壳以地址为准，不写回）
  useEffect(() => {
    if (detachedLayout || urlTab) return;
    writeOpenTabsStorage({ tabs: openTabs, active: tab });
  }, [detachedLayout, urlTab, openTabs, tab]);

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

  useEffect(() => {
    if (tab !== "feudal3d") return;
    return startFeudal3dViewSync();
  }, [tab]);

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
  const isRadarTeachTab = tab === "radarTeach";
  const isHexabotTab = tab === "hexabot";
  const isMechAssemblyTab = tab === "mechAssembly";
  const isFeudalWorldTab = tab === "feudalworld";
  const isSketchTab = tab === "sketch";
  const isKagurataisenTab = tab === "kagurataisen";
  const isGithubTab = tab === "github";
  const isFileBrowserTab = tab === "fileBrowser";
  const isDevinDashboardTab = tab === "devinDashboard";
  const isCursorDashboardTab = tab === "cursorDashboard";
  const isOpenCodeDashboardTab = tab === "opencodeDashboard";
  const isBuildDashboardTab = tab === "buildDashboard";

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
    isGraphTab
      ? "root-main root-main--graph-tab"
      : isFeudal3dTab
        ? "root-main root-main--feudal3d-tab"
        : isRadarTeachTab
          ? "root-main root-main--radar-teach-tab"
          : isHexabotTab
            ? "root-main root-main--hexabot-tab"
          : isMechAssemblyTab
            ? "root-main root-main--mech-assembly-tab"
          : isFeudalWorldTab
            ? "root-main root-main--endfield-tab"
            : isSketchTab
              ? "root-main root-main--sketch-tab"
              : isKagurataisenTab
                ? "root-main root-main--kagurataisen-tab"
                : isGithubTab
                  ? "root-main root-main--github-tab"
                  : isFileBrowserTab
                    ? "root-main root-main--file-browser-tab"
                    : isDevinDashboardTab || isCursorDashboardTab || isOpenCodeDashboardTab || isBuildDashboardTab
                      ? "root-main root-main--devin-dashboard-tab"
                      : "root-main";

  const tabBody =
    tab === DEFAULT_ROOT_TAB ? (
      <MenuHomePage tab={tab} selectTab={selectTab} />
    ) : tab === "chatLite" ? (
      <AiChatLitePage />
    ) : tab === "devinDashboard" ? (
      <DevinDashboardPage />
    ) : tab === "cursorDashboard" ? (
      <CursorDashboardPage />
    ) : tab === "opencodeDashboard" ? (
      <OpenCodeDashboardPage />
    ) : tab === "buildDashboard" ? (
      <BuildDashboardPage />
    ) : tab === "buildCli" ? (
      <BuildCliPage />
    ) : tab === "devinCli" ? (
      <DevinCliPage />
    ) : tab === "workflowHall" ? (
      <WorkflowHallPage />
    ) : tab === "aiWorkflow" ? (
      <AiWorkflowPage />
    ) : tab === "aiMemory" ? (
      <AiMemoryPage />
    ) : tab === "codeChatMemory" ? (
      <CodeChatMemoryPage />
    ) : tab === "ttsAudio" ? (
      <TtsAudioPage />
    ) : tab === "modelingWorkflow" ? (
      <ModelingWorkflowPage />
    ) : tab === "chili3d" ? (
      <Chili3dPage />
    ) : tab === "feudal3d" ? (
      <Feudal3dPage />
    ) : tab === "mechAssembly" ? (
      <MechAssemblyPage />
    ) : tab === "simpleRobot" ? (
      <SimpleRobotPage />
    ) : tab === "radarTeach" ? (
      <RadarTeachPage />
    ) : tab === "kancolleFleet" ? (
      <KancolleFleetPage />
    ) : tab === "hexabot" ? (
      <HexabotPage />
    ) : tab === "feudalworld" ? (
      <EndfieldPage />
    ) : tab === "skyrimAi" ? (
      <SkyrimAiPage />
    ) : tab === "gtaBuddy" ? (
      <GtaBuddyPage />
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
      <DesignNotesPage />
    ) : tab === "todoTask" ? (
      <TodoTaskPage />
    ) : tab === "dailySchedule" ? (
      <DailySchedulePage />
    ) : tab === "planCards" ? (
      <PlanCardsPage />
    ) : tab === "planQuota" ? (
      <PlanQuotaPage />
    ) : tab === "extraPartList" ? (
      <ExtraPartListPage />
    ) : tab === "pcMonitor" ? (
      <PcMonitorPage />
    ) : tab === "serviceMonitor" ? (
      <ServiceMonitorPage />
    ) : tab === "fleetMachines" ? (
      <FleetMachinesPage />
    ) : tab === "tStartupLog" ? (
      <TStartupLogPage />
    ) : tab === "gitLog" ? (
      <GitLogPage />
    ) : tab === "diary" ? (
      <DiaryPage />
    ) : tab === "dailyNotes" ? (
      <DailyNotesPage />
    ) : tab === "yesterdayReview" ? (
      <YesterdayReviewPage autoSummarize={yesterdayAutoReview} />
    ) : tab === "arxivReader" ? (
      <ArxivReaderPage />
    ) : tab === "ehentai" ? (
      <EhentaiPage />
    ) : tab === "ehManga" ? (
      <EhMangaPage />
    ) : tab === "cosplay" ? (
      <CosplayPage />
    ) : tab === "hinaStory" ? (
      <HinaStoryPage />
    ) : tab === "customStory" ? (
      <CustomStoryPage />
    ) : tab === "kagurataisen" ? (
      <KagurataisenPage />
    ) : tab === "github" ? (
      <GithubPage />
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
    ) : tab === "supervisorAgent" ? (
      <SupervisorAgentPage />
    ) : tab === "about" ? (
      <AboutPage />
    ) : tab === "deepseekSettings" || tab === "modelSettings" ? (
      <ModelSettingsPage />
    ) : tab === "generalSettings" ? (
      <GeneralSettingsPage />
    ) : tab === "sketch" ? (
      <SketchPage />
    ) : tab === "kaoyanMath" ? (
      <KaoyanQuizPage subject="math" />
    ) : tab === "kaoyanEnglish" ? (
      <KaoyanQuizPage subject="english" />
    ) : tab === "kaoyanMechanical" ? (
      <KaoyanQuizPage subject="mechanical" />
    ) : tab === "kaoyanFormula" ? (
      <KaoyanFormulaPage />
    ) : tab === "mechChallenge" ? (
      <MechChallengePage />
    ) : tab === "coursePicker" ? (
      <CoursePickerPage />
    ) : tab === "mechVideoWatch" ? (
      <MechVideoWatchPage />
    ) : tab === "aiMonitor" ? (
      <AiMonitorRoomPage />
    ) : tab === "mathVideos" ? (
      <MathVideosPage />
    ) : tab === "dailyQuiz" ? (
      <DailyQuizPage />
    ) : tab === "modMonitor" ? (
      <ModMonitorPage />
    ) : tab === "fileBrowser" ? (
      <FileBrowserPage />
    ) : tab === "aiModelPrice" ? (
      <AiModelPricePage />
    ) : tab === "quadTrain" ? (
      <QuadTrainPage />
    ) : null;

  // musicRoom 不进上面的三元：常驻实例切页签不卸载（B站 iframe 重载会从头播）
  const musicRoomPane = musicRoomEverOpened ? (
    <div style={{ display: tab === "musicRoom" ? "block" : "none" }}>
      <MusicRoomPage />
    </div>
  ) : tab === "musicRoom" ? (
    <MusicRoomPage />
  ) : null;

  const tabContent = (
    <>
      {musicRoomPane}
      {tabBody}
    </>
  );

  if (detachedLayout) {
    return (
      <DetachedFloatingShell tab={tab} codeVersion={codeVersion}>
        <main className={tabMainClass}>
          <Suspense
            fallback={
              <div style={{ padding: 16, color: "#4e5969" }}>加载中…</div>
            }
          >
            {tabContent ?? (
              <div style={{ padding: 16, color: "#c03639" }}>
                未知页签：{tab}
              </div>
            )}
          </Suspense>
        </main>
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

      <main className={tabMainClass} onPointerDown={onMainPointerDown}>
        <Suspense fallback={null}>{tabContent}</Suspense>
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
            <Suspense fallback={null}>
              <SwPluginLogPage />
            </Suspense>
          </div>
        </aside>
      ) : null}
      <SwBridgeToast />
    </div>
  );
}
