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

type RootTab =
  | "chat"
  | "workflow"
  | "partDrawing"
  | "knowledgeGraph"
  | "todoTask"
  | "agentMemoryGraph"
  | "orders";

function formatCountdown(remainingMs: number): string {
  const s = Math.max(0, Math.ceil(remainingMs / 1000));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export default function App() {
  const [tab, setTab] = useState<RootTab>("chat");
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
  const goKnowledgeGraph = useCallback(() => setTab("knowledgeGraph"), []);
  const goTodoTask = useCallback(() => setTab("todoTask"), []);
  const goAgentMemoryGraph = useCallback(() => setTab("agentMemoryGraph"), []);
  const goOrders = useCallback(() => setTab("orders"), []);

  return (
    <div className="app-shell">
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
        </div>
      </nav>

      <main className="root-main">
        {tab === "chat" ? (
          <AiChatPage />
        ) : tab === "workflow" ? (
          <WorkflowPage />
        ) : tab === "partDrawing" ? (
          <PartDrawingStatusPage />
        ) : tab === "knowledgeGraph" ? (
          <DesignKnowledgeGraphPage />
        ) : tab === "todoTask" ? (
          <TodoTaskPage />
        ) : tab === "agentMemoryGraph" ? (
          <AgentMemoryGraphPage />
        ) : (
          <OrderPage />
        )}
      </main>
    </div>
  );
}
