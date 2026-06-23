import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { ElectronApi } from "../src/electronApiTypes";

const api: ElectronApi = {
  readTextFile: (filePath) => ipcRenderer.invoke("fs:readText", filePath),
  writeTextFile: (filePath, content) =>
    ipcRenderer.invoke("fs:writeText", filePath, content),
  writeBinaryFile: (filePath, base64Content) =>
    ipcRenderer.invoke("fs:writeBinary", filePath, base64Content),
  mkdirUniqueChild: (parentDir, baseName) =>
    ipcRenderer.invoke("fs:mkdirUniqueChild", parentDir, baseName),
  renameOrderDirectory: (oldPath, newOrderName) =>
    ipcRenderer.invoke("fs:renameOrderDirectory", oldPath, newOrderName),
  pathJoin: (...segments) => ipcRenderer.invoke("path:join", segments),
  openFile: (options) => ipcRenderer.invoke("dialog:openFile", options ?? {}),
  openFiles: (options) =>
    ipcRenderer.invoke("dialog:openFiles", options ?? {}),
  /** Electron 32+ 替代已移除的 File.path（须在 preload 中调用 webUtils） */
  getPathForFile: (file) => webUtils.getPathForFile(file),
  openDirectory: (options) =>
    ipcRenderer.invoke("dialog:openDirectory", options ?? {}),
  saveFile: (options) => ipcRenderer.invoke("dialog:saveFile", options ?? {}),
  getPath: (name) => ipcRenderer.invoke("app:getPath", name),
  getOpenAtLogin: () => ipcRenderer.invoke("app:getOpenAtLogin"),
  setOpenAtLogin: (enabled) => ipcRenderer.invoke("app:setOpenAtLogin", enabled),
  openPath: (filePath) => ipcRenderer.invoke("shell:openPath", filePath),
  showItemInFolder: (fullPath) =>
    ipcRenderer.invoke("shell:showItemInFolder", fullPath),
  copyFilesToClipboard: (filePaths) =>
    ipcRenderer.invoke("shell:copyFilesToClipboard", filePaths),
  readAppCacheKey: (key) => ipcRenderer.invoke("app-cache:read", key),
  writeAppCacheKey: (key, content) =>
    ipcRenderer.invoke("app-cache:write", key, content),
  removeAppCacheKey: (key) => ipcRenderer.invoke("app-cache:remove", key),
  swCommandBridge: (payload) =>
    ipcRenderer.invoke("sw-bridge:request", payload),
  ptoolsCommandBridge: (payload) =>
    ipcRenderer.invoke("ptools-bridge:request", payload),
  runShellCommand: (request) =>
    ipcRenderer.invoke("shell:runCommand", request),
  caxaCommandBridge: (payload) =>
    ipcRenderer.invoke("caxa-bridge:request", payload),
  cadCommandBridge: (payload) =>
    ipcRenderer.invoke("cad-bridge:request", payload),
  swToolbarDrain: () => ipcRenderer.invoke("sw-toolbar:drain"),
  openDetachedWindow: (initialTab: string, options?: { autoReview?: boolean }) =>
    ipcRenderer.invoke(
      "window:openDetached",
      options?.autoReview ? { tab: initialTab, autoReview: true } : initialTab,
    ),
  queryPartDrawingDimensions: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:query", options ?? {}),
  exportPartDrawingDimensionsBomExcel: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:export-excel", options),
  updatePartDrawingDimensionQuantity: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:update-quantity", options ?? {}),
  exportAssemblyRefreshRecordsExcel: (options) =>
    ipcRenderer.invoke("assembly-refresh-records:export-excel", options),
  readExcelPreview: (options) => ipcRenderer.invoke("excel:read-preview", options),
  queryBomWorkflowByExcel: (options) =>
    ipcRenderer.invoke("bom-workflow:query-by-excel", options),
  syncBomWorkflowFromExcel: (options) =>
    ipcRenderer.invoke("bom-workflow:sync-from-excel", options),
  updateBomWorkflowProductionStatus: (options) =>
    ipcRenderer.invoke("bom-workflow:update-production-status", options),
  markBomWorkflowCategoryStatus: (options) =>
    ipcRenderer.invoke("bom-workflow:mark-category-status", options),
  listTodoTasks: (options) => ipcRenderer.invoke("todo-tasks:list", options ?? {}),
  saveAllTodoTasks: (options) => ipcRenderer.invoke("todo-tasks:save-all", options),
  collectYesterdayReview: (options) =>
    ipcRenderer.invoke("yesterday-review:collect", options ?? {}),
};

contextBridge.exposeInMainWorld("electronAPI", api);
