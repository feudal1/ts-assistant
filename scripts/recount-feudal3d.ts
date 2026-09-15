/**
 * Feudal3D 装配复刻 v3：把当前 SolidWorks 装配体用 Feudal3D 特征完全重绘。
 * 流程：reverse-fit → feudal3d_build_model 建造零件 → 保存可编辑快照 + 特征
 * 用法：npx tsx scripts/recount-feudal3d.ts [--capture] [--build] [--limit N]
 */
import { pipeRequest } from "./sw-ai/pipeBridge.js";
import { reverseFitPart2, type ReverseFeature, type ReverseCut, type ReverseReport } from "../src/feudal3dReverse.ts";
import { logWorkflowEvent } from "./sw-ai/runLog.js";
import { writeFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";

const args = new Set(process.argv.slice(2));
const doCapture = args.has("--capture");
const doBuild = args.has("--build");
const limit = (() => {
  const i = process.argv.indexOf("--limit");
  return i >= 0 ? parseInt(process.argv[i + 1], 10) : Infinity;
})();

const MODELS_DIR = "C:/my_data/feudal3d_models";
const WORKFLOW_NUM = 99;

function safeName(name: string): string {
  const stripped = name.replace(/\.sldprt$/i, "").replace(/\.sldasm$/i, "");
  return stripped.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "零件";
}

function partDocPath(partName: string): string {
  return `${MODELS_DIR}/F3D-${safeName(partName)}.sldprt`;
}

function deriveAx(normal: number[]): number[] {
  const n = normal.map(v => Math.abs(v));
  if (n[1] > 0.9) return [1, 0, 0];
  return [0, 1, 0];
}

function filterFeatures(features: ReverseFeature[]): ReverseFeature[] {
  return filterFeaturesMinSize(features, 1.0);
}

/** 过滤太小的特征，避免 SolidWorks 拉伸失败 */
function filterFeaturesMinSize(features: ReverseFeature[], minSize: number): ReverseFeature[] {
  const out: ReverseFeature[] = [];
  for (const f of features) {
    if (f.type === "box") {
      const sx = f.max[0] - f.min[0];
      const sy = f.max[1] - f.min[1];
      const sz = f.max[2] - f.min[2];
      if (sx < minSize || sy < minSize || sz < minSize) continue;
      out.push(f);
    } else {
      if (f.dia < minSize || f.depth < minSize) continue;
      out.push(f);
    }
  }
  // 按体积降序：大特征优先，保证基体先建
  out.sort((a, b) => {
    if (a.type === "box" && b.type === "box") {
      const va = (a.max[0]-a.min[0])*(a.max[1]-a.min[1])*(a.max[2]-a.min[2]);
      const vb = (b.max[0]-b.min[0])*(b.max[1]-b.min[1])*(b.max[2]-b.min[2]);
      return vb - va;
    }
    return 0;
  });
  return out;
}

/** ReverseFeature → Feudal3dSwFeature（插件 feudal3d_build_model 格式） */
function toSwFeature(f: ReverseFeature): Record<string, unknown> {
  if (f.type === "box") {
    return { type: "box", name: f.name, pos: f.min, size: [f.max[0]-f.min[0], f.max[1]-f.min[1], f.max[2]-f.min[2]] };
  }
  return { type: "extrudeCircle", name: f.name, o: f.o, n: f.n, ax: deriveAx(f.n), dia: f.dia, depth: f.depth, outward: true, cx: 0, cy: 0 };
}

let builtCount = 0;
let failCount = 0;

async function main() {
  mkdirSync(MODELS_DIR, { recursive: true });

  // —— 1. Capture or load ——
  let snapshot: any;
  if (doCapture) {
    console.log("正在从 SolidWorks 读取完整装配（含几何）…");
    const t0 = Date.now();
    const r = await pipeRequest({ action: "capture_feudal3d_assembly", _clientTimeoutMs: 600_000, _wf: { num: WORKFLOW_NUM, step: "capture", note: "读取当前 SolidWorks 装配体完整数据" } });
    console.log(`  耗时 ${(Date.now()-t0)/1000}s | success=${r.success} | ${r.message}`);
    if (!r.success) throw new Error(r.message);
    snapshot = r.data;
    writeFileSync("scripts/tmp-full-capture.json", JSON.stringify(snapshot));
  } else {
    snapshot = JSON.parse(readFileSync("scripts/tmp-full-capture.json", "utf8"));
    console.log("从缓存加载装配快照:", snapshot.name);
  }

  logWorkflowEvent({ event: "start", num: WORKFLOW_NUM, step: "recount", note: `复刻装配体「${snapshot.name}」: ${snapshot.components.length}组件 ${snapshot.mates.length}配合 ${Object.keys(snapshot.parts).length}零件` });

  console.log("\n=== 装配概况 ===");
  console.log(`名称: ${snapshot.name} | 配置: ${snapshot.configuration}`);
  console.log(`组件: ${snapshot.components.length} | 配合: ${snapshot.mates.length} | 零件: ${Object.keys(snapshot.parts).length}`);

  // —— 2. Reverse-fit ——
  console.log("\n=== 反向拟合零件特征 ===");
  const partFeatures: Record<string, { features: ReverseFeature[]; cuts: ReverseCut[]; report: ReverseReport | null; error?: string }> = {};
  const partKeys = Object.keys(snapshot.parts);
  let fitted = 0;
  for (const key of partKeys.slice(0, limit)) {
    const row = snapshot.parts[key];
    const featName = key.split("|")[0].split(/[\\/]/).pop();
    if (!row.mesh) {
      partFeatures[key] = { features: [], cuts: [], report: null, error: "无网格素材" };
      console.log(`  ${featName}: 无网格，跳过`);
      continue;
    }
    try {
      const r = reverseFitPart2({
        qMm: row.mesh.qMm,
        minMm: row.mesh.minMm,
        pos: row.mesh.pos,
        idx: row.mesh.idx,
        cylinders: (row.cylinders ?? []).map((c: any) => ({
          axis: c.axisM.map((v: number) => v * 1000),
          center: c.centerM.map((v: number) => v * 1000),
          rMm: c.rMm, lenMm: c.lenMm,
        })),
      });
      partFeatures[key] = { features: r.features, cuts: r.cuts, report: r.report };
      fitted++;
      const nBox = r.features.filter(f => f.type === "box").length;
      const nCyl = r.features.filter(f => f.type === "extrudeCircle").length;
      const nSkip = r.features.length - filterFeatures(r.features).length;
      const ratio = r.report.volumeRatio.toFixed(2);
      console.log(`  ${featName}: ${nBox}盒+${nCyl}圆柱，${r.cuts.length}孔，过滤${nSkip}小特征，体积比${ratio}`);
    } catch (e) {
      partFeatures[key] = { features: [], cuts: [], report: null, error: String(e) };
      console.log(`  ${featName}: 拟合失败 - ${e}`);
    }
  }
  console.log(`\n拟合完成: ${fitted}/${partKeys.length} 个零件`);

  // —— 3. Build parts in SolidWorks ——
  if (doBuild) {
    console.log("\n=== 构建 Feudal3D 零件到 SolidWorks ===");
    const built: Record<string, any> = {};
    // Sort by feature count (simplest first)
    const sortedKeys = Object.keys(partFeatures).sort((a, b) => {
      const fa = partFeatures[a].features?.length ?? 0;
      const fb = partFeatures[b].features?.length ?? 0;
      return fa - fb;
    });
    let processed = 0;
    for (const key of sortedKeys) {
      if (processed >= limit) break;
      const feat = partFeatures[key];
      const row = snapshot.parts[key];
      const partName = key.split("|")[0].split(/[\\/]/).pop();
      processed++;
      if (feat.error) { console.log(`  ${partName}: 跳过（${feat.error}）`); continue; }
      if (!feat.features?.length) { console.log(`  ${partName}: 跳过（无特征）`); continue; }
      if (feat.features.length > 100) {
        console.log(`  ${partName}: 跳过（特征过多 ${feat.features.length} > 100）`);
        built[key] = { path: "", status: "skip_too_many", features: feat.features.length };
        continue;
      }
      const docPath = partDocPath(partName);
      if (existsSync(docPath)) {
        console.log(`  ${partName}: 已存在，跳过`);
        built[key] = { path: docPath, status: "exists" };
        builtCount++;
        continue;
      }

      let builtOk = false;
      for (const [minSize, maxFeatures, timeout] of [[1.0, 120, 120_000], [1.5, 80, 120_000], [2.0, 50, 90_000], [3.0, 30, 60_000], [5.0, 20, 60_000]]) {
        const filtered = filterFeaturesMinSize(feat.features, minSize);
        if (filtered.length === 0) {
          if (minSize === 1.0) continue;
          console.log(`  ${partName}: 跳过（无有效特征）`);
          built[key] = { path: docPath, status: "skip_no_features" };
          break;
        }
        if (filtered.length > maxFeatures) continue; // 太多特征 → 尝试更保守的过滤

        const swFeatures = filtered.map(toSwFeature);
        console.log(`  构建 ${partName} → ${docPath} (${swFeatures.length} 特征, minSize=${minSize})...`);
        try {
          const r = await pipeRequest({
            action: "feudal3d_build_model",
            documentPath: docPath,
            arguments: { documentPath: docPath, features: swFeatures },
            _clientTimeoutMs: 60_000,
            _wf: { num: WORKFLOW_NUM, step: "build-part", note: `构建 Feudal3D 零件: ${partName}` },
          });
          const data = (r as any).data || {};
          if (!r.success) {
            console.log(`    失败(${minSize}mm): ${String(r.message).slice(0, 150)}`);
            try { if (existsSync(docPath)) unlinkSync(docPath); } catch { }
          } else {
            built[key] = {
              path: data.documentPath || docPath,
              stepPath: data.stepPath || "",
              bodies: data.solidBodies,
              check: data.check,
              status: "ok",
              features: swFeatures.length,
              minSize,
            };
            builtOk = true;
            builtCount++;
            const nBox = swFeatures.filter(f => f.type === "box").length;
            const nCyl = swFeatures.filter(f => f.type === "extrudeCircle").length;
            console.log(`    成功: ${data.solidBodies}实体 | ${nBox}盒 ${nCyl}圆柱`);
            break;
          }
        } catch (e) {
          console.log(`    异常(${minSize}mm): ${String(e).slice(0, 150)}`);
        }
      }
      if (!builtOk) failCount++;
    }
    console.log(`\n构建完成: ${builtCount} 成功, ${failCount} 失败/跳过`);
    writeFileSync("scripts/tmp-feudal3d-parts.json", JSON.stringify(built, null, 2));
    console.log("已保存: scripts/tmp-feudal3d-parts.json");
  }

  // —— 4. 保存完整快照（含特征） ——
  const fullSnapshot = {
    ...snapshot,
    partFeatures: Object.fromEntries(
      Object.entries(partFeatures).map(([k, v]) => [k, { features: v.features, cuts: v.cuts, report: v.report, error: v.error }])
    ),
  };
  const snapshotPath = `${MODELS_DIR}/F3D-${safeName(snapshot.name)}-assembly.f3d.json`;
  writeFileSync(snapshotPath, JSON.stringify(fullSnapshot));
  console.log(`\n完整快照（含特征）已保存: ${snapshotPath}`);

  // —— 5. 配合摘要 ——
  console.log("\n=== 配合摘要 ===");
  const mateTypes: Record<string, number> = {};
  const mateDetail: Record<string, any[]> = {};
  for (const m of snapshot.mates) {
    mateTypes[m.type] = (mateTypes[m.type] || 0) + 1;
    if (!mateDetail[m.type]) mateDetail[m.type] = [];
    mateDetail[m.type].push({ name: m.name, scope: m.scope, suppressed: m.suppressed });
  }
  for (const [t, n] of Object.entries(mateTypes)) console.log(`  ${t}: ${n}`);

  // —— 6. 层级摘要 ——
  console.log("\n=== 层级摘要 ===");
  const byParent = new Map<string, any[]>();
  for (const c of snapshot.components) {
    const arr = byParent.get(c.parentId) ?? [];
    arr.push(c);
    byParent.set(c.parentId, arr);
  }
  const countChildren = (id: string): number => (byParent.get(id) || []).reduce((n, c) => n + 1 + countChildren(c.id), 0);
  console.log(`  根节点: ${snapshot.components.filter((c: any) => !c.parentId).length} 个`);
  console.log(`  子装配: ${snapshot.components.filter((c: any) => c.assembly).length} 个`);
  console.log(`  零件(叶子): ${snapshot.components.filter((c: any) => !c.assembly).length} 个`);
  console.log(`  固定组件: ${snapshot.components.filter((c: any) => c.fixed).length} 个`);
  console.log(`  总后代组件: ${countChildren("")} 个`);

  // Show root components with their children
  console.log("\n=== 层级结构 ===");
  function printTree(parentId: string, depth = 0) {
    const children = byParent.get(parentId) || [];
    for (const c of children) {
      const prefix = "  ".repeat(depth);
      const tag = c.assembly ? "▣" : "◇";
      const flags = [c.fixed ? "[固定]" : "", c.suppressed ? "[压缩]" : ""].filter(Boolean).join(" ");
      const hasGeom = snapshot.parts[`${c.path}|${c.configuration}`]?.mesh ? " (有网格)" : "";
      if (c.assembly) {
        console.log(`${prefix}${tag} ${c.name}${flags ? " " + flags : ""}`);
        printTree(c.id, depth + 1);
      } else {
        console.log(`${prefix}${tag} ${c.name}${c.suppressed ? " [压缩]" : ""} ${c.fixed ? "[固定]" : ""}`);
      }
    }
  }
  printTree("");

  logWorkflowEvent({ event: "end", num: WORKFLOW_NUM, step: "recount", note: `拟合${fitted}零件，构建${builtCount}个，失败${failCount}个` });
}

function computeBBox(features: ReverseFeature[]): number[] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const f of features) {
    if (f.type === "box") {
      for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], f.min[i]); max[i] = Math.max(max[i], f.max[i]); }
    } else {
      const r = f.dia / 2;
      const end = [f.o[0]+f.n[0]*f.depth, f.o[1]+f.n[1]*f.depth, f.o[2]+f.n[2]*f.depth];
      for (const p of [f.o, end]) {
        for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]-r); max[i] = Math.max(max[i], p[i]+r); }
      }
    }
  }
  return [...min, ...max];
}

main().catch(e => { console.error(e); process.exit(1); });
