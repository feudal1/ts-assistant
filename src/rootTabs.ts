export type RootTab =
  | "chat"
  | "workflowHall"
  | "aiWorkflow"
  | "modelingWorkflow"
  | "assemblyBom"
  | "partDrawing"
  | "customBlankingBom"
  | "partDrawingDimensions"
  | "drawingTolerance"
  | "benddimVisuals"
  | "mateAnnotation"
  | "mateFaceVisual"
  | "topologyRegistry"
  | "partFaceAnnotation"
  | "vectorLabels"
  | "dimensionChange"
  | "partVersionTree"
  | "knowledgeGraph"
  | "todoTask"
  | "extraPartList"
  | "pcMonitor"
  | "fleetMachines"
  | "diary"
  | "yesterdayReview"
  | "orders"
  | "partInventory"
  | "manualMaterialPrep"
  | "materialPrepCalc"
  | "insertMachine"
  | "swCommands"
  | "pythonCommands"
  | "shellCommands"
  | "caxaCommands"
  | "caxaAnnotation"
  | "cadCommands"
  | "cadAnnotation"
  | "calculationCommands"
  | "imageVector"
  | "deepseekSettings"
  | "generalSettings"
  | "kiraConsole"
  | "about";

export const ROOT_TAB_IDS: readonly RootTab[] = [
  "chat",
  "workflowHall",
  "aiWorkflow",
  "modelingWorkflow",
  "assemblyBom",
  "partDrawing",
  "customBlankingBom",
  "partDrawingDimensions",
  "drawingTolerance",
  "benddimVisuals",
  "mateAnnotation",
  "mateFaceVisual",
  "topologyRegistry",
  "partFaceAnnotation",
  "vectorLabels",
  "dimensionChange",
  "partVersionTree",
  "knowledgeGraph",
  "todoTask",
  "extraPartList",
  "pcMonitor",
  "fleetMachines",
  "diary",
  "yesterdayReview",
  "imageVector",
  "orders",
  "partInventory",
  "manualMaterialPrep",
  "materialPrepCalc",
  "insertMachine",
  "swCommands",
  "pythonCommands",
  "shellCommands",
  "caxaCommands",
  "caxaAnnotation",
  "cadCommands",
  "cadAnnotation",
  "calculationCommands",
  "kiraConsole",
  "about",
  "deepseekSettings",
  "generalSettings",
];

export const ROOT_TAB_LABELS: Record<RootTab, string> = {
  chat: "AI 对话",
  workflowHall: "流程大厅",
  aiWorkflow: "AI 工作流程",
  modelingWorkflow: "建模工作流",
  assemblyBom: "装配体 BOM",
  partDrawing: "零件出图状态",
  customBlankingBom: "自选下料（导出BOM）",
  partDrawingDimensions: "出图尺寸记录",
  drawingTolerance: "公差记录",
  benddimVisuals: "可视化",
  mateAnnotation: "配合模板",
  mateFaceVisual: "配合面核对",
  topologyRegistry: "拓扑零件库",
  partFaceAnnotation: "零件面标注",
  vectorLabels: "向量标注库",
  dimensionChange: "尺寸变更规则",
  partVersionTree: "零件版本树",
  knowledgeGraph: "设计笔记图谱",
  todoTask: "待做任务",
  extraPartList: "多做零件清单",
  pcMonitor: "电脑监控",
  fleetMachines: "电脑状态",
  diary: "日记",
  yesterdayReview: "昨日复盘",
  imageVector: "图片向量库",
  orders: "订单管理",
  partInventory: "零件库存",
  manualMaterialPrep: "手动备料",
  materialPrepCalc: "备料计算",
  insertMachine: "插入整机",
  swCommands: "SW 命令",
  pythonCommands: "Python 命令",
  shellCommands: "Shell 命令",
  caxaCommands: "CAXA 命令",
  caxaAnnotation: "CAXA 几何标注",
  cadCommands: "CAD 命令",
  cadAnnotation: "CAD 几何标注",
  calculationCommands: "计算命令",
  deepseekSettings: "DeepSeek 设置",
  generalSettings: "通用设置",
  kiraConsole: "KiraAI",
  about: "关于",
};

/** 主导航常用页：标签旁显示彩色 * */
export const ROOT_TAB_PINNED: readonly RootTab[] = [
  "partDrawing",
  "customBlankingBom",
  "partDrawingDimensions",
  "drawingTolerance",
  "swCommands",
];

export type RootNavGroup = {
  kind: "group";
  id: string;
  label: string;
  tabs: readonly RootTab[];
};

export type RootNavItem = { kind: "tab"; id: RootTab } | RootNavGroup;

/**
 * 顶部导航：常用页直达，其余按业务收进下拉，避免 29 个按钮平铺。
 * 增删页面时同步改这里；ROOT_TAB_IDS 仍是全部页的权威列表。
 */
export const ROOT_NAV_ITEMS: readonly RootNavItem[] = [
  { kind: "tab", id: "workflowHall" },
  { kind: "tab", id: "aiWorkflow" },
  { kind: "tab", id: "partDrawing" },
  { kind: "tab", id: "customBlankingBom" },
  { kind: "tab", id: "todoTask" },
  { kind: "tab", id: "extraPartList" },
  { kind: "tab", id: "pcMonitor" },
  { kind: "tab", id: "fleetMachines" },
  { kind: "tab", id: "materialPrepCalc" },
  { kind: "tab", id: "kiraConsole" },
  {
    kind: "group",
    id: "drawing",
    label: "出图",
    tabs: [
      "partDrawingDimensions",
      "drawingTolerance",
      "benddimVisuals",
      "modelingWorkflow",
    ],
  },
  {
    kind: "group",
    id: "parts",
    label: "零件",
    tabs: [
      "assemblyBom",
      "mateAnnotation",
      "mateFaceVisual",
      "partVersionTree",
      "partInventory",
      "manualMaterialPrep",
      "insertMachine",
      "orders",
    ],
  },
  {
    kind: "group",
    id: "knowledge",
    label: "知识库",
    tabs: [
      "diary",
      "yesterdayReview",
      "topologyRegistry",
      "partFaceAnnotation",
      "vectorLabels",
      "dimensionChange",
      "knowledgeGraph",
      "imageVector",
    ],
  },
  {
    kind: "group",
    id: "commands",
    label: "命令",
    tabs: [
      "swCommands",
      "pythonCommands",
      "shellCommands",
      "caxaCommands",
      "caxaAnnotation",
      "cadCommands",
      "cadAnnotation",
      "calculationCommands",
    ],
  },
  {
    kind: "group",
    id: "settings",
    label: "设置",
    tabs: ["generalSettings", "deepseekSettings", "about"],
  },
];

export function findRootNavGroup(tab: RootTab): RootNavGroup | null {
  for (const item of ROOT_NAV_ITEMS) {
    if (item.kind === "group" && item.tabs.includes(tab)) {
      return item;
    }
  }
  return null;
}

function collectNavTabIds(): Set<RootTab> {
  const seen = new Set<RootTab>();
  for (const item of ROOT_NAV_ITEMS) {
    if (item.kind === "tab") {
      seen.add(item.id);
    } else {
      for (const id of item.tabs) seen.add(id);
    }
  }
  return seen;
}

const NAV_TAB_IDS = collectNavTabIds();
for (const id of ROOT_TAB_IDS) {
  if (!NAV_TAB_IDS.has(id)) {
    console.warn(`[rootTabs] 页面「${id}」未放入 ROOT_NAV_ITEMS，顶部导航会找不到它`);
  }
}

export function isRootTabPinned(tab: RootTab): boolean {
  return (ROOT_TAB_PINNED as readonly string[]).includes(tab);
}

export function isRootTab(value: string): value is RootTab {
  return (ROOT_TAB_IDS as readonly string[]).includes(value);
}

/** 子页面请求切换主导航（如手动备料 → 备料计算） */
export const ROOT_TAB_SELECT_EVENT = "root-tab:select";

export function requestRootTab(tab: RootTab): void {
  window.dispatchEvent(new CustomEvent(ROOT_TAB_SELECT_EVENT, { detail: tab }));
}

/** 桌面圆球浮窗上显示的缩写（标签名首字） */
export function rootTabOrbChar(tab: RootTab): string {
  return ROOT_TAB_LABELS[tab].trim().charAt(0) || "?";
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
