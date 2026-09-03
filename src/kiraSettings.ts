import { useEffect, useState } from "react";
import { readAppCache, writeAppCache } from "./appLocalCache";

/** KiraAI 本地项目地址的 app-cache 键（如 E:\code\KiraAI） */
const KIRA_PROJECT_PATH_KEY = "kira.projectPath";

const KIRA_SETTINGS_CHANGED_EVENT = "kira-settings:changed";

export async function readKiraProjectPath(): Promise<string> {
  const value = await readAppCache(KIRA_PROJECT_PATH_KEY);
  return value?.trim() ?? "";
}

/** 保存后广播变更，主导航与 KiraAI 页即时响应，无需重启 */
export async function writeKiraProjectPath(value: string): Promise<void> {
  await writeAppCache(KIRA_PROJECT_PATH_KEY, value.trim());
  notifyKiraSettingsChanged();
}

export function notifyKiraSettingsChanged(): void {
  window.dispatchEvent(new Event(KIRA_SETTINGS_CHANGED_EVENT));
}

export function onKiraSettingsChanged(listener: () => void): () => void {
  window.addEventListener(KIRA_SETTINGS_CHANGED_EVENT, listener);
  return () => window.removeEventListener(KIRA_SETTINGS_CHANGED_EVENT, listener);
}

/** KiraAI 本地项目地址；在通用设置里配置，配置后主导航才会显示 KiraAI 页 */
export function useKiraProjectPath(): string {
  const [projectPath, setProjectPath] = useState("");
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void readKiraProjectPath().then((value) => {
        if (!cancelled) setProjectPath(value);
      });
    };
    load();
    const off = onKiraSettingsChanged(load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);
  return projectPath;
}
