/**
 * Feudal3D 每日练习日志：Vite（dev / preview）读写 my_data/feudal3d_practice/YYYY-MM-DD.json
 */
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const DIR_CANDIDATES = [
  path.resolve("/workspace/my_data/feudal3d_practice"),
  path.resolve(process.cwd(), "../my_data/feudal3d_practice"),
  path.resolve(process.cwd(), "my_data/feudal3d_practice"),
];

function practiceDir(): string {
  for (const d of DIR_CANDIDATES) {
    try {
      fs.mkdirSync(d, { recursive: true });
      return d;
    } catch {
      /* try next */
    }
  }
  const fallback = DIR_CANDIDATES[0];
  try {
    fs.mkdirSync(fallback, { recursive: true });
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
  if (url.pathname !== "/api/feudal3d-practice") {
    next();
    return;
  }

  const dir = practiceDir();

  if (req.method === "GET") {
    const date = (url.searchParams.get("date") || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      sendJson(res, 400, { success: false, message: "需要 date=YYYY-MM-DD" });
      return;
    }
    const file = path.join(dir, `${date}.json`);
    try {
      if (!fs.existsSync(file)) {
        sendJson(res, 200, { success: true, day: { date, sessions: [], updatedAt: Date.now() }, path: file });
        return;
      }
      const day = JSON.parse(fs.readFileSync(file, "utf8"));
      sendJson(res, 200, { success: true, day, path: file });
    } catch (err) {
      sendJson(res, 500, { success: false, message: String((err as Error)?.message || err) });
    }
    return;
  }

  if (req.method === "PUT" || req.method === "POST") {
    void (async () => {
      try {
        const raw = await readBody(req);
        const day = JSON.parse(raw) as { date?: string };
        const date = String(day?.date || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          sendJson(res, 400, { success: false, message: "body.date 必须是 YYYY-MM-DD" });
          return;
        }
        const file = path.join(dir, `${date}.json`);
        fs.writeFileSync(file, JSON.stringify(day, null, 2), "utf8");
        sendJson(res, 200, { success: true, path: file });
      } catch (err) {
        sendJson(res, 500, { success: false, message: String((err as Error)?.message || err) });
      }
    })();
    return;
  }

  sendJson(res, 405, { success: false, message: "GET 或 PUT" });
}

export function feudal3dPracticePlugin(): Plugin {
  return {
    name: "feudal3d-practice-api",
    configureServer(server) {
      server.middlewares.use((req, res, next) => handle(req as IncomingMessage, res as ServerResponse, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => handle(req as IncomingMessage, res as ServerResponse, next));
    },
  };
}
