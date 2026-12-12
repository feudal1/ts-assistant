/**
 * 转发到同级 cursor-dashboard 的 cursorSessionAuth（与 Cursor 页 / 任务栏用量同口径）。
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dir = path.dirname(fileURLToPath(import.meta.url));

function cursorDashboardDir() {
  return (
    process.env.CURSOR_DASHBOARD_DIR ||
    path.resolve(__dir, "..", "..", "cursor-dashboard")
  );
}

/** @type {Promise<typeof import("../../cursor-dashboard/cursorSessionAuth.mjs")> | null} */
let authModulePromise = null;

function loadAuthModule() {
  if (!authModulePromise) {
    const modPath = path.join(cursorDashboardDir(), "cursorSessionAuth.mjs");
    authModulePromise = import(pathToFileURL(modPath).href);
  }
  return authModulePromise;
}

export async function readAccessToken() {
  return (await loadAuthModule()).readAccessToken();
}

export async function humanizeCursorApiFailure(status, detailText) {
  return (await loadAuthModule()).humanizeCursorApiFailure(status, detailText);
}

export async function postCursorApi(url, body = "{}", options = {}) {
  return (await loadAuthModule()).postCursorApi(url, body, options);
}