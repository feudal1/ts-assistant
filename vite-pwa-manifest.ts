/**
 * 每页签一份 PWA manifest：手机「添加到主屏幕/安装应用」时，
 * App.tsx 把 <link rel="manifest"> 切到 /pwa/manifest-<tab>.webmanifest，
 * 在哪个页面安装就固定直达哪页，图标 = page-icons 里该页头像
 * （public/pwa/tabs/<tab>-*.png，由 scripts/gen-pwa-tab-icons.py 生成；
 *  图标没生成的页签回落到 /pwa/icon-*.png 默认图标）。
 * 公网穿透 Host 仍只允许 feudal3d（其它页签的 start_url 本来也会被 403）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { isRootTab, ROOT_TAB_LABELS, type RootTab } from "./src/rootTabs";
import { isPublicTunnelHost } from "./vite-hosts";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const TAB_ICONS_DIR = path.join(projectRoot, "public", "pwa", "tabs");
const MANIFEST_RE = /^\/pwa\/manifest-([A-Za-z]+)\.webmanifest$/;

const DEFAULT_ICONS = [
  { src: "/pwa/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "/pwa/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  { src: "/pwa/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
  { src: "/pwa/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
];

function tabIcons(tab: RootTab) {
  const has = (name: string) => fs.existsSync(path.join(TAB_ICONS_DIR, name));
  if (!has(`${tab}-512.png`)) return DEFAULT_ICONS;
  const icons = [];
  if (has(`${tab}-192.png`)) {
    icons.push({ src: `/pwa/tabs/${tab}-192.png`, sizes: "192x192", type: "image/png", purpose: "any" });
  }
  icons.push({ src: `/pwa/tabs/${tab}-512.png`, sizes: "512x512", type: "image/png", purpose: "any" });
  if (has(`${tab}-maskable-512.png`)) {
    icons.push({ src: `/pwa/tabs/${tab}-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" });
  }
  return icons;
}

function manifestFor(tab: RootTab) {
  const label = tab === "home" ? "工作项目助手" : ROOT_TAB_LABELS[tab];
  return {
    id: `/?initialTab=${tab}`,
    name: label,
    short_name: label,
    description: `工作项目助手 · ${ROOT_TAB_LABELS[tab]}`,
    lang: "zh-CN",
    start_url: `/?initialTab=${tab}`,
    scope: "/",
    display: "standalone",
    display_override: ["fullscreen", "standalone"],
    orientation: "any",
    background_color: "#f2f4f8",
    theme_color: "#2563eb",
    icons: tabIcons(tab),
  };
}

function handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
  const tab = MANIFEST_RE.exec((req.url || "").split("?")[0])?.[1];
  if (tab === undefined) {
    next();
    return;
  }
  res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=60");
  if (!isRootTab(tab) || (isPublicTunnelHost(String(req.headers.host || "")) && tab !== "feudal3d")) {
    res.statusCode = 404;
    res.end("{}");
    return;
  }
  res.statusCode = 200;
  res.end(JSON.stringify(manifestFor(tab)));
}

export function pwaTabManifestPlugin(): Plugin {
  return {
    name: "pwa-tab-manifest",
    configureServer(server) {
      server.middlewares.use((req, res, next) => handle(req as IncomingMessage, res as ServerResponse, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => handle(req as IncomingMessage, res as ServerResponse, next));
    },
  };
}
