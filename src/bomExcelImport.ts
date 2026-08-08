import { mapExcelCategoryToGroup, defaultProductionStatus, type BomWorkflowItem } from "./bomWorkflowTypes";

export type ParsedBomExcelRow = {
  partName: string;
  quantity: number;
  dimension: string;
  categoryGroup: string;
  paintStatus: string;
  paintColor: string;
  /** Excel 工作表名 / 整机段 */
  sectionName?: string;
};

export type ParsedBomExcel = {
  assemblyDisplayName: string;
  headerRowIndex: number;
  rows: ParsedBomExcelRow[];
  kind: "empty" | "目录" | "parts";
};

function normalizeHeader(cell: string): string {
  return (cell ?? "").trim().replace(/\s+/g, "");
}

function isPartNameHeader(cell: string): boolean {
  const h = normalizeHeader(cell);
  return h === "零件号" || h === "零件名称" || h === "零件名";
}

function isMachineNameHeader(cell: string): boolean {
  const h = normalizeHeader(cell);
  return h === "整机名称" || h === "整机名" || h === "机型名称";
}

function findHeaderRowIndex(matrix: string[][]): number {
  for (let i = 0; i < Math.min(matrix.length, 8); i++) {
    const row = matrix[i] ?? [];
    if (row.some((cell) => isPartNameHeader(cell) || isMachineNameHeader(cell))) {
      return i;
    }
  }
  return 0;
}

function columnIndex(headers: string[], candidates: string[]): number {
  for (let i = 0; i < headers.length; i++) {
    const h = normalizeHeader(headers[i] ?? "");
    for (const c of candidates) {
      if (h === normalizeHeader(c) || h.includes(normalizeHeader(c))) {
        return i;
      }
    }
  }
  return -1;
}

function parseQuantity(text: string): number {
  const n = Math.floor(Number(String(text ?? "").trim()));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function cellAt(row: string[], index: number): string {
  if (index < 0) return "";
  return String(row[index] ?? "").trim();
}

/** 识别插件 BOM Excel：跳过首行装配体标题，按列标题解析数据行。 */
export function parseBomExcelMatrix(
  matrix: string[][],
  exportType: string,
): ParsedBomExcel {
  if (matrix.length === 0) {
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  }

  const headerRowIndex = findHeaderRowIndex(matrix);
  const headers = matrix[headerRowIndex] ?? [];
  const partCol = columnIndex(headers, ["零件号", "零件名称", "零件名"]);
  const machineCol = columnIndex(headers, ["整机名称", "整机名", "机型名称"]);

  // 「目录」页：整机名称 + 套数（无零件号）
  if (partCol < 0 && machineCol >= 0) {
    const qtyCol = columnIndex(headers, ["套数", "数量", "总数"]);
    const dimCol = columnIndex(headers, ["尺寸", "规格尺寸", "展开尺寸"]);
    const catCol = columnIndex(headers, ["类别", "类型", "生产类型"]);
    const paintStatusCol = columnIndex(headers, ["喷漆/非喷漆", "喷漆状态"]);
    const paintColorCol = columnIndex(headers, ["喷漆颜色", "颜色"]);

    let assemblyDisplayName = "";
    if (headerRowIndex > 0) {
      const titleRow = matrix[headerRowIndex - 1] ?? [];
      assemblyDisplayName = cellAt(titleRow, 0) || titleRow.find((c) => c.trim()) || "";
    }

    const rows: ParsedBomExcelRow[] = [];
    for (let r = headerRowIndex + 1; r < matrix.length; r++) {
      const row = matrix[r] ?? [];
      if (row.every((c) => !String(c ?? "").trim())) continue;
      const machineName = cellAt(row, machineCol);
      if (!machineName || isMachineNameHeader(machineName)) continue;
      rows.push({
        partName: machineName,
        quantity: qtyCol >= 0 ? parseQuantity(cellAt(row, qtyCol)) : 1,
        dimension: dimCol >= 0 ? cellAt(row, dimCol) : "",
        categoryGroup:
          catCol >= 0
            ? mapExcelCategoryToGroup(cellAt(row, catCol), exportType) || "目录"
            : "目录",
        paintStatus: paintStatusCol >= 0 ? cellAt(row, paintStatusCol) : "",
        paintColor: paintColorCol >= 0 ? cellAt(row, paintColorCol) : "",
      });
    }
    return { assemblyDisplayName, headerRowIndex, rows, kind: "目录" };
  }

  // 无零件号表头且非目录页 → 跳过
  if (partCol < 0) {
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  }
  const qtyCol = columnIndex(headers, ["数量", "总数"]);
  const dimCol = columnIndex(headers, ["尺寸", "规格尺寸", "展开尺寸"]);
  const catCol = columnIndex(headers, ["类别", "生产类型"]);
  const paintStatusCol = columnIndex(headers, ["喷漆/非喷漆", "喷漆状态"]);
  const paintColorCol = columnIndex(headers, ["喷漆颜色", "颜色"]);

  let assemblyDisplayName = "";
  if (headerRowIndex > 0) {
    const titleRow = matrix[headerRowIndex - 1] ?? [];
    assemblyDisplayName = cellAt(titleRow, 0) || titleRow.find((c) => c.trim()) || "";
  }

  const rows: ParsedBomExcelRow[] = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    if (row.every((c) => !String(c ?? "").trim())) {
      continue;
    }

    const partName = cellAt(row, partCol);
    if (!partName || isPartNameHeader(partName)) {
      continue;
    }

    rows.push({
      partName,
      quantity: qtyCol >= 0 ? parseQuantity(cellAt(row, qtyCol)) : parseQuantity(cellAt(row, 2)),
      dimension: dimCol >= 0 ? cellAt(row, dimCol) : "",
      categoryGroup: mapExcelCategoryToGroup(
        catCol >= 0 ? cellAt(row, catCol) : "",
        exportType,
      ),
      paintStatus: paintStatusCol >= 0 ? cellAt(row, paintStatusCol) : "",
      paintColor: paintColorCol >= 0 ? cellAt(row, paintColorCol) : "",
    });
  }

  return { assemblyDisplayName, headerRowIndex, rows, kind: "parts" };
}

export function parsedRowsToWorkflowItems(
  exportId: number,
  parsed: ParsedBomExcelRow[],
  existingStatuses: Map<string, string>,
): BomWorkflowItem[] {
  return parsed.map((row, index) => {
    const section = String(row.sectionName ?? "").trim();
    const key = `${section}\0${row.partName.trim().toLowerCase()}\0${row.categoryGroup.trim().toLowerCase()}`;
    const legacyKey = `${row.partName.trim().toLowerCase()}\0${row.categoryGroup.trim().toLowerCase()}`;
    const preserved = existingStatuses.get(key) ?? existingStatuses.get(legacyKey);
    return {
      id: 0,
      exportId,
      rowIndex: index,
      partName: row.partName,
      quantity: row.quantity,
      dimension: row.dimension,
      categoryGroup: row.categoryGroup,
      paintStatus: row.paintStatus,
      paintColor: row.paintColor,
      productionStatus: preserved ?? defaultProductionStatus(row.categoryGroup),
      sectionName: section || undefined,
      statusHistory: [],
    };
  });
}
