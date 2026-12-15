import { readScopedLocal, writeScopedLocal } from "./instanceScope";

export type RootTab =
  | "home"
  | "chatLite"
  | "devinDashboard"
  | "cursorDashboard"
  | "opencodeDashboard"
  | "buildDashboard"
  | "buildCli"
  | "devinCli"
  | "workflowHall"
  | "aiWorkflow"
  | "modelingWorkflow"
  | "chili3d"
  | "feudal3d"
  | "mechAssembly"
  | "simpleRobot"
  | "radarTeach"
  | "kancolleFleet"
  | "hexabot"
  | "feudalworld"
  | "skyrimAi"
  | "gtaBuddy"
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
  | "aiMemory"
  | "codeChatMemory"
  | "todoTask"
  | "dailySchedule"
  | "planCards"
  | "planQuota"
  | "extraPartList"
  | "pcMonitor"
  | "serviceMonitor"
  | "fleetMachines"
  | "tStartupLog"
  | "gitLog"
  | "diary"
  | "dailyNotes"
  | "ttsAudio"
  | "yesterdayReview"
  | "arxivReader"
  | "ehentai"
  | "ehManga"
  | "cosplay"
  | "hinaStory"
  | "customStory"
  | "kagurataisen"
  | "github"
  | "orders"
  | "partInventory"
  | "manualMaterialPrep"
  | "materialPrepCalc"
  | "insertMachine"
  | "pythonCommands"
  | "shellCommands"
  | "cadCommands"
  | "cadAnnotation"
  | "calculationCommands"
  | "imageVector"
  | "deepseekSettings"
  | "modelSettings"
  | "generalSettings"
  | "about"
  | "supervisorAgent"
  | "sketch"
  | "kaoyanMath"
  | "kaoyanEnglish"
  | "kaoyanMechanical"
  | "kaoyanFormula"
  | "mechChallenge"
  | "musicRoom"
  | "coursePicker"
  | "mechVideoWatch"
  | "aiMonitor"
  | "mathVideos"
  | "dailyQuiz"
  | "fileBrowser"
  | "modMonitor"
  | "aiModelPrice"
  | "quadTrain";

export const ROOT_TAB_IDS: readonly RootTab[] = [
  "home",
  "chatLite",
  "devinDashboard",
  "cursorDashboard",
  "opencodeDashboard",
  "buildDashboard",
  "buildCli",
  "devinCli",
  "workflowHall",
  "aiWorkflow",
  "modelingWorkflow",
  "chili3d",
  "feudal3d",
  "mechAssembly",
  "simpleRobot",
  "radarTeach",
  "kancolleFleet",
  "hexabot",
  "feudalworld",
  "skyrimAi",
  "gtaBuddy",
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
  "aiMemory",
  "codeChatMemory",
  "todoTask",
  "dailySchedule",
  "planCards",
  "planQuota",
  "extraPartList",
  "pcMonitor",
  "serviceMonitor",
  "fleetMachines",
  "tStartupLog",
  "gitLog",
  "diary",
  "dailyNotes",
  "ttsAudio",
  "yesterdayReview",
  "arxivReader",
  "ehentai",
  "ehManga",
  "cosplay",
  "hinaStory",
  "customStory",
  "kagurataisen",
  "github",
  "imageVector",
  "orders",
  "partInventory",
  "manualMaterialPrep",
  "materialPrepCalc",
  "insertMachine",
  "pythonCommands",
  "shellCommands",
  "cadCommands",
  "cadAnnotation",
  "calculationCommands",
  "about",
  "deepseekSettings",
  "modelSettings",
  "generalSettings",
  "supervisorAgent",
  "sketch",
  "kaoyanMath",
  "kaoyanEnglish",
  "kaoyanMechanical",
  "kaoyanFormula",
  "mechChallenge",
  "musicRoom",
  "coursePicker",
  "mechVideoWatch",
  "aiMonitor",
  "mathVideos",
  "dailyQuiz",
  "fileBrowser",
  "modMonitor",
  "aiModelPrice",
  "quadTrain",
];

export const ROOT_TAB_LABELS: Record<RootTab, string> = {
  home: "菜单",
  chatLite: "AI 聊天",
  devinDashboard: "Devin",
  cursorDashboard: "Cursor",
  opencodeDashboard: "OpenCode",
  buildDashboard: "Build",
  buildCli: "Build CLI",
  devinCli: "Devin CLI",
  workflowHall: "流程大厅",
  aiWorkflow: "AI 工作流程",
  modelingWorkflow: "建模工作流",
  chili3d: "Chili3D",
  feudal3d: "Feudal3D",
  mechAssembly: "机械组合建模",
  simpleRobot: "简易机器人",
  radarTeach: "雷达避让",
  kancolleFleet: "舰C配队",
  hexabot: "六足机器人",
  feudalworld: "FeudalWorld",
  skyrimAi: "老滚5随从",
  gtaBuddy: "GTA陪玩",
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
  knowledgeGraph: "设计笔记",
  aiMemory: "AI 记忆库",
  codeChatMemory: "代码记忆库",
  todoTask: "待做任务",
  dailySchedule: "日程表",
  planCards: "订阅套餐",
  planQuota: "用量查询",
  extraPartList: "多做零件清单",
  pcMonitor: "电脑监控",
  serviceMonitor: "服务监控",
  fleetMachines: "电脑状态",
  tStartupLog: "启动日志",
  gitLog: "Git 记录",
  diary: "日记",
  dailyNotes: "一般笔记",
  ttsAudio: "语音试听",
  yesterdayReview: "昨日复盘",
  arxivReader: "arXiv 阅读",
  ehentai: "E-Hentai",
  ehManga: "中文漫画",
  cosplay: "Cosplay",
  hinaStory: "日奈剧情演绎",
  customStory: "自定义剧情",
  kagurataisen: "神楽大戦",
  github: "GitHub",
  imageVector: "图片向量库",
  orders: "订单管理",
  partInventory: "零件库存",
  manualMaterialPrep: "手动备料",
  materialPrepCalc: "备料计算",
  insertMachine: "插入整机",
  pythonCommands: "Python 命令",
  shellCommands: "Shell 命令",
  cadCommands: "CAD 命令",
  cadAnnotation: "CAD 几何标注",
  calculationCommands: "计算命令",
  deepseekSettings: "AI 模型 Key 设置",
  modelSettings: "模型设置",
  generalSettings: "通用设置",
  about: "关于",
  supervisorAgent: "监督代理",
  sketch: "手绘",
  kaoyanMath: "考研数学一",
  kaoyanEnglish: "考研英语一",
  kaoyanMechanical: "考研机械设计基础",
  kaoyanFormula: "考研公式大全",
  mechChallenge: "AI 机械需求",
  musicRoom: "B站听歌",
  coursePicker: "AI 选课",
  mechVideoWatch: "机械原理新片",
  aiMonitor: "AI 监控室",
  mathVideos: "教学视频",
  dailyQuiz: "每日两题",
  fileBrowser: "文件浏览器",
  modMonitor: "Mod 监控",
  aiModelPrice: "AI 能力价格",
  quadTrain: "爬楼训练",
};

/** 主导航常用页：标签旁显示彩色 * */
export const ROOT_TAB_PINNED: readonly RootTab[] = [
  "partDrawing",
  "customBlankingBom",
  "partDrawingDimensions",
  "drawingTolerance",
];

export type RootNavLink = {
  id: string;
  label: string;
  title?: string;
  /** 纯外链：点击直接新开浏览器标签；不填则走 id 特判的本地动作（如 dsh-web） */
  url?: string;
  /** 可选：public/ 下图标文件名，渲染在 label 前（同页签图标的 page-icons 目录） */
  icon?: string;
};
/** 菜单/入口点击时以独立弹窗打开，不切换主窗口页签 */
export const ROOT_TAB_OPEN_AS_POPUP: ReadonlySet<RootTab> = new Set(["kagurataisen"]);

export function isRootTabOpenAsPopup(tab: RootTab): boolean {
  return ROOT_TAB_OPEN_AS_POPUP.has(tab);
}

export type RootNavSection = {
  label: string;
  tabs: readonly RootTab[];
  /** 不切换本应用页面，点击后走外部动作（如启动并打开本机服务） */
  links?: readonly RootNavLink[];
};

export type RootNavGroup = {
  kind: "group";
  id: string;
  label: string;
  tabs: readonly RootTab[];
  /** 可选：分组内再分节展示（下拉里带小节标题），tabs 与 sections 同时有效 */
  sections?: readonly RootNavSection[];
};

export type RootNavItem = { kind: "tab"; id: RootTab } | RootNavGroup;

/** 分组内全部页面（含 sections） */
export function groupAllTabs(group: RootNavGroup): readonly RootTab[] {
  if (!group.sections?.length) return group.tabs;
  return [...group.tabs, ...group.sections.flatMap((s) => s.tabs)];
}

/**
 * 页面入口只有一个「菜单」按钮。点某一页在当前窗口切换，不新开标签。
 * 常用高频页放「常用」节最前。
 * 增删页面时同步改这里；ROOT_TAB_IDS 仍是全部页的权威列表。
 */
export const ROOT_NAV_ITEMS: readonly RootNavItem[] = [
  {
    kind: "group",
    id: "all",
    label: "菜单",
    tabs: [],
    sections: [
      {
        label: "直连",
        tabs: [],
        links: [
          {
            id: "ehentai-direct",
            label: "E-Hentai 直连图库",
            url: "https://feudal.ifree.page/ehentai/",
            title: "用本地网络打开，不经过组网（feudal.ifree.page/ehentai）",
            icon: "ehentai-direct.svg",
          },
          {
            id: "cosplay-direct",
            label: "Cosplay 直连图库",
            url: "https://feudal.ifree.page/cosplay/",
            title: "用本地网络打开，不经过组网（feudal.ifree.page/cosplay）",
            icon: "cosplay.svg",
          },
          {
            id: "nhentai-direct",
            label: "nHentai 直连图库",
            url: "https://feudal.ifree.page/nhentai/",
            title: "用本地网络打开，不经过组网（feudal.ifree.page/nhentai）",
            icon: "nhentai-direct.svg",
          },
          {
            id: "asmhentai-direct",
            label: "AsmHentai 直连图库",
            url: "https://feudal.ifree.page/asmhentai/",
            title: "用本地网络打开，不经过组网（feudal.ifree.page/asmhentai）",
            icon: "asmhentai-direct.svg",
          },
          {
            id: "safebooru-direct",
            label: "Safebooru 直连图站",
            url: "https://feudal.ifree.page/safebooru/",
            title: "用本地网络打开，不经过组网（feudal.ifree.page/safebooru）",
            icon: "safebooru-direct.svg",
          },
          {
            id: "mangaraw-direct",
            label: "MangaRaw 直连漫画",
            url: "https://feudal.ifree.page/mangaraw/",
            title: "用本地网络打开，不经过组网（feudal.ifree.page/mangaraw）",
            icon: "mangaraw-direct.svg",
          },
          {
            id: "scratch-paper",
            label: "草稿纸",
            url: "https://feudalscratch.infy.click/?v=2026-11-23&q=1",
            title: "每日两题草稿纸（B站互动视频配套，feudalscratch.infy.click）",
            icon: "scratch-paper.svg",
          },
          {
            id: "bilibili",
            label: "B站",
            url: "https://www.bilibili.com/",
            title: "哔哩哔哩",
            icon: "bilibili.ico",
          },
          {
            id: "bilibili-watchlater",
            label: "稍后再看",
            url: "https://www.bilibili.com/watchlater/list?spm_id_from=333.1007.0.0",
            title: "哔哩哔哩稍后再看",
            icon: "bilibili.ico",
          },
          {
            id: "deepseek",
            label: "DeepSeek",
            url: "https://chat.deepseek.com/",
            title: "DeepSeek 官网对话（chat.deepseek.com）",
            icon: "deepseek.ico",
          },
          {
            id: "lazystones-mech",
            label: "懒石模型",
            url: "https://www.lazystones.com/project?category_type=mechanical_equipment",
            title: "机械设备_模型下载 – 懒石网",
            icon: "lazystones.ico",
          },
          {
            id: "jlc-calc",
            label: "计算选型系统",
            url: "https://www.jlcfa.com/calc",
            title: "嘉立创FA计算选型系统（手机电脑都可以使用）",
            icon: "jlc-calc.svg",
          },
          {
            id: "jlc-mcbook",
            label: "机械设计手册",
            url: "https://www.jlc-jdgf.com/mcbook",
            title: "嘉立创机械设计手册（手机电脑都可以使用）",
            icon: "jlc-mcbook.svg",
          },
          {
            id: "jlc-machine",
            label: "机电工坊图纸",
            url: "https://www.jlc-jdgf.com/machine",
            title: "嘉立创机电工坊开源机械图纸（设备/钣金/CNC 等，手机电脑都可以使用）",
            icon: "jlc-mcbook.svg",
          },
          {
            id: "aplaybox",
            label: "模之屋 PlayBox",
            url: "https://www.aplaybox.com/",
            title: "专业模型创作分享社区_模之屋_PlayBox（aplaybox.com）",
            icon: "aplaybox.svg",
          },
          {
            id: "mod-site",
            label: "Mod 下载站",
            url: "https://feudalmodmake.ifree.page/",
            title: "游戏 mod 自留地（feudalmodmake.ifree.page）",
            icon: "mod-site.svg",
          },
          {
            id: "voice-site",
            label: "音频模型站",
            url: "https://feudalmodmake.ifree.page/voice/",
            title: "GPT-SoVITS 角色语音模型下载（feudalmodmake.ifree.page/voice）",
            icon: "voice-site.svg",
          },
          {
            id: "kcwiki",
            label: "舰娘百科",
            url: "https://zh.kcwiki.cn/wiki/首页",
            title: "舰娘百科（舰队Collection 中文 wiki，zh.kcwiki.cn）",
            icon: "kcwiki.ico",
          },
          {
            id: "kanlog",
            label: "kanlog 掉落统计",
            url: "https://kanlog.info/",
            title: "kanlog.info 舰C掉落统计",
            icon: "kanlog.ico",
          },
          {
            id: "todo-task-direct",
            label: "待做任务",
            url: "https://feudal.ifree.page/todo-task/?v=20261130-todo1",
            title: "待做任务（feudal.ifree.page/todo-task，不经过组网）",
            icon: "chr_1030.png",
          },
          {
            id: "content-paste-direct",
            label: "内容粘贴",
            url: "https://feudal.ifree.page/content-paste/?v=20261207-paste2",
            title: "内容粘贴（文字/图片统一列表，服务器同步多机共享，feudal.ifree.page/content-paste）",
            icon: "file-browser.svg",
          },
          {
            id: "pc-monitor-direct",
            label: "电脑监控",
            url: "https://feudal.ifree.page/pc-monitor/?v=20261208-pcm1",
            title: "远程开机与操作记录（feudal.ifree.page/pc-monitor，不经过组网）",
            icon: "chr_1035.png",
          },
          {
            id: "kaoyan-formula-direct",
            label: "考研公式大全",
            url: "https://feudal.ifree.page/kaoyan-formula/?v=20261207-formula1",
            title: "考研数学/机械公式本地大全（feudal.ifree.page/kaoyan-formula，不经过组网）",
            icon: "chr_1065.png",
          },
          {
            id: "ai-model-price-direct",
            label: "AI 能力价格",
            url: "https://feudal.ifree.page/ai-model-price/?v=20261207-price1",
            title: "模型智力指数与 API 价格快照（feudal.ifree.page/ai-model-price，不经过组网）",
            icon: "chr_1070.png",
          },
          {
            id: "kaoyan-pwa",
            label: "考研数学一",
            url: "https://feudal.ifree.page/kaoyan/",
            title: "考研数学一（固定入口自动跳当前局域网地址）",
            icon: "chr_1065.png",
          },
          {
            id: "feudal3d-pwa",
            label: "Feudal3D",
            url: "https://feudal.ifree.page/app/",
            title: "Feudal3D（固定入口自动跳当前局域网地址）",
            icon: "chr_1008.png",
          },
          {
            id: "feudal3d-release",
            label: "Feudal3D 下载",
            url: "https://feudal3d.infy.click/",
            title: "Feudal3D 安卓安装包与发布说明（feudal3d.infy.click，不经过组网）",
            icon: "chr_1008.png",
          },
        ],
      },
      {
        label: "置顶",
        tabs: ["kaoyanMath", "feudal3d", "feudalworld"],
        links: [
          {
            id: "lazy3d-web",
            label: "懒石3D",
            title: "本地懒石3D阅读器（列表+3D视图右键拖拽缩放）：打开 http://127.0.0.1:8897；服务未启动时先启动再打开",
            icon: "lazystones.ico",
          },
          {
            id: "jlc3d-web",
            label: "机电工坊3D",
            title: "嘉立创机电工坊开源图纸 3D 阅读器（列表+Forface 3D 预览）：打开 http://127.0.0.1:8898；服务未启动时先启动再打开",
            icon: "jlc-mcbook.svg",
          },
          {
            id: "mari-linear-web",
            label: "换声网课",
            title: "多课源 AI 换声网课播放器（线代、概率论等）：打开 http://127.0.0.1:8899；服务未启动时先启动再打开",
            icon: "bilibili.ico",
          },
        ],
      },
      {
        label: "学习",
        tabs: ["dailyQuiz", "kaoyanFormula", "mechChallenge", "musicRoom", "coursePicker", "mechVideoWatch", "aiMonitor", "mathVideos"],
      },
      {
        label: "常用",
        tabs: [
          "chatLite",
          "devinDashboard",
          "cursorDashboard",
          "opencodeDashboard",
          "buildDashboard",
          "buildCli",
          "sketch",
          "todoTask",
          "dailySchedule",
          "planCards",
          "planQuota",
          "kancolleFleet",
          "partDrawing",
          "customBlankingBom",
          "partDrawingDimensions",
          "drawingTolerance",
          "benddimVisuals",
          "fileBrowser",
        ],
        links: [
          {
            id: "gakumas-accel",
            label: "学园偶像大师加速",
            title:
              "一键启动 tools/game-accel/GakumasAccel.bat：只把本地代理注入游戏进程，其他应用不代理；第一次点会弹窗选游戏主程序",
            icon: "gakumas-accel.svg",
          },
          {
            id: "dsh-web",
            label: "DeepSeek Harness",
            title: "打开 http://127.0.0.1:3080；服务未启动时先启动再打开",
            icon: "deepseek.ico",
          },
          {
            id: "stock-web",
            label: "股票模拟",
            title: "打开 http://localhost:5174（stock-sim-qqbot/web）；服务未启动时先启动再打开",
            icon: "stock-web.svg",
          },
          {
            id: "kancolle-mod-review",
            label: "舰c魔改筛选页面",
            url: "http://100.98.16.77:8934/",
            title: "舰C魔改立绘筛选（与本机筛选页同步）",
            icon: "kancolle-anchor.svg",
          },
          {
            id: "sd-gallery",
            label: "SD图库",
            url: "http://127.0.0.1:8123/gallery/",
            title: "Stable Diffusion 出图图库（E:\\tmp 静态服务 :8123；webui 未跑时先用 python -m http.server 8123 于 E:\\tmp 启动）",
            icon: "sd-gallery.svg",
          },
        ],
      },
      {
        label: "工作流",
        tabs: ["workflowHall", "aiWorkflow", "modelingWorkflow", "chili3d", "feudal3d", "mechAssembly", "simpleRobot", "radarTeach", "hexabot", "feudalworld", "skyrimAi", "gtaBuddy"],
      },
      {
        label: "零件",
        tabs: [
          "extraPartList",
          "assemblyBom",
          "mateAnnotation",
          "mateFaceVisual",
          "partVersionTree",
          "partInventory",
          "manualMaterialPrep",
          "materialPrepCalc",
          "insertMachine",
          "orders",
        ],
      },
      { label: "监控", tabs: ["pcMonitor", "serviceMonitor", "fleetMachines", "tStartupLog", "gitLog", "supervisorAgent", "modMonitor", "quadTrain"] },

      { label: "语音", tabs: ["ttsAudio"] },
      {
        label: "笔记",
        tabs: ["knowledgeGraph", "dailyNotes", "todoTask"],
      },
      {
        label: "知识库",
        tabs: [
          "diary",
          "yesterdayReview",
          "arxivReader",
          "ehentai",
          "ehManga",
          "cosplay",
          "hinaStory",
          "customStory",
          "kagurataisen",
          "github",
          "topologyRegistry",
          "partFaceAnnotation",
          "vectorLabels",
          "dimensionChange",
          "aiMemory",
          "codeChatMemory",
          "imageVector",
          "kaoyanMath",
          "kaoyanEnglish",
          "kaoyanMechanical",
        ],
      },
      {
        label: "命令",
        tabs: [
          "pythonCommands",
          "shellCommands",
          "cadCommands",
          "cadAnnotation",
          "calculationCommands",
        ],
      },
      {
        label: "设置",
        tabs: ["generalSettings", "modelSettings", "about"],
      },
    ],
  },
];

export function findRootNavGroup(tab: RootTab): RootNavGroup | null {
  for (const item of ROOT_NAV_ITEMS) {
    if (item.kind === "group" && groupAllTabs(item).includes(tab)) {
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
      for (const id of groupAllTabs(item)) seen.add(id);
    }
  }
  return seen;
}

const NAV_TAB_IDS = collectNavTabIds();
for (const id of ROOT_TAB_IDS) {
  // home 是根路径的菜单主页，不进导航分组列表
  if (id === "home") continue;
  if (!NAV_TAB_IDS.has(id)) {
    console.warn(`[rootTabs] 页面「${id}」未放入 ROOT_NAV_ITEMS，顶部导航会找不到它`);
  }
}

// 外链没配图标的提醒：新加链接时在 public/page-icons/ 放图标并填 icon 字段
for (const item of ROOT_NAV_ITEMS) {
  if (item.kind !== "group") continue;
  for (const sec of item.sections ?? []) {
    for (const link of sec.links ?? []) {
      if (!link.icon) {
        console.warn(`[rootTabs] 链接「${link.label}」(${link.id}) 没有 icon，菜单主页会缺图标`);
      }
    }
  }
}

export function isRootTabPinned(tab: RootTab): boolean {
  return (ROOT_TAB_PINNED as readonly string[]).includes(tab);
}

/** 无 initialTab 时的默认页（也是页签全关后的兜底页）：根路径的菜单主页 */
export const DEFAULT_ROOT_TAB: RootTab = "home";

/** 已打开页签（类浏览器）的 localStorage 键：用户不关就一直留着，重启后恢复 */
const OPEN_TABS_STORAGE_KEY = "root-open-tabs-v1";

export type OpenTabsStorage = { tabs: RootTab[]; active: RootTab | null };

export function readOpenTabsStorage(): OpenTabsStorage {
  try {
    const raw = readScopedLocal(OPEN_TABS_STORAGE_KEY);
    if (!raw) return { tabs: [], active: null };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return { tabs: [], active: null };
    const obj = parsed as { tabs?: unknown; active?: unknown };
    const tabs: RootTab[] = [];
    if (Array.isArray(obj.tabs)) {
      for (const id of obj.tabs) {
        const normalized = typeof id === "string" ? normalizeRootTabId(id) : null;
        if (normalized && !tabs.includes(normalized)) {
          tabs.push(normalized);
        }
      }
    }
    const active =
      typeof obj.active === "string" ? normalizeRootTabId(obj.active) : null;
    // active 可以是主页（不在 tabs 里），普通页必须已在 tabs 中
    return { tabs, active: active && active !== DEFAULT_ROOT_TAB && !tabs.includes(active) ? null : active };
  } catch {
    return { tabs: [], active: null };
  }
}

export function writeOpenTabsStorage(storage: OpenTabsStorage): void {
  try {
    writeScopedLocal(OPEN_TABS_STORAGE_KEY, JSON.stringify(storage));
  } catch {
    /* 隐私模式等写失败时忽略 */
  }
}

export function isRootTab(value: string): value is RootTab {
  return (ROOT_TAB_IDS as readonly string[]).includes(value);
}

/** 改名前的页签 id：老书签、已保存页签和外部脚本继续落到新 id */
const LEGACY_ROOT_TAB_IDS: Readonly<Record<string, RootTab>> = {
  endfield: "feudalworld",
};

export function normalizeRootTabId(value: string): RootTab | null {
  if (isRootTab(value)) return value;
  return LEGACY_ROOT_TAB_IDS[value] ?? null;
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
    // 路径式地址优先（如 /kaoyan-math），识别不到再兼容旧的 ?initialTab= 查询参数
    const fromPath = rootTabFromPath(window.location.pathname);
    if (fromPath) return fromPath;
    const raw = new URLSearchParams(window.location.search).get("initialTab");
    const fromQuery = raw ? normalizeRootTabId(raw) : null;
    if (fromQuery) {
      return fromQuery;
    }
    // APK 离线包构建时烘的默认页（VITE_DEFAULT_TAB，如考研数学包）：无 URL 指定时顶上
    const baked = String(import.meta.env.VITE_DEFAULT_TAB ?? "").trim();
    const fromBaked = baked ? normalizeRootTabId(baked) : null;
    if (fromBaked) {
      return fromBaked;
    }
    return null;
  } catch {
    return null;
  }
}

/** 页签 id → kebab-case 路径段：kaoyanMath → kaoyan-math */
function rootTabKebab(id: RootTab): string {
  return id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/**
 * 路径与 Vite 代理/独立入口冲突时的例外：
 * - home：菜单主页的地址就是根路径 /
 * - hinaStory：/hina-story 已被代理给日奈剧情工坊应用（vite.config.ts proxy）
 * - feudalworld：/feudalworld 已被独立试玩页 feudalworld.html 占用
 * - /assembly-bom、/part-drawing-dimensions 与独立入口同路径，main.tsx 里独立页优先，视为同一地址
 */
const ROOT_TAB_PATH_OVERRIDES: Partial<Record<RootTab, string>> = {
  home: "/",
  hinaStory: "/hina-story-tab",
  feudalworld: "/feudalworld-tab",
};

/** 每个页签的独立入口路径（每个页面一个地址），如 /kaoyan-math */
export const ROOT_TAB_PATHS: Readonly<Record<RootTab, string>> = Object.fromEntries(
  ROOT_TAB_IDS.map((id) => [id, ROOT_TAB_PATH_OVERRIDES[id] ?? `/${rootTabKebab(id)}`]),
) as Readonly<Record<RootTab, string>>;

const ROOT_TAB_BY_PATH: ReadonlyMap<string, RootTab> = new Map(
  ROOT_TAB_IDS.map((id) => [ROOT_TAB_PATHS[id].slice(1).toLowerCase(), id]),
);
if (ROOT_TAB_BY_PATH.size !== ROOT_TAB_IDS.length) {
  console.warn("[rootTabs] 页面路径存在重名，页签路径反查会漏页");
}

/** 页签的独立入口路径，如 /kaoyan-math */
export function rootTabPath(tab: RootTab): string {
  return ROOT_TAB_PATHS[tab];
}

/** 页签的完整入口地址（浏览器 http(s) 源下拼接） */
export function rootTabAddressUrl(tab: RootTab, origin?: string): string {
  const base = (
    origin ?? (typeof window !== "undefined" ? window.location.origin : "")
  ).replace(/\/+$/, "");
  return `${base}${ROOT_TAB_PATHS[tab]}`;
}

/** 路径反查页签：只匹配单段路径（含结尾斜杠），多段子路径/未知路径返回 null */
export function rootTabFromPath(pathname: string): RootTab | null {
  try {
    const seg = pathname.replace(/\/+$/, "").slice(1).toLowerCase();
    if (!seg || seg.includes("/")) return null;
    return ROOT_TAB_BY_PATH.get(seg) ?? LEGACY_ROOT_TAB_IDS[seg] ?? null;
  } catch {
    return null;
  }
}
