"use strict";
const electron = require("electron");
const api = {
  readTextFile: (filePath) => electron.ipcRenderer.invoke("fs:readText", filePath),
  writeTextFile: (filePath, content) => electron.ipcRenderer.invoke("fs:writeText", filePath, content),
  writeBinaryFile: (filePath, base64Content) => electron.ipcRenderer.invoke("fs:writeBinary", filePath, base64Content),
  mkdirUniqueChild: (parentDir, baseName) => electron.ipcRenderer.invoke("fs:mkdirUniqueChild", parentDir, baseName),
  renameOrderDirectory: (oldPath, newOrderName) => electron.ipcRenderer.invoke("fs:renameOrderDirectory", oldPath, newOrderName),
  pathJoin: (...segments) => electron.ipcRenderer.invoke("path:join", segments),
  openFile: (options) => electron.ipcRenderer.invoke("dialog:openFile", options ?? {}),
  openFiles: (options) => electron.ipcRenderer.invoke("dialog:openFiles", options ?? {}),
  /** Electron 32+ 替代已移除的 File.path（须在 preload 中调用 webUtils） */
  getPathForFile: (file) => electron.webUtils.getPathForFile(file),
  openDirectory: (options) => electron.ipcRenderer.invoke("dialog:openDirectory", options ?? {}),
  saveFile: (options) => electron.ipcRenderer.invoke("dialog:saveFile", options ?? {}),
  getPath: (name) => electron.ipcRenderer.invoke("app:getPath", name),
  getOpenAtLogin: () => electron.ipcRenderer.invoke("app:getOpenAtLogin"),
  setOpenAtLogin: (enabled) => electron.ipcRenderer.invoke("app:setOpenAtLogin", enabled),
  openPath: (filePath) => electron.ipcRenderer.invoke("shell:openPath", filePath),
  showItemInFolder: (fullPath) => electron.ipcRenderer.invoke("shell:showItemInFolder", fullPath),
  copyFilesToClipboard: (filePaths) => electron.ipcRenderer.invoke("shell:copyFilesToClipboard", filePaths),
  readAppCacheKey: (key) => electron.ipcRenderer.invoke("app-cache:read", key),
  writeAppCacheKey: (key, content) => electron.ipcRenderer.invoke("app-cache:write", key, content),
  removeAppCacheKey: (key) => electron.ipcRenderer.invoke("app-cache:remove", key),
  swCommandBridge: (payload) => electron.ipcRenderer.invoke("sw-bridge:request", payload),
  ptoolsCommandBridge: (payload) => electron.ipcRenderer.invoke("ptools-bridge:request", payload),
  runShellCommand: (request) => electron.ipcRenderer.invoke("shell:runCommand", request),
  caxaCommandBridge: (payload) => electron.ipcRenderer.invoke("caxa-bridge:request", payload),
  cadCommandBridge: (payload) => electron.ipcRenderer.invoke("cad-bridge:request", payload),
  swToolbarDrain: () => electron.ipcRenderer.invoke("sw-toolbar:drain"),
  openDetachedWindow: (initialTab, options) => electron.ipcRenderer.invoke(
    "window:openDetached",
    (options == null ? void 0 : options.autoReview) ? { tab: initialTab, autoReview: true } : initialTab
  ),
  queryPartDrawingDimensions: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:query", options ?? {}),
  exportPartDrawingDimensionsBomExcel: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:export-excel", options),
  updatePartDrawingDimensionQuantity: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:update-quantity", options ?? {}),
  exportAssemblyRefreshRecordsExcel: (options) => electron.ipcRenderer.invoke("assembly-refresh-records:export-excel", options),
  readExcelPreview: (options) => electron.ipcRenderer.invoke("excel:read-preview", options),
  queryBomWorkflowByExcel: (options) => electron.ipcRenderer.invoke("bom-workflow:query-by-excel", options),
  syncBomWorkflowFromExcel: (options) => electron.ipcRenderer.invoke("bom-workflow:sync-from-excel", options),
  updateBomWorkflowProductionStatus: (options) => electron.ipcRenderer.invoke("bom-workflow:update-production-status", options),
  markBomWorkflowCategoryStatus: (options) => electron.ipcRenderer.invoke("bom-workflow:mark-category-status", options),
  listTodoTasks: (options) => electron.ipcRenderer.invoke("todo-tasks:list", options ?? {}),
  saveAllTodoTasks: (options) => electron.ipcRenderer.invoke("todo-tasks:save-all", options),
  collectYesterdayReview: (options) => electron.ipcRenderer.invoke("yesterday-review:collect", options ?? {})
};
electron.contextBridge.exposeInMainWorld("electronAPI", api);
