import type { AssemblyPartFileRow, PartDrawingRow } from "./partDrawingStatusTypes";
import type { AssemblyRefreshRecordExportResult, AssemblyRefreshRecordQueryResult } from "./assemblyRefreshRecordTypes";
import type { ExcelPreviewResult } from "./excelPreviewTypes";
import type {
  BomWorkflowQueryResult,
  BomWorkflowUpdateResult,
  PartBomExportListResult,
  PartBomMaterialAggregateResult,
  PartBomMachineCatalogAggregateResult,
} from "./bomWorkflowTypes";
import type { PartDrawingDimensionExportResult, PartDrawingDimensionQueryResult, PartDrawingDimensionUpdateIsCutResult, PartDrawingDimensionUpdateQuantityResult } from "./partDrawingDimensionTypes";
import type {
  AssemblyComponentPointCloudRow,
  AssemblyMateRow,
  MateTemplatePartTopologyRow,
  MateTemplateRow,
  RegisteredMateRow,
  TopologyPartCategorySummary,
  TopologyRegisteredPartRow,
} from "./mateAnnotationTypes";
import type { PartFaceCloudRow, PartFaceLabeledPartRow } from "./partFaceAnnotationTypes";
import type {
  DimensionChangeHitRow,
  DimensionChangeRecordRow,
} from "./dimensionChangeTypes";

export type FileFilter = { name: string; extensions: string[] };

/** 工程图尺寸公差记录行（插件 drawing_tolerances.db；scan/list_drawing_tolerances）。 */
export type DrawingToleranceRow = {
  id: number;
  partName: string;
  partPath?: string;
  drwPath?: string;
  assemblyPath?: string;
  dimensionFullName: string;
  /** 标称值：线性 mm / 角度 ° */
  dimensionValue?: number;
  isAngular?: boolean;
  /** 无公差/对称/双边/极限/基础/最小/最大/配合/配合带公差/配合仅公差/块/通用 */
  toleranceType: string;
  /** 上偏差（线性 mm / 角度 °） */
  upperDev?: number;
  /** 下偏差（线性 mm / 角度 °） */
  lowerDev?: number;
  /** 极限公差文本（如 31.98~32.02） */
  limitText?: string;
  /** 配合标注（如 H7 / g6 / H7-g6） */
  fitText?: string;
  /** 展示文本（如 ±0.05 / +0.02/-0.01 / 32H7） */
  toleranceText: string;
  source?: string;
  updatedAt?: string;
};

export type OpenFileDialogOptions = {
  title?: string;
  defaultPath?: string;
  filters?: FileFilter[];
};

export type OpenDirectoryDialogOptions = {
  title?: string;
  defaultPath?: string;
};

export type SaveFileDialogOptions = {
  title?: string;
  defaultPath?: string;
  filters?: FileFilter[];
  defaultFilename?: string;
};

/** 与 SolidWorks 插件 CommandBridgeServer 的 JSON 行协议一致 */
export type SwCommandBridgePayload = Record<string, unknown> & {
  action: string;
};

/** 与插件 BridgeMcpToolInfo 对齐 */
export type SwMcpToolInfo = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

/** 与 cad_plugin CadCommandBridge HTTP 桥一致 */
export type CadCommandBridgePayload = Record<string, unknown> & {
  action: string;
};

export type CadCommandBridgeResult = {
  success: boolean;
  message: string;
  commands?: unknown[];
  activeDocumentPath?: string;
  output?: string;
};

/** 与 ptools command_bridge 的 JSON 协议一致（SW 桥子集） */
export type PtoolsCommandBridgePayload = Record<string, unknown> & {
  action: string;
};

export type PtoolsCommandBridgeResult = {
  success: boolean;
  message: string;
  commands?: unknown[];
  searchResults?: unknown[];
  exitCode?: number;
  output?: string;
};

export type ShellRunRequest = {
  commandId: string;
};

export type VirtualTouchpadInput =
  | { kind: "move"; dx: number; dy: number }
  | { kind: "click"; button: "left" | "middle" | "right" }
  | { kind: "down"; button: "left" | "middle" | "right" }
  | { kind: "up"; button: "left" | "middle" | "right" }
  | { kind: "wheel"; delta: number };

export type ShellRunResult = {
  success: boolean;
  message: string;
  output?: string;
  exitCode?: number;
  /** 长驻进程已在新终端窗口启动 */
  detached?: boolean;
};

/** KiraAI 镜像下载进度（kira:download-progress 推送） */
export type KiraDownloadProgress = {
  phase: "clone" | "done";
  /** 当前尝试的下载地址（镜像或直连） */
  url: string;
  /** 克隆进度百分比（0-100，未知时省略） */
  percent?: number;
  message: string;
};

/** PA_Agent 运行状态（PowerShell 按进程命令行/可执行路径匹配 PA_Agent 的 python 引导进程） */
export type PaAgentStatus = {
  running: boolean;
  /** 匹配到的 python 引导进程 PID（真正的 GUI 是它派生的子进程，不在列表里） */
  pids: number[];
  /** 项目目录已部署（同时存在 run.py 与 .venv\Scripts\python.exe） */
  installed: boolean;
  projectDir: string;
  pythonPath: string;
  logPath: string;
};

export type DistributionBuildResult = {
  success: boolean;
  message: string;
  zipPath?: string;
};

/** 与插件 BridgePartBomUnitRow 对齐：零件 BOM（喷漆单位）粒度明细行 */
export type BridgePartBomUnitRow = {
  partName: string;
  quantity: number;
  dimension: string;
  /** 钣金 / 方管 / 机加 / 外购 / 焊接件 / 组合件 / 装配体 / 其他… */
  categoryGroup: string;
  /** 喷漆 / 非喷漆 */
  paintStatus: string;
  paintColor: string;
  /** 所属整机分组（空 = 未分段），与 bom_workflow.db 记录口径一致 */
  sectionName: string;
  /** 焊接/喷漆装配体收起的内部子件数 */
  childCount: number;
  partPath?: string;
};

/** 与插件 BridgePartCategoryOverrideRow 对齐：零件类别人工覆盖行（bom_workflow.db） */
export type BridgePartCategoryOverrideRow = {
  partName: string;
  partPath?: string;
  /** 钣金件 / 管件 / 机加件 / 外购件 / 组合件 / 其他 */
  category: string;
  updatedAt?: string;
};

/** 与插件 BridgeAssemblyGlbComponentRow 对齐：export_assembly_glb 装配树组件行 */
export type AssemblyGlbComponentRow = {
  componentName: string;
  componentPath: string;
  isSubAssembly: boolean;
};

export type SwCommandBridgeResult = {
  success: boolean;
  message: string;
  workProjectsXml?: string;
  boundAssemblyPath?: string;
  /** refresh_part_drawing_status、get_active_assembly_path */
  assemblyPath?: string;
  /** export_assembly_glb：整机 GLB 缓存路径（自选下料页 3D 点选用） */
  assemblyGlbPath?: string;
  /** export_assembly_glb：装配树全量组件行（GLB 节点名 ↔ BOM 行名映射对照） */
  assemblyGlbComponentRows?: AssemblyGlbComponentRow[];
  /** ai_get_active_assembly_name */
  assemblyName?: string;
  /** get_active_document_path：当前活动已保存文档 */
  activeDocumentPath?: string;
  /** 如 ".sldprt" | ".sldasm" | ".slddrw" */
  activeDocumentExtension?: string;
  activeDocumentFileName?: string;
  partDrawingRows?: PartDrawingRow[];
  /** refresh_part_bom_unit_rows：零件 BOM（喷漆单位）粒度明细行，焊接/喷漆装配体整件一行 */
  partBomUnitRows?: BridgePartBomUnitRow[];
  /** list_part_category_overrides：零件类别人工覆盖行 */
  partCategoryOverrides?: BridgePartCategoryOverrideRow[];
  /** scan_drawing_tolerances / list_drawing_tolerances：工程图尺寸公差记录行 */
  drawingToleranceRows?: DrawingToleranceRow[];
  /** scan/list_drawing_tolerances：公差库 SQLite 路径 */
  drawingToleranceDbPath?: string;
  /** list_assembly_part_file_paths：装配体 BOM 零件与工程图磁盘路径 */
  assemblyPartFileRows?: AssemblyPartFileRow[];
  /** read_part_drawing_status_latest：对应插件 JSON 的 updatedAt（毫秒）；落盘路径见 partDrawingStatusPaths.ts */
  partDrawingSnapshotUpdatedAt?: number;
  /** read_mate_annotations_latest：已注册配合行 */
  registeredMateRows?: RegisteredMateRow[];
  /** read_mate_annotations_latest：配合标注 JSON updatedAt（毫秒） */
  mateAnnotationSnapshotUpdatedAt?: number;
  /** 当前/选中的配合模板 id */
  templateId?: string;
  /** 当前/选中的配合模板名称 */
  templateName?: string;
  /** 当前选中的配合模板 id（列表接口） */
  selectedTemplateId?: string;
  /** list_mate_annotation_templates：模板摘要行 */
  mateTemplateRows?: MateTemplateRow[];
  /** list_topology_part_categories */
  topologyPartCategoryTypes?: string[];
  /** list_topology_part_categories：含缩略图的类型汇总 */
  topologyPartCategorySummaries?: TopologyPartCategorySummary[];
  /** list_mate_template_part_topology / bind / register */
  topologyPartRows?: MateTemplatePartTopologyRow[];
  /** list_topology_registered_parts */
  topologyRegisteredParts?: TopologyRegisteredPartRow[];
  /** list_dimension_change_records */
  dimensionChangeRecords?: DimensionChangeRecordRow[];
  /** check_dimension_changes */
  dimensionChangeHits?: DimensionChangeHitRow[];
  /** export_topology_training_dataset */
  topologyTrainingExportPath?: string;
  /** sample_assembly_mate_point_cloud_preview：装配体各零件点云 */
  assemblyComponentPointClouds?: AssemblyComponentPointCloudRow[];
  /** sample_part_face_point_cloud：当前零件各面点云 */
  partFaceCloudRows?: PartFaceCloudRow[];
  /** sample_part_face_point_cloud：面名称补全 */
  partFaceLabelVocabulary?: string[];
  /** list_part_face_label_catalog：面名称类别及上下公差 */
  partFaceCategoryRows?: {
    name: string;
    toleranceUpper?: number | null;
    toleranceLower?: number | null;
    toleranceText: string;
  }[];
  /** list_part_face_label_catalog：已标注面名称的零件 */
  partFaceLabeledParts?: PartFaceLabeledPartRow[];
  /** list_assembly_mates：当前装配体特征树配合 */
  assemblyMateRows?: AssemblyMateRow[];
  /** read_bom_export_history_latest：BOM 导出历史行 */
  bomExportHistoryEntries?: unknown[];
  /** read_bom_export_history_latest：AppData JSON updatedAt（毫秒） */
  bomExportHistoryUpdatedAt?: number;
  /** read_part_drawing_dimensions：出图尺寸历史行 */
  partDrawingDimensionRows?: unknown[];
  /** read_part_drawing_dimensions：SQLite 路径 */
  partDrawingDimensionDbPath?: string;
  /** export_part_drawing_dimensions_bom_excel：已写入的 Excel 路径 */
  partDrawingDimensionExportPath?: string;
  /** export_assembly_refresh_records_excel：已写入的 Excel 路径 */
  assemblyRefreshRecordExportPath?: string;
  /** read/export_assembly_refresh_records：SQLite 路径 */
  assemblyRefreshRecordDbPath?: string;
  /** drw2dwg / opendwg 等：工程图主文件名（无扩展名），供渲染进程按 BOM 名称匹配后标「已出图」 */
  partDrawingMarkDrawnHints?: string[];
  /** query_current_part_category_type：与 BOM「类别」列一致（钣金件/钣金件展开错误/管件/机加件/组合件/其他） */
  partCategoryType?: string;
  /** query_current_part_category_type：拓扑库用户「零件类别」标注（如方管），无则省略 */
  topologyAnnotatedPartCategory?: string;
  /** query_current_part_category_type：钣金为展开尺寸，其它为规格尺寸 */
  bomPartDimensionDisplay?: string;
  /** query_current_part_category_type：目标零件是否已在拓扑库建档 */
  topologyPartRegistered?: boolean;
  /** query_current_part_category_type：解析到的零件完整路径 */
  resolvedPartPath?: string;
  /** query_current_part_category_type：零件文件名（无扩展名） */
  resolvedPartName?: string;
  /** apply_fixed_beam_equations：需打开 AI 尺寸映射 */
  needsDimensionMapping?: boolean;
  /** apply_fixed_beam_equations：dimension / equation */
  fixedBeamApplyMode?: string;
  fixedBeamEquationUpdates?: unknown[];
  /** 桥接抑制 SW 弹窗时收集的提示，由 TS 端 toast 展示 */
  userMessages?: string[];
  /** read_refresh_plan_progress：刷新模型 plan 窗口进度 */
  progress?: unknown;
  /** get_plugin_host_info：loader / legacy-single-dll */
  pluginHostMode?: string;
  /** get_plugin_host_info：当前业务 DLL 版本 */
  pluginVersion?: string;
  pluginLoaderPath?: string;
  pluginCorePath?: string;
  pluginLoaderBuildTime?: string;
  pluginCoreBuildTime?: string;
  commands?: unknown[];
  actions?: unknown[];
  equations?: unknown[];
  tools?: SwMcpToolInfo[];
  /** insert_assembly_component */
  insertedComponentName?: string;
  insertedComponentPath?: string;
  /** pack_assembly */
  packAndGoDestinationPath?: string;
  packAndGoFileCount?: number;
  /** pack_model：已复制的同级输出文件夹名（钣金/方管） */
  copiedOutputFolders?: string[];
  /** pack_model：装配体同级缺失、已跳过复制的输出文件夹名 */
  missingOutputFolders?: string[];
  /** pack_model：打包后生成的 zip 完整路径 */
  zipPath?: string;
  /** capture_active_view / visualize_mate_faces：当前图形窗口 PNG 或配合面历史 PNG */
  screenshotPath?: string;
  screenshotDataUrl?: string;
  /** copy_mated_component_adjacent：预览阶段返回的装配计划 ID；确认时原样携带 */
  copyPlanId?: string;
  /** copy_mated_component_adjacent：预览阶段为 true，必须核对拟安装面后确认 */
  needsConfirmation?: boolean;
  /** copy_mated_component_adjacent：装配计划逐行说明 */
  assemblyPlanLines?: string[];
  /** export_dimension_visual：模型 GLB 缓存路径（尺寸标注几何与其同一模型坐标系） */
  dimensionVisualGlbPath?: string;
  /** export_dimension_visual：逐尺寸可视化几何行（画线/画点/画区域，模型空间米） */
  dimensionVisualRows?: Array<{
    dimensionFullName: string;
    label: string;
    colorHex: string;
    valueText: string;
    featureName: string;
    matchLevel: string;
    geometryType: string;
    lines?: number[][];
    points?: number[][];
    labelAnchor?: number[];
    regionVertices?: number[][];
    regionIndices?: number[];
    error?: string;
  }>;
  mateFaceVisualPreviews?: Array<{
    mateName: string;
    mateType: string;
    componentNames: string[];
    highlightedComponent: string;
    screenshotDataUrl: string;
  }>;
  mateFaceVisualHistoryId?: string;
  mateFaceVisualPartPngs?: Array<{
    componentName: string;
    previewPng: string;
    faceCount: number;
  }>;
  mateFaceVisualHistoryRows?: Array<{
    id: string;
    createdAt: string;
    source: string;
    keyword: string;
    assemblyPath: string;
    previewPng: string;
    entityCount: number;
    summary: string;
    partPngs?: Array<{
      componentName: string;
      previewPng: string;
      faceCount: number;
    }>;
  }>;
  /** visualize_mate_faces：配合实体点云与着色 */
  mateFaceVisualRows?: Array<{
    mateName: string;
    mateType: string;
    componentName: string;
    componentPath: string;
    entityType: string;
    colorHex: string;
    colored: boolean;
    pointCount: number;
    points?: number[][];
    meshVertices?: number[][];
    meshIndices?: number[];
    loops?: Array<{ isOuter?: boolean; points?: number[][] }>;
  }>;
};

export type DetachedWindowBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** 某主导航页对应的独立浮窗状态（主进程 BrowserWindow） */
export type DetachedWindowStatus = {
  open: boolean;
  orbCollapsed?: boolean;
  popupOpen?: boolean;
  visible?: boolean;
};

export type DetachedWindowStatusEvent = DetachedWindowStatus & {
  tab: string;
};

export type OpenAtLoginSettings = {
  enabled: boolean;
  /** Windows 开发态经 Startup 文件夹快捷方式；其它为 Electron loginItem */
  via?: "startupShortcut" | "loginItem";
  startupShortcutPath?: string | null;
};

/** Git 每日定时 push：调度配置（小时/分钟，24h 本地时区） */
export type GitPushScheduleConfig = {
  enabled: boolean;
  /** 0–23，本地时区 */
  hour: number;
  /** 0–59，本地时区 */
  minute: number;
};

/** Git 每日定时 push：单次运行记录 */
export type GitPushScheduleRunLog = {
  timestamp: number;
  success: boolean;
  message: string;
  /** 执行的 git 操作；旧版历史没有此字段时按 push 兼容处理 */
  operation?: "push" | "pull";
  /** 是否由定时触发；false 为手动 */
  scheduled: boolean;
  output?: string;
};

/** Git 每日定时 push：完整状态（前端拉取 / 订阅） */
export type GitPushScheduleStatus = {
  config: GitPushScheduleConfig;
  running: boolean;
  /** 最近若干次运行（最新在前，最多 20 条） */
  history: GitPushScheduleRunLog[];
  /** 下次预定运行时间（epoch ms），enabled=false 时为 null */
  nextRunAt: number | null;
  /** git 工作区根目录（用于提示用户） */
  repoRoot: string;
};

/** 本地代码与远程 origin 分支的领先/落后状态（git fetch + rev-list 检测） */
export type GitBehindStatus = {
  /** 检测是否成功执行（离线 / 无 origin / 无分支时为 false，此时无法判断落后） */
  ok: boolean;
  /** 当前分支名（分离 HEAD 时为空串） */
  branch: string;
  /** 落后远程的提交数（HEAD..origin/branch） */
  behind: number;
  /** 领先远程的提交数（origin/branch..HEAD） */
  ahead: number;
  /** 检测失败原因（ok=true 时为空） */
  message: string;
  /** 本次检测完成时间（epoch ms） */
  checkedAt: number;
};

export type CodeSyncRole = "source" | "copy";

// ---------------------------------------------------------------------------
// 「电脑状态」fleet：每台运行工作项目助手的电脑定时上报心跳（名称 + git 版本 +
// 最近执行的命令），chat-proxy 集中登记；页面可远程下发 git pull 命令。
// ---------------------------------------------------------------------------

/** 本机最近一条 AI 工作流命令/事件（来自 my_data/ai_workflow_runs/calls.jsonl 尾部） */
export type FleetActivityEntry = {
  ts: number;
  kind?: "call" | "event";
  /** kind=call：SolidWorks 桥 action 名 */
  action?: string;
  /** kind=event：start / ai / end / note */
  event?: string;
  wfNum?: number;
  wfStep?: string;
  success?: boolean;
  note?: string;
};

/** 本机 git 版本快照（behind/ahead 为缓存值，最多落后约 3 分钟） */
export type FleetGitSnapshot = {
  ok: boolean;
  message: string;
  branch: string;
  commit: string;
  /** 未提交修改文件数（不含 untracked） */
  dirtyCount: number;
  behind: number;
  ahead: number;
};

/** 一次心跳携带的本机完整状态 */
export type FleetHeartbeatStatus = {
  /** 电脑名称（Windows 系统计算机名），同时作为机器唯一 id */
  name: string;
  platform: string;
  appVersion: string;
  repoRoot: string;
  git: FleetGitSnapshot;
  /** 最近执行的命令（旧→新，最多 10 条） */
  activity: FleetActivityEntry[];
  pullRunning: boolean;
  pushRunning: boolean;
  /** 本机 chat-proxy 的局域网地址（如 http://192.168.1.3:8787）。
   *  空/缺省 = 本机接口未运行或仅回环监听，其他电脑无法把数据接口切到这台。 */
  lanUrls?: string[];
  ts: number;
};

/** chat-proxy 下发给本机的远程命令 */
export type FleetCommand = {
  cmdId: string;
  /** 目前仅支持 "git-pull" */
  cmd: string;
  requestedAt: number;
};

/** 本机执行完远程命令后的回报 */
export type FleetCommandResult = {
  cmdId: string;
  cmd: string;
  ok: boolean;
  message: string;
  output?: string;
  finishedAt: number;
};

export type CodeSyncConfig = {
  role: CodeSyncRole;
  tunnelMachine: boolean;
  localPath: string;
  /** 源代码机的公网隧道地址，例如 https://xxx.trycloudflare.com */
  peerUrl: string;
  projectId: string;
  token: string;
  enabled: boolean;
};

/** 一次同步可撤回的文件动作 */
export type CodeSyncHistoryFileAction = "modify" | "create";

/** 同步历史条目（最新在前），用于撤回上一步或还原到某步之前 */
export type CodeSyncHistoryEntry = {
  id: string;
  at: number;
  role: CodeSyncRole;
  fileCount: number;
  files: string[];
  label: string;
};

export type CodeSyncStatus = {
  config: CodeSyncConfig;
  running: boolean;
  lastRunAt: number | null;
  lastSuccess: boolean | null;
  lastMessage: string;
  pendingFiles: number | null;
  pendingMessage: string | null;
  history: CodeSyncHistoryEntry[];
};

export type AppPathName =
  | "home"
  | "appData"
  | "userData"
  | "sessionData"
  | "temp"
  | "exe"
  | "module"
  | "desktop"
  | "documents"
  | "downloads"
  | "music"
  | "pictures"
  | "videos"
  | "recent"
  | "logs"
  | "crashDumps";

export type TodoTasksDbTaskRow = {
  id: string;
  title: string;
  note: string;
  imageDataUrl?: string;
  completed: boolean;
  awaitingConfirm: boolean;
  createdAt: number;
  completedAt?: number;
};

export type TodoTasksDbListResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  tasks: TodoTasksDbTaskRow[];
};

export type TodoTasksDbSaveResult = {
  success: boolean;
  message: string;
  dbPath?: string;
};

export type ExtraPartItemDbRow = {
  id: string;
  title: string;
  qty: number;
  note: string;
  imageDataUrl?: string;
  completed: boolean;
  createdAt: number;
  completedAt?: number;
};

export type ExtraPartItemListResult = {
  success: boolean;
  message: string;
  dbPath?: string;
  items: ExtraPartItemDbRow[];
};

export type ExtraPartItemSaveResult = {
  success: boolean;
  message: string;
  dbPath?: string;
};

export type YesterdayReviewCollectResult = {
  success: boolean;
  message: string;
  reviewDate: string;
  throughDate: string;
  reviewPeriodLabel: string;
  includeToday: boolean;
  newPartDrawingRows: Array<Record<string, unknown>>;
  newTopologyParts: Array<Record<string, unknown>>;
  newTodoTasks: TodoTasksDbTaskRow[];
  newWorkflowStatusChanges: Array<{
    orderFolder: string;
    partName: string;
    categoryGroup: string;
    productionStatus: string;
    changedAt: string;
  }>;
};

/** t-startup.log（t.ps1 一体化启动脚本输出）的读取结果 */
export type TStartupLogReadResult = {
  /** 文件不存在时为 false（从未隐藏启动过 t.ps1） */
  exists: boolean;
  /** 按 BOM 自适应解码后的全文（UTF-16LE / UTF-8） */
  content: string;
  /** 最后写入时间（ms）；不存在时为 0 */
  mtimeMs: number;
  /** 文件字节数；不存在时为 0 */
  size: number;
};

/** 自绘底栏与 Windows 任务栏显隐 */
export type DesktopShellState = {
  nativeTaskbarHidden: boolean;
  platformSupported: boolean;
};

/** Windows 任务栏「固定到任务栏」里的快捷方式 */
export type TaskbarPinnedShortcut = {
  name: string;
  lnkPath: string;
  iconDataUrl: string;
  /** .lnk 指向的目标程序路径（C# 宿主提供；用于和已开窗口的 exePath 匹配合并图标） */
  target?: string;
};

/** 当前打开的顶层窗口，显示在自绘任务栏上 */
export type TaskbarOpenWindow = {
  hwnd: string;
  title: string;
  minimized: boolean;
  active: boolean;
  iconDataUrl: string;
  /** 窗口对应的 exe 路径（右键「固定在任务栏」用；Electron 版可能没有） */
  exePath?: string;
};

/** 自绘托盘里正在运行、并固定到通知区的图标 */
export type TaskbarTrayIcon = {
  id: string;
  name: string;
  iconDataUrl: string;
};

export type TaskbarBattery = {
  percent: number;
  charging: boolean;
  ac: boolean;
};

/** 系统主音量。percent 为 0–100 */
export type TaskbarVolume = {
  percent: number;
  muted: boolean;
};


/** 预加载脚本通过 contextBridge 暴露给渲染进程的 API */
export interface ElectronApi {
  readTextFile: (filePath: string) => Promise<string>;
  /** Base64 编码的二进制文件内容（不含 data: 前缀）。 */
  readBinaryFile: (filePath: string) => Promise<string>;
  writeTextFile: (filePath: string, content: string, encoding?: "utf8" | "gbk") => Promise<void>;
  readPluginLogs: () => Promise<unknown[]>;
  clearPluginLogs: () => Promise<void>;
  /** 读取 t.ps1 启动日志 t-startup.log（独立于 SW 插件日志） */
  readTStartupLog: () => Promise<TStartupLogReadResult>;
  /** 清空 t-startup.log；t.ps1 仍在运行握着句柄时可能失败 */
  clearTStartupLog: () => Promise<{ ok: boolean; error?: string }>;
  /** Base64 编码的文件内容（不含 data: 前缀） */
  writeBinaryFile: (filePath: string, base64Content: string) => Promise<void>;
  pathExists: (filePath: string) => Promise<boolean>;
  /** 文件 mtime/size 快照（.f3d.json 保存前 CAS）；不存在时 exists=false */
  statFile: (filePath: string) => Promise<{ exists: boolean; mtimeMs: number; size: number }>;
  readdir: (
    dirPath: string,
    options?: { extension?: string; withFileTypes?: boolean },
  ) => Promise<{
    success: boolean;
    message: string;
    names: string[];
    /** withFileTypes=true 时返回，names 同序；标记每项是否为子目录 */
    entries?: Array<{ name: string; isDirectory: boolean }>;
  }>;
  /** 删除磁盘文件（仅文件，不删目录；已不存在的路径视为成功）。 */
  deleteFiles: (filePaths: string[]) => Promise<{
    success: boolean;
    message: string;
    deleted: string[];
    errors: Array<{ path: string; message: string }>;
  }>;
  /** 在 parent 下创建唯一子文件夹名（重名则加 (2)、(3)…），返回绝对路径 */
  mkdirUniqueChild: (
    parentDir: string,
    baseName: string,
  ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
  /** 将订单磁盘文件夹重命名为与订单名称一致（重名则加 (2)…），成功返回新绝对路径 */
  renameOrderDirectory: (
    oldPath: string,
    newOrderName: string,
  ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
  pathJoin: (...segments: string[]) => Promise<string>;
  openFile: (options?: OpenFileDialogOptions) => Promise<string | null>;
  openFiles: (options?: OpenFileDialogOptions) => Promise<string[]>;
  /** 拖放/选择器中的 File → 磁盘绝对路径（Electron 32+ 替代 File.path） */
  getPathForFile: (file: File) => string;
  openDirectory: (options?: OpenDirectoryDialogOptions) => Promise<string | null>;
  saveFile: (options?: SaveFileDialogOptions) => Promise<string | null>;
  getPath: (name: AppPathName) => Promise<string>;
  /** 本机计算机名（Windows 系统属性里的设备名称），用于电脑监控操作记录标注调用来源 */
  getComputerName: () => Promise<string>;
  /** 重新启动 Electron，加载新的主进程、预加载脚本和前端资源。 */
  relaunchApp: () => Promise<void>;
  /** 查询 GLM / Cursor / GPT 套餐、日、周余量（本机登录态，不回传密钥） */
  queryPlanQuotas: () => Promise<import("./planQuotaTypes").PlanQuotaResponse>;
  /** KiraAI 自动登录：读本机访问令牌换 WebUI JWT */
  kiraAutoLogin: () => Promise<{ jwt?: string; error?: string }>;
  /** 后台无窗口启动 KiraAI（venv python main.py --disable-webui-auth）；日志写入项目 data/kira_assistant.log */
  kiraStart: (payload?: { projectPath?: string }) => Promise<ShellRunResult>;
  /** 重启 KiraAI：结束监听 WebUI 端口的进程树，等端口释放后按 kiraStart 同样方式重新拉起 */
  kiraRestart: (payload?: { projectPath?: string }) => Promise<ShellRunResult>;
  /** 读取工作助手后台启动的 KiraAI 进程日志 */
  kiraReadLog: (payload?: { projectPath?: string }) => Promise<TStartupLogReadResult & { path?: string }>;
  /** 清空 kira_assistant.log（进程仍在写时可能失败） */
  kiraClearLog: (payload?: { projectPath?: string }) => Promise<{ ok: boolean; error?: string }>;
  /** 镜像下载 KiraAI：git clone 官方仓库到指定文件夹下的 KiraAI 子目录，依次尝试加速镜像 */
  kiraDownload: (
    payload?: { parentDir?: string },
  ) => Promise<ShellRunResult & { projectPath?: string }>;
  /** 镜像下载进度推送（kiraDownload 进行期间），返回退订函数 */
  onKiraDownloadProgress: (
    listener: (progress: KiraDownloadProgress) => void,
  ) => () => void;
  /** 后台无窗口启动 PA_Agent（.venv python run.py）；日志写入项目 data/pa_agent_launcher.log */
  paAgentStart: () => Promise<ShellRunResult>;
  /** 停止 PA_Agent：结束所有匹配 PA_Agent 的 python 引导进程及其子进程树 */
  paAgentStop: () => Promise<ShellRunResult>;
  /** 查询 PA_Agent 运行状态（进程 PID、部署情况、日志路径） */
  paAgentStatus: () => Promise<PaAgentStatus>;
  /** 读取 PA_Agent 启动日志（data/pa_agent_launcher.log） */
  paAgentReadLog: () => Promise<TStartupLogReadResult & { path?: string }>;
  /** 清空 pa_agent_launcher.log（进程仍在写时可能失败） */
  paAgentClearLog: () => Promise<{ ok: boolean; error?: string }>;
  /** Chili3D 本地静态服务：托管 chili3d 的 dist 产物（不改其源码），供内嵌页面从固定端口加载；同目录幂等，异目录重启 */
  chili3dServe: (payload?: { projectPath?: string }) => Promise<ShellRunResult>;
  /** 是否已配置开机自启（Windows 开发态为 Startup 快捷方式 → boot-start.ps1） */
  getOpenAtLogin: () => Promise<OpenAtLoginSettings>;
  setOpenAtLogin: (enabled: boolean) => Promise<OpenAtLoginSettings>;
  /** Windows：在桌面生成「工作项目助手」快捷方式（powershell -File t.ps1 一体化启动），返回 .lnk 路径 */
  createDesktopShortcut: () => Promise<string>;
  openPath: (filePath: string) => Promise<string | null>;
  /** 用 acad.exe/COM 打开 DXF 一次并 ZoomExtents（冷启动不走 ShellExecute） */
  openCadDxfCentered: (filePath: string) => Promise<string | null>;
  /** 用系统默认浏览器打开 http(s) 外链（不走 Electron 内置窗口） */
  openExternalUrl: (
    url: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  showItemInFolder: (fullPath: string) => Promise<void>;
  /** Windows：将磁盘文件复制到剪贴板（可粘贴到资源管理器等） */
  copyFilesToClipboard: (
    filePaths: string[],
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** 构建分发包并把生成的 ZIP 复制到剪贴板（仅 Windows） */
  buildDistributionAndCopy: () => Promise<DistributionBuildResult>;
  /** 经主进程 HTTP 调用 SolidWorks 插件命令桥（仅 Windows；默认 127.0.0.1:8789） */
  swCommandBridge: (payload: SwCommandBridgePayload) => Promise<SwCommandBridgeResult>;
  /** 经主进程 HTTP 调用 ptools Python 命令桥（默认 127.0.0.1:8790） */
  ptoolsCommandBridge: (
    payload: PtoolsCommandBridgePayload,
  ) => Promise<PtoolsCommandBridgeResult>;
  /** 后台启动 ptools 命令桥（python -m ptools.command_bridge_server） */
  startPtoolsCommandBridge: () => Promise<ShellRunResult>;
  /** 经主进程执行 launch.json 对齐的 Shell 快捷命令（git、Jupyter 等） */
  runShellCommand: (request: ShellRunRequest) => Promise<ShellRunResult>;
  /** 经主进程 HTTP 调用 AutoCAD cad_plugin 命令桥（默认 127.0.0.1:8792） */
  cadCommandBridge: (
    payload: CadCommandBridgePayload,
  ) => Promise<CadCommandBridgeResult>;
  /** 从插件 HTTP 桥 POST /api/sw-command-drain（与 swCommandBridge 同基址、环境变量 SW_PLUGIN_BRIDGE_URL） */
  swToolbarDrain: () => Promise<string[]>;
  /** 应用数据目录下 app-cache，与浏览器存储隔离 */
  readAppCacheKey: (key: string) => Promise<string | null>;
  writeAppCacheKey: (key: string, content: string) => Promise<void>;
  removeAppCacheKey: (key: string) => Promise<void>;
  /** CAD 几何拓扑图案 SQLite 持久化（每行 payload 为一个 StoredPattern JSON） */
  listCadGeometryPatterns: () => Promise<{ success: boolean; patterns: string[]; message?: string }>;
  saveCadGeometryPattern: (payload: string) => Promise<{ success: boolean; message?: string }>;
  removeCadGeometryPattern: (signature: string) => Promise<{ success: boolean; message?: string }>;
  /** 新开桌面浮游球（拖出标签栏 / 「独立浮窗」）；autoReview 则直接开带标题栏弹窗 */
  openDetachedWindow: (
    initialTab: string,
    options?: {
      autoReview?: boolean;
      mode?: "float" | "popup";
      /** 流程大厅子页：tables | material | catalog | partBom */
      hallTab?: string;
      /** hallTab=partBom 时打开指定订单零件 BOM */
      excelPath?: string;
      assemblyPath?: string;
      orderFolderName?: string;
      exportType?: string;
      /** 备料计算：打开某整机零件对照弹窗 */
      prepMachineName?: string;
      prepOrderFolderName?: string;
      targetUnits?: string;
    },
  ) => Promise<void>;
  /** 浮游球点击：打开对应页的系统标题栏弹窗 */
  openDetachedPopup: (
    initialTab: string,
    options?: {
      autoReview?: boolean;
      hallTab?: string;
      excelPath?: string;
      assemblyPath?: string;
      orderFolderName?: string;
      exportType?: string;
      prepMachineName?: string;
      prepOrderFolderName?: string;
      targetUnits?: string;
      /** Kira 对话专用：只带输入框的迷你浮窗 */
      mini?: boolean;
    },
  ) => Promise<void>;
  /** 附属窗口：展开面板 ↔ 桌面圆球浮窗（可选传入收起前的 bounds） */
  setDetachedWindowOrbMode: (
    collapsed: boolean,
    bounds?: DetachedWindowBounds,
  ) => Promise<DetachedWindowBounds | null>;
  /** 读取当前附属窗口外框尺寸 */
  getDetachedWindowBounds: () => Promise<DetachedWindowBounds | null>;
  /** 拖动桌面圆球时移动窗口 */
  moveDetachedWindowBy: (deltaX: number, deltaY: number) => Promise<void>;
  /** 查询某主导航页是否已有独立浮窗 */
  getDetachedWindowStatus: (tab: string) => Promise<DetachedWindowStatus>;
  /** 关闭某主导航页对应的独立浮窗（已打开则聚焦，不重复创建） */
  closeDetachedWindow: (tab: string) => Promise<void>;
  /** 在独立浮窗内关闭自身 */
  closeCurrentDetachedWindow: () => Promise<void>;
  /** 外部程序抢焦后，把键盘焦点还给当前窗口渲染进程（Windows 输入框失灵时用） */
  focusRenderer: () => Promise<void>;
  /** 调整主窗口宽度（正数变宽、负数变窄），用于展开/收起插件日志面板时补偿宽度 */
  adjustMainWindowWidth: (delta: number) => Promise<void>;
  /** 查询当前窗口是否置顶 */
  getWindowAlwaysOnTop: () => Promise<boolean>;
  /** 切换当前窗口置顶（返回置顶后的最新状态） */
  setWindowAlwaysOnTop: (on: boolean) => Promise<boolean>;
  /** 订阅独立浮窗开/关/收起状态（返回取消订阅函数） */
  onDetachedWindowStatusChanged: (
    listener: (event: DetachedWindowStatusEvent) => void,
  ) => () => void;
  /** 插件落盘 part_drawing_status_latest.json 变更（SW 右键 newdrw 等，不经命令桥） */
  onPartDrawingStatusCacheUpdated: (listener: () => void) => () => void;
  /** 读取出图尺寸 SQLite（默认 E:\\my_data\\part_drawing_dimensions.db） */
  queryPartDrawingDimensions: (options?: {
    dbPath?: string;
    search?: string;
    limit?: number;
  }) => Promise<PartDrawingDimensionQueryResult>;
  exportPartDrawingDimensionsBomExcel: (options: {
    excelPath: string;
    dbPath?: string;
    search?: string;
    limit?: number;
  }) => Promise<PartDrawingDimensionExportResult>;
  updatePartDrawingDimensionQuantity: (options: {
    id: number;
    quantity: number;
    dbPath?: string;
  }) => Promise<PartDrawingDimensionUpdateQuantityResult>;
  updatePartDrawingDimensionIsCut: (options: {
    id: number;
    isCut: boolean;
    dbPath?: string;
  }) => Promise<PartDrawingDimensionUpdateIsCutResult>;
  getPartDrawingDimensionThumbnail: (options: {
    id: number;
    dbPath?: string;
  }) => Promise<{ success: boolean; message: string; base64?: string }>;
  exportAssemblyRefreshRecordsExcel: (options: {
    excelPath: string;
    dbPath?: string;
    search?: string;
    limit?: number;
  }) => Promise<AssemblyRefreshRecordExportResult>;
  queryAssemblyRefreshRecords: (options?: {
    dbPath?: string;
    search?: string;
    limit?: number;
  }) => Promise<AssemblyRefreshRecordQueryResult>;
  exportRollerBom: (options: {
    excelPath: string;
    /** 装配体名（写首行合并标题，与喷漆 BOM 一致；空 = 不写标题行） */
    assemblyName?: string;
    rows: {
      partName: string;
      partType: string;
      dimension: string;
      quantity: string;
      /** 所属整机分组（空/「全部」= 未分段）；有整机时在同一页内按整机写合并分组行（喷漆 BOM 口径） */
      sectionName?: string;
      /** 零件缩略图 PNG base64（空 = 无图）；主进程嵌入 Excel 缩略图列 */
      thumbnailBase64?: string;
    }[];
  }) => Promise<{ success: boolean; message: string; excelPath?: string }>;
  copyFile: (options: {
    sourcePath: string;
    destPath: string;
  }) => Promise<{ success: boolean; message: string; destPath?: string }>;
  /** 读取本地 .xlsx 首个工作表，供流程大厅等弹窗预览 */
  readExcelPreview: (options: {
    filePath: string;
    maxRows?: number;
  }) => Promise<ExcelPreviewResult>;
  /** 流程大厅：按 Excel 路径读 BOM 明细（E:\\my_data\\bom_workflow.db） */
  queryBomWorkflowByExcel: (options: {
    excelPath: string;
    dbPath?: string;
  }) => Promise<BomWorkflowQueryResult>;
  queryBomWorkflowByAssembly: (options: {
    assemblyPath: string;
    exportType?: string;
    dbPath?: string;
  }) => Promise<BomWorkflowQueryResult>;
  /** 单次打开 DB：按装配体 + 多种 exportType / Excel 路径查 BOM 明细 */
  queryBomWorkflowDetail: (options: {
    assemblyPath: string;
    excelPaths?: string[];
    exportTypes?: string[];
    dbPath?: string;
  }) => Promise<BomWorkflowQueryResult>;
  /** 流程大厅：从 Excel 导入/刷新 BOM 明细到数据库 */
  syncBomWorkflowFromExcel: (options: {
    excelPath: string;
    assemblyPath: string;
    exportType: string;
    assemblyDisplayName?: string;
    dbPath?: string;
  }) => Promise<BomWorkflowQueryResult>;
  updateBomWorkflowProductionStatus: (options: {
    itemId: number;
    categoryGroup: string;
    productionStatus: string;
    dbPath?: string;
  }) => Promise<BomWorkflowUpdateResult>;
  markBomWorkflowCategoryStatus: (options: {
    exportId: number;
    categoryGroup: string;
    productionStatus?: string;
    dbPath?: string;
  }) => Promise<BomWorkflowUpdateResult>;
  /** 流程大厅：仅零件 BOM 表列表（含完成勾选与进度） */
  listPartBomExports: (options?: {
    dbPath?: string;
    includeCompleted?: boolean;
  }) => Promise<PartBomExportListResult>;
  /** 流程大厅：勾选/取消整张零件 BOM 表完成 */
  setBomExportWorkflowComplete: (options: {
    exportId?: number;
    excelPath?: string;
    assemblyPath?: string;
    exportType?: string;
    assemblyDisplayName?: string;
    workflowComplete: boolean;
    dbPath?: string;
  }) => Promise<BomWorkflowUpdateResult>;
  /** 备料：汇总所有未完成零件 BOM 的零件需求，并反查整机来源 */
  aggregateIncompletePartBom: (options?: {
    dbPath?: string;
    partNameKeyword?: string;
  }) => Promise<PartBomMaterialAggregateResult>;
  /** 整机目录：汇总未完成零件 BOM「目录」页整机，并反查订单来源 */
  aggregateIncompleteMachineCatalog: (options?: {
    dbPath?: string;
    machineNameKeyword?: string;
  }) => Promise<PartBomMachineCatalogAggregateResult>;
  /** 待做任务 SQLite（默认 E:\\my_data\\todo_tasks.db） */
  listTodoTasks: (options?: { dbPath?: string }) => Promise<TodoTasksDbListResult>;
  saveAllTodoTasks: (options: {
    dbPath?: string;
    tasks: unknown[];
  }) => Promise<TodoTasksDbSaveResult>;
  /** 多做零件清单 SQLite（默认 E:\\my_data\\extra_part_items.db） */
  listExtraPartItems: (options?: { dbPath?: string }) => Promise<ExtraPartItemListResult>;
  saveAllExtraPartItems: (options: {
    dbPath?: string;
    items: unknown[];
  }) => Promise<ExtraPartItemSaveResult>;
  /** 聚合复盘日出图/拓扑/流程大厅；待做任务为截止日往前 5 个自然日内仍未完成项 */
  collectYesterdayReview: (options?: {
    dateKey?: string;
    includeToday?: boolean;
    todoDbPath?: string;
    partDrawingDbPath?: string;
    topologyDbPath?: string;
    bomWorkflowDbPath?: string;
  }) => Promise<YesterdayReviewCollectResult>;
  /** Git 每日定时 push：读取当前状态（config + 上次/下次时间 + 历史） */
  getGitPushScheduleStatus: () => Promise<GitPushScheduleStatus>;
  /** Git 每日定时 push：更新定时配置（启用/时间） */
  setGitPushScheduleConfig: (
    config: Partial<GitPushScheduleConfig>,
  ) => Promise<GitPushScheduleStatus>;
  /** Git 每日定时 push：立即触发一次 push（独立按钮用；可选 commit 信息，空则默认 a）。
   * opts.shutdownAfter 为 true 时，push 成功后计划 60 秒后关机（shutdown /s /t 60，可取消）；push 失败不关机。 */
  triggerGitPushNow: (
    commitMessage?: string,
    opts?: { shutdownAfter?: boolean },
  ) => Promise<ShellRunResult>;
  /** 取消已计划的 Windows 关机（shutdown /a） */
  cancelSystemShutdown: () => Promise<ShellRunResult>;
  /** Git pull：立即拉取一次（与 push 按钮并列的独立按钮） */
  triggerGitPullNow: () => Promise<ShellRunResult>;
  /** 代码落后检测：fetch 远程后比较 HEAD 与 origin/当前分支（打开应用时用于头部提示） */
  getGitBehindStatus: () => Promise<GitBehindStatus>;
  /** 「电脑状态」：采集本机心跳状态（电脑名 + git 快照 + 最近执行的命令） */
  collectFleetHeartbeat: () => Promise<FleetHeartbeatStatus>;
  /** 「电脑状态」：执行 chat-proxy 下发的远程命令（目前仅 git-pull） */
  fleetExecuteCommand: (command: FleetCommand) => Promise<FleetCommandResult>;
  /** 订阅落后检测结果变化（pull / push 完成后主进程主动重新检测并广播） */
  onGitBehindChanged: (
    listener: (status: GitBehindStatus) => void,
  ) => () => void;
  /** 订阅状态变化（history 新增、running 翻转、config 变化） */
  onGitPushScheduleChanged: (
    listener: (status: GitPushScheduleStatus) => void,
  ) => () => void;
  getCodeSyncStatus: () => Promise<CodeSyncStatus>;
  setCodeSyncConfig: (
    patch: Partial<CodeSyncConfig>,
  ) => Promise<CodeSyncStatus>;
  triggerCodeSyncNow: () => Promise<ShellRunResult>;
  /** 撤回最近一次或指定步数/某条历史之前的同步 */
  undoCodeSync: (payload?: {
    steps?: number;
    sessionId?: string;
  }) => Promise<ShellRunResult>;
  refreshCodeSyncPending: () => Promise<number | null>;
  onCodeSyncChanged: (listener: (status: CodeSyncStatus) => void) => () => void;
  /** 自绘底栏状态：原生任务栏是否已被本应用隐藏 */
  getDesktopShellState: () => Promise<DesktopShellState>;
  /** 隐藏或恢复 Windows 原生任务栏。退出应用时会恢复，不改这里记下的偏好以外的系统设置。 */
  setNativeTaskbarHidden: (hidden: boolean) => Promise<ShellRunResult>;
  /** 在系统浏览器中打开助手首页 */
  toggleMainWindow: () => Promise<boolean>;
  /** 弹出页面菜单（菜单本身是一条底栏上的浮层，不是 Electron 内容窗） */
  togglePageMenu: () => Promise<void>;
  /** 用系统浏览器打开某个页面 */
  openAppPage: (tab: string) => Promise<ShellRunResult>;
  /** 把文本推到桌面字幕（desktop_subtitle.py，端口 8795；没在跑就拉起） */
  showDesktopSubtitle: (text: string) => Promise<ShellRunResult>;
  /** 读取 Windows 任务栏已固定的快捷方式 */
  listTaskbarShortcuts: () => Promise<TaskbarPinnedShortcut[]>;
  /** 打开一条任务栏快捷方式 */
  launchTaskbarShortcut: (lnkPath: string) => Promise<ShellRunResult>;
  /** 删除一条任务栏固定快捷方式（仅 C# 宿主实现；限 Quick Launch\User Pinned\TaskBar 内的 .lnk） */
  removeTaskbarShortcut?: (lnkPath: string) => Promise<ShellRunResult>;
  /** 任务栏原生小弹窗：单按钮提示（仅 C# 宿主实现；替代 window.confirm——会被全屏窗口挡住） */
  taskbarAlert?: (message: string) => Promise<ShellRunResult>;
  /** 任务栏原生小弹窗：取消/确定确认框，ok=是否点了确定（仅 C# 宿主实现） */
  taskbarConfirm?: (message: string) => Promise<ShellRunResult & { ok?: boolean }>;
  /** 当前打开的窗口 */
  listOpenWindows: () => Promise<TaskbarOpenWindow[]>;
  /** 自绘托盘图标 */
  listTrayIcons: () => Promise<TaskbarTrayIcon[]>;
  /** 点托盘图标：打开对应程序的窗口 */
  clickTrayIcon: (id: string) => Promise<ShellRunResult>;
  /** 托盘图标右键菜单（仅 C# 宿主实现）：原生弹「打开/关闭应用」，action= open|close|空（取消） */
  trayIconMenu?: () => Promise<ShellRunResult & { action?: string }>;
  /** 结束托盘图标对应应用的全部进程（右键菜单「关闭应用」，调用前先 taskbarConfirm） */
  closeTrayApp?: (id: string) => Promise<ShellRunResult>;
  /** 本机电量。没有电池时为 null */
  getTaskbarBattery: () => Promise<TaskbarBattery | null>;
  /** 系统主音量。读不到设备时为 null */
  getTaskbarVolume: () => Promise<TaskbarVolume | null>;
  /** 设置系统主音量（0–100）。大于 0 时会取消静音 */
  setTaskbarVolume: (percent: number) => Promise<TaskbarVolume | null>;
  /** 切换系统静音 */
  toggleTaskbarMute: () => Promise<TaskbarVolume | null>;
  /** 切换到该窗口；若它已在前台则最小化 */
  toggleOpenWindow: (hwnd: string) => Promise<ShellRunResult>;
  /** 关闭该窗口（右键任务栏窗口按钮；发 WM_CLOSE，程序走正常退出流程） */
  closeOpenWindow: (hwnd: string) => Promise<ShellRunResult>;
  /** 窗口按钮右键菜单（仅 C# 宿主实现）：原生弹「固定在任务栏/关闭窗口」，action= pin|close|空（取消）；
   *  canPin=false 时「固定在任务栏」置灰（窗口没有可固定的 exe 路径） */
  openWindowMenu?: (canPin: boolean) => Promise<ShellRunResult & { action?: string }>;
  /** 把窗口程序固定到任务栏快捷方式区（仅 C# 宿主实现；在 Quick Launch\User Pinned\TaskBar 建 .lnk） */
  pinTaskbarShortcut?: (exePath: string) => Promise<ShellRunResult>;
  /** 按 exe 路径启动一个新实例（窗口菜单「打开新窗口」；仅 C# 宿主实现） */
  launchExePath?: (exePath: string) => Promise<ShellRunResult>;
  /** 打开 Windows 蓝牙设置（仅 C# 宿主实现） */
  openBluetoothSettings?: () => Promise<ShellRunResult>;
  /** 蓝牙耳机状态（found=找到配对设备，connected=当前已连；仅 C# 宿主实现） */
  btHeadsetStatus?: () => Promise<{ found: boolean; connected: boolean; name: string }>;
  /** 蓝牙耳机连/断切换（仅 C# 宿主实现） */
  toggleBtHeadset?: () => Promise<{ found: boolean; connected: boolean; name: string }>;
  /** 蓝牙设备选择菜单：列出全部配对设备，点哪台切哪台（仅 C# 宿主实现） */
  btHeadsetMenu?: () => Promise<ShellRunResult>;
  /** 条当前形态（仅 C# 宿主实现）：strip=true 表示原生托盘条带正露在主屏右端，
   *  页面应藏掉自绘托盘图标和时钟，避免和真条带重复 */
  barInfo?: () => Promise<ShellRunResult & { strip?: boolean }>;
  /** 唤起或收起 Windows 触摸键盘 */
  toggleTouchKeyboard: () => Promise<ShellRunResult>;
  /** 一键熄屏：启动屏保并关闭显示器，动鼠标/键盘恢复（WebView2 宿主实现，Electron 下缺省） */
  sleepDisplay?: () => Promise<ShellRunResult>;
  /** 唤起或收起任务栏上方的虚拟触摸板 */
  toggleVirtualTouchpad: () => Promise<ShellRunResult & { open: boolean }>;
  /** 虚拟触摸板手势：相对移动、点击、滚轮 */
  sendVirtualTouchpad: (input: VirtualTouchpadInput) => void;
  onVirtualTouchpad: (listener: (open: boolean) => void) => () => void;
  /** 打开 Windows 任务管理器 */
  openTaskManager: () => Promise<ShellRunResult>;
  /** 打开/收起任务栏声音图标的音量调节弹窗；返回弹窗是否打开 */
  toggleVolumePopup: () => Promise<boolean>;
  /** 打开/收起任务栏「活跃度」挡位弹窗；返回弹窗是否打开 */
  toggleActivityPopup: () => Promise<boolean>;
  /** 打开 Windows 搜索（与任务栏搜索按钮相同） */
  openWindowsSearch: () => Promise<ShellRunResult>;
  /** 退出应用；退出前恢复 Windows 任务栏 */
  quitDesktopApp: () => Promise<void>;
  /** 弹出确认框后执行 git push，成功则 60 秒后关机 */
  confirmPushThenShutdown: () => Promise<ShellRunResult>;
  onDesktopShellChanged: (
    listener: (state: DesktopShellState) => void,
  ) => () => void;
  /** 按股票代码拉日线（前复权）。名称可空，空则用行情里的名称。 */
  fetchStockDaily: (code: string, name?: string) => Promise<import("./stock/types").StockDailyResult>;
  /** 挑股筛选：年报/季报盈利 + 大银行（内地+香港）近期增持（东方财富 F10）。 */
  fetchStockPickFilters: (code: string) => Promise<import("./stock/pickFilters").PickFilterResult>;
  /** 大资金动向：最近有没有大客户大手笔买入（龙虎榜/大宗交易/主力资金，东方财富）。 */
  fetchStockBigMoney: (code: string) => Promise<import("./stock/bigMoney").BigMoneyResult>;
}
