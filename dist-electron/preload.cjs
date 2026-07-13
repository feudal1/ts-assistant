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
  startPtoolsCommandBridge: () => electron.ipcRenderer.invoke("ptools-bridge:start"),
  runShellCommand: (request) => electron.ipcRenderer.invoke("shell:runCommand", request),
  caxaCommandBridge: (payload) => electron.ipcRenderer.invoke("caxa-bridge:request", payload),
  cadCommandBridge: (payload) => electron.ipcRenderer.invoke("cad-bridge:request", payload),
  swToolbarDrain: () => electron.ipcRenderer.invoke("sw-toolbar:drain"),
  openDetachedWindow: (initialTab, options) => {
    if ((options == null ? void 0 : options.autoReview) || (options == null ? void 0 : options.mode)) {
      return electron.ipcRenderer.invoke("window:openDetached", {
        tab: initialTab,
        ...options.autoReview ? { autoReview: true } : {},
        ...options.mode ? { mode: options.mode } : {}
      });
    }
    return electron.ipcRenderer.invoke("window:openDetached", initialTab);
  },
  openDetachedPopup: (initialTab, options) => electron.ipcRenderer.invoke("window:openDetachedPopup", {
    tab: initialTab,
    ...(options == null ? void 0 : options.autoReview) ? { autoReview: true } : {}
  }),
  setDetachedWindowOrbMode: (collapsed, bounds) => electron.ipcRenderer.invoke("window:setDetachedOrbMode", { collapsed, bounds }),
  getDetachedWindowBounds: () => electron.ipcRenderer.invoke("window:getDetachedBounds"),
  moveDetachedWindowBy: (deltaX, deltaY) => electron.ipcRenderer.invoke("window:moveDetachedBy", deltaX, deltaY),
  getDetachedWindowStatus: (tab) => electron.ipcRenderer.invoke("window:getDetachedStatus", tab),
  closeDetachedWindow: (tab) => electron.ipcRenderer.invoke("window:closeDetached", tab),
  closeCurrentDetachedWindow: () => electron.ipcRenderer.invoke("window:closeCurrentDetached"),
  /** 外部程序抢焦后，把键盘焦点还给当前窗口渲染进程 */
  focusRenderer: () => electron.ipcRenderer.invoke("window:focusRenderer"),
  /** 调整主窗口宽度（正数变宽、负数变窄），用于展开/收起插件日志面板时补偿宽度 */
  adjustMainWindowWidth: (delta) => electron.ipcRenderer.invoke("window:adjustWidth", delta),
  onDetachedWindowStatusChanged: (listener) => {
    const handler = (_event, payload) => {
      listener(payload);
    };
    electron.ipcRenderer.on("detached-window:status-changed", handler);
    return () => {
      electron.ipcRenderer.removeListener("detached-window:status-changed", handler);
    };
  },
  /** 插件在 SW 内写 part_drawing_status_latest.json 时由主进程 fs.watch 广播 */
  onPartDrawingStatusCacheUpdated: (listener) => {
    const handler = () => {
      listener();
    };
    electron.ipcRenderer.on("part-drawing-status:cache-updated", handler);
    return () => {
      electron.ipcRenderer.removeListener("part-drawing-status:cache-updated", handler);
    };
  },
  queryPartDrawingDimensions: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:query", options ?? {}),
  exportPartDrawingDimensionsBomExcel: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:export-excel", options),
  updatePartDrawingDimensionQuantity: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:update-quantity", options ?? {}),
  updatePartDrawingDimensionIsCut: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:update-is-cut", options ?? {}),
  getPartDrawingDimensionThumbnail: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:thumbnail", options ?? {}),
  exportAssemblyRefreshRecordsExcel: (options) => electron.ipcRenderer.invoke("assembly-refresh-records:export-excel", options),
  queryAssemblyRefreshRecords: (options) => electron.ipcRenderer.invoke("assembly-refresh-records:query", options ?? {}),
  copyFile: (options) => electron.ipcRenderer.invoke("fs:copyFile", options),
  readExcelPreview: (options) => electron.ipcRenderer.invoke("excel:read-preview", options),
  queryBomWorkflowByExcel: (options) => electron.ipcRenderer.invoke("bom-workflow:query-by-excel", options),
  queryBomWorkflowByAssembly: (options) => electron.ipcRenderer.invoke("bom-workflow:query-by-assembly", options),
  queryBomWorkflowDetail: (options) => electron.ipcRenderer.invoke("bom-workflow:query-detail", options),
  syncBomWorkflowFromExcel: (options) => electron.ipcRenderer.invoke("bom-workflow:sync-from-excel", options),
  updateBomWorkflowProductionStatus: (options) => electron.ipcRenderer.invoke("bom-workflow:update-production-status", options),
  markBomWorkflowCategoryStatus: (options) => electron.ipcRenderer.invoke("bom-workflow:mark-category-status", options),
  listTodoTasks: (options) => electron.ipcRenderer.invoke("todo-tasks:list", options ?? {}),
  saveAllTodoTasks: (options) => electron.ipcRenderer.invoke("todo-tasks:save-all", options),
  collectYesterdayReview: (options) => electron.ipcRenderer.invoke("yesterday-review:collect", options ?? {}),
  getGitPushScheduleStatus: () => electron.ipcRenderer.invoke("git-push-schedule:get-status"),
  setGitPushScheduleConfig: (config) => electron.ipcRenderer.invoke("git-push-schedule:set-config", config),
  triggerGitPushNow: () => electron.ipcRenderer.invoke("git-push-schedule:trigger-now"),
  onGitPushScheduleChanged: (listener) => {
    const handler = (_event, payload) => {
      listener(
        payload
      );
    };
    electron.ipcRenderer.on("git-push-schedule:changed", handler);
    return () => {
      electron.ipcRenderer.removeListener("git-push-schedule:changed", handler);
    };
  }
};
electron.contextBridge.exposeInMainWorld("electronAPI", api);
