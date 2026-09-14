import { useEffect, useState } from "react";
import { readAppCache, writeAppCache } from "./appLocalCache";

/** Chili3D 本地项目地址的 app-cache 键（如 C:\othercode\chili3d-0.7.0） */
const CHILI3D_PROJECT_PATH_KEY = "chili3d.projectPath";

const CHILI3D_SETTINGS_CHANGED_EVENT = "chili3d-settings:changed";

export async function readChili3dProjectPath(): Promise<string> {
  const value = await readAppCache(CHILI3D_PROJECT_PATH_KEY);
  return value?.trim() ?? "";
}

/** 保存后广播变更，主导航与 Chili3D 页即时响应，无需重启 */
export async function writeChili3dProjectPath(value: string): Promise<void> {
  await writeAppCache(CHILI3D_PROJECT_PATH_KEY, value.trim());
  notifyChili3dSettingsChanged();
}

export function notifyChili3dSettingsChanged(): void {
  window.dispatchEvent(new Event(CHILI3D_SETTINGS_CHANGED_EVENT));
}

export function onChili3dSettingsChanged(listener: () => void): () => void {
  window.addEventListener(CHILI3D_SETTINGS_CHANGED_EVENT, listener);
  return () => window.removeEventListener(CHILI3D_SETTINGS_CHANGED_EVENT, listener);
}

/** Chili3D 本地项目地址；在通用设置里配置，配置后主导航才会显示 Chili3D 页 */
export function useChili3dProjectPath(): string {
  const [projectPath, setProjectPath] = useState("");
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void readChili3dProjectPath().then((value) => {
        if (!cancelled) setProjectPath(value);
      });
    };
    load();
    const off = onChili3dSettingsChanged(load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);
  return projectPath;
}
