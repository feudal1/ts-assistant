export {};

declare module "./electronApiTypes" {
  interface ElectronApi {
    copyDirectory: (options: {
      sourceDir: string;
      destDir: string;
    }) => Promise<{
      success: boolean;
      message: string;
      destDir?: string;
      fileCount?: number;
    }>;
    ensureDir: (
      dirPath: string,
    ) => Promise<{ success: boolean; message: string; path?: string }>;
  }
}
