import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { readAppCache, writeAppCache } from "./appLocalCache";
import { requestAssistantReply, getChatApiUrl } from "./chatAssistantReply";
import { collectYesterdayReview, buildReviewSummaryCacheKey } from "./yesterdayReviewApi";
import { formatYesterdayReviewForLlm } from "./yesterdayReviewContext";
import type { YesterdayReviewSnapshot } from "./yesterdayReviewApi";
import { groupRowsByOrderFolder } from "./orderFolderUtils";
import MarkdownContent from "./MarkdownContent";
import { fetchTodayArxivCadPapers } from "./arxivCadApi";
import type { ArxivCadResult } from "./arxivCadApi";
import { ARXIV_READER_PAPER_HANDOFF_KEY } from "./ArxivReaderPage";
import { requestRootTab } from "./rootTabs";
import { parseChatMessagesFromCache, type ChatMessage } from "./aiChatShared";
import { YESTERDAY_REVIEW_DAILY_POPUP_ENABLED_KEY } from "./yesterdayReviewDailyPopup";
import { openUrlInDefaultBrowser } from "./electronApi";

const SUMMARY_CACHE_PREFIX = "yesterday_review_summary_";
const DAILY_REVIEW_CHAT_PREFIX = "yesterday_review_ai_chat_";

function yesterdayDateKey(now = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function todayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function dailyReviewChatCacheKey(dateKey = todayDateKey()): string {
  return `${DAILY_REVIEW_CHAT_PREFIX}${dateKey}`;
}

function summaryCacheKey(reviewDate: string, includeToday: boolean): string {
  return `${SUMMARY_CACHE_PREFIX}${buildReviewSummaryCacheKey(reviewDate, includeToday)}`;
}

/** 去掉 AI 偶尔包裹的 ```markdown 围栏 */
function normalizeAiMarkdown(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  if (fenced) {
    return fenced[1].trim();
  }
  return trimmed;
}

type YesterdayReviewPageProps = {
  autoSummarize?: boolean;
};

function readAutoReviewFlag(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("autoReview") === "1";
  } catch {
    return false;
  }
}

function OrderFolderGroupedPanel<T extends { orderFolder: string }>({
  rows,
  sectionLabel,
  emptyText,
  renderItem,
  getItemKey,
}: {
  rows: T[];
  sectionLabel: string;
  emptyText: string;
  renderItem: (row: T) => ReactNode;
  getItemKey: (row: T, idx: number) => string;
}) {
  const groups = useMemo(() => groupRowsByOrderFolder(rows), [rows]);
  if (!rows.length) {
    return <p className="toolbar-muted">{emptyText}</p>;
  }
  return (
    <>
      {groups.map(({ orderFolder, items }) => (
        <div key={orderFolder} className="yesterday-review-folder-group">
          <h4 className="yesterday-review-folder-head">
            <span className="yesterday-review-path">{orderFolder}</span>
            <span>
              {" "}
              · {sectionLabel}（{items.length}）
            </span>
          </h4>
          <ul className="yesterday-review-list">
            {items.map((row, idx) => (
              <li key={getItemKey(row, idx)}>{renderItem(row)}</li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

export default function YesterdayReviewPage({
  autoSummarize: autoSummarizeProp = false,
}: YesterdayReviewPageProps) {
  const autoSummarize = autoSummarizeProp || readAutoReviewFlag();
  const [reviewDate, setReviewDate] = useState(() => yesterdayDateKey());
  const [includeToday, setIncludeToday] = useState(true);
  const [dailyPopupEnabled, setDailyPopupEnabled] = useState(false);
  const [snapshot, setSnapshot] = useState<YesterdayReviewSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiSummary, setAiSummary] = useState("");
  const [aiWorking, setAiWorking] = useState(false);
  const [arxivResult, setArxivResult] = useState<ArxivCadResult | null>(null);
  const [arxivLoading, setArxivLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatWorking, setChatWorking] = useState(false);
  const [status, setStatus] = useState("");

  const totals = useMemo(() => {
    if (!snapshot) {
      return { parts: 0, topo: 0, workflow: 0, newTodos: 0, todoImages: 0 };
    }
    return {
      parts: snapshot.newPartDrawingRows.length,
      topo: snapshot.newTopologyParts.length,
      workflow: snapshot.newWorkflowStatusChanges.length,
      newTodos: snapshot.newTodoTasks.length,
      todoImages: snapshot.newTodoTasks.filter((task) => Boolean(task.imageDataUrl)).length,
    };
  }, [snapshot]);

  const loadSnapshot = useCallback(async (dateKey: string, withToday: boolean) => {
    setLoading(true);
    setStatus("正在读取数据库…");
    try {
      const data = await collectYesterdayReview(dateKey, { includeToday: withToday });
      setSnapshot(data);
      if (!data.success) {
        setStatus(data.message);
      } else {
        setStatus(
          `${data.reviewPeriodLabel} · 出图 ${data.newPartDrawingRows.length} · 拓扑 ${data.newTopologyParts.length} · 流程状态 ${data.newWorkflowStatusChanges.length} · 待办(5天) ${data.newTodoTasks.length}`,
        );
      }
      const cached = await readAppCache(summaryCacheKey(dateKey, withToday));
      setAiSummary(cached ? normalizeAiMarkdown(cached) : "");
    } catch (error) {
      setStatus(`加载失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTodayArxivCadPapers = useCallback(async () => {
    setArxivLoading(true);
    try {
      setArxivResult(await fetchTodayArxivCadPapers());
    } finally {
      setArxivLoading(false);
    }
  }, []);

  /** 把论文递给 arXiv 阅读页并切换过去（sessionStorage 单程交接，读完即删） */
  const openPaperInReader = useCallback((paper: ArxivCadResult["papers"][number]) => {
    try {
      sessionStorage.setItem(ARXIV_READER_PAPER_HANDOFF_KEY, JSON.stringify(paper));
    } catch {
      /* 写不进就只切页 */
    }
    requestRootTab("arxivReader");
  }, []);

  const runAiSummary = useCallback(async () => {
    if (!snapshot?.success) {
      setStatus("请先成功加载复盘数据");
      return;
    }
    if (!getChatApiUrl()) {
      setStatus("未配置 VITE_CHAT_API_URL，无法请求 AI");
      return;
    }
    setAiWorking(true);
    setStatus("AI 总结生成中…");
    try {
      const prompt = formatYesterdayReviewForLlm(snapshot, autoSummarize, arxivResult?.papers ?? []);
      const reply = await requestAssistantReply([], prompt, {
        plainCompletion: true,
        noMemoryInject: true,
      });
      const text = normalizeAiMarkdown(reply.displayText);
      setAiSummary(text);
      await writeAppCache(
        summaryCacheKey(snapshot.reviewDate, snapshot.includeToday),
        text,
      );
      setStatus("AI 总结已生成");
    } catch (error) {
      setStatus(`AI 总结失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setAiWorking(false);
    }
  }, [snapshot, autoSummarize, arxivResult]);

  const reviewAiContext = useMemo(
    () => (snapshot?.success ? formatYesterdayReviewForLlm(snapshot, false, arxivResult?.papers ?? []) : ""),
    [snapshot, arxivResult],
  );

  const sendReviewChat = useCallback(async () => {
    const input = chatInput.trim();
    if (!input || chatWorking) return;
    if (!getChatApiUrl()) {
      setStatus("未配置 VITE_CHAT_API_URL，无法请求 AI");
      return;
    }
    const userMessage: ChatMessage = {
      id: `review-chat-user-${Date.now()}`,
      role: "user",
      content: input,
      createdAt: Date.now(),
      ...(chatMessages.length === 0 && reviewAiContext ? { llmContext: reviewAiContext } : {}),
    };
    const nextMessages = [...chatMessages, userMessage];
    setChatMessages(nextMessages);
    setChatInput("");
    setChatWorking(true);
    try {
      const reply = await requestAssistantReply(nextMessages, input, {
        plainCompletion: true,
        noMemoryInject: true,
      });
      const assistantMessage: ChatMessage = {
        id: `review-chat-assistant-${Date.now()}`,
        role: "assistant",
        content: normalizeAiMarkdown(reply.displayText),
        createdAt: Date.now(),
      };
      const completed = reply.clearChatContext ? [assistantMessage] : [...nextMessages, assistantMessage];
      setChatMessages(completed);
      await writeAppCache(dailyReviewChatCacheKey(), JSON.stringify(completed));
      setStatus("AI 对话已更新");
    } catch (error) {
      setChatMessages(chatMessages);
      setChatInput(input);
      setStatus(`AI 对话失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setChatWorking(false);
    }
  }, [chatInput, chatWorking, chatMessages, reviewAiContext]);

  const clearReviewChat = useCallback(async () => {
    setChatMessages([]);
    await writeAppCache(dailyReviewChatCacheKey(), "[]");
    setStatus("今日 AI 对话已清空");
  }, []);

  useEffect(() => {
    void loadSnapshot(reviewDate, includeToday);
  }, [reviewDate, includeToday, loadSnapshot]);

  useEffect(() => {
    void loadTodayArxivCadPapers();
  }, [loadTodayArxivCadPapers]);

  useEffect(() => {
    void readAppCache(dailyReviewChatCacheKey()).then((raw) => {
      setChatMessages(parseChatMessagesFromCache(raw));
    });
  }, []);

  useEffect(() => {
    void readAppCache(YESTERDAY_REVIEW_DAILY_POPUP_ENABLED_KEY).then((value) => {
      setDailyPopupEnabled(value === "1");
    });
  }, []);

  const toggleDailyPopup = useCallback((enabled: boolean) => {
    setDailyPopupEnabled(enabled);
    void writeAppCache(YESTERDAY_REVIEW_DAILY_POPUP_ENABLED_KEY, enabled ? "1" : "0");
  }, []);

  useEffect(() => {
    if (!autoSummarize || loading || aiWorking || arxivLoading || !arxivResult || !snapshot?.success) {
      return;
    }
    if (aiSummary.trim()) {
      return;
    }
    void runAiSummary();
  }, [autoSummarize, loading, aiWorking, arxivLoading, arxivResult, snapshot, aiSummary, runAiSummary]);

  return (
    <div className="yesterday-review-shell">
      <header className="yesterday-review-head">
        <div>
          <h2>昨日复盘</h2>
          <p className="toolbar-muted">
            汇总复盘区间内（默认含昨日与今日）各业务文件夹（路径含「订单」「散件」或「打包机」）内的出图、拓扑、流程状态变化，以及 5 天内仍未完成的待做任务，并可由 AI 生成总结。
          </p>
          {snapshot?.reviewPeriodLabel ? (
            <p className="toolbar-muted">当前区间：{snapshot.reviewPeriodLabel}</p>
          ) : null}
        </div>
        <div className="yesterday-review-head-actions">
          <label className="yesterday-review-date-label">
            起始日期
            <input
              type="date"
              value={reviewDate}
              max={todayDateKey()}
              onChange={(event) => setReviewDate(event.target.value)}
            />
          </label>
          <label className="yesterday-review-include-today">
            <input
              type="checkbox"
              checked={includeToday}
              onChange={(event) => setIncludeToday(event.target.checked)}
            />
            含今日
          </label>
          <label className="yesterday-review-daily-popup">
            <input
              type="checkbox"
              checked={dailyPopupEnabled}
              title="开启后，应用每天首次启动时弹出昨日复盘"
              onChange={(event) => toggleDailyPopup(event.target.checked)}
            />
            每日弹窗
          </label>
          <button
            type="button"
            onClick={() => void loadSnapshot(reviewDate, includeToday)}
            disabled={loading}
          >
            {loading ? "刷新中…" : "刷新数据"}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => void runAiSummary()}
            disabled={aiWorking || loading || !snapshot?.success}
          >
            {aiWorking ? "AI 总结中…" : "AI 总结"}
          </button>
        </div>
      </header>

      <p className="toolbar-muted yesterday-review-status">{status}</p>

      <section className="yesterday-review-panel yesterday-review-arxiv-panel">
        <div className="yesterday-review-arxiv-head">
          <div>
            <h3>今日 arXiv · CAD 相关论文</h3>
            <p className="toolbar-muted">
              按 arXiv 当日提交记录筛选计算机辅助设计、参数化 CAD 与 CAD 模型相关论文。
              {arxivResult?.dateKey ? `（${arxivResult.dateKey}）` : ""}
            </p>
          </div>
          <button type="button" onClick={() => void loadTodayArxivCadPapers()} disabled={arxivLoading}>
            {arxivLoading ? "读取中…" : "刷新论文"}
          </button>
        </div>
        {!arxivResult ? (
          <p className="toolbar-muted">正在读取今日论文…</p>
        ) : !arxivResult.success ? (
          <p className="toolbar-muted">读取失败：{arxivResult.message}</p>
        ) : !arxivResult.papers.length ? (
          <p className="toolbar-muted">{arxivResult.message}。</p>
        ) : (
          <ul className="yesterday-review-list yesterday-review-arxiv-list">
            {arxivResult.papers.map((paper) => (
              <li key={paper.id}>
                <div className="yesterday-review-arxiv-title-row">
                  <a
                    href={paper.absUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => {
                      event.preventDefault();
                      openUrlInDefaultBrowser(paper.absUrl);
                    }}
                  >
                    <strong>{paper.title}</strong>
                  </a>
                  <button
                    type="button"
                    className="yesterday-review-arxiv-read"
                    title="在 arXiv 阅读页打开（支持选词翻译）"
                    onClick={() => openPaperInReader(paper)}
                  >
                    阅读
                  </button>
                </div>
                <span>{paper.authors.slice(0, 5).join("、") || "作者信息未提供"}</span>
                <span className="toolbar-muted">
                  {paper.categories.join(", ")} · {paper.publishedAt || paper.updatedAt}
                </span>
                {paper.summary ? <span>{paper.summary}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {!autoSummarize && (
        <div className="yesterday-review-grid">
          <section className="yesterday-review-panel">
            <h3>新增出图/尺寸（{totals.parts}）</h3>
            <OrderFolderGroupedPanel
              rows={snapshot?.newPartDrawingRows ?? []}
              sectionLabel="新增出图/尺寸"
              emptyText="无记录（仅统计订单/散件/打包机文件夹内）"
              getItemKey={(row, idx) => `${row.filePath}-${idx}`}
              renderItem={(row) => (
                <>
                  <strong>{row.partName || "（未命名）"}</strong>
                  <span>{row.category || "未分类"}</span>
                  <span>{row.specDimension || "—"}</span>
                  <span className="toolbar-muted">{row.createdAt}</span>
                </>
              )}
            />
          </section>

          <section className="yesterday-review-panel">
            <h3>新增拓扑零件（{totals.topo}）</h3>
            <OrderFolderGroupedPanel
              rows={snapshot?.newTopologyParts ?? []}
              sectionLabel="新增拓扑零件"
              emptyText="无记录（仅统计订单/散件/打包机文件夹内）"
              getItemKey={(row, idx) => `${row.filePath}-${idx}`}
              renderItem={(row) => (
                <>
                  <strong>{row.partName || "（未命名）"}</strong>
                  <span className="yesterday-review-path">{row.filePath || "—"}</span>
                  <span className="toolbar-muted">{row.createdAt}</span>
                </>
              )}
            />
          </section>

          <section className="yesterday-review-panel yesterday-review-panel--workflow">
            <h3>流程大厅 · 状态变化（{totals.workflow}）</h3>
            <OrderFolderGroupedPanel
              rows={snapshot?.newWorkflowStatusChanges ?? []}
              sectionLabel="状态变化"
              emptyText="无记录（仅统计订单/散件/打包机文件夹内）"
              getItemKey={(row, idx) => `${row.orderFolder}-${row.partName}-${row.changedAt}-${idx}`}
              renderItem={(row) => (
                <>
                  <strong>
                    {row.partName || "（未命名）"}
                    {row.categoryGroup ? ` · ${row.categoryGroup}` : ""}
                  </strong>
                  <span>{row.productionStatus || "—"}</span>
                  <span className="toolbar-muted">{row.changedAt}</span>
                </>
              )}
            />
          </section>

          <section className="yesterday-review-panel">
            <h3>
              5 天内未完成待做（{totals.newTodos}）
              {totals.todoImages ? ` · 图片 ${totals.todoImages} 张` : ""}
            </h3>
            {!snapshot?.newTodoTasks.length ? (
              <p className="toolbar-muted">无未完成项</p>
            ) : (
              <ul className="yesterday-review-list">
                {snapshot.newTodoTasks.map((task) => (
                  <li key={task.id}>
                    <strong>{task.title}</strong>
                    {task.note ? <span>{task.note}</span> : null}
                    {task.imageDataUrl ? (
                      <img
                        className="yesterday-review-todo-image"
                        src={task.imageDataUrl}
                        alt={`${task.title} 附件图片`}
                        loading="lazy"
                      />
                    ) : null}
                    <span className="toolbar-muted">
                      {new Date(task.createdAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <section className="yesterday-review-summary-panel">
        <h3>AI 总结</h3>
        {aiSummary ? (
          <MarkdownContent
            markdown={aiSummary}
            className="yesterday-review-summary-md"
          />
        ) : (
          <p className="toolbar-muted">点击「AI 总结」生成；开启「每日弹窗」后，每天首次启动会自动尝试生成。</p>
        )}
        <div className="yesterday-review-chat">
          <div className="yesterday-review-chat-head">
            <h4>继续和 AI 对话</h4>
            <span className="toolbar-muted">仅保留今天的对话，明天自动清空</span>
            <button type="button" onClick={() => void clearReviewChat()} disabled={chatWorking || !chatMessages.length}>
              清空今日对话
            </button>
          </div>
          {chatMessages.length ? (
            <div className="yesterday-review-chat-messages">
              {chatMessages.map((message) => (
                <div key={message.id} className={`yesterday-review-chat-message yesterday-review-chat-message--${message.role}`}>
                  <span className="yesterday-review-chat-role">{message.role === "assistant" ? "AI" : "我"}</span>
                  {message.role === "assistant" ? <MarkdownContent markdown={message.content} /> : <span>{message.content}</span>}
                </div>
              ))}
              {chatWorking ? <p className="toolbar-muted">AI 思考中…</p> : null}
            </div>
          ) : (
            <p className="toolbar-muted">可以直接询问论文启发、任务优先级，或让 AI 结合今日复盘展开说明。</p>
          )}
          <form className="yesterday-review-chat-form" onSubmit={(event) => { event.preventDefault(); void sendReviewChat(); }}>
            <input
              value={chatInput}
              onChange={(event) => setChatInput(event.target.value)}
              placeholder="输入问题，和 AI 继续聊…"
              disabled={chatWorking}
            />
            <button type="submit" className="primary" disabled={chatWorking || !chatInput.trim()}>
              {chatWorking ? "发送中…" : "发送"}
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}
