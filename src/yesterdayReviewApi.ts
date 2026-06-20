import { getElectronApi } from "./electronApi";
import type { TodoTask } from "./todoTaskLlmContext";
import { TODO_TASKS_DB_PATH } from "./todoTaskApi";
import { BOM_WORKFLOW_DEFAULT_DB } from "./bomWorkflowTypes";

export type YesterdayReviewPartDrawingRow = {
  partName: string;
  filePath: string;
  orderFolder: string;
  category: string;
  specDimension: string;
  source: string;
  createdAt: string;
};

export type YesterdayReviewTopologyPart = {
  partName: string;
  filePath: string;
  orderFolder: string;
  createdAt: string;
};

export type YesterdayReviewWorkflowStatusChange = {
  orderFolder: string;
  partName: string;
  categoryGroup: string;
  productionStatus: string;
  changedAt: string;
};

export type YesterdayReviewSnapshot = {
  success: boolean;
  message: string;
  reviewDate: string;
  throughDate: string;
  reviewPeriodLabel: string;
  includeToday: boolean;
  newPartDrawingRows: YesterdayReviewPartDrawingRow[];
  newTopologyParts: YesterdayReviewTopologyPart[];
  newTodoTasks: TodoTask[];
  newWorkflowStatusChanges: YesterdayReviewWorkflowStatusChange[];
};

function yesterdayDateKey(now = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function todayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function buildReviewSummaryCacheKey(reviewDate: string, includeToday: boolean): string {
  return includeToday ? `${reviewDate}_incl_today` : reviewDate;
}

export async function collectYesterdayReview(
  dateKey?: string,
  options?: { includeToday?: boolean },
): Promise<YesterdayReviewSnapshot> {
  const api = getElectronApi();
  const includeToday = options?.includeToday !== false;
  const reviewDate = dateKey?.trim() || yesterdayDateKey();
  const throughDate = includeToday ? todayDateKey() : reviewDate;
  const reviewPeriodLabel =
    includeToday && reviewDate !== throughDate
      ? `${reviewDate} ～ ${throughDate}`
      : reviewDate;
  if (!api?.collectYesterdayReview) {
    return {
      success: false,
      message: "非 Electron 环境，无法读取本地数据库",
      reviewDate,
      throughDate,
      reviewPeriodLabel,
      includeToday,
      newPartDrawingRows: [],
      newTopologyParts: [],
      newTodoTasks: [],
      newWorkflowStatusChanges: [],
    };
  }
  const res = await api.collectYesterdayReview({
    dateKey: reviewDate,
    includeToday,
    todoDbPath: TODO_TASKS_DB_PATH,
    bomWorkflowDbPath: BOM_WORKFLOW_DEFAULT_DB,
  });
  return {
    success: Boolean(res.success),
    message: res.message,
    reviewDate: res.reviewDate || reviewDate,
    throughDate: res.throughDate || throughDate,
    reviewPeriodLabel: res.reviewPeriodLabel || reviewPeriodLabel,
    includeToday: res.includeToday !== false,
    newPartDrawingRows: Array.isArray(res.newPartDrawingRows)
      ? (res.newPartDrawingRows as YesterdayReviewPartDrawingRow[])
      : [],
    newTopologyParts: Array.isArray(res.newTopologyParts)
      ? (res.newTopologyParts as YesterdayReviewTopologyPart[])
      : [],
    newTodoTasks: Array.isArray(res.newTodoTasks) ? (res.newTodoTasks as TodoTask[]) : [],
    newWorkflowStatusChanges: Array.isArray(res.newWorkflowStatusChanges)
      ? (res.newWorkflowStatusChanges as YesterdayReviewWorkflowStatusChange[])
      : [],
  };
}
