import { pipeRequest } from "./pipeBridge.js";
import { reverseFitPart2, type ReverseFeature } from "../../src/feudal3dReverse.js";

/**
 * 调用 C# 桥接新增的 feudal3d_build_assembly action
 * 该 action 会一次性完成：读取捕获数据 -> reverse-fit -> build 零件 -> 组装装配体
 */
export async function buildAssemblyFromCapture(): Promise<{
  success: boolean;
  message: string;
  assemblyPath?: string;
  builtCount: number;
  failedParts: string[];
  skippedParts: string[];
}> {
  try {
    // 读取上一次 capture 的结果（保存到脚本同目录）
    const capturePath = "scripts/tmp-full-capture.json";
    let snapshot: any;
    try {
      const { readFileSync } = await import("node:fs");
      const raw = readFileSync(capturePath, "utf8");
      snapshot = JSON.parse(raw);
    } catch {
      return {
        success: false,
        message: `未找到捕获文件 ${capturePath}，请先运行 capture_feudal3d_assembly`,
        builtCount: 0,
        failedParts: [],
        skippedParts: [],
      };
    }

    if (!snapshot?.components || snapshot.components.length === 0) {
      return {
        success: false,
        message: "捕获数据中没有组件信息",
        builtCount: 0,
        failedParts: [],
        skippedParts: [],
      };
    }

    // 先对每个零件做反向拟合，得到 feudal3d 特征
    const partFeatures = new Map<string, ReverseFeature[]>();
    const skippedParts: string[] = [];
    const failedParts: string[] = [];

    for (const comp of snapshot.components) {
      if (comp.assembly) {
        skippedParts.push(comp.id + "（子装配）");
        continue;
      }
      const key = (comp.path ?? "") + "|" + (comp.configuration ?? "默认");
      const partData = snapshot.parts[key];
      if (!partData?.mesh || !partData.mesh.pos || !partData.mesh.idx) {
        skippedParts.push(comp.id + "（无网格素材）");
        continue;
      }

      try {
        console.log(`[DEBUG] Reverse-fitting ${comp.id}...`);
        const r = reverseFitPart2({
          qMm: partData.mesh.qMm,
          minMm: partData.mesh.minMm,
          pos: partData.mesh.pos,
          idx: partData.mesh.idx,
          cylinders: (partData.cylinders ?? []).map((c: any) => ({
            axis: c.axisM.map((v: number) => v * 1000),
            center: c.centerM.map((v: number) => v * 1000),
            rMm: c.rMm,
            lenMm: c.lenMm,
          })),
        });
        console.log(`[DEBUG] ${comp.id}: ${r.features.length} features, ${r.cuts.length} cuts`);

        // Convert reverse-fit features to Feudal3dBuildModel format
        const convertedFeatures = r.features.map(f => {
          if (f.type === "box") {
            // box: min/max -> pos + size
            const pos = f.min;
            const size = [f.max[0] - f.min[0], f.max[1] - f.min[1], f.max[2] - f.min[2]];
            return { type: "box", name: f.name, pos, size };
          } else if (f.type === "extrudeCircle") {
            // extrudeCircle: convert world cylinder to sketch plane format
            // n is extrusion axis (normal to sketch plane)
            // o is cylinder base center (sketch plane origin)
            // Need ax perpendicular to n
            const n = f.n;
            // Pick ax perpendicular to n (snap to principal axis for stability)
            let ax: number[];
            if (Math.abs(n[0]) > 0.9) ax = [0, 1, 0];
            else if (Math.abs(n[1]) > 0.9) ax = [1, 0, 0];
            else ax = [1, 0, 0];
            // Circle center in sketch plane is (0, 0) since o is already the base center
            return {
              type: "extrudeCircle",
              name: f.name,
              o: f.o,
              n: f.n,
              ax: ax,
              dia: f.dia,
              depth: f.depth,
              cx: 0,
              cy: 0,
              outward: true
            };
          }
          return f;
        });

        partFeatures.set(key, convertedFeatures);
      } catch (e) {
        failedParts.push(comp.id + `（反向拟合失败: ${e instanceof Error ? e.message : String(e)}）`);
      }
    }

    // 生成时间戳（用于唯一文件名，必须在组装 components 前定义，因为 timestamp 在 map 闭包中使用）
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    // 组装 arguments 给 C# 桥接
    const components = snapshot.components
      .filter((c: any) => !c.assembly)
      .map((c: any) => {
        const key = (c.path ?? "") + "|" + (c.configuration ?? "默认");
        const feats = partFeatures.get(key) ?? [];
        // 生成新的零件输出路径（避免覆盖原文件）
        const safeName = c.name.replace(/[\/:*?"<>|\s]+/g, "-").slice(0, 60);
        const partPath = `C:/my_data/feudal3d_models/F3D-${safeName}-${timestamp}.sldprt`;
        return {
          id: c.id,
          parentId: c.parentId,
          partPath,
          features: feats,
          transformSI: c.transformSI,
        };
      })
      .filter((c: any) => c.features.length > 0);

    console.log(`[DEBUG] Sending ${components.length} components to C# bridge`);
    if (components.length > 0) {
      console.log(`[DEBUG] First component features:`, JSON.stringify(components[0].features.slice(0, 2), null, 2));
    }
    console.log(`[DEBUG] Timestamp: ${timestamp}`);

    if (components.length === 0) {
      return {
        success: false,
        message: "没有可建模的零件（全部跳过或反向拟合失败）",
        builtCount: 0,
        failedParts,
        skippedParts,
      };
    }

    const mates = snapshot.mates ?? [];

    // 生成新装配体保存路径
    const asmName = snapshot.name.replace(/\.[^.]+$/, "");
    const asmPath = `C:/my_data/feudal3d_models/${asmName}-重建-${timestamp}.sldasm`;
    console.log(`[DEBUG] asmPath: ${asmPath}`);

    // 调用 feudal3d_build_assembly（新增的 action）
    const r = await pipeRequest(
      {
        action: "feudal3d_build_assembly",
        arguments: {
          assemblyPath: asmPath,
          components,
          mates,
        },
        _clientTimeoutMs: 300_000,
      },
      { userInitiated: true }
    );

    console.log(`[DEBUG] C# bridge response:`, JSON.stringify(r, null, 2));

    return {
      success: r.success ?? false,
      message: r.message ?? "未知结果",
      assemblyPath: r.data?.assemblyPath,
      builtCount: r.data?.builtCount ?? 0,
      failedParts: [...failedParts, ...(r.data?.warnings ?? [])],
      skippedParts: [...skippedParts, ...(r.data?.skipped ?? [])],
    };
  } catch (e) {
    return {
      success: false,
      message: `build-assembly 异常: ${e instanceof Error ? e.message : String(e)}`,
      builtCount: 0,
      failedParts: [],
      skippedParts: [],
    };
  }
}

// CLI 入口 - always run for debugging
const result = await buildAssemblyFromCapture();
console.log(JSON.stringify(result, null, 2));
if (!result.success) process.exit(1);
