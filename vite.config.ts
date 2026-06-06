import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import electron from "vite-plugin-electron/simple";

/** 供 Vite 代理与 dedupe 插件共享：null=未知，true=通，false=断 */
const swPluginLogProxyUp = { current: null as boolean | null };

/** 插件日志代理：断开/恢复各提示一次，持续断开不刷屏 */
function swPluginLogProxyStatePlugin(): Plugin {
  return {
    name: "sw-plugin-log-proxy-state",
    configureServer(server) {
      const logger = server.config.logger;
      const origError = logger.error.bind(logger);
      logger.error = (msg, options) => {
        const text = typeof msg === "string" ? msg : String(msg);
        if (text.includes("http proxy error") && text.includes("/api/sw-plugin-log")) {
          if (swPluginLogProxyUp.current === false) return;
          swPluginLogProxyUp.current = false;
          origError(msg, options);
          return;
        }
        origError(msg, options);
      };
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: "./",
  /** 开发态：SW API 经 chat-proxy(8787)；插件日志直连插件 HTTP(8789)，仅 npm run dev 时也可看日志 */
  server: {
    proxy: {
      "/api/sw-plugin-log": {
        target: "http://127.0.0.1:8789",
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("proxyRes", () => {
            if (swPluginLogProxyUp.current !== true) {
              swPluginLogProxyUp.current = true;
              console.log("[vite] /api/sw-plugin-log 代理已恢复 → 127.0.0.1:8789");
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
      "/api/chat-history": {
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
