import { useEffect, useState } from "react";
import { getElectronApi } from "./electronApi";
import { readAppCache, writeAppCache } from "./appLocalCache";

/** KiraAI 本地项目地址的 app-cache 键（如 E:\code\KiraAI） */
const KIRA_PROJECT_PATH_KEY = "kira.projectPath";

const KIRA_SETTINGS_CHANGED_EVENT = "kira-settings:changed";

export async function readKiraProjectPath(): Promise<string> {
  const value = (await readAppCache(KIRA_PROJECT_PATH_KEY))?.trim() ?? "";
  if (value || getElectronApi()) return value;
  // 纯浏览器访问：项目地址以服务端保存为准（任意设备配置一次，全网生效）；
  // 本地 localStorage 仅作服务端不可达时的兜底显示。
  try {
    const res = await fetch("/api/kira/project-path", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { projectPath?: string };
      const serverValue = (data.projectPath ?? "").trim();
      if (serverValue) return serverValue;
    }
  } catch {
    /* 服务端不可达时用本地缓存兜底 */
  }
  return value;
}

/** 保存后广播变更，主导航与 KiraAI 页即时响应，无需重启 */
export async function writeKiraProjectPath(value: string): Promise<void> {
  const trimmed = value.trim();
  await writeAppCache(KIRA_PROJECT_PATH_KEY, trimmed);
  if (!getElectronApi()) {
    // 浏览器端同步到服务端；失败不阻断（本地缓存仍在，下次保存会再同步）
    try {
      await fetch("/api/kira/project-path", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectPath: trimmed }),
      });
    } catch {
      /* ignore */
    }
  }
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
