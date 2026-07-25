import { defineConfig, type Logger, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import electron from "vite-plugin-electron/simple";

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

export default defineConfig(({ mode }) => ({
  base: "./",
  /** 开发态：SW API 经 chat-proxy(8787)；插件日志直连插件 HTTP(8789)，仅 npm run dev 时也可看日志 */
  server: {
    host: true,
    /** 局域网用计算机名（如 pc-20251107puiw）访问时，Vite 5.4+ 会校验 Host 头 */
    allowedHosts: true,
    proxy: {
      "/api/access-info": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/sw-plugin-log": {
        target: "http://127.0.0.1:8789",
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("error", (err, _req, res) => {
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
      "/api/sw-command-bridge": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/sw-command-enqueue": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/sw-command-drain": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/ptools-command-bridge": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/caxa-command-bridge": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/image-vector": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/chat": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/chat-upload": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/chat-extract-zip": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/chat-artifact": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/chat-artifact-copy": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/chat-history": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-drawing-dimensions": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-drawing-dimension-thumbnail": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-drawing-dimension-file": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/benddim-visualizations": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/benddim-visualization-image": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/assembly-bom-list": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/assembly-bom-detail": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/assembly-bom-sync-from-excel": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/assembly-bom-compute-paint-bom": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/assembly-bom-thumbnail": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/assembly-bom-item-thumbnail": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-inventory": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-inventory/ping": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-inventory/ensure-table": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-inventory/upsert": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-inventory/adjust": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-inventory/set": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/api/part-inventory/delete": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
    },
  },
  plugins: [
    swPluginLogProxyStatePlugin(),
    react(),
    ...(mode === "web"
      ? []
      : [
          electron({
            main: {
              entry: "electron/main.ts",
              vite: {
                build: {
                  rollupOptions: {
                    /** CJS 库（sql.js / exceljs）打进 ESM main 会在运行时 module.exports 报错 */
                    external: ["sql.js", "exceljs"],
                  },
                },
              },
            },
            preload: {
              input: "electron/preload.ts",
              /**
               * package.json 为 "type":"module" 时，simple 插件会把 CJS 产物命名为 *.mjs，
               * Node 会按 ESModule 解析 → preload 内 require 报错，electronAPI 永远不注入。
               * 强制使用 .cjs 扩展名，保证 CommonJS 预加载可执行。
               */
              vite: {
                build: {
                  rollupOptions: {
                    output: {
                      entryFileNames: "preload.cjs",
                      chunkFileNames: "[name].cjs",
                    },
                  },
                },
              },
            },
          }),
        ]),
  ],
}));
