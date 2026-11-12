import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { readLatestSelfSimLedger } from "./selfSimLedgerFs";

function sendLedger(res: ServerResponse, projectRoot: string) {
  const found = readLatestSelfSimLedger(projectRoot);
  if (!found) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("self_sim_ledger not found");
    return;
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(found.ledger));
}

export function selfSimLedgerPlugin(projectRoot: string): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = (req.url || "").split("?")[0];
    if (url !== "/api/self-sim-ledger") {
      next();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    try {
      sendLedger(res, projectRoot);
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(err instanceof Error ? err.message : "failed to read ledger");
      }
    }
  };
  return {
    name: "self-sim-ledger",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
