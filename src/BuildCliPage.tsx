import { useCallback, useEffect, useRef, useState } from "react";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";
import MarkdownContent from "./MarkdownContent";

type ToolOption = { optionId: string; name: string; kind?: string };

type ChatItem =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "agent"; text: string }
  | { id: string; kind: "think"; text: string }
  | { id: string; kind: "tool"; toolCallId: string; title: string; toolKind: string; status: string; detail: string }
  | { id: string; kind: "plan"; entries: { content: string; status: string }[] }
  | { id: string; kind: "perm"; requestId: number | string; title: string; options: ToolOption[]; resolved: string }
  | { id: string; kind: "ask"; requestId: number | string; title: string; questions: { id: string; prompt: string; options: { id: string; label: string }[]; allowMultiple?: boolean }[]; resolved: string }
  | { id: string; kind: "planAsk"; requestId: number | string; name: string; overview: string; plan: string; resolved: string }
  | { id: string; kind: "sys"; text: string; warn?: boolean };

type ConfigOption = {
  id: string;
  name: string;
  category?: string;
  currentValue?: string;
  options?: { value: string; name: string }[];
};

type AgentState = "idle" | "starting" | "authenticating" | "ready" | "error";

const SESSION_STORAGE_KEY = "build-cli-session-id";
const CWD_STORAGE_KEY = "build-cli-cwd";
const DEFAULT_CWD = "E:\\code";

/** 会话总览「打开对话」带过来的 ?session= / ?cwd= 参数 */
function queryParam(name: string): string {
  try {
    return new URLSearchParams(window.location.search).get(name)?.trim() || "";
  } catch {
    return "";
  }
}

let itemSeq = 0;
function nextItemId(): string {
  itemSeq += 1;
  return `i${itemSeq}`;
}

function api(path: string): string {
  return `${getChatProxyOrigin()}/api/build-agent${path}`;
}

async function postJson(path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(api(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `HTTP ${res.status}`);
  return data;
}

function toolDetail(call: Record<string, unknown>): string {
  const parts: string[] = [];
  const locs = Array.isArray(call.locations) ? call.locations : [];
  for (const loc of locs) {
    const p = (loc as { path?: string }).path;
    if (p) parts.push(p);
  }
  const content = Array.isArray(call.content) ? call.content : [];
  for (const c of content) {
    const cc = c as { type?: string; content?: { text?: string }; text?: string };
    const t = cc.content?.text ?? cc.text;
    if (typeof t === "string" && t.trim()) parts.push(t.length > 500 ? `${t.slice(0, 500)}…` : t);
  }
  const raw = (call.rawInput ?? call.raw_input) as Record<string, unknown> | undefined;
  if (raw && typeof raw === "object") {
    for (const key of ["command", "cmd", "path", "file_path", "command_text"]) {
      const v = raw[key];
      if (typeof v === "string" && v.trim() && !parts.some((p) => p.includes(v))) {
        parts.unshift(v.length > 300 ? `${v.slice(0, 300)}…` : v);
        break;
      }
    }
  }
  return parts.join("\n");
}

export default function BuildCliPage() {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState("");
  const [agentState, setAgentState] = useState<AgentState>("idle");
  const [stateDetail, setStateDetail] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [sessionTitle, setSessionTitle] = useState("");
  const [working, setWorking] = useState(false);
  const [usage, setUsage] = useState<{ used: number; size: number } | null>(null);
  const [cwd, setCwd] = useState(() => {
    const fromQuery = queryParam("cwd");
    if (fromQuery) return fromQuery;
    try { return readScopedLocal(CWD_STORAGE_KEY) || DEFAULT_CWD; } catch { return DEFAULT_CWD; }
  });
  const [modeOpt, setModeOpt] = useState<ConfigOption | null>(null);
  const [modelOpt, setModelOpt] = useState<ConfigOption | null>(null);
  const [notice, setNotice] = useState("");

  const bottomRef = useRef<HTMLDivElement>(null);
  const esRef = useRef<EventSource | null>(null);
  const sessionRef = useRef("");
  const bootedRef = useRef(false);
  const toolIndexRef = useRef<Map<string, string>>(new Map());
  const openAgentRef = useRef<string | null>(null);
  const openThinkRef = useRef<string | null>(null);
  const openUserRef = useRef<string | null>(null);
  const openUserCmidRef = useRef<string>("");

  const closeStreams = useCallback(() => {
    openAgentRef.current = null;
    openThinkRef.current = null;
    openUserRef.current = null;
    openUserCmidRef.current = "";
  }, []);

  const applyEvent = useCallback((ev: Record<string, unknown>) => {
    const type = ev.type as string;
    if (type === "reset") {
      setItems([]);
      setUsage(null);
      toolIndexRef.current.clear();
      closeStreams();
      return;
    }
    if (type === "session_ready") {
      setWorking(false);
      return;
    }
    if (type === "user") {
      closeStreams();
      setItems((prev) => [...prev, { id: nextItemId(), kind: "user", text: String(ev.text || "") }]);
      setWorking(true);
      return;
    }
    if (type === "update") {
      const u = (ev.update || {}) as Record<string, unknown>;
      const kind = u.sessionUpdate as string;
      if (kind === "user_message_chunk") {
        // session/load 回放历史里的用户消息：按 clientMessageId 聚成逐条气泡
        const text = String((u.content as { text?: string })?.text ?? "");
        if (!text) return;
        const meta = (u._meta || {}) as Record<string, unknown>;
        const cmid = String(meta["cognition.ai/clientMessageId"] || "");
        if (cmid !== openUserCmidRef.current) {
          openUserRef.current = null;
          openUserCmidRef.current = cmid;
        }
        openAgentRef.current = null;
        openThinkRef.current = null;
        setItems((prev) => {
          const openId = openUserRef.current;
          if (openId && prev.some((i) => i.id === openId)) {
            return prev.map((i) => (i.id === openId && i.kind === "user" ? { ...i, text: i.text + text } : i));
          }
          const id = nextItemId();
          openUserRef.current = id;
          return [...prev, { id, kind: "user" as const, text }];
        });
        return;
      }
      if (kind === "agent_message_chunk") {
        const text = String((u.content as { text?: string })?.text ?? "");
        if (!text) return;
        openUserRef.current = null;
        setItems((prev) => {
          const openId = openAgentRef.current;
          if (openId && prev.some((i) => i.id === openId)) {
            return prev.map((i) => (i.id === openId && i.kind === "agent" ? { ...i, text: i.text + text } : i));
          }
          const id = nextItemId();
          openAgentRef.current = id;
          return [...prev, { id, kind: "agent" as const, text }];
        });
        return;
      }
      if (kind === "agent_thought_chunk") {
        const text = String((u.content as { text?: string })?.text ?? "");
        if (!text) return;
        openUserRef.current = null;
        setItems((prev) => {
          const openId = openThinkRef.current;
          if (openId && prev.some((i) => i.id === openId)) {
            return prev.map((i) => (i.id === openId && i.kind === "think" ? { ...i, text: i.text + text } : i));
          }
          const id = nextItemId();
          openThinkRef.current = id;
          return [...prev, { id, kind: "think" as const, text }];
        });
        return;
      }
      if (kind === "tool_call") {
        // 工具调用打断流式文本：其后的文本/思考属于新的块，不并入前面的气泡
        openAgentRef.current = null;
        openThinkRef.current = null;
        openUserRef.current = null;
        const toolCallId = String(u.toolCallId ?? "");
        const item: ChatItem = {
          id: nextItemId(),
          kind: "tool",
          toolCallId,
          title: String(u.title || u.kind || "工具调用"),
          toolKind: String(u.kind || ""),
          status: String(u.status || "pending"),
          detail: toolDetail(u),
        };
        toolIndexRef.current.set(toolCallId, item.id);
        setItems((prev) => [...prev, item]);
        return;
      }
      if (kind === "tool_call_update") {
        const toolCallId = String(u.toolCallId ?? "");
        const itemId = toolIndexRef.current.get(toolCallId);
        if (!itemId) return;
        setItems((prev) =>
          prev.map((i) => {
            if (i.id !== itemId || i.kind !== "tool") return i;
            const detail = toolDetail(u);
            return {
              ...i,
              title: typeof u.title === "string" && u.title ? u.title : i.title,
              status: typeof u.status === "string" && u.status ? u.status : i.status,
              detail: detail ? `${i.detail}${i.detail ? "\n" : ""}${detail}` : i.detail,
            };
          }),
        );
        return;
      }
      if (kind === "plan") {
        const entries = Array.isArray(u.entries) ? u.entries : [];
        setItems((prev) => {
          const last = prev[prev.length - 1];
          const entriesTyped = entries.map((e) => ({
            content: String((e as { content?: string }).content || ""),
            status: String((e as { status?: string }).status || ""),
          }));
          if (last?.kind === "plan") {
            return [...prev.slice(0, -1), { ...last, entries: entriesTyped }];
          }
          return [...prev, { id: nextItemId(), kind: "plan" as const, entries: entriesTyped }];
        });
        return;
      }
      if (kind === "session_info_update") {
        if (u.title) setSessionTitle(String(u.title));
        const meta = (u._meta || {}) as Record<string, unknown>;
        if (meta["cognition.ai/statusEnum"] != null) {
          setWorking(meta["cognition.ai/statusEnum"] === "working");
        }
        return;
      }
      if (kind === "current_mode_update") {
        setModeOpt((prev) => (prev ? { ...prev, currentValue: String(u.currentModeId || "") } : prev));
        return;
      }
      if (kind === "usage_update") {
        const used = Number(u.used || 0);
        const size = Number(u.size || 0);
        if (size > 0) setUsage({ used, size });
        return;
      }
      if (kind === "config_option_update") {
        const opts = Array.isArray(u.configOptions) ? (u.configOptions as ConfigOption[]) : [];
        for (const o of opts) {
          if (o.id === "mode") setModeOpt(o);
          if (o.id === "model") setModelOpt(o);
        }
        return;
      }
      return;
    }
    if (type === "ask_question") {
      setItems((prev) => [
        ...prev,
        {
          id: nextItemId(),
          kind: "ask",
          requestId: ev.requestId as number | string,
          title: String(ev.title || "需要回答"),
          questions: Array.isArray(ev.questions) ? (ev.questions as { id: string; prompt: string; options: { id: string; label: string }[]; allowMultiple?: boolean }[]) : [],
          resolved: "",
        },
      ]);
      return;
    }
    if (type === "create_plan") {
      setItems((prev) => [
        ...prev,
        {
          id: nextItemId(),
          kind: "planAsk",
          requestId: ev.requestId as number | string,
          name: String(ev.name || ""),
          overview: String(ev.overview || ""),
          plan: String(ev.plan || ""),
          resolved: "",
        },
      ]);
      return;
    }
    if (type === "ask_resolved") {
      setItems((prev) =>
        prev.map((i) =>
          i.kind === "ask" && i.requestId === ev.requestId
            ? { ...i, resolved: "answered" }
            : i,
        ),
      );
      return;
    }
    if (type === "plan_resolved") {
      setItems((prev) =>
        prev.map((i) =>
          i.kind === "planAsk" && i.requestId === ev.requestId
            ? { ...i, resolved: String((ev.outcome as { outcome?: string })?.outcome || "done") }
            : i,
        ),
      );
      return;
    }
    if (type === "permission") {
      const call = (ev.toolCall || {}) as Record<string, unknown>;
      const options = Array.isArray(ev.options) ? (ev.options as ToolOption[]) : [];
      setItems((prev) => [
        ...prev,
        {
          id: nextItemId(),
          kind: "perm",
          requestId: ev.requestId as number | string,
          title: String(call.title || "需要授权"),
          options,
          resolved: "",
        },
      ]);
      return;
    }
    if (type === "permission_resolved") {
      setItems((prev) =>
        prev.map((i) =>
          i.kind === "perm" && i.requestId === ev.requestId
            ? { ...i, resolved: String(ev.optionId || "denied") }
            : i,
        ),
      );
      return;
    }
    if (type === "prompt_done") {
      closeStreams();
      setWorking(false);
      if (ev.error) {
        setItems((prev) => [...prev, { id: nextItemId(), kind: "sys", text: `本轮出错：${String(ev.error)}`, warn: true }]);
      }
      return;
    }
    if (type === "agent_dead") {
      closeStreams();
      setWorking(false);
      setAgentState("idle");
      setItems((prev) => [...prev, { id: nextItemId(), kind: "sys", text: "Build Agent 进程已退出，点「启动」重新开始。", warn: true }]);
      return;
    }
    if (type === "cancelled") {
      setWorking(false);
      return;
    }
  }, [closeStreams]);

  const subscribe = useCallback((sid: string) => {
    esRef.current?.close();
    const es = new EventSource(api(`/events?sessionId=${encodeURIComponent(sid)}`));
    es.onmessage = (e) => {
      try { applyEvent(JSON.parse(e.data) as Record<string, unknown>); } catch { /* ignore */ }
    };
    es.onerror = () => { /* EventSource 自动重连 */ };
    esRef.current = es;
  }, [applyEvent]);

  const openSession = useCallback(async (sessionIdToLoad: string, cwdToUse: string) => {
    const data = await postJson("/session", { cwd: cwdToUse, sessionId: sessionIdToLoad || undefined });
    const sid = String(data.sessionId || "");
    if (!sid) throw new Error("未拿到 sessionId");
    if (sessionIdToLoad && data.loaded === false) {
      const reason = typeof data.loadError === "string" && data.loadError ? `：${data.loadError}` : "";
      setNotice(`原会话 ${sessionIdToLoad} 加载失败${reason}，已改为新建会话。`);
    }
    sessionRef.current = sid;
    setSessionId(sid);
    try { writeScopedLocal(SESSION_STORAGE_KEY, sid); writeScopedLocal(CWD_STORAGE_KEY, cwdToUse); } catch { /* ignore */ }
    const opts = Array.isArray(data.configOptions) ? (data.configOptions as ConfigOption[]) : [];
    for (const o of opts) {
      if (o.id === "mode") setModeOpt(o);
      if (o.id === "model") setModelOpt(o);
    }
    subscribe(sid);
  }, [subscribe]);

  const boot = useCallback(async () => {
    setNotice("");
    try {
      setAgentState("starting");
      const storedSession = queryParam("session") || (() => {
        try { return readScopedLocal(SESSION_STORAGE_KEY) || ""; } catch { return ""; }
      })();
      if (!storedSession || sessionRef.current) {
        setStateDetail("正在启动 agent acp 并登录（首次约 10 秒；需本机已登录 Cursor/Grok Build，或设 GROK_BUILD_API_KEY）…");
      }
      await postJson("/start", {});
      setAgentState("authenticating");
      setStateDetail("正在创建会话…");
      await openSession(storedSession, cwd);
      setAgentState("ready");
      setStateDetail("");
    } catch (e) {
      setAgentState("error");
      const msg = e instanceof Error ? e.message : String(e);
      setStateDetail(msg);
      setNotice(`Build 启动失败：${msg}`);
    }
  }, [cwd, openSession]);

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void boot();
    return () => { esRef.current?.close(); };
  }, [boot]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [items, working]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || !sessionRef.current) return;
    setDraft("");
    setNotice("");
    try {
      await postJson("/prompt", { sessionId: sessionRef.current, text });
    } catch (e) {
      setNotice(`发送失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [draft]);

  const cancel = useCallback(async () => {
    if (!sessionRef.current) return;
    try { await postJson("/cancel", { sessionId: sessionRef.current }); } catch { /* ignore */ }
  }, []);

  const newSession = useCallback(async () => {
    if (!window.confirm("新建会话？当前对话会保留在 Build 会话记录里。")) return;
    try {
      sessionRef.current = "";
      try { writeScopedLocal(SESSION_STORAGE_KEY, ""); } catch { /* ignore */ }
      setItems([]);
      await openSession("", cwd);
    } catch (e) {
      setNotice(`新建会话失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [cwd, openSession]);

  const setConfig = useCallback(async (configId: string, value: string) => {
    if (!sessionRef.current) return;
    try {
      const data = await postJson("/config", { sessionId: sessionRef.current, configId, value });
      const opts = Array.isArray(data.configOptions) ? (data.configOptions as ConfigOption[]) : [];
      for (const o of opts) {
        if (o.id === "mode") setModeOpt(o);
        if (o.id === "model") setModelOpt(o);
      }
    } catch (e) {
      setNotice(`切换失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, []);

  const resolvePermission = useCallback(async (requestId: number | string, optionId: string) => {
    if (!sessionRef.current) return;
    try {
      await postJson("/permission", { sessionId: sessionRef.current, requestId, optionId });
    } catch { /* 已被别处处理 */ }
  }, []);

  const answerAsk = useCallback(async (requestId: number | string, answers: { questionId: string; selectedOptionIds: string[] }[]) => {
    if (!sessionRef.current) return;
    try {
      await postJson("/ask-answer", {
        sessionId: sessionRef.current,
        requestId,
        outcome: { outcome: "answered", answers },
      });
    } catch { /* ignore */ }
  }, []);

  const answerPlan = useCallback(async (requestId: number | string, accept: boolean) => {
    if (!sessionRef.current) return;
    try {
      await postJson("/plan-answer", {
        sessionId: sessionRef.current,
        requestId,
        outcome: accept ? { outcome: "accepted" } : { outcome: "rejected", reason: "用户拒绝" },
      });
    } catch { /* ignore */ }
  }, []);

  const stateLabel: Record<AgentState, string> = {
    idle: "未启动",
    starting: "启动中…",
    authenticating: "登录/建会话中…",
    ready: "就绪",
    error: "出错",
  };

  return (
    <div className="chat-shell">
      <div className="chat-header-row">
        <p className="chat-intro">
          Grok Build / Cursor Agent 控制页：chat-proxy 常驻拉起 <code>agent acp</code>（Agent Client Protocol），
          消息流式回显；思考过程、工具调用都在对话里。桌面 Cursor 卡死时仍可用本页驱动本机 Agent。
          工作目录可改，模式（agent/plan/ask）/模型随时切。会话总览仍见菜单「Cursor」。
        </p>
      </div>

      <div className="devin-toolbar">
        <a className="devin-back-link" href="/cursor-dashboard" title="返回 Build 会话总览">← 会话总览</a>
        <span className={`devin-state devin-state--${agentState}`}>
          {stateLabel[agentState]}
          {working ? "·工作中" : ""}
        </span>
        {sessionTitle ? <span className="devin-title" title={sessionId}>{sessionTitle}</span> : null}
        <span className="devin-spacer" />
        <label className="devin-field">
          目录
          <input
            className="devin-cwd"
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            title="新会话的工作目录（改完点「新会话」生效）"
          />
        </label>
        {modeOpt?.options?.length ? (
          <select
            value={modeOpt.currentValue}
            onChange={(e) => void setConfig("mode", e.target.value)}
            title="会话模式"
          >
            {modeOpt.options.map((o) => (
              <option key={o.value} value={o.value}>{o.name}</option>
            ))}
          </select>
        ) : null}
        {modelOpt?.options?.length ? (
          <select
            value={modelOpt.currentValue}
            onChange={(e) => void setConfig("model", e.target.value)}
            title="模型"
          >
            {modelOpt.options.map((o) => (
              <option key={o.value} value={o.value}>{o.name}</option>
            ))}
          </select>
        ) : null}
        <button type="button" onClick={() => void newSession()} disabled={agentState !== "ready"}>
          新会话
        </button>
        <button type="button" onClick={() => void boot()} disabled={agentState === "starting" || agentState === "authenticating"}>
          {agentState === "ready" ? "重连" : "启动"}
        </button>
      </div>
      {stateDetail ? <p className="chat-sending-hint">{stateDetail}</p> : null}

      <div className="chat-thread" role="log" aria-live="polite">
        <div className="chat-thread-scroll">
          {items.length === 0 ? (
            <p className="toolbar-muted chat-empty">
              {agentState === "ready" ? "暂无消息；在下方输入开始和 Build Agent 对话。" : "Build 未就绪。"}
            </p>
          ) : (
            items.map((it) => {
              if (it.kind === "user") {
                return (
                  <div key={it.id} className="chat-bubble chat-bubble--user">
                    <span className="chat-role">我</span>
                    <div className="chat-content">{it.text}</div>
                  </div>
                );
              }
              if (it.kind === "agent") {
                return (
                  <div key={it.id} className="chat-bubble chat-bubble--assistant">
                    <span className="chat-role">Build</span>
                    <MarkdownContent markdown={it.text} className="chat-content" />
                  </div>
                );
              }
              if (it.kind === "think") {
                return (
                  <details key={it.id} className="devin-think">
                    <summary>思考过程</summary>
                    <div className="devin-think-body">{it.text}</div>
                  </details>
                );
              }
              if (it.kind === "tool") {
                return (
                  <details key={it.id} className={`devin-tool devin-tool--${it.status}`}>
                    <summary>
                      <span className="devin-tool-kind">{it.toolKind || "tool"}</span>
                      {it.title}
                      <span className="devin-tool-status">{it.status}</span>
                    </summary>
                    {it.detail ? <pre className="devin-tool-detail">{it.detail}</pre> : null}
                  </details>
                );
              }
              if (it.kind === "plan") {
                return (
                  <div key={it.id} className="devin-plan">
                    {it.entries.map((e, idx) => (
                      <div key={idx} className={`devin-plan-row devin-plan-row--${e.status}`}>
                        {e.status === "completed" ? "☑" : e.status === "in_progress" ? "▶" : "☐"} {e.content}
                      </div>
                    ))}
                  </div>
                );
              }
              if (it.kind === "ask") {
                return (
                  <div key={it.id} className="devin-perm">
                    <div className="devin-perm-title">
                      提问：{it.title}
                      {it.resolved ? <span className="devin-perm-resolved">（已回答）</span> : null}
                    </div>
                    {!it.resolved ? (
                      <div className="devin-perm-actions">
                        {it.questions.map((q) => (
                          <div key={q.id} style={{ width: "100%" }}>
                            <div style={{ marginBottom: 6 }}>{q.prompt}</div>
                            <div className="devin-perm-actions">
                              {q.options.map((o) => (
                                <button
                                  key={o.id}
                                  type="button"
                                  className="primary"
                                  onClick={() => void answerAsk(it.requestId, [{ questionId: q.id, selectedOptionIds: [o.id] }])}
                                >
                                  {o.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                        <button type="button" onClick={() => void postJson("/ask-answer", { sessionId: sessionRef.current, requestId: it.requestId, outcome: { outcome: "skipped" } })}>
                          跳过
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              }
              if (it.kind === "planAsk") {
                return (
                  <div key={it.id} className="devin-perm">
                    <div className="devin-perm-title">
                      计划确认：{it.name || "未命名"}
                      {it.resolved ? <span className="devin-perm-resolved">（{it.resolved}）</span> : null}
                    </div>
                    {it.overview ? <p className="toolbar-muted">{it.overview}</p> : null}
                    {it.plan ? <pre className="devin-tool-detail">{it.plan}</pre> : null}
                    {!it.resolved ? (
                      <div className="devin-perm-actions">
                        <button type="button" className="primary" onClick={() => void answerPlan(it.requestId, true)}>接受计划</button>
                        <button type="button" onClick={() => void answerPlan(it.requestId, false)}>拒绝</button>
                      </div>
                    ) : null}
                  </div>
                );
              }
              if (it.kind === "perm") {
                const allows = it.options.filter((o) => o.kind !== "reject_once" && o.kind !== "reject_always");
                const rejects = it.options.filter((o) => o.kind === "reject_once" || o.kind === "reject_always");
                return (
                  <div key={it.id} className="devin-perm">
                    <div className="devin-perm-title">
                      权限请求：{it.title}
                      {it.resolved ? <span className="devin-perm-resolved">（{it.resolved === "denied" ? "已拒绝" : `已选 ${it.resolved}`}）</span> : null}
                    </div>
                    {!it.resolved ? (
                      <div className="devin-perm-actions">
                        {allows.map((o) => (
                          <button key={o.optionId} type="button" className="primary" onClick={() => void resolvePermission(it.requestId, o.optionId)}>
                            {o.name}
                          </button>
                        ))}
                        {rejects.map((o) => (
                          <button key={o.optionId} type="button" onClick={() => void resolvePermission(it.requestId, o.optionId)}>
                            {o.name}
                          </button>
                        ))}
                        {!rejects.length ? (
                          <button type="button" onClick={() => void resolvePermission(it.requestId, "")}>拒绝</button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              }
              return (
                <p key={it.id} className={`devin-sys${it.warn ? " devin-sys--warn" : ""}`}>{it.text}</p>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {notice ? (
        <p className="chat-drop-hint" role="status">{notice}</p>
      ) : null}
      {usage ? (
        <p className="chat-sending-hint" role="status">
          上下文 {Math.round((usage.used / usage.size) * 100)}%（{usage.used.toLocaleString()} / {usage.size.toLocaleString()} tokens）
        </p>
      ) : null}

      <div className="chat-composer">
        <div className="chat-composer-row">
          <textarea
            rows={3}
            placeholder={agentState === "ready" ? "输入消息… Enter 发送，Shift+Enter 换行" : "Build 未就绪"}
            value={draft}
            disabled={agentState !== "ready"}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="chat-composer-actions">
            {working ? (
              <button type="button" onClick={() => void cancel()}>中断</button>
            ) : null}
            <button type="button" className="primary" onClick={() => void send()} disabled={agentState !== "ready" || !draft.trim()}>
              发送
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
