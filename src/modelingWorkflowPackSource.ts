import { getElectronFsApi } from "./modelingWorkflowElectronFs";
import {
  getResolvedModelingWorkflowPaths,
  joinWinPath,
  MODELING_WORKFLOW_SOURCE_MANIFEST_NAME,
  PACKED_SOURCE_SUBDIRS,
  type ModelingWorkflowSourceManifest,
} from "./modelingWorkflowConfig";

export type PackModelingWorkflowSourceResult = {
  ok: boolean;
  message: string;
  destRoot: string;
  copied: Array<{ name: string; fileCount: number; destDir: string }>;
  skipped: Array<{ name: string; reason: string }>;
};

function trimDir(p: string): string {
  return String(p ?? "").replace(/[/\\]+$/, "").trim();
}

/**
 * 把当前原模型三个库复制到目标目录（扁平布局），并写入清单。
 * 拷到另一台电脑后，把该目录设为「原模型地址」即可。
 */
export async function packModelingWorkflowSourceLibs(
  destRootRaw: string,
): Promise<PackModelingWorkflowSourceResult> {
  const destRoot = trimDir(destRootRaw);
  if (!destRoot) {
    return {
      ok: false,
      message: "请选择打包目标目录",
      destRoot: "",
      copied: [],
      skipped: [],
    };
  }

  const api = getElectronFsApi();
  if (!api?.copyDirectory || !api.writeTextFile) {
    return {
      ok: false,
      message: "网页端无法打包本地目录，请使用 Electron 版",
      destRoot,
      copied: [],
      skipped: [],
    };
  }

  const resolved = getResolvedModelingWorkflowPaths();
  const jobs: Array<{
    key: keyof typeof PACKED_SOURCE_SUBDIRS;
    label: string;
    sourceDir: string;
  }> = [
    {
      key: "frontRearSupport",
      label: "前后支撑",
      sourceDir: resolved.frontRearSupportLibDir,
    },
    {
      key: "middleRod",
      label: "装配中间杆",
      sourceDir: resolved.middleRodLibDir,
    },
    {
      key: "fixedBeam",
      label: "固定梁",
      sourceDir: resolved.fixedBeamLibDir,
    },
  ];

  const copied: PackModelingWorkflowSourceResult["copied"] = [];
  const skipped: PackModelingWorkflowSourceResult["skipped"] = [];

  if (api.ensureDir) {
    const ensured = await api.ensureDir(destRoot);
    if (!ensured.success) {
      return {
        ok: false,
        message: `无法创建目标目录：${ensured.message}`,
        destRoot,
        copied,
        skipped,
      };
    }
  }

  for (const job of jobs) {
    const exists = api.pathExists ? await api.pathExists(job.sourceDir) : false;
    if (!exists) {
      skipped.push({ name: job.label, reason: `源目录不存在：${job.sourceDir}` });
      continue;
    }
    const destDir = joinWinPath(destRoot, PACKED_SOURCE_SUBDIRS[job.key]);
    const copyRes = await api.copyDirectory({
      sourceDir: job.sourceDir,
      destDir,
    });
    if (!copyRes.success) {
      skipped.push({
        name: job.label,
        reason: copyRes.message || "复制失败",
      });
      continue;
    }
    copied.push({
      name: job.label,
      fileCount: copyRes.fileCount ?? 0,
      destDir: copyRes.destDir || destDir,
    });
  }

  if (copied.length === 0) {
    return {
      ok: false,
      message:
        skipped.length > 0
          ? `没有复制任何库：${skipped.map((s) => s.reason).join("；")}`
          : "没有复制任何库",
      destRoot,
      copied,
      skipped,
    };
  }

  const manifest: ModelingWorkflowSourceManifest = {
    kind: "modeling-workflow-source",
    version: 1,
    packedAt: new Date().toISOString(),
    dirs: { ...PACKED_SOURCE_SUBDIRS },
  };
  try {
    await api.writeTextFile(
      joinWinPath(destRoot, MODELING_WORKFLOW_SOURCE_MANIFEST_NAME),
      JSON.stringify(manifest, null, 2),
    );
  } catch (err) {
    return {
      ok: false,
      message: `库已复制，但清单写入失败：${err instanceof Error ? err.message : String(err)}`,
      destRoot,
      copied,
      skipped,
    };
  }

  const copiedText = copied
    .map((c) => `${c.name} ${c.fileCount} 个文件`)
    .join("、");
  const skipText =
    skipped.length > 0
      ? `；跳过 ${skipped.map((s) => `${s.name}（${s.reason}）`).join("、")}`
      : "";
  return {
    ok: true,
    message: `已打包到 ${destRoot}：${copiedText}${skipText}`,
    destRoot,
    copied,
    skipped,
  };
}
