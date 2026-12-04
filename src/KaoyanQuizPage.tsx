import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import MathText from "./MathText";
import KaoyanScratchPaper from "./KaoyanScratchPaper";
import ModelPicker from "./ModelPicker";
import KaoyanApiSettings from "./KaoyanApiSettings";
import { requestRootTab } from "./rootTabs";
import { fetchChatApi, isCapacitorNative, nativeProbeTimeout, nativeServerReachable } from "./chatProxyUrl";
import * as bank from "./kaoyanLocalBank";
import { directGenerateKaoyanQuestion, hasDirectConfig, todayKey } from "./kaoyanDirectGenerate";
import { openKaoyanFormulaBook } from "./kaoyanFormulaNav";

type Choice = { key: string; text: string };
export type Question = {
  /** 服务器缓存题 id（历史项自带；新生成的题取自 cache 响应） */
  id?: string;
  stem: string;
  choices: Choice[] | null;
  answer: string;
  analysis: string;
  copyText: string;
  /** 出题用的模型（ollama:xxx / 具体模型名），切换模型后便于核对 */
  model?: string;
  /** 出题要求（本题围绕的知识点/条件；老缓存题和导入题没有） */
  req?: string;
  /** 出题难度（老缓存题可能没有；MD 导入题为 null） */
  difficulty?: string | null;
  /** 当天同科目的第几题（服务器落盘分配；老缓存题读历史时补算；导入题没有） */
  seq?: number;
  /** 出题查重结果（历史缓存题没有）：similarity=与近 30 天历史题的最高相似度 */
  dup?: { attempts: number; similarity: number; deduped?: boolean; stillSimilar?: boolean };
  /** 所属题库文件夹 id（没有 = 未分组） */
  folder?: string;
  /** MD 导入题标记 */
  source?: string;
  /** MD 导入题的来源文件名 */
  origin?: string;
};

/** 后端 my_data/kaoyan_quiz 落盘的缓存题（/api/kaoyan/history 返回项） */
type HistoryItem = Question & {
  id: string;
  date: string;
  generatedAt: string;
  subject: string;
  model?: string;
};

export type KaoyanSubject = "math" | "english" | "mechanical";
export type KaoyanDifficulty = "easy" | "medium" | "hard";

/** 题库文件夹（服务器 folders.json；题目记录靠 folder 字段归属，没有 = 未分组） */
type Folder = { id: string; name: string; createdAt: string; parent?: string };

const DIFFICULTY_OPTIONS: { value: KaoyanDifficulty; label: string }[] = [
  { value: "easy", label: "简单" },
  { value: "medium", label: "中等" },
  { value: "hard", label: "困难" },
];
const DIFFICULTY_LABEL: Record<string, string> = {
  easy: "简单",
  medium: "中等",
  hard: "困难",
};

/** 出题页没开题时的共用草稿纸 id（服务器 drafts/shared.json，各科同一张） */
const SHARED_DRAFT_ID = "shared";

/** 练习清单条目（「不会做」/「AI 批改全对」两组共用）：存整题（题干/选项/答案/解析），点回看不用再翻题库；score 仅「全对」组记录批改总分 */
type ListEntry = { id: string; question: Question; markedAt: string; score?: number };
type SkipEntry = ListEntry;
type DoneEntry = ListEntry;

function skipStorageKey(subject: KaoyanSubject): string {
  return `kaoyan-skip-${subject}`;
}

function doneStorageKey(subject: KaoyanSubject): string {
  return `kaoyan-done-${subject}`;
}

function loadList(key: string): ListEntry[] {
  try {
    const raw = window.localStorage.getItem(key);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(
        (e): e is ListEntry =>
          !!e &&
          typeof e === "object" &&
          typeof (e as ListEntry).id === "string" &&
          !!(e as ListEntry).question?.id,
      )
      .slice(0, 200);
  } catch {
    return [];
  }
}

function saveList(key: string, list: ListEntry[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(list.slice(0, 200)));
  } catch {
    // 存不下就算了，不挡做题
  }
}

function loadSkipList(subject: KaoyanSubject): SkipEntry[] {
  return loadList(skipStorageKey(subject));
}

function saveSkipList(subject: KaoyanSubject, list: SkipEntry[]): void {
  saveList(skipStorageKey(subject), list);
}

function loadDoneList(subject: KaoyanSubject): DoneEntry[] {
  return loadList(doneStorageKey(subject));
}

function saveDoneList(subject: KaoyanSubject, list: DoneEntry[]): void {
  saveList(doneStorageKey(subject), list);
}

export default function KaoyanQuizPage({ subject, initialQuestion, onQuestionChange, generateRequest = 0 }: { subject: KaoyanSubject; initialQuestion?: Question | null; onQuestionChange?: (question: Question) => void; generateRequest?: number }) {
  const [question, setQuestion] = useState<Question | null>(initialQuestion || null);
  const [busy, setBusy] = useState(false);
  const generating = useRef(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [difficulty, setDifficulty] = useState<KaoyanDifficulty>("easy");
  /** 出题要求（选填）：提示 AI 围绕什么知识点或条件出题，出题时随请求发给模型 */
  const [requirement, setRequirement] = useState("");
  const [folders, setFolders] = useState<Folder[]>([]);
  /** 题库视图：all=全部 / none=未分组 / 文件夹 id */
  const [activeFolder, setActiveFolder] = useState<string>("all");
  /** 新建/重命名文件夹的行内输入框（folderMode 非空 = 显示） */
  const [folderMode, setFolderMode] = useState<"create" | "sub" | "rename" | "">("");
  const [folderInput, setFolderInput] = useState("");
  /** MD 导入：选好的文件 + 目标文件夹（__new__ = 用文件名建新文件夹）+ 进度 */
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importFile, setImportFile] = useState<{ name: string; content: string } | null>(null);
  const [importTarget, setImportTarget] = useState("__new__");
  const [importFolderName, setImportFolderName] = useState("");
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [moving, setMoving] = useState(false);
  /** APK 离线模式：history/folders 来自手机本地镜像题库（联网时自动整包同步） */
  const [offlineBank, setOfflineBank] = useState<{ count: number; syncedAt?: string } | null>(null);
  /** APK「API 设置」卡开合（手动配直连 LLM 三件套，存手机本地） */
  const [apiOpen, setApiOpen] = useState(false);
  /** 「不会做」/「AI 批改全对」清单（本机 localStorage，离线可用）与开合状态 */
  const [skipList, setSkipList] = useState<SkipEntry[]>(() => loadSkipList(subject));
  const [doneList, setDoneList] = useState<DoneEntry[]>(() => loadDoneList(subject));
  const [skipOpen, setSkipOpen] = useState(false);
  const SUBJECT_META: Record<KaoyanSubject, { accent: string; title: string }> = {
    math: { accent: "#2a7a5c", title: "考研数学一" },
    english: { accent: "#3a5a9a", title: "考研英语一" },
    mechanical: { accent: "#a05a2c", title: "考研机械设计基础" },
  };
  const { accent, title } = SUBJECT_META[subject];
  useEffect(() => { if (initialQuestion) setQuestion(initialQuestion); }, [initialQuestion]);
  useEffect(() => { if (question) onQuestionChange?.(question); }, [question, onQuestionChange]);
  useEffect(() => { if (generateRequest) void generate(); }, [generateRequest]);
  // 换科目时重读该科的「不会做」/「全对」清单
  useEffect(() => {
    setSkipList(loadSkipList(subject));
    setDoneList(loadDoneList(subject));
    setSkipOpen(false);
  }, [subject]);

  async function generate() {
    if (generating.current) return;
    generating.current = true;
    setBusy(true);
    setError("");
    setCopied(false);
    setShowAnalysis(false);
    // APK 直连：手机上「API 设置」配的 key，自己调 LLM 出题，不依赖电脑；
    // 题目落手机镜像题库（id = local_*），联网后电脑题库同步时以电脑为准不会回推。
    // 直连失败（无网/网关挂）则继续走下面的电脑接口路径（局域网内可兜底）。
    try {
      if (isCapacitorNative() && hasDirectConfig()) {
        try {
          const priorStems = (await bank.loadQuestions(subject)).map(
            (q) => String((q as { stem?: string }).stem || ""),
          );
          const dq = await directGenerateKaoyanQuestion({ subject, difficulty, requirement, priorStems });
          const now = new Date();
          const item = {
            ...dq,
            id: `local_${now.getTime().toString(36)}`,
            date: todayKey(now),
            generatedAt: now.toISOString(),
          } as unknown as HistoryItem;
          const cur = await bank.loadQuestions(subject);
          await bank.saveQuestions(subject, [item, ...cur]);
          await bank.saveMeta({ questionsAt: new Date().toISOString(), count: cur.length + 1 });
          setQuestion(item as unknown as Question);
          setHistory((await bank.loadQuestions(subject)) as HistoryItem[]);
          return;
        } catch (e) {
          setError(`手机直连出题失败：${e instanceof Error ? e.message : String(e)}，改走电脑接口…`);
        }
      }
      // 走电脑接口前先探活：App 内电脑完全没开时 4 秒内失败，不让出题干等两分钟超时
      if (isCapacitorNative() && !(await nativeServerReachable(4000))) {
        throw new Error("连不上电脑接口，也未配置直连 API——点「API设置」填地址/Key/模型即可离线出题");
      }
      const res = await fetchChatApi("/api/kaoyan/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject,
          difficulty,
          ...(requirement.trim() ? { requirement: requirement.trim() } : {}),
        }),
        ...nativeProbeTimeout(120000),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        question?: Question;
        cache?: { error?: string; id?: string; seq?: number };
      };
      if (!res.ok || !data.ok || !data.question) {
        throw new Error(data.message || "出题失败");
      }
      const qid = data.cache?.id || `local_${Date.now().toString(36)}`;
      setQuestion({ ...data.question, id: qid, seq: data.cache?.seq });
      if (data.cache?.error) setError(`题目已生成，但缓存落盘失败：${data.cache.error}`);
      if (history != null) void loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      generating.current = false;
      setBusy(false);
    }
  }

  // 题库视图拉全量（days 拉满），按文件夹在前端分片；导入题也在这里。
  // APK：联网成功顺带整包落手机镜像库；断网则读镜像——纯离线可翻题做题看解析
  const loadHistory = useCallback(async () => {
    setHistoryBusy(true);
    try {
      const res = await fetchChatApi(`/api/kaoyan/history?subject=${subject}&days=3650&limit=5000`, nativeProbeTimeout(10000));
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        questions?: HistoryItem[];
      };
      if (!res.ok || !data.ok) throw new Error(data.message || "读题库失败");
      const questions = data.questions ?? [];
      setHistory(questions);
      setOfflineBank(null);
      if (isCapacitorNative()) {
        void bank.saveQuestions(subject, questions).then(() =>
          bank.saveMeta({ questionsAt: new Date().toISOString(), count: questions.length }),
        );
      }
    } catch (e) {
      if (isCapacitorNative()) {
        const cached = await bank.loadQuestions(subject);
        if (cached.length) {
          const meta = await bank.loadMeta();
          setHistory(cached as HistoryItem[]);
          setOfflineBank({ count: cached.length, syncedAt: meta.questionsAt });
          setHistoryBusy(false);
          return;
        }
      }
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setHistoryBusy(false);
    }
  }, [subject]);

  // 进页面自动加载题库列表，不用手动点开
  useEffect(() => {
    setHistory([]);
    setOfflineBank(null);
    void loadHistory();
  }, [loadHistory]);

  const loadFolders = useCallback(async () => {
    try {
      const res = await fetchChatApi("/api/kaoyan/folders", nativeProbeTimeout(8000));
      const data = (await res.json()) as { ok?: boolean; folders?: Folder[] };
      if (res.ok && data.ok) {
        setFolders(data.folders ?? []);
        if (isCapacitorNative()) {
          void bank.saveFolders(data.folders ?? []).then(() => bank.saveMeta({ foldersAt: new Date().toISOString() }));
        }
      }
    } catch {
      if (isCapacitorNative()) {
        const cached = await bank.loadFolders();
        if (cached.length) setFolders(cached);
      }
      // 文件夹读不到不挡做题
    }
  }, []);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  /** 文件夹树工具：childrenOf / roots / 含自己的子孙集合 / 祖先链 */
  const childrenOf = useCallback(
    (id: string) => folders.filter((f) => (f.parent || "") === id),
    [folders],
  );
  const rootFolders = useMemo(
    () => folders.filter((f) => !f.parent || !folders.some((p) => p.id === f.parent)),
    [folders],
  );
  const folderScope = useCallback(
    (id: string) => {
      const set = new Set<string>([id]);
      const walk = (pid: string) => {
        for (const f of folders) {
          if (f.parent === pid && !set.has(f.id)) {
            set.add(f.id);
            walk(f.id);
          }
        }
      };
      walk(id);
      return set;
    },
    [folders],
  );
  /** 文件夹的完整路径名：书 / 章 / 节 */
  const folderPath = useCallback(
    (id: string) => {
      const parts: string[] = [];
      let cur = folders.find((f) => f.id === id);
      for (let i = 0; cur && i < 10; i++) {
        parts.unshift(cur.name);
        cur = folders.find((f) => f.id === cur?.parent);
      }
      return parts.join(" / ");
    },
    [folders],
  );
  /** 顶层祖先 id（自己就是顶层时返回自己） */
  const topAncestor = useCallback(
    (id: string) => {
      let cur = id;
      for (let i = 0; i < 10; i++) {
        const f = folders.find((x) => x.id === cur);
        if (!f?.parent) break;
        cur = f.parent;
      }
      return cur;
    },
    [folders],
  );
  /** 选中文件夹的题数（含全部子孙文件夹） */
  const countInScope = useCallback(
    (id: string) => {
      const scope = folderScope(id);
      return (history ?? []).filter((h) => h.folder && scope.has(h.folder)).length;
    },
    [folderScope, history],
  );
  /** 树形展开的扁平列表（下拉框用，带缩进） */
  const flatFolders = useMemo(() => {
    const out: { folder: Folder; depth: number }[] = [];
    const walk = (f: Folder, depth: number) => {
      out.push({ folder: f, depth });
      for (const c of childrenOf(f.id)) walk(c, depth + 1);
    };
    for (const r of rootFolders) walk(r, 0);
    return out;
  }, [childrenOf, rootFolders]);

  /** 当前文件夹视图下的题：all=全部 / none=未分组 / 指定文件夹（含其子文件夹） */
  const shownQuestions = useMemo(() => {
    const list = history ?? [];
    if (activeFolder === "all") return list;
    if (activeFolder === "none") return list.filter((h) => !h.folder);
    const scope = folderScope(activeFolder);
    return list.filter((h) => h.folder && scope.has(h.folder));
  }, [history, activeFolder, folderScope]);

  const historyGroups = useMemo(() => {
    const groups: { label: string; items: HistoryItem[] }[] = [];
    for (const h of shownQuestions) {
      const label = h.date.slice(5).replace("-", "/");
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(h);
      else groups.push({ label, items: [h] });
    }
    return groups;
  }, [shownQuestions]);

  const folderName = (id: string) => folders.find((f) => f.id === id)?.name ?? "未知文件夹";
  const activeFolderLabel = () =>
    activeFolder === "all" ? "全部" : activeFolder === "none" ? "未分组" : folderPath(activeFolder);

  async function copyQuestion() {
    if (!question) return;
    const text = question.copyText || question.stem;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  /* ---------- MD 导入拆题 ---------- */

  async function onPickFile(file: File) {
    let content = "";
    try {
      content = await file.text();
    } catch {
      setError("读文件失败");
      return;
    }
    if (!content.trim()) {
      setError("这个文件是空的");
      return;
    }
    setError("");
    setImportMsg(null);
    setImportFile({ name: file.name, content });
    setImportTarget("__new__");
    setImportFolderName(file.name.replace(/\.[^.]+$/, ""));
  }

  async function startImport() {
    if (!importFile || importing) return;
    setImporting(true);
    setImportMsg(null);
    try {
      // 导入是电脑端 AI 拆题：App 内先探活，连不上直接提示而不是干等 3 分钟
      if (isCapacitorNative() && !(await nativeServerReachable(4000))) {
        throw new Error("导入需要电脑接口（AI 拆题在电脑上跑），当前连不上");
      }
      const res = await fetchChatApi("/api/kaoyan/import-md", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject,
          content: importFile.content,
          filename: importFile.name,
          ...(importTarget === "__new__"
            ? { newFolderName: importFolderName.trim() || importFile.name.replace(/\.[^.]+$/, "") }
            : { folderId: importTarget }),
        }),
        ...nativeProbeTimeout(180000),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        count?: number;
        folder?: { id: string; name: string };
        errors?: string[];
      };
      if (!res.ok || !data.ok) throw new Error(data.message || "导入失败");
      const failed = data.errors?.length ?? 0;
      const text = data.count
        ? `导入完成：AI 拆出 ${data.count} 题，已存入「${data.folder?.name ?? ""}」${
            failed ? `；另有 ${failed} 块拆题失败，可重试补导` : ""
          }`
        : `整份资料没拆出题目（可能没有完整题目）${failed ? `；${failed} 块拆题失败：${data.errors?.[0] ?? ""}` : ""}`;
      setImportMsg({ ok: Boolean(data.count), text });
      if (data.folder?.id) setActiveFolder(data.folder.id);
      setImportFile(null);
      void loadFolders();
      void loadHistory();
    } catch (e) {
      setImportMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setImporting(false);
    }
  }

  /* ---------- 文件夹管理 ---------- */

  async function submitFolder() {
    const name = folderInput.trim();
    if (!name) {
      setFolderMode("");
      return;
    }
    try {
      if (folderMode === "create" || folderMode === "sub") {
        const res = await fetchChatApi("/api/kaoyan/folders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            ...(folderMode === "sub" ? { parent: activeFolder } : {}),
          }),
          ...nativeProbeTimeout(10000),
        });
        const data = (await res.json()) as { ok?: boolean; message?: string; folder?: Folder };
        if (!res.ok || !data.ok) throw new Error(data.message || "新建文件夹失败");
        await loadFolders();
        setActiveFolder(data.folder?.id ?? "all");
      } else if (folderMode === "rename" && activeFolder !== "all" && activeFolder !== "none") {
        const res = await fetchChatApi("/api/kaoyan/folders", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: activeFolder, name }),
          ...nativeProbeTimeout(10000),
        });
        const data = (await res.json()) as { ok?: boolean; message?: string };
        if (!res.ok || !data.ok) throw new Error(data.message || "重命名失败");
        await loadFolders();
      }
      setFolderMode("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function deleteActiveFolder() {
    if (activeFolder === "all" || activeFolder === "none") return;
    if (!window.confirm(`删除文件夹「${folderPath(activeFolder)}」？它的子文件夹会一起删掉，里面的题目都回到「未分组」，题目本身不删。`)) return;
    try {
      const res = await fetchChatApi(`/api/kaoyan/folders?id=${encodeURIComponent(activeFolder)}`, { method: "DELETE", ...nativeProbeTimeout(10000) });
      const data = (await res.json()) as { ok?: boolean; message?: string };
      if (!res.ok || !data.ok) throw new Error(data.message || "删除失败");
      setActiveFolder("all");
      await loadFolders();
      void loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** 把当前题记进「不会做」清单（同题只留最新一条，排最前；不出下一题）；两组清单互斥 */
  function recordWontDo() {
    if (!question?.id) return;
    const entry: SkipEntry = { id: question.id, question, markedAt: new Date().toISOString() };
    const next = [entry, ...skipList.filter((e) => e.id !== question.id)];
    setSkipList(next);
    saveSkipList(subject, next);
    if (doneList.some((e) => e.id === question.id)) {
      const dn = doneList.filter((e) => e.id !== question.id);
      setDoneList(dn);
      saveDoneList(subject, dn);
    }
  }

  /** 下一题：当前是题库题（import）就按当前文件夹视图跳到下一道（到底绕回开头）；
   *  AI 出的题 / 没题 / 题库空才让 AI 出新题 */
  async function nextQuestion() {
    if (question?.source === "import") {
      const list = shownQuestions.filter((h) => h.source === "import");
      const idx = list.findIndex((h) => h.id === question.id);
      const next = list.length ? list[idx < 0 ? 0 : (idx + 1) % list.length] : null;
      if (next) {
        setQuestion(next);
        setShowAnalysis(false);
        setCopied(false);
        return;
      }
    }
    await generate();
  }

  /** 「不会做」：当前题记进清单，然后切到下一题 */
  async function markWontDo() {
    recordWontDo();
    await nextQuestion();
  }

  /** 草稿纸「选题」面板点题：按 id 从题库换成那道题（题目 id 变化草稿纸自动重挂成它的纸） */
  function pickQuestionById(id: string) {
    const q = (history ?? []).find((h) => h.id === id);
    if (!q) return;
    setQuestion(q);
    setShowAnalysis(false);
    setCopied(false);
  }

  function removeSkipEntry(id: string) {
    const next = skipList.filter((e) => e.id !== id);
    setSkipList(next);
    saveSkipList(subject, next);
  }

  /** AI 批改判「全对」：记进「全对」清单（同题只留最新一条，排最前），并移出「不会做」 */
  function recordGradedDone(score: number | null) {
    if (!question?.id) return;
    const entry: DoneEntry = {
      id: question.id,
      question,
      markedAt: new Date().toISOString(),
      ...(score != null ? { score } : {}),
    };
    const next = [entry, ...doneList.filter((e) => e.id !== question.id)];
    setDoneList(next);
    saveDoneList(subject, next);
    if (skipList.some((e) => e.id === question.id)) {
      const sk = skipList.filter((e) => e.id !== question.id);
      setSkipList(sk);
      saveSkipList(subject, sk);
    }
  }

  function removeDoneEntry(id: string) {
    const next = doneList.filter((e) => e.id !== id);
    setDoneList(next);
    saveDoneList(subject, next);
  }

  /** 清单条目按钮（不会做/全对两组共用）：点题回看 + 「移出」 */
  function renderPracticeEntry(e: ListEntry, badge: string, onRemove: () => void) {
    return (
      <li key={e.id} style={{ marginBottom: 6, display: "flex", gap: 6, alignItems: "stretch" }}>
        <button
          type="button"
          onClick={() => {
            setQuestion(e.question);
            setShowAnalysis(false);
            setCopied(false);
          }}
          style={{
            flex: 1,
            minWidth: 0,
            textAlign: "left",
            font: "0.85rem/1.5 system-ui,sans-serif",
            color: "#2f3a4a",
            background: "#fff",
            border: "1px solid #d5ddd8",
            borderRadius: 8,
            padding: "8px 10px",
            cursor: "pointer",
          }}
        >
          <span style={{ color: "#8a94a4", marginRight: 8 }}>
            {badge}
            {e.markedAt.slice(5, 10).replace("-", "/")}
          </span>
          {cleanSnippet(e.question.stem).slice(0, 60)}
          {cleanSnippet(e.question.stem).length > 60 ? "…" : ""}
        </button>
        <button type="button" onClick={onRemove} style={btn(accent, false)} title="从清单移除">
          移出
        </button>
      </li>
    );
  }

  /* ---------- 题目移动到文件夹 ---------- */

  async function moveQuestion(q: Question, folder: string) {
    if (!q?.id || moving) return;
    setMoving(true);
    try {
      const res = await fetchChatApi("/api/kaoyan/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: q.id, folder }),
        ...nativeProbeTimeout(10000),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string };
      if (!res.ok || !data.ok) throw new Error(data.message || "移动失败");
      setQuestion({ ...q, folder: folder || undefined });
      if (history != null) void loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setMoving(false);
    }
  }

  const fromGame = new URLSearchParams(window.location.search).get("from") === "endfield";
  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "20px 16px 48px" }}>
      {fromGame ? (
        <button
          type="button"
          onClick={() => {
            // iframe 覆盖层里：通知父页面关掉覆盖层（游戏不卸载不重渲染）；
            // 整页打开时退回上一页，直达则导航回小镇入口。
            if (window.parent !== window) {
              window.parent.postMessage({ type: "endfield-close-kaoyan" }, window.location.origin);
            } else if (window.history.length > 1) {
              window.history.back();
            } else {
              window.location.assign("/index.html?initialTab=feudalworld");
            }
          }}
          style={{
            marginBottom: 12,
            padding: "6px 14px",
            borderRadius: 8,
            border: `1px solid ${accent}`,
            background: "#fff",
            color: accent,
            font: "inherit",
            fontSize: "0.85rem",
            cursor: "pointer",
          }}
        >
          ← 返回小镇
        </button>
      ) : null}
      <h1 style={{ margin: "0 0 6px", fontSize: "1.35rem", color: accent }}>{title}</h1>
      <p style={{ margin: "0 0 16px", color: "#5c6b7a", fontSize: "0.85rem" }}>
        练习题，非历年真题。点一次出一道；也可以导入 md 题库文件让 AI 按题拆分，题目用文件夹管理。
      </p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
        <span style={{ fontSize: "0.85rem", color: "#5c6b7a", whiteSpace: "nowrap" }}>出题要求</span>
        <input
          value={requirement}
          disabled={busy}
          maxLength={500}
          placeholder="选填：提示 AI 围绕什么知识点或条件出题，如「只出泰勒公式的题」"
          onChange={(e) => setRequirement(e.target.value)}
          style={{
            font: "inherit",
            fontSize: "0.85rem",
            padding: "8px 12px",
            borderRadius: 8,
            border: "1px solid #c6d0c9",
            flex: 1,
            minWidth: 200,
            color: "#2f3a4a",
          }}
        />
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: "0.85rem", color: "#5c6b7a" }}>难度</span>
          <div style={{ display: "inline-flex", border: `1px solid ${accent}`, borderRadius: 10, overflow: "hidden" }}>
            {DIFFICULTY_OPTIONS.map((d) => (
              <button
                key={d.value}
                type="button"
                onClick={() => setDifficulty(d.value)}
                disabled={busy}
                style={{
                  font: "inherit",
                  fontSize: "0.85rem",
                  padding: "9px 14px",
                  cursor: "pointer",
                  border: "none",
                  background: difficulty === d.value ? accent : "#fff",
                  color: difficulty === d.value ? "#fff" : accent,
                }}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
        {subject !== "english" ? (
          <button
            type="button"
            onClick={() => openKaoyanFormulaBook(subject === "mechanical" ? "mechanical" : "math")}
            style={btn(accent, false)}
            title="打开本地内置、可离线搜索的公式大全"
          >
            公式大全
          </button>
        ) : null}
        <button type="button" onClick={() => void generate()} disabled={busy} style={btn(accent, true)}>
          {busy ? "正在出题…" : "生成一题"}
        </button>
        <button type="button" onClick={() => void copyQuestion()} disabled={!question} style={btn(accent, false)}>
          {copied ? "已复制" : "复制题目"}
        </button>
        <button
          type="button"
          onClick={() => setShowAnalysis((v) => !v)}
          disabled={!question}
          style={btn(accent, false)}
        >
          {showAnalysis ? "收起解析" : "查看解析"}
        </button>
        <button
          type="button"
          onClick={() => void markWontDo()}
          disabled={!question || busy}
          style={btn(accent, false)}
          title="把这题记进「不会做」清单（本机保存，可随时点回看），然后切到下一题（题库按列表顺序跳，AI 出的题让 AI 出新题）"
        >
          不会做·下一题
        </button>
        <button
          type="button"
          onClick={() => setSkipOpen((v) => !v)}
          style={btn(accent, false)}
          title="查看「不会做」和 AI 批改全对的题：点题回看，会了/忘了点「移出」"
        >
          {skipOpen ? "收起清单" : `练习清单${skipList.length + doneList.length ? `（${skipList.length + doneList.length}）` : ""}`}
        </button>
        <button
          type="button"
          onClick={() => setDraftOpen(true)}
          style={btn(accent, false)}
          title="打开了题目就是这道题的草稿纸；没打开题目则是一张共用草稿纸，内容自动保存到服务器"
        >
          草稿纸
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,.txt"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void onPickFile(f);
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
          style={btn(accent, false)}
          title="选一个 md 题库文件，AI 自动按题拆分后存进文件夹"
        >
          导入MD
        </button>
        <button
          type="button"
          onClick={() => {
            if (history == null) void loadHistory();
            else setHistory(null);
          }}
          style={btn(accent, false)}
        >
          {history == null ? "题库" : "收起题库"}
        </button>
        {history != null ? (
          <button type="button" onClick={() => void loadHistory()} disabled={historyBusy} style={btn(accent, false)}>
            {historyBusy ? "加载中…" : "刷新"}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => requestRootTab("modelSettings")}
          style={btn(accent, false)}
          title="打开模型设置页，配置出题模型与 API"
        >
          模型设置
        </button>
        {isCapacitorNative() ? (
          <button
            type="button"
            onClick={() => setApiOpen((v) => !v)}
            style={btn(accent, false)}
            title="配置手机直连 AI 的 API 地址 / Key / 模型（只存这台手机）"
          >
            {apiOpen ? "收起API" : "API设置"}
          </button>
        ) : null}
        <ModelPicker page="quiz" style={{ marginLeft: "auto" }} />
      </div>
      {isCapacitorNative() && apiOpen ? <KaoyanApiSettings accent={accent} /> : null}
      {offlineBank ? (
        <p
          style={{
            margin: "0 0 12px",
            padding: "8px 12px",
            borderRadius: 10,
            background: "#fff7e6",
            border: "1px solid #ffd591",
            color: "#8c6a1f",
            fontSize: "0.82rem",
          }}
        >
          离线题库 · {offlineBank.count} 题（上次同步
          {offlineBank.syncedAt ? ` ${formatSyncedAt(offlineBank.syncedAt)}` : ""}）。可翻题做题看解析；
          出题 / AI 批改走「API 设置」里的直连配置，导入题库要连上电脑。
        </p>
      ) : null}
      {importFile ? (
        <div style={{ background: "#fff", border: `1px solid ${accent}`, borderRadius: 12, padding: "12px 14px", marginBottom: 14 }}>
          <div style={{ fontWeight: 650, marginBottom: 8, fontSize: "0.9rem" }}>
            导入 {importFile.name}（{(importFile.content.length / 1024).toFixed(1)} KB）· AI 按题拆分
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: "0.85rem", color: "#5c6b7a" }}>
            <span>存入</span>
            <select
              value={importTarget}
              disabled={importing}
              onChange={(e) => setImportTarget(e.target.value)}
              style={{ font: "inherit", fontSize: "0.85rem", padding: "7px 10px", borderRadius: 8, border: "1px solid #c6d0c9", color: "#2f3a4a" }}
            >
              <option value="__new__">新文件夹</option>
              {flatFolders.map(({ folder: f, depth }) => (
                <option key={f.id} value={f.id}>
                  {"　".repeat(depth)}{f.name}
                </option>
              ))}
            </select>
            {importTarget === "__new__" ? (
              <input
                value={importFolderName}
                disabled={importing}
                placeholder="文件夹名"
                onChange={(e) => setImportFolderName(e.target.value)}
                style={{ font: "inherit", fontSize: "0.85rem", padding: "7px 10px", borderRadius: 8, border: "1px solid #c6d0c9", width: 180 }}
              />
            ) : null}
            <button type="button" onClick={() => void startImport()} disabled={importing} style={btn(accent, true)}>
              {importing ? "AI 拆题中…（题多要等几分钟）" : "开始导入"}
            </button>
            <button type="button" onClick={() => setImportFile(null)} disabled={importing} style={btn(accent, false)}>
              取消
            </button>
          </div>
        </div>
      ) : null}
      {importMsg ? (
        <p style={{ color: importMsg.ok ? "#2a7a5c" : "#9b2c2c", margin: "0 0 10px", fontSize: "0.85rem" }}>{importMsg.text}</p>
      ) : null}
      {error ? <p style={{ color: "#9b2c2c" }}>{error}</p> : null}
      {question?.dup?.stillSimilar ? (
        <p style={{ color: "#8a6d1e", margin: "0 0 10px", fontSize: "0.85rem" }}>
          注意：本题与近 30 天历史题相似度 {Math.round((question.dup.similarity || 0) * 100)}%，已是重出多次后最不重复的一题。
        </p>
      ) : question?.dup?.deduped ? (
        <p style={{ color: "#5c6b7a", margin: "0 0 10px", fontSize: "0.85rem" }}>
          首次生成的题与历史重复，已自动重出。
        </p>
      ) : null}
      {!question ? (
        <p style={{ color: "#5c6b7a", textAlign: "center", padding: "36px 0" }}>点击「生成一题」开始。</p>
      ) : (
        <div style={{ background: "#fff", border: "1px solid #d5ddd8", borderRadius: 14, padding: "20px 18px" }}>
          {question.seq != null || question.difficulty || question.model || question.req ? (
            <div style={{ font: "0.72rem/1.6 system-ui,sans-serif", color: "#8a94a4", marginBottom: 10 }}>
              {question.seq != null ? `第 ${question.seq} 题` : ""}
              {question.seq != null && (question.difficulty || question.model || question.req) ? " · " : ""}
              {question.difficulty ? `难度：${DIFFICULTY_LABEL[question.difficulty] ?? question.difficulty}` : ""}
              {question.difficulty && (question.model || question.req) ? " · " : ""}
              {question.model ? `出题模型：${question.model}` : ""}
              {question.model && question.req ? " · " : ""}
              {question.req ? `要求：${question.req}` : ""}
            </div>
          ) : null}
          <div style={{ whiteSpace: "pre-wrap" }}>
            <MathText text={question.stem} />
          </div>
          {question.choices ? (
            <ol style={{ listStyle: "none", padding: 0, margin: "14px 0 0" }}>
              {question.choices.map((c) => (
                <li key={c.key} style={{ marginBottom: 8 }}>
                  {c.key}. <MathText text={c.text} />
                </li>
              ))}
            </ol>
          ) : null}
          {showAnalysis ? (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid #e4ebe6" }}>
              <div style={{ fontWeight: 650, marginBottom: 6 }}>
                答案 <MathText text={question.answer} />
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>
                <MathText text={question.analysis} />
              </div>
            </div>
          ) : null}
          {question.id && folders.length > 0 ? (
            <div style={{ marginTop: 14, display: "flex", gap: 8, alignItems: "center", fontSize: "0.8rem", color: "#5c6b7a" }}>
              <span>所属文件夹</span>
              <select
                value={question.folder || ""}
                disabled={moving}
                onChange={(e) => void moveQuestion(question, e.target.value)}
                title="把这道题挪到别的文件夹"
                style={{ font: "inherit", fontSize: "0.8rem", padding: "5px 8px", borderRadius: 8, border: "1px solid #c6d0c9", color: "#2f3a4a" }}
              >
                <option value="">未分组</option>
                {flatFolders.map(({ folder: f, depth }) => (
                  <option key={f.id} value={f.id}>
                    {"　".repeat(depth)}{f.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      )}
      {skipOpen ? (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>
            不会做 · {skipList.length} 题（点题回看，会了点「移出」）
          </div>
          {skipList.length === 0 ? (
            <p style={{ color: "#5c6b7a", fontSize: "0.85rem" }}>还没有标记过「不会做」的题。</p>
          ) : (
            <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {skipList.map((e) =>
                renderPracticeEntry(
                  e,
                  `${e.question.difficulty ? `${DIFFICULTY_LABEL[e.question.difficulty] ?? e.question.difficulty} · ` : ""}`,
                  () => removeSkipEntry(e.id),
                ),
              )}
            </ol>
          )}
          <div style={{ fontWeight: 650, margin: "16px 0 8px", color: "#3c4658" }}>
            AI 批改全对 · {doneList.length} 题（点题回看，忘了点「移出」）
          </div>
          {doneList.length === 0 ? (
            <p style={{ color: "#5c6b7a", fontSize: "0.85rem" }}>还没有 AI 批改全对的题。</p>
          ) : (
            <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {doneList.map((e) =>
                renderPracticeEntry(
                  e,
                  `全对${e.score != null ? ` ${e.score}分` : ""}${e.question.difficulty ? ` · ${DIFFICULTY_LABEL[e.question.difficulty] ?? e.question.difficulty}` : ""} · `,
                  () => removeDoneEntry(e.id),
                ),
              )}
            </ol>
          )}
        </div>
      ) : null}
      {history != null ? (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>
            题库 · {activeFolderLabel()} {shownQuestions.length} 题{historyBusy ? "（加载中…）" : "（点题回看）"}
          </div>
          {/* 文件夹条：全部 / 未分组 / 顶层文件夹 + 新建；文件夹可多层，选中父级显示含子孙的全部题 */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
            <button type="button" onClick={() => setActiveFolder("all")} style={chipStyle(activeFolder === "all", accent)}>
              全部（{(history ?? []).length}）
            </button>
            <button type="button" onClick={() => setActiveFolder("none")} style={chipStyle(activeFolder === "none", accent)}>
              未分组（{(history ?? []).filter((h) => !h.folder).length}）
            </button>
            {rootFolders.map((f) => (
              <button key={f.id} type="button" onClick={() => setActiveFolder(f.id)} style={chipStyle(topAncestor(activeFolder) === f.id, accent)}>
                {f.name}（{countInScope(f.id)}）
              </button>
            ))}
            {folderMode === "" ? (
              <button
                type="button"
                onClick={() => {
                  setFolderMode("create");
                  setFolderInput("");
                }}
                style={chipStyle(false, accent)}
              >
                ＋新建
              </button>
            ) : null}
            {activeFolder !== "all" && activeFolder !== "none" ? (
              <>
                {folderMode === "" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFolderMode("sub");
                      setFolderInput("");
                    }}
                    style={chipStyle(false, accent)}
                    title={`在「${folderName(activeFolder)}」下新建子文件夹`}
                  >
                    ＋子分组
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setFolderMode("rename");
                    setFolderInput(folderName(activeFolder));
                  }}
                  style={chipStyle(false, accent)}
                  title="重命名当前文件夹"
                >
                  ✎改名
                </button>
                <button type="button" onClick={() => void deleteActiveFolder()} style={chipStyle(false, accent)} title="删除文件夹（含子文件夹），题目回到未分组">
                  🗑删除
                </button>
              </>
            ) : null}
          </div>
          {/* 子级文件夹行：选中某级后展示它的下一层（点父级仍显示含子孙全部题） */}
          {(() => {
            if (activeFolder === "all" || activeFolder === "none") return null;
            const rows: { active: string; items: Folder[] }[] = [];
            let parent = topAncestor(activeFolder);
            for (let depth = 0; depth < 4 && parent; depth++) {
              const kids = childrenOf(parent);
              if (!kids.length) break;
              let act = "";
              let c = activeFolder;
              for (let i = 0; i < 10; i++) {
                const f = folders.find((x) => x.id === c);
                if (!f) break;
                if (kids.some((k) => k.id === f.id)) {
                  act = f.id;
                  break;
                }
                if (!f.parent) break;
                c = f.parent;
              }
              rows.push({ active: act, items: kids });
              if (!act) break;
              parent = act;
            }
            return rows.map((row, i) => (
              <div key={i} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 10, marginLeft: 14 }}>
                <span style={{ fontSize: "0.78rem", color: "#8a94a4" }}>└</span>
                {row.items.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActiveFolder(f.id)}
                    style={chipStyle(f.id === activeFolder || f.id === row.active, accent)}
                  >
                    {f.name}（{countInScope(f.id)}）
                  </button>
                ))}
              </div>
            ));
          })()}
          {folderMode !== "" ? (
            <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
              <input
                value={folderInput}
                autoFocus
                placeholder={folderMode === "create" ? "新文件夹名" : folderMode === "sub" ? `「${folderName(activeFolder)}」下的子文件夹名` : "新名字"}
                onChange={(e) => setFolderInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitFolder();
                  if (e.key === "Escape") setFolderMode("");
                }}
                style={{ font: "inherit", fontSize: "0.85rem", padding: "6px 10px", borderRadius: 8, border: "1px solid #c6d0c9", flex: 1, minWidth: 160 }}
              />
              <button type="button" onClick={() => void submitFolder()} style={btn(accent, true)}>
                确定
              </button>
              <button type="button" onClick={() => setFolderMode("")} style={btn(accent, false)}>
                取消
              </button>
            </div>
          ) : null}
          {shownQuestions.length === 0 && !historyBusy ? (
            <p style={{ color: "#5c6b7a", fontSize: "0.85rem" }}>
              {activeFolder === "all"
                ? "还没有缓存题。生成一题，或点「导入MD」把题库文件交给 AI 拆题。"
                : "这个文件夹还没有题。打开题目后可以用「所属文件夹」把题挪进来。"}
            </p>
          ) : (
            historyGroups.map((g) => (
              <div key={g.label} style={{ marginBottom: 10 }}>
                <div
                  style={{
                    font: "600 0.75rem/1 system-ui,sans-serif",
                    color: "#8a94a4",
                    margin: "8px 0 6px",
                    letterSpacing: "0.04em",
                  }}
                >
                  {g.label}
                </div>
                <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
                  {g.items.map((h) => (
                    <li key={h.id} style={{ marginBottom: 6 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setQuestion(h);
                          setShowAnalysis(false);
                          setCopied(false);
                        }}
                        style={{
                          width: "100%",
                          textAlign: "left",
                          font: "0.85rem/1.5 system-ui,sans-serif",
                          color: "#2f3a4a",
                          background: "#fff",
                          border: "1px solid #d5ddd8",
                          borderRadius: 8,
                          padding: "8px 10px",
                          cursor: "pointer",
                        }}
                      >
                        <span style={{ color: "#8a94a4", marginRight: 8 }}>
                          {h.source === "import"
                            ? `导入 ${h.date.slice(5).replace("-", "/")}`
                            : `${typeof h.seq === "number" ? `第${h.seq}题 ` : ""}${historyTime(h.generatedAt)}`}
                        </span>
                        {cleanSnippet(h.stem).slice(0, 60)}
                        {cleanSnippet(h.stem).length > 60 ? "…" : ""}
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            ))
          )}
        </div>
      ) : null}
      {draftOpen ? (
        question?.id ? (
          <KaoyanScratchPaper
            key={question.id}
            questionId={question.id}
            subject={subject}
            question={question}
            onNextQuestion={() => nextQuestion()}
            onSkipQuestion={() => markWontDo()}
            onGradedAllCorrect={(score) => recordGradedDone(score)}
            onGradedWrong={() => recordWontDo()}
            difficulty={difficulty}
            onDifficultyChange={setDifficulty}
            pickerQuestions={history ?? []}
            onPickQuestion={pickQuestionById}
            onClose={() => setDraftOpen(false)}
          />
        ) : (
          /* 没打开题目：开共用草稿纸（数学/英语/机械共用一张）；选题面板选中题后变成那道题的草稿纸 */
          <KaoyanScratchPaper
            key={SHARED_DRAFT_ID}
            questionId={SHARED_DRAFT_ID}
            subject={subject}
            question={null}
            pickerQuestions={history ?? []}
            onPickQuestion={pickQuestionById}
            onClose={() => setDraftOpen(false)}
          />
        )
      ) : null}
    </div>
  );
}

/** 列表摘要用：剥掉 LaTeX 定界符、环境名和命令，留纯文本 */
function cleanSnippet(s: string): string {
  return String(s ?? "")
    .replace(/\\begin\{[^}]*\}|\\end\{[^}]*\}/g, " ")
    .replace(/\\\\/g, " ")
    .replace(/\\\[|\\\]|\$\$?/g, " ")
    .replace(/\\[a-zA-Z]+\*?/g, " ")
    .replace(/\\[(),]/g, " ")
    .replace(/[{}&^_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function historyTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** 离线题库横幅用：上次整包同步时间（本地时区 MM-DD HH:mm） */
function formatSyncedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}-${dd} ${historyTime(iso)}`;
}

function btn(accent: string, primary: boolean): CSSProperties {
  return {
    font: "inherit",
    fontSize: "0.95rem",
    borderRadius: 10,
    padding: "10px 16px",
    cursor: "pointer",
    border: primary ? "none" : `1px solid ${accent}`,
    background: primary ? accent : "#fff",
    color: primary ? "#fff" : accent,
  };
}

/** 题库文件夹条的小圆角片（全部 / 未分组 / 各文件夹） */
function chipStyle(active: boolean, accent: string): CSSProperties {
  return {
    font: "inherit",
    fontSize: "0.8rem",
    padding: "5px 12px",
    borderRadius: 999,
    cursor: "pointer",
    border: `1px solid ${accent}`,
    background: active ? accent : "#fff",
    color: active ? "#fff" : accent,
  };
}
