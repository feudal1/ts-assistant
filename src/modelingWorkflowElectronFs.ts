import { getElectronApi } from "./electronApi";
import type { ElectronApi } from "./electronApiTypes";

export type ElectronCopyDirectoryResult = {
  success: boolean;
  message: string;
  destDir?: string;
  fileCount?: number;
};

export type ElectronEnsureDirResult = {
  success: boolean;
  message: string;
  path?: string;
};

/** copyDirectory / ensureDir 在 ElectronApi 上可能尚未同步；运行时由 preload 暴露 */
export type ElectronFsExtra = {
  copyDirectory?: (options: {
    sourceDir: string;
    destDir: string;
  }) => Promise<ElectronCopyDirectoryResult>;
  ensureDir?: (dirPath: string) => Promise<ElectronEnsureDirResult>;
};

export function getElectronFsApi():
  | (ElectronApi & ElectronFsExtra)
  | undefined {
  return getElectronApi() as (ElectronApi & ElectronFsExtra) | undefined;
}
