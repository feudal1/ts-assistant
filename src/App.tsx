import { useCallback, useEffect, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import { consumeYesterdayReviewDailyPopupAction } from "./yesterdayReviewDailyPopup";
import YesterdayReviewPage from "./YesterdayReviewPage";
import AiChatPage from "./AiChatPage";
import ImageVectorPage from "./ImageVectorPage";
import DesignKnowledgeGraphPage from "./DesignKnowledgeGraphPage";
import TodoTaskPage from "./TodoTaskPage";
import PartDrawingStatusPage from "./PartDrawingStatusPage";
import PartDrawingDimensionPage from "./PartDrawingDimensionPage";
import AgentMemoryGraphPage from "./AgentMemoryGraphPage";
import OrderPage from "./OrderPage";
import PartVersionTreePage from "./PartVersionTreePage";
import SolidWorksCommandsPage from "./SolidWorksCommandsPage";
import PythonCommandsPage from "./PythonCommandsPage";
import ShellCommandsPage from "./ShellCommandsPage";
import CaxaCommandsPage from "./CaxaCommandsPage";
import CadCommandsPage from "./CadCommandsPage";
import SwPluginLogPage from "./SwPluginLogPage";
import MateAnnotationPage from "./MateAnnotationPage";
import TopologyRegistryPage from "./TopologyRegistryPage";
import WorkflowHallPage from "./WorkflowHallPage";
import AboutPage from "./AboutPage";
import {
  ROOT_TAB_IDS,
  ROOT_TAB_LABELS,
  parseRootTabFromUrl,
  type RootTab,
} from "./rootTabs";
import { useRootTabDragPopout } from "./useRootTabDragPopout";
import SwBridgeToast from "./SwBridgeToast";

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
  const [tab, setTab] = useState<RootTab>(() => parseRootTabFromUrl() ?? "chat");
  const [yesterdayAutoReview, setYesterdayAutoReview] = useState(() => readAutoReviewFlag());
  const {
    canDragPopout,
    detachReady,
    ghost,
    onTabAuxClick,
    onTabPointerCancel,
    onTabPointerDown,
    onTabPointerMove,
    onTabPointerUp,
  } = useRootTabDragPopout();

  const selectTab = useCallback((next: RootTab) => setTab(next), []);

  const isGraphTab = tab === "knowledgeGraph" || tab === "agentMemoryGraph";

  useEffect(() => {
    if (detachedLayout || !isGraphTab) {
      document.documentElement.classList.remove("root-tab-graph");
      return;
    }
    document.documentElement.classList.add("root-tab-graph");
    return () => document.documentElement.classList.remove("root-tab-graph");
  }, [detachedLayout, isGraphTab]);

  useEffect(() => {
    if (detachedLayout) {
      return;
    }
    void (async () => {
      const action = await consumeYesterdayReviewDailyPopupAction();
      if (action === "detached") {
        await getElectronApi()?.openDetachedWindow("yesterdayReview", { autoReview: true });
      } else if (action === "tab") {
        setYesterdayAutoReview(true);
        setTab("yesterdayReview");
      }
    })();
  }, [detachedLayout]);

  return (
    <div
      className={
        detachedLayout
          ? "app-shell app-shell--detached"
          : isGraphTab
            ? "app-shell app-shell--graph-tab"
            : "app-shell"
      }
    >
      {!detachedLayout ? (
      <nav className="root-nav" aria-label="主导航">
        <div className="root-brand">工作项目助手</div>
        <div
          className={
            detachReady
              ? "root-tabs root-tabs--detach-ready"
              : "root-tabs"
          }
        >
          {ROOT_TAB_IDS.map((id) => (
            <button
              key={id}
              type="button"
              className={
                tab === id
                  ? canDragPopout
                    ? "root-tab root-tab--active root-tab--draggable"
                    : "root-tab root-tab--active"
                  : canDragPopout
                    ? "root-tab root-tab--draggable"
                    : "root-tab"
              }
              title={
                canDragPopout
                  ? `${ROOT_TAB_LABELS[id]}（按住并拖出标签栏可打开独立窗口，中键亦可）`
                  : ROOT_TAB_LABELS[id]
              }
              onPointerDown={onTabPointerDown(id)}
              onPointerMove={onTabPointerMove}
              onClick={() => {
                if (!isElectron()) selectTab(id);
              }}
              onPointerUp={(event) =>
                onTabPointerUp(event, () => selectTab(id))
              }
              onPointerCancel={onTabPointerCancel}
              onAuxClick={onTabAuxClick(id)}
            >
              {ROOT_TAB_LABELS[id]}
            </button>
          ))}
        </div>
      </nav>
      ) : null}

      {ghost ? (
        <div
          className="root-tab-drag-ghost"
          style={{
            left: ghost.x,
            top: ghost.y,
          }}
          aria-hidden
        >
          {ghost.label}
        </div>
      ) : null}

      <main
        className={
          tab === "chat"
            ? "root-main root-main--chat-tab"
            : isGraphTab
              ? "root-main root-main--graph-tab"
              : "root-main"
        }
      >
        {tab === "chat" ? (
          <AiChatPage />
        ) : tab === "workflowHall" ? (
          <WorkflowHallPage />
        ) : tab === "partDrawing" ? (
          <PartDrawingStatusPage />
        ) : tab === "partDrawingDimensions" ? (
          <PartDrawingDimensionPage />
        ) : tab === "mateAnnotation" ? (
          <MateAnnotationPage />
        ) : tab === "topologyRegistry" ? (
          <TopologyRegistryPage />
        ) : tab === "partVersionTree" ? (
          <PartVersionTreePage />
        ) : tab === "knowledgeGraph" ? (
          <DesignKnowledgeGraphPage />
        ) : tab === "todoTask" ? (
          <TodoTaskPage />
        ) : tab === "yesterdayReview" ? (
          <YesterdayReviewPage autoSummarize={yesterdayAutoReview} />
        ) : tab === "agentMemoryGraph" ? (
          <AgentMemoryGraphPage />
        ) : tab === "imageVector" ? (
          <ImageVectorPage />
        ) : tab === "orders" ? (
          <OrderPage />
        ) : tab === "swCommands" ? (
          <SolidWorksCommandsPage />
        ) : tab === "pythonCommands" ? (
          <PythonCommandsPage />
        ) : tab === "shellCommands" ? (
          <ShellCommandsPage />
        ) : tab === "caxaCommands" ? (
          <CaxaCommandsPage />
        ) : tab === "cadCommands" ? (
          <CadCommandsPage />
        ) : tab === "pluginLog" ? (
          <SwPluginLogPage />
        ) : tab === "about" ? (
          <AboutPage />
        ) : null}
      </main>
      {!detachedLayout ? <SwBridgeToast /> : null}
    </div>
  );
}
