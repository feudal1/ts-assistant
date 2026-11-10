/**
 * 自定义剧情对话（参考日奈剧情工坊的 AI 演绎）：
 * 左侧剧情卡列表（导入 txt 全文，由 AI 带入女主演绎），右侧选一条会话和 AI 角色扮演。
 * AI 请求走 chat-proxy /api/story/chat → 「模型设置」story 节的当前选择
 * （默认链 = 日奈同款 ai.json；本地 Ollama / LM Studio 在顶栏下拉直接选）。
 * 剧情库优先落到本机磁盘（/api/story/store），避免浏览器存储配额把长篇导入和对话存爆。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import ModelPicker from "./ModelPicker";
import { fetchChatApi, nativeProbeTimeout } from "./chatProxyUrl";
import {
  DEFAULT_STORY_SETTINGS,
  activeSession,
  addSession,
  buildApiMessages,
  buildSystemPrompt,
  importStoryFile,
  loadStoryStore,
  loadStoryStoreAsync,
  saveStoryStoreAsync,
  uid,
  type StoryMessage,
  type StoryScenario,
  type StorySession,
  type StoryStore,
} from "./customStoryStore";

/* ---------- 样式 ---------- */

const S = {
  shell: { display: "flex", flexDirection: "column", height: "100%", minHeight: 0, background: "#f4f1ec", color: "#2f3a4a" } as CSSProperties,
  topbar: { display: "flex", alignItems: "center", gap: 10, padding: "8px 14px", background: "#fff", borderBottom: "1px solid #e4ddd2", flexWrap: "wrap" } as CSSProperties,
  title: { fontSize: "1.05rem", fontWeight: 700, marginRight: 6 } as CSSProperties,
  btn: { font: "inherit", fontSize: "0.85rem", padding: "5px 12px", borderRadius: 8, border: "1px solid #c8d2cc", background: "#fff", color: "#2f3a4a", cursor: "pointer" } as CSSProperties,
  btnPrimary: { font: "inherit", fontSize: "0.85rem", padding: "5px 14px", borderRadius: 8, border: "none", background: "#4a6fa5", color: "#fff", cursor: "pointer" } as CSSProperties,
  btnDanger: { font: "inherit", fontSize: "0.85rem", padding: "5px 12px", borderRadius: 8, border: "1px solid #d9b0ac", background: "#fff", color: "#9b2c2c", cursor: "pointer" } as CSSProperties,
  body: { flex: 1, minHeight: 0, display: "flex" } as CSSProperties,
  aside: { width: 250, flexShrink: 0, borderRight: "1px solid #e4ddd2", background: "#faf7f2", display: "flex", flexDirection: "column", minHeight: 0 } as CSSProperties,
  asideHead: { padding: "10px 12px", borderBottom: "1px solid #e4ddd2", fontWeight: 700, fontSize: "0.9rem" } as CSSProperties,
  list: { flex: 1, overflowY: "auto", padding: 8 } as CSSProperties,
  card: (active: boolean) => ({
    padding: "8px 10px",
    borderRadius: 10,
    border: active ? "1.5px solid #4a6fa5" : "1px solid #e0d8ca",
    background: active ? "#eef3fb" : "#fff",
    marginBottom: 8,
    cursor: "pointer",
  }) as CSSProperties,
  main: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 } as CSSProperties,
  sessbar: { display: "flex", alignItems: "center", gap: 8, padding: "6px 14px", borderBottom: "1px solid #e4ddd2", background: "#fbf9f5", flexWrap: "wrap" } as CSSProperties,
  msgs: { flex: 1, overflowY: "auto", padding: "14px 16px" } as CSSProperties,
  msg: (role: string, error?: boolean) => ({
    maxWidth: "82%",
    marginBottom: 10,
    padding: "9px 12px",
    borderRadius: 12,
    background: error ? "#fbeeee" : role === "user" ? "#dce9f9" : "#fff",
    border: error ? "1px solid #e5b9b4" : role === "user" ? "1px solid #c3d6ee" : "1px solid #e4ddd2",
    marginLeft: role === "user" ? "auto" : 0,
    marginRight: role === "user" ? 0 : "auto",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    fontSize: "0.92rem",
    lineHeight: 1.65,
  }) as CSSProperties,
  who: { display: "block", fontSize: "0.74rem", color: "#8a94a4", marginBottom: 3 } as CSSProperties,
  tools: { display: "flex", gap: 8, marginTop: 4, fontSize: "0.74rem" } as CSSProperties,
  toolBtn: { background: "none", border: "none", padding: 0, color: "#7a8794", cursor: "pointer", font: "inherit", fontSize: "0.74rem" } as CSSProperties,
  inputbar: { display: "flex", gap: 8, padding: "10px 14px", borderTop: "1px solid #e4ddd2", background: "#fff", alignItems: "flex-end" } as CSSProperties,
  textarea: { flex: 1, font: "inherit", fontSize: "0.92rem", padding: "8px 10px", borderRadius: 10, border: "1px solid #c8d2cc", resize: "none", minHeight: 44, maxHeight: 160 } as CSSProperties,
  select: { font: "inherit", fontSize: "0.85rem", padding: "4px 8px", borderRadius: 8, border: "1px solid #c8d2cc", background: "#fff", color: "#2f3a4a" } as CSSProperties,
  muted: { fontSize: "0.8rem", color: "#8a94a4" } as CSSProperties,
  empty: { flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "#9aa3ad", gap: 10, textAlign: "center", padding: 20 } as CSSProperties,
  backdrop: { position: "fixed", inset: 0, background: "rgba(30,34,40,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 16 } as CSSProperties,
  modal: { background: "#fff", borderRadius: 14, width: "min(640px, 96vw)", maxHeight: "90vh", display: "flex", flexDirection: "column", boxShadow: "0 10px 40px rgba(0,0,0,0.25)" } as CSSProperties,
  modalHead: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", borderBottom: "1px solid #e4ddd2", fontWeight: 700 } as CSSProperties,
  modalBody: { padding: 16, overflowY: "auto" } as CSSProperties,
  modalFoot: { display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 16px", borderTop: "1px solid #e4ddd2" } as CSSProperties,
  field: { display: "flex", flexDirection: "column", gap: 4, marginBottom: 12 } as CSSProperties,
  label: { fontSize: "0.8rem", color: "#5c6b7a", fontWeight: 600 } as CSSProperties,
  input: { font: "inherit", fontSize: "0.9rem", padding: "7px 10px", borderRadius: 8, border: "1px solid #c8d2cc" } as CSSProperties,
};

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

/** 与日奈页同款渲染：说话人名加粗，（动作/神态）变斜体灰字 */
function formatMsg(text: string): string {
  let h = esc(text);
  h = h.replace(/(^|\n)([^\n：:「」（）()*&;]{1,10})([：:])(?=\s*\S)/g, (_m, a: string, name: string, colon: string) => `${a}<b>${name}</b>${colon}`);
  h = h.replace(/(（[^（）\n]{1,200}）|\([^()\n]{1,200}\)|\*[^*\n]{1,200}\*)/g, (m) => `<span style="color:#8a7f6a;font-style:italic">${m.replace(/^\*|\*$/g, "")}</span>`);
  return h;
}

/* ---------- AI 调用（/api/story/chat，SSE 透传） ---------- */

async function callStoryAI(
  payload: { messages: { role: string; content: string }[]; stream: boolean; temperature: number; max_tokens: number },
  opts: { signal?: AbortSignal; onDelta?: (delta: string, full: string) => void },
): Promise<string> {
  let res: Response;
  try {
    res = await fetchChatApi("/api/story/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: opts.signal,
    });
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw e;
    throw new Error("连不上剧情接口：请确认电脑的 chat-proxy（8787）正在运行；App 里请确认和电脑同一网络。");
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    let msg = raw;
    try {
      const j = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
      msg = (typeof j.error === "object" ? j.error?.message : j.error) || j.message || raw;
    } catch {
      /* 非 JSON 原样 */
    }
    throw new Error(`HTTP ${res.status}：${String(msg || res.statusText).slice(0, 600)}`);
  }
  const ct = res.headers.get("content-type") || "";
  if (payload.stream && res.body && !ct.includes("application/json")) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "", full = "", done = false;
    while (!done) {
      const r = await reader.read();
      if (r.done) break;
      buf += dec.decode(r.value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const l = line.trim();
        if (!l.startsWith("data:")) continue;
        const data = l.slice(5).trim();
        if (data === "[DONE]") { done = true; break; }
        let j: { error?: { message?: string }; choices?: { delta?: { content?: string }; message?: { content?: string } }[] };
        try { j = JSON.parse(data); } catch { continue; }
        if (j.error) throw new Error(`模型返回错误：${j.error.message || JSON.stringify(j.error)}`);
        const ch = j.choices?.[0];
        const delta = ch ? (ch.delta?.content || ch.message?.content || "") : "";
        if (delta) { full += delta; opts.onDelta?.(delta, full); }
      }
    }
    try { reader.cancel(); } catch { /* ignore */ }
    if (!full) throw new Error("模型没有返回任何文本（可能是推理模型只输出了思考过程，或 max_tokens 太小）。");
    return full;
  }
  const j = (await res.json().catch(() => null)) as { error?: { message?: string }; choices?: { message?: { content?: string } }[] } | null;
  if (!j) throw new Error("无法解析接口返回的数据");
  if (j.error) throw new Error(`模型返回错误：${j.error.message || JSON.stringify(j.error)}`);
  const content = j.choices?.[0]?.message?.content || "";
  if (!content) throw new Error("模型没有返回任何文本。");
  opts.onDelta?.(content, content);
  return content;
}

/* ---------- 弹窗 ---------- */

function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div style={S.backdrop} onClick={onClose}>
      <div style={S.modal} onClick={(e) => e.stopPropagation()}>
        <div style={S.modalHead}>
          <span>{title}</span>
          <button style={{ ...S.toolBtn, fontSize: "1rem" }} onClick={onClose} aria-label="关闭">✕</button>
        </div>
        <div style={S.modalBody}>{children}</div>
        {footer ? <div style={S.modalFoot}>{footer}</div> : null}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={S.field}>
      <span style={S.label}>{label}</span>
      {children}
    </div>
  );
}

/** 剧情卡编辑表单（新建与编辑共用） */
function ScenarioEditor({
  draft,
  onChange,
}: {
  draft: StoryScenario;
  onChange: (patch: Partial<StoryScenario>) => void;
}) {
  return (
    <>
      <Field label="剧情标题">
        <input style={S.input} value={draft.title} onChange={(e) => onChange({ title: e.target.value })} placeholder="例如：深夜便利店的妖怪店长" />
      </Field>
      <Field label="一句话简介（列表展示，也给 AI 把握走向）">
        <input style={S.input} value={draft.summary} onChange={(e) => onChange({ summary: e.target.value })} placeholder="这段剧情大概讲什么" />
      </Field>
      <Field label="世界观 / 故事背景">
        <textarea style={{ ...S.input, minHeight: 80 }} value={draft.worldPrompt} onChange={(e) => onChange({ worldPrompt: e.target.value })} placeholder="时代、地点、规则、你和他/她的关系……" />
      </Field>
      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ flex: 1 }}>
          <Field label="AI 扮演的角色名">
            <input style={S.input} value={draft.charName} onChange={(e) => onChange({ charName: e.target.value })} placeholder="例如：阿离" />
          </Field>
        </div>
        <div style={{ flex: 1 }}>
          <Field label="你扮演的角色">
            <input style={S.input} value={draft.userName} onChange={(e) => onChange({ userName: e.target.value })} placeholder="例如：我 / 老师 / 旅行者" />
          </Field>
        </div>
      </div>
      <Field label="角色设定（性格、口癖、外貌、和你的关系；贴人物卡也行）">
        <textarea style={{ ...S.input, minHeight: 110 }} value={draft.charPrompt} onChange={(e) => onChange({ charPrompt: e.target.value })} placeholder="她是……" />
      </Field>
      <Field label="开场白（新会话自动作为第一条 AI 消息，可留空）">
        <textarea style={{ ...S.input, minHeight: 60 }} value={draft.greeting} onChange={(e) => onChange({ greeting: e.target.value })} placeholder="（深夜的便利店只剩你们两个人）阿离：「欢迎光临……这么晚还没睡？」" />
      </Field>
      <Field label="附加指令（可选，追加到系统提示末尾）">
        <textarea style={{ ...S.input, minHeight: 50 }} value={draft.extraPrompt} onChange={(e) => onChange({ extraPrompt: e.target.value })} placeholder="例如：多用动作描写；不要主动表白" />
      </Field>
    </>
  );
}

/* ---------- 页面 ---------- */

export default function CustomStoryPage() {
  const [store, setStore] = useState<StoryStore>(() => loadStoryStore());
  const persistGen = useRef(0);
  const [editDraft, setEditDraft] = useState<StoryScenario | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState(store.settings);
  const [promptView, setPromptView] = useState<string | null>(null);
  const [editMsg, setEditMsg] = useState<{ id: string; text: string } | null>(null);
  const [input, setInput] = useState("");
  const [streamText, setStreamText] = useState<string | null>(null);
  const [status, setStatus] = useState<{ configured: boolean; model?: string; host?: string; reason?: string } | null>(null);
  const [statusTick, setStatusTick] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const msgsRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const busy = streamText !== null;

  useEffect(() => {
    let alive = true;
    const gen = persistGen.current;
    void loadStoryStoreAsync().then((s) => {
      if (!alive) return;
      if (persistGen.current !== gen) return;
      setStore(s);
    });
    return () => { alive = false; };
  }, []);

  const storeRef = useRef(store);
  storeRef.current = store;

  const persist = useCallback((mut: (draft: StoryStore) => void) => {
    persistGen.current += 1;
    const next = structuredClone(storeRef.current);
    mut(next);
    storeRef.current = next;
    setStore(next);
    void saveStoryStoreAsync(next).then((result) => {
      if (!result.ok) window.alert(`保存失败：${result.error || "无法写入本地剧情库"}`);
    });
  }, []);

  const scenario = useMemo(
    () => store.scenarios.find((s) => s.id === store.activeId) ?? null,
    [store],
  );
  const session = useMemo(() => activeSession(scenario), [scenario]);

  /* 连接状态（模型设置变更后由 statusTick 触发重拉） */
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const load = () => {
      fetchChatApi("/api/story/status", { cache: "no-store", ...nativeProbeTimeout(8000) })
        .then(async (r) => {
          const text = await r.text();
          if (!text.trim()) throw new Error("empty");
          return JSON.parse(text) as { configured: boolean; model?: string; host?: string; reason?: string };
        })
        .then((d) => { if (alive) setStatus(d); })
        .catch(() => {
          if (!alive) return;
          setStatus({ configured: false, reason: "接口暂时不可用，正在重试…" });
          timer = window.setTimeout(load, 2000);
        });
    };
    load();
    return () => {
      alive = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [statusTick]);

  useEffect(() => {
    const el = msgsRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.messages.length, streamText, scenario?.id, session?.id]);

  const runCompletion = useCallback(
    async (sc: StoryScenario, sess: StorySession, apiMessages: { role: string; content: string }[]) => {
      if (busy) return;
      const ctl = new AbortController();
      abortRef.current = ctl;
      setStreamText("");
      let finalText = "";
      try {
        const payload = {
          messages: apiMessages,
          stream: store.settings.stream,
          temperature: store.settings.temperature,
          max_tokens: store.settings.maxTokens,
        };
        finalText = await callStoryAI(payload, {
          signal: ctl.signal,
          onDelta: (_d, full) => setStreamText(full),
        });
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        if (err.name === "AbortError") {
          if (finalText) finalText += "……";
        } else {
          persist((d) => {
            const t = d.scenarios.find((x) => x.id === sc.id);
            const s2 = t?.sessions.find((x) => x.id === sess.id);
            s2?.messages.push({ id: uid("m"), role: "assistant", content: err.message, ts: Date.now(), error: true });
          });
          setStreamText(null);
          abortRef.current = null;
          return;
        }
      }
      const text = finalText;
      persist((d) => {
        const t = d.scenarios.find((x) => x.id === sc.id);
        const s2 = t?.sessions.find((x) => x.id === sess.id);
        if (s2 && text) s2.messages.push({ id: uid("m"), role: "assistant", content: text, ts: Date.now() });
        if (t) t.updatedAt = Date.now();
      });
      setStreamText(null);
      abortRef.current = null;
    },
    [busy, persist, store.settings],
  );

  const send = useCallback(() => {
    const text = input.trim();
    if (!text || !scenario || !session || busy) return;
    const userMsg: StoryMessage = { id: uid("m"), role: "user", content: text, ts: Date.now() };
    const apiMessages = buildApiMessages(scenario, [...session.messages, userMsg], store.settings);
    persist((d) => {
      const sc = d.scenarios.find((x) => x.id === scenario.id);
      const s2 = sc?.sessions.find((x) => x.id === session.id);
      s2?.messages.push(userMsg);
      if (sc) sc.updatedAt = Date.now();
    });
    setInput("");
    void runCompletion(scenario, session, apiMessages);
  }, [input, scenario, session, busy, persist, store.settings, runCompletion]);

  const aiOpening = useCallback(() => {
    if (!scenario || !session || busy) return;
    const userName = scenario.userName.trim() || "我";
    const kickMsg: StoryMessage = {
      id: uid("m"),
      role: "user",
      hidden: true,
      content: `请你根据当前设定先开始演绎一小段开场，描写时间、地点与氛围，然后自然地停在适合${userName}接话的地方停下。`,
      ts: Date.now(),
    };
    const apiMessages = buildApiMessages(scenario, [...session.messages, kickMsg], store.settings);
    persist((d) => {
      const s2 = d.scenarios.find((x) => x.id === scenario.id)?.sessions.find((x) => x.id === session.id);
      s2?.messages.push(kickMsg);
    });
    void runCompletion(scenario, session, apiMessages);
  }, [scenario, session, busy, persist, store.settings, runCompletion]);

  const regen = useCallback(() => {
    if (!scenario || !session || busy) return;
    // 删掉最后一条 AI 消息（含错误记录）后重新请求
    const msgs = session.messages.slice();
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "assistant") {
        msgs.splice(i, 1);
        break;
      }
    }
    const apiMessages = buildApiMessages(scenario, msgs, store.settings);
    persist((d) => {
      const s2 = d.scenarios.find((x) => x.id === scenario.id)?.sessions.find((x) => x.id === session.id);
      if (!s2) return;
      for (let i = s2.messages.length - 1; i >= 0; i--) {
        if (s2.messages[i].role === "assistant") {
          s2.messages.splice(i, 1);
          break;
        }
      }
    });
    void runCompletion(scenario, session, apiMessages);
  }, [scenario, session, busy, persist, store.settings, runCompletion]);

  /* ---------- 剧情 / 会话操作 ---------- */

  const saveScenario = () => {
    if (!editDraft) return;
    const title = editDraft.title.trim() || "未命名剧情";
    persist((d) => {
      const i = d.scenarios.findIndex((x) => x.id === editDraft.id);
      const rec = { ...editDraft, title, updatedAt: Date.now() };
      if (i >= 0) d.scenarios[i] = rec;
      else d.scenarios.unshift(rec);
      d.activeId = rec.id;
    });
    setEditDraft(null);
  };

  const removeScenario = (id: string) => {
    const sc = store.scenarios.find((x) => x.id === id);
    if (!sc) return;
    if (!window.confirm(`删除剧情「${sc.title}」及其全部会话记录？`)) return;
    persist((d) => {
      d.scenarios = d.scenarios.filter((x) => x.id !== id);
      if (d.activeId === id) d.activeId = d.scenarios[0]?.id ?? null;
    });
  };

  const newSessionFor = () => {
    if (!scenario) return;
    persist((d) => {
      const sc = d.scenarios.find((x) => x.id === scenario.id);
      if (sc) addSession(sc);
    });
  };

  const renameSession = () => {
    if (!scenario || !session) return;
    const name = window.prompt("会话名称", session.name);
    if (name == null || !name.trim()) return;
    persist((d) => {
      const s2 = d.scenarios.find((x) => x.id === scenario.id)?.sessions.find((x) => x.id === session.id);
      if (s2) s2.name = name.trim();
    });
  };

  const removeSession = () => {
    if (!scenario || !session) return;
    if (scenario.sessions.length <= 1) {
      if (!window.confirm("只剩这一条会话，清空它的全部对话记录？")) return;
      persist((d) => {
        const s2 = d.scenarios.find((x) => x.id === scenario.id)?.sessions.find((x) => x.id === session.id);
        if (s2) s2.messages = [];
      });
      return;
    }
    if (!window.confirm(`删除会话「${session.name}」？`)) return;
    persist((d) => {
      const sc = d.scenarios.find((x) => x.id === scenario.id);
      if (!sc) return;
      sc.sessions = sc.sessions.filter((x) => x.id !== session.id);
      sc.activeSessionId = sc.sessions[sc.sessions.length - 1]?.id ?? null;
    });
  };

  const clearSession = () => {
    if (!scenario || !session || !session.messages.length) return;
    if (!window.confirm("清空当前会话的全部对话记录？")) return;
    persist((d) => {
      const s2 = d.scenarios.find((x) => x.id === scenario.id)?.sessions.find((x) => x.id === session.id);
      if (s2) s2.messages = [];
    });
  };

  /* ---------- 消息操作 ---------- */

  const msgAct = (m: StoryMessage, act: "copy" | "edit" | "del") => {
    if (act === "copy") {
      void navigator.clipboard?.writeText(m.content).catch(() => {});
      return;
    }
    if (act === "edit") {
      setEditMsg({ id: m.id, text: m.content });
      return;
    }
    persist((d) => {
      const s2 = d.scenarios.find((x) => x.id === scenario?.id)?.sessions.find((x) => x.id === session?.id);
      if (s2) s2.messages = s2.messages.filter((x) => x.id !== m.id);
    });
  };

  const saveEditMsg = () => {
    if (!editMsg) return;
    const text = editMsg.text.trim();
    persist((d) => {
      const s2 = d.scenarios.find((x) => x.id === scenario?.id)?.sessions.find((x) => x.id === session?.id);
      const m = s2?.messages.find((x) => x.id === editMsg.id);
      if (m && text) m.content = text;
    });
    setEditMsg(null);
  };

  /* ---------- 导入 ---------- */


async function readImportText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  let best = utf8;
  let bestBad = (utf8.match(/\uFFFD/g) || []).length;
  if (bestBad > 0) {
    for (const enc of ["gbk", "gb18030"]) {
      try {
        const s = new TextDecoder(enc).decode(bytes);
        const bad = (s.match(/\uFFFD/g) || []).length;
        if (bad < bestBad) {
          best = s;
          bestBad = bad;
        }
      } catch {
        /* 浏览器可能不支持该编码 */
      }
    }
  }
  return best;
}

  const doImport = async (file: File) => {
    try {
      const next = importStoryFile(await readImportText(file), file.name);
      persist((d) => {
        d.scenarios = [...next.scenarios, ...d.scenarios];
        d.activeId = next.scenarios[0]?.id ?? d.activeId;
      });
    } catch (e) {
      window.alert(`导入失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /* ---------- 渲染 ---------- */

  const statusText = status
    ? status.configured
      ? `连接：${status.model || "默认模型"}${status.host ? ` · ${status.host}` : ""}`
      : `未配置：${status.reason || ""}`
    : "接口探测中…";

  const visibleMessages = (session?.messages ?? []).filter((m) => !m.hidden);
  const hasAssistant = visibleMessages.some((m) => m.role === "assistant");

  return (
    <div style={S.shell}>
      <div style={S.topbar}>
        <span style={S.title}>自定义剧情</span>
        <ModelPicker
          page="story"
          defaultLabel="默认（ai.json 配置的模型）"
          onSnapshot={() => setStatusTick((n) => n + 1)}
        />
        <span style={{ ...S.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 320 }} title={statusText}>
          {statusText}
        </span>
        <span style={{ flex: 1 }} />
        <button style={S.btn} onClick={() => fileRef.current?.click()}>导入</button>
        <button style={S.btn} onClick={() => { setSettingsDraft(store.settings); setSettingsOpen(true); }}>演绎设置</button>
        <input ref={fileRef} type="file" accept=".json,.txt,application/json,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f); e.target.value = ""; }} />
      </div>

      <div style={S.body}>
        <aside style={S.aside}>
          <div style={S.asideHead}>剧情（{store.scenarios.length}）</div>
          <div style={S.list}>
            {store.scenarios.length === 0 ? (
              <div style={{ ...S.muted, padding: 10, lineHeight: 1.7 }}>
                还没有剧情。点右上「导入」，选一篇 txt，AI 会带入女主按全文演绎。
              </div>
            ) : (
              store.scenarios.map((sc) => (
                <div
                  key={sc.id}
                  style={S.card(sc.id === store.activeId)}
                  onClick={() => persist((d) => { d.activeId = sc.id; })}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <b style={{ fontSize: "0.9rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sc.title}</b>
                    <button
                      style={S.toolBtn}
                      title="删除剧情"
                      onClick={(e) => { e.stopPropagation(); removeScenario(sc.id); }}
                    >✕</button>
                  </div>
                  <div style={{ ...S.muted, marginTop: 3, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
                    {sc.summary || sc.charName || "（无简介）"}
                  </div>
                  <div style={{ ...S.muted, marginTop: 3, fontSize: "0.72rem" }}>
                    {sc.charName ? `AI 演 ${sc.charName}` : "角色未定"} · {sc.sessions.length} 条会话 · {sc.sessions.reduce((n, s) => n + s.messages.filter((m) => !m.hidden && !m.error).length, 0)} 条消息
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>

        <main style={S.main}>
          {!scenario || !session ? (
            <div style={S.empty}>
              <div style={{ fontSize: "2rem" }}>✦</div>
              <div>选一段剧情开始，或新建你自己的故事。</div>
              <div style={S.muted}>导入一篇 txt 后，点「让 AI 开场」即可开演；模型在顶栏切换，支持云端、本地 Ollama 与 LM Studio。</div>
            </div>
          ) : (
            <>
              <div style={S.sessbar}>
                <select
                  style={S.select}
                  value={session.id}
                  onChange={(e) => persist((d) => {
                    const sc = d.scenarios.find((x) => x.id === scenario.id);
                    if (sc) sc.activeSessionId = e.target.value;
                  })}
                >
                  {scenario.sessions.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <button style={S.btn} onClick={newSessionFor}>新会话</button>
                <button style={S.btn} onClick={renameSession}>重命名</button>
                <button style={S.btn} onClick={removeSession}>删会话</button>
                <span style={{ color: "#d9d2c4" }}>|</span>
                <button style={S.btn} onClick={() => { setEditDraft(structuredClone(scenario)); }}>编辑剧情</button>
                <button style={S.btn} onClick={() => setPromptView(buildSystemPrompt(scenario))}>系统提示</button>
                <span style={{ flex: 1 }} />
                <span style={S.muted}>我扮演</span>
                <input
                  style={{ ...S.input, width: 90, padding: "4px 8px", fontSize: "0.82rem" }}
                  value={scenario.userName}
                  onChange={(e) => persist((d) => {
                    const sc = d.scenarios.find((x) => x.id === scenario.id);
                    if (sc) sc.userName = e.target.value;
                  })}
                />
              </div>

              <div style={S.msgs} ref={msgsRef}>
                {visibleMessages.length === 0 && streamText === null ? (
                  <div style={{ textAlign: "center", color: "#9aa3ad", marginTop: 40, lineHeight: 2 }}>
                    这段剧情还没有演绎记录。<br />
                    直接输入你的第一句话（例如：<i>（推开门）{scenario.charName || "你"}，还没睡吗？</i>），或者点下方「让 AI 开场」。
                  </div>
                ) : (
                  visibleMessages.map((m) => (
                    <div key={m.id} style={S.msg(m.role, m.error)}>
                      <span style={S.who}>
                        {m.error ? "出错了" : m.role === "user" ? (scenario.userName.trim() || "我") : `AI · ${scenario.charName.trim() || "旁白"}`}
                        {" · "}{new Date(m.ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                      {m.role === "assistant" && !m.error
                        ? <span dangerouslySetInnerHTML={{ __html: formatMsg(m.content) }} />
                        : <span>{m.content}</span>}
                      <span style={S.tools}>
                        <button style={S.toolBtn} onClick={() => msgAct(m, "copy")}>复制</button>
                        <button style={S.toolBtn} onClick={() => msgAct(m, "edit")}>编辑</button>
                        <button style={S.toolBtn} onClick={() => msgAct(m, "del")}>删除</button>
                      </span>
                    </div>
                  ))
                )}
                {streamText !== null ? (
                  <div style={S.msg("assistant")}>
                    <span style={S.who}>AI · {scenario.charName.trim() || "旁白"} · 生成中…</span>
                    {streamText
                      ? <span dangerouslySetInnerHTML={{ __html: formatMsg(streamText) }} />
                      : <span style={S.muted}>思考中…</span>}
                  </div>
                ) : null}
              </div>

              <div style={{ display: "flex", gap: 8, padding: "0 14px 6px", flexWrap: "wrap" }}>
                <button style={S.btn} disabled={busy} onClick={aiOpening}>让 AI 开场</button>
                <button style={S.btn} disabled={busy || !hasAssistant} onClick={regen}>重新生成</button>
                <button style={S.btn} disabled={busy || !session.messages.length} onClick={clearSession}>清空记录</button>
              </div>
              <div style={S.inputbar}>
                <textarea
                  style={S.textarea}
                  rows={2}
                  placeholder={`以「${scenario.userName.trim() || "我"}」的身份说点什么…（Enter 发送，Shift+Enter 换行；动作可写在（）里）`}
                  value={input}
                  disabled={busy}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                {busy ? (
                  <button style={S.btnDanger} onClick={() => abortRef.current?.abort()}>停止</button>
                ) : (
                  <button style={S.btnPrimary} onClick={send} disabled={!input.trim()}>发送</button>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {editDraft ? (
        <Modal
          title={`编辑剧情 · ${editDraft.title}`}
          onClose={() => setEditDraft(null)}
          footer={(
            <>
              <button style={S.btn} onClick={() => setEditDraft(null)}>取消</button>
              <button style={S.btnPrimary} onClick={saveScenario}>保存</button>
            </>
          )}
        >
          <ScenarioEditor draft={editDraft} onChange={(patch) => setEditDraft((d) => (d ? { ...d, ...patch } : d))} />
        </Modal>
      ) : null}

      {settingsOpen ? (
        <Modal
          title="演绎设置"
          onClose={() => setSettingsOpen(false)}
          footer={(
            <>
              <button style={S.btn} onClick={() => setSettingsOpen(false)}>取消</button>
              <button
                style={S.btnPrimary}
                onClick={() => {
                  persist((d) => { d.settings = { ...settingsDraft }; });
                  setSettingsOpen(false);
                }}
              >保存</button>
            </>
          )}
        >
          <Field label={`温度（${settingsDraft.temperature.toFixed(2)}）：越高越发散`}>
            <input
              type="range" min={0} max={2} step={0.05}
              value={settingsDraft.temperature}
              onChange={(e) => setSettingsDraft((s) => ({ ...s, temperature: Number(e.target.value) }))}
            />
          </Field>
          <Field label="单次回复 token 上限">
            <input
              style={S.input} type="number" min={64} max={8000}
              value={settingsDraft.maxTokens}
              onChange={(e) => setSettingsDraft((s) => ({ ...s, maxTokens: Math.max(64, Number(e.target.value) || DEFAULT_STORY_SETTINGS.maxTokens) }))}
            />
          </Field>
          <Field label="带给 AI 的历史消息条数（0 = 全部）">
            <input
              style={S.input} type="number" min={0} max={200}
              value={settingsDraft.contextCount}
              onChange={(e) => setSettingsDraft((s) => ({ ...s, contextCount: Math.max(0, Number(e.target.value) || 0) }))}
            />
          </Field>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.88rem" }}>
            <input
              type="checkbox"
              checked={settingsDraft.stream}
              onChange={(e) => setSettingsDraft((s) => ({ ...s, stream: e.target.checked }))}
            />
            流式输出（边生成边显示）
          </label>
          <div style={{ ...S.muted, marginTop: 10, lineHeight: 1.7 }}>
            本地思考型模型（如带 reasoning 的 qwen3 / gpt-oss）服务器会自动把上限抬到 6000，
            避免思考过程把 token 烧完导致正文为空。
          </div>
        </Modal>
      ) : null}

      {promptView !== null ? (
        <Modal title="发给 AI 的系统提示" onClose={() => setPromptView(null)}>
          <pre style={{ whiteSpace: "pre-wrap", font: "inherit", fontSize: "0.84rem", lineHeight: 1.7, margin: 0 }}>{promptView}</pre>
        </Modal>
      ) : null}

      {editMsg ? (
        <Modal
          title="编辑消息"
          onClose={() => setEditMsg(null)}
          footer={(
            <>
              <button style={S.btn} onClick={() => setEditMsg(null)}>取消</button>
              <button style={S.btnPrimary} onClick={saveEditMsg}>保存</button>
            </>
          )}
        >
          <textarea
            style={{ ...S.input, width: "100%", minHeight: 160, boxSizing: "border-box" }}
            value={editMsg.text}
            onChange={(e) => setEditMsg((m) => (m ? { ...m, text: e.target.value } : m))}
          />
        </Modal>
      ) : null}
    </div>
  );
}
