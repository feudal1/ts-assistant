import { swBridgeRequest } from "./swMcpClient";
import { appendFeudal3dLog } from "./feudal3dLog";
import type { Feudal3dFeatureInfo } from "./feudal3dEngine";
import { sprocketLoop } from "./feudal3dSprocket";

/**
 * Feudal3D 模型 → SolidWorks：把特征树快照映射成 `feudal3d_build_model` 桥接动作
 * （插件侧逐特征「基准面→草图→凸台拉伸」，见 csharp_sw/share/src/part/feudal3d_build_model.cs）。
 */

export type Feudal3dSwFeature = {
  type: "box" | "extrudeRect" | "extrudeCircle" | "extrudePolygon" | "extrudeRectTube";
  name: string;
  /** box：最小角 */
  pos?: number[];
  size?: number[];
  /** 拉伸：草图面 */
  o?: number[];
  n?: number[];
  ax?: number[];
  /** extrudeRect / extrudeRectTube */
  cx?: number;
  cy?: number;
  w?: number;
  h?: number;
  /** extrudeRectTube：壁厚；内角圆角 = 外角 radius − wall 自动派生 */
  wall?: number;
  /** extrudeCircle */
  dia?: number;
  /** extrudePolygon */
  pts?: number[][];
  depth?: number;
  outward?: boolean;
  /** 倒圆角：草图平面内角点 (u,v) + 半径；插件按世界坐标找竖直边线后 FeatureFillet3 */
  fillets?: { u: number; v: number; radius: number }[];
};

const toFilletArgs = (
  fillets: NonNullable<Feudal3dFeatureInfo["fillets"]>,
): { u: number; v: number; radius: number }[] =>
  fillets.map((fl) => ({ u: fl.uv[0], v: fl.uv[1], radius: fl.radius }));

/** 特征树快照 → 桥接动作的 features 数组 + 期望整体包围盒（圆角记录合并进宿主特征下发） */
export function toSwBuildPayload(features: Feudal3dFeatureInfo[]): {
  features: Feudal3dSwFeature[];
  expectedBBoxMm: number[];
} {
  const swFeatures: Feudal3dSwFeature[] = features
    .filter((f) => f.type !== "fillet")
    .map((f) => {
      if (f.type === "box") {
        const size = f.size ?? [];
        if (f.fillets && f.fillets.length > 0) {
          // 带圆角的基体：以等价矩形拉伸下发（基座棱柱 o=prismOrigin、法线 +Y、x 轴 +X）
          return {
            type: "extrudeRect" as const,
            name: f.name,
            o: f.prismOrigin ?? [0, 0, 0],
            n: [0, 1, 0],
            ax: [1, 0, 0],
            cx: 0,
            cy: 0,
            w: size[0] ?? 0,
            h: size[2] ?? 0,
            depth: size[1] ?? 0,
            outward: true,
            fillets: toFilletArgs(f.fillets),
          };
        }
        return { type: "box" as const, name: f.name, pos: f.bbox.min, size };
      }
      const s = f.sketchOn;
      const base = {
        name: f.name,
        o: s?.planeOrigin,
        n: s?.normal,
        ax: s?.xDir,
        depth: f.extrude?.depth ?? 0,
        outward: f.extrude?.direction !== "向内",
      };
      const sk = f.sketch;
      if (sk && sk.kind === "rect") {
        return {
          ...base,
          type: "extrudeRect" as const,
          cx: sk.center[0],
          cy: sk.center[1],
          w: sk.width,
          h: sk.height,
          ...(f.fillets && f.fillets.length > 0 ? { fillets: toFilletArgs(f.fillets) } : null),
        };
      }
      if (sk && sk.kind === "tube") {
        // 空心方管：fillets 为外角圆角，插件侧内角自动按 radius − wall 派生
        return {
          ...base,
          type: "extrudeRectTube" as const,
          cx: sk.center[0],
          cy: sk.center[1],
          w: sk.width,
          h: sk.height,
          wall: sk.wall,
          ...(f.fillets && f.fillets.length > 0 ? { fillets: toFilletArgs(f.fillets) } : null),
        };
      }
      if (sk && sk.kind === "circle") {
        return { ...base, type: "extrudeCircle" as const, cx: sk.center[0], cy: sk.center[1], dia: sk.diameter };
      }
      if (sk && sk.kind === "hex") {
        const cx = sk.center[0];
        const cy = sk.center[1];
        const r = sk.acrossFlats / Math.sqrt(3);
        const pts = Array.from({ length: 6 }, (_, i) => {
          const a = Math.PI / 6 + (i * Math.PI) / 3;
          return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
        });
        return {
          ...base,
          type: "extrudePolygon" as const,
          pts,
          ...(f.fillets && f.fillets.length > 0 ? { fillets: toFilletArgs(f.fillets) } : null),
        };
      }
      if (sk && sk.kind === "sprocket") {
        const pts = sprocketLoop(sk.teeth, sk.tipDia / 2).map(([u, v]) => [sk.center[0] + u, sk.center[1] + v]);
        return { ...base, type: "extrudePolygon" as const, pts };
      }
      if (sk && sk.kind === "polygon") {
        return {
          ...base,
          type: "extrudePolygon" as const,
          pts: sk.points,
          ...(f.fillets && f.fillets.length > 0 ? { fillets: toFilletArgs(f.fillets) } : null),
        };
      }
      throw new Error(`特征「${f.name}」缺少草图参数，无法转换`);
    });

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const f of features) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], f.bbox.min[i]);
      max[i] = Math.max(max[i], f.bbox.max[i]);
    }
  }
  return { features: swFeatures, expectedBBoxMm: [...min, ...max] };
}

/** 默认保存路径：C:\my_data\feudal3d_models\F3D-日期-时间.sldprt */
export function defaultSwDocumentPath(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `C:\\my_data\\feudal3d_models\\F3D-${stamp}.sldprt`;
}

/** 生成结果：text 是面板上显示的一行精简结果，detail 是悬停提示里的完整信息 */
export interface SwBuildResult {
  text: string;
  detail: string;
}

/** 下发到 SolidWorks：新建零件、逐特征建模、保存并核对包围盒（结果写入 Feudal3D 日志） */
export async function buildInSolidWorks(
  features: Feudal3dFeatureInfo[],
  documentPath: string,
): Promise<SwBuildResult> {
  if (features.length === 0) throw new Error("还没有任何特征，先画一个草图拉伸吧");
  if (features.some((f) => f.type === "baseFlange" || f.type === "edgeFlange")) {
    throw new Error("钣金特征暂不支持生成到 SolidWorks，请在 Feudal3D 里继续编辑");
  }
  const { features: swFeatures, expectedBBoxMm } = toSwBuildPayload(features);
  let res;
  try {
    res = await swBridgeRequest(
      {
        action: "feudal3d_build_model",
        documentPath,
        arguments: { documentPath, features: swFeatures, expectedBBoxMm },
      },
      { userInitiated: true },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const friendly = /json|fetch|network|ECONNREFUSED|proxy/i.test(msg)
      ? "无法连接 SolidWorks 桥：请确认 SolidWorks 已打开且插件已加载（本机 8789 或 chat-proxy 8787）"
      : msg;
    appendFeudal3dLog("error", "生成到 SolidWorks 失败", `${friendly}\n目标文件：${documentPath}`);
    throw new Error(friendly);
  }
  if (!res.success) {
    appendFeudal3dLog(
      "error",
      "生成到 SolidWorks 失败",
      `${res.message || "SolidWorks 建模失败"}\n目标文件：${documentPath}`,
    );
    throw new Error(res.message || "SolidWorks 建模失败");
  }
  // BridgeResponse.Data（camelCase 序列化后为 data）：保存路径 / 实体数 / 包围盒核对结果
  const data = (res as unknown as {
    data?: {
      documentPath?: string;
      stepPath?: string;
      solidBodies?: number;
      check?: string;
      fillets?: string[];
    };
  }).data;
  const detail = [
    res.message,
    data?.documentPath ? `文件：${data.documentPath}` : "",
    data?.stepPath ? `STEP：${data.stepPath}` : "",
    data?.solidBodies != null ? `实体 ${data.solidBodies} 个` : "",
    data?.fillets?.length ? `圆角 ${data.fillets.length} 处` : "",
  ]
    .filter(Boolean)
    .join("；");
  const dev = data?.check?.match(/最大偏差 ([\d.]+) mm/)?.[1];
  const text = [
    data?.documentPath ? `已生成 ${data.documentPath.split(/[\\/]/).pop()}` : "已生成",
    dev ? `偏差 ${dev} mm` : "",
    data?.fillets?.length ? `圆角 ${data.fillets.length} 处` : "",
  ]
    .filter(Boolean)
    .join("，");
  appendFeudal3dLog(
    "ok",
    `生成到 SolidWorks 成功 · ${data?.documentPath?.split(/[\\/]/).pop() ?? documentPath.split(/[\\/]/).pop()}`,
    [detail, data?.check ? `包围盒核对：${data.check}` : ""].filter(Boolean).join("\n"),
  );
  return { text, detail };
}
