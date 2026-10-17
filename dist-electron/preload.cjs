"use strict";
const electron = require("electron");
const api = {
  readTextFile: (filePath) => electron.ipcRenderer.invoke("fs:readText", filePath),
  readBinaryFile: (filePath) => electron.ipcRenderer.invoke("fs:readBinary", filePath),
  writeTextFile: (filePath, content, encoding) => electron.ipcRenderer.invoke("fs:writeText", filePath, content, encoding),
  readPluginLogs: () => electron.ipcRenderer.invoke("plugin-logs:read"),
  clearPluginLogs: () => electron.ipcRenderer.invoke("plugin-logs:clear"),
  readTStartupLog: () => electron.ipcRenderer.invoke("t-startup-log:read"),
  clearTStartupLog: () => electron.ipcRenderer.invoke("t-startup-log:clear"),
  writeBinaryFile: (filePath, base64Content) => electron.ipcRenderer.invoke("fs:writeBinary", filePath, base64Content),
  pathExists: (filePath) => electron.ipcRenderer.invoke("fs:pathExists", filePath),
  statFile: (filePath) => electron.ipcRenderer.invoke("fs:stat", filePath),
  readdir: (dirPath, options) => electron.ipcRenderer.invoke("fs:readdir", dirPath, options),
  deleteFiles: (filePaths) => electron.ipcRenderer.invoke("fs:deleteFiles", filePaths),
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
  getComputerName: () => electron.ipcRenderer.invoke("system:hostname"),
  relaunchApp: () => electron.ipcRenderer.invoke("app:relaunch"),
  getOpenAtLogin: () => electron.ipcRenderer.invoke("app:getOpenAtLogin"),
  setOpenAtLogin: (enabled) => electron.ipcRenderer.invoke("app:setOpenAtLogin", enabled),
  createDesktopShortcut: () => electron.ipcRenderer.invoke("app:createDesktopShortcut"),
  openPath: (filePath) => electron.ipcRenderer.invoke("shell:openPath", filePath),
  openCadDxfCentered: (filePath) => electron.ipcRenderer.invoke("shell:openCadDxf", filePath),
  openExternalUrl: (url) => electron.ipcRenderer.invoke("shell:openExternal", url),
  showItemInFolder: (fullPath) => electron.ipcRenderer.invoke("shell:showItemInFolder", fullPath),
  copyFilesToClipboard: (filePaths) => electron.ipcRenderer.invoke("shell:copyFilesToClipboard", filePaths),
  queryPlanQuotas: () => electron.ipcRenderer.invoke("plan-quota:query"),
  kiraAutoLogin: () => electron.ipcRenderer.invoke("kira:auto-login"),
  kiraStart: (payload) => electron.ipcRenderer.invoke("kira:start", payload ?? {}),
  kiraRestart: (payload) => electron.ipcRenderer.invoke("kira:restart", payload ?? {}),
  kiraReadLog: (payload) => electron.ipcRenderer.invoke("kira:read-log", payload ?? {}),
  kiraClearLog: (payload) => electron.ipcRenderer.invoke("kira:clear-log", payload ?? {}),
  kiraDownload: (payload) => electron.ipcRenderer.invoke("kira:download", payload ?? {}),
  paAgentStart: () => electron.ipcRenderer.invoke("pa-agent:start"),
  paAgentStop: () => electron.ipcRenderer.invoke("pa-agent:stop"),
  paAgentStatus: () => electron.ipcRenderer.invoke("pa-agent:status"),
  paAgentReadLog: () => electron.ipcRenderer.invoke("pa-agent:read-log"),
  paAgentClearLog: () => electron.ipcRenderer.invoke("pa-agent:clear-log"),
  onKiraDownloadProgress: (listener) => {
    const handler = (_event, payload) => {
      listener(payload);
    };
    electron.ipcRenderer.on("kira:download-progress", handler);
    return () => {
      electron.ipcRenderer.removeListener("kira:download-progress", handler);
    };
  },
  chili3dServe: (payload) => electron.ipcRenderer.invoke("chili3d:serve", payload ?? {}),
  buildDistributionAndCopy: () => electron.ipcRenderer.invoke("distribution:build-and-copy"),
  readAppCacheKey: (key) => electron.ipcRenderer.invoke("app-cache:read", key),
  writeAppCacheKey: (key, content) => electron.ipcRenderer.invoke("app-cache:write", key, content),
  removeAppCacheKey: (key) => electron.ipcRenderer.invoke("app-cache:remove", key),
  listCadGeometryPatterns: () => electron.ipcRenderer.invoke("cad-patterns:list"),
  saveCadGeometryPattern: (payload) => electron.ipcRenderer.invoke("cad-patterns:save", payload),
  removeCadGeometryPattern: (signature) => electron.ipcRenderer.invoke("cad-patterns:remove", signature),
  swCommandBridge: (payload) => electron.ipcRenderer.invoke("sw-bridge:request", payload),
  ptoolsCommandBridge: (payload) => electron.ipcRenderer.invoke("ptools-bridge:request", payload),
  startPtoolsCommandBridge: () => electron.ipcRenderer.invoke("ptools-bridge:start"),
  runShellCommand: (request) => electron.ipcRenderer.invoke("shell:runCommand", request),
  cadCommandBridge: (payload) => electron.ipcRenderer.invoke("cad-bridge:request", payload),
  swToolbarDrain: () => electron.ipcRenderer.invoke("sw-toolbar:drain"),
  openDetachedWindow: (initialTab, options) => {
    const hasExtra = (options == null ? void 0 : options.autoReview) || (options == null ? void 0 : options.mode) || (options == null ? void 0 : options.hallTab) || (options == null ? void 0 : options.excelPath) || (options == null ? void 0 : options.assemblyPath) || (options == null ? void 0 : options.orderFolderName) || (options == null ? void 0 : options.exportType) || (options == null ? void 0 : options.prepMachineName) || (options == null ? void 0 : options.prepOrderFolderName) || (options == null ? void 0 : options.targetUnits);
    if (hasExtra) {
      return electron.ipcRenderer.invoke("window:openDetached", {
        tab: initialTab,
        ...options.autoReview ? { autoReview: true } : {},
        ...options.mode ? { mode: options.mode } : {},
        ...options.hallTab ? { hallTab: options.hallTab } : {},
        ...options.excelPath ? { excelPath: options.excelPath } : {},
        ...options.assemblyPath ? { assemblyPath: options.assemblyPath } : {},
        ...options.orderFolderName ? { orderFolderName: options.orderFolderName } : {},
        ...options.exportType ? { exportType: options.exportType } : {},
        ...options.prepMachineName ? { prepMachineName: options.prepMachineName } : {},
        ...options.prepOrderFolderName ? { prepOrderFolderName: options.prepOrderFolderName } : {},
        ...options.targetUnits ? { targetUnits: options.targetUnits } : {}
      });
    }
    return electron.ipcRenderer.invoke("window:openDetached", initialTab);
  },
  openDetachedPopup: (initialTab, options) => electron.ipcRenderer.invoke("window:openDetachedPopup", {
    tab: initialTab,
    ...(options == null ? void 0 : options.autoReview) ? { autoReview: true } : {},
    ...(options == null ? void 0 : options.mini) ? { mini: true } : {},
    ...(options == null ? void 0 : options.hallTab) ? { hallTab: options.hallTab } : {},
    ...(options == null ? void 0 : options.excelPath) ? { excelPath: options.excelPath } : {},
    ...(options == null ? void 0 : options.assemblyPath) ? { assemblyPath: options.assemblyPath } : {},
    ...(options == null ? void 0 : options.orderFolderName) ? { orderFolderName: options.orderFolderName } : {},
    ...(options == null ? void 0 : options.exportType) ? { exportType: options.exportType } : {},
    ...(options == null ? void 0 : options.prepMachineName) ? { prepMachineName: options.prepMachineName } : {},
    ...(options == null ? void 0 : options.prepOrderFolderName) ? { prepOrderFolderName: options.prepOrderFolderName } : {},
    ...(options == null ? void 0 : options.targetUnits) ? { targetUnits: options.targetUnits } : {}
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
  getWindowAlwaysOnTop: () => electron.ipcRenderer.invoke("window:getAlwaysOnTop"),
  setWindowAlwaysOnTop: (on) => electron.ipcRenderer.invoke("window:setAlwaysOnTop", on),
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
  exportRollerBom: (options) => electron.ipcRenderer.invoke("part-drawing-status:export-roller-bom", options),
  copyFile: (options) => electron.ipcRenderer.invoke("fs:copyFile", options),
  copyDirectory: (options) => electron.ipcRenderer.invoke("fs:copyDirectory", options),
  ensureDir: (dirPath) => electron.ipcRenderer.invoke("fs:ensureDir", dirPath),
  readExcelPreview: (options) => electron.ipcRenderer.invoke("excel:read-preview", options),
  queryBomWorkflowByExcel: (options) => electron.ipcRenderer.invoke("bom-workflow:query-by-excel", options),
  queryBomWorkflowByAssembly: (options) => electron.ipcRenderer.invoke("bom-workflow:query-by-assembly", options),
  queryBomWorkflowDetail: (options) => electron.ipcRenderer.invoke("bom-workflow:query-detail", options),
  syncBomWorkflowFromExcel: (options) => electron.ipcRenderer.invoke("bom-workflow:sync-from-excel", options),
  updateBomWorkflowProductionStatus: (options) => electron.ipcRenderer.invoke("bom-workflow:update-production-status", options),
  markBomWorkflowCategoryStatus: (options) => electron.ipcRenderer.invoke("bom-workflow:mark-category-status", options),
  listPartBomExports: (options) => electron.ipcRenderer.invoke("bom-workflow:list-part-bom-exports", options ?? {}),
  setBomExportWorkflowComplete: (options) => electron.ipcRenderer.invoke("bom-workflow:set-export-workflow-complete", options),
  aggregateIncompletePartBom: (options) => electron.ipcRenderer.invoke("bom-workflow:aggregate-incomplete-parts", options ?? {}),
  aggregateIncompleteMachineCatalog: (options) => electron.ipcRenderer.invoke("bom-workflow:aggregate-incomplete-machines", options ?? {}),
  listTodoTasks: (options) => electron.ipcRenderer.invoke("todo-tasks:list", options ?? {}),
  saveAllTodoTasks: (options) => electron.ipcRenderer.invoke("todo-tasks:save-all", options),
  listExtraPartItems: (options) => electron.ipcRenderer.invoke("extra-part-items:list", options ?? {}),
  saveAllExtraPartItems: (options) => electron.ipcRenderer.invoke("extra-part-items:save-all", options),
  collectYesterdayReview: (options) => electron.ipcRenderer.invoke("yesterday-review:collect", options ?? {}),
  getGitPushScheduleStatus: () => electron.ipcRenderer.invoke("git-push-schedule:get-status"),
  setGitPushScheduleConfig: (config) => electron.ipcRenderer.invoke("git-push-schedule:set-config", config),
  triggerGitPushNow: (commitMessage, opts) => electron.ipcRenderer.invoke("git-push-schedule:trigger-now", commitMessage, opts),
  cancelSystemShutdown: () => electron.ipcRenderer.invoke("system:shutdown-cancel"),
  triggerGitPullNow: () => electron.ipcRenderer.invoke("git-pull:trigger-now"),
  getGitBehindStatus: () => electron.ipcRenderer.invoke("git-behind:check"),
  collectFleetHeartbeat: () => electron.ipcRenderer.invoke("fleet:collect-heartbeat"),
  fleetExecuteCommand: (command) => electron.ipcRenderer.invoke("fleet:execute-command", command),
  onGitBehindChanged: (listener) => {
    const handler = (_event, payload) => {
      listener(
        payload
      );
    };
    electron.ipcRenderer.on("git-behind:changed", handler);
    return () => {
      electron.ipcRenderer.removeListener("git-behind:changed", handler);
    };
  },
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
  },
  getCodeSyncStatus: () => electron.ipcRenderer.invoke("code-sync:get-status"),
  setCodeSyncConfig: (patch) => electron.ipcRenderer.invoke("code-sync:set-config", patch),
  triggerCodeSyncNow: () => electron.ipcRenderer.invoke("code-sync:trigger-now"),
  undoCodeSync: (payload) => electron.ipcRenderer.invoke("code-sync:undo", payload),
  refreshCodeSyncPending: () => electron.ipcRenderer.invoke("code-sync:refresh-pending"),
  onCodeSyncChanged: (listener) => {
    const handler = (_event, payload) => {
      listener(payload);
    };
    electron.ipcRenderer.on("code-sync:changed", handler);
    return () => electron.ipcRenderer.removeListener("code-sync:changed", handler);
  },
  getDesktopShellState: () => electron.ipcRenderer.invoke("desktop-shell:get-state"),
  setNativeTaskbarHidden: (hidden) => electron.ipcRenderer.invoke("desktop-shell:set-native-taskbar", hidden),
  toggleMainWindow: () => electron.ipcRenderer.invoke("desktop-shell:toggle-main"),
  togglePageMenu: () => electron.ipcRenderer.invoke("desktop-shell:toggle-menu"),
  openAppPage: (tab) => electron.ipcRenderer.invoke("desktop-shell:open-page", tab),
  showDesktopSubtitle: (text) => electron.ipcRenderer.invoke("desktop-shell:show-subtitle", text),
  listTaskbarShortcuts: () => electron.ipcRenderer.invoke("desktop-shell:list-shortcuts"),
  launchTaskbarShortcut: (lnkPath) => electron.ipcRenderer.invoke("desktop-shell:launch-shortcut", lnkPath),
  listOpenWindows: () => electron.ipcRenderer.invoke("desktop-shell:list-windows"),
  listTrayIcons: () => electron.ipcRenderer.invoke("desktop-shell:list-tray-icons"),
  clickTrayIcon: (id) => electron.ipcRenderer.invoke("desktop-shell:click-tray-icon", id),
  getTaskbarBattery: () => electron.ipcRenderer.invoke("desktop-shell:battery"),
  getTaskbarVolume: () => electron.ipcRenderer.invoke("desktop-shell:volume"),
  setTaskbarVolume: (percent) => electron.ipcRenderer.invoke("desktop-shell:volume-set", percent),
  toggleTaskbarMute: () => electron.ipcRenderer.invoke("desktop-shell:volume-mute"),
  toggleOpenWindow: (hwnd) => electron.ipcRenderer.invoke("desktop-shell:toggle-window", hwnd),
  toggleTouchKeyboard: () => electron.ipcRenderer.invoke("desktop-shell:toggle-keyboard"),
  toggleVirtualTouchpad: () => electron.ipcRenderer.invoke("desktop-shell:toggle-touchpad"),
  sendVirtualTouchpad: (input) => electron.ipcRenderer.send("desktop-shell:touchpad-input", input),
  onVirtualTouchpad: (listener) => {
    const handler = (_event, open) => {
      listener(open === true);
    };
    electron.ipcRenderer.on("desktop-shell:touchpad", handler);
    return () => {
      electron.ipcRenderer.removeListener("desktop-shell:touchpad", handler);
    };
  },
  openTaskManager: () => electron.ipcRenderer.invoke("desktop-shell:open-task-manager"),
  toggleVolumePopup: () => electron.ipcRenderer.invoke("desktop-shell:toggle-volume-popup"),
  openWindowsSearch: () => electron.ipcRenderer.invoke("desktop-shell:open-search"),
  quitDesktopApp: () => electron.ipcRenderer.invoke("desktop-shell:quit"),
  confirmPushThenShutdown: () => electron.ipcRenderer.invoke("desktop-shell:confirm-push-shutdown"),
  onDesktopShellChanged: (listener) => {
    const handler = (_event, payload) => {
      listener(payload);
    };
    electron.ipcRenderer.on("desktop-shell:changed", handler);
    return () => electron.ipcRenderer.removeListener("desktop-shell:changed", handler);
  },
  fetchStockDaily: (code, name) => electron.ipcRenderer.invoke("stock:fetch-daily", code, name),
  fetchStockPickFilters: (code) => electron.ipcRenderer.invoke("stock:fetch-pick-filters", code),
  fetchStockBigMoney: (code) => electron.ipcRenderer.invoke("stock:fetch-big-money", code)
};
electron.contextBridge.exposeInMainWorld("electronAPI", api);
