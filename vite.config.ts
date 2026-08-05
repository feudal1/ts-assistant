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

/**
 * 开发态与生产预览（vite preview）共用的代理规则：SW API 经 chat-proxy(8787)；
 * 插件日志直连插件 HTTP(8789)。抽成函数避免 server/preview 两处配置漂移。
 */
function buildApiProxy() {
  return {
    /** 插件日志直连 8789；须写在通配 /api 之前 */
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
    proxy: buildApiProxy(),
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
