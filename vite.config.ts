import fs from "node:fs";
import dns from "node:dns";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { defineConfig, type Logger, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { lazystonesProxyPlugin } from "./vite-lazystones-proxy";
import { feudal3dPracticePlugin } from "./vite-feudal3d-practice";
import { feudal3dSketchLogPlugin } from "./vite-feudal3d-sketch-log";

// 东方财富 push2his 等域名的 IPv6 端点会掐断 Node 出站连接（curl 正常），
// 进程级 IPv4 优先，避免 dev 代理偶发 socket hang up。
dns.setDefaultResultOrder("ipv4first");

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

/** 供 Vite 代理与 dedupe 插件共享：null=未知，true=通，false=断 */
const swPluginLogProxyUp = { current: null as boolean | null };

let swPluginLogViteLogger: Logger | undefined;

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

function isSwPluginLogProxyError(text: string): boolean {
  const plain = stripAnsi(text);
  return plain.includes("http proxy error") && plain.includes("sw-plugin-log");
}

function logSwPluginLogDisconnect(err: Error): void {
  const msg = `[vite] /api/sw-plugin-log 代理已断开 ← 127.0.0.1:8789 (${err.message})`;
  if (swPluginLogViteLogger) {
    swPluginLogViteLogger.warn(msg, { timestamp: true });
  } else {
    console.warn(msg);
  }
}

function logSwPluginLogReconnect(): void {
  const msg = "[vite] /api/sw-plugin-log 代理已恢复 → 127.0.0.1:8789";
  if (swPluginLogViteLogger) {
    swPluginLogViteLogger.info(msg, { timestamp: true });
  } else {
    console.log(msg);
  }
}

/** 插件日志代理：断开/恢复各提示一次，持续断开不刷屏（自行打印并屏蔽 Vite 默认重复日志） */
function swPluginLogProxyStatePlugin(): Plugin {
  return {
    name: "sw-plugin-log-proxy-state",
    configureServer(server) {
      swPluginLogViteLogger = server.config.logger;
      const origError = swPluginLogViteLogger.error.bind(swPluginLogViteLogger);
      swPluginLogViteLogger.error = (msg, options) => {
        const text = typeof msg === "string" ? msg : String(msg);
        if (isSwPluginLogProxyError(text)) return;
        origError(msg, options);
      };
    },
  };
}

/**
 * 开发态与生产预览（vite preview）共用的代理规则：SW API 经 chat-proxy(8787)；
 * 插件日志直连插件 HTTP(8789)。抽成函数避免 server/preview 两处配置漂移。
 */
function isPublicTunnelHost(hostHeader: string): boolean {
  const host = hostHeader.split(":")[0].toLowerCase();
  return (
    host.endsWith(".trycloudflare.com") ||
    host.endsWith(".tunnelmole.net") ||
    host.endsWith(".tunnelmole.com") ||
    host.endsWith(".free.pinggy.net") ||
    host.endsWith(".run.pinggy-free.link") ||
    host.endsWith(".a.free.pinggy.link") ||
    host.endsWith(".a.pinggy.link") ||
    host.endsWith(".pinggy.io") ||
    host.endsWith(".ngrok-free.app") ||
    host.endsWith(".ngrok-free.dev") ||
    host.endsWith(".ngrok.app") ||
    host.endsWith(".ngrok.io") ||
    host.endsWith(".lhr.life") ||
    host.endsWith(".localhost.run") ||
    host.endsWith(".serveo.net") ||
    host.endsWith(".loclx.io")
  );
}

/** Packed static build for high-latency links: public tunnels and Tailscale mesh. */
function isPackedBuildHost(hostHeader: string): boolean {
  const host = hostHeader.split(":")[0].toLowerCase();
  return isPublicTunnelHost(host) || host.endsWith(".ts.net") || host.startsWith("100.");
}


function isFeudal3dPublicPath(rawUrl: string): boolean {
  let pathName = "/";
  let search = "";
  try {
    const u = new URL(rawUrl || "/", "http://local");
    pathName = u.pathname;
    search = u.search;
  } catch {
    pathName = (rawUrl || "/").split("?")[0] || "/";
    search = (rawUrl || "").includes("?") ? "?" + (rawUrl || "").split("?").slice(1).join("?") : "";
  }
  const exact = new Set([
    "/llms.txt",
    "/favicon.ico",
    "/favicon.svg",
    "/manifest.webmanifest",
    "/robots.txt",
  ]);
  if (exact.has(pathName)) return true;
  if (pathName === "/ai" || pathName.startsWith("/ai/")) return true;
  if (pathName.startsWith("/api/feudal3d")) return true;
  if (pathName.startsWith("/api/feudal-tunnel")) return true;
  if (pathName.startsWith("/assets/")) return true;
  if (pathName.startsWith("/pwa/")) return true;
  if (pathName.startsWith("/draco/")) return true;
  if (pathName === "/" || pathName === "/index.html") {
    const tab = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search)
      .get("initialTab")
      ?.trim()
      .toLowerCase();
    // bare / rewritten to feudal3d; other tabs denied
    return !tab || tab === "feudal3d";
  }
  return false;
}

function denyFeudal3dPublic(res: ServerResponse, rawUrl: string) {
  const body = JSON.stringify({
    ok: false,
    error: "forbidden",
    message: "Public tunnel only allows Feudal3D APIs, AI docs, and the feudal3d UI.",
    path: (rawUrl || "/").split("?")[0] || "/",
  });
  res.statusCode = 403;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

const TUNNEL_STATIC_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

/** In-memory cache of compressed dist-web files, keyed by path+mtime+encoding. */
const tunnelCompressCache = new Map<string, Buffer>();
const COMPRESSIBLE_EXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".map", ".txt", ".md"]);

function pickEncoding(req: IncomingMessage): "br" | "gzip" | null {
  const ae = String(req.headers["accept-encoding"] || "");
  if (/\bbr\b/.test(ae)) return "br";
  if (/\bgzip\b/.test(ae)) return "gzip";
  return null;
}

function compressFor(enc: "br" | "gzip", key: string, raw: Buffer): Buffer {
  const k = `${key}|${enc}`;
  const hit = tunnelCompressCache.get(k);
  if (hit) return hit;
  const out =
    enc === "br"
      ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } })
      : zlib.gzipSync(raw, { level: 9 });
  if (tunnelCompressCache.size > 400) tunnelCompressCache.clear();
  tunnelCompressCache.set(k, out);
  return out;
}

function endMaybeCompressed(req: IncomingMessage, res: ServerResponse, raw: Buffer, key: string, compressible: boolean): void {
  res.setHeader("Vary", "Accept-Encoding");
  const enc = compressible && raw.length > 1024 ? pickEncoding(req) : null;
  const body = enc ? compressFor(enc, key, raw) : raw;
  if (enc) res.setHeader("Content-Encoding", enc);
  res.setHeader("Content-Length", String(body.length));
  res.end(body);
}

function sendTunnelIndexHtml(req: IncomingMessage, res: ServerResponse, filePath: string): void {
  const html = fs.readFileSync(filePath, "utf8");
  const js = html.match(/assets\/index-[^"']+\.js/)?.[0] ?? "?";
  const marked = html.replace(
    "<head>",
    `<head>\n    <!-- tunnel-packed ${js} -->`,
  );
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  const st = fs.statSync(filePath);
  endMaybeCompressed(req, res, Buffer.from(marked, "utf8"), `${filePath}|${st.mtimeMs}`, true);
}

function sendTunnelFile(req: IncomingMessage, res: ServerResponse, filePath: string, urlPath: string): void {
  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", TUNNEL_STATIC_MIME[ext] || "application/octet-stream");
  // Vite's hashed /assets/* never change content under the same name.
  const hashed = urlPath.startsWith("/assets/") && /-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(urlPath);
  res.setHeader(
    "Cache-Control",
    ext === ".html" ? "no-store" : hashed ? "public, max-age=31536000, immutable" : "public, max-age=120",
  );
  const st = fs.statSync(filePath);
  endMaybeCompressed(req, res, fs.readFileSync(filePath), `${filePath}|${st.mtimeMs}`, COMPRESSIBLE_EXT.has(ext));
}

/**
 * 公网隧道扛不住 Vite 开发态成百上千个未打包模块（连接被掐、页面黑屏）。
 * 公网 Host 直接吐 dist-web；本机 localhost / 局域网仍走 HMR。
 */
function servePackedBuildOnTunnelPlugin(): Plugin {
  return {
    name: "serve-web-build-on-tunnel",
    configureServer(server) {
      const distDir = path.resolve(projectRoot, "dist-web");
      let logged = false;
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const hostHeader = String(req.headers.host || "");
        if (!isPackedBuildHost(hostHeader)) {
          next();
          return;
        }
        const rawUrl = req.url || "/";
        const urlPath = decodeURIComponent(rawUrl.split("?")[0] || "/");
        // Public intranet tunnels stay feudal3d-only. Mesh (100.x / *.ts.net) serves the full assistant; / is the menu home.
        if (isPublicTunnelHost(hostHeader)) {
          if ((urlPath === "/" || urlPath === "/index.html") && !rawUrl.includes("initialTab=")) {
            res.statusCode = 302;
            res.setHeader("Location", "/?initialTab=feudal3d");
            res.setHeader("Cache-Control", "no-store");
            res.end();
            return;
          }
          if (!isFeudal3dPublicPath(rawUrl)) {
            denyFeudal3dPublic(res, rawUrl);
            return;
          }
        }
        // Only Feudal3D APIs go through Vite proxy; never expose other /api/* on public Host
        const feudalApi =
          urlPath.startsWith("/api/feudal3d") || urlPath.startsWith("/api/feudal-tunnel");
        if (feudalApi) {
          next();
          return;
        }
        // Do not expose Vite transform / node_modules on public Host
        if (urlPath.startsWith("/@") || urlPath.startsWith("/node_modules")) {
          denyFeudal3dPublic(res, rawUrl);
          return;
        }
        if (!logged) {
          logged = true;
          server.config.logger.info("[vite] 公网隧道 Host 改走 dist-web 打包页（避免开发模块被掐断）");
        }
        const indexHtml = path.join(distDir, "index.html");
        if (!fs.existsSync(indexHtml)) {
          res.statusCode = 503;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(
            "<!doctype html><meta charset=utf-8><title>正在打包</title>" +
              "<body style='font:16px/1.6 sans-serif;max-width:560px;margin:48px auto;padding:0 16px'>" +
              "<h2>公网入口正在准备</h2>" +
              "<p>隧道已通，但还没有打包产物。本机执行 <code>npm run build:web</code>，或重新跑 t.ps1。</p>" +
              "<p>开发调试请用 <code>http://127.0.0.1:5173</code>。</p>" +
              "</body>",
          );
          return;
        }
        const relative = urlPath === "/" ? "" : urlPath.replace(/^\/+/, "").replace(/\\/g, "/");
        const candidate = path.resolve(distDir, relative);
        const distPrefix = distDir.endsWith(path.sep) ? distDir : distDir + path.sep;
        if (candidate !== distDir && !candidate.startsWith(distPrefix)) {
          res.statusCode = 400;
          res.end("Bad path");
          return;
        }
        if (relative && fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
          const dirIndex = path.join(candidate, "index.html");
          if (fs.existsSync(dirIndex) && fs.statSync(dirIndex).isFile()) {
            sendTunnelIndexHtml(req, res, dirIndex);
            return;
          }
        }
        if (relative && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          sendTunnelFile(req, res, candidate, urlPath);
          return;
        }
        const ext = path.extname(urlPath);
        if (ext && ext !== ".html") {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        sendTunnelIndexHtml(req, res, indexHtml);
      });
    },
  };
}

/**
 * 开发态与生产预览（vite preview）共用的代理规则：SW API 经 chat-proxy(8787)；
 * 插件日志直连插件 HTTP(8789)。抽成函数避免 server/preview 两处配置漂移。
 */
function buildApiProxy() {
  return {
    /** 插件日志直连 8789；须写在通配 /api 之前 */
    /** 行情日线。腾讯不给浏览器跨域，开发态经 Vite 转发。 */
    /** e-hentai 本机反向代理（eh-proxy :8801）；须写在通配 /api 之前 */
    "/eh-proxy": {
      target: "http://127.0.0.1:8801",
      changeOrigin: true,
      rewrite: (path: string) => path.replace(/^\/eh-proxy/, "") || "/",
      // Large gallery strips (100MB+ PNG) must not die at 60s over mesh/mobile.
      timeout: 900_000,
      proxyTimeout: 900_000,
    },
    /** GitHub 本机反向代理（github-proxy :8802）；客户端连不上 github.com 时经盒子出口 */
    "/github-proxy": {
      target: "http://127.0.0.1:8802",
      changeOrigin: true,
      rewrite: (path: string) => path.replace(/^\/github-proxy/, "") || "/",
      timeout: 120_000,
      proxyTimeout: 120_000,
      configure: (proxy: any) => {
        proxy.on("error", (_err: Error, _req: any, res: any) => {
          if (res && "writeHead" in res && !res.headersSent && !res.writableEnded) {
            res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("GitHub 代理未启动：cd /workspace/github-proxy && bash run-forever.sh");
          }
        });
      },
    },
    /** 神楽大戦 / nijiyome 本机反向代理（nijiyome-proxy :8803） */
    "/kagura-proxy": {
      target: "http://127.0.0.1:8803",
      changeOrigin: true,
      // Keep Location relative so phones on mesh never see 127.0.0.1:8803
      autoRewrite: false,
      xfwd: true,
      rewrite: (path: string) => path.replace(/^\/kagura-proxy/, "") || "/",
      timeout: 180_000,
      proxyTimeout: 180_000,
      configure: (proxy: any) => {
        // Tell nijiyome-proxy whether the browser hit us over HTTPS (Serve) or HTTP (IP:8080)
        proxy.on("proxyReq", (proxyReq: any, req: any) => {
          const host = String(req?.headers?.host || "");
          const xf = String(req?.headers?.["x-forwarded-proto"] || "")
            .split(",")[0]
            .trim()
            .toLowerCase();
          const proto =
            xf === "https" || xf === "http"
              ? xf
              : host.toLowerCase().includes(".ts.net")
                ? "https"
                : "http";
          proxyReq.setHeader("x-forwarded-proto", proto);
          proxyReq.setHeader("x-feudal-client-proto", proto);
          if (host) proxyReq.setHeader("x-forwarded-host", host.split(",")[0].trim());
        });
        proxy.on("proxyRes", (proxyRes: any) => {
          const loc = proxyRes.headers?.location || proxyRes.headers?.Location;
          if (!loc || typeof loc !== "string") return;
          // Strip accidental absolute listen-address Locations from http-proxy
          let next = loc.replace(/^https?:\/\/127\.0\.0\.1:8803/i, "");
          next = next.replace(/^https?:\/\/localhost:8803/i, "");
          // If still absolute to mesh host with path, leave path-only when it already has /kagura-proxy
          if (next !== loc) {
            if (!next.startsWith("/")) next = `/${next}`;
            proxyRes.headers.location = next;
            delete proxyRes.headers.Location;
          } else if (/^https?:\/\/127\.0\.0\.1/i.test(loc) || /^https?:\/\/localhost/i.test(loc)) {
            try {
              const u = new URL(loc);
              proxyRes.headers.location = `${u.pathname}${u.search}${u.hash}`;
              delete proxyRes.headers.Location;
            } catch {
              /* keep */
            }
          }
        });
        proxy.on("error", (_err: Error, _req: any, res: any) => {
          if (res && "writeHead" in res && !res.headersSent && !res.writableEnded) {
            res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("神楽代理未启动：cd /workspace/nijiyome-proxy && bash run-forever.sh");
          }
        });
      },
    },
    /**
     * 日奈剧情演绎（仓库旁 hina-story/）：由 chat-proxy(8787) 提供静态页 + /hina-story/api/chat。
     * chat-proxy 启动时还会在 127.0.0.1:8765 挂一份，供 Electron file:// 直连。
     * 密钥只在服务端读取 ~/.config/hina-story/ai.json；须写在通配 /api 之前。
     */
    "/hina-story": {
      target: "http://127.0.0.1:8787",
      changeOrigin: true,
      timeout: 180_000,
      proxyTimeout: 180_000,
      configure: (proxy: any) => {
        proxy.on("error", (_err: Error, _req: any, res: any) => {
          if (res && "writeHead" in res && !res.headersSent && !res.writableEnded) {
            res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
            res.end(
              "日奈剧情暂时连不上后端（chat-proxy）。",
            );
          }
        });
      },
    },
    "/api/stock-kline": {
      target: "https://web.ifzq.gtimg.cn",
      changeOrigin: true,
      rewrite: (path: string) => path.replace(/^\/api\/stock-kline/, "/appstock/app/fqkline/get"),
    },
    /** 东方财富主要指标（年报/季报盈利） */
    "/api/stock-zyzb": {
      target: "https://emweb.securities.eastmoney.com",
      changeOrigin: true,
      rewrite: (path: string) =>
        path.replace(/^\/api\/stock-zyzb/, "/PC_HSF10/NewFinanceAnalysis/ZYZBAjaxNew"),
    },
    /** 东方财富十大流通股东（按报告期） */
    "/api/stock-sdltgd": {
      target: "https://emweb.securities.eastmoney.com",
      changeOrigin: true,
      rewrite: (path: string) =>
        path.replace(/^\/api\/stock-sdltgd/, "/PC_HSF10/ShareholderResearch/PageSDLTGD"),
    },
    /** 东方财富股东研究汇总（报告期列表） */
    "/api/stock-holders": {
      target: "https://emweb.securities.eastmoney.com",
      changeOrigin: true,
      rewrite: (path: string) =>
        path.replace(/^\/api\/stock-holders/, "/PC_HSF10/ShareholderResearch/PageAjax"),
    },
    /** 东方财富数据中心·龙虎榜（大资金动向） */
    "/api/stock-lhb": {
      target: "https://datacenter-web.eastmoney.com",
      changeOrigin: true,
      headers: { Referer: "https://data.eastmoney.com/" },
      rewrite: (path: string) => path.replace(/^\/api\/stock-lhb/, "/api/data/v1/get"),
    },
    /** 东方财富数据中心·大宗交易（大资金动向） */
    "/api/stock-dzjy": {
      target: "https://datacenter-web.eastmoney.com",
      changeOrigin: true,
      headers: { Referer: "https://data.eastmoney.com/" },
      rewrite: (path: string) => path.replace(/^\/api\/stock-dzjy/, "/api/data/v1/get"),
    },
    /** 新浪·个股历史每日资金流（大资金动向；东财 push2his 掐 Node 连接，新浪可用） */
    "/api/stock-fflow": {
      target: "https://vip.stock.finance.sina.com.cn",
      changeOrigin: true,
      headers: { Referer: "https://finance.sina.com.cn/" },
      rewrite: (path: string) =>
        path.replace(
          /^\/api\/stock-fflow/,
          "/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_lscjfb",
        ),
    },
    /** 新浪·分钟 K 线（15/30 等） */
    "/api/stock-minute": {
      target: "https://money.finance.sina.com.cn",
      changeOrigin: true,
      headers: { Referer: "https://finance.sina.com.cn/" },
      rewrite: (path: string) =>
        path.replace(
          /^\/api\/stock-minute/,
          "/quotes_service/api/json_v2.php/CN_MarketData.getKLineData",
        ),
    },
    "/api/sw-plugin-log": {
      target: "http://127.0.0.1:8789",
      changeOrigin: true,
      configure: (proxy: any) => {
        proxy.on("error", (err: Error, _req: any, res: any) => {
          if (swPluginLogProxyUp.current !== false) {
            swPluginLogProxyUp.current = false;
            logSwPluginLogDisconnect(err);
          }
          if (
            res &&
            "writeHead" in res &&
            !res.headersSent &&
            !res.writableEnded
          ) {
            res.writeHead(502, { "Content-Type": "text/plain" });
            res.end("Bad Gateway");
          }
        });
        proxy.on("proxyRes", () => {
          if (swPluginLogProxyUp.current !== true) {
            swPluginLogProxyUp.current = true;
            logSwPluginLogReconnect();
          }
        });
      },
    },
    /**
     * 其余 /api/*（含流程大厅 part-bom-*、装配体 BOM、对话等）统一转到 chat-proxy。
     * 用通配避免再漏路由：浏览器/内网穿透只映射 Vite 端口时依赖此代理。
     */
    "/api": {
      target: "http://127.0.0.1:8787",
      changeOrigin: true,
      timeout: 130_000,
      proxyTimeout: 130_000,
      configure: (proxy: any) => {
        proxy.on("error", (err: Error, _req: any, res: any) => {
          if (res && "writeHead" in res && !res.headersSent && !res.writableEnded) {
            const msg = `接口暂时不可用：${err.message}`;
            const body = Buffer.from(
              JSON.stringify({ ok: false, message: msg, error: { message: msg, type: "proxy_error" } }),
              "utf8",
            );
            res.writeHead(502, {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Length": String(body.length),
            });
            res.end(body);
          }
        });
      },
    },
  };
}

/** 启动计时基准：vite.config.ts 被加载（= vite 进程里配置生效）的时刻。 */
const VITE_CONFIG_T0 = Date.now();

function viteStartupTimingLog(step: string): void {
  console.log(`[startup-timing] vite:${step} +${((Date.now() - VITE_CONFIG_T0) / 1000).toFixed(2)}s`);
}

/** dev server 监听 / electron 主进程 bundle 完成的打点，输出与 main.ts 的 [startup-timing] 同流。 */
function viteStartupTimingPlugin(): Plugin {
  return {
    name: "startup-timing",
    configureServer(server) {
      if (server.httpServer) {
        server.httpServer.once("listening", () => viteStartupTimingLog("listening"));
      } else {
        viteStartupTimingLog("listening(middleware)");
      }
    },
  };
}

/** electron 主进程子构建（vite-plugin-electron 的 inline config）里的打点插件。 */
function electronMainBuildTimingPlugin(): Plugin {
  return {
    name: "startup-timing-electron-main",
    closeBundle() {
      viteStartupTimingLog("electron-main-built");
    },
  };
}

/** 任务栏窗口冷启动要拉的第一批模块，server 起来就后台预转换，首请求直接命中缓存。 */
const TASKBAR_WARMUP_FILES = [
  "./src/main.tsx",
  "./src/DesktopTaskbar.tsx",
  "./src/desktopTaskbar.css",
  "./src/electronApi.ts",
  "./src/chatProxyUrl.ts",
  "./src/instanceScope.ts",
  "./src/rootTabs.ts",
];

export default defineConfig(({ mode }) => ({
  /** Electron file:// 要相对路径；浏览器 / 公网隧道用绝对路径，避免 /assembly-bom 下资源 404 */
  base: mode === "web" ? "/" : "./",
  /**
   * react / react-dom 首启动就进预打包清单，避免渲染端按需发现新依赖后
   * 「重新优化 → 整页 reload」把任务栏首屏拖成两次加载。
   */
  optimizeDeps: {
    include: ["react", "react-dom", "react-dom/client"],
  },
  /**
   * Feudal3D 源码在同级 ../feudal3d（自带 node_modules），bare import 默认从那边的
   * 目录向上解析，会把 react/three 等解析成第二份实例，hooks / instanceof 直接报错；
   * manifold-3d/manifold.wasm?url 更是在那边找不到包。dedupe 统一解析回本仓库这份，
   * 与「源码还在本仓库时」的解析结果一致。
   */
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "three",
      "@react-three/fiber",
      "@react-three/drei",
      "manifold-3d",
      "three-stdlib",
      "occt-import-js",
    ],
  },
  /** 开发态：SW API 经 chat-proxy(8787)；插件日志直连插件 HTTP(8789)，仅 npm run dev 时也可看日志 */
  server: {
    host: true,
    /** 局域网用计算机名（如 pc-20251107puiw）访问时，Vite 5.4+ 会校验 Host 头 */
    allowedHosts: true,
    fs: {
      allow: [projectRoot, path.resolve(projectRoot, "../feudal3d")],
    },
    proxy: buildApiProxy(),
    warmup: {
      clientFiles: TASKBAR_WARMUP_FILES,
    },
    watch: {
      // build:web / electron 主进程产物只是构建输出，变化不该触发 dev 页面整页 reload
      ignored: ["**/dist-web/**", "**/dist-electron/**"],
    },
  },
  /**
   * 生产预览（npm run preview:web，供 BOM 公网隧道使用，比 dev 未打包模块走隧道快很多）
   * 需要和 dev 一样代理 /api，否则打包页面的 BOM/对话请求会 404。
   */
  preview: {
    host: true,
    allowedHosts: true,
    proxy: buildApiProxy(),
  },
  plugins: [
    viteStartupTimingPlugin(),
    /** 懒石网参考面板同源代理；须在 servePackedBuildOnTunnelPlugin 之前 */
    lazystonesProxyPlugin(),
    feudal3dPracticePlugin(),
    feudal3dSketchLogPlugin(),
    servePackedBuildOnTunnelPlugin(),
    swPluginLogProxyStatePlugin(),
    feudal3dPracticePlugin(),
    react(),
    /** Electron 打包版已弃用（2026-10-28）：vite-plugin-electron 分支与依赖已移除。 */
  ],
}));
