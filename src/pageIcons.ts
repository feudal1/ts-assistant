/**
 * 每个页面的专属图标：赛马娘角色头像，图片来自 biligame 赛马娘 wiki 角色一览
 * （https://wiki.biligame.com/umamusume），文件在 public/page-icons/。
 * 分配规则：按 ROOT_TAB_IDS 顺序依次分配角色 ID；股票行情特意配「黄金船」。
 * 想换某页的角色：把对应文件换成别的 chr_<角色ID>.png 并改这里的注释即可。
 */
import type { RootTab } from "./rootTabs";

export const PAGE_ICON_FILE_BY_TAB: Record<RootTab, string> = {
  home: "chr_1001.png", // 特别周
  chatLite: "chr_1002.png", // 无声铃鹿
  workflowHall: "chr_1003.png", // 东海帝皇
  aiWorkflow: "chr_1004.png", // 丸善斯基
  modelingWorkflow: "chr_1005.png", // 富士奇迹
  chili3d: "chr_1006.png", // 小栗帽
  feudal3d: "chr_1008.png", // 伏特加
  mechAssembly: "chr_1008.png", // 伏特加（复用：机械组合建模）
  simpleRobot: "chr_1009.png", // 大和赤骥
  radarTeach: "chr_1010.png", // 大树快车
  kancolleFleet: "kancolle-anchor.svg", // 舰C锚图标
  feudalworld: "chr_1011.png", // 草上飞
  skyrimAi: "chr_1012.png", // 菱亚马逊
  gtaBuddy: "chr_1013.png", // 目白麦昆
  assemblyBom: "chr_1014.png", // 神鹰
  partDrawing: "chr_1015.png", // 好歌剧
  customBlankingBom: "chr_1016.png", // 成田白仁
  partDrawingDimensions: "chr_1017.png", // 鲁道夫象征
  drawingTolerance: "chr_1018.png", // 气槽
  benddimVisuals: "chr_1019.png", // 爱丽数码
  mateAnnotation: "chr_1020.png", // 青云天空
  mateFaceVisual: "chr_1021.png", // 玉藻十字
  topologyRegistry: "chr_1022.png", // 美妙姿势
  partFaceAnnotation: "chr_1023.png", // 琵琶晨光
  vectorLabels: "chr_1024.png", // 摩耶重炮
  dimensionChange: "chr_1025.png", // 曼城茶座
  partVersionTree: "chr_1026.png", // 美浦波旁
  knowledgeGraph: "chr_1027.png", // 目白赖恩
  aiMemory: "chr_1028.png", // 菱曙
  codeChatMemory: "chr_1029.png", // 雪之美人
  todoTask: "chr_1030.png", // 米浴
  dailySchedule: "chr_1031.png", // 艾尼斯风神
  planCards: "chr_1032.png", // 爱丽速子
  planQuota: "chr_1033.png", // 爱慕织姬
  extraPartList: "chr_1034.png", // 稻荷一
  pcMonitor: "chr_1035.png", // 胜利奖券
  serviceMonitor: "chr_1036.png", // 空中神宫（复用：服务/机器监控）
  fleetMachines: "chr_1036.png", // 空中神宫
  tStartupLog: "chr_1037.png", // 荣进闪耀
  gitLog: "chr_1038.png", // 真机伶
  diary: "chr_1039.png", // 川上公主
  dailyNotes: "chr_1040.png", // 黄金城
  ttsAudio: "chr_1041.png", // 樱花进王
  yesterdayReview: "chr_1042.png", // 采珠
  arxivReader: "chr_1043.png", // 新光风
  ehentai: "chr_1044.png", // 东商变革
  ehManga: "eh-manga.svg", // 中文漫画
  cosplay: "cosplay.svg", // Cosplay
  hinaStory: "chr_1045.png", // 超级小海湾
  customStory: "custom-story.svg", // 自定义剧情（SVG 图标）
  kagurataisen: "chr_1046.png", // 醒目飞鹰
  github: "chr_1047.png", // 荒漠英雄
  imageVector: "chr_1048.png", // 东瀛佐敦
  orders: "chr_1049.png", // 中山庆典
  partInventory: "chr_1050.png", // 成田大进
  manualMaterialPrep: "chr_1051.png", // 西野花
  materialPrepCalc: "chr_1052.png", // 春乌拉拉
  insertMachine: "chr_1053.png", // 青竹回忆
  pythonCommands: "chr_1054.png", // 微光飞驹
  shellCommands: "chr_1055.png", // 美丽周日
  cadCommands: "chr_1056.png", // 待兼福来
  cadAnnotation: "chr_1057.png", // 千明代表
  calculationCommands: "chr_1058.png", // 名将怒涛
  about: "chr_1059.png", // 目白多伯
  deepseekSettings: "chr_1060.png", // 优秀素质
  modelSettings: "chr_1061.png", // 帝王光辉
  generalSettings: "chr_1062.png", // 待兼诗歌剧

  supervisorAgent: "chr_1063.png", // 生野狄杜斯
  sketch: "chr_1064.png", // 目白善信
  kaoyanMath: "chr_1065.png", // 大拓太阳神
  kaoyanEnglish: "chr_1066.png", // 双涡轮
  kaoyanMechanical: "chr_1067.png", // 里见光钻
  kaoyanFormula: "chr_1065.png", // 大拓太阳神（复用：考研公式）
  mechChallenge: "chr_1067.png", // 里见光钻（复用：机械轨迹需求）
  musicRoom: "chr_1068.png", // 北部玄驹
  coursePicker: "chr_1067.png", // 里见光钻（复用：机械/课程学习）
  mechVideoWatch: "chr_1067.png", // 里见光钻（复用：机械原理学习）
  aiMonitor: "chr_1069.png", // 樱花千代王
  devinDashboard: "chr_1070.png",
  cursorDashboard: "chr_1070.png",
  opencodeDashboard: "opencode.svg",
  buildDashboard: "chr_1002.png",
  buildCli: "chr_1002.png",
  devinCli: "chr_1070.png",
  hexabot: "chr_1007.png", // 补登：此前遗漏导致 Record<RootTab> 类型报错
  mathVideos: "chr_1030.png", // 米浴（复用：教学视频 TTS 音色）
  dailyQuiz: "chr_1030.png", // 米浴（复用：每日两题互动视频同音色）
  modMonitor: "chr_1069.png", // 樱花千代王（复用：同为监控类页面）
  fileBrowser: "file-browser.svg", // 文件浏览器（SVG 图标）
  aiModelPrice: "chr_1070.png", // 复用：AI 价格对比页
  quadTrain: "chr_1063.png", // 生野狄杜斯（复用：训练监控类页面）
};

/** 页面图标完整 URL：兼容 Vite 开发（http 路径式地址）与 Electron 打包（file:// 相对路径） */
export function pageIconUrl(tab: RootTab): string {
  return new URL(`page-icons/${PAGE_ICON_FILE_BY_TAB[tab]}`, document.baseURI).href;
}
