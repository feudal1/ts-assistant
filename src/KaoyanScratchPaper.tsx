import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { toPng, getFontEmbedCSS } from "html-to-image";
import MathText from "./MathText";
import KaoyanInkCanvas, { INK_COLOR, type InkDoc, type InkImage, type InkStroke } from "./KaoyanInkCanvas";
import { fetchChatApi, isCapacitorNative, nativeProbeTimeout, nativeServerReachable } from "./chatProxyUrl";
import {
  directAnnotateKaoyanPaper,
  directCheckKaoyanWork,
  directExplainKaoyanWork,
  hasDirectConfig,
} from "./kaoyanDirectGenerate";
import { resolveChoiceKey } from "./kaoyanChoice";
import {
  mapAnnotationsToPaper,
  normalizeAiAnnotations,
  sanitizeStoredPaperAnnotations,
  type AiPaperAnnotation,
  type InkImageMeta,
  type PaperAnnotation,
} from "./kaoyanPaperAnnotations";

export type DraftBlock = { id: string; text: string };

/** 改动不立即落盘：只记 pendingSave，后台每隔这么久统一落（本机+服务器一把）。
 *  写字热路径零 IO——之前每笔都重置防抖计时器+写 localStorage，写一笔卡一下。
 *  关草稿纸/离开页面前 pendingSave 会立即补存 */
const SAVE_FLUSH_MS = 10000;
/** 题目图片渲染字体的内嵌 CSS 只算一次（KaTeX 字体抓取较慢） */
let cachedFontCss: string | null = null;

function localKey(id: string): string {
  return `kaoyan-draft-${id}`;
}

/** 贴图（题图等，dataURL 几 MB）单独存这个键，不跟着每笔笔迹重写 */
function localImgKey(id: string): string {
  return `kaoyan-draft-img-${id}`;
}

/** AI 批改结果的 localStorage 留底键（服务器 reviews/ 目录的兜底） */
function reviewLocalKey(id: string): string {
  return `kaoyan-review-${id}`;
}

/** AI 红笔批注（已换算成纸面坐标）的 localStorage 兜底键 */
function annotationLocalKey(id: string): string {
  return `kaoyan-annotations-${id}`;
}

/** 「针对手写部分进一步讲解」的 localStorage 兜底键 */
function explainLocalKey(id: string): string {
  return `kaoyan-explain-${id}`;
}

/** 批改时间显示成「M-DD HH:mm」；解析失败返回空串 */
function formatReviewTime(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}-${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 从批改文本解析总分（满分 10）；解析不到返回 null */
export function reviewScoreOf(text: string): number | null {
  const m =
    /(?:总分|得分|评分)\D{0,8}(\d+(?:\.\d+)?)/.exec(text) ??
    /(\d+(?:\.\d+)?)\s*\/\s*10\b/.exec(text);
  return m ? Number(m[1]) : null;
}

/** 批改结论：correct=判对（含没满分）/ wrong=判错 / unknown=看不出。
 *  先剔「没有错误/无误」类否定再查错词；答案级判错（答案/结果本身错）优先于过程性失误；
 *  有明确判对词（答案正确/基本正确/做对了…）即算对，没满分也算；都没有才看总分兜底。 */
export function reviewVerdict(text: string, score: number | null): "correct" | "wrong" | "unknown" {
  if (!text) return "unknown";
  const stripped = text.replace(/没有错误|无错误|没错|无误|不算错|没有问题|无问题/g, "");
  const answerWrong =
    /答错|解错|最终答案[^，。；\n]{0,8}(错|不对|错误|有误)|(?:最终|最后)?答案[^，。；\n]{0,4}(错误|不正确|不对|错了|算错)|结果[^，。；\n]{0,4}(错误|不正确|不对|错了|算错)/.test(
      stripped,
    );
  if (answerWrong) return "wrong";
  if (/全对|完全正确|满分|均正确|都正确|答案正确|结果正确|做对了|答对|基本正确|思路正确|回答正确/.test(text)) {
    return "correct";
  }
  if (/错误|算错|失误|不对|不正确|错了|漏掉|漏写|漏题|遗漏|偏差|未完成|未写完|大错|全错/.test(stripped)) return "wrong";
  if (score != null) return score >= 10 ? "correct" : score <= 4 ? "wrong" : "unknown";
  return "unknown";
}

function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("贴图加载失败"));
    img.src = src;
  });
}

/** 服务器草稿单张贴图 src 上限 4MB，留余量按 3MB 判断要不要缩图 */
const PASTE_SRC_LIMIT = 3_000_000;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("读取剪贴板图片失败"));
    reader.readAsDataURL(file);
  });
}

/** 粘贴图入库：超过限制就降分辨率转 JPEG；宽度超过纸面则缩到纸宽，小图不放大 */
async function fitPastedImage(src: string, maxW: number): Promise<{ src: string; w: number; h: number }> {
  const img = await loadImageEl(src);
  let outSrc = src;
  if (outSrc.length > PASTE_SRC_LIMIT) {
    const natW = img.naturalWidth || 600;
    const natH = img.naturalHeight || 400;
    for (let side = 1600; side >= 600; side -= 400) {
      const scale = Math.min(1, side / Math.max(natW, natH));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(natW * scale));
      canvas.height = Math.max(1, Math.round(natH * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#fffdf6";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const jpg = canvas.toDataURL("image/jpeg", 0.85);
      outSrc = jpg;
      if (jpg.length <= PASTE_SRC_LIMIT) break;
    }
  }
  let w = img.naturalWidth || 600;
  let h = img.naturalHeight || 400;
  if (outSrc !== src) {
    try {
      const scaled = await loadImageEl(outSrc);
      w = scaled.naturalWidth || w;
      h = scaled.naturalHeight || h;
    } catch {
      // 缩图读不出来就按原比例摆
    }
  }
  if (maxW > 0 && w > maxW) {
    h = Math.round((h * maxW) / w);
    w = maxW;
  }
  return { src: outSrc, w: Math.max(12, w), h: Math.max(12, h) };
}

/** 手写笔迹 + 纸上贴图按内容裁剪渲染成一张 JPEG；opts.grid=true 时叠 0~100 百分比坐标网格
 *  （AI 在纸上写批注时用网格报位置），返回的 meta 是截图覆盖的纸面矩形（换算回纸面坐标用）。空白返回 null */
export async function inkDocToJpegWithMeta(
  doc: InkDoc,
  opts: { grid?: boolean } = {},
): Promise<{ dataUrl: string; meta: InkImageMeta } | null> {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of doc.strokes) {
    for (const [x, y] of s.pts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  for (const im of doc.images) {
    minX = Math.min(minX, im.x);
    minY = Math.min(minY, im.y);
    maxX = Math.max(maxX, im.x + im.w);
    maxY = Math.max(maxY, im.y + im.h);
  }
  if (!Number.isFinite(minX)) return null;
  const pad = 24;
  const w = maxX - minX + pad * 2;
  const h = maxY - minY + pad * 2;
  // 批改要看手写：纸面小就放大到约 2000px（原先只缩不放，748×245 的纸上 1.7px 细笔迹模型根本认不出）；
  // 压感细线再保底 2.6px，缩放后仍有足够粗细，不然模型只会瞎猜字。
  const MAX_SIDE = 2000;
  const scale = Math.min(3, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.translate(pad - minX, pad - minY);
  ctx.fillStyle = "#fffdf6";
  ctx.fillRect(minX - pad, minY - pad, w, h);
  for (const im of doc.images) {
    try {
      ctx.drawImage(await loadImageEl(im.src), im.x, im.y, im.w, im.h);
    } catch {
      // 单张贴图画不出来就跳过，不影响笔迹
    }
  }
  ctx.strokeStyle = INK_COLOR;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of doc.strokes) {
    if (s.pts.length < 2) continue;
    ctx.lineWidth = Math.max(s.w, 2.6);
    ctx.beginPath();
    ctx.moveTo(s.pts[0][0], s.pts[0][1]);
    for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
    ctx.stroke();
  }
  if (opts.grid) {
    // 网格按纸面坐标画：x0/y0 + w/h 与 meta 完全一致，模型报的百分比数可直接换算
    const x0 = minX - pad;
    const y0 = minY - pad;
    ctx.strokeStyle = "rgba(59,91,219,0.22)";
    ctx.lineWidth = 1.2 / scale;
    ctx.font = `${Math.max(4, 12 / scale)}px system-ui,sans-serif`;
    ctx.textBaseline = "top";
    for (let i = 0; i <= 10; i++) {
      const gx = x0 + (w * i) / 10;
      const gy = y0 + (h * i) / 10;
      ctx.beginPath();
      ctx.moveTo(gx, y0);
      ctx.lineTo(gx, y0 + h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x0, gy);
      ctx.lineTo(x0 + w, gy);
      ctx.stroke();
      if (i < 10) {
        ctx.fillStyle = "rgba(59,91,219,0.6)";
        ctx.fillText(String(i * 10), gx + 2 / scale, y0 + 2 / scale);
        ctx.fillText(String(i * 10), x0 + 2 / scale, gy + 2 / scale);
      }
    }
  }
  return {
    dataUrl: canvas.toDataURL("image/jpeg", 0.9),
    meta: { x: minX - pad, y: minY - pad, w, h },
  };
}

/** 手写笔迹 + 纸上贴图按内容裁剪渲染成一张 JPEG（发给 AI 批改用）；空白返回 null */
export async function inkDocToJpeg(doc: InkDoc): Promise<string | null> {
  const rendered = await inkDocToJpegWithMeta(doc);
  return rendered?.dataUrl ?? null;
}

function newBlockId(): string {
  return `b_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function sanitizeImages(raw: unknown): InkImage[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: InkImage[] = [];
  for (const img of list) {
    if (!img || typeof img !== "object") continue;
    const o = img as Record<string, unknown>;
    if (typeof o.src !== "string" || !/^data:image\//.test(o.src)) continue;
    const w = Number(o.w);
    const h = Number(o.h);
    if (!(w >= 10) || !(h >= 10)) continue;
    const id =
      typeof o.id === "string" && o.id
        ? o.id
        : `qimg_${Math.random().toString(36).slice(2, 8)}`;
    const item: InkImage = {
      id,
      src: o.src,
      x: Number(o.x) || 0,
      y: Number(o.y) || 0,
      w,
      h,
    };
    // qst_ 前缀写在 id 里，旧服务不认 kind 字段时重新打开也不会再贴一张
    if (o.kind === "question" || id.startsWith("qst_")) item.kind = "question";
    out.push(item);
    if (out.length >= 20) break;
  }
  return out;
}

function strokeTop(stroke: InkStroke): number {
  let min = Infinity;
  for (const p of stroke.pts) if (p[1] < min) min = p[1];
  return min;
}

/** 纸上还没有「当前题目」图时贴一张。旧版自动贴在 (24,16) 的图就地换成新截图。 */
function withQuestionImage(doc: InkDoc, shot: InkImage): InkDoc {
  if (doc.images.some((im) => im.kind === "question")) return doc;
  const marked: InkImage = { ...shot, kind: "question" };
  const autoIdx = doc.images.findIndex((im) => Math.abs(im.x - 24) < 4 && Math.abs(im.y - 16) < 4);
  if (autoIdx >= 0) {
    const prev = doc.images[autoIdx];
    const images = doc.images.slice();
    const placed: InkImage = { ...marked, x: prev.x, y: prev.y };
    images[autoIdx] = placed;
    const grow = placed.h - prev.h;
    if (grow <= 8) return { strokes: doc.strokes, images };
    const limit = prev.y + prev.h;
    return {
      strokes: doc.strokes.map((s) =>
        strokeTop(s) >= limit - 1 ? { ...s, pts: s.pts.map(([x, y]) => [x, y + grow]) } : s,
      ),
      images: images.map((im, i) => (i !== autoIdx && im.y >= limit - 1 ? { ...im, y: im.y + grow } : im)),
    };
  }
  const top = marked.y + marked.h + 16;
  let minY = Infinity;
  for (const s of doc.strokes) {
    const t = strokeTop(s);
    if (t < minY) minY = t;
  }
  for (const im of doc.images) if (im.y < minY) minY = im.y;
  const dy = Number.isFinite(minY) && minY < top ? top - minY : 0;
  return {
    strokes: dy
      ? doc.strokes.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [x, y + dy]) }))
      : doc.strokes,
    images: [marked, ...(dy ? doc.images.map((im) => ({ ...im, y: im.y + dy })) : doc.images)],
  };
}

/** 再贴一次：已有题目图就换掉画面，位置不动，方便重新复制。 */
function repasteQuestionImage(doc: InkDoc, shot: InkImage): InkDoc {
  const idx = doc.images.findIndex((im) => im.kind === "question");
  if (idx < 0) return withQuestionImage(doc, { ...shot, kind: "question" });
  const prev = doc.images[idx];
  const images = doc.images.slice();
  images[idx] = {
    ...shot,
    kind: "question",
    id: prev.id.startsWith("qst_") ? prev.id : shot.id,
    x: prev.x,
    y: prev.y,
  };
  return { strokes: doc.strokes, images };
}

/**
 * 考研习题的草稿纸：每道题一张（按题目 id 存服务器 my_data/kaoyan_quiz/drafts/，
 * localStorage 同步留底）。题目渲染成图片直接贴在纸上，与手写笔迹一起支持
 * 框选/移动/复制/放大缩小；另有文本块模式（LaTeX 预览、AI 批改）。
 * AI 批改结果也留底（服务器 my_data/kaoyan_quiz/reviews/ + localStorage），
 * 重开草稿纸自动找回上一次批改。
 * question 不传时是共用草稿纸（出题页没开题也能随手演算），没有题目贴图和 AI 批改。
 */
/** 「下一题」难度的简短标签（与出题页 KaoyanDifficulty 对应） */
const NEXT_DIFF_LABEL: Record<"easy" | "medium" | "hard", string> = {
  easy: "简单",
  medium: "中等",
  hard: "困难",
};

/** 选题面板用的题库条目（出题页 history 直接传入，多余字段结构化兼容） */
export type BankPickItem = {
  id: string;
  stem: string;
  date?: string;
  seq?: number;
  source?: string;
  difficulty?: string | null;
  generatedAt?: string;
};

export default function KaoyanScratchPaper({
  questionId,
  subject,
  question,
  onNextQuestion,
  onSkipQuestion,
  onGradedAllCorrect,
  onGradedWrong,
  difficulty,
  onDifficultyChange,
  pickerQuestions,
  onPickQuestion,
  onClose,
}: {
  questionId: string;
  subject: string;
  question?: {
    stem: string;
    /** 题目来源（导入题「每日两题 YYYY-MM-DD」会带，用于定位 B 站讲解视频分P） */
    origin?: string;
    choices?: { key: string; text: string }[] | null;
    answer: string;
    analysis: string;
  } | null;
  /** 点「下一题」：题库题跳到列表下一道、AI 出的题让 AI 出新题（草稿纸组件因题目 id 变化整体重挂） */
  onNextQuestion?: () => Promise<void>;
  /** 点「不会做」：当前题记入出题页的「不会做」清单，然后出下一题 */
  onSkipQuestion?: () => Promise<void>;
  /** AI 批改判「对」（含没满分）时回调（带总分，解析不到为 null），出题页记入「全对」清单 */
  onGradedAllCorrect?: (score: number | null) => void;
  /** AI 批改判「错」时回调，出题页自动记入「不会做」清单（不出下一题） */
  onGradedWrong?: () => void;
  /** 「下一题」难度（出题页状态）；传了才显示难度切换 */
  difficulty?: "easy" | "medium" | "hard";
  onDifficultyChange?: (d: "easy" | "medium" | "hard") => void;
  /** 「选题」面板的题库列表（出题页 history）；和 onPickQuestion 一起传才显示选题按钮 */
  pickerQuestions?: BankPickItem[];
  /** 选题面板点题回调：按 id 换当前题（题目 id 变化草稿纸整体重挂，当前草稿已自动保存） */
  onPickQuestion?: (id: string) => void;
  onClose: () => void;
}) {
  const hasQuestion = !!question;
  const [blocks, setBlocks] = useState<DraftBlock[]>([]);
  const [inkDoc, setInkDoc] = useState<InkDoc>({ strokes: [], images: [] });
  const [mode, setMode] = useState<"ink" | "text">("ink");
  const [saveState, setSaveState] = useState<"loading" | "saved" | "saving" | "error" | "local">("loading");
  const [previewOn, setPreviewOn] = useState(true);
  const [checking, setChecking] = useState(false);
  const [showAnswer, setShowAnswer] = useState(false);
  /** 选择题手点 A/B/C/D 的选项：点过就展开答案并就地判对错（纯本地，不调 AI） */
  const [pickedChoice, setPickedChoice] = useState<string | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [reviewModel, setReviewModel] = useState("");
  const [reviewAt, setReviewAt] = useState("");
  const [reviewError, setReviewError] = useState("");
  /** AI 红笔批注（纸面坐标）：批改完成后自动生成，画在草稿纸上 */
  const [annotations, setAnnotations] = useState<PaperAnnotation[]>([]);
  const [annotating, setAnnotating] = useState(false);
  const [annotateError, setAnnotateError] = useState("");
  const [showAnnotations, setShowAnnotations] = useState(true);
  /** 「针对手写部分进一步讲解」的结果（点批改卡里的按钮才会有） */
  const [explanation, setExplanation] = useState("");
  const [explainModel, setExplainModel] = useState("");
  const [explainAt, setExplainAt] = useState("");
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState("");
  const [imageWarn, setImageWarn] = useState("");
  /** 「下一题」生成中：换题前禁用按钮防连点 */
  const [nextBusy, setNextBusy] = useState(false);
  /** 「选题」面板开合与搜索词 */
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  /** 「每日两题」题的 B 站讲解视频直链（视频传完才有，没有 = 不显示按钮） */
  const [biliLink, setBiliLink] = useState<{ url: string; part?: string } | null>(null);
  /** 「AI 出教学视频」下发中/下发结果提示：Devin 出片窗口在桌面弹出，进度看窗口，本页不等 */
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoMsg, setVideoMsg] = useState("");
  /** 上次成功落盘（服务器）的三段引用；三段全没变 = 没脏，跳过 stringify 和 PUT。
   *  之前用整包字符串比较，每次补存都把几 MB 题图 dataURL stringify 一遍，切题时卡一下 */
  const lastSavedRefs = useRef<{ blocks: DraftBlock[]; strokes: InkStroke[]; images: InkImage[] } | null>(null);
  /** 等待后台落盘的最新内容（每笔改动覆盖，落盘间隔读到它）；已存过的补存是 no-op */
  const pendingSave = useRef<{ blocks: DraftBlock[]; doc: InkDoc } | null>(null);
  const renderRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** 滚动容器：粘贴图片要摆在当前视口中间 */
  const scrollRef = useRef<HTMLDivElement>(null);
  /** 手写工具条（笔/框选/橡皮…）的固定宿主行，收进顶栏区不随纸面滚走 */
  const inkToolbarHostRef = useRef<HTMLDivElement>(null);
  /** 题目图贴上后要落盘；在 setState 更新函数里置位，效果里真正保存 */
  const pendingPersist = useRef(false);
  const pastedOnce = useRef(false);
  const inkDocRef = useRef(inkDoc);
  inkDocRef.current = inkDoc;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  /** 批注 / 讲解请求序号：新一次批改或重复请求时作废在途结果，防旧响应盖掉新状态 */
  const annotateSeq = useRef(0);
  const explainSeq = useRef(0);
  /** 粘贴失败的顶栏提示，几秒后自己消失 */
  const [pasteHint, setPasteHint] = useState("");
  const pasteTimer = useRef<number | null>(null);

  // 题目截图：把题干+选项（含 KaTeX 公式）渲染成 PNG 贴进草稿纸
  const buildQuestionImage = useCallback(async (): Promise<InkImage | null> => {
    const node = renderRef.current;
    if (!node) return null;
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      if (cachedFontCss == null) {
        try {
          cachedFontCss = await getFontEmbedCSS(node);
        } catch {
          cachedFontCss = "";
        }
      }
      const rect = node.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return null;
      // 节点本身是透明的，截图时改回可见，避免贴出一张空白图
      const dataUrl = await toPng(node, {
        pixelRatio: 2,
        backgroundColor: "#fffdf6",
        fontEmbedCSS: cachedFontCss || undefined,
        style: {
          position: "static",
          left: "0",
          top: "0",
          opacity: "1",
          transform: "none",
        },
      });
      const paperW = contentRef.current?.clientWidth ?? 760;
      const w = Math.min(rect.width, Math.max(320, paperW - 48));
      const h = Math.round((rect.height / Math.max(rect.width, 1)) * w);
      if (w < 10 || h < 10) return null;
      return { id: `qst_${Date.now().toString(36)}`, src: dataUrl, x: 24, y: 16, w, h, kind: "question" };
    } catch (err) {
      console.warn("题目截图失败", err);
      return null;
    }
  }, []);

  // 「每日两题」题的 B 站讲解视频直链：origin 带「每日两题 YYYY-MM-DD」时按天查分P，
  // 视频传完才显示按钮；传完一般比出题晚几十分钟，没拿到 5 分钟后再探一次
  useEffect(() => {
    const m = /每日两题\s*(\d{4})-(\d{2})-(\d{2})/.exec(question?.origin || "");
    if (!m) {
      setBiliLink(null);
      return;
    }
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    let stop = false;
    let timer = 0;
    const pull = () => {
      void (async () => {
        try {
          const res = await fetchChatApi(`/api/daily-quiz/bili-link?date=${date}`, nativeProbeTimeout(10000));
          const data = (await res.json()) as { ok?: boolean; url?: string; part?: string };
          if (stop) return;
          if (data.ok && data.url) {
            setBiliLink({ url: data.url, part: data.part });
          } else {
            timer = window.setTimeout(pull, 5 * 60 * 1000);
          }
        } catch {
          if (!stop) timer = window.setTimeout(pull, 5 * 60 * 1000);
        }
      })();
    };
    pull();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [question?.origin]);

  // 初次加载：服务器优先，localStorage 兜底。题目图在读完草稿后另贴。
  useEffect(() => {
    let alive = true;
    void (async () => {
      let loaded: {
        blocks?: DraftBlock[];
        strokes?: InkStroke[];
        images?: unknown[];
        qImage?: unknown;
      } | null = null;
      try {
        const res = await fetchChatApi(`/api/kaoyan/draft?id=${encodeURIComponent(questionId)}`, nativeProbeTimeout(8000));
        const data = (await res.json()) as {
          ok?: boolean;
          draft?: {
            blocks?: DraftBlock[];
            strokes?: InkStroke[];
            images?: unknown[];
            qImage?: unknown;
          } | null;
        };
        if (res.ok && data.ok && data.draft) loaded = data.draft;
      } catch {
        // 服务器不可达时走本地兜底
      }
      if (!alive) return;
      if (!loaded || (!loaded.blocks?.length && !loaded.strokes?.length && !loaded.images?.length && !loaded.qImage)) {
        try {
          const raw = window.localStorage.getItem(localKey(questionId));
          const parsed = raw
            ? (JSON.parse(raw) as { blocks?: DraftBlock[]; strokes?: InkStroke[]; images?: unknown[]; qImage?: unknown })
            : null;
          // 贴图单独存 img 键（每笔不重复写）；旧版整包里的 images/qImage 兜底
          let imgs: unknown[] | null = null;
          const iraw = window.localStorage.getItem(localImgKey(questionId));
          if (iraw) {
            const iparsed: unknown = JSON.parse(iraw);
            if (Array.isArray(iparsed)) imgs = iparsed;
          }
          const images = imgs ?? parsed?.images ?? null;
          if (
            parsed &&
            (parsed.blocks?.length || parsed.strokes?.length || images?.length || parsed.qImage)
          ) {
            loaded = { ...parsed, images: images ?? undefined };
          }
        } catch {
          // 本地也没有就开新纸
        }
      }
      const initBlocks = loaded?.blocks?.length
        ? loaded.blocks
            .filter((b) => b && typeof b.text === "string")
            .map((b, i) => ({ id: String(b.id || `b${i}`), text: String(b.text ?? "") }))
        : [{ id: newBlockId(), text: "" }];
      if (initBlocks[initBlocks.length - 1].text.trim() !== "") {
        initBlocks.push({ id: newBlockId(), text: "" });
      }
      const initStrokes = (loaded?.strokes ?? [])
        .filter((s) => s && Array.isArray(s.pts))
        .map((s, i) => ({
          id: String(s.id || `s${i}`),
          w: Number(s.w) > 0 ? Number(s.w) : 2.5,
          pts: s.pts
            .filter((p) => Array.isArray(p) && Number.isFinite(Number(p?.[0])) && Number.isFinite(Number(p?.[1])))
            .map((p) => [Math.round(Number(p[0])), Math.round(Number(p[1]))]),
        }))
        .filter((s) => s.pts.length > 1);
      // 新字段 images 优先，旧字段 qImage 兼容
      let initImages = sanitizeImages(loaded?.images);
      if (!initImages.length && loaded?.qImage) {
        initImages = sanitizeImages([loaded.qImage]);
      }
      setBlocks(initBlocks);
      setInkDoc({ strokes: initStrokes, images: initImages });
      lastSavedRefs.current = {
        blocks: initBlocks,
        strokes: initStrokes,
        images: initImages,
      };
      localImagesSaved.current = initImages;
      setSaveState("saved");
      // localStorage img 键里可能是上次会话的旧题图，延迟两秒同步一次，别占挂载热路径
      window.setTimeout(() => {
        try {
          window.localStorage.setItem(localImgKey(questionId), JSON.stringify(initImages));
        } catch {
          // 同步失败就算了，下次改动还会写
        }
      }, 2000);
    })();
    return () => {
      alive = false;
    };
  }, [questionId]);

  // 重开草稿纸时找回上次的 AI 批改结果（含纸上红笔批注、进一步讲解）：服务器优先，localStorage 兜底
  useEffect(() => {
    let alive = true;
    void (async () => {
      let cached: {
        review?: string;
        model?: string;
        checkedAt?: string;
        annotations?: unknown;
        annotationMeta?: unknown;
        explanation?: string;
        explanationModel?: string;
        explanationAt?: string;
      } | null = null;
      try {
        const res = await fetchChatApi(`/api/kaoyan/review?id=${encodeURIComponent(questionId)}`, nativeProbeTimeout(8000));
        const data = (await res.json()) as {
          ok?: boolean;
          review?: string | null;
          model?: string;
          checkedAt?: string;
          annotations?: unknown;
          annotationMeta?: unknown;
          explanation?: string;
          explanationModel?: string;
          explanationAt?: string;
        };
        if (res.ok && data.ok && data.review) {
          cached = {
            review: data.review,
            model: data.model,
            checkedAt: data.checkedAt,
            annotations: data.annotations,
            annotationMeta: data.annotationMeta,
            explanation: data.explanation,
            explanationModel: data.explanationModel,
            explanationAt: data.explanationAt,
          };
        }
      } catch {
        // 服务器不可达时走本地兜底
      }
      if (!alive) return;
      if (!cached?.review) {
        try {
          const raw = window.localStorage.getItem(reviewLocalKey(questionId));
          const parsed = raw
            ? (JSON.parse(raw) as { review?: string; model?: string; checkedAt?: string })
            : null;
          if (parsed?.review) cached = parsed;
        } catch {
          // 本地也没有就算了
        }
      }
      if (!alive) return;
      // 纸面批注：服务器存的是 0~100 百分比 + 截图 meta，重开时按 meta 重新换算；本地兜底存纸面坐标
      let restored: PaperAnnotation[] = [];
      const serverMeta = cached?.annotationMeta as Partial<InkImageMeta> | null | undefined;
      if (
        serverMeta &&
        Number.isFinite(Number(serverMeta.w)) &&
        Number(serverMeta.w) > 0 &&
        Number.isFinite(Number(serverMeta.h)) &&
        Number(serverMeta.h) > 0
      ) {
        const meta: InkImageMeta = {
          x: Number(serverMeta.x) || 0,
          y: Number(serverMeta.y) || 0,
          w: Number(serverMeta.w),
          h: Number(serverMeta.h),
        };
        restored = mapAnnotationsToPaper(normalizeAiAnnotations(cached?.annotations), meta);
      }
      if (!restored.length) {
        try {
          const raw = window.localStorage.getItem(annotationLocalKey(questionId));
          if (raw) restored = sanitizeStoredPaperAnnotations(JSON.parse(raw));
        } catch {
          // 本地批注损坏就忽略
        }
      }
      setAnnotations(restored);
      let expText = String(cached?.explanation || "");
      let expModel = String(cached?.explanationModel || "");
      let expAt = String(cached?.explanationAt || "");
      if (!expText) {
        try {
          const raw = window.localStorage.getItem(explainLocalKey(questionId));
          const parsed = raw
            ? (JSON.parse(raw) as { explanation?: string; model?: string; at?: string })
            : null;
          if (parsed?.explanation) {
            expText = parsed.explanation;
            expModel = String(parsed.model || "");
            expAt = String(parsed.at || "");
          }
        } catch {
          // 本地讲解损坏就忽略
        }
      }
      if (expText) {
        setExplanation(expText);
        setExplainModel(expModel);
        setExplainAt(expAt);
      }
      if (cached?.review) {
        setReview(cached.review);
        setReviewModel(String(cached.model || ""));
        setReviewAt(String(cached.checkedAt || ""));
      }
    })();
    return () => {
      alive = false;
    };
  }, [questionId]);

  // Esc 关草稿纸
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /** 已写进 img 键的 images 引用：引用没变说明贴图没动过，不重复 stringify */
  const localImagesSaved = useRef<InkImage[] | null>(null);
  /** 本机留底拆两份写：笔迹/文本每笔写（量小）；images 单独存 img 键，引用没变就跳过。
   *  withImages=false 时不动 img 键——贴图 dataURL 几 MB， stringify+同步写放防抖/卸载
   *  这些冷路径里做，不占每笔的热路径 */
  const stashLocal = useCallback(
    (nextBlocks: DraftBlock[], nextDoc: InkDoc, withImages = false) => {
      try {
        window.localStorage.setItem(
          localKey(questionId),
          JSON.stringify({ blocks: nextBlocks, strokes: nextDoc.strokes }),
        );
        if (withImages && localImagesSaved.current !== nextDoc.images) {
          window.localStorage.setItem(localImgKey(questionId), JSON.stringify(nextDoc.images));
          localImagesSaved.current = nextDoc.images;
        }
      } catch {
        // 写不进去还有防抖里的 persistNow 兜底
      }
    },
    [questionId],
  );

  const persistNow = useCallback(
    async (nextBlocks: DraftBlock[], nextDoc: InkDoc) => {
      const prev = lastSavedRefs.current;
      const clearPending = () => {
        const p = pendingSave.current;
        if (p && p.blocks === nextBlocks && p.doc === nextDoc) pendingSave.current = null;
      };
      if (
        prev &&
        prev.blocks === nextBlocks &&
        prev.strokes === nextDoc.strokes &&
        prev.images === nextDoc.images
      ) {
        clearPending();
        setSaveState("saved");
        return;
      }
      setSaveState("saving");
      try {
        stashLocal(nextBlocks, nextDoc, true);
        const res = await fetchChatApi("/api/kaoyan/draft", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: questionId,
            subject,
            blocks: nextBlocks,
            strokes: nextDoc.strokes,
            images: nextDoc.images,
          }),
          ...nativeProbeTimeout(8000),
        });
        const data = (await res.json()) as { ok?: boolean; message?: string };
        if (!res.ok || !data.ok) throw new Error(data.message || "保存失败");
        lastSavedRefs.current = {
          blocks: nextBlocks,
          strokes: nextDoc.strokes,
          images: nextDoc.images,
        };
        clearPending();
        setSaveState("saved");
      } catch {
        // App 里同步不上不算失败：localStorage 已留底，标「已存本机」而不是吓人的报错
        setSaveState(isCapacitorNative() ? "local" : "error");
      }
    },
    [questionId, subject, stashLocal],
  );

  /** 每笔改动只记 pendingSave，写字路径不碰任何 IO/计时器/setState。
   *  「保存中」标签由 persistNow 真正落盘时翻，写字时不再每笔跳一下 */
  const scheduleSave = useCallback((nextBlocks: DraftBlock[], nextDoc: InkDoc) => {
    pendingSave.current = { blocks: nextBlocks, doc: nextDoc };
  }, []);

  // 后台固定间隔落盘（本机 img 键 + 服务器一把）；persistNow 引用判脏，没改就是空转
  useEffect(() => {
    const t = window.setInterval(() => {
      const p = pendingSave.current;
      if (p) void persistNow(p.blocks, p.doc);
    }, SAVE_FLUSH_MS);
    return () => window.clearInterval(t);
  }, [persistNow]);

  // 关草稿纸前把等待中的内容立即存掉，别丢最后一笔
  useEffect(
    () => () => {
      const p = pendingSave.current;
      if (p) void persistNow(p.blocks, p.doc);
    },
    [persistNow],
  );

  // 直接关标签页/刷新时至少把 localStorage 底稿同步写上
  useEffect(() => {
    const onBeforeUnload = () => {
      const p = pendingSave.current;
      if (!p) return;
      stashLocal(p.blocks, p.doc, true);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [stashLocal]);

  function flashPaste(text: string) {
    setPasteHint(text);
    if (pasteTimer.current != null) window.clearTimeout(pasteTimer.current);
    pasteTimer.current = window.setTimeout(() => setPasteHint(""), 3200);
  }

  // 卸载时清掉提示计时器和等待中的防抖保存
  useEffect(
    () => () => {
      if (pasteTimer.current != null) window.clearTimeout(pasteTimer.current);
    },
    [],
  );

  /** 粘贴的图摆在当前视口中间，撞上已有贴图就往下挪；文本模式下没有画布，贴在已有内容末尾 */
  function placePastedImage(w: number, h: number): [number, number] {
    const doc = inkDocRef.current;
    const svg = contentRef.current?.querySelector("svg");
    const view = scrollRef.current;
    if (svg && view) {
      const sr = svg.getBoundingClientRect();
      const vr = view.getBoundingClientRect();
      let x = Math.round(Math.max(8, vr.left + vr.width / 2 - sr.left - w / 2));
      let y = Math.round(Math.max(8, vr.top + vr.height / 2 - sr.top - h / 2));
      for (let i = 0; i < 24; i++) {
        const hit = doc.images.some(
          (im) => x < im.x + im.w && x + w > im.x && y < im.y + im.h && y + h > im.y,
        );
        if (!hit) break;
        y += 32;
      }
      return [x, y];
    }
    let bottom = 0;
    for (const im of doc.images) bottom = Math.max(bottom, im.y + im.h);
    for (const s of doc.strokes) for (const [, py] of s.pts) bottom = Math.max(bottom, py);
    return [24, bottom ? bottom + 24 : 24];
  }

  // Ctrl+V 把剪贴板图片贴到纸面（手写/文本模式都行）；输入框里粘的是文字时不拦
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      let file: File | null = null;
      let hasText = false;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!file && it.kind === "file" && it.type.startsWith("image/")) file = it.getAsFile();
        if (it.kind === "string" && it.type === "text/plain") hasText = true;
      }
      if (!file) return;
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable);
      if (typing && hasText) return;
      e.preventDefault();
      void (async () => {
        try {
          const raw = await readFileAsDataUrl(file as File);
          const paperW = (contentRef.current?.clientWidth ?? 760) - 48;
          const fitted = await fitPastedImage(raw, paperW);
          const [x, y] = placePastedImage(fitted.w, fitted.h);
          const im: InkImage = {
            id: `pimg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
            src: fitted.src,
            x,
            y,
            w: fitted.w,
            h: fitted.h,
          };
          const nextDoc: InkDoc = {
            strokes: inkDocRef.current.strokes,
            images: [...inkDocRef.current.images, im],
          };
          inkDocRef.current = nextDoc;
          setInkDoc(nextDoc);
          if (modeRef.current !== "ink") setMode("ink"); // 刚贴的图要能立刻看见
          scheduleSave(blocksRef.current, nextDoc);
        } catch (err) {
          flashPaste(err instanceof Error ? err.message : "粘贴图片失败");
        }
      })();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [scheduleSave]);

  // 打开草稿纸就带上当前题目的图，方便框选后复制、放大。删掉后本次不再自动贴回。
  useEffect(() => {
    if (!hasQuestion || saveState !== "saved" || pastedOnce.current) return;
    if (inkDocRef.current.images.some((im) => im.kind === "question")) {
      pastedOnce.current = true;
      return;
    }
    let cancelled = false;
    void (async () => {
      const shot = await buildQuestionImage();
      if (cancelled) return;
      if (!shot) {
        setImageWarn("题目图片没能贴上，点「重新贴入题目」再试一次");
        return;
      }
      setImageWarn("");
      setInkDoc((prev) => {
        const next = withQuestionImage(prev, shot);
        if (next === prev) {
          if (next.images.some((im) => im.kind === "question")) pastedOnce.current = true;
          return prev;
        }
        pastedOnce.current = true;
        pendingPersist.current = true;
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [hasQuestion, saveState, buildQuestionImage]);

  useEffect(() => {
    if (!pendingPersist.current) return;
    pendingPersist.current = false;
    scheduleSave(blocks, inkDoc);
  }, [inkDoc, blocks, scheduleSave]);

  async function repasteQuestion() {
    setImageWarn("");
    const shot = await buildQuestionImage();
    if (!shot) {
      setImageWarn("题目图片没能贴上，稍后再试");
      return;
    }
    setInkDoc((prev) => {
      const next = repasteQuestionImage(prev, shot);
      if (next === prev) return prev;
      pendingPersist.current = true;
      return next;
    });
  }

  function updateBlock(id: string, text: string) {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx < 0) return;
    let next = blocks.map((b) => (b.id === id ? { ...b, text } : b));
    // 最后一块写了字就自动在下面补一块空块：草稿纸无限往下续
    if (next[next.length - 1].text.trim() !== "") {
      next = [...next, { id: newBlockId(), text: "" }];
    }
    setBlocks(next);
    scheduleSave(next, inkDoc);
  }

  function deleteBlock(id: string) {
    let next = blocks.filter((b) => b.id !== id);
    if (!next.length) next = [{ id: newBlockId(), text: "" }];
    setBlocks(next);
    scheduleSave(next, inkDoc);
  }

  function appendBlock() {
    const next = [...blocks, { id: newBlockId(), text: "" }];
    setBlocks(next);
    scheduleSave(next, inkDoc);
  }

  function handleInkChange(next: InkDoc) {
    setInkDoc(next);
    scheduleSave(blocks, next);
  }

  async function checkWork(blank = false) {
    if (!question || checking) return;
    const draft = blank
      ? ""
      : blocks
          .filter((b) => b.text.trim())
          .map((b) => b.text.trim())
          .join("\n\n");
    if (!blank && !draft && !inkDoc.strokes.length) {
      setReview(null);
      setReviewError("草稿是空的，打几个字或手写一点再让 AI 检查吧。");
      return;
    }
    setChecking(true);
    setReview(null);
    setReviewAt("");
    setReviewError("");
    // 作废在途的批注 / 讲解请求，避免旧响应回写到这次新批改上
    annotateSeq.current += 1;
    explainSeq.current += 1;
    setAnnotating(false);
    setExplaining(false);
    setAnnotations([]);
    setAnnotateError("");
    setExplanation("");
    setExplainModel("");
    setExplainAt("");
    setExplainError("");
    try {
      window.localStorage.removeItem(annotationLocalKey(questionId));
      window.localStorage.removeItem(explainLocalKey(questionId));
    } catch {
      // 清不掉旧留底也不影响本次批改
    }
    // 直连失败原因先记下：电脑接口也失败时两段错误一起报，方便定位
    let directErr = "";
    try {
      // 手写笔迹截图成一张图发给视觉模型；同时有文本块就两者都发（交白卷不发草稿内容）
      const draftImage = !blank && inkDoc.strokes.length ? await inkDocToJpeg(inkDoc) : null;
      if (!blank && !draft && !draftImage) throw new Error("手写截图生成失败，稍后再试");
      const checkedAt = new Date().toISOString();
      let reviewText = "";
      let reviewModelName = "";
      // APK 直连批改：手动配置的 OpenAI 兼容 API（模型需能看图），失败回落电脑接口
      if (isCapacitorNative() && hasDirectConfig()) {
        try {
          const dr = await directCheckKaoyanWork({
            subject,
            stem: question.stem,
            answer: question.answer,
            analysis: question.analysis,
            draft,
            draftImage,
            blank,
          });
          reviewText = dr.review;
          reviewModelName = dr.model;
        } catch (e) {
          directErr = e instanceof Error ? e.message : String(e);
        }
      }
      if (!reviewText) {
        // 走电脑接口前先探活：App 内电脑完全没开时快速失败，不让批改干等超时
        if (isCapacitorNative() && !(await nativeServerReachable(4000))) {
          throw new Error("连不上电脑接口，且直连批改未配置/失败——点「API设置」填地址/Key/模型（需视觉模型）");
        }
        const res = await fetchChatApi("/api/kaoyan/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: questionId,
            subject,
            stem: question.stem,
            answer: question.answer,
            analysis: question.analysis,
            draft,
            ...(draftImage ? { draftImage } : {}),
            ...(blank ? { blank: true } : {}),
          }),
          ...nativeProbeTimeout(90000),
        });
        const data = (await res.json()) as { ok?: boolean; message?: string; review?: string; model?: string };
        if (!res.ok || !data.ok || !data.review) {
          throw new Error(data.message || "批改失败");
        }
        reviewText = data.review;
        reviewModelName = data.model || "";
      }
      setReview(reviewText);
      setReviewModel(reviewModelName);
      setReviewAt(checkedAt);
      // 批改结论回传出题页：判对记「全对」组、判错自动记「不会做」组（只在新批改时触发，缓存回放不重复记）
      const freshScore = reviewScoreOf(reviewText);
      const verdict = reviewVerdict(reviewText, freshScore);
      if (verdict === "correct") onGradedAllCorrect?.(freshScore);
      else if (verdict === "wrong") onGradedWrong?.();
      // 批改结果本地留底（服务器 reviews/ 目录之外的 localStorage 兜底），重开草稿纸还能看到
      try {
        window.localStorage.setItem(
          reviewLocalKey(questionId),
          JSON.stringify({ review: reviewText, model: reviewModelName, checkedAt }),
        );
      } catch {
        // 存不进去就算了
      }
      // 批改结果同步给听歌房，触发 AI 监督官点评（失败静默，不影响批改）
      void fetch("/api/music-room/quiz-event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject,
          stem: question.stem,
          review: reviewText,
          model: reviewModelName,
        }),
      }).catch(() => {});
      // 批改完自动用红笔把手写草稿标一遍（只有纸上有手写笔迹才需要）
      if (!blank && inkDocRef.current.strokes.length) {
        void annotatePaper(reviewText);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setReviewError(directErr ? `直连批改失败：${directErr}；电脑接口：${msg}` : msg);
    } finally {
      setChecking(false);
    }
  }

  /** 让 AI 用红笔在草稿纸上写批注（圈 / 叉 / 勾 / 箭线 / 红字）：批改完自动调用，也可在批改卡里重试 */
  async function annotatePaper(reviewTextArg?: string) {
    const rv = String(reviewTextArg ?? review ?? "").trim();
    if (!question || annotating || !rv) return;
    if (!inkDocRef.current.strokes.length) {
      setAnnotateError("纸面上还没有手写笔迹，AI 没法在上面写批注");
      return;
    }
    const seq = ++annotateSeq.current;
    setAnnotating(true);
    setAnnotateError("");
    let directErr = "";
    try {
      // 带坐标网格的截图：AI 按 0~100 百分比报位置，再按 meta 换算回纸面
      const rendered = await inkDocToJpegWithMeta(inkDocRef.current, { grid: true });
      if (!rendered) throw new Error("手写截图生成失败，稍后再试");
      const draft = blocksRef.current
        .filter((b) => b.text.trim())
        .map((b) => b.text.trim())
        .join("\n\n");
      let result: { annotations: AiPaperAnnotation[]; model?: string } | null = null;
      // APK 直连：手动配置的 OpenAI 兼容视觉 API，失败回落电脑接口
      if (isCapacitorNative() && hasDirectConfig()) {
        try {
          const dr = await directAnnotateKaoyanPaper({
            subject,
            stem: question.stem,
            answer: question.answer,
            analysis: question.analysis,
            draft,
            draftImage: rendered.dataUrl,
            review: rv,
          });
          result = { annotations: dr.annotations, model: dr.model };
        } catch (e) {
          directErr = e instanceof Error ? e.message : String(e);
        }
      }
      if (!result) {
        if (isCapacitorNative() && !(await nativeServerReachable(4000))) {
          throw new Error("连不上电脑接口，且直连批注未配置/失败——点「API设置」填地址/Key/模型（需视觉模型）");
        }
        const res = await fetchChatApi("/api/kaoyan/annotate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: questionId,
            subject,
            stem: question.stem,
            answer: question.answer,
            analysis: question.analysis,
            draft,
            draftImage: rendered.dataUrl,
            draftMeta: rendered.meta,
            review: rv,
          }),
          ...nativeProbeTimeout(90000),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          message?: string;
          annotations?: unknown;
          model?: string;
        };
        if (!res.ok || !data.ok) throw new Error(data.message || "纸上批注失败");
        result = { annotations: normalizeAiAnnotations(data.annotations), model: data.model };
      }
      const mapped = mapAnnotationsToPaper(result.annotations, rendered.meta);
      if (seq !== annotateSeq.current) return;
      setAnnotations(mapped);
      try {
        window.localStorage.setItem(annotationLocalKey(questionId), JSON.stringify(mapped));
      } catch {
        // 存不进去就算了
      }
      if (!mapped.length) {
        setAnnotateError("AI 没有找到可以标在纸上的位置，上面的文字批改仍可参考");
      }
    } catch (e) {
      if (seq !== annotateSeq.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setAnnotateError(directErr ? `直连批注失败：${directErr}；${msg}` : msg);
    } finally {
      if (seq === annotateSeq.current) setAnnotating(false);
    }
  }

  /** 「针对手写部分进一步讲解」：把手写截图、批改意见和纸上批注再交给 AI 细讲每一步 */
  async function explainWork() {
    if (!question || explaining) return;
    const rv = String(review || "").trim();
    if (!rv) {
      setExplainError("先让 AI 批改一次，再针对手写部分进一步讲解");
      return;
    }
    const seq = ++explainSeq.current;
    setExplaining(true);
    setExplainError("");
    let directErr = "";
    try {
      const draft = blocksRef.current
        .filter((b) => b.text.trim())
        .map((b) => b.text.trim())
        .join("\n\n");
      let draftImage: string | null = null;
      if (inkDocRef.current.strokes.length) {
        try {
          draftImage = await inkDocToJpeg(inkDocRef.current);
        } catch {
          // 截图失败就只发文字
        }
      }
      const at = new Date().toISOString();
      let text = "";
      let model = "";
      if (isCapacitorNative() && hasDirectConfig()) {
        try {
          const dr = await directExplainKaoyanWork({
            subject,
            stem: question.stem,
            answer: question.answer,
            analysis: question.analysis,
            draft,
            draftImage,
            review: rv,
            annotations,
          });
          text = dr.explanation;
          model = dr.model;
        } catch (e) {
          directErr = e instanceof Error ? e.message : String(e);
        }
      }
      if (!text) {
        if (isCapacitorNative() && !(await nativeServerReachable(4000))) {
          throw new Error("连不上电脑接口，且直连讲解未配置/失败——点「API设置」填地址/Key/模型（需视觉模型）");
        }
        const res = await fetchChatApi("/api/kaoyan/explain", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: questionId,
            subject,
            stem: question.stem,
            answer: question.answer,
            analysis: question.analysis,
            draft,
            ...(draftImage ? { draftImage } : {}),
            review: rv,
            annotations,
          }),
          ...nativeProbeTimeout(90000),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          message?: string;
          explanation?: string;
          model?: string;
        };
        if (!res.ok || !data.ok || !data.explanation) {
          throw new Error(data.message || "进一步讲解失败");
        }
        text = data.explanation;
        model = data.model || "";
      }
      if (seq !== explainSeq.current) return;
      setExplanation(text);
      setExplainModel(model);
      setExplainAt(at);
      try {
        window.localStorage.setItem(
          explainLocalKey(questionId),
          JSON.stringify({ explanation: text, model, at }),
        );
      } catch {
        // 存不进去就算了
      }
    } catch (e) {
      if (seq !== explainSeq.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setExplainError(directErr ? `直连讲解失败：${directErr}；${msg}` : msg);
    } finally {
      if (seq === explainSeq.current) setExplaining(false);
    }
  }

  /** 清除纸上的 AI 红笔批注（本地 + 批改缓存），批改正文保留 */
  function clearAnnotations() {
    annotateSeq.current += 1;
    setAnnotating(false);
    setAnnotateError("");
    setAnnotations([]);
    try {
      window.localStorage.removeItem(annotationLocalKey(questionId));
    } catch {
      // 清不掉本地留底也不影响页面先清掉
    }
    void fetchChatApi("/api/kaoyan/annotate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clear: true, id: questionId }),
      ...nativeProbeTimeout(8000),
    }).catch(() => {});
  }

  /** 把当前题面交给 Devin 出片窗口（有头，phil_video 管线，约半小时）；本页只下发不等结果 */
  async function requestTeachVideo() {
    if (!question || videoBusy) return;
    setVideoBusy(true);
    setVideoMsg("");
    try {
      const res = await fetch("/api/kaoyan/teach-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: questionId,
          subject,
          stem: question.stem,
          choices: question.choices ?? null,
          answer: question.answer,
          analysis: question.analysis,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string };
      if (!res.ok || !data.ok) throw new Error(data.message || "视频任务下发失败");
      setVideoMsg("出片窗口已在桌面打开，进度直接看那个窗口（约半小时）；成片会落在 python-tools\\phil_video 的新课目录里");
    } catch (e) {
      setVideoMsg(`视频任务下发失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setVideoBusy(false);
    }
  }

  /** 批改判有错（总分 <10）或批改请求失败时，「AI 批改」标题显示红色 */
  const reviewScore = review ? reviewScoreOf(review) : null;
  const reviewHasError = Boolean(reviewError) || (reviewScore != null && reviewScore < 10);

  /** 选题面板：按搜索词过滤题干摘要，一次最多渲染 100 条防大题库卡顿 */
  const pickerList = (() => {
    const all = pickerQuestions ?? [];
    const q = pickerQuery.trim().toLowerCase();
    const filtered = q
      ? all.filter((h) => cleanStemSnippet(h.stem).toLowerCase().includes(q))
      : all;
    return { total: filtered.length, items: filtered.slice(0, 100) };
  })();

  const saveLabel =
    saveState === "loading"
      ? "读取中…"
      : saveState === "saving"
        ? "保存中…"
        : saveState === "error"
          ? "保存失败（本地已留底）"
          : saveState === "local"
            ? "已存本机（未连上电脑）"
            : "已自动保存";

  const choiceList = (question?.choices ?? []).filter((c) => c && c.key && String(c.text ?? "").trim());
  const correctChoice = resolveChoiceKey(question?.answer ?? "", question?.choices);
  const pickChoice = (key: string) => {
    setPickedChoice(key.toUpperCase());
    setShowAnswer(true);
  };

  return (
    <div style={overlayStyle}>
      <div style={headerStyle}>
        <span style={{ fontWeight: 650, fontSize: "0.95rem", color: "#3c4658" }}>
          草稿纸{hasQuestion ? "" : "（共用）"}
        </span>
        <span style={{ color: "#8a94a4", fontSize: "0.75rem", flexShrink: 0 }}>
          {saveState === "error" ? "⚠ " : ""}
          {saveLabel}
        </span>
        {hasQuestion && choiceList.length ? (
          <>
            <span
              role="group"
              aria-label="选择题答案"
              title="点 A/B/C/D 选你的答案：立刻显示参考答案并告诉你选没选对（本地判，不调 AI）"
              style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}
            >
              {choiceList.map((c) => {
                const key = c.key.trim().toUpperCase();
                const chosen = pickedChoice === key;
                const revealed = pickedChoice != null;
                const isCorrect = correctChoice === key;
                const bg = chosen
                  ? correctChoice
                    ? isCorrect
                      ? "#1f5c3a"
                      : "#9b2c2c"
                    : "#5a5644"
                  : revealed && isCorrect
                    ? "#dcefe2"
                    : "#fff";
                const border = chosen
                  ? correctChoice
                    ? isCorrect
                      ? "#1f5c3a"
                      : "#9b2c2c"
                    : "#5a5644"
                  : revealed && isCorrect
                    ? "#1f5c3a"
                    : "#c9c4ae";
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => pickChoice(key)}
                    title={
                      revealed
                        ? isCorrect
                          ? `${key} 是正确答案`
                          : `选项 ${key}`
                        : `选 ${key}（点一下显示答案并判对错，不调 AI）`
                    }
                    style={{
                      ...choiceBtn,
                      background: bg,
                      borderColor: border,
                      color: chosen ? "#fff" : revealed && isCorrect ? "#1f5c3a" : "#4a4636",
                      fontWeight: chosen || (revealed && isCorrect) ? 700 : 500,
                    }}
                  >
                    {key}
                  </button>
                );
              })}
            </span>
            {pickedChoice ? (
              <span
                style={{
                  fontSize: "0.78rem",
                  fontWeight: 650,
                  flexShrink: 0,
                  color: correctChoice
                    ? pickedChoice === correctChoice
                      ? "#1f5c3a"
                      : "#9b2c2c"
                    : "#5a5644",
                }}
              >
                {correctChoice
                  ? pickedChoice === correctChoice
                    ? `✅ 选对了（${pickedChoice}）`
                    : `❌ 选错了，正确答案是 ${correctChoice}`
                  : `已选 ${pickedChoice}（答案里判不出选项字母，请对照下面参考答案）`}
              </span>
            ) : null}
          </>
        ) : null}
        {pasteHint ? (
          <span style={{ color: "#9b2c2c", fontSize: "0.75rem" }}>{pasteHint}</span>
        ) : null}
        <button
          type="button"
          onClick={() => setMode((m) => (m === "ink" ? "text" : "ink"))}
          style={toolBtn}
          title="手写（笔迹画布，题目贴在纸上）与文本（可打字块）切换，两种内容都保留"
        >
          {mode === "ink" ? "切到文本" : "切到手写"}
        </button>
        {imageWarn ? (
          <>
            <span style={{ color: "#9b2c2c", fontSize: "0.75rem" }}>{imageWarn}</span>
            <button type="button" onClick={() => void repasteQuestion()} style={toolBtn}>
              重新贴入题目
            </button>
          </>
        ) : null}
        {mode === "text" ? (
          <button type="button" onClick={() => setPreviewOn((v) => !v)} style={toolBtn}>
            {previewOn ? "关闭公式预览" : "开启公式预览"}
          </button>
        ) : null}
        {hasQuestion ? (
          <button
            type="button"
            onClick={() => void checkWork()}
            disabled={checking}
            style={checkBtn}
            title="把题目、参考答案和草稿（文本 + 手写截图）发给 AI 批改"
          >
            {checking ? "AI 批改中…" : "AI 检查作业"}
          </button>
        ) : null}
        {hasQuestion ? (
          <button
            type="button"
            onClick={() => void checkWork(true)}
            disabled={checking}
            style={toolBtn}
            title="交白卷：不算纸上的内容，让 AI 按 0 分批改并讲解正确做法（判错会自动记进「不会做」清单）"
          >
            空白交卷
          </button>
        ) : null}
        {hasQuestion ? (
          <button
            type="button"
            onClick={() => setShowAnswer((v) => !v)}
            style={toolBtn}
            title="查看这道题参考答案和解析"
          >
            {showAnswer ? "收起答案" : "看答案"}
          </button>
        ) : null}
        {biliLink ? (
          <a
            href={biliLink.url}
            target="_blank"
            rel="noreferrer"
            title={biliLink.part ? `这道题当天每日两题的 B 站讲解视频（分P：${biliLink.part}）` : "这道题当天每日两题的 B 站讲解视频"}
            style={{
              ...toolBtn,
              textDecoration: "none",
              background: "#f06292",
              borderColor: "#f06292",
              color: "#fff",
              fontWeight: 600,
              display: "inline-flex",
              alignItems: "center",
            }}
          >
            B站讲解 ▶
          </a>
        ) : null}
        {hasQuestion ? (
          <button
            type="button"
            onClick={() => void requestTeachVideo()}
            disabled={videoBusy}
            style={toolBtn}
            title="把题目交给桌面弹出的 Devin 出片窗口，走 python-tools/phil_video 管线自动出讲题教学视频（日语旁白 + 中文字幕 + 板书，天津风音色，约半小时）"
          >
            {videoBusy ? "下发中…" : "AI 出教学视频"}
          </button>
        ) : null}
        {videoMsg ? (
          <span style={{ color: videoMsg.includes("失败") ? "#9b2c2c" : "#1f5c3a", fontSize: "0.75rem" }}>
            {videoMsg}
          </span>
        ) : null}
        {pickerQuestions?.length && onPickQuestion ? (
          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            style={toolBtn}
            title="打开题库选题：点哪道就换哪道题做（当前草稿已自动保存），不用退出草稿纸回出题页翻"
          >
            {pickerOpen ? "收起选题" : `选题（${pickerQuestions.length}）`}
          </button>
        ) : null}
        {hasQuestion && onNextQuestion && difficulty && onDifficultyChange ? (
          <span
            role="group"
            aria-label="下一题难度"
            title="下一题的难度（改的是出题页的难度选择）"
            style={{
              display: "inline-flex",
              border: "1px solid #c9c4ae",
              borderRadius: 8,
              overflow: "hidden",
            }}
          >
            {(["easy", "medium", "hard"] as const).map((d) => (
              <button
                key={d}
                type="button"
                disabled={nextBusy}
                onClick={() => onDifficultyChange(d)}
                style={{
                  ...toolBtn,
                  border: "none",
                  borderRadius: 0,
                  padding: "5px 8px",
                  fontSize: "0.75rem",
                  background: difficulty === d ? "#4a4636" : "#fff",
                  color: difficulty === d ? "#fff" : "#4a4636",
                }}
              >
                {NEXT_DIFF_LABEL[d]}
              </button>
            ))}
          </span>
        ) : null}
        {hasQuestion && onSkipQuestion ? (
          <button
            type="button"
            onClick={() => {
              if (nextBusy) return;
              setNextBusy(true);
              void onSkipQuestion()
                .catch(() => {})
                .finally(() => setNextBusy(false));
            }}
            disabled={nextBusy}
            style={toolBtn}
            title="这题记进「不会做」清单（出题页「不会做清单」可查看/点回看），然后切到下一题（题库按列表顺序跳，AI 出的题让 AI 出新题）"
          >
            {nextBusy ? "跳题中…" : "不会做"}
          </button>
        ) : null}
        {hasQuestion && onNextQuestion ? (
          <button
            type="button"
            onClick={() => {
              if (nextBusy) return;
              setNextBusy(true);
              void onNextQuestion()
                .catch(() => {})
                .finally(() => setNextBusy(false));
            }}
            disabled={nextBusy}
            style={toolBtn}
            title="题库题跳到列表下一道，AI 出的题让 AI 出新题，草稿纸跟着换（当前草稿已自动保存）；出错时错误显示在后面的出题页上"
          >
            {nextBusy ? "切题中…" : "下一题"}
          </button>
        ) : null}
        <span style={{ flex: 1 }} />
        <button type="button" onClick={onClose} style={toolBtn}>
          关闭（Esc）
        </button>
      </div>
      {pickerOpen && onPickQuestion ? (
        <div style={pickerPanelStyle}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <input
              value={pickerQuery}
              autoFocus
              placeholder="搜索题干关键词…"
              onChange={(e) => setPickerQuery(e.target.value)}
              style={{
                font: "0.85rem system-ui,sans-serif",
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid #c9c4ae",
                flex: 1,
                minWidth: 120,
                color: "#2f3a4a",
              }}
            />
            <span style={{ fontSize: "0.75rem", color: "#8a94a4", whiteSpace: "nowrap" }}>
              {pickerList.total > pickerList.items.length
                ? `显示前 ${pickerList.items.length} / ${pickerList.total} 题`
                : `${pickerList.total} 题`}
            </span>
          </div>
          <div style={{ overflowY: "auto", maxHeight: "42vh" }}>
            {pickerList.items.length === 0 ? (
              <p style={{ color: "#8a94a4", fontSize: "0.85rem", margin: "8px 0" }}>没有匹配的题。</p>
            ) : (
              pickerList.items.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    setPickerOpen(false);
                    setPickerQuery("");
                    if (h.id !== questionId) onPickQuestion(h.id);
                  }}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    font: "0.85rem/1.5 system-ui,sans-serif",
                    color: "#2f3a4a",
                    background: h.id === questionId ? "#eef4ee" : "#fff",
                    border: h.id === questionId ? "1px solid #7da78c" : "1px solid #e2ddcc",
                    borderRadius: 8,
                    padding: "7px 10px",
                    marginBottom: 5,
                    cursor: "pointer",
                  }}
                >
                  <span style={{ color: "#8a94a4", marginRight: 8, fontSize: "0.75rem" }}>
                    {h.source === "import" ? "导入" : typeof h.seq === "number" ? `第${h.seq}题` : ""}
                    {h.date ? ` ${h.date.slice(5).replace("-", "/")}` : ""}
                    {h.difficulty
                      ? ` · ${NEXT_DIFF_LABEL[h.difficulty as "easy" | "medium" | "hard"] ?? h.difficulty}`
                      : ""}
                    {h.id === questionId ? " · 当前" : ""}
                  </span>
                  {cleanStemSnippet(h.stem).slice(0, 70)}
                  {cleanStemSnippet(h.stem).length > 70 ? "…" : ""}
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
      {mode === "ink" ? (
        <div ref={inkToolbarHostRef} style={inkToolbarHostStyle} />
      ) : null}
      <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: "12px 16px 48px" }}>
        <div ref={contentRef} style={{ width: "100%" }}>
          {showAnswer && question ? (
            <div style={reviewCardStyle}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={{ fontWeight: 650, fontSize: "0.9rem", color: "#3c4658" }}>参考答案</span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  onClick={() => setShowAnswer(false)}
                  style={delBtnStyle}
                  title="收起答案"
                >
                  ×
                </button>
              </div>
              <div style={{ fontWeight: 650, marginBottom: 6 }}>
                答案 <MathText text={question.answer} />
              </div>
              {pickedChoice ? (
                <div
                  style={{
                    fontSize: "0.82rem",
                    fontWeight: 650,
                    marginBottom: 6,
                    color: correctChoice && pickedChoice !== correctChoice ? "#9b2c2c" : "#1f5c3a",
                  }}
                >
                  {correctChoice
                    ? pickedChoice === correctChoice
                      ? `你选了 ${pickedChoice}，选对了。`
                      : `你选了 ${pickedChoice}，选错了，正确答案是 ${correctChoice}。`
                    : `你选了 ${pickedChoice}，答案里没有明确的选项字母，请对照上面的参考答案。`}
                </div>
              ) : null}
              <div style={{ whiteSpace: "pre-wrap", font: "0.92rem/1.75 system-ui,sans-serif", color: "#33413a" }}>
                <MathText text={question.analysis} />
              </div>
            </div>
          ) : null}
          {review || reviewError ? (
            <div style={reviewCardStyle}>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
                <span
                  style={{
                    fontWeight: 650,
                    fontSize: "0.9rem",
                    color: reviewHasError ? "#9b2c2c" : "#1f5c3a",
                  }}
                >
                  AI 批改{reviewModel ? `（${reviewModel}）` : ""}
                </span>
                {reviewAt ? (
                  <span style={{ color: "#8a94a4", fontSize: "0.75rem" }}>
                    {formatReviewTime(reviewAt)}
                  </span>
                ) : null}
                <span style={{ flex: 1 }} />
                {review && hasQuestion ? (
                  <button
                    type="button"
                    onClick={() => void annotatePaper(review)}
                    disabled={annotating || !inkDoc.strokes.length}
                    style={toolBtn}
                    title={
                      inkDoc.strokes.length
                        ? "让 AI 用红笔在草稿纸上圈错、打勾、画箭头并写简短批注（批改完会自动标一次）"
                        : "纸面上还没有手写笔迹：切到手写模式写一点，AI 才能在纸上写批注"
                    }
                  >
                    {annotating ? "纸上批注中…" : annotations.length ? "重新在纸上批注" : "让 AI 在纸上写批注"}
                  </button>
                ) : null}
                {review && annotations.length ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowAnnotations((v) => !v)}
                      style={toolBtn}
                      title="显示或隐藏画在草稿纸上的 AI 红笔批注"
                    >
                      {showAnnotations ? "隐藏 AI 批注" : "显示 AI 批注"}
                    </button>
                    <button
                      type="button"
                      onClick={clearAnnotations}
                      style={toolBtn}
                      title="清除草稿纸上的 AI 红笔批注（文字批改保留）"
                    >
                      清除批注
                    </button>
                  </>
                ) : null}
                {review && hasQuestion ? (
                  <button
                    type="button"
                    onClick={() => void explainWork()}
                    disabled={explaining}
                    style={toolBtn}
                    title="把手写内容、批改意见和纸上的红笔批注再交给 AI，针对你写的每一步进一步讲解"
                  >
                    {explaining ? "进一步讲解中…" : "针对手写部分进一步讲解"}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setReview(null);
                    setReviewAt("");
                    setReviewError("");
                  }}
                  style={delBtnStyle}
                  title="关掉批改结果"
                >
                  ×
                </button>
              </div>
              {reviewError ? (
                <div style={{ color: "#9b2c2c" }}>{reviewError}</div>
              ) : (
                <div style={{ whiteSpace: "pre-wrap", font: "0.92rem/1.75 system-ui,sans-serif", color: "#33413a" }}>
                  <MathText text={review || ""} />
                </div>
              )}
              {annotateError ? (
                <div style={{ color: "#9b2c2c", fontSize: "0.8rem", marginTop: 8 }}>{annotateError}</div>
              ) : null}
              {explanation || explainError ? (
                <div
                  style={{
                    marginTop: 12,
                    paddingTop: 10,
                    borderTop: "1px dashed #cfe4d6",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
                    <span style={{ fontWeight: 650, fontSize: "0.88rem", color: "#1f5c3a" }}>
                      针对手写部分的进一步讲解{explainModel ? `（${explainModel}）` : ""}
                    </span>
                    {explainAt ? (
                      <span style={{ color: "#8a94a4", fontSize: "0.75rem" }}>
                        {formatReviewTime(explainAt)}
                      </span>
                    ) : null}
                  </div>
                  {explainError ? (
                    <div style={{ color: "#9b2c2c" }}>{explainError}</div>
                  ) : (
                    <div
                      style={{
                        whiteSpace: "pre-wrap",
                        font: "0.92rem/1.75 system-ui,sans-serif",
                        color: "#33413a",
                      }}
                    >
                      <MathText text={explanation} />
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          {mode === "ink" ? (
            <KaoyanInkCanvas
              doc={inkDoc}
              onChange={handleInkChange}
              toolbarHost={inkToolbarHostRef}
              annotations={showAnnotations ? annotations : []}
            />
          ) : (
            <>
              {blocks.map((b, i) => (
                <div key={b.id} style={blockCardStyle}>
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                    <span style={blockIndexStyle}>{i + 1}</span>
                    <AutoTextarea value={b.text} onChange={(t) => updateBlock(b.id, t)} />
                    <button
                      type="button"
                      onClick={() => deleteBlock(b.id)}
                      title="删除这一块"
                      style={delBtnStyle}
                    >
                      ×
                    </button>
                  </div>
                  {previewOn && b.text.trim() ? (
                    <div style={previewStyle}>
                      <MathText text={b.text} />
                    </div>
                  ) : null}
                </div>
              ))}
              <button type="button" onClick={appendBlock} style={addBtnStyle}>
                ＋ 往下加一块
              </button>
            </>
          )}
        </div>
      </div>
      {/* 题目截图用的离屏渲染节点（题干+选项，KaTeX 已排版）；共用草稿纸没有题目不渲染 */}
      {question ? (
        <div ref={renderRef} style={renderBoxStyle}>
          <MathText text={question.stem} />
          {question.choices?.length ? (
            <ol style={{ listStyle: "none", padding: 0, margin: "12px 0 0" }}>
              {question.choices.map((c) => (
                <li key={c.key} style={{ margin: "6px 0" }}>
                  {c.key}. <MathText text={c.text} />
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 选题面板摘要用：剥掉 LaTeX 定界符、环境名和命令，留纯文本 */
function cleanStemSnippet(s: string): string {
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

/** 高度随内容自动长高的输入框 */
function AutoTextarea({
  value,
  onChange,
}: {
  value: string;
  onChange: (text: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      value={value}
      rows={2}
      onChange={(e) => onChange(e.target.value)}
      placeholder="写草稿…（支持 \\(...\\) LaTeX，停止输入后自动保存）"
      style={{
        flex: 1,
        minWidth: 0,
        resize: "none",
        border: "none",
        outline: "none",
        background: "transparent",
        font: "1rem/1.7 inherit",
        color: "#2f3a4a",
        padding: 0,
      }}
    />
  );
}

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 100,
  background: "#f5f3ea",
  display: "flex",
  flexDirection: "column",
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "10px 16px",
  background: "#fff",
  borderBottom: "1px solid #e2ddcc",
  flexShrink: 0,
  flexWrap: "wrap",
};

/** 「选题」面板：顶栏下方展开，不随纸面滚动 */
const pickerPanelStyle: CSSProperties = {
  flexShrink: 0,
  background: "#fbfaf3",
  borderBottom: "1px solid #e2ddcc",
  padding: "10px 16px 12px",
};

/** 手写工具条的固定宿主行：KaoyanInkCanvas 把笔/框选/橡皮等按钮传送到这里 */
const inkToolbarHostStyle: CSSProperties = {
  flexShrink: 0,
  background: "#fff",
  borderBottom: "1px solid #e2ddcc",
  padding: "2px 16px 0",
};

const toolBtn: CSSProperties = {
  font: "0.8rem system-ui,sans-serif",
  border: "1px solid #c9c4ae",
  background: "#fff",
  borderRadius: 8,
  padding: "5px 10px",
  cursor: "pointer",
  color: "#4a4636",
};

/** 选择题 A/B/C/D 小按钮：点一下展开答案并就地判对错（不调 AI） */
const choiceBtn: CSSProperties = {
  font: "600 0.8rem system-ui,sans-serif",
  border: "1px solid #c9c4ae",
  background: "#fff",
  borderRadius: 7,
  padding: "4px 8px",
  minWidth: 30,
  cursor: "pointer",
  color: "#4a4636",
  lineHeight: 1.2,
};

const checkBtn: CSSProperties = {
  ...toolBtn,
  background: "#1f5c3a",
  borderColor: "#1f5c3a",
  color: "#fff",
  fontWeight: 600,
};

const renderBoxStyle: CSSProperties = {
  position: "fixed",
  left: 0,
  top: 0,
  width: 700,
  background: "#fffdf6",
  padding: "18px 22px",
  font: "1rem/1.8 system-ui,sans-serif",
  color: "#26315e",
  opacity: 0,
  pointerEvents: "none",
  zIndex: -1,
};

const reviewCardStyle: CSSProperties = {
  background: "#f2f8f4",
  border: "1px solid #cfe4d6",
  borderRadius: 12,
  padding: "14px 16px",
  marginBottom: 12,
  boxShadow: "0 1px 3px rgba(31,92,58,0.08)",
};

const blockCardStyle: CSSProperties = {
  background: "#fff",
  border: "1px solid #e2ddcc",
  borderRadius: 12,
  padding: "12px 14px",
  marginBottom: 10,
  boxShadow: "0 1px 3px rgba(74,70,54,0.05)",
};

const blockIndexStyle: CSSProperties = {
  font: "600 0.75rem system-ui,sans-serif",
  color: "#a39d85",
  paddingTop: 5,
  minWidth: 20,
};

const delBtnStyle: CSSProperties = {
  border: "none",
  background: "transparent",
  color: "#c0ba9e",
  fontSize: "1rem",
  cursor: "pointer",
  padding: "2px 4px",
  lineHeight: 1,
};

const previewStyle: CSSProperties = {
  marginTop: 8,
  paddingTop: 8,
  borderTop: "1px dashed #e2ddcc",
  font: "0.95rem/1.7 system-ui,sans-serif",
  color: "#5a5644",
};

const addBtnStyle: CSSProperties = {
  font: "0.9rem system-ui,sans-serif",
  border: "1px dashed #b8b298",
  background: "transparent",
  borderRadius: 12,
  padding: "10px 16px",
  cursor: "pointer",
  color: "#7a755f",
  width: "100%",
};
