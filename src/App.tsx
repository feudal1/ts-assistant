import { useCallback, useEffect, useState } from "react";
import AiChatPage from "./AiChatPage";
import { getChatApiUrl } from "./chatAssistantReply";
import { ensureSwCommandAiBatchSchedulerStarted } from "./swCommandAiBatch";
import {
  ensureSwPeriodicContextLlmStarted,
  SW_PERIODIC_CONTEXT_LLM_EVENT,
  type SwPeriodicContextLlmDetail,
} from "./swPeriodicContextLlm";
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
import { getElectronApi, isElectron } from "./electronApi";

const DESKTOP_ONLY_POPOUT_HINT =
  "「SW 命令」独立窗口仅在 Electron 桌面版可用。\n\n" +
  "若你在浏览器里打开了 localhost：请关掉该标签，改用自动弹出的桌面窗口。\n\n" +
  "若使用 npm run dev：不要用「--mode web」模式（例如 dev:web+sw 只有浏览器）；可改用 npm run dev:all 或默认 vite（会启动 Electron）。";

type RootTab =
  | "chat"
  | "workflow"
  | "partDrawing"
  | "partVersionTree"
  | "knowledgeGraph"
  | "todoTask"
  | "agentMemoryGraph"
  | "orders"
  | "swCommands"
  | "pythonCommands"
  | "caxaCommands"
  | "pluginLog";

const ROOT_TAB_IDS: readonly RootTab[] = [
  "chat",
  "workflow",
  "partDrawing",
  "partVersionTree",
  "knowledgeGraph",
  "todoTask",
  "agentMemoryGraph",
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

function formatCountdown(remainingMs: number): string {
  const s = Math.max(0, Math.ceil(remainingMs / 1000));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export default function App() {
  const [detachedLayout] = useState(() => readDetachedWindowFlag());
  const [tab, setTab] = useState<RootTab>(() => parseInitialTabFromUrl() ?? "chat");
  const [swLlmTick, setSwLlmTick] = useState<SwPeriodicContextLlmDetail | null>(null);

  useEffect(() => {
    const onTick = (ev: Event) => {
      const e = ev as CustomEvent<SwPeriodicContextLlmDetail>;
      if (e.detail) setSwLlmTick(e.detail);
    };
    window.addEventListener(SW_PERIODIC_CONTEXT_LLM_EVENT, onTick);
    ensureSwCommandAiBatchSchedulerStarted();
    ensureSwPeriodicContextLlmStarted();
    return () => window.removeEventListener(SW_PERIODIC_CONTEXT_LLM_EVENT, onTick);
  }, []);

  const goChat = useCallback(() => setTab("chat"), []);
  const goWorkflow = useCallback(() => setTab("workflow"), []);
  const goPartDrawing = useCallback(() => setTab("partDrawing"), []);
  const goPartVersionTree = useCallback(() => setTab("partVersionTree"), []);
  const goKnowledgeGraph = useCallback(() => setTab("knowledgeGraph"), []);
  const goTodoTask = useCallback(() => setTab("todoTask"), []);
  const goAgentMemoryGraph = useCallback(() => setTab("agentMemoryGraph"), []);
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
        {getChatApiUrl() && swLlmTick ? (
          <span
            className="toolbar-muted"
            style={{ fontSize: 12, whiteSpace: "nowrap", marginRight: 8 }}
            title="每 10 分钟用 SolidWorks 零件出图状态刷新一次对话（需本机插件桥）。"
          >
            {swLlmTick.working
              ? "SW→AI 汇总：请求中…"
              : `SW→AI 倒计时 ${formatCountdown(swLlmTick.remainingMs)}`}
          </span>
        ) : null}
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
            className={tab === "partDrawing" ? "root-tab root-tab--active" : "root-tab"}
            onClick={goPartDrawing}
          >
            零件出图状态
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
        ) : tab === "partDrawing" ? (
          <PartDrawingStatusPage />
        ) : tab === "partVersionTree" ? (
          <PartVersionTreePage />
        ) : tab === "knowledgeGraph" ? (
          <DesignKnowledgeGraphPage />
        ) : tab === "todoTask" ? (
          <TodoTaskPage />
        ) : tab === "agentMemoryGraph" ? (
          <AgentMemoryGraphPage />
        ) : tab === "orders" ? (
          <OrderPage />
        ) : tab === "swCommands" ? (
          <SolidWorksCommandsPage />
        ) : tab === "pythonCommands" ? (
          <PythonCommandsPage />
        ) : tab === "caxaCommands" ? (
          <CaxaCommandsPage />
        ) : (
          <SwPluginLogPage />
        )}
      </main>
    </div>
  );
}
