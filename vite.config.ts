import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import electron from "vite-plugin-electron/simple";

export default defineConfig(({ mode }) => ({
  base: "./",
  /** 开发态页面在 localhost:5173，经代理访问 chat-proxy(8787)→插件(8789)，避免未设 VITE_CHAT_API_URL 时误连 8789 失败 */
  server: {
    proxy: {
      "/api/sw-plugin-log": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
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
