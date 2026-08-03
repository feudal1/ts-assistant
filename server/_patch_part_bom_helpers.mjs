import fs from "node:fs";

const p = new URL("./assemblyBomDb.mjs", import.meta.url);
const text = fs.readFileSync(p, "utf8");
const marker = 'await fs.writeFile(jsonPath, JSON.stringify(snapshot, null, 2), "utf-8");';
const idx = text.lastIndexOf(marker);
if (idx < 0) {
  console.error("marker not found");
  process.exit(1);
}
const end = text.indexOf("\n", idx);
const head = text.slice(0, end + 1) + "\n";

const addon = `
const PART_BOM_EXPORT_TYPE = "喷漆单位零件BOM";
const ORDER_SCOPE_MARKERS = ["订单", "散件", "打包机"];

function pathLeafName(fullPath) {
  const t = String(fullPath ?? "").replace(/[/\\\\]+$/, "");
  const parts = t.split(/[/\\\\]/);
  return parts[parts.length - 1] ?? "";
}

function resolveOrderFolderFromPath(fullPath) {
  const raw = String(fullPath ?? "").trim();
  if (!raw || !ORDER_SCOPE_MARKERS.some((m) => raw.includes(m))) return null;
  const sep = raw.includes("\\\\") ? "\\\\" : "/";
  const parts = raw.replace(/[/\\\\]+$/, "").split(/[/\\\\]/).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!ORDER_SCOPE_MARKERS.some((m) => seg === m || seg.includes(m))) continue;
    if (i + 1 < parts.length) return parts.slice(0, i + 2).join(sep);
    return parts.slice(0, i + 1).join(sep);
  }
  return null;
}

function orderFolderMeta(assemblyPath, excelPath) {
  const folder = resolveOrderFolderFromPath(excelPath) || resolveOrderFolderFromPath(assemblyPath);
  return { orderFolder: folder, orderFolderName: folder ? pathLeafName(folder) : null };
}

function finalProductionStatus(categoryGroup) {
  const c = String(categoryGroup ?? "").trim();
  if (c === "钣金" || c === "方管") return "已喷漆入库";
  return "已入库";
}

function isProductionComplete(categoryGroup, status) {
  return coerceProductionStatus(categoryGroup, status) === finalProductionStatus(categoryGroup);
}

function countPartBomProgress(db, exportId) {
  const hasSection = tableColumnExists(db, "bom_export_items", "section_name");
  const sectionFilter = hasSection ? "AND TRIM(COALESCE(section_name, '')) != '目录'" : "";
  const res = db.exec(
    \`SELECT category_group, production_status FROM bom_export_items
     WHERE export_id = \${Math.floor(exportId)} \${sectionFilter}\`,
  );
  if (!res.length) return { itemCount: 0, completedItemCount: 0 };
  let completed = 0;
  for (const row of res[0].values) {
    const cat = String(row[0] ?? "");
    const status = String(row[1] ?? "");
    if (isProductionComplete(cat, status)) completed += 1;
  }
  return { itemCount: res[0].values.length, completedItemCount: completed };
}

/** 流程大厅：零件 BOM 表列表（含完成勾选与行进度） */
export async function listPartBomExports(options = {}) {
  const includeCompleted = options.includeCompleted !== false;
  const opened = await openDb(BOM_WORKFLOW_DEFAULT_DB, "workflow");
  if (!opened.db) {
    return { success: true, message: "数据库尚不存在", dbPath: opened.dbPath, rows: [] };
  }
  const db = opened.db;
  try {
    ensureBomWorkflowSchema(db);
    const hasComplete = tableColumnExists(db, "bom_exports", "workflow_complete");
    const cols = hasComplete
      ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete"
      : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at";
    const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
    const res = db.exec(
      \`SELECT \${cols}
       FROM bom_exports
       WHERE lower(export_type) = lower('\${typeKey}')
       ORDER BY exported_at DESC, id DESC\`,
    );
    const rows = [];
    if (res.length) {
      for (const row of res[0].values) {
        const exportId = Number(row[0] ?? 0);
        const assemblyPath = String(row[1] ?? "");
        const excelPath = String(row[3] ?? "");
        const workflowComplete = hasComplete ? Number(row[6] ?? 0) !== 0 : false;
        if (!includeCompleted && workflowComplete) continue;
        const progress = countPartBomProgress(db, exportId);
        const order = orderFolderMeta(assemblyPath, excelPath);
        rows.push({
          exportId,
          assemblyPath,
          assemblyDisplayName: String(row[4] ?? "").trim() || pathLeafName(assemblyPath),
          excelPath,
          exportType: String(row[2] ?? ""),
          exportedAt: String(row[5] ?? ""),
          workflowComplete,
          itemCount: progress.itemCount,
          completedItemCount: progress.completedItemCount,
          orderFolder: order.orderFolder,
          orderFolderName: order.orderFolderName,
        });
      }
    }
    return {
      success: true,
      message: rows.length > 0 ? \`共 \${rows.length} 张零件 BOM\` : "尚无零件 BOM 记录",
      dbPath: opened.dbPath,
      rows,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      dbPath: opened.dbPath,
      rows: [],
    };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

/** 勾选 / 取消整张零件 BOM 表完成 */
export async function setExportWorkflowComplete(options = {}) {
  const exportIdHint = Math.floor(Number(options.exportId) || 0);
  const excelPath = String(options.excelPath ?? "").trim();
  const workflowComplete = Boolean(options.workflowComplete);
  const opened = await openDb(BOM_WORKFLOW_DEFAULT_DB, "workflow");
  if (!opened.db) {
    return { success: false, message: "数据库尚不存在", changed: 0 };
  }
  const db = opened.db;
  try {
    ensureBomWorkflowSchema(db);
    if (!tableColumnExists(db, "bom_exports", "workflow_complete")) {
      try { db.run(\`ALTER TABLE bom_exports ADD COLUMN workflow_complete INTEGER NOT NULL DEFAULT 0\`); } catch { /* ignore */ }
    }
    let exportId = exportIdHint;
    if (exportId <= 0 && excelPath) {
      const key = excelPath.replace(/'/g, "''");
      const hit = db.exec(
        \`SELECT id FROM bom_exports WHERE lower(excel_path) = lower('\${key}') LIMIT 1\`,
      );
      exportId = Number(hit[0]?.values?.[0]?.[0] ?? 0);
    }
    if (exportId <= 0) {
      return { success: false, message: "未找到对应的零件 BOM 导出记录", changed: 0 };
    }
    db.run(\`UPDATE bom_exports SET workflow_complete = ? WHERE id = ?\`, [
      workflowComplete ? 1 : 0,
      exportId,
    ]);
    await persistDb(db, opened.dbPath);
    return {
      success: true,
      message: workflowComplete ? "已勾选为完成" : "已取消完成",
      changed: 1,
      workflowComplete,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      changed: 0,
    };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

/** 备料：汇总未完成零件 BOM 的零件需求，并反查整机来源 */
export async function aggregateIncompletePartBom(options = {}) {
  const keyword = String(options.partNameKeyword ?? "").trim().toLowerCase();
  const opened = await openDb(BOM_WORKFLOW_DEFAULT_DB, "workflow");
  if (!opened.db) {
    return {
      success: true,
      message: "数据库尚不存在",
      dbPath: opened.dbPath,
      incompleteExportCount: 0,
      rows: [],
    };
  }
  const db = opened.db;
  try {
    ensureBomWorkflowSchema(db);
    const hasComplete = tableColumnExists(db, "bom_exports", "workflow_complete");
    const hasSection = tableColumnExists(db, "bom_export_items", "section_name");
    const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
    const completeFilter = hasComplete ? "AND COALESCE(e.workflow_complete, 0) = 0" : "";
    const sectionSelect = hasSection
      ? "COALESCE(NULLIF(TRIM(i.section_name), ''), '全部')"
      : "'全部'";
    const sectionFilter = hasSection
      ? "AND TRIM(COALESCE(i.section_name, '')) != '目录'"
      : "";

    const incompleteExports = db.exec(
      \`SELECT COUNT(*) FROM bom_exports e
       WHERE lower(e.export_type) = lower('\${typeKey}')
       \${completeFilter}\`,
    );
    const incompleteExportCount = Number(incompleteExports[0]?.values?.[0]?.[0] ?? 0);

    const detail = db.exec(
      \`SELECT e.id, e.assembly_path, e.assembly_display_name, e.excel_path,
              i.part_name, i.category_group, i.quantity, \${sectionSelect} AS section_name
       FROM bom_export_items i
       INNER JOIN bom_exports e ON e.id = i.export_id
       WHERE lower(e.export_type) = lower('\${typeKey}')
         \${completeFilter}
         \${sectionFilter}
       ORDER BY i.part_name COLLATE NOCASE, e.id, section_name\`,
    );

    const agg = new Map();
    if (detail.length) {
      for (const row of detail[0].values) {
        const exportId = Number(row[0] ?? 0);
        const assemblyPath = String(row[1] ?? "");
        const assemblyDisplayName = String(row[2] ?? "").trim() || pathLeafName(assemblyPath);
        const excelPath = String(row[3] ?? "");
        const partName = String(row[4] ?? "").trim();
        const categoryGroup = String(row[5] ?? "").trim();
        const quantity = Number(row[6] ?? 0) || 0;
        const sectionName = String(row[7] ?? "").trim() || "全部";
        if (!partName || quantity <= 0) continue;
        if (keyword && !partName.toLowerCase().includes(keyword)) continue;

        const key = \`\${partName.toLowerCase()}\\0\${categoryGroup.toLowerCase()}\`;
        let bucket = agg.get(key);
        if (!bucket) {
          bucket = {
            partName,
            categoryGroup,
            totalQuantity: 0,
            exportCount: 0,
            orderCount: 0,
            sources: [],
          };
          agg.set(key, bucket);
        }
        bucket.totalQuantity += quantity;
        const order = orderFolderMeta(assemblyPath, excelPath);
        const existingSrc = bucket.sources.find(
          (s) =>
            s.exportId === exportId &&
            String(s.sectionName).toLowerCase() === sectionName.toLowerCase(),
        );
        if (existingSrc) {
          existingSrc.quantity += quantity;
        } else {
          bucket.sources.push({
            exportId,
            assemblyPath,
            assemblyDisplayName,
            excelPath,
            sectionName,
            quantity,
            orderFolder: order.orderFolder,
            orderFolderName: order.orderFolderName,
          });
        }
      }
    }

    const rows = [...agg.values()].map((row) => {
      const exportIds = new Set(row.sources.map((s) => s.exportId));
      const orders = new Set(
        row.sources.map((s) => s.orderFolder || s.assemblyPath).filter(Boolean),
      );
      return {
        ...row,
        exportCount: exportIds.size,
        orderCount: orders.size,
        sources: row.sources.sort(
          (a, b) =>
            String(a.assemblyDisplayName).localeCompare(String(b.assemblyDisplayName), "zh-CN") ||
            String(a.sectionName).localeCompare(String(b.sectionName), "zh-CN"),
        ),
      };
    });
    rows.sort((a, b) => String(a.partName).localeCompare(String(b.partName), "zh-CN"));

    return {
      success: true,
      message:
        rows.length > 0
          ? \`未完成 \${incompleteExportCount} 张表，汇总 \${rows.length} 种零件\`
          : incompleteExportCount > 0
            ? "未完成表中尚无零件明细"
            : "没有未完成的零件 BOM 表",
      dbPath: opened.dbPath,
      incompleteExportCount,
      rows,
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      dbPath: opened.dbPath,
      incompleteExportCount: 0,
      rows: [],
    };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}
`;

fs.writeFileSync(p, head + addon, "utf8");
console.log("patched", p.pathname, "bytes", fs.statSync(p).size);
