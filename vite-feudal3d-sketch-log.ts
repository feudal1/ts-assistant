/**
 * Feudal3D 草图笔画日志：记录最近手绘笔画（原始点 + 简化点 + 形状识别结果），
 * 用于诊断形状识别效果。GET 读全部，PUT 追加一条（最新在前，最多 200 条）。
 * 文件落在 my_data/feudal3d_sketch_log/log.json。
 */
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const DIR_CANDIDATES = [
  path.resolve("/workspace/my_data/feudal3d_sketch_log"),
  path.resolve(process.cwd(), "../my_data/feudal3d_sketch_log"),
  path.resolve(process.cwd(), "my_data/feudal3d_sketch_log"),
];
const MAX_ENTRIES = 200;

function logFile(): string {
  for (const d of DIR_CANDIDATES) {
    try {
      fs.mkdirSync(d, { recursive: true });
      return path.join(d, "log.json");
    } catch {
      /* try next */
    }
  }
  const fallback = path.join(DIR_CANDIDATES[0], "log.json");
  try {
    fs.mkdirSync(path.dirname(fallback), { recursive: true });
  } catch {
    /* ignore */
  }
  return fallback;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, code: number, body: unknown) {
  const text = JSON.stringify(body);
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(text);
}

function handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
  const url = new URL(req.url || "/", "http://local");
  if (url.pathname !== "/api/feudal3d-sketch-log") {
    next();
    return;
  }

  const file = logFile();
  const readAll = (): Record<string, unknown>[] => {
    try {
      const arr = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  };

  if (req.method === "GET") {
    sendJson(res, 200, { success: true, entries: readAll(), path: file });
    return;
  }

  if (req.method === "PUT" || req.method === "POST") {
    void (async () => {
      try {
        const entry = JSON.parse(await readBody(req)) as Record<string, unknown>;
        if (!entry || typeof entry !== "object") throw new Error("body 必须是 JSON 对象");
        const entries = readAll();
        entries.unshift({ ...entry, at: typeof entry.at === "number" ? entry.at : Date.now() });
        const trimmed = entries.slice(0, MAX_ENTRIES);
        fs.writeFileSync(file, JSON.stringify(trimmed), "utf8");
        sendJson(res, 200, { success: true, count: trimmed.length, path: file });
      } catch (err) {
        sendJson(res, 500, { success: false, message: String((err as Error)?.message || err) });
      }
    })();
    return;
  }

  sendJson(res, 405, { success: false, message: "GET 或 PUT" });
}

export function feudal3dSketchLogPlugin(): Plugin {
  return {
    name: "feudal3d-sketch-log-api",
    configureServer(server) {
      server.middlewares.use((req, res, next) => handle(req as IncomingMessage, res as ServerResponse, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => handle(req as IncomingMessage, res as ServerResponse, next));
    },
  };
}
