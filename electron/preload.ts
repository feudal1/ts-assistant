import { contextBridge, ipcRenderer } from "electron";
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
  openDirectory: (options) =>
    ipcRenderer.invoke("dialog:openDirectory", options ?? {}),
  saveFile: (options) => ipcRenderer.invoke("dialog:saveFile", options ?? {}),
  getPath: (name) => ipcRenderer.invoke("app:getPath", name),
  openPath: (filePath) => ipcRenderer.invoke("shell:openPath", filePath),
  showItemInFolder: (fullPath) =>
    ipcRenderer.invoke("shell:showItemInFolder", fullPath),
  readAppCacheKey: (key) => ipcRenderer.invoke("app-cache:read", key),
  writeAppCacheKey: (key, content) =>
    ipcRenderer.invoke("app-cache:write", key, content),
  removeAppCacheKey: (key) => ipcRenderer.invoke("app-cache:remove", key),
  swCommandBridge: (payload) =>
    ipcRenderer.invoke("sw-bridge:request", payload),
  ptoolsCommandBridge: (payload) =>
    ipcRenderer.invoke("ptools-bridge:request", payload),
  caxaCommandBridge: (payload) =>
    ipcRenderer.invoke("caxa-bridge:request", payload),
  swToolbarDrain: () => ipcRenderer.invoke("sw-toolbar:drain"),
  openDetachedWindow: (initialTab: string) =>
    ipcRenderer.invoke("window:openDetached", initialTab),
  writeWorkflowOrderImage: (base64Content: string, mimeType: string) =>
    ipcRenderer.invoke("workflow-order-image:write", base64Content, mimeType),
  deleteWorkflowOrderImage: (id: string) =>
    ipcRenderer.invoke("workflow-order-image:delete", id),
  readWorkflowOrderImage: (id: string) =>
    ipcRenderer.invoke("workflow-order-image:read", id),
  openWorkflowOrderImageFullscreen: (id: string) =>
    ipcRenderer.invoke("workflow-order-image:openFullscreen", id),
  queryPartDrawingDimensions: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:query", options ?? {}),
  exportPartDrawingDimensionsBomExcel: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:export-excel", options),
  updatePartDrawingDimensionQuantity: (options) =>
    ipcRenderer.invoke("part-drawing-dimensions:update-quantity", options ?? {}),
  exportAssemblyRefreshRecordsExcel: (options) =>
    ipcRenderer.invoke("assembly-refresh-records:export-excel", options),
};

contextBridge.exposeInMainWorld("electronAPI", api);
