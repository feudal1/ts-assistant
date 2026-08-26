import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const initSqlJs = require("sql.js");
const SQL = await initSqlJs();
const db = new SQL.Database(readFileSync("E:\\my_data\\bom_workflow.db"));

function dump(title, sql) {
  console.log("\n=== " + title + " ===");
  const r = db.exec(sql);
  if (!r.length) {
    console.log("(none)");
    return;
  }
  const cols = r[0].columns;
  for (const row of r[0].values) {
    const o = {};
    cols.forEach((c, i) => {
      o[c] = row[i];
    });
    console.log(JSON.stringify(o));
  }
}

dump(
  "latest part BOM exports",
  `SELECT id, assembly_display_name, assembly_path, exported_at
   FROM bom_exports
   WHERE lower(export_type) = lower('喷漆单位零件BOM')
   ORDER BY id DESC LIMIT 8`,
);

dump(
  "latest export sections",
  `SELECT e.id, e.assembly_display_name, e.exported_at,
          CASE WHEN TRIM(COALESCE(i.section_name,''))='' THEN '(空)' ELSE i.section_name END AS section,
          COUNT(*) AS n
   FROM bom_export_items i
   JOIN bom_exports e ON e.id = i.export_id
   WHERE e.id IN (
     SELECT id FROM bom_exports
     WHERE lower(export_type) = lower('喷漆单位零件BOM')
     ORDER BY id DESC LIMIT 3
   )
   GROUP BY e.id, section
   ORDER BY e.id DESC, n DESC`,
);
