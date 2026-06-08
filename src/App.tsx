import { useCallback, useState } from "react";
import AiChatPage from "./AiChatPage";
import ImageVectorPage from "./ImageVectorPage";
import DesignKnowledgeGraphPage from "./DesignKnowledgeGraphPage";
import TodoTaskPage from "./TodoTaskPage";
import WorkflowPage from "./WorkflowPage";
import PartDrawingStatusPage from "./PartDrawingStatusPage";
import AgentMemoryGraphPage from "./AgentMemoryGraphPage";
import OrderPage from "./OrderPage";
import PartVersionTreePage from "./PartVersionTreePage";
import SolidWorksCommandsPage from "./SolidWorksCommandsPage";
import PythonCommandsPage from "./PythonCommandsPage";
import CaxaCommandsPage from "./CaxaCommandsPage";
import SwPluginLogPage from "./SwPluginLogPage";
import MateAnnotationPage from "./MateAnnotationPage";
import WorkflowHallPage from "./WorkflowHallPage";
import { getElectronApi, isElectron } from "./electronApi";

const DESKTOP_ONLY_POPOUT_HINT =
  "「SW 命令」独立窗口仅在 Electron 桌面版可用。\n\n" +
  "若你在浏览器里打开了 localhost：请关掉该标签，改用自动弹出的桌面窗口。\n\n" +
  "若使用 npm run dev：不要用「--mode web」模式（例如 dev:web+sw 只有浏览器）；可改用 npm run dev:all 或默认 vite（会启动 Electron）。";

type RootTab =
  | "chat"
  | "workflow"
  | "workflowHall"
  | "partDrawing"
  | "mateAnnotation"
  | "partVersionTree"
  | "knowledgeGraph"
  | "todoTask"
  | "agentMemoryGraph"
  | "orders"
  | "swCommands"
  | "pythonCommands"
  | "caxaCommands"
  | "pluginLog"
  | "imageVector";

const ROOT_TAB_IDS: readonly RootTab[] = [
  "chat",
  "workflow",
  "workflowHall",
  "partDrawing",
  "mateAnnotation",
  "partVersionTree",
  "knowledgeGraph",
  "todoTask",
  "agentMemoryGraph",
  "imageVector",
  "orders",
  "swCommands",
  "pythonCommands",
  "caxaCommands",
  "pluginLog",
];

function parseInitialTabFromUrl(): RootTab | null {
  try {
    const raw = new URLSearchParams(window.location.search).get("initialTab");
    if (!raw || !ROOT_TAB_IDS.includes(raw as RootTab)) {
      return null;
    }
    return raw as RootTab;
  } catch {
    return null;
  }
}

function readDetachedWindowFlag(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("detached") === "1";
  } catch {
    return false;
  }
}

export default function App() {
  const [detachedLayout] = useState(() => readDetachedWindowFlag());
  const [tab, setTab] = useState<RootTab>(() => parseInitialTabFromUrl() ?? "chat");

  const goChat = useCallback(() => setTab("chat"), []);
  const goWorkflow = useCallback(() => setTab("workflow"), []);
  const goWorkflowHall = useCallback(() => setTab("workflowHall"), []);
  const goPartDrawing = useCallback(() => setTab("partDrawing"), []);
  const goMateAnnotation = useCallback(() => setTab("mateAnnotation"), []);
  const goPartVersionTree = useCallback(() => setTab("partVersionTree"), []);
  const goKnowledgeGraph = useCallback(() => setTab("knowledgeGraph"), []);
  const goTodoTask = useCallback(() => setTab("todoTask"), []);
  const goAgentMemoryGraph = useCallback(() => setTab("agentMemoryGraph"), []);
  const goImageVector = useCallback(() => setTab("imageVector"), []);
  const goOrders = useCallback(() => setTab("orders"), []);
  const goSwCommands = useCallback(() => setTab("swCommands"), []);
  const goPythonCommands = useCallback(() => setTab("pythonCommands"), []);
  const goCaxaCommands = useCallback(() => setTab("caxaCommands"), []);
  const goPluginLog = useCallback(() => setTab("pluginLog"), []);

  const openSwCommandsDetached = useCallback(() => {
    if (isElectron()) {
      void getElectronApi()?.openDetachedWindow("swCommands");
      return;
    }
    window.alert(DESKTOP_ONLY_POPOUT_HINT);
  }, []);

  return (
    <div className={detachedLayout ? "app-shell app-shell--detached" : "app-shell"}>
      {!detachedLayout ? (
      <nav className="root-nav" aria-label="主导航">
        <div className="root-brand">工作项目助手</div>
        <div className="root-tabs">
          <button
            type="button"
            className={tab === "chat" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goChat}
          >
            AI 对话
          </button>
          <button
            type="button"
            className={tab === "workflow" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goWorkflow}
          >
            流程管理
          </button>
          <button
            type="button"
            className={tab === "workflowHall" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goWorkflowHall}
          >
            流程大厅
          </button>
          <button
            type="button"
            className={tab === "partDrawing" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goPartDrawing}
          >
            零件出图状态
          </button>
          <button
            type="button"
            className={tab === "mateAnnotation" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goMateAnnotation}
          >
            配合标注
          </button>
          <button
            type="button"
            className={
              tab === "partVersionTree" ? "root-tab root-tab--active" : "root-tab"
            }
            onClick={goPartVersionTree}
          >
            零件版本树
          </button>
          <button
            type="button"
            className={tab === "knowledgeGraph" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goKnowledgeGraph}
          >
            设计笔记图谱
          </button>
          <button
            type="button"
            className={tab === "todoTask" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goTodoTask}
          >
            待做任务
          </button>
          <button
            type="button"
            className={tab === "agentMemoryGraph" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goAgentMemoryGraph}
          >
            Agent 记忆图谱
          </button>
          <button
            type="button"
            className={tab === "imageVector" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goImageVector}
          >
            图片向量库
          </button>
          <button
            type="button"
            className={tab === "orders" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goOrders}
          >
            订单管理
          </button>
          <div className="root-tab-cluster">
            <button
              type="button"
              className={
                tab === "swCommands" ? "root-tab root-tab--active" : "root-tab"
              }
              onClick={goSwCommands}
            >
              SW 命令
            </button>
            <button
              type="button"
              className={
                isElectron()
                  ? "root-tab root-tab--popout"
                  : "root-tab root-tab--popout root-tab--popout-web"
              }
              title={
                isElectron()
                  ? "在新窗口打开 SW 命令"
                  : "仅在 Electron 桌面窗口可用（点此查看说明）"
              }
              aria-label="在新窗口打开 SW 命令"
              onClick={openSwCommandsDetached}
            >
              新窗口
            </button>
          </div>
          <button
            type="button"
            className={
              tab === "pythonCommands" ? "root-tab root-tab--active" : "root-tab"
            }
            onClick={goPythonCommands}
          >
            Python 命令
          </button>
          <button
            type="button"
            className={
              tab === "caxaCommands" ? "root-tab root-tab--active" : "root-tab"
            }
            onClick={goCaxaCommands}
          >
            CAXA 命令
          </button>
          <button
            type="button"
            className={
              tab === "pluginLog" ? "root-tab root-tab--active" : "root-tab"
            }
            onClick={goPluginLog}
          >
            插件日志
          </button>
        </div>
      </nav>
      ) : null}

      <main className={tab === "chat" ? "root-main root-main--chat-tab" : "root-main"}>
        {tab === "chat" ? (
          <AiChatPage />
        ) : tab === "workflow" ? (
          <WorkflowPage />
        ) : tab === "workflowHall" ? (
          <WorkflowHallPage />
        ) : tab === "partDrawing" ? (
          <PartDrawingStatusPage />
        ) : tab === "mateAnnotation" ? (
          <MateAnnotationPage />
        ) : tab === "partVersionTree" ? (
          <PartVersionTreePage />
        ) : tab === "knowledgeGraph" ? (
          <DesignKnowledgeGraphPage />
        ) : tab === "todoTask" ? (
          <TodoTaskPage />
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
        ) : tab === "caxaCommands" ? (
          <CaxaCommandsPage />
        ) : tab === "pluginLog" ? (
          <SwPluginLogPage />
        ) : null}
      </main>
    </div>
  );
}
