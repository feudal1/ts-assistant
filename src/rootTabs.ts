export type RootTab =
  | "chat"
  | "workflowHall"
  | "partDrawing"
  | "partDrawingDimensions"
  | "mateAnnotation"
  | "topologyRegistry"
  | "partVersionTree"
  | "knowledgeGraph"
  | "todoTask"
  | "yesterdayReview"
  | "agentMemoryGraph"
  | "orders"
  | "swCommands"
  | "pythonCommands"
  | "shellCommands"
  | "caxaCommands"
  | "cadCommands"
  | "pluginLog"
  | "imageVector"
  | "about";

export const ROOT_TAB_IDS: readonly RootTab[] = [
  "chat",
  "workflowHall",
  "partDrawing",
  "partDrawingDimensions",
  "mateAnnotation",
  "topologyRegistry",
  "partVersionTree",
  "knowledgeGraph",
  "todoTask",
  "yesterdayReview",
  "agentMemoryGraph",
  "imageVector",
  "orders",
  "swCommands",
  "pythonCommands",
  "shellCommands",
  "caxaCommands",
  "cadCommands",
  "pluginLog",
  "about",
];

export const ROOT_TAB_LABELS: Record<RootTab, string> = {
  chat: "AI 对话",
  workflowHall: "流程大厅",
  partDrawing: "零件出图状态",
  partDrawingDimensions: "出图尺寸记录",
  mateAnnotation: "配合模板",
  topologyRegistry: "拓扑零件库",
  partVersionTree: "零件版本树",
  knowledgeGraph: "设计笔记图谱",
  todoTask: "待做任务",
  yesterdayReview: "昨日复盘",
  agentMemoryGraph: "Agent 记忆图谱",
  imageVector: "图片向量库",
  orders: "订单管理",
  swCommands: "SW 命令",
  pythonCommands: "Python 命令",
  shellCommands: "Shell 命令",
  caxaCommands: "CAXA 命令",
  cadCommands: "CAD 命令",
  pluginLog: "插件日志",
  about: "关于",
};

export function isRootTab(value: string): value is RootTab {
  return (ROOT_TAB_IDS as readonly string[]).includes(value);
}

export function parseRootTabFromUrl(): RootTab | null {
  try {
    const raw = new URLSearchParams(window.location.search).get("initialTab");
    if (!raw || !isRootTab(raw)) {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}
