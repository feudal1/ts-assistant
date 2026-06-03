/** 与插件 WorkProjectTaskPaneControl / XmlSerializer 字段对齐 */
export interface WorkProjectItem {
  ProjectName: string;
  /** 项目是否已完成 */
  ProjectCompleted: boolean;
  ProjectAssemblyPath: string;
  /**
   * Electron：本项目在订单文件夹下的磁盘子目录（绝对路径）。
   * 重命名项目时同步改名；不写入 SolidWorks XML。
   */
  projectDiskPath?: string;
  RollerDrawing: string;
  RollerDrawingUpdatedAt: string;
  RollerFollowUp: string;
  PipeDrawing: string;
  PipeDrawingUpdatedAt: string;
  PipeFollowUp: string;
  SheetMetalDrawing: string;
  SheetMetalDrawingUpdatedAt: string;
  SheetMetalFollowUp: string;
  MachiningDrawing: string;
  MachiningDrawingUpdatedAt: string;
  MachiningFollowUp: string;
  PurchasedProcurement: string;
  PurchasedProcurementUpdatedAt: string;
  PurchasedFollowUp: string;
  BearingProcurement: string;
  BearingProcurementUpdatedAt: string;
  BearingFollowUp: string;
  TimingBeltProcurement: string;
  TimingBeltProcurementUpdatedAt: string;
  TimingBeltFollowUp: string;
  CylinderSelection: string;
  CylinderSelectionUpdatedAt: string;
  CylinderSelectionFollowUp: string;
  CountersinkMarkingDrawing: string;
  CountersinkMarkingDrawingUpdatedAt: string;
  CountersinkMarkingFollowUp: string;
}

export const emptyProjectItem = (name: string): WorkProjectItem => ({
  ProjectName: name,
  ProjectCompleted: false,
  ProjectAssemblyPath: "",
  RollerDrawing: "",
  RollerDrawingUpdatedAt: minDateTimeXml(),
  RollerFollowUp: "",
  PipeDrawing: "",
  PipeDrawingUpdatedAt: minDateTimeXml(),
  PipeFollowUp: "",
  SheetMetalDrawing: "",
  SheetMetalDrawingUpdatedAt: minDateTimeXml(),
  SheetMetalFollowUp: "",
  MachiningDrawing: "",
  MachiningDrawingUpdatedAt: minDateTimeXml(),
  MachiningFollowUp: "",
  PurchasedProcurement: "",
  PurchasedProcurementUpdatedAt: minDateTimeXml(),
  PurchasedFollowUp: "",
  BearingProcurement: "",
  BearingProcurementUpdatedAt: minDateTimeXml(),
  BearingFollowUp: "",
  TimingBeltProcurement: "",
  TimingBeltProcurementUpdatedAt: minDateTimeXml(),
  TimingBeltFollowUp: "",
  CylinderSelection: "",
  CylinderSelectionUpdatedAt: minDateTimeXml(),
  CylinderSelectionFollowUp: "",
  CountersinkMarkingDrawing: "",
  CountersinkMarkingDrawingUpdatedAt: minDateTimeXml(),
  CountersinkMarkingFollowUp: "",
});

/** 兼容旧版缓存/接口中缺少完成态等字段的记录 */
export function coerceWorkProjectItem(p: Partial<WorkProjectItem>): WorkProjectItem {
  const name = (p.ProjectName ?? "").trim() || "未命名项目";
  const base = emptyProjectItem(name);
  const diskRaw = p.projectDiskPath;
  const projectDiskPath =
    typeof diskRaw === "string" && diskRaw.trim() ? diskRaw.trim() : undefined;
  return {
    ...base,
    ...p,
    ProjectName: name,
    projectDiskPath,
    ProjectCompleted:
      typeof p.ProjectCompleted === "boolean" ? p.ProjectCompleted : base.ProjectCompleted,
  };
}

export function newWorkflowOrderId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `order_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

/** 一个订单下挂多个流程项目（与 SW 插件 XML 对齐的是 projects 数组） */
export interface WorkflowOrder {
  id: string;
  orderName: string;
  /**
   * Electron：本订单在「订单根目录」下已解析的唯一磁盘文件夹（绝对路径）。
   * 新建项目时在此路径下创建子文件夹；修改订单名称失焦时可同步重命名该文件夹。
   */
  orderDiskPath?: string;
  /**
   * 订单级参考图（不参与 SolidWorks XML）。
   * - 浏览器：`data:…` base64
   * - Electron：优先 `disk:woi_<uuid>`，文件在 AppData/app-cache/workflow-order-images
   */
  orderImages: string[];
  /** 加工相关文件路径（每行一条，写入 workflow.md，不参与 SolidWorks XML） */
  processingFiles: string[];
  /** 订单说明/备注（自由文档，写入 workflow.md 的「订单文档」节） */
  orderDoc: string;
  projects: WorkProjectItem[];
}

export function emptyWorkflowOrder(name: string): WorkflowOrder {
  return {
    id: newWorkflowOrderId(),
    orderName: name,
    orderImages: [],
    processingFiles: [],
    orderDoc: "",
    projects: [emptyProjectItem("当前装配体")],
  };
}

export function coerceWorkflowOrder(raw: Partial<WorkflowOrder>): WorkflowOrder {
  const projectsRaw = Array.isArray(raw.projects) ? raw.projects : [];
  const projects =
    projectsRaw.length > 0
      ? projectsRaw.map((p) => coerceWorkProjectItem(p as Partial<WorkProjectItem>))
      : [emptyProjectItem("当前装配体")];
  const imagesRaw = raw.orderImages;
  const orderImages = Array.isArray(imagesRaw)
    ? imagesRaw.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [];
  const pfRaw = raw.processingFiles;
  const processingFiles = Array.isArray(pfRaw)
    ? pfRaw.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
    : [];
  const orderDocRaw = raw.orderDoc;
  const orderDoc = typeof orderDocRaw === "string" ? orderDocRaw : "";
  const orderDiskPathRaw = raw.orderDiskPath;
  const orderDiskPath =
    typeof orderDiskPathRaw === "string" && orderDiskPathRaw.trim()
      ? orderDiskPathRaw.trim()
      : undefined;
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : newWorkflowOrderId(),
    orderName:
      typeof raw.orderName === "string" && raw.orderName.trim()
        ? raw.orderName.trim()
        : "订单",
    orderDiskPath,
    orderImages,
    processingFiles,
    orderDoc,
    projects,
  };
}

/** 将旧版「仅项目列表」升为单订单结构 */
export function migrateLegacyProjectsToOrders(
  projects: Partial<WorkProjectItem>[],
  selectedIndex: number,
): {
  orders: WorkflowOrder[];
  selectedOrderIndex: number;
  selectedProjectIndex: number;
} {
  const coerced = projects.map((p) => coerceWorkProjectItem(p));
  const list = coerced.length ? coerced : [emptyProjectItem("当前装配体")];
  const spi = Math.max(0, Math.min(selectedIndex || 0, list.length - 1));
  return {
    orders: [
      {
        id: newWorkflowOrderId(),
        orderName: "默认订单",
        orderImages: [],
        processingFiles: [],
        orderDoc: "",
        projects: list,
      },
    ],
    selectedOrderIndex: 0,
    selectedProjectIndex: spi,
  };
}

/** 与 .NET DateTime.MinValue / XmlSerializer 常见序列化一致 */
export function minDateTimeXml(): string {
  return "0001-01-01T00:00:00";
}

export type CategoryKey =
  | "roller"
  | "pipe"
  | "sheetMetal"
  | "machining"
  | "purchase"
  | "bearing"
  | "timingBelt"
  | "cylinder"
  | "countersink";

export interface CategoryDef {
  key: CategoryKey;
  title: string;
  pathFields: PathFieldPair;
  /** 与 C# ShouldPickFilePath 一致：true=文件框，false=文件夹语义（此处均为文本，仅影响提示） */
  pathIsFile: boolean;
}

interface PathFieldPair {
  path: keyof WorkProjectItem;
  followUp: keyof WorkProjectItem;
  updatedAt: keyof WorkProjectItem;
}

export const CATEGORIES: CategoryDef[] = [
  {
    key: "roller",
    title: "滚筒出图",
    pathFields: {
      path: "RollerDrawing",
      followUp: "RollerFollowUp",
      updatedAt: "RollerDrawingUpdatedAt",
    },
    pathIsFile: true,
  },
  {
    key: "pipe",
    title: "管件出图",
    pathFields: {
      path: "PipeDrawing",
      followUp: "PipeFollowUp",
      updatedAt: "PipeDrawingUpdatedAt",
    },
    pathIsFile: false,
  },
  {
    key: "sheetMetal",
    title: "钣金出图",
    pathFields: {
      path: "SheetMetalDrawing",
      followUp: "SheetMetalFollowUp",
      updatedAt: "SheetMetalDrawingUpdatedAt",
    },
    pathIsFile: false,
  },
  {
    key: "machining",
    title: "机加出图",
    pathFields: {
      path: "MachiningDrawing",
      followUp: "MachiningFollowUp",
      updatedAt: "MachiningDrawingUpdatedAt",
    },
    pathIsFile: false,
  },
  {
    key: "purchase",
    title: "外购采购",
    pathFields: {
      path: "PurchasedProcurement",
      followUp: "PurchasedFollowUp",
      updatedAt: "PurchasedProcurementUpdatedAt",
    },
    pathIsFile: true,
  },
  {
    key: "bearing",
    title: "轴承采购",
    pathFields: {
      path: "BearingProcurement",
      followUp: "BearingFollowUp",
      updatedAt: "BearingProcurementUpdatedAt",
    },
    pathIsFile: true,
  },
  {
    key: "timingBelt",
    title: "同步带采购",
    pathFields: {
      path: "TimingBeltProcurement",
      followUp: "TimingBeltFollowUp",
      updatedAt: "TimingBeltProcurementUpdatedAt",
    },
    pathIsFile: true,
  },
  {
    key: "cylinder",
    title: "气缸选型",
    pathFields: {
      path: "CylinderSelection",
      followUp: "CylinderSelectionFollowUp",
      updatedAt: "CylinderSelectionUpdatedAt",
    },
    pathIsFile: true,
  },
  {
    key: "countersink",
    title: "打标沉孔",
    pathFields: {
      path: "CountersinkMarkingDrawing",
      followUp: "CountersinkMarkingFollowUp",
      updatedAt: "CountersinkMarkingDrawingUpdatedAt",
    },
    pathIsFile: false,
  },
];
