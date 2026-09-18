import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchTodayArxivCadPapers } from "./arxivCadApi";
import type { ArxivCadPaper } from "./arxivCadApi";
import { fetchArxivPaperContent, extractArxivPaperId } from "./arxivContentApi";
import type { ArxivPaperContent } from "./arxivContentApi";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { requestAssistantReply } from "./chatAssistantReply";
import { openUrlInDefaultBrowser } from "./electronApi";
import MarkdownContent from "./MarkdownContent";

/** 昨日复盘 → 阅读页 传论文用的 sessionStorage 键（读完即删） */
export const ARXIV_READER_PAPER_HANDOFF_KEY = "arxiv_reader_paper_v1";
const VOCAB_STORAGE_KEY = "arxiv_reader_vocab_v1";
const FONT_SIZE_STORAGE_KEY = "arxiv_reader_font_size";
const FONT_SIZE_MIN = 12;
const FONT_SIZE_MAX = 26;
const FONT_SIZE_DEFAULT = 16;
const TRANSLATION_CACHE_LIMIT = 200;
const SELECTION_MAX_CHARS = 1500;

type TranslationResult = { translation: string; source: TransSource };

type PaperChatMessage = { id: string; role: "user" | "assistant"; content: string };

const PAPER_SUMMARY_PROMPT =
  "请用中文总结这篇论文：研究问题与动机、提出的方法、主要结果与结论、局限性（如有）。400-600 字，使用 markdown 小标题与要点列表。";

/** 论文总结缓存（每篇一份，切回论文时直接显示） */
function paperSummaryKey(paperId: string): string {
  return `arxiv_reader_summary_v1_${paperId.replace(/[^A-Za-z0-9.-]/g, "_")}`;
}

/**
 * 论文全文 HTML → 纯文本，供 AI 总结/问答当上下文。
 * 公式元素替换成其 LaTeX 源码（alttext），块级元素按行拼接。
 */
function htmlToPlainText(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc
      .querySelectorAll("script, style, annotation, annotation-xml, img, figure > svg")
      .forEach((el) => el.remove());
    doc.querySelectorAll("math").forEach((m) => {
      const alt = m.getAttribute("alttext");
      m.replaceWith(doc.createTextNode(alt ? ` ${alt} ` : " "));
    });
    const blocks = doc.body.querySelectorAll(
      "h1,h2,h3,h4,h5,h6,p,li,figcaption,blockquote,td,th",
    );
    const added = new Set<Element>();
    const parts: string[] = [];
    blocks.forEach((el) => {
      let anc: Element | null = el.parentElement;
      while (anc) {
        if (added.has(anc)) return;
        anc = anc.parentElement;
      }
      added.add(el);
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (text) parts.push(text);
    });
    return parts.join("\n");
  } catch {
    return "";
  }
}

/** 单词/1-3 个单词的短语才值得查词典；句子段落直接走 AI */
function isDictCandidate(text: string): boolean {
  const trimmed = text.trim();
  return (
    /^[A-Za-z][A-Za-z' -]{0,39}$/.test(trimmed) && trimmed.split(/\s+/).length <= 3
  );
}

/** ECDICT 离线词典（chat-proxy 零 AI 查询）；任何问题都返回 null，由 AI 链路兜底 */
async function lookupDictionary(text: string): Promise<TranslationResult | null> {
  try {
    const url = new URL(`${getChatProxyOrigin()}/api/arxiv-dict`);
    url.searchParams.set("word", text.trim().toLowerCase());
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      const data = (await res.json()) as {
        success?: boolean;
        found?: boolean;
        phonetic?: string;
        translation?: string;
      };
      if (res.ok && data.success && data.found && data.translation) {
        const lines = data.phonetic ? [`/${data.phonetic}/`] : [];
        lines.push(data.translation);
        return { translation: lines.join("\n"), source: "dict" };
      }
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  } catch {
    return null;
  }
}

type VocabItem = {
  text: string;
  translation: string;
  paperId: string;
  paperTitle: string;
  savedAt: number;
};

type TransSource = "dict" | "ai";

type TransCardState = {
  open: boolean;
  x: number;
  y: number;
  /** 向上弹出（选区贴近窗口底部时） */
  above: boolean;
  text: string;
  translation: string;
  loading: boolean;
  error: string;
  source: TransSource;
};

const CLOSED_CARD: TransCardState = {
  open: false,
  x: 0,
  y: 0,
  above: false,
  text: "",
  translation: "",
  loading: false,
  error: "",
  source: "ai",
};

function readFontSize(): number {
  try {
    const raw = Number(localStorage.getItem(FONT_SIZE_STORAGE_KEY));
    return raw >= FONT_SIZE_MIN && raw <= FONT_SIZE_MAX ? raw : FONT_SIZE_DEFAULT;
  } catch {
    return FONT_SIZE_DEFAULT;
  }
}

function readVocab(): VocabItem[] {
  try {
    const raw = localStorage.getItem(VOCAB_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is VocabItem =>
        Boolean(item) &&
        typeof (item as VocabItem).text === "string" &&
        typeof (item as VocabItem).translation === "string",
    );
  } catch {
    return [];
  }
}

function writeVocab(items: VocabItem[]): void {
  try {
    localStorage.setItem(VOCAB_STORAGE_KEY, JSON.stringify(items.slice(0, 300)));
  } catch {
    /* 写失败忽略 */
  }
}

/** 单词/短语按词典格式，句子段落直接翻译；交给 chat-proxy 的无 tools 单次补全 */
function buildTranslatePrompt(text: string): string {
  return [
    "你是一本严谨的英汉学术词典。用户在阅读 arXiv 论文时选中了下面的英文片段，请给出简体中文解释：",
    "- 若是单词或短语：第一行给音标（没把握就省略），随后按词性列出 2-4 个常用中文释义，最后一行以「语境义：」开头给出结合学术论文语境的解释。",
    "- 若是完整句子或段落：直接给出通顺、符合学术语感的中文翻译。",
    "只输出结果本身，不要重复原文，不要任何客套或说明。",
    "",
    "选中的英文：",
    text,
  ].join("\n");
}

/** 轻量翻译：chat-proxy 转发 SenseNova（OpenAI 兼容）小模型，快且不占用 DeepSeek 配额 */
async function senseNovaTranslate(text: string): Promise<string> {
  const url = new URL(`${getChatProxyOrigin()}/api/arxiv-translate`);
  url.searchParams.set("text", text);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const data = (await res.json()) as { success?: boolean; translation?: string; message?: string };
    if (res.ok && data.success && data.translation) {
      return data.translation;
    }
    throw new Error(data.message || `HTTP ${res.status}`);
  } finally {
    clearTimeout(timeoutId);
  }
}

/** 翻译入口：先走轻量模型，失败回退 DeepSeek 链路；两边都挂时把两个错误都带出来 */
async function requestTranslation(text: string): Promise<string> {
  let lightError = "";
  try {
    return await senseNovaTranslate(text);
  } catch (error) {
    lightError = error instanceof Error ? error.message : String(error);
  }
  try {
    const reply = await requestAssistantReply([], buildTranslatePrompt(text), {
      plainCompletion: true,
      noMemoryInject: true,
    });
    return reply.displayText.trim();
  } catch (error) {
    const deepseekError = error instanceof Error ? error.message : String(error);
    throw new Error(`${lightError}；DeepSeek 回退也失败：${deepseekError}`);
  }
}

/** 论文问答（携带全文上下文）：优先 chat-proxy 转发 SenseNova */
async function senseNovaAsk(
  context: string,
  question: string,
  history: PaperChatMessage[],
): Promise<string> {
  const url = new URL(`${getChatProxyOrigin()}/api/arxiv-ask`);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question,
        context,
        history: history.map((m) => ({ role: m.role, content: m.content })),
      }),
      signal: controller.signal,
    });
    const data = (await res.json()) as { success?: boolean; reply?: string; message?: string };
    if (res.ok && data.success && data.reply) {
      return data.reply;
    }
    throw new Error(data.message || `HTTP ${res.status}`);
  } finally {
    clearTimeout(timeoutId);
  }
}

/** DeepSeek 回退：把上下文和历史塞进单次补全 prompt */
function buildPaperAskPrompt(
  context: string,
  question: string,
  history: PaperChatMessage[],
): string {
  const lines = [
    "你是 arXiv 论文阅读助手，只依据下面的论文内容回答问题；内容里没有的要直说「论文中未提及」，不要编造。用简体中文回答，公式用 LaTeX 表示。",
    "",
    "【论文全文内容】",
    context,
  ];
  if (history.length) {
    lines.push(
      "",
      "【之前的对话】",
      history.map((m) => `${m.role === "user" ? "问" : "答"}：${m.content}`).join("\n"),
    );
  }
  lines.push("", `【问题】${question}`);
  return lines.join("\n");
}

async function askPaperAboutContent(
  context: string,
  question: string,
  history: PaperChatMessage[],
): Promise<string> {
  let askError = "";
  try {
    return await senseNovaAsk(context, question, history);
  } catch (error) {
    askError = error instanceof Error ? error.message : String(error);
  }
  try {
    const reply = await requestAssistantReply([], buildPaperAskPrompt(context, question, history), {
      plainCompletion: true,
      noMemoryInject: true,
    });
    return reply.displayText.trim();
  } catch (error) {
    const deepseekError = error instanceof Error ? error.message : String(error);
    throw new Error(`${askError}；DeepSeek 回退也失败：${deepseekError}`);
  }
}

/** 图片经 chat-proxy 转发，避免客户端直连 arxiv.org 超时 */
function proxiedArxivImageUrl(absoluteUrl: string): string {
  return `${getChatProxyOrigin()}/api/arxiv-image?url=${encodeURIComponent(absoluteUrl)}`;
}

/**
 * 解析 arXiv 返回的页面 HTML：取 LaTeXML 的 <article> 全文，
 * 删掉脚本/样式/MathML 冗余标注；图片改走代理、数据表格包一层横向滚动容器。
 */
function extractArticleHtml(rawHtml: string, baseUrl: string): string {
  try {
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    const root = doc.querySelector("article") ?? doc.querySelector("main") ?? doc.body;
    if (!root) return "";
    root
      .querySelectorAll(
        "script, style, link, meta, iframe, object, embed, form, button, input, textarea, noscript, annotation, annotation-xml",
      )
      .forEach((el) => el.remove());
    const base = baseUrl || "https://arxiv.org/";
    root.querySelectorAll("img").forEach((img) => {
      const src = img.getAttribute("src");
      if (!src) return;
      if (!/^(https?:|data:)/i.test(src)) {
        try {
          img.setAttribute("src", new URL(src, base).href);
        } catch {
          img.removeAttribute("src");
          return;
        }
      }
      const absolute = img.getAttribute("src") ?? "";
      if (/^https:\/\/(www\.)?arxiv\.org\//i.test(absolute)) {
        img.setAttribute("src", proxiedArxivImageUrl(absolute));
      }
      img.setAttribute("loading", "lazy");
      img.removeAttribute("srcset");
    });
    root.querySelectorAll("a").forEach((a) => {
      const href = a.getAttribute("href");
      if (href && !/^(https?:|mailto:|#|data:)/i.test(href)) {
        try {
          a.setAttribute("href", new URL(href, base).href);
        } catch {
          /* 保留原值 */
        }
      }
    });
    // 数据表格（非公式表）包一层横向滚动，避免宽表撑破版面
    root.querySelectorAll("table").forEach((table) => {
      if (table.classList.contains("ltx_equation") || table.closest(".arxiv-table-scroll")) return;
      const wrapper = doc.createElement("div");
      wrapper.className = "arxiv-table-scroll";
      if (table.parentNode) {
        table.parentNode.insertBefore(wrapper, table);
        wrapper.appendChild(table);
      }
    });
    return root.innerHTML;
  } catch {
    return "";
  }
}

export default function ArxivReaderPage() {
  const [paperMeta, setPaperMeta] = useState<ArxivPaperContent | null>(null);
  const [contentHtml, setContentHtml] = useState("");
  const [paperLoading, setPaperLoading] = useState(false);
  const [paperError, setPaperError] = useState("");
  const [idInput, setIdInput] = useState("");
  const [todayPapers, setTodayPapers] = useState<ArxivCadPaper[]>([]);
  const [todayLoading, setTodayLoading] = useState(false);
  const [todayError, setTodayError] = useState("");
  const [vocab, setVocab] = useState<VocabItem[]>([]);
  const [card, setCard] = useState<TransCardState>(CLOSED_CARD);
  const [fontSize, setFontSize] = useState(readFontSize);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  const [paperMessages, setPaperMessages] = useState<PaperChatMessage[]>([]);
  const [paperInput, setPaperInput] = useState("");
  const [paperWorking, setPaperWorking] = useState(false);
  const paperTextRef = useRef<{ id: string; text: string } | null>(null);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const translateSeqRef = useRef(0);
  const translationCacheRef = useRef(new Map<string, TranslationResult>());
  const loadPaperSeqRef = useRef(0);

  useEffect(() => {
    setVocab(readVocab());
  }, []);

  const loadTodayPapers = useCallback(async () => {
    setTodayLoading(true);
    setTodayError("");
    try {
      const result = await fetchTodayArxivCadPapers();
      setTodayPapers(result.papers);
      if (!result.success) setTodayError(result.message);
    } finally {
      setTodayLoading(false);
    }
  }, []);

  const loadPaper = useCallback(async (rawId: string) => {
    const paperId = extractArxivPaperId(rawId);
    if (!paperId) {
      setPaperError("请输入有效的 arXiv id 或链接（如 2401.12345 / https://arxiv.org/abs/...）");
      return;
    }
    const seq = ++loadPaperSeqRef.current;
    setPaperLoading(true);
    setPaperError("");
    setCard(CLOSED_CARD);
    try {
      const data = await fetchArxivPaperContent(paperId);
      if (seq !== loadPaperSeqRef.current) return;
      setPaperMeta(data);
      setContentHtml(data.success && data.kind === "fulltext" ? extractArticleHtml(data.html, data.finalUrl) : "");
      if (!data.success) setPaperError(data.message || "读取失败");
    } finally {
      if (seq === loadPaperSeqRef.current) setPaperLoading(false);
    }
  }, []);

  // 首次进入：先收昨日复盘递来的论文，再拉今日论文列表
  useEffect(() => {
    void loadTodayPapers();
    try {
      const raw = sessionStorage.getItem(ARXIV_READER_PAPER_HANDOFF_KEY);
      if (!raw) return;
      sessionStorage.removeItem(ARXIV_READER_PAPER_HANDOFF_KEY);
      const paper = JSON.parse(raw) as ArxivCadPaper;
      const id = extractArxivPaperId(paper.absUrl || paper.id);
      if (id) void loadPaper(id);
    } catch {
      /* 递来的数据坏了就当没有 */
    }
  }, [loadPaper, loadTodayPapers]);

  /** 选词卡片：单词先查本地词典（零 AI、毫秒级），查不到再走 SenseNova → DeepSeek */
  const translateText = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const cached = translationCacheRef.current.get(trimmed);
    if (cached) {
      setCard((prev) => ({
        ...prev,
        translation: cached.translation,
        source: cached.source,
        loading: false,
        error: "",
      }));
      return;
    }
    const seq = ++translateSeqRef.current;
    const wantDict = isDictCandidate(trimmed);
    setCard((prev) => ({
      ...prev,
      loading: true,
      translation: "",
      error: "",
      source: wantDict ? "dict" : "ai",
    }));
    const cacheResult = (result: TranslationResult) => {
      if (translationCacheRef.current.size >= TRANSLATION_CACHE_LIMIT) {
        const oldest = translationCacheRef.current.keys().next().value;
        if (oldest !== undefined) translationCacheRef.current.delete(oldest);
      }
      translationCacheRef.current.set(trimmed, result);
    };
    try {
      if (wantDict) {
        const dictHit = await lookupDictionary(trimmed);
        if (seq !== translateSeqRef.current) return;
        if (dictHit) {
          cacheResult(dictHit);
          setCard((prev) => ({
            ...prev,
            translation: dictHit.translation,
            source: "dict",
            loading: false,
            error: "",
          }));
          return;
        }
        // 词典没这个词，转 AI 链路
        setCard((prev) => ({ ...prev, loading: true, source: "ai" }));
      }
      const translation = await requestTranslation(trimmed);
      if (seq !== translateSeqRef.current) return;
      const result = { translation, source: "ai" as const };
      cacheResult(result);
      setCard((prev) => ({ ...prev, ...result, loading: false, error: "" }));
    } catch (error) {
      if (seq !== translateSeqRef.current) return;
      setCard((prev) => ({
        ...prev,
        loading: false,
        error: `翻译失败：${error instanceof Error ? error.message : String(error)}`,
      }));
    }
  }, []);

  /** 正文内有非空选区就弹翻译卡（鼠标拖选 / 触屏长按选词统一处理） */
  const showSelectionCard = useCallback(() => {
    const container = contentRef.current;
    const selection = window.getSelection();
    if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      setCard(CLOSED_CARD);
      return;
    }
    const text = selection.toString().replace(/\s+/g, " ").trim();
    const anchorInContent = container.contains(selection.anchorNode) && container.contains(selection.focusNode);
    if (!text || !anchorInContent) {
      setCard(CLOSED_CARD);
      return;
    }
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    const width = Math.min(420, window.innerWidth - 16);
    const x = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    const cached = translationCacheRef.current.get(text);
    setCard({
      open: true,
      x,
      y: spaceBelow > 280 ? rect.bottom + 8 : rect.top - 8,
      above: spaceBelow <= 280,
      text,
      translation: cached?.translation ?? "",
      loading: !cached,
      error: text.length > SELECTION_MAX_CHARS
        ? `选中内容过长（${text.length} 字符），请缩短后重试`
        : "",
      source: cached?.source ?? (isDictCandidate(text) ? "dict" : "ai"),
    });
    if (text.length <= SELECTION_MAX_CHARS) void translateText(text);
  }, [translateText]);

  // selectionchange 覆盖触摸长按选词（touch 上没有可靠的 mouseup）；停稳 400ms 再弹，避免拖选过程中闪烁
  useEffect(() => {
    let timer: number | undefined;
    const onSelectChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(showSelectionCard, 400);
    };
    document.addEventListener("selectionchange", onSelectChange);
    return () => {
      document.removeEventListener("selectionchange", onSelectChange);
      window.clearTimeout(timer);
    };
  }, [showSelectionCard]);

  // 点卡片/正文以外的地方收起卡片；Esc 也能关
  useEffect(() => {
    if (!card.open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (cardRef.current?.contains(event.target as Node)) return;
      setCard(CLOSED_CARD);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCard(CLOSED_CARD);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [card.open]);

  const toggleSaveVocab = useCallback(() => {
    if (!card.text || !card.translation) return;
    const existing = vocab.find((item) => item.text === card.text);
    if (existing) {
      const rest = vocab.filter((item) => item.text !== card.text);
      setVocab(rest);
      writeVocab(rest);
      return;
    }
    const next = [
      {
        text: card.text,
        translation: card.translation,
        paperId: paperMeta?.id ?? "",
        paperTitle: paperMeta?.title ?? "",
        savedAt: Date.now(),
      },
      ...vocab,
    ];
    setVocab(next);
    writeVocab(next);
  }, [card.text, card.translation, paperMeta, vocab]);

  const clearVocab = useCallback(() => {
    setVocab([]);
    writeVocab([]);
  }, []);

  const changeFontSize = useCallback((delta: number) => {
    setFontSize((prev) => {
      const next = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, prev + delta));
      try {
        localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(next));
      } catch {
        /* 写失败忽略 */
      }
      return next;
    });
  }, []);

  const savedForCard = useMemo(
    () => Boolean(card.text) && vocab.some((item) => item.text === card.text),
    [card.text, vocab],
  );

  /** 正文里的外链（参考文献等）交给系统浏览器打开 */
  const onContentClick = useCallback((event: React.MouseEvent) => {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href") ?? "";
    if (/^https?:/i.test(href)) {
      event.preventDefault();
      openUrlInDefaultBrowser(href);
    }
  }, []);

  const activePaper = paperMeta?.success ? paperMeta : null;
  const displayTitle = activePaper?.title || "";
  const contentStyle = { "--arxiv-reader-font-size": `${fontSize}px` } as React.CSSProperties;
  const activePaperId = activePaper?.id ?? "";

  /** 论文全文 → AI 上下文（同一篇只抽取一次）；仅摘要的论文用元数据 */
  const buildPaperContext = useCallback((): string => {
    if (!activePaper) return "";
    if (activePaper.kind === "fulltext" && contentHtml) {
      if (paperTextRef.current?.id === activePaper.id) return paperTextRef.current.text;
      const text = htmlToPlainText(contentHtml);
      const trimmed = text.length > 80_000 ? `${text.slice(0, 80_000)}\n（……全文过长已截断）` : text;
      paperTextRef.current = { id: activePaper.id, text: trimmed };
      return trimmed;
    }
    return [activePaper.title, activePaper.authors.join(", "), activePaper.published, activePaper.summary]
      .filter(Boolean)
      .join("\n");
  }, [activePaper, contentHtml]);

  // 切换论文：载入该篇缓存的总结，清空问答
  useEffect(() => {
    setPaperMessages([]);
    setSummaryError("");
    if (!activePaperId) {
      setSummary("");
      return;
    }
    try {
      setSummary(localStorage.getItem(paperSummaryKey(activePaperId)) ?? "");
    } catch {
      setSummary("");
    }
  }, [activePaperId]);

  const runPaperSummary = useCallback(async () => {
    if (!activePaper) return;
    setAssistantOpen(true);
    setSummaryLoading(true);
    setSummaryError("");
    try {
      const reply = await askPaperAboutContent(buildPaperContext(), PAPER_SUMMARY_PROMPT, []);
      setSummary(reply);
      try {
        localStorage.setItem(paperSummaryKey(activePaper.id), reply);
      } catch {
        /* 存不上就只在本次会话显示 */
      }
    } catch (error) {
      setSummaryError(`总结失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSummaryLoading(false);
    }
  }, [activePaper, buildPaperContext]);

  const sendPaperQuestion = useCallback(async () => {
    const input = paperInput.trim();
    if (!input || paperWorking || !activePaper) return;
    const history = paperMessages.slice(-6);
    setPaperMessages((prev) => [
      ...prev,
      { id: `ask-user-${Date.now()}`, role: "user", content: input },
    ]);
    setPaperInput("");
    setPaperWorking(true);
    try {
      const reply = await askPaperAboutContent(buildPaperContext(), input, history);
      setPaperMessages((prev) => [
        ...prev,
        { id: `ask-ai-${Date.now()}`, role: "assistant", content: reply },
      ]);
    } catch (error) {
      setPaperMessages((prev) => [
        ...prev,
        {
          id: `ask-err-${Date.now()}`,
          role: "assistant",
          content: `⚠ ${error instanceof Error ? error.message : String(error)}`,
        },
      ]);
    } finally {
      setPaperWorking(false);
    }
  }, [paperInput, paperWorking, paperMessages, activePaper, buildPaperContext]);

  return (
    <div className="arxiv-reader-shell">
      <aside className="arxiv-reader-side">
        <section className="arxiv-reader-side-block">
          <div className="arxiv-reader-side-head">
            <h3>今日论文</h3>
            <button type="button" onClick={() => void loadTodayPapers()} disabled={todayLoading}>
              {todayLoading ? "刷新中…" : "刷新"}
            </button>
          </div>
          {todayError ? <p className="toolbar-muted">{todayError}</p> : null}
          {todayPapers.length ? (
            <ul className="arxiv-reader-paper-list">
              {todayPapers.map((paper) => {
                const pid = extractArxivPaperId(paper.absUrl || paper.id);
                const active = activePaper?.id === pid;
                return (
                  <li key={paper.id}>
                    <button
                      type="button"
                      className={`arxiv-reader-paper-item${active ? " is-active" : ""}`}
                      onClick={() => void loadPaper(pid || paper.absUrl)}
                      title={paper.title}
                    >
                      <strong>{paper.title}</strong>
                      <span>{paper.categories.join(", ")}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : !todayLoading ? (
            <p className="toolbar-muted">暂无今日论文</p>
          ) : null}
        </section>

        <section className="arxiv-reader-side-block">
          <div className="arxiv-reader-side-head">
            <h3>生词本（{vocab.length}）</h3>
            {vocab.length ? (
              <button type="button" onClick={clearVocab} title="清空生词本">
                清空
              </button>
            ) : null}
          </div>
          {vocab.length ? (
            <ul className="arxiv-reader-vocab-list">
              {vocab.map((item) => (
                <li key={`${item.savedAt}-${item.text}`} title={item.translation}>
                  <strong>{item.text}</strong>
                  <span>{item.translation}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="toolbar-muted">阅读时选中单词翻译后，可点「收藏」存到这里。</p>
          )}
        </section>
      </aside>

      <main className="arxiv-reader-main">
        <header className="arxiv-reader-toolbar">
          <form
            className="arxiv-reader-id-form"
            onSubmit={(event) => {
              event.preventDefault();
              void loadPaper(idInput);
            }}
          >
            <input
              value={idInput}
              onChange={(event) => setIdInput(event.target.value)}
              placeholder="输入 arXiv id 或链接，如 2401.12345 / https://arxiv.org/abs/…"
            />
            <button type="submit" className="primary" disabled={paperLoading || !idInput.trim()}>
              {paperLoading ? "读取中…" : "读取"}
            </button>
          </form>
          <button
            type="button"
            className={assistantOpen ? "primary" : ""}
            title="AI 总结整篇论文，并针对论文细节提问"
            onClick={() => setAssistantOpen((v) => !v)}
          >
            论文助手
          </button>
          <div className="arxiv-reader-font">
            <button type="button" title="减小字号" onClick={() => changeFontSize(-1)}>
              A－
            </button>
            <button type="button" title="增大字号" onClick={() => changeFontSize(1)}>
              A＋
            </button>
          </div>
          {activePaper ? (
            <div className="arxiv-reader-paper-links">
              <span className={`arxiv-reader-kind-badge${activePaper.kind === "fulltext" ? "" : " is-abs"}`}>
                {activePaper.kind === "fulltext" ? "HTML 全文" : "仅摘要"}
              </span>
              <button type="button" onClick={() => openUrlInDefaultBrowser(activePaper.absUrl)}>
                arXiv 页面
              </button>
              <button type="button" onClick={() => openUrlInDefaultBrowser(activePaper.pdfUrl)}>
                PDF
              </button>
            </div>
          ) : null}
        </header>

        {paperError ? (
          <p className="toolbar-muted arxiv-reader-error">读取失败：{paperError}</p>
        ) : null}
        {paperLoading ? <p className="toolbar-muted">正在加载论文…</p> : null}

        {!paperLoading && !activePaper && !paperError ? (
          <div className="arxiv-reader-empty">
            <p>从左侧选择今日论文，或在上方输入 arXiv id 打开论文。</p>
            <p className="toolbar-muted">阅读时用鼠标选中单词或句子，会自动弹出中文翻译。</p>
          </div>
        ) : null}

        {activePaper && activePaper.kind === "abs" ? (
          <article className="arxiv-reader-abs" style={contentStyle}>
            <h2>{activePaper.title || displayTitle}</h2>
            <p className="arxiv-reader-authors">
              {activePaper.authors.join("、") || "作者信息未提供"}
            </p>
            <p className="toolbar-muted">
              {activePaper.categories.join(", ")} · {activePaper.published}
            </p>
            <div className="arxiv-reader-abstract">
              <h3>摘要</h3>
              <p>{activePaper.summary || "（无摘要）"}</p>
            </div>
            <p className="toolbar-muted">
              该论文暂无 arXiv 官方 HTML 全文，可点右上角「PDF」阅读原文。
            </p>
          </article>
        ) : null}

        {activePaper && activePaper.kind === "fulltext" && contentHtml ? (
          <article className="arxiv-reader-article" style={contentStyle}>
            <div
              ref={contentRef}
              className="arxiv-content"
              onClick={onContentClick}
              dangerouslySetInnerHTML={{ __html: contentHtml }}
            />
          </article>
        ) : null}
      </main>

      {assistantOpen ? (
        <aside className="arxiv-reader-assistant">
          <div className="arxiv-reader-assistant-head">
            <h3>论文助手</h3>
            <button
              type="button"
              className="primary"
              onClick={() => void runPaperSummary()}
              disabled={summaryLoading || paperWorking || !activePaper}
              title="AI 通读全文并生成中文总结"
            >
              {summaryLoading ? "总结中…" : "AI 总结"}
            </button>
            <button type="button" title="收起" onClick={() => setAssistantOpen(false)}>
              ✕
            </button>
          </div>
          {!activePaper ? (
            <p className="toolbar-muted">先打开一篇论文，再使用总结和问答。</p>
          ) : (
            <>
              <div className="arxiv-reader-assistant-summary">
                {summaryLoading ? (
                  <p className="toolbar-muted">AI 正在通读全文并生成总结，约需十几秒…</p>
                ) : summaryError ? (
                  <p className="toolbar-muted">{summaryError}</p>
                ) : summary ? (
                  <MarkdownContent markdown={summary} />
                ) : (
                  <p className="toolbar-muted">
                    点「AI 总结」生成本篇论文的中文总结；也可以在下方针对论文细节提问。
                  </p>
                )}
              </div>
              <div className="arxiv-reader-assistant-chat">
                <div className="arxiv-reader-assistant-messages">
                  {paperMessages.length ? (
                    paperMessages.map((message) => (
                      <div
                        key={message.id}
                        className={`arxiv-reader-assistant-message is-${message.role}`}
                      >
                        <span className="arxiv-reader-assistant-role">
                          {message.role === "user" ? "我" : "AI"}
                        </span>
                        {message.role === "assistant" ? (
                          <MarkdownContent markdown={message.content} />
                        ) : (
                          <span>{message.content}</span>
                        )}
                      </div>
                    ))
                  ) : (
                    <p className="toolbar-muted">
                      例如：「这篇论文的方法和之前的工作相比新在哪？」
                    </p>
                  )}
                  {paperWorking ? <p className="toolbar-muted">AI 思考中…</p> : null}
                </div>
                <form
                  className="arxiv-reader-assistant-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void sendPaperQuestion();
                  }}
                >
                  <input
                    value={paperInput}
                    onChange={(event) => setPaperInput(event.target.value)}
                    placeholder="针对论文细节提问…"
                    disabled={paperWorking}
                  />
                  <button type="submit" className="primary" disabled={paperWorking || !paperInput.trim()}>
                    {paperWorking ? "发送中…" : "发送"}
                  </button>
                </form>
              </div>
            </>
          )}
        </aside>
      ) : null}

      {card.open ? (
        <div
          ref={cardRef}
          className={`arxiv-trans-card${card.above ? " is-above" : ""}`}
          style={{ left: card.x, top: card.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="arxiv-trans-src" title={card.text}>
            {card.text}
          </div>
          <div className="arxiv-trans-result">
            {card.error ? (
              <span className="toolbar-muted">{card.error}</span>
            ) : card.loading ? (
              <span className="toolbar-muted">查询中…</span>
            ) : (
              <>
                <span className={`arxiv-trans-source is-${card.source}`}>
                  {card.source === "dict" ? "词典" : "AI"}
                </span>
                <span>{card.translation}</span>
              </>
            )}
          </div>
          <div className="arxiv-trans-actions">
            <button
              type="button"
              onClick={() => void translateText(card.text)}
              disabled={card.loading || Boolean(card.error)}
            >
              重新翻译
            </button>
            <button
              type="button"
              className={savedForCard ? "primary" : ""}
              onClick={toggleSaveVocab}
              disabled={!card.translation}
            >
              {savedForCard ? "取消收藏" : "收藏"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
