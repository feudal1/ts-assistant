/**
 * 从 ts-assistant 源码导出 InfinityFree 静态页用的 JSON（与 React 页同源数据）。
 * 用法：npx tsx scripts/export-ifree-static-data.mts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { MATH_FORMULA_SECTIONS } from "../src/kaoyanFormulaMath.ts";
import { MECHANICAL_FORMULA_SECTIONS } from "../src/kaoyanFormulaMechanical.ts";
import {
  AI_MODEL_PRICE_POINTS,
  AI_PRICE_SNAPSHOT_DATE,
  AI_VENDOR_COLORS,
} from "../src/aiModelPriceData.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const formulaDir = join(root, "infinityfree_kaoyan_formula");
mkdirSync(formulaDir, { recursive: true });
writeFileSync(
  join(formulaDir, "formulas.json"),
  JSON.stringify({ math: MATH_FORMULA_SECTIONS, mechanical: MECHANICAL_FORMULA_SECTIONS }),
);

const priceDir = join(root, "infinityfree_ai_model_price");
mkdirSync(priceDir, { recursive: true });
writeFileSync(
  join(priceDir, "data.json"),
  JSON.stringify({
    snapshotDate: AI_PRICE_SNAPSHOT_DATE,
    points: AI_MODEL_PRICE_POINTS,
    vendorColors: AI_VENDOR_COLORS,
  }),
);

console.log("→ infinityfree_kaoyan_formula/formulas.json");
console.log("→ infinityfree_ai_model_price/data.json");