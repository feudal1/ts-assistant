/**
 * 自定义剧情对话的本地存储（localStorage），结构与日奈剧情工坊同思路：
 * 剧情卡（世界观 + 角色设定 + 开场白）→ 每个剧情下多条会话（≈日奈的分支演绎记录）。
 * 数据留在本机浏览器/App WebView；换机/备份走「导出 / 导入」JSON。
 */

export type StoryRole = "user" | "assistant";

export type StoryMessage = {
  id: string;
  role: StoryRole;
  content: string;
  ts: number;
  /** 发给 AI 但不显示的记录（如「让 AI 开场」指令） */
  hidden?: boolean;
  /** 调用失败占位 */
  error?: boolean;
};

export type StorySession = {
  id: string;
  name: string;
  createdAt: number;
  messages: StoryMessage[];
};

export type StoryScenario = {
  id: string;
  title: string;
  /** 一句话简介（列表里显示；也进系统提示帮助 AI 把握走向） */
  summary: string;
  /** 世界观 / 故事背景 */
  worldPrompt: string;
  /** AI 扮演的角色名 */
  charName: string;
  /** 角色设定（性格 / 口癖 / 关系，贴人物卡也行） */
  charPrompt: string;
  /** 用户扮演的角色 */
  userName: string;
  /** 附加指令（可选，追加到系统提示末尾） */
  extraPrompt: string;
  /** 开场白：新会话自动作为第一条 AI 消息 */
  greeting: string;
  createdAt: number;
  updatedAt: number;
  sessions: StorySession[];
  activeSessionId: string | null;
};

export type StorySettings = {
  temperature: number;
  maxTokens: number;
  /** 随消息带给 AI 的历史条数上限；0 = 全部 */
  contextCount: number;
  stream: boolean;
};

export type StoryStore = {
  schema: 1;
  scenarios: StoryScenario[];
  activeId: string | null;
  settings: StorySettings;
};

const STORE_KEY = "customStory.state.v1";

export const DEFAULT_STORY_SETTINGS: StorySettings = {
  temperature: 0.85,
  maxTokens: 800,
  contextCount: 30,
  stream: true,
};

export function uid(prefix = "n"): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function newSession(name: string, greeting = ""): StorySession {
  const s: StorySession = { id: uid("s"), name, createdAt: Date.now(), messages: [] };
  if (greeting.trim()) {
    s.messages.push({ id: uid("m"), role: "assistant", content: greeting.trim(), ts: Date.now() });
  }
  return s;
}

export function newScenario(): StoryScenario {
  const s: StoryScenario = {
    id: uid("c"),
    title: "新剧情",
    summary: "",
    worldPrompt: "",
    charName: "",
    charPrompt: "",
    userName: "我",
    extraPrompt: "",
    greeting: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    sessions: [],
    activeSessionId: null,
  };
  s.sessions.push(newSession("会话 1"));
  s.activeSessionId = s.sessions[0].id;
  return s;
}

/** 给剧情开一条新会话（沿用开场白）；返回新会话 */
export function addSession(scenario: StoryScenario, name?: string): StorySession {
  const s = newSession(name || `会话 ${scenario.sessions.length + 1}`, scenario.greeting);
  scenario.sessions.push(s);
  scenario.activeSessionId = s.id;
  scenario.updatedAt = Date.now();
  return s;
}

export function activeSession(scenario: StoryScenario | null | undefined): StorySession | null {
  if (!scenario) return null;
  let s = scenario.sessions.find((x) => x.id === scenario.activeSessionId) ?? null;
  if (!s && scenario.sessions.length) {
    s = scenario.sessions[scenario.sessions.length - 1];
    scenario.activeSessionId = s.id;
  }
  return s;
}

function freshStore(): StoryStore {
  return { schema: 1, scenarios: [], activeId: null, settings: { ...DEFAULT_STORY_SETTINGS } };
}

function sanitize(raw: unknown): StoryStore {
  const store = freshStore();
  const obj = (raw ?? {}) as Partial<StoryStore>;
  if (Array.isArray(obj.scenarios)) {
    for (const it of obj.scenarios) {
      if (!it || typeof it !== "object") continue;
      const sc = { ...newScenario(), ...it } as StoryScenario;
      sc.id = String(sc.id || uid("c"));
      sc.sessions = Array.isArray(sc.sessions)
        ? sc.sessions
            .filter((s) => s && typeof s === "object")
            .map((s) => ({
              id: String(s.id || uid("s")),
              name: String(s.name || "会话"),
              createdAt: Number(s.createdAt) || Date.now(),
              messages: Array.isArray(s.messages)
                ? s.messages
                    .filter((m) => m && typeof m === "object")
                    .map((m) => ({
                      id: String(m.id || uid("m")),
                      role: m.role === "assistant" ? "assistant" as const : "user" as const,
                      content: String(m.content ?? ""),
                      ts: Number(m.ts) || Date.now(),
                      ...(m.hidden ? { hidden: true } : {}),
                      ...(m.error ? { error: true } : {}),
                    }))
                : [],
            }))
        : [];
      if (!sc.sessions.length) sc.sessions.push(newSession("会话 1", sc.greeting));
      if (!sc.sessions.some((s) => s.id === sc.activeSessionId)) {
        sc.activeSessionId = sc.sessions[sc.sessions.length - 1].id;
      }
      store.scenarios.push(sc);
    }
  }
  store.activeId =
    typeof obj.activeId === "string" && store.scenarios.some((s) => s.id === obj.activeId)
      ? obj.activeId
      : (store.scenarios[0]?.id ?? null);
  store.settings = { ...DEFAULT_STORY_SETTINGS, ...(obj.settings ?? {}) };
  return store;
}

export function loadStoryStore(): StoryStore {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) return sanitize(JSON.parse(raw));
  } catch {
    /* 损坏按空库 */
  }
  return freshStore();
}

export function saveStoryStore(store: StoryStore): boolean {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function exportStoryStore(store: StoryStore): string {
  return JSON.stringify({ app: "customStory", version: 1, exportedAt: new Date().toISOString(), ...store }, null, 2);
}

export function importStoryStore(text: string): StoryStore {
  const data = JSON.parse(text) as { schema?: number; scenarios?: unknown } | null;
  if (!data || typeof data !== "object" || !Array.isArray(data.scenarios)) {
    throw new Error("不是有效的剧情导出文件（缺 scenarios）");
  }
  return sanitize(data);
}

/* ---------- 系统提示 ---------- */

export function buildSystemPrompt(sc: StoryScenario): string {
  const charName = sc.charName.trim() || "对方";
  const userName = sc.userName.trim() || "我";
  const lines: string[] = [];
  lines.push("你是一位擅长中文互动小说的角色扮演搭档，和用户一起把一段自定义剧情演绎下去。");
  if (sc.worldPrompt.trim()) {
    lines.push("", "【世界观 / 故事背景】", sc.worldPrompt.trim());
  }
  if (sc.charPrompt.trim()) {
    lines.push("", `【角色档案：${charName}】`, sc.charPrompt.trim());
  }
  if (sc.summary.trim()) {
    lines.push("", "【剧情走向参考】", sc.summary.trim());
  }
  lines.push(
    "",
    `【分工】用户扮演：${userName}。你主要扮演${charName}，并在需要时兼任旁白与其他登场角色。`,
  );
  lines.push("", "【演绎规则】");
  lines.push("1. 全程使用简体中文，沉浸式演绎，不要跳出角色解释自己是 AI，也不要复述这些规则。");
  lines.push("2. 角色台词用「」包裹并在前面标注说话人；动作、神态与环境描写放在（）中，或以“旁白：”开头单独成段。");
  lines.push("3. 绝不替用户扮演的角色说话、行动或做决定；每次回复在适合用户接话的地方停下。");
  lines.push(`4. 让${charName}的言行符合角色档案设定，不要与已有对话矛盾；用户若想改走向，顺着用户发展。`);
  lines.push("5. 每次回复控制在 120–300 字左右，除非用户要求更长。");
  if (sc.extraPrompt.trim()) {
    lines.push("", "【附加指令】", sc.extraPrompt.trim());
  }
  return lines.join("\n");
}

/**
 * 发给 /api/story/chat 的 messages：system + 按 contextCount 截尾的历史
 * （error 记录不带；hidden 记录照常带去——它们是给 AI 的指令）。
 * 另按总字符量兜底裁剪（本地小模型上下文有限，粗按一字一 token 估）。
 */
export function buildApiMessages(
  sc: StoryScenario,
  messages: StoryMessage[],
  settings: StorySettings,
): { role: string; content: string }[] {
  const sys = buildSystemPrompt(sc);
  const msgs: { role: string; content: string }[] = [{ role: "system", content: sys }];
  let history = messages.filter((m) => !m.error);
  if (settings.contextCount > 0) history = history.slice(-settings.contextCount);
  // 总字符预算：系统提示 + 历史 + 生成余量 ≈ 8k token 窗口内保守取 20000 字
  const budget = Math.max(2000, 20000 - sys.length - Math.max(256, settings.maxTokens));
  let total = 0;
  let start = history.length;
  while (start > 0 && total + history[start - 1].content.length <= budget) {
    total += history[start - 1].content.length;
    start -= 1;
  }
  history = history.slice(start);
  return msgs.concat(history.map((m) => ({ role: m.role, content: m.content })));
}
