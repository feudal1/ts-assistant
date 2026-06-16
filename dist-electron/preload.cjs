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
  openDirectory: (options) => electron.ipcRenderer.invoke("dialog:openDirectory", options ?? {}),
  saveFile: (options) => electron.ipcRenderer.invoke("dialog:saveFile", options ?? {}),
  getPath: (name) => electron.ipcRenderer.invoke("app:getPath", name),
  openPath: (filePath) => electron.ipcRenderer.invoke("shell:openPath", filePath),
  showItemInFolder: (fullPath) => electron.ipcRenderer.invoke("shell:showItemInFolder", fullPath),
  readAppCacheKey: (key) => electron.ipcRenderer.invoke("app-cache:read", key),
  writeAppCacheKey: (key, content) => electron.ipcRenderer.invoke("app-cache:write", key, content),
  removeAppCacheKey: (key) => electron.ipcRenderer.invoke("app-cache:remove", key),
  swCommandBridge: (payload) => electron.ipcRenderer.invoke("sw-bridge:request", payload),
  ptoolsCommandBridge: (payload) => electron.ipcRenderer.invoke("ptools-bridge:request", payload),
  caxaCommandBridge: (payload) => electron.ipcRenderer.invoke("caxa-bridge:request", payload),
  swToolbarDrain: () => electron.ipcRenderer.invoke("sw-toolbar:drain"),
  openDetachedWindow: (initialTab) => electron.ipcRenderer.invoke("window:openDetached", initialTab),
  writeWorkflowOrderImage: (base64Content, mimeType) => electron.ipcRenderer.invoke("workflow-order-image:write", base64Content, mimeType),
  deleteWorkflowOrderImage: (id) => electron.ipcRenderer.invoke("workflow-order-image:delete", id),
  readWorkflowOrderImage: (id) => electron.ipcRenderer.invoke("workflow-order-image:read", id),
  openWorkflowOrderImageFullscreen: (id) => electron.ipcRenderer.invoke("workflow-order-image:openFullscreen", id),
  queryPartDrawingDimensions: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:query", options ?? {}),
  exportPartDrawingDimensionsBomExcel: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:export-excel", options),
  updatePartDrawingDimensionQuantity: (options) => electron.ipcRenderer.invoke("part-drawing-dimensions:update-quantity", options ?? {}),
  exportAssemblyRefreshRecordsExcel: (options) => electron.ipcRenderer.invoke("assembly-refresh-records:export-excel", options)
};
electron.contextBridge.exposeInMainWorld("electronAPI", api);
