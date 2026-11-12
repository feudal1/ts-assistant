import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { ElectronApi } from "../src/electronApiTypes";

const api: ElectronApi = {
  readTextFile: (filePath) => ipcRenderer.invoke("fs:readText", filePath),
  readBinaryFile: (filePath) => ipcRenderer.invoke("fs:readBinary", filePath),
  writeTextFile: (filePath, content, encoding) =>
    ipcRenderer.invoke("fs:writeText", filePath, content, encoding),
  readPluginLogs: () => ipcRenderer.invoke("plugin-logs:read"),
  clearPluginLogs: () => ipcRenderer.invoke("plugin-logs:clear"),
  readTStartupLog: () => ipcRenderer.invoke("t-startup-log:read"),
  clearTStartupLog: () => ipcRenderer.invoke("t-startup-log:clear"),
  writeBinaryFile: (filePath, base64Content) =>
    ipcRenderer.invoke("fs:writeBinary", filePath, base64Content),
  pathExists: (filePath) => ipcRenderer.invoke("fs:pathExists", filePath),
  statFile: (filePath) => ipcRenderer.invoke("fs:stat", filePath),
  readdir: (dirPath, options) =>
    ipcRenderer.invoke("fs:readdir", dirPath, options),
  deleteFiles: (filePaths) => ipcRenderer.invoke("fs:deleteFiles", filePaths),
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
  getComputerName: () => ipcRenderer.invoke("system:hostname"),
  relaunchApp: () => ipcRenderer.invoke("app:relaunch"),
  getOpenAtLogin: () => ipcRenderer.invoke("app:getOpenAtLogin"),
  setOpenAtLogin: (enabled) => ipcRenderer.invoke("app:setOpenAtLogin", enabled),
  createDesktopShortcut: () => ipcRenderer.invoke("app:createDesktopShortcut"),
  openPath: (filePath) => ipcRenderer.invoke("shell:openPath", filePath),
  openCadDxfCentered: (filePath) => ipcRenderer.invoke("shell:openCadDxf", filePath),
  openExternalUrl: (url) => ipcRenderer.invoke("shell:openExternal", url),
  showItemInFolder: (fullPath) =>
    ipcRenderer.invoke("shell:showItemInFolder", fullPath),
  copyFilesToClipboard: (filePaths) =>
    ipcRenderer.invoke("shell:copyFilesToClipboard", filePaths),
  queryPlanQuotas: () => ipcRenderer.invoke("plan-quota:query"),
  kiraAutoLogin: () => ipcRenderer.invoke("kira:auto-login"),
  kiraStart: (payload) => ipcRenderer.invoke("kira:start", payload ?? {}),
  kiraRestart: (payload) => ipcRenderer.invoke("kira:restart", payload ?? {}),
  kiraReadLog: (payload) => ipcRenderer.invoke("kira:read-log", payload ?? {}),
  kiraClearLog: (payload) => ipcRenderer.invoke("kira:clear-log", payload ?? {}),
  kiraDownload: (payload) => ipcRenderer.invoke("kira:download", payload ?? {}),
  paAgentStart: () => ipcRenderer.invoke("pa-agent:start"),
  paAgentStop: () => ipcRenderer.invoke("pa-agent:stop"),
  paAgentStatus: () => ipcRenderer.invoke("pa-agent:status"),
  paAgentReadLog: () => ipcRenderer.invoke("pa-agent:read-log"),
  paAgentClearLog: () => ipcRenderer.invoke("pa-agent:clear-log"),
  onKiraDownloadProgress: (listener) => {
    const handler = (_event: unknown, payload: unknown) => {
      listener(payload as import("../src/electronApiTypes").KiraDownloadProgress);
    };
    ipcRenderer.on("kira:download-progress", handler);
    return () => {
      ipcRenderer.removeListener("kira:download-progress", handler);
    };
  },
  chili3dServe: (payload) => ipcRenderer.invoke("chili3d:serve", payload ?? {}),
  buildDistributionAndCopy: () =>
    ipcRenderer.invoke("distribution:build-and-copy"),
  readAppCacheKey: (key) => ipcRenderer.invoke("app-cache:read", key),
  writeAppCacheKey: (key, content) =>
    ipcRenderer.invoke("app-cache:write", key, content),
  removeAppCacheKey: (key) => ipcRenderer.invoke("app-cache:remove", key),
  listCadGeometryPatterns: () => ipcRenderer.invoke("cad-patterns:list"),
  saveCadGeometryPattern: (payload) => ipcRenderer.invoke("cad-patterns:save", payload),
  removeCadGeometryPattern: (signature) => ipcRenderer.invoke("cad-patterns:remove", signature),
  swCommandBridge: (payload) =>
    ipcRenderer.invoke("sw-bridge:request", payload),
  ptoolsCommandBridge: (payload) =>
    ipcRenderer.invoke("ptools-bridge:request", payload),
  startPtoolsCommandBridge: () => ipcRenderer.invoke("ptools-bridge:start"),
  runShellCommand: (request) =>
    ipcRenderer.invoke("shell:runCommand", request),
  cadCommandBridge: (payload) =>
    ipcRenderer.invoke("cad-bridge:request", payload),
  swToolbarDrain: () => ipcRenderer.invoke("sw-toolbar:drain"),
  openDetachedWindow: (
    initialTab: string,
    options?: {
      autoReview?: boolean;
      mode?: "float" | "popup";
      hallTab?: string;
      excelPath?: string;
      assemblyPath?: string;
      orderFolderName?: string;
      exportType?: string;
      prepMachineName?: string;
      prepOrderFolderName?: string;
      targetUnits?: string;
    },
  ) => {
    const hasExtra =
      options?.autoReview ||
      options?.mode ||
      options?.hallTab ||
      options?.excelPath ||
      options?.assemblyPath ||
      options?.orderFolderName ||
      options?.exportType ||
      options?.prepMachineName ||
      options?.prepOrderFolderName ||
      options?.targetUnits;
    if (hasExtra) {
      return ipcRenderer.invoke("window:openDetached", {
        tab: initialTab,
        ...(options.autoReview ? { autoReview: true } : {}),
        ...(options.mode ? { mode: options.mode } : {}),
        ...(options.hallTab ? { hallTab: options.hallTab } : {}),
        ...(options.excelPath ? { excelPath: options.excelPath } : {}),
        ...(options.assemblyPath ? { assemblyPath: options.assemblyPath } : {}),
        ...(options.orderFolderName
          ? { orderFolderName: options.orderFolderName }
          : {}),
        ...(options.exportType ? { exportType: options.exportType } : {}),
        ...(options.prepMachineName
          ? { prepMachineName: options.prepMachineName }
          : {}),
        ...(options.prepOrderFolderName
          ? { prepOrderFolderName: options.prepOrderFolderName }
          : {}),
        ...(options.targetUnits ? { targetUnits: options.targetUnits } : {}),
      });
    }
    return ipcRenderer.invoke("window:openDetached", initialTab);
  },
  openDetachedPopup: (
    initialTab: string,
    options?: {
      autoReview?: boolean;
      hallTab?: string;
      excelPath?: string;
      assemblyPath?: string;
      orderFolderName?: string;
      exportType?: string;
      prepMachineName?: string;
      prepOrderFolderName?: string;
      targetUnits?: string;
      mini?: boolean;
    },
  ) =>
    ipcRenderer.invoke("window:openDetachedPopup", {
      tab: initialTab,
      ...(options?.autoReview ? { autoReview: true } : {}),
      ...(options?.mini ? { mini: true } : {}),
      ...(options?.hallTab ? { hallTab: options.hallTab } : {}),
      ...(options?.excelPath ? { excelPath: options.excelPath } : {}),
      ...(options?.assemblyPath ? { assemblyPath: options.assemblyPath } : {}),
      ...(options?.orderFolderName
        ? { orderFolderName: options.orderFolderName }
        : {}),
      ...(options?.exportType ? { exportType: options.exportType } : {}),
      ...(options?.prepMachineName
        ? { prepMachineName: options.prepMachineName }
        : {}),
      ...(options?.prepOrderFolderName
        ? { prepOrderFolderName: options.prepOrderFolderName }
        : {}),
      ...(options?.targetUnits ? { targetUnits: options.targetUnits } : {}),
    }),
  setDetachedWindowOrbMode: (
    collapsed: boolean,
    bounds?: { x: number; y: number; width: number; height: number },
  ) => ipcRenderer.invoke("window:setDetachedOrbMode", { collapsed, bounds }),
  getDetachedWindowBounds: () => ipcRenderer.invoke("window:getDetachedBounds"),
  moveDetachedWindowBy: (deltaX: number, deltaY: number) =>
    ipcRenderer.invoke("window:moveDetachedBy", deltaX, deltaY),
  getDetachedWindowStatus: (tab: string) =>
    ipcRenderer.invoke("window:getDetachedStatus", tab),
  closeDetachedWindow: (tab: string) =>
    ipcRenderer.invoke("window:closeDetached", tab),
  closeCurrentDetachedWindow: () =>
    ipcRenderer.invoke("window:closeCurrentDetached"),
  /** 外部程序抢焦后，把键盘焦点还给当前窗口渲染进程 */
  focusRenderer: () => ipcRenderer.invoke("window:focusRenderer"),
  /** 调整主窗口宽度（正数变宽、负数变窄），用于展开/收起插件日志面板时补偿宽度 */
  adjustMainWindowWidth: (delta: number) =>
    ipcRenderer.invoke("window:adjustWidth", delta),
  getWindowAlwaysOnTop: () => ipcRenderer.invoke("window:getAlwaysOnTop"),
  setWindowAlwaysOnTop: (on: boolean) =>
    ipcRenderer.invoke("window:setAlwaysOnTop", on),
  onDetachedWindowStatusChanged: (listener) => {
    const handler = (_event: unknown, payload: unknown) => {
      listener(payload as import("../src/electronApiTypes").DetachedWindowStatusEvent);
    };
    ipcRenderer.on("detached-window:status-changed", handler);
    return () => {
      ipcRenderer.removeListener("detached-window:status-changed", handler);
    };
  },
  /** 插件在 SW 内写 part_drawing_status_latest.json 时由主进程 fs.watch 广播 */
  onPartDrawingStatusCacheUpdated: (listener) => {
    const handler = (): void => {
      listener();
    };
    ipcRenderer.on("part-drawing-status:cache-updated", handler);
    return () => {
      ipcRenderer.removeListener("part-drawing-status:cache-updated", handler);
    };
  },
  queryPartDrawingDimensions: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:query", options ?? {}),
  exportPartDrawingDimensionsBomExcel: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:export-excel", options),
  updatePartDrawingDimensionQuantity: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:update-quantity", options ?? {}),
  updatePartDrawingDimensionIsCut: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:update-is-cut", options ?? {}),
  getPartDrawingDimensionThumbnail: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:thumbnail", options ?? {}),
  exportAssemblyRefreshRecordsExcel: (options) =>
    ipcRenderer.invoke("assembly-refresh-records:export-excel", options),
  queryAssemblyRefreshRecords: (options) =>
    ipcRenderer.invoke("assembly-refresh-records:query", options ?? {}),
  exportRollerBom: (options) =>
    ipcRenderer.invoke("part-drawing-status:export-roller-bom", options),
  copyFile: (options) => ipcRenderer.invoke("fs:copyFile", options),
  copyDirectory: (options) => ipcRenderer.invoke("fs:copyDirectory", options),
  ensureDir: (dirPath) => ipcRenderer.invoke("fs:ensureDir", dirPath),
  readExcelPreview: (options) => ipcRenderer.invoke("excel:read-preview", options),
  queryBomWorkflowByExcel: (options) =>
    ipcRenderer.invoke("bom-workflow:query-by-excel", options),
  queryBomWorkflowByAssembly: (options) =>
    ipcRenderer.invoke("bom-workflow:query-by-assembly", options),
  queryBomWorkflowDetail: (options) =>
    ipcRenderer.invoke("bom-workflow:query-detail", options),
  syncBomWorkflowFromExcel: (options) =>
    ipcRenderer.invoke("bom-workflow:sync-from-excel", options),
  updateBomWorkflowProductionStatus: (options) =>
    ipcRenderer.invoke("bom-workflow:update-production-status", options),
  markBomWorkflowCategoryStatus: (options) =>
    ipcRenderer.invoke("bom-workflow:mark-category-status", options),
  listPartBomExports: (options) =>
    ipcRenderer.invoke("bom-workflow:list-part-bom-exports", options ?? {}),
  setBomExportWorkflowComplete: (options) =>
    ipcRenderer.invoke("bom-workflow:set-export-workflow-complete", options),
  aggregateIncompletePartBom: (options) =>
    ipcRenderer.invoke("bom-workflow:aggregate-incomplete-parts", options ?? {}),
  aggregateIncompleteMachineCatalog: (options) =>
    ipcRenderer.invoke("bom-workflow:aggregate-incomplete-machines", options ?? {}),
  listTodoTasks: (options) => ipcRenderer.invoke("todo-tasks:list", options ?? {}),
  saveAllTodoTasks: (options) => ipcRenderer.invoke("todo-tasks:save-all", options),
  listExtraPartItems: (options) =>
    ipcRenderer.invoke("extra-part-items:list", options ?? {}),
  saveAllExtraPartItems: (options) =>
    ipcRenderer.invoke("extra-part-items:save-all", options),
  collectYesterdayReview: (options) =>
    ipcRenderer.invoke("yesterday-review:collect", options ?? {}),
  getGitPushScheduleStatus: () =>
    ipcRenderer.invoke("git-push-schedule:get-status"),
  setGitPushScheduleConfig: (config) =>
    ipcRenderer.invoke("git-push-schedule:set-config", config),
  triggerGitPushNow: (commitMessage, opts) =>
    ipcRenderer.invoke("git-push-schedule:trigger-now", commitMessage, opts),
  cancelSystemShutdown: () => ipcRenderer.invoke("system:shutdown-cancel"),
  triggerGitPullNow: () => ipcRenderer.invoke("git-pull:trigger-now"),
  getGitBehindStatus: () => ipcRenderer.invoke("git-behind:check"),
  collectFleetHeartbeat: () => ipcRenderer.invoke("fleet:collect-heartbeat"),
  fleetExecuteCommand: (command) =>
    ipcRenderer.invoke("fleet:execute-command", command),
  onGitBehindChanged: (listener) => {
    const handler = (_event: unknown, payload: unknown) => {
      listener(
        payload as import("../src/electronApiTypes").GitBehindStatus,
      );
    };
    ipcRenderer.on("git-behind:changed", handler);
    return () => {
      ipcRenderer.removeListener("git-behind:changed", handler);
    };
  },
  onGitPushScheduleChanged: (listener) => {
    const handler = (_event: unknown, payload: unknown) => {
      listener(
        payload as import("../src/electronApiTypes").GitPushScheduleStatus,
      );
    };
    ipcRenderer.on("git-push-schedule:changed", handler);
    return () => {
      ipcRenderer.removeListener("git-push-schedule:changed", handler);
    };
  },
  getCodeSyncStatus: () => ipcRenderer.invoke("code-sync:get-status"),
  setCodeSyncConfig: (patch) =>
    ipcRenderer.invoke("code-sync:set-config", patch),
  triggerCodeSyncNow: () => ipcRenderer.invoke("code-sync:trigger-now"),
  undoCodeSync: (payload) => ipcRenderer.invoke("code-sync:undo", payload),
  refreshCodeSyncPending: () => ipcRenderer.invoke("code-sync:refresh-pending"),
  onCodeSyncChanged: (listener) => {
    const handler = (_event: unknown, payload: unknown) => {
      listener(payload as import("../src/electronApiTypes").CodeSyncStatus);
    };
    ipcRenderer.on("code-sync:changed", handler);
    return () => ipcRenderer.removeListener("code-sync:changed", handler);
  },
  getDesktopShellState: () => ipcRenderer.invoke("desktop-shell:get-state"),
  setNativeTaskbarHidden: (hidden) =>
    ipcRenderer.invoke("desktop-shell:set-native-taskbar", hidden),
  toggleMainWindow: () => ipcRenderer.invoke("desktop-shell:toggle-main"),
  togglePageMenu: () => ipcRenderer.invoke("desktop-shell:toggle-menu"),
  openAppPage: (tab) => ipcRenderer.invoke("desktop-shell:open-page", tab),
  showDesktopSubtitle: (text) => ipcRenderer.invoke("desktop-shell:show-subtitle", text),
  listTaskbarShortcuts: () => ipcRenderer.invoke("desktop-shell:list-shortcuts"),
  launchTaskbarShortcut: (lnkPath) =>
    ipcRenderer.invoke("desktop-shell:launch-shortcut", lnkPath),
  listOpenWindows: () => ipcRenderer.invoke("desktop-shell:list-windows"),
  listTrayIcons: () => ipcRenderer.invoke("desktop-shell:list-tray-icons"),
  clickTrayIcon: (id) => ipcRenderer.invoke("desktop-shell:click-tray-icon", id),
  getTaskbarBattery: () => ipcRenderer.invoke("desktop-shell:battery"),
  getTaskbarVolume: () => ipcRenderer.invoke("desktop-shell:volume"),
  setTaskbarVolume: (percent) => ipcRenderer.invoke("desktop-shell:volume-set", percent),
  toggleTaskbarMute: () => ipcRenderer.invoke("desktop-shell:volume-mute"),
  toggleOpenWindow: (hwnd) => ipcRenderer.invoke("desktop-shell:toggle-window", hwnd),
  closeOpenWindow: (hwnd) => ipcRenderer.invoke("desktop-shell:close-window", hwnd),
  toggleTouchKeyboard: () => ipcRenderer.invoke("desktop-shell:toggle-keyboard"),
  toggleVirtualTouchpad: () => ipcRenderer.invoke("desktop-shell:toggle-touchpad"),
  sendVirtualTouchpad: (input) => ipcRenderer.send("desktop-shell:touchpad-input", input),
  onVirtualTouchpad: (listener) => {
    const handler = (_event: unknown, open: unknown) => {
      listener(open === true);
    };
    ipcRenderer.on("desktop-shell:touchpad", handler);
    return () => {
      ipcRenderer.removeListener("desktop-shell:touchpad", handler);
    };
  },
  openTaskManager: () => ipcRenderer.invoke("desktop-shell:open-task-manager"),
  toggleVolumePopup: () => ipcRenderer.invoke("desktop-shell:toggle-volume-popup"),
  toggleActivityPopup: () => ipcRenderer.invoke("desktop-shell:toggle-activity-popup"),
  openWindowsSearch: () => ipcRenderer.invoke("desktop-shell:open-search"),
  quitDesktopApp: () => ipcRenderer.invoke("desktop-shell:quit"),
  confirmPushThenShutdown: () =>
    ipcRenderer.invoke("desktop-shell:confirm-push-shutdown"),
  onDesktopShellChanged: (listener) => {
    const handler = (_event: unknown, payload: unknown) => {
      listener(payload as import("../src/electronApiTypes").DesktopShellState);
    };
    ipcRenderer.on("desktop-shell:changed", handler);
    return () => ipcRenderer.removeListener("desktop-shell:changed", handler);
  },
  fetchStockDaily: (code, name) => ipcRenderer.invoke("stock:fetch-daily", code, name),
  fetchStockMinute: (code, scale, name) => ipcRenderer.invoke("stock:fetch-minute", code, scale, name),
  fetchSelfSimLedger: () => ipcRenderer.invoke("stock:fetch-self-sim-ledger"),
  fetchStockPickFilters: (code) => ipcRenderer.invoke("stock:fetch-pick-filters", code),
  fetchStockBigMoney: (code) => ipcRenderer.invoke("stock:fetch-big-money", code),
};

contextBridge.exposeInMainWorld("electronAPI", api);
